# Qolqanat — Hands-Free Web Assistant (Chrome Extension MV3)

A Manifest V3 Chrome Extension designed for children with motor impairments (cerebral palsy, tremors) to enable hands-free web browsing via voice commands and head-tracking from Chrome's Side Panel.

## Implemented Capabilities

### Step 1 — Extension Skeleton (MV3 + Side Panel + Tab Messaging)
- Manifest V3 with `sidePanel`, `activeTab`, `scripting`, `storage`, `tabs`, and `'wasm-unsafe-eval'` CSP (zero external CDNs).
- Background Service Worker (`src/background.js`) opening the Side Panel on extension icon click.
- Minimalist Jarvis-style Side Panel (`sidepanel.html`, `src/sidepanel/`) with pulsing status orb, command log, and auto-injection recovery.

### Step 2 — Universal Webpage Interaction Engine (`src/content.js` & `src/content.css`)
- **Shadow DOM CSS Isolation:** All overlays render inside an isolated `#qolqanat-overlay-host` Shadow Root (`z-index: 2147483647`, `pointer-events: none`) so host styles never interfere and host layouts never shift.
- **Smart Element Detection & Numbering (`SHOW_NUMBERS` / `HIDE_NUMBERS`):** Scans visible, non-occluded interactive elements (`a`, `button`, `input`, `textarea`, `select`, `[role="button"]`, `[onclick]`, etc.), renders high-contrast color-coded badges (`1, 2, 3...`), and smoothly updates positions via `requestAnimationFrame` on scroll/resize.
- **Action Handlers:**
  - `CLICK_NUMBER(n)`: Highlights target for 300 ms, triggers realistic `.focus()` + `.click()`, and tracks active editable inputs.
  - `SCROLL(direction, amount)`: Smooth vertical scrolling (`up`, `down`, `top`, `bottom`) with SPA scroll-container fallback.
  - `TYPE_TEXT(text, submit)`: React/YouTube/Google-compatible native value setter + `input` & `change` events + optional `Enter` form submission.
  - `HIGHLIGHT_NEAREST(normX, normY)` & `TRIGGER_MAGNET_CLICK`: Smooth custom cursor with 80 px magnetic snapping, target label pill, and click ripple.

