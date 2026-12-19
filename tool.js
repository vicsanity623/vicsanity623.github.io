/* ═══════════════════════════════════════════════════════════════
   PRISM landing tool — single-page stem splitter
   Reuses the studio engine (workers, HTDemucs, iMac queue, encoders)
   with a fresh mobile-first UI. No editor, no paywall, no account
   required for anything that runs in the browser.
   ═══════════════════════════════════════════════════════════════ */

import { fmtTime, fmtBytes, toast, download, encodeWavFromInt16, makeZip, STEM_COLORS } from './studio/js/utils.js?v=11';
import { encodeMp3 } from './studio/js/extra.js?v=11';
import { engine, ensureCtx, workerRequest, workerCancel, aiProbe, aiLoad, aiSeparate } from './studio/js/audio-engine.js?v=11';
import { probeRemoteServer, separateWithRemoteServer } from './studio/js/ai-remote.js?v=12';
import { audioBufferToWav16, pcmWavToFloat } from './studio/js/ai-local.js?v=11';
import { AI_MODELS } from './studio/js/demucs/constants.js?v=11';

/* ── environment ─────────────────────────────────── */
function isMobileBrowser() {
  const n = navigator;
  const ua = n.userAgent || '';
  return n.userAgentData?.mobile === true ||
    /Android|iPhone|iPad|iPod|Mobile/i.test(ua) ||
    (n.platform === 'MacIntel' && n.maxTouchPoints > 1);
}
const MOBILE = isMobileBrowser();
const MODEL_CACHE = 'prism-ai-models-v1';
const AI_DEF = AI_MODELS.find(m => m.id === 'htdemucs_ft') || AI_MODELS[0];
const MODEL_LABEL = {
  'remote-htdemucs_ft': 'HTDemucs-FT (4 stems)',
  'remote-htdemucs_6s': 'HTDemucs-6S (6 stems)',
  'remote-mdxnet_voc_ft': 'MDX-Net Voc-FT (2 stems)'
};
const DSP_NOTES = {
  fast: 'Fast — the quickest pass. Rougher separation, best when you just need the parts now.',
  studio: 'Studio — balanced: a good split in a few seconds. The usual choice.',
  deep: 'Deep — runs a second refinement pass, so it takes longer and cleans up bleed best on a desktop.'
};

/* ── state ───────────────────────────────────────── */
const state = {
  file: null,
  audioBuffer: null,
  peaks: null,
  mode: null,            // 'browser-ai' | 'instant' | 'remote-4' | 'remote-6' | 'remote-2'
  dspMode: 'studio',
  modelCached: false,
  health: null,          // iMac health payload or null
  busy: false,
  stems: [],             // {name,left,right,sampleRate,vol,mute,solo,ab}
  duration: 0,
  playing: false,
  offset: 0,
  startCtx: 0,
  nodes: [],
  raf: 0,
  cancelReq: null,
  abort: null,
  zipBusy: false
};

/* ── elements ────────────────────────────────────── */
const el = id => document.getElementById(id);
const uploadCard = el('uploadCard'), fileInput = el('fileInput'), dropzone = el('dropzone');
const fileError = el('fileError'), fileCard = el('fileCard'), fileName = el('fileName'), fileSub = el('fileSub');
const picker = el('picker'), modeOptions = el('modeOptions'), optDsp = el('optDsp'), optBrowserAi = el('optBrowserAi'), optConsent = el('optConsent');
const consentBox = el('consentBox'), runBtn = el('runBtn'), runHint = el('runHint');
const processCard = el('processCard'), procArt = el('procArt'), procName = el('procName'), procState = el('procState');
const procFill = el('procFill'), procStage = el('procStage'), procCancel = el('procCancel'), procError = el('procError');
const results = el('results'), resMeta = el('resMeta'), stemList = el('stemList');
const playBtn = el('playBtn'), waveCanvas = el('waveCanvas'), tCur = el('tCur'), tTot = el('tTot');
const btnZip = el('btnZip'), btnAgain = el('btnAgain'), btnNew = el('btnNew');
const modeCards = Array.from(document.querySelectorAll('.mode-card'));

const signedIn = () => Boolean(window.PRISM_AUTH?.isSignedIn?.());
const selectedCard = () => modeCards.find(c => c.getAttribute('aria-checked') === 'true');
const modeMeta = () => selectedCard() || null;
const isRemoteSelected = () => Boolean(selectedCard()?.dataset.kind === 'remote');
const baseName = () => (state.file ? state.file.name.replace(/\.[^.]+$/, '') : 'stems');

