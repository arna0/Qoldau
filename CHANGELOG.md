# Changelog

## Unreleased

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

- vitest unit tests (116), live Chrome E2E (37), ESLint, Prettier, GitHub
  Actions CI and tag-based releases.
- MediaPipe WASM / model and the prebuilt zip are no longer committed; they
  are fetched and checksum-verified at build time.
- Added LICENSE (MIT), PRIVACY.md, SECURITY.md, CONTRIBUTING.md and
  docs/ARCHITECTURE.md.

## 2.0.0

- Hackathon release (Team Attan).