### Step 3 — "Jarvis" Voice Assistant (`src/sidepanel/voiceParser.js` & `src/sidepanel/voiceAssistant.js`)
- **Continuous Speech Recognition:** Runs `SpeechRecognition` / `webkitSpeechRecognition` with `continuous = true`, `interimResults = true`, automatic restart on `onend`/recoverable errors, and live switching between **English (`en-US`)**, **Russian (`ru-RU`)**, and **Kazakh (`kk-KZ`)** (persisted via `chrome.storage.local`).
- **Wake-Word Activation & Chained Commands:** Standby mode listens for `"Jarvis"`, `"Assistant"`, `"Джарвис"`, and `"Көмек"`, animates the orb, speaks a localized TTS confirmation, and opens an 8-second active command window with a live countdown bar (also executes chained phrases like `"Jarvis, click three"` or `"Көмек, бірді бас"`).
- **Deterministic Multilingual Command Parser:** Instant zero-LLM mapping for `Show numbers`, `Hide numbers`, `Click / Open [number]` (digits + EN/RU/KK spoken words up to 99), `Scroll up / down`, `Back` (`chrome.tabs.goBack`), `Type / Search [text]`, and `Sleep / Stop`.
- **Dual-Layer TTS Self-Echo Guard:** Mutes/pauses recognition while `speechSynthesis` is speaking plus a 400 ms acoustic tail cooldown and watchdog cleanup (preventing Chrome's stuck-`speaking` deadlock).

### Step 4 — Local MediaPipe Head-Tracking + Tremor Smoothing + 1.2s Dwell-Click (`src/sidepanel/headFilter.js` & `src/sidepanel/headTracker.js`)
- **100% Local Offline Execution (0 CDN Requests):** Bundles `@mediapipe/tasks-vision` `.wasm` runtimes in `public/wasm/` and `face_landmarker.task` in `public/models/` directly into `dist/`.
- **Real-Time Nose Tracking:** Captures webcam video inside the Side Panel (`getUserMedia({ video: true })`), blends nose tip (landmark `1`) + nose bridge (landmark `6`) with natural horizontal mirroring, and renders a live mirrored preview + calibration guide canvas.
- **5-Second Guided Calibration:** Center → Left → Right → Up → Down (`minX, maxX, minY, maxY` trimmed at 5th/95th percentile) maps small 3–5 cm head movements to the full `0..1` screen and persists to `chrome.storage.local`.
- **Tremor & Spasticity Filter:** Configurable Exponential Moving Average (EMA, default `α = 0.15`) + adaptive deadzone threshold controlled live via the **Tremor Smoothing** slider.
- **1.2-Second Dwell-Click + Circular SVG Ring:** Streams smoothed coordinates via `HIGHLIGHT_NEAREST`, fills a smooth circular SVG progress ring around the magnetized cursor on the webpage over 1.2s, triggers `TRIGGER_MAGNET_CLICK`, and enforces post-click cooldown.

### Step 5 — "Critical Mode" (Non-Medical Safety & Support Mode) (`src/sidepanel/safetyMonitor.js` & `src/sidepanel/criticalMode.js`)
- **Configurable Ergonomic Anomaly Triggers (No Medical Diagnosis):**
  - **Trigger A:** Face drops below calibrated lower bound or disappears from frame for `4+ seconds`.
  - **Trigger B:** High-amplitude erratic spikes lasting `3+ seconds` followed by prolonged freeze / unresponsiveness.
- **Two-Phase Calm Flow:**
  - **Phase 1 (6-Second Soft Check-In):** Gently dims both the Side Panel and active webpage (calm non-flashing Shadow DOM veil), speaks calmly via TTS (*"Are you okay? Say 'Cancel' or look at the screen if you don't need help."*), shows a large 6-second countdown and a giant **"I'm Okay (Cancel)"** button, and supports instant wake-word-free voice cancel (`Cancel` / `Отмена` / `Тоқта`) or steady look-at-screen auto-recovery.
  - **Phase 2 (SOS Support Card):** Displays trusted contact from test settings, plays a gentle sensory-safe Web Audio chime (with **Mute Chime** toggle), triggers an optional configurable **Webhook URL** or **Telegram Bot API** notification, and saves a timestamped local event log (`chrome.storage.local`).
- **Live Pitch Safety Net & Privacy:** Discreet **`Ctrl+Shift+S`** hotkey + **Simulate Critical Mode** button for reliable stage demos, plus an always-visible Privacy Badge confirming 100% local in-browser camera processing.

### v1.0.0 — 10/10 Production Hardening & Design Polish
- **1-Click Hardware Setup (`permissions.html`):** Dedicated extension onboarding tab with live webcam preview + microphone level meter that permanently unlocks Chrome Side Panel Camera & Microphone permissions (plus `headTracker.js` unhide-before-play video decoding fix).
- **High-FPS YouTube / SPA Engine:** 300 ms spatial bounding-box cache + `MutationObserver` invalidation, open Shadow DOM traversal (`querySelectorAllDeep` + `deepElementFromPoint`), and smart SPA search submit button fallback.
- **Head-Only Hands-Free Edge-Scroll + Live Tremor Sparkline:** Top/bottom 8% edge-scroll zones let non-speaking users scroll webpages with head movement alone, while a real-time dual-line sparkline compares Raw vs Smoothed coordinates live.
- **Global `Ctrl+Shift+S` Hotkey & Tab-Sync:** Registered via MV3 `commands` so Critical Mode triggers even when a webpage has focus, plus automatic `Show Numbers` sync on tab switch/navigation, extended voice commands (`New tab`, `Close tab`, `Refresh`, `Calibrate`), audio-guided calibration cues, and webhook URL validation + **Test Alert**.

## Quick Start & Live Tests

```bash
npm install
npm run build      # Builds ready-to-load MV3 extension into dist/ (with local WASM & model)
npm test           # Runs 21 unit tests + build + 23 live visible Chrome E2E tests (44 total)
```

Load `dist/` via `chrome://extensions` → **Developer mode** → **Load unpacked**, then click **Setup** (or the **Allow** banner) in the Side Panel to grant Camera & Microphone permissions in 1 click.