/* ═══════════ FILE INPUT ═══════════ */
function showFileError(title, detail) {
  fileError.hidden = false;
  fileError.innerHTML = '';
  const b = document.createElement('b'); b.textContent = title;
  fileError.append(b, document.createTextNode(detail || ''));
}
function clearFileError() { fileError.hidden = true; fileError.textContent = ''; }

async function handleFile(file) {
  if (!file) return;
  clearFileError();
  const okType = file.type.startsWith('audio') || /\.(wav|mp3|m4a|flac|ogg|aac|opus|aiff)$/i.test(file.name);
  if (!okType) {
    showFileError("We couldn't read that file as audio.", "Try an MP3, WAV, M4A, FLAC, OGG or AAC — and check the file isn't a video or a zip.");
    return;
  }
  fileName.textContent = file.name;
  fileSub.textContent = 'reading…';
  fileCard.hidden = false;
  uploadCard.hidden = true;
  try {
    const ctx = ensureCtx();
    const ab = await ctx.decodeAudioData(await file.arrayBuffer());
    if (!ab || !ab.duration) throw new Error('empty');
    state.file = file;
    state.audioBuffer = ab;
    state.peaks = computePeaks(ab);
    fileSub.textContent = `${fmtTime(ab.duration, false)} · ${fmtBytes(file.size)} · ${ab.numberOfChannels > 1 ? 'stereo' : 'mono'}`;
    resetResults();
    showPicker(true);
    updateModeFlags();
    updateRunBtn();
  } catch (e) {
    console.error(e);
    state.file = null; state.audioBuffer = null;
    fileCard.hidden = true;
    uploadCard.hidden = false;
    showFileError("This file couldn't be decoded.", 'It may be corrupt, DRM-protected, or in a format your browser does not support. Try re-exporting it as MP3 or WAV.');
  }
}

function clearFile() {
  state.file = null; state.audioBuffer = null; state.peaks = null;
  fileInput.value = '';
  fileCard.hidden = true;
  uploadCard.hidden = false;
  picker.hidden = true;
  clearFileError();
  resetResults();
}

function showPicker(scroll) {
  picker.hidden = false;
  if (scroll) scrollInto(picker);
}
function scrollInto(node) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  node.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
}

/* ═══════════ PICKER ═══════════ */
function selectMode(card, scroll) {
  modeCards.forEach(c => c.setAttribute('aria-checked', String(c === card)));
  state.mode = card.dataset.mode;
  const kind = card.dataset.kind;
  optDsp.hidden = kind !== 'dsp';
  optBrowserAi.hidden = kind !== 'ai-browser';
  optConsent.hidden = kind !== 'remote';
  if (kind === 'ai-browser') refreshModelCacheState();
  updateRunBtn();
  if (scroll) scrollInto(card);
}

modeCards.forEach(card => {
  card.addEventListener('click', () => { if (!state.busy) selectMode(card); });
  card.addEventListener('keydown', e => {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const i = modeCards.indexOf(card);
    const dir = (e.key === 'ArrowRight' || e.key === 'ArrowDown') ? 1 : -1;
    const next = modeCards[(i + dir + modeCards.length) % modeCards.length];
    next.focus(); selectMode(next);
  });
});

