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

## Quick Start & Live Tests

```bash
npm install
npm run build      # Builds ready-to-load MV3 extension into dist/
npm test           # Runs 9 parser unit tests + build + 15 live visible Chrome E2E tests
```

Load `dist/` via `chrome://extensions` → **Developer mode** → **Load unpacked**.
