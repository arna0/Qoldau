<p align="center">
  <img src="public/icons/icon128.png" width="96" height="96" alt="Qolqanat Logo" />
</p>

<h1 align="center">Qolqanat 2.0 — Hands-Free Web Assistant</h1>

<p align="center">
  <strong>Pupil &amp; Head Tracking · Mila Voice (EN / RU / KZ) · Google Gemini Screen Vision · Calm Safety Check-In</strong>
</p>

<p align="center">
  <a href="https://github.com/arna0/Qolqanat/raw/main/releases/qolqanat-chrome-extension.zip">
    <strong>⬇ Download Qolqanat for Google Chrome (.zip)</strong>
  </a>
</p>

---

**Qolqanat** (*helping wing*) is a Manifest V3 Chrome Extension built for people and children with motor, tremor, or speech limitations to browse any website hands-free from Chrome's Side Panel.

## Install in Google Chrome (30 Seconds)

1. **[Download `qolqanat-chrome-extension.zip`](https://github.com/arna0/Qolqanat/raw/main/releases/qolqanat-chrome-extension.zip)** and unzip it to a folder on your computer.
2. Open Chrome and go to `chrome://extensions`.
3. Turn on **Developer mode** (top-right switch).
4. Click **Load unpacked** and select the unzipped folder (`manifest.json` inside).
5. Pin **Qolqanat** in the Chrome toolbar, click its icon to open the Side Panel, and tap **Setup** (or **Allow**) once to grant Camera & Microphone permissions.

> *(Optional, Free)* Open the **AI** tab, click **Get a free key at Google AI Studio**, paste your key (`AIza...`), click **SAVE**, and tap **Test AI** to unlock dynamic Google Gemini voice & screen-vision navigation.

---

## Key Features

### 1. 3D Eye-Gaze & 5-Point On-Page Pointer (100% Local)
- **True Gaze-Point Tracking (Default):** Tracks **where you are looking on the visible webpage** — not where your face sits in the webcam — by fusing MediaPipe's neural `eyeLook*` gaze blendshapes, 3D head yaw/pitch angles, and pupil-in-socket iris offsets (`468` & `473`) with automatic blink-freeze (`EAR < 0.14`). Bundled offline `@mediapipe/tasks-vision` WASM & `face_landmarker.task` (**0 external CDN requests**) at `960×540` HD.
- **5-Point On-Page Bullseye Calibration (Ridge Regression):** Tap **Calibrate Gaze (5 Dots)** on any webpage and look directly at the 5 glowing bullseye targets rendered right inside the visible webpage viewport (Center + 4 corners). Fits a personalized 7-D Ridge Regression gaze model saved locally so the pointer lands right where you look even with Chrome's Side Panel open and off-center laptop webcams. Includes **Verify Pupils (Close-Up)** and 1-tap **Forehead (Lobe)** mode.
- **Silky 60–120 FPS Pointer & Sensitivity Controls:** Median-of-3 spike rejection + velocity-adaptive double-EMA + 4-frame stillness lock + 60–120 FPS `requestAnimationFrame` glide + **Gentle (`0.50×`) / Comfortable (`0.75×`) / Fast (`1.15×`)** presets and slider (`0.35×–1.60×`).
- **Hands-Free Click Gestures:** Choose **Long Blink** (400 ms deliberate blink), **Open Mouth** (300 ms), **Smile** (350 ms), or **Off** (disables all auto-clicking). Optional **Auto-click by holding still** (`1.5s` / `2.2s` / `3.0s`, Off by default) + top/bottom 8% edge-scroll.

### 2. "Mila" Multilingual Voice Assistant + Point & Speak (`EN` / `RU` / `KZ`)
- **Universal Wake-Word:** Simple 2-syllable **Mila / Мила** wake-word (no rolled `r` or hard consonant clusters) with `maxAlternatives = 5` ASR matching, **Wake-Word** and **Direct** modes, dual-layer TTS self-echo guard, and an **Ask Mila** text bar.
- **Head Mouse + Voice Fusion ("Point & Speak"):** Point your pupil/head cursor at any button or text field and say *"Mila, click on that"*, *"click this"*, *"нажми на это"*, *"осыны бас"*, or *"type hello world"*.
- **All-Button Numbered Overlays:** Shadow-DOM isolated badges detect native controls, ARIA widgets, open Shadow Roots, and custom React/Canva/YouTube `cursor: pointer` elements with 3-point anti-occlusion checking. Whenever badges are shown, say any number (*"click 5"*, *"number 3"*, *"5"*) to click immediately.

### 3. Dynamic Google Gemini AI Brain + Live Screen Vision
- Connects to Google's free Gemini API (`gemini-flash-lite-latest`, `gemini-flash-latest`, `gemini-2.5-flash-lite`, `gemini-2.5-flash`) with automatic `429`/`404` model fallback.
- **Screen Vision (`CLICK_POINT` & `CLICK_ELEMENT`):** When **Let Gemini see the current tab screen** is enabled, sends a live JPEG capture of the active webpage tab alongside visible controls and your Head Mouse cursor coordinates so Mila can visually see icons, colors, and layouts, click anything you ask for, open sites, or answer questions aloud in EN/RU/KZ.

### 4. Non-Medical Critical Mode (Calm Safety Check-In)
- Detects prolonged face absence/drop (`4+ s`) or erratic motion + freeze (`3+ s`). *Accessibility safety helper only — does not diagnose medical conditions.*
- **Phase 1 (6s Calm Check-In):** Gently dims the page and Side Panel (non-flashing), asks *"Are you okay?"* aloud, and cancels via giant button, wake-word-free voice `"Cancel"`, or steady gaze recovery.
- **Phase 2 (Support Card):** Displays trusted contact, gentle muteable chime, local event log, and optional Webhook / Telegram Bot alert. Global **`Ctrl+Shift+S`** demo hotkey works from any tab.

### 5. Accessible Glassmorphism UI
- Daccord midnight-indigo glassmorphism with centered 3D voice-reactive sphere, live cyan–magenta audio waveform, oversized `48–52 px` tap targets, **`A+` Extra Large Text** toggle, collapsible **"What can I say?"** guide, and 1-click Hardware Setup (`permissions.html`).

---

## Build & Test from Source

```bash
npm install
npm run build      # Builds unpacked MV3 extension into dist/
npm test           # Runs 41 unit tests + production build + 27 live Chrome E2E tests (68 total)
```

## Privacy
- **Camera video is processed 100% locally in your browser and never leaves your device.**
- When Gemini AI is enabled with your own free key, only your spoken/typed request, page context, and (if Screen Vision is checked) a screenshot of the active webpage tab are sent to Google Gemini. Without a key, Qolqanat runs 100% offline.