document.querySelectorAll('[data-dsp]').forEach(btn => {
  btn.addEventListener('click', () => {
    state.dspMode = btn.dataset.dsp;
    document.querySelectorAll('[data-dsp]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
    el('dspNote').textContent = DSP_NOTES[state.dspMode];
    updateRunBtn();
  });
});
el('dspNote').textContent = DSP_NOTES[state.dspMode];

consentBox.addEventListener('change', updateRunBtn);

/* ═══════════ iMac QUEUE HEALTH ═══════════ */
async function probe() {
  const health = await probeRemoteServer();
  state.health = health;
  const available = new Set(health?.availableModels || []);
  const q = health?.queueLength || 0;
  document.querySelectorAll('[data-chip]').forEach(chip => {
    const model = chip.dataset.chip;
    if (!model || !model.startsWith('remote-')) return;   // local chips are static
    chip.className = 'chip';
    if (!health || health.status === 'offline') { chip.textContent = 'offline'; chip.classList.add('off'); }
    else if (available.has(model)) {
      chip.textContent = q > 0 ? `${q} waiting` : 'available';
      chip.classList.add(q > 0 ? 'wait' : 'ok');
    } else { chip.textContent = 'not ready'; chip.classList.add('off'); }
  });
  updateRunBtn();
}
probe();
setInterval(() => { if (!state.busy && !document.hidden) probe(); }, 15000);
window.addEventListener('prism-auth-state', updateRunBtn);

/* ═══════════ RUN BUTTON ═══════════ */
function hint(text, warn) {
  runHint.textContent = text || '';
  runHint.classList.toggle('warn', Boolean(warn));
}

function remoteBlockReason(card) {
  const model = card.dataset.model;
  if (!signedIn()) return { label: 'Sign in with Google to use the iMac queue', hint: 'Queue jobs run on the PRISM iMac, so they need a Google sign-in. Browser splits never do.', disabled: true };
  if (!state.health || state.health.status === 'offline') return { label: 'The iMac queue is offline', hint: 'Try again in a minute — or split in your browser with Instant split or 4-stem AI.', disabled: true };
  if (!state.health.availableModels?.includes(model)) return { label: 'That model is not ready on the iMac', hint: 'The model server is starting up. Wait a moment and try again, or use a browser split.', disabled: true };
  if (state.file.size > 60 * 1024 * 1024) return { label: 'This file is over the 60 MB limit', hint: `The iMac accepts up to 60 MB — this one is ${fmtBytes(state.file.size)}. Use Instant split or 4-stem AI in your browser instead.`, disabled: true };
  const d = state.audioBuffer.duration;
  if (d < 59.5) return { label: 'Too short for the iMac queue', hint: `Queue jobs run on songs 1–5 minutes long — this one is ${fmtTime(d, false)}. Use Instant split in your browser instead.`, disabled: true };
  if (d > 300.5) return { label: 'Too long for the iMac queue', hint: `Queue jobs run on songs up to 5 minutes — this one is ${fmtTime(d, false)}. Trim it first, or use Instant split in your browser.`, disabled: true };
  if (MOBILE) {
    const cap = model.startsWith('remote-mdxnet_') ? 120 : 60;
    if (d > cap) return { label: `Phone limit: ${cap} seconds for queue jobs`, hint: `For mobile stability, iMac jobs on a phone are limited to ${cap} seconds. This song is ${fmtTime(d, false)} — use Instant split, or run it on a computer.`, disabled: true };
  }
  if (!consentBox.checked) return { label: 'Tick the consent box to continue', hint: 'The iMac queue needs your OK before your song is uploaded for processing.', disabled: true };
  const q = state.health.queueLength || 0;
  return {
    label: 'Split it on the iMac',
    hint: q > 0 ? `${q} job${q > 1 ? 's' : ''} ahead of yours — one job at a time, so you will see your place in the queue.` : 'Your song is uploaded for processing, then deleted. Results stay about 20 minutes.',
    disabled: false
  };
}

async function updateRunBtn() {
  if (state.busy || !state.audioBuffer) {
    if (!state.audioBuffer) { runBtn.disabled = true; runBtn.textContent = 'Choose a song first'; hint(''); }
    return;
  }
  const card = modeMeta();
  if (!card) { runBtn.disabled = true; runBtn.textContent = 'Pick how to split it'; hint(''); return; }
  const kind = card.dataset.kind;

  if (kind === 'dsp') {
    runBtn.disabled = false;
    runBtn.textContent = 'Split it now';
    hint(`Runs in your browser — ${state.dspMode === 'deep' ? 'Deep takes a little longer' : 'usually a few seconds'}. Nothing is uploaded.`);
    return;
  }
  if (kind === 'ai-browser') {
    if (MOBILE) {
      runBtn.disabled = true;
      runBtn.textContent = 'AI needs a desktop browser';
      hint('The full AI model does not have enough memory on a phone. Use Instant split here, or pick a queue job below.', true);
      return;
    }
    runBtn.disabled = false;
    runBtn.textContent = state.modelCached ? 'Separate with HTDemucs AI' : `Download model (${Math.round(AI_DEF.size / 1048576)} MB) & separate`;
    hint(state.modelCached
      ? 'Model is cached on this device — runs here with WebGPU, or CPU as a fallback. Nothing is uploaded.'
      : `First run downloads about ${Math.round(AI_DEF.size / 1048576)} MB once, then your browser keeps it for next time.`);
    return;
  }
  const r = remoteBlockReason(card);
  runBtn.disabled = r.disabled;
  runBtn.textContent = r.label;
  hint(r.hint, r.disabled);
}

/* ═══════════ PROCESS UI ═══════════ */
function showProcess(name, art) {
  processCard.hidden = false;
  procName.textContent = name;
  procArt.textContent = art || '⚙';
  procError.hidden = true;
  procError.textContent = '';
  procCancel.hidden = false;
  procCancel.disabled = false;
  procCancel.textContent = 'Cancel';
  setProc(0, 'Getting ready…', 'WORKING');
  picker.hidden = true;
  results.hidden = true;
  scrollInto(processCard);
}
function setProc(p, stage, label) {
  if (p === null || p === undefined) {
    procFill.classList.add('is-indet');
    procFill.style.width = '';
  } else {
    procFill.classList.remove('is-indet');
    procFill.style.width = `${Math.max(0, Math.min(100, p * 100)).toFixed(1)}%`;
  }
  if (stage) procStage.textContent = stage;
  if (label) procState.textContent = label;
}
function showProcError(title, detail) {
  procError.hidden = false;
  procError.innerHTML = '';
  const b = document.createElement('b'); b.textContent = title;
  procError.append(b, document.createTextNode(detail || ''));
}
function endProcess() { processCard.hidden = true; }

/* ═══════════ RUN ═══════════ */
async function run() {
  const card = modeMeta();
  if (!card || !state.audioBuffer || state.busy) return;
  const kind = card.dataset.kind;
  state.busy = true;
  runBtn.disabled = true;
  showProcess(state.file.name, kind === 'remote' ? '☁' : kind === 'ai-browser' ? '✦' : '⚙');
  try {
    if (kind === 'dsp') await runInstant();
    else if (kind === 'ai-browser') await runBrowserAi();
    else await runRemote(card.dataset.model);
  } catch (e) {
    if (e && (e.name === 'AbortError' || e.message === 'CANCELLED')) {
      endProcess();
      toast(e.message === 'CANCELLED' ? 'Cancelled — nothing was kept' : 'Stopped');
    } else {
      console.error(e);
      const msg = e && e.message ? e.message : String(e);
      showProcError('That split did not finish.', `${msg} You can try again, or pick a different split option.`);
      procCancel.textContent = 'Back to the options';
      procCancel.disabled = false;
      procCancel.onclick = () => { endProcess(); showPicker(true); };
    }
  } finally {
    state.busy = false;
    state.cancelReq = null;
    state.abort = null;
    updateRunBtn();
  }
}

/* ── Instant split (browser DSP, worker) ─────────── */
function runInstant() {
  const ab = state.audioBuffer;
  const L = Float32Array.from(ab.getChannelData(0));
  const R = ab.numberOfChannels > 1 ? Float32Array.from(ab.getChannelData(1)) : Float32Array.from(ab.getChannelData(0));
  setProc(0, 'preparing analysis buffers…', 'SPLITTING IN YOUR BROWSER');
  procCancel.onclick = () => { if (state.cancelReq !== null) workerCancel(state.cancelReq); };
  const t0 = performance.now();
  return new Promise((resolve, reject) => {
    const reqId = workerRequest({
      type: 'separate', left: L, right: R, sampleRate: ab.sampleRate,
      params: { mode: state.dspMode }
    }, msg => {
      if (msg.type === 'progress') setProc(msg.progress / 100, msg.stage, 'SPLITTING IN YOUR BROWSER');
      else if (msg.type === 'error') {
        state.cancelReq = null;
        msg.message === 'CANCELLED' ? reject(new Error('CANCELLED')) : reject(new Error(msg.message));
      } else if (msg.type === 'separate-done') {
        state.cancelReq = null;
        const secs = ((performance.now() - t0) / 1000).toFixed(1);
        finishStems({ sampleRate: msg.result.sampleRate, stems: msg.result.stems }, `Instant split · ${state.dspMode} mode · ${secs}s`);
        resolve();
      }
    }, [L.buffer, R.buffer]);
    state.cancelReq = reqId;
  });
}

/* ── 4-stem AI in the browser ────────────────────── */
async function readCachedModel(url) {
  try { const c = await caches.open(MODEL_CACHE); const r = await c.match(url); return r ? await r.arrayBuffer() : null; }
  catch (_) { return null; }
}
async function refreshModelCacheState() {
  state.modelCached = Boolean(await readCachedModel(AI_DEF.url));
  updateRunBtn();
}
async function downloadModel(onProgress, signal) {
  const res = await fetch(AI_DEF.url, { signal });
  if (!res.ok) throw new Error(`the model download failed (HTTP ${res.status}). Check your connection and try again.`);
  const total = +(res.headers.get('Content-Length') || AI_DEF.size);
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    onProgress(loaded / total, loaded, total);
  }
  const combined = new Uint8Array(loaded);
  let off = 0;
  for (const c of chunks) { combined.set(c, off); off += c.length; }
  if (AI_DEF.sha256) {
    setProc(0.5, 'verifying the model checksum…', 'CHECKING');
    const digest = await crypto.subtle.digest('SHA-256', combined);
    const hex = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
    if (hex !== AI_DEF.sha256) throw new Error('the model checksum did not match — please try again.');
  }
  try {
    const c = await caches.open(MODEL_CACHE);
    await c.put(AI_DEF.url, new Response(combined, { headers: { 'Content-Length': String(combined.length) } }));
  } catch (_) { /* cache write is best-effort */ }
  return combined.buffer;
}
async function resampleForAi(ab) {
  const SR = 44100;
  if (ab.sampleRate === SR) return [Float32Array.from(ab.getChannelData(0)), Float32Array.from(ab.numberOfChannels > 1 ? ab.getChannelData(1) : ab.getChannelData(0))];
  const len = Math.ceil(ab.duration * SR);
  const off = new OfflineAudioContext(2, len, SR);
  const src = off.createBufferSource();
  src.buffer = ab;
  src.connect(off.destination);
  src.start(0);
  const out = await off.startRendering();
  return [Float32Array.from(out.getChannelData(0)), Float32Array.from(out.getChannelData(1))];
}

