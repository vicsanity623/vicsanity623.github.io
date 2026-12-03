# PRISM Audio Studio

PRISM is a static, browser-based stem splitter and multitrack editor, with public guide and policy pages. Local DSP and browser AI stay on the visitor's device. Optional Remote Mac models upload selected audio to the owner's iMac over HTTPS, only after Google sign-in and explicit consent.

## What runs in the browser

- **HTDemucs-FT** and **HTDemucs**: ONNX models loaded by ONNX Runtime Web. A visitor downloads the selected model from Hugging Face on first use (about 166 MB for HTDemucs-FT); the browser caches it locally when possible.
- **Fast / Studio / Deep**: DSP-based separation modes that do not require the AI model download.
- **Mobile safeguard**: on-device AI inference is disabled on phones and tablets because the 166 MB model and inference memory can kill/reload mobile tabs. DSP modes remain available; Remote Mac jobs are offered for short clips when the iMac is online.
- **Remote Mac queue**: optional MDX-Net Voc-FT/Main, HTDemucs-FT, HTDemucs and HTDemucs-6S inference via `server/remote_gateway.py`. One active job, bounded queue, Firebase ID-token verification; the iMac model servers stay loopback-only.
- **Editor**: multitrack timeline, effects, frequency tools, analysis and WAV/MP3/project export.
- **MDX-Net is not an in-browser model.** When configured and online, the remote Mac queue offers MDX-Net and additional Demucs models. It requires a running iMac/Funnel and explicitly uploads the selected audio for processing.

The editor itself is served from `studio/`; the public entry point is `index.html`. The local AI model weights are not checked into this repository.

## Hosting

### GitHub Pages

This repo is structured for a user-site at `https://vicsanity623.github.io/`.

1. Push the repository to `vicsanity623/vicsanity623.github.io`.
2. In **Settings → Pages**, choose the `main` branch and `/ (root)`.
3. Confirm `https://vicsanity623.github.io/ads.txt` is reachable and the publisher ID matches the AdSense account.

`.nojekyll`, `robots.txt` and `sitemap.xml` are included.

### Firebase Hosting

`firebase.json` is configured to serve this directory as static files. To deploy to a Firebase Hosting site, select or create the Firebase project/site in the Firebase CLI, then run:

```sh
firebase login
firebase use --add
firebase deploy --only hosting
```

No Cloud Functions or Firebase Storage is required. Browser-model weights are fetched by each user's browser from Hugging Face. The optional Mac inference gateway is a separate service; see `server/README.md`. Review hosting and Tailscale Funnel transfer limits before promoting a high-traffic site.

## AdSense

The approved publisher Auto-Ads script is included on the landing page and informational pages; `ads.txt` is retained. The editor does not inject ads over its full-screen controls. Ad display is still controlled by the AdSense account, page eligibility, consent requirements and Google's crawl/review timing; publishing the script does not guarantee immediate ad serving or revenue.

## Google sign-in

The previous Firebase project's Google Authentication config is retained as an optional sign-in. Local editing does not require login; Remote Mac processing requires Google sign-in and the server verifies the Firebase ID token. `vicsanity623.github.io` is already listed under **Firebase Authentication → Settings → Authorized domains**. The Firebase client config is public by design; never put server credentials in the client.

## Legal and attribution

See `privacy.html`, `terms.html` and `studio/NOTICE.md`. The policy pages should be reviewed for the actual AdSense consent setup, hosting configuration and applicable law before publication. The editor and third-party components retain their respective notices and licenses.

## itch.io launch kit

`promo/itch/PAGE-COPY.md` contains ready-to-paste project copy and setup details; `promo/itch/UPLOAD-CHECKLIST.md` has the publishing checklist. The cover, four real editor screenshots and short workflow GIF are in `promo/itch/assets/`. The itch page should link to the approved site rather than embed a second copy of the app.

## Local development

Serve the repository over HTTP(S), rather than opening the HTML files directly, so ES modules, workers, browser storage and ONNX assets work:

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000/`. Some browser AI features require HTTPS or localhost and sufficient memory.
