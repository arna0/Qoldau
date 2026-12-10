# Qoldau Privacy Policy

_Last updated: 10 December 2026 · applies to the Qoldau Chrome extension v2.x (incl. profiles, report, keyboard and phrase board)_

Qoldau is an accessibility tool. It is designed so that **nothing leaves your
computer unless you turn on an optional online feature yourself.** There are no
Qoldau servers, accounts, analytics, ads or trackers.

## What stays on your device

| Data                                                          | How it is used                                                                                                                             | Where it is kept                   |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| Camera video                                                  | Head / eye tracking and the optional 3-second comfort check run locally with MediaPipe WASM. Frames are never recorded, saved or uploaded. | Memory only                        |
| Microphone audio                                              | Voice commands use Chrome's built-in speech recognition (see "Chrome speech recognition" below). Qoldau never records audio.               | Memory only                        |
| Settings, calibration, language, theme                        | Remember your preferences.                                                                                                                 | `chrome.storage.local`             |
| Gemini API key, Telegram bot token / chat id, SOS webhook URL | Only to call the services you configured. Encrypted with AES-GCM using a non-extractable key held in the extension's own IndexedDB.        | `chrome.storage.local` (encrypted) |
| Safety check-in log, support-profile text                     | Shown back to you / your caregiver.                                                                                                        | `chrome.storage.local`             |
| Profiles (names you give them and each one's settings)        | Switch between children on a shared computer.                                                                                              | `chrome.storage.local`             |
| Usage counters for the progress report                        | Daily numbers only (minutes, clicks, voice commands, phrases, words). No sites, page text, typed words, speech or video. Kept 90 days.     | `chrome.storage.local`             |
| Your own AAC phrases                                          | Shown on the phrase board.                                                                                                                 | `chrome.storage.local`             |
| Words typed on the on-screen keyboard                         | Used for suggestions during the current page visit only; never saved, never taken from password or card fields.                            | Memory only                        |

Removing the extension deletes all of the above.

## Optional online features (off until you enable them)

| Feature                                | What is sent                                                                                                                                                                                                                                                                                                                                          | To whom                                                                             |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **Gemini AI** (needs your own API key) | Your spoken or typed request, the page title and URL, visible button labels and a short excerpt of visible page text, the head-cursor position, and, only if "Let Gemini see the current tab screen" is on, a JPEG screenshot of the current tab. Care Navigator sends your typed feelings / support profile and numeric comfort cues (never images). | Google (Gemini API), under [Google's terms](https://ai.google.dev/gemini-api/terms) |
| **SOS webhook / Telegram**             | Trusted-contact name, event type, time and a short summary when a safety check-in escalates or you press "Test".                                                                                                                                                                                                                                      | The HTTPS endpoint or Telegram bot you configured                                   |
| **Care map "Use my location"**         | Your approximate coordinates in a nearby-clinics query.                                                                                                                                                                                                                                                                                               | OpenStreetMap Overpass API                                                          |
| **Open in Maps / search links**        | The search text or destination.                                                                                                                                                                                                                                                                                                                       | Google Maps, in a normal browser tab                                                |

Risky AI actions (opening a site you did not name, typing text you did not say,
pressing buy / pay / delete / send style buttons) always ask for your
confirmation first, and Gemini is never allowed to type into password, card or
one-time-code fields.

## Chrome speech recognition

Voice commands use the Web Speech API built into Chrome. Depending on your
Chrome version and settings, Chrome may process the audio on Google servers.
This is controlled by Chrome, not by Qoldau. You can use Qoldau without the
microphone (head mouse, numbered hints, typed "Ask Mila").

Spoken replies and phrase-board phrases use Chrome's speech synthesis. Voices
whose name starts with "Google" may be produced on Google servers; voices
installed in the operating system work offline.

## Permissions and why they are needed

| Permission                                           | Reason                                                                                               |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Access to all websites (`<all_urls>` content script) | The head mouse, numbered hints, dwell-click and SOS banner must work on whatever site you are using. |
| `activeTab`, `scripting`                             | Re-inject the helper into the current tab if it was opened before Qoldau started.                    |
| `sidePanel`, `offscreen`                             | The side-panel UI, and keeping tracking alive while you switch tabs.                                 |
| `storage`                                            | Saving the settings listed above.                                                                    |

Qoldau does **not** request the `tabs` (browsing history), `history`,
`cookies`, `downloads` or `webRequest` permissions.

## Children

Qoldau is intended for children with motor or speech difficulties together
with a parent, teacher or therapist. It collects no personal data for itself.
Optional online features should be set up by an adult.

## Not a medical device

Qoldau does not diagnose, treat or monitor any medical condition. The comfort
cues are rough camera estimates, and the safety check-in cannot call emergency
services. In an emergency call **103** or **112**.

## Contact

Questions or requests: open an issue at <https://github.com/arna0/Qoldau/issues>.
Security problems: see [SECURITY.md](SECURITY.md).