async function runBrowserAi() {
  if (MOBILE) throw new Error('AI in the browser needs a desktop computer — on a phone, use Instant split or a queue job.');
  const ab = state.audioBuffer;
  state.abort = new AbortController();
  const signal = state.abort.signal;
  setProc(0.02, 'resampling to 44.1 kHz…', 'SPLITTING IN YOUR BROWSER');
  procCancel.onclick = async () => {
    if (!state.modelCached) { state.abort.abort(); return; }
    procCancel.disabled = true;
    procCancel.textContent = 'Cannot stop now';
    setProc(null, 'HTDemucs cannot be interrupted mid-inference — it will finish the current segment, then you can download.', 'SPLITTING IN YOUR BROWSER');
  };

  const [L, R] = await resampleForAi(ab);
  let modelBuffer = await readCachedModel(AI_DEF.url);
  if (!modelBuffer) {
    setProc(0.05, `downloading the AI model once — 0 / ${Math.round(AI_DEF.size / 1048576)} MB`, 'DOWNLOADING MODEL');
    modelBuffer = await downloadModel((p, loaded, total) => {
      setProc(0.05 + 0.42 * p, `downloading… ${Math.round(loaded / 1048576)} / ${Math.round(total / 1048576)} MB`, 'DOWNLOADING MODEL');
    }, signal);
    state.modelCached = true;
  }

  setProc(0.5, 'creating the inference session…', 'SPLITTING IN YOUR BROWSER');
  const info = await aiLoad(AI_DEF.id, modelBuffer);
  const backend = info.backend === 'webgpu' ? 'WebGPU' : 'CPU';
  setProc(0.55, `running on ${backend}…`, `SPLITTING IN YOUR BROWSER · ${backend.toUpperCase()}`);

  const result = await aiSeparate(L, R, 44100, (p, stage) => {
    if (p === null || p === undefined) setProc(null, stage, 'SPLITTING IN YOUR BROWSER');
    else setProc(0.55 + 0.44 * p, stage, 'SPLITTING IN YOUR BROWSER');
  });
  finishStems({ sampleRate: result.sampleRate, stems: result.stems }, `4-stem AI in your browser · ${backend} · ${(result.time || 0).toFixed(1)}s`);
}

