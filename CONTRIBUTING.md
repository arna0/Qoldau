# Contributing to Qoldau

Thanks for helping make the web usable hands-free.

## Setup

```bash
npm ci              # Node 20+
npm run build       # fetches/verifies MediaPipe assets, builds dist/
```

Load `dist/` via `chrome://extensions` → Developer mode → **Load unpacked**.
`npm run dev` rebuilds on change.

## Before you open a pull request

```bash
npm run check       # lint + format check + unit tests + build
npm run test:live   # real Chrome E2E (needs Chrome; on Linux CI use xvfb-run)
```

CI runs the same steps on every pull request.

- Keep pure logic (parsers, filters, safety rules) in modules without DOM or
  `chrome.*` access and cover it with vitest tests in `tests/unit/`.
- Any new Gemini action **must** be scored in `src/sidepanel/aiSafety.js`.
- Never store a credential with plain `chrome.storage`; use
  `createSecureSettingsStore` / `secretStore.js`.
- User-facing text goes into `src/shared/i18n.js` in **EN, RU and KZ**.
- Health-related wording must stay non-diagnostic (see `PRIVACY.md`).
- Use [Conventional Commits](https://www.conventionalcommits.org/)
  (`feat:`, `fix:`, `refactor:` …).

## Releasing

Bump `version` in `public/manifest.json` and `package.json`, then push a tag
`vX.Y.Z`. The Release workflow builds the zip and publishes it on GitHub.
