# Qolqanat 2.0 — Hands-Free Web Assistant (Chrome Extension MV3)

**Qolqanat** is a Manifest V3 Chrome Extension designed specifically for people and children with motor, tremor, or speech limitations to browse any website hands-free from Chrome's Side Panel.

## Key Features

### 1. Dynamic Google Gemini AI Voice Brain (`EN` / `RU` / `KZ`)
- **Zero Hardcoding with Free Gemini API:** Connect a free Google AI Studio API key (`gemini-flash-lite-latest`, `gemini-flash-latest`, `gemini-2.5-flash-lite`, or `gemini-2.5-flash`) in the **AI** tab.
- **Page-Aware Actions & Live Spoken Replies:** Gemini inspects the current page title, visible interactive buttons/inputs, and readable page text (`GET_PAGE_CONTEXT`) to:
  - Click any button by meaning or synonym (*"Press the login button"*, *"Нажми воспроизвести"*).
  - Open websites or search directly (*"Search jazz on YouTube"*, *"Open Wikipedia"*).
  - Summarize or answer questions about the current page aloud in **English**, **Russian**, or **Kazakh**.
  - Support both **Wake-Word** (`"Jarvis"`, `"Assistant"`, `"Джарвис"`, `"Көмек"`) and **Direct** listening modes, plus an **"Ask Jarvis"** text bar for microphone-free use.
- **Instant Offline Fallback:** Works out of the box even without an API key using the fast deterministic multilingual parser (`Show numbers`, `Click 3`, `Scroll down`, `Go back`, `Type ...`, `Sleep`) and dual-layer TTS self-echo muting.

### 2. Accurate Between-Eyes Head Mouse + Face Click Gestures (100% Local)
- **Between-Eyes Tracking Point:** Tracks the stable midpoint between the eyes (glabella landmark `168` + inner eye corners `133` & `362`) via 100% bundled offline `@mediapipe/tasks-vision` WASM & `face_landmarker.task` (0 external CDN requests). Because this anchor stays steady during jaw/mouth movement, cursor accuracy stays locked even while talking or gesturing.
- **Hands-Free Click Gestures:** Uses MediaPipe face blendshapes with hysteresis, hold duration, and cooldown (freezing cursor drift while holding) so you can click instantly without waiting:
  - **Long Blink** (400 ms deliberate blink — ignores natural 100–150 ms blinks)
  - **Open Mouth** (300 ms jaw open)
  - **Smile** (350 ms smile)
  - **1.2-Second Dwell-Click** (optional toggle with circular SVG progress ring)
- **Tremor Smoothing, Calibration & Edge-Scroll:** 5-second audio-guided personal range calibration (`Center → Left → Right → Up → Down`), live **EMA (`α = 0.15`) + Deadzone** tremor filter with Raw vs. Smooth sparkline, 80 px magnetic snapping, and top/bottom 8% edge-scrolling.

### 3. Universal Shadow DOM Webpage Interaction Engine
- All overlays (numbered badges, magnetic cursor, 1.2s circular dwell ring, edge-scroll pill, calm check-in veil) render inside an isolated `#qolqanat-overlay-host` Shadow Root (`z-index: 2147483647`, `pointer-events: none`).
- Traverses open Shadow DOM trees (YouTube/Polymer, modern SPAs) with a 300 ms spatial bounding-box cache and React/Vue-safe native value setters.

### 4. Non-Medical Critical Mode (Calm Safety Check-In)
- **Ergonomic Anomaly Detection:** Detects prolonged out-of-frame/drop (`4+ s`) or sustained erratic spikes + unresponsiveness (`3+ s`). *Strictly a non-medical accessibility helper — makes no medical diagnosis.*
- **Two-Phase Calm Flow:**
  - **Phase 1 (6s Soft Check-In):** Gently dims Side Panel and webpage (non-flashing), asks *"Are you okay?"* via TTS, and supports giant **I'm Okay (Cancel)** button, wake-word-free voice `"Cancel"`, or steady look-at-screen recovery.
  - **Phase 2 (Support Card):** Displays trusted contact, gentle muteable Web Audio chime, local `chrome.storage.local` event log, and optional Webhook / Telegram Bot notification.
- **Live Demo Hotkey:** Global **`Ctrl+Shift+S`** shortcut works even when a webpage has focus.

### 5. Accessible Glassmorphism UI & 1-Click Hardware Setup
- **Daccord Midnight-Indigo Glassmorphism:** High-contrast translucent surfaces, centered 3D voice-reactive Jarvis sphere, live cyan–magenta horizontal audio waveform, oversized `48–52 px` tap targets, **`A+` Extra Large Text** toggle, and collapsible `"What can I say?"` guide.
- **1-Click Setup (`permissions.html`):** Dedicated setup tab with live camera preview and microphone meter permanently unlocks Chrome Side Panel permissions.

## Quick Start

```bash
npm install
npm run build      # Builds ready-to-load MV3 extension into dist/
npm test           # Runs all unit tests, builds dist/, and runs live Chrome E2E tests
```

1. Open `chrome://extensions`, enable **Developer mode**, and click **Load unpacked** → select `dist/`.
2. Click the **Qolqanat** toolbar icon to open the Side Panel.
3. Click **Setup** (or **Allow**) once to grant Camera & Microphone permissions.
4. *(Optional, Free)* Open the **AI** tab, click **Get a free key at Google AI Studio**, paste your key (`AIza...`), click **SAVE**, and tap **Test AI**.

## Privacy
- **Camera video is processed 100% locally in your browser and never leaves your device.**
- When Gemini AI is enabled with your own key, only your spoken/typed request, the current page title/URL, and visible button names/text are sent to Google's Gemini API. Without a key, Qolqanat runs 100% offline.