/* ── iMac queue ──────────────────────────────────── */
async function runRemote(model) {
  const ab = state.audioBuffer;
  state.abort = new AbortController();
  setProc(0.02, 'preparing your song for upload…', 'ON THE IMAC QUEUE');
  procCancel.onclick = () => state.abort.abort();
  procCancel.textContent = 'Stop';

  const wav = audioBufferToWav16(ab);
  const result = await separateWithRemoteServer(wav, model, (p, stage) => {
    if (p === null || p === undefined) setProc(null, stage, 'ON THE IMAC QUEUE');
    else setProc(p, stage, p >= 0.9 ? 'DOWNLOADING STEMS' : p <= 0.1 ? 'ON THE IMAC QUEUE' : 'PROCESSING');
  }, state.abort.signal);

  setProc(0.97, 'unpacking your stems…', 'FINISHING');
  const stems = {};
  for (const [name, bytes] of Object.entries(result.stems)) {
    const { left, right, sampleRate } = pcmWavToFloat(bytes);
    const n = left.length;
    const l16 = new Int16Array(n), r16 = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      let a = left[i], b = right[i];
      a = a < -1 ? -1 : a > 1 ? 1 : a; b = b < -1 ? -1 : b > 1 ? 1 : b;
      l16[i] = a < 0 ? a * 0x8000 : a * 0x7fff;
      r16[i] = b < 0 ? b * 0x8000 : b * 0x7fff;
    }
    stems[name] = { left: l16, right: r16 };
  }
  consentBox.checked = false;
  finishStems({ sampleRate: result.meta?.sample_rate || 44100, stems }, `${MODEL_LABEL[model] || model} · on the iMac queue`);
  probe();
}

