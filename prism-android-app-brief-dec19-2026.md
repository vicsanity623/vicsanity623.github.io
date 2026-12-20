# PRISM Android App — Build Brief (for Molty / OpenClaw)

Date: Dec 19, 2026. Owner: Vic. Goal: a native Android redesign of the PRISM stem-splitter tool (currently GitHub Pages at vicsanity623.github.io) that looks and feels genuinely good on Android, delivered as a sideloadable APK Vic can install and test. No Play Store submission in this pass.

## Product in one line
Free AI stem splitter: pick a song, choose a split, get clean full-length stems. No account, no credits, no paywall, no preview-only export trap.

## Source of truth
- Existing web tool + repo (vicsanity623/audioStems) for model inventory and backend/queue API. Verify from code before writing copy:
  - 6-stem Demucs core (iMac queue), 4-stem Demucs FT (iMac queue), 2-stem MDX (iMac queue), basic browser DSP modes Fast/Deep/Studio.
  - Confirm how the web client talks to the iMac queue (endpoint, upload format, job polling, result download) and reuse that contract. Do not invent a new backend.
- If the queue API cannot be reached from a phone on the same network / over the internet as currently configured, say so plainly in the report and build the UI against a mock/fixture job so Vic can still judge the design, with the real endpoint as a single config value.

## Design direction
Clean dark app feel, like the iOS reference Vic supplied: near-black background, dark gray rounded cards, one bright accent for primary actions, big readable type, generous spacing, nothing competing. Native Android patterns (Material 3, bottom-safe layouts, proper back behavior, system file picker, share sheet) — not a WebView wrapper of the website. Match the clarity, do not copy any other app's branding or assets.

## Screens
1. **Home / Add file:** PRISM wordmark, one-line promise, big Add Files button + drag/drop equivalent (file picker, recent files). Accepted formats/size stated plainly. Recent jobs list below if any.
2. **Select split:** large tappable cards — 6-stem, 4-stem, 2-stem, and instant/basic modes labeled honestly. Each card: stems in plain words, quality/speed hint, where it runs (queue vs on-device/basic).
3. **Processing:** file card with name, status in words (Uploading % → Queued → Processing % → Done), cancel, honest wait copy. Survives rotation/backgrounding without losing the job.
4. **Results player:** play/pause, waveform with progress, current/total time; per-stem rows with name, Solo, Mute, volume slider, download/export per stem; Export All (ZIP or folder) if feasible. WAV + MP3. Full length, always exportable.
5. **Settings/about (minimal):** server endpoint display, app version, privacy note stating only what is true about uploaded files.

## Rules
- No paywall, no account, no credits/minutes UI, no ads in this test build.
- Plain-English errors (bad file, server offline, queue busy) with a next step; never a frozen spinner or raw error code.
- Large tap targets, labels on controls, readable contrast, works one-handed.
- Keep the APK self-contained and signed with a debug/test key Vic can sideload; state package name, version, min Android version, and APK size.
- Do not publish to Play, do not change the website, do not touch ad code.

## Deliverables
- Sideloadable APK file + exact install steps for Vic's phone.
- Screenshots: home, split picker, processing, results (portrait).
- Report: stack chosen and why, how the queue API is called, what is real vs mocked, test evidence (one real file end-to-end if endpoint reachable; otherwise fixture job), known gaps, and what a Play-ready version would still need.
