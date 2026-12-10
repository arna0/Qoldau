# Qoldau Architecture

Qoldau is a Manifest V3 Chrome extension with four execution contexts that talk
over long-lived `chrome.runtime` Ports.

```
 ┌──────────────────────── Side Panel (sidepanel.html) ─────────────────────────┐
 │ sidepanel.js (UI wiring)                                                      │
 │  ├─ voiceAssistant.js ─ voiceParser.js        speech → commands (EN/RU/KZ)    │
 │  ├─ aiBrain.js ─ aiSafety.js                  Gemini + prompt-injection gate  │
 │  ├─ headTracker.js ─ headFilter.js            MediaPipe → smoothed cursor     │
 │  ├─ criticalMode.js ─ safetyMonitor.js        non-medical safety check-in     │
 │  ├─ careNavigator.js ─ careEngine.js/careMap  comfort cues + care map         │
 │  ├─ tabBridge.js                              active tab + content messaging  │
 │  ├─ onboarding.js                             first-run guide                 │
 │  ├─ profilesUI.js ─ shared/profiles.js        per-child settings snapshots    │
 │  ├─ adaptiveDwellUI.js ─ shared/adaptiveDwell hold time that learns           │
 │  ├─ usageReport.js ─ shared/usageStats.js     local counters + report export  │
 │  ├─ typingPanel.js                            keyboard / phrase board toggles │
 │  └─ secureSettings.js ─ shared/secretStore.js encrypted credentials           │
 └───────────────▲────────────────────────────────────────────────▲─────────────┘
                 │ Port "qoldau-sidepanel"                         │ tabs.sendMessage
 ┌───────────────┴──────── background.js (service worker hub) ─────┼─────────────┐
 │ hub state, global hotkeys, routes HUD/SOS actions, manages offscreen doc      │
 └───────────────▲─────────────────────────────────────────────────┼─────────────┘
                 │ Port "qoldau-offscreen"          Port "qoldau-content"
 ┌───────────────┴────────┐                  ┌─────────────────────▼─────────────┐
 │ offscreen.js           │                  │ content.js (every page, Shadow DOM)│
 │ camera tracking while  │                  │  ├─ content/domUtils.js  DOM utils │
 │ the panel is closed,   │                  │  ├─ content/hints.js     badges    │
 │ SOS alarm audio        │                  │  ├─ content/dwell.js     dwell/scroll│
 └────────────────────────┘                  │  ├─ content/hud.js       HUD pill  │
                                             │  ├─ content/sos.js       SOS banner│
                                             │  ├─ content/dockPanel.js base for: │
                                             │  │   keyboard.js   on-screen keys  │
                                             │  │   aacBoard.js   phrase board    │
                                             └────────────────────────────────────┘
```

## Docked panels (keyboard, phrase board)

`DockPanel` renders big targets inside Qoldau's Shadow DOM at the bottom of
the page. While one is open, `findNearestInteractive` offers its `[data-kb]`
targets to the head pointer and skips page controls hidden behind it; a
dwell or gesture click calls `activate()` directly. Real mouse clicks are
handled too, but untrusted (page-forged) clicks are ignored. Phrases are
spoken by the side panel (`AAC_SPEAK` message), which has the voice and the
user activation Chrome requires; the typed-word counter reaches
`usageStats` the same way (`USAGE_RECORD`, `typedWords` only).

## Profiles

`shared/profiles.js` keeps the active person's data in the normal top-level
storage keys, so other modules need no changes. Switching snapshots the
`PROFILE_KEYS` into the outgoing profile, restores the incoming snapshot and
reloads the side panel; the background hub re-reads settings on
`PROFILE_SWITCHED`.

## AI action pipeline

1. `voiceAssistant.resolveCommand` tries deterministic offline commands first;
   free-form requests go to `aiBrain.interpret`.
2. `buildUserPrompt` puts **all** page-derived data inside
   `<untrusted_page_content>`; only `USER SAID` is user input.
3. `sanitizeAiCommand` validates the JSON against an allow-list of actions.
4. `aiSafety.assessAiCommand` decides if the action needs confirmation
   (`CLICK_POINT` targets are first probed with `PROBE_POINT`).
5. If needed, `voiceAssistant.requestConfirmation` asks by voice and shows the
   Yes/No card; only an explicit yes runs the action.

## Build

`vite build` bundles the HTML entry points; a small plugin bundles
`background.js` (ESM) and `content.js` (IIFE, no imports at runtime) with
esbuild. `scripts/fetch-assets.mjs` provides the MediaPipe WASM and model
(not stored in git).

## Tests

| Suite         | Command             | What it covers                                                                                                                                        |
| ------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit (vitest) | `npm run test:unit` | parsers, filters, AI safety gate, confirmation flow, crypto store, DOM helpers, profiles, adaptive dwell, report, keyboard, phrase board, care engine |
| Live E2E      | `npm run test:live` | real Chrome with the unpacked extension, fake camera/mic, mocked Gemini & webhook, axe-core WCAG 2.1 AA audits                                        |