/* ═══════════ RESULTS ═══════════ */
function finishStems(result, metaLabel) {
  stopPlayback(true);
  state.stems = Object.entries(result.stems).map(([name, data]) => ({
    name, left: data.left, right: data.right, sampleRate: result.sampleRate,
    vol: 1, mute: false, solo: false, ab: null
  }));
  state.duration = state.stems.length ? state.stems[0].left.length / state.stems[0].sampleRate : 0;
  state.offset = 0;
  resMeta.textContent = metaLabel || '';
  tTot.textContent = fmtTime(state.duration, false);
  tCur.textContent = '0:00';
  renderStems();
  drawWave(0);
  results.hidden = false;
  processCard.hidden = true;
  picker.hidden = true;
  scrollInto(results);
}

function resetResults() {
  stopPlayback(true);
  state.stems = [];
  state.duration = 0;
  results.hidden = true;
  stemList.innerHTML = '';
}

function stemColor(name) {
  return STEM_COLORS[name] || (name.includes('instrumental') ? '#8b93b8' : '#a78bfa');
}

function renderStems() {
  stemList.innerHTML = '';
  state.stems.forEach(s => {
    const row = document.createElement('div');
    row.className = 'stem-row';

    const nm = document.createElement('span');
    nm.className = 'stem-name';
    const dot = document.createElement('span');
    dot.className = 'stem-dot';
    dot.style.background = stemColor(s.name);
    nm.append(dot, document.createTextNode(s.name));

    const solo = document.createElement('button');
    solo.type = 'button'; solo.className = 'sq'; solo.textContent = 'S';
    solo.setAttribute('aria-pressed', 'false');
    solo.setAttribute('aria-label', `Solo ${s.name}`);
    solo.title = `Solo ${s.name}`;
    solo.addEventListener('click', () => {
      s.solo = !s.solo;
      solo.setAttribute('aria-pressed', String(s.solo));
      restartIfPlaying();
    });

    const mute = document.createElement('button');
    mute.type = 'button'; mute.className = 'sq'; mute.textContent = 'M';
    mute.setAttribute('aria-pressed', 'false');
    mute.setAttribute('aria-label', `Mute ${s.name}`);
    mute.title = `Mute ${s.name}`;
    mute.addEventListener('click', () => {
      s.mute = !s.mute;
      mute.setAttribute('aria-pressed', String(s.mute));
      restartIfPlaying();
    });

    const vol = document.createElement('input');
    vol.type = 'range'; vol.min = '0'; vol.max = '100'; vol.value = '100';
    vol.className = 'stem-vol';
    vol.setAttribute('aria-label', `${s.name} volume`);
    const pct = document.createElement('span');
    pct.className = 'stem-pct'; pct.textContent = '100%';
    vol.addEventListener('input', () => {
      s.vol = vol.value / 100;
      pct.textContent = `${vol.value}%`;
      if (state.playing) {
        const node = state.nodes.find(n => n.stem === s);
        if (node) node.gain.gain.value = audible(s) ? s.vol : 0;
      }
    });

    const wav = document.createElement('button');
    wav.type = 'button'; wav.className = 'pill'; wav.textContent = 'WAV';
    wav.setAttribute('aria-label', `Download ${s.name} as WAV`);
    wav.addEventListener('click', () => download(encodeWavFromInt16(s.left, s.right, s.sampleRate), `${baseName()} - ${s.name}.wav`));

    const mp3 = document.createElement('button');
    mp3.type = 'button'; mp3.className = 'pill'; mp3.textContent = 'MP3';
    mp3.setAttribute('aria-label', `Download ${s.name} as MP3`);
    mp3.addEventListener('click', () => {
      try {
        const L = toF32(s.left), R = s.right ? toF32(s.right) : null;
        const blob = encodeMp3(R ? [L, R] : [L], s.sampleRate, 192);
        download(blob, `${baseName()} - ${s.name}.mp3`);
      } catch (e) {
        toast(`MP3 export failed — ${e.message}`, 'err');
      }
    });

    row.append(nm, solo, mute, vol, pct, wav, mp3);
    stemList.appendChild(row);
  });
}

function toF32(i16) {
  const f = new Float32Array(i16.length);
  for (let i = 0; i < i16.length; i++) f[i] = i16[i] / 32768;
  return f;
}

