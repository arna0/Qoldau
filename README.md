<p align="center">
  <img src="public/icons/icon128.png" width="96" height="96" alt="Qoldau Logo" />
</p>

<h1 align="center">Qoldau 2.0 — Hands-Free Web Assistant</h1>
<p align="center">
  <strong>made by Attan
</p>

<p align="center">
  <strong>English</strong> · <a href="README.ru.md">Русский</a>
</p>

<p align="center">
  <strong>MV3 Offscreen Head &amp; Eye Tracking · Mila Fuzzy Voice (EN / RU / KZ) · Non-Overlapping Hints · Offline SOS (103/112) · Care Navigator</strong>
</p>

<p align="center">
  <a href="https://github.com/arna0/Qoldau/raw/main/releases/qoldau-chrome-extension.zip">
    <strong>⬇ Download Qoldau for Google Chrome (.zip)</strong>
  </a>
  &nbsp;·&nbsp;
  <a href="https://www.canva.com/d/BBv3hH0yrQFEpBw">
    <strong>📊 Pitch Deck (Canva)</strong>
  </a>
</p>

---

**Qoldau** (_support / helping hand_) is a Manifest V3 Chrome Extension built for people and children with motor, tremor, or speech limitations to browse any website hands-free from Chrome's Side Panel.

## Install in Google Chrome (30 Seconds)

