/* PRISM — remote Mac inference client (anonymous by default; sign-in optional) */

function baseUrl() {
  return String(window.PRISM_REMOTE_AI?.baseUrl || "").replace(/\/+$/, "");
}

// The queue is open to anyone. A Google sign-in is optional — when present it
// is attached for a higher per-day allowance; when absent the request is anonymous.
async function getToken() {
  try {
    return (await window.PRISM_AUTH?.getIdToken?.()) || null;
  } catch (_) {
    return null;
  }
}

function authHeaders(token, extra = {}) {
  return token ? { ...extra, Authorization: `Bearer ${token}` } : { ...extra };
}

export async function probeRemoteServer(timeoutMs = 1600) {
  const base = baseUrl();
  if (!base) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const response = await fetch(base + "/api/health", { signal: ctrl.signal, cache: "no-store" });
    if (!response.ok) return null;
    const data = await response.json();
    return data && Array.isArray(data.availableModels) ? data : null;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function parseBundle(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 12 || !String.fromCharCode(...bytes.subarray(0, 7)).startsWith("PRISMF1")) {
    throw new Error("The Mac server returned an invalid stem bundle.");
  }
  const view = new DataView(buffer);
  let offset = 8;
  const metaLength = view.getUint32(offset, true); offset += 4;
  const meta = JSON.parse(new TextDecoder().decode(bytes.subarray(offset, offset + metaLength)));
  offset += metaLength;
  const stems = {};
  for (let i = 0; i < meta.stems.length; i++) {
    const nameLength = view.getUint32(offset, true); offset += 4;
    const name = new TextDecoder().decode(bytes.subarray(offset, offset + nameLength)); offset += nameLength;
    const dataLength = Number(view.getBigUint64(offset, true)); offset += 8;
    if (!Number.isSafeInteger(dataLength) || dataLength < 0 || offset + dataLength > bytes.length) {
      throw new Error("The Mac server returned a truncated stem bundle.");
    }
    stems[name] = bytes.slice(offset, offset + dataLength);
    offset += dataLength;
  }
  return { meta, stems };
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export async function separateWithRemoteServer(wavBytes, modelId, onProgress, signal) {
  const base = baseUrl();
  if (!base) throw new Error("The Mac inference server is not configured.");
  const token = await getToken();
  const startResponse = await fetch(`${base}/api/jobs?model=${encodeURIComponent(modelId)}`, {
    method: "POST",
    headers: authHeaders(token, { "Content-Type": "audio/wav" }),
    body: wavBytes,
    signal
  });
  if (!startResponse.ok) {
    const details = await startResponse.json().catch(() => ({}));
    throw new Error(details.error || `Mac server rejected the job (HTTP ${startResponse.status}).`);
  }
  const job = await startResponse.json();
  if (!job.jobId) throw new Error("The Mac server did not return a job ID.");
  onProgress?.(0.02, job.queuePosition > 1 ? `queued on your iMac · position ${job.queuePosition}` : "queued on your iMac");

  const deadline = Date.now() + 20 * 60 * 1000;
  while (Date.now() < deadline) {
    await wait(1800);
    const statusResponse = await fetch(`${base}/api/jobs/${encodeURIComponent(job.jobId)}`, {
      headers: authHeaders(token),
      cache: "no-store",
      signal
    });
    if (!statusResponse.ok) {
      const details = await statusResponse.json().catch(() => ({}));
      throw new Error(details.error || `Could not check job status (HTTP ${statusResponse.status}).`);
    }
    const status = await statusResponse.json();
    if (status.state === "queued") {
      onProgress?.(0.08, status.queuePosition > 0 ? `waiting in iMac queue · position ${status.queuePosition}` : "waiting in iMac queue");
      continue;
    }
    if (status.state === "processing") {
      onProgress?.(null, `processing on your iMac · ${status.model || modelId}`);
      continue;
    }
    if (status.state === "error") throw new Error(status.error || "Remote separation failed.");
    if (status.state === "done" || status.state === "downloaded") {
      onProgress?.(0.94, "downloading stems from your iMac…");
      const resultResponse = await fetch(`${base}/api/jobs/${encodeURIComponent(job.jobId)}/result`, {
        headers: authHeaders(token),
        cache: "no-store",
        signal
      });
      if (!resultResponse.ok) throw new Error(`Could not download results (HTTP ${resultResponse.status}).`);
      return parseBundle(await resultResponse.arrayBuffer());
    }
  }
  throw new Error("Remote separation timed out. Check the project page and try again.");
}