async function downloadZip() {
  if (state.zipBusy || !state.stems.length) return;
  const bytes = state.stems.reduce((a, s) => a + 44 + s.left.length * (s.right ? 4 : 2), 0);
  if (bytes > 200 * 1024 * 1024) {
    toast('That would be a very large ZIP in one go — download the stems one at a time instead.', 'err');
    return;
  }
  state.zipBusy = true;
  btnZip.disabled = true;
  btnZip.textContent = 'Packing…';
  try {
    const files = [];
    for (const s of state.stems) {
      const blob = encodeWavFromInt16(s.left, s.right, s.sampleRate);
      files.push({ name: `${baseName()} - ${s.name}.wav`, data: new Uint8Array(await blob.arrayBuffer()) });
    }
    download(makeZip(files), `${baseName()} - stems.zip`);
    toast('ZIP ready — check your downloads', 'ok');
  } catch (e) {
    toast(`Could not build the ZIP — ${e.message}`, 'err');
  } finally {
    state.zipBusy = false;
    btnZip.disabled = false;
    btnZip.textContent = 'Download all (ZIP)';
  }
}

/* ═══════════ PLAYER ═══════════ */
function audible(s) {
  const anySolo = state.stems.some(x => x.solo);
  if (s.mute) return false;
  return anySolo ? s.solo : true;
}
function audioBufOf(s) {
  if (s.ab) return s.ab;
  const ctx = ensureCtx();
  const n = s.left.length;
  const ab = ctx.createBuffer(2, n, s.sampleRate);
  const L = ab.getChannelData(0), R = ab.getChannelData(1);
  const r = s.right || s.left;
  for (let i = 0; i < n; i++) { L[i] = s.left[i] / 32768; R[i] = r[i] / 32768; }
  s.ab = ab;
  return ab;
}
function position() {
  if (!state.playing) return state.offset;
  const ctx = ensureCtx();
  return Math.min(state.duration, state.offset + (ctx.currentTime - state.startCtx));
}
function startPlayback(from) {
  const ctx = ensureCtx();
  if (ctx.state === 'suspended') ctx.resume();
  state.nodes = [];
  state.stems.filter(audible).forEach(s => {
    const src = ctx.createBufferSource();
    src.buffer = audioBufOf(s);
    const gain = ctx.createGain();
    gain.gain.value = s.vol;
    src.connect(gain); gain.connect(engine.master.input);
    try { src.start(0, Math.min(from, Math.max(0, state.duration - 0.02))); } catch (_) { src.start(0); }
    state.nodes.push({ src, gain, stem: s });
  });
  state.offset = from;
  state.startCtx = ctx.currentTime;
  state.playing = true;
  playBtn.textContent = '❚❚';
  playBtn.setAttribute('aria-label', 'Pause');
  tick();
}
function stopPlayback(reset) {
  state.nodes.forEach(n => { try { n.src.stop(); } catch (_) { } try { n.src.disconnect(); n.gain.disconnect(); } catch (_) { } });
  state.nodes = [];
  if (state.playing) state.offset = position();
  state.playing = false;
  cancelAnimationFrame(state.raf);
  playBtn.textContent = '▶';
  playBtn.setAttribute('aria-label', 'Play');
  if (reset) { state.offset = 0; drawWave(0); tCur.textContent = '0:00'; }
}
function restartIfPlaying() {
  if (!state.playing) { drawWave(state.duration ? position() / state.duration : 0); return; }
  const pos = position();
  stopPlayback(false);
  startPlayback(pos);
}
function seekTo(seconds) {
  const clamped = Math.max(0, Math.min(state.duration, seconds));
  if (state.playing) { stopPlayback(false); startPlayback(clamped); }
  else { state.offset = clamped; drawWave(state.duration ? clamped / state.duration : 0); tCur.textContent = fmtTime(clamped, false); }
}
function tick() {
  if (!state.playing) return;
  const pos = position();
  const frac = state.duration ? pos / state.duration : 0;
  tCur.textContent = fmtTime(pos, false);
  waveCanvas.setAttribute('aria-valuenow', String(Math.round(frac * 100)));
  waveCanvas.setAttribute('aria-valuetext', `${fmtTime(pos, false)} of ${fmtTime(state.duration, false)}`);
  drawWave(frac);
  if (pos >= state.duration - 0.03) { stopPlayback(true); return; }
  state.raf = requestAnimationFrame(tick);
}

