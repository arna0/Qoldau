# Changelog

## Unreleased

### Added

- Profiles: per-child calibration, gaze model, sensitivity, dwell, gestures,
  language, theme, phrases and statistics on one shared laptop.
- First-run setup guide (EN/RU/KZ), reopened with the ? button.
- Adaptive dwell: hold time learns from undone clicks and near-misses
  (optional, bounded to 70–160% of the chosen preset).
- Progress report for parents and specialists (7 / 30 days, printable HTML
  and CSV); local counters only, per profile, 90-day retention.
- On-screen keyboard for the head pointer with EN/RU/KZ layouts and word
  suggestions; opens on a head-pointer click in a text field or by voice.
- AAC phrase board: 32 ready phrases in EN/RU/KZ plus the family's own,
  spoken aloud by the side panel.
- Dependabot, CodeQL security scanning and `npm audit` in CI.

### Fixed

- Web pages could fake SOS hold / cancel / mute and HUD toggles through the
  open Shadow DOM; only real user input counts now.
- Critical Mode check-in: overlay text was always English, and cancelling
  during the spoken prompt could leave the timers running.
- Russian / Kazakh voice replies for scrolling and "click that".
- Kazakh offline care plan fell back to English.
- Changing the dwell time could reset the post-click cooldown (possible
  instant double click).
- Accessibility: all side panel tabs now pass axe-core WCAG 2.1 AA in both
  themes (contrast, nested controls, accessible names, focus outline).

### Security

- AI safety gate: risky Gemini actions (unrequested sites, `http`, text the
  user did not say, pay / buy / delete / send buttons) require an explicit
  yes by voice, text or button; page content is isolated as untrusted data.
- AI typing into password, card and one-time-code fields is blocked.
- Gemini key, Telegram token / chat id and SOS webhook are stored encrypted
  (AES-GCM, non-extractable key); legacy plain-text values are migrated.
- Dropped the `tabs` permission; SOS webhooks must use HTTPS.

### Changed

- Health-related wording is non-diagnostic; the curated Shymkent center list
  is labelled as not verified.
- Side panel and content script split into focused modules.

### Build & tooling

- vitest unit tests (189), live Chrome E2E (45, incl. axe-core audits),
  ESLint, Prettier, GitHub Actions CI and tag-based releases.
- MediaPipe WASM / model and the prebuilt zip are no longer committed; they
  are fetched and checksum-verified at build time.
- Added LICENSE (MIT), PRIVACY.md, SECURITY.md, CONTRIBUTING.md and
  docs/ARCHITECTURE.md.

## 2.0.0

- Hackathon release (Team Attan).