1. **[Download `qoldau-chrome-extension.zip`](https://github.com/arna0/Qoldau/raw/main/releases/qoldau-chrome-extension.zip)** and unzip it to a folder on your computer.
2. Open Chrome and go to `chrome://extensions`.
3. Turn on **Developer mode** (top-right switch).
4. Click **Load unpacked** and select the unzipped folder (`manifest.json` inside).
5. Pin **Qoldau** in the Chrome toolbar, click its icon to open the Side Panel, and tap **Setup** (or **Allow**) once to grant Camera & Microphone permissions.

> _(Optional, Free)_ Open the **AI** tab, click **Get a free key at Google AI Studio**, paste your key (`AIza...`), click **SAVE**, and tap **Test AI** to unlock dynamic Google Gemini voice & screen-vision navigation.

---

## Key Features

### 1. 3D Eye-Gaze, Hybrid Precision & One Euro Filter (100% Local)

- **Hybrid Precision & Iris Tracking (Default):** Captures `1280×720` HD video locally via bundled offline `@mediapipe/tasks-vision` WASM & `face_landmarker.task` (**0 external CDN requests**). Computes normalized iris position relative to bone-anchored eye corners (`33/133/468` & `362/263/473`, averaged across both eyes with 5-landmark iris centroids) and combines it with subtle 3D head pose in toggleable **Hybrid Precision Mode (`65%` head / `35%` iris)**.
- **Blink Gate (150 ms Freeze), One Euro Filter (`minCutoff=0.8, beta=0.05`) & Motion Restrictions:** Monitors Eye Aspect Ratio (`159/145` & `386/374`) to freeze cursor updates for `150 ms` on every blink so the cursor never jumps downward. Combines a **One Euro Filter**, **precision micro-gain shaping** (benchmarked at `1280 px`: `±1.5 px` eye tremor → `0.0 px` drift, `5 px` eye move → `26.5 px` accurate step, hard velocity clamp `≤ 58 px/frame` at 30 Hz), 60–120 FPS `requestAnimationFrame` glide, and **110 px sticky magnetic hysteresis** (`138 px` release / `24 px` switch margin).
- **5-Edge Median On-Page Calibration (1.5 s per edge):** Tap **Calibrate 5 Edges** on any webpage and look directly at the 5 glowing bullseye targets right on **Center + Left Edge + Right Edge + Top Edge + Bottom Edge** (`1.5 s` each). Stores the exact per-edge **median** sample to ignore outliers, automatically learns your camera's exact direction (never reversed!), and maps every edge of the visible webpage accurately. Includes **Verify Pupils (Close-Up)** with live magnified dual-eye loupes, a **Flip Left/Right** toggle, and 1-tap **Forehead (Lobe)** mode.
- **Hands-Free Click Gestures:** Choose **Long Blink** (400 ms deliberate blink), **Open Mouth** (300 ms), **Smile** (350 ms), or **Off** (disables all auto-clicking). Optional **Auto-click by holding still** (`1.5s` / `2.2s` / `3.0s`, Off by default) + top/bottom 8% edge-scroll.

### 2. "Mila" Multilingual Voice Assistant + Point & Speak (`EN` / `RU` / `KZ`)

- **Universal Wake-Word:** Simple 2-syllable **Mila / Мила** wake-word (no rolled `r` or hard consonant clusters) with `maxAlternatives = 5` ASR matching, **Wake-Word** and **Direct** modes, dual-layer TTS self-echo guard, and an **Ask Mila** text bar.
- **Head Mouse + Voice Fusion ("Point & Speak"):** Point your pupil/head cursor at any button or text field and say _"Mila, click on that"_, _"click this"_, _"нажми на это"_, _"осыны бас"_, or _"type hello world"_.
- **All-Button Numbered Overlays:** Shadow-DOM isolated badges detect native controls, ARIA widgets, open Shadow Roots, and custom React/Canva/YouTube `cursor: pointer` elements with 3-point anti-occlusion checking. Whenever badges are shown, say any number (_"click 5"_, _"number 3"_, _"5"_) to click immediately.

### 3. Dynamic Google Gemini AI Brain + Live Screen Vision

- Connects to Google's free Gemini API (`gemini-flash-lite-latest`, `gemini-flash-latest`, `gemini-2.5-flash-lite`, `gemini-2.5-flash`) with automatic `429`/`404` model fallback.
- **Screen Vision (`CLICK_POINT` & `CLICK_ELEMENT`):** When **Let Gemini see the current tab screen** is enabled, sends a live JPEG capture of the active webpage tab alongside visible controls and your Head Mouse cursor coordinates so Mila can visually see icons, colors, and layouts, click anything you ask for, open sites, or answer questions aloud in EN/RU/KZ.

### 4. Care Navigator (Local Face Comfort Cues + Gemini Guidance + Care Map)

- **Strictly Non-Diagnostic Wellness Helper:** Lets the child or parent type/tap how they feel (EN/RU/KZ) and enter an optional local support profile, with immediate offline red-flag safety triage (**Call 103 / 112**) and clear non-medical disclaimers.
- **100% On-Device MediaPipe Comfort Scan (3s):** Measures **Eye Fatigue**, **Facial Tension**, and **Head Posture** locally via FaceLandmarker blendshapes — **zero face photos ever leave the browser**.
- **Gemini Structured Care Plan + Interactive Map:** Combines your input + numeric comfort cues via Gemini (with full offline fallback) to provide gentle comfort steps, questions for a doctor, and a live interactive **Moss & Chartreuse Care Map** (GPS + OpenStreetMap Overpass + verified Shymkent pediatric/rehab/eye/speech centers + 1-click Google Maps directions).

### 5. Non-Medical Critical Mode (Calm Safety Check-In)

- Detects prolonged face absence/drop (`4+ s`) or erratic motion + freeze (`3+ s`). _Accessibility safety helper only — does not diagnose medical conditions._
- **Phase 1 (6s Calm Check-In):** Gently dims the page and Side Panel (non-flashing), asks _"Are you okay?"_ aloud, and cancels via giant button, wake-word-free voice `"Cancel"`, or steady gaze recovery.
- **Phase 2 (Support Card):** Displays trusted contact, gentle muteable chime, local event log, and optional Webhook / Telegram Bot alert. Global **`Ctrl+Shift+S`** demo hotkey works from any tab.

### 6. Accessible Warm Moss & Chartreuse UI + Shadow DOM Floating HUD + Classroom Light Mode

- **60/30/10 Sensory-Calm Design:** Warm deep moss gradient (`#15241B → #0F1A14 → #192B20`), matte cards, warm cream text (`#F4F3EC`), muted sage secondary pills, focal chartreuse (`#C7F03D`) primary CTAs, and colorblind-safe Sky Blue (`#7DD3FC`) listening state.
- **1-Tap Classroom Daylight Mode (`☀ / ☾`):** Instant Warm Oat & Deep Forest Moss Light Mode for bright classrooms, bundled offline **Onest** geometric typography (full Latin + Russian + Kazakh `ә ғ қ ң ө ұ ү һ і`), minimalist tab/action icons, collapsible **Parent & Tuning Settings** drawer, **`A+` Extra Large Text**, and 1-click Hardware Setup (`permissions.html`).

---

## Build & Test from Source

```bash
npm install
npm run build                  # Builds unpacked MV3 extension into dist/
npm run test:unit              # Runs 52 unit tests
node tests/upgrade.live.mjs    # Runs 7 live Chrome accessibility upgrade tests
npm run test:live              # Runs 27 full live Chrome E2E tests (86/86 total passing)
```

## Privacy

- **Camera video is processed 100% locally in your browser and never leaves your device.**
- When Gemini AI is enabled with your own free key, only your spoken/typed request, page context, and (if Screen Vision is checked) a screenshot of the active webpage tab are sent to Google Gemini. Without a key, Qoldau runs 100% offline.
