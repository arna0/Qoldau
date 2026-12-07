# Qolqanat — Hands-Free Web Assistant (Chrome Extension MV3)

A Manifest V3 Chrome Extension designed for children with motor impairments (cerebral palsy, tremors) to enable hands-free web browsing via voice commands and head-tracking from Chrome's Side Panel.

## Architecture (MV3 Compliant)

- **Side Panel (`sidepanel.html`, `src/sidepanel/`)**: Hosts the Jarvis-style assistant UI, Web Speech API voice controller, and local MediaPipe FaceLandmarker (`@mediapipe/tasks-vision`) execution.
- **Background Service Worker (`src/background.js`)**: Configures `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`.
- **Content Script (`src/content.js`)**: Bundled as a self-contained IIFE script injected into `<all_urls>` to execute safe DOM actions and visual feedback.
- **Local-Only WASM & Models (`public/wasm/`, `public/models/`)**: Bundled directly into `dist/` with CSP `'wasm-unsafe-eval'` — zero external CDN dependencies.

## Quick Start

```bash
npm install
npm run build
```

Load `dist/` via `chrome://extensions` → **Developer mode** → **Load unpacked**.

## Live Automated E2E Tests (Visible Chrome)

```bash
npm run test:live
```

Launches a real visible Google Chrome session with `dist/` loaded, verifies MV3 manifest & CSP compliance, sends live `PING` commands from the Side Panel to an active webpage, confirms the 1-second glowing viewport border flash & cleanup, and checks restricted-page safety handling.
