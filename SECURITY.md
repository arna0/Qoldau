# Security Policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Use GitHub's
private vulnerability reporting on this repository (Security tab, "Report a
vulnerability") and include steps to reproduce. We aim to reply within 7 days.

## Threat model in short

Qoldau runs a content script on every website and can let Gemini act on the
page, so the main risks we design against are:

| Risk                                                                            | Mitigation                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Prompt injection** from a malicious page (text or screenshot) steering Gemini | Page content is wrapped in a tag-safe `<untrusted_page_content>` block and declared as data; every AI action goes through `src/sidepanel/aiSafety.js`, which requires an explicit user "yes" (voice, typed or button) to open unrequested sites, use `http`, type words the user did not say, or press pay / buy / delete / send style controls. Unclear answers never approve; silence times out as "no"; assessment errors fail closed. |
| AI filling secrets                                                              | AI-originated typing into password, card and one-time-code fields is refused in the content script.                                                                                                                                                                                                                                                                                                                                       |
| Secrets at rest                                                                 | API key, bot token / chat id and webhook URL are sealed with AES-GCM-256 using a non-extractable key in the extension origin's IndexedDB (`src/shared/secretStore.js`). Content scripts only ever see ciphertext.                                                                                                                                                                                                                         |
| Data leaving the device                                                         | Camera frames never leave the browser; online features are opt-in (see [PRIVACY.md](PRIVACY.md)). SOS webhooks must use HTTPS.                                                                                                                                                                                                                                                                                                            |
| Supply chain                                                                    | Dependencies pinned in `package-lock.json`; the MediaPipe model is downloaded at build time and verified by SHA-256; no remote code is loaded at runtime (`script-src 'self' 'wasm-unsafe-eval'`).                                                                                                                                                                                                                                        |
| Over-broad permissions                                                          | No `tabs`, `history`, `cookies` or `webRequest` permissions.                                                                                                                                                                                                                                                                                                                                                                              |

## Supported versions

Only the latest release receives security fixes.