/* waveform */
function computePeaks(ab, buckets = 720) {
  const L = ab.getChannelData(0);
  const R = ab.numberOfChannels > 1 ? ab.getChannelData(1) : L;
  const n = L.length;
  const min = new Float32Array(buckets), max = new Float32Array(buckets);
  const per = n / buckets;
  const step = Math.max(1, Math.floor(per / 160));
  for (let b = 0; b < buckets; b++) {
    const s = Math.floor(b * per), e = Math.min(n, Math.max(s + 1, Math.floor((b + 1) * per)));
    let mn = 1e9, mx = -1e9;
    for (let i = s; i < e; i += step) {
      const v = (L[i] + R[i]) * 0.5;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    if (mn > mx) { mn = 0; mx = 0; }
    min[b] = mn; max[b] = mx;
  }
  return { min, max };
}
function drawWave(progress) {
  if (!state.peaks) return;
  const dpr = window.devicePixelRatio || 1;
  const w = waveCanvas.clientWidth || 600;
  const h = waveCanvas.clientHeight || 74;
  if (waveCanvas.width !== Math.round(w * dpr) || waveCanvas.height !== Math.round(h * dpr)) {
    waveCanvas.width = Math.round(w * dpr);
    waveCanvas.height = Math.round(h * dpr);
  }
  const g = waveCanvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const { min, max } = state.peaks;
  const buckets = min.length;
  const bw = w / buckets;
  const mid = h / 2;
  const playedX = w * progress;
  for (let i = 0; i < buckets; i++) {
    const x = i * bw;
    const top = mid - Math.max(1.2, max[i] * mid * 0.94);
    const bot = mid - Math.min(-1.2, min[i] * mid * 0.94);
    g.fillStyle = x <= playedX ? '#5fe6ee' : 'rgba(255,255,255,.22)';
    g.fillRect(x, top, Math.max(1, bw - 0.6), bot - top);
  }
  g.fillStyle = '#ffffff';
  g.fillRect(Math.min(w - 1.5, playedX), 0, 1.5, h);
}

playBtn.addEventListener('click', () => {
  if (!state.stems.length) return;
  if (state.playing) stopPlayback(false);
  else startPlayback(position() >= state.duration - 0.05 ? 0 : position());
});
waveCanvas.addEventListener('pointerdown', e => {
  if (!state.duration) return;
  const r = waveCanvas.getBoundingClientRect();
  seekTo(((e.clientX - r.left) / r.width) * state.duration);
});
waveCanvas.addEventListener('keydown', e => {
  if (!state.duration) return;
  if (e.key === 'ArrowRight') { e.preventDefault(); seekTo(position() + 5); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); seekTo(position() - 5); }
  else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); playBtn.click(); }
});
window.addEventListener('resize', () => { if (state.peaks && !results.hidden) drawWave(state.duration ? position() / state.duration : 0); });

/* ═══════════ BUTTONS ═══════════ */
runBtn.addEventListener('click', run);
btnZip.addEventListener('click', downloadZip);
btnAgain.addEventListener('click', () => { resetResults(); showPicker(true); updateRunBtn(); });
btnNew.addEventListener('click', () => { clearFile(); scrollInto(uploadCard); });
el('btnClear').addEventListener('click', clearFile);
el('btnReplace').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', e => handleFile(e.target.files && e.target.files[0]));

['dragenter', 'dragover'].forEach(ev => dropzone.addEventListener(ev, e => {
  e.preventDefault(); dropzone.classList.add('is-drag');
}));
['dragleave', 'drop'].forEach(ev => dropzone.addEventListener(ev, e => {
  e.preventDefault(); dropzone.classList.remove('is-drag');
}));
dropzone.addEventListener('drop', e => {
  const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (f) handleFile(f);
});

/* ═══════════ INIT ═══════════ */
function updateModeFlags() {
  const flag = document.querySelector('[data-flag="browser-ai"]');
  if (flag) {
    flag.hidden = !MOBILE;
    if (MOBILE) flag.textContent = 'Needs a desktop computer';
  }
}
updateModeFlags();
if (!MOBILE) selectMode(document.querySelector('[data-mode="browser-ai"]'));
else selectMode(document.querySelector('[data-mode="instant"]'));
refreshModelCacheState();
updateRunBtn();

/* the below-tool sections are collapsed — open the #features fold when that anchor is used
   (from this page's nav or from ./#features links on faq/privacy/terms/how-to/…) */
function openFeaturesFold() {
  const fold = el('features');
  if (fold && !fold.open) fold.open = true;
}
if (location.hash === '#features') openFeaturesFold();
document.addEventListener('click', e => {
  const a = e.target && e.target.closest && e.target.closest('a[href="#features"]');
  if (a) openFeaturesFold();
});

/* one-time backend note for the browser-AI option */
aiProbe().then(cap => {
  const note = el('browserAiNote');
  if (!note) return;
  if (MOBILE) { note.textContent = 'Desktop browsers only — phones do not have the memory for the full AI model.'; return; }
  note.textContent = cap && cap.webgpu
    ? 'Runs on this device with WebGPU. If the model is not cached yet, the first split downloads about 166 MB once and your browser keeps it.'
    : 'Runs on this device on the CPU (WebGPU is unavailable here — it still works, just slower). If the model is not cached yet, the first split downloads about 166 MB once.';
}).catch(() => { });
