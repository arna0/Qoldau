// Qolqanat Side Panel Controller
// Integrates the Jarvis Voice Assistant (Wake-Word + EN/RU/KK + TTS self-echo guard)
// with the MV3 active-tab interaction bridge (content.js).

import { JarvisVoiceAssistant, SUPPORTED_LANGUAGES } from './voiceAssistant.js';
import { HeadTrackingController } from './headTracker.js';
import { DEFAULT_EMA_ALPHA } from './headFilter.js';

const statusOrb = document.getElementById('status-orb');
const statusPill = document.getElementById('status-pill');
const orbLabel = document.getElementById('orb-label');
const activeTimerFill = document.getElementById('active-timer-fill');
const transcriptBox = document.getElementById('transcript-box');
const transcriptText = document.getElementById('transcript-text');
const voiceChip = document.getElementById('voice-chip');
const headChip = document.getElementById('head-chip');
const voiceToggleBtn = document.getElementById('voice-toggle-btn');
const voiceToggleLabel = document.getElementById('voice-toggle-label');
const langButtons = Array.from(document.querySelectorAll('.lang-btn'));

const cameraToggleBtn = document.getElementById('camera-toggle-btn');
const cameraToggleLabel = document.getElementById('camera-toggle-label');
const calibrateBtn = document.getElementById('calibrate-btn');
const cameraPreviewWrap = document.getElementById('camera-preview-wrap');
const headVideo = document.getElementById('head-video');
const headCanvas = document.getElementById('head-canvas');
const calibrationBanner = document.getElementById('calibration-banner');
const calibrationArrow = document.getElementById('calibration-arrow');
const calibrationText = document.getElementById('calibration-text');
const calibrationSec = document.getElementById('calibration-sec');
const smoothingSlider = document.getElementById('smoothing-slider');
const smoothingValue = document.getElementById('smoothing-value');

const testBtn = document.getElementById('test-connection-btn');
const toggleNumbersBtn = document.getElementById('toggle-numbers-btn');
const scrollUpBtn = document.getElementById('scroll-up-btn');
const scrollDownBtn = document.getElementById('scroll-down-btn');
const clickNumberInput = document.getElementById('click-number-input');
const clickNumberBtn = document.getElementById('click-number-btn');
const dictateTextInput = document.getElementById('dictate-text-input');
const typeTextBtn = document.getElementById('type-text-btn');
const clearLogBtn = document.getElementById('clear-log-btn');
const commandLog = document.getElementById('command-log');

let resetStateTimer = null;
let numbersShown = false;

const STATE_PILL_TEXT = {
  idle: 'READY',
  standby: 'STANDBY',
  listening: 'LISTENING',
  speaking: 'SPEAKING',
  pinging: 'ACTIVE',
  connected: 'LINK OK',
  error: 'BLOCKED',
};

function formatTime(date = new Date()) {
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function appendLog(kind, message) {
  const li = document.createElement('li');
  li.className = 'log-item';

  const timeEl = document.createElement('span');
  timeEl.className = 'log-time';
  timeEl.textContent = formatTime();

  const tagEl = document.createElement('span');
  tagEl.className = 'log-tag';
  tagEl.dataset.kind = kind;
  tagEl.textContent = kind;

  const msgEl = document.createElement('span');
  msgEl.className = 'log-msg';
  msgEl.textContent = message;

  li.append(timeEl, tagEl, msgEl);
  commandLog.appendChild(li);
  commandLog.scrollTop = commandLog.scrollHeight;
}

function setUIState(state, labelText, autoResetMs = 0) {
  statusOrb.dataset.state = state;
  statusPill.dataset.state = state;
  statusPill.textContent = STATE_PILL_TEXT[state] || 'READY';
  if (labelText) {
    orbLabel.textContent = labelText;
  }

  if (resetStateTimer !== null) {
    window.clearTimeout(resetStateTimer);
    resetStateTimer = null;
  }

  if (autoResetMs > 0) {
    resetStateTimer = window.setTimeout(() => {
      const fallbackState = voiceAssistant.enabled
        ? voiceAssistant.mode === 'off'
          ? 'standby'
          : voiceAssistant.mode
        : 'idle';
      statusOrb.dataset.state = fallbackState;
      statusPill.dataset.state = fallbackState;
      statusPill.textContent = STATE_PILL_TEXT[fallbackState] || 'READY';
      orbLabel.textContent =
        fallbackState === 'listening'
          ? 'Listening for command...'
          : fallbackState === 'standby'
            ? 'Standby — say "Jarvis", "Джарвис", or "Көмек"'
            : 'Standing by for active tab';
      resetStateTimer = null;
    }, autoResetMs);
  }
}

function isRestrictedUrl(url = '') {
  return (
    !url ||
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('https://chrome.google.com/webstore') ||
    url.startsWith('https://chromewebstore.google.com')
  );
}

async function getTargetActiveTab() {
  const [currentTab] = await chrome.tabs.query({
    active: true,
    currentWindow: true,
  });

  if (currentTab && currentTab.url && !currentTab.url.startsWith('chrome-extension://')) {
    return currentTab;
  }

  const activeNormalTabs = await chrome.tabs.query({
    active: true,
    windowType: 'normal',
  });
  const webTab = activeNormalTabs.find(
    (tab) => tab.url && !tab.url.startsWith('chrome-extension://')
  );
  return webTab || currentTab || null;
}

async function sendToActiveTab(payload) {
  const activeTab = await getTargetActiveTab();

  if (!activeTab || typeof activeTab.id !== 'number') {
    throw new Error('No active browser tab found.');
  }

  if (isRestrictedUrl(activeTab.url)) {
    const err = new Error(
      `Cannot access ${activeTab.url || 'internal page'}. Open any regular website and retry.`
    );
    err.code = 'RESTRICTED_URL';
    throw err;
  }

  const startedAt = performance.now();
  const message = { ...payload, source: 'qolqanat-sidepanel', timestamp: Date.now() };

  let response;
  try {
    response = await chrome.tabs.sendMessage(activeTab.id, message);
  } catch {
    appendLog('SYS', 'Content script not yet attached; injecting content.js...');
    await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      files: ['content.js'],
    });
    response = await chrome.tabs.sendMessage(activeTab.id, message);
  }

  const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
  return { response, latencyMs, tab: activeTab };
}

function syncNumbersButton(visible, count = 0) {
  numbersShown = Boolean(visible);
  toggleNumbersBtn.dataset.active = String(numbersShown);
  toggleNumbersBtn.textContent = numbersShown ? `Hide Numbers (${count})` : 'Show Numbers';
}

async function runTabCommand(payload, txSummary, onSuccess) {
  setUIState('pinging', `Running ${payload.type}...`);
  try {
    appendLog('TX', txSummary);
    const result = await sendToActiveTab(payload);
    if (result?.response?.status === 'OK') {
      onSuccess(result);
      return { ok: true, result };
    }
    throw new Error(result?.response?.error || `Command ${payload.type} returned ${result?.response?.status}`);
  } catch (error) {
    const label =
      error?.code === 'RESTRICTED_URL'
        ? 'Restricted browser page (switch to a normal website)'
        : 'Command failed — see log';
    setUIState('error', label, 3000);
    appendLog('ERR', error instanceof Error ? error.message : String(error));
    return { ok: false, error };
  }
}

async function executeNavigationBack() {
  try {
    const activeTab = await getTargetActiveTab();
    if (!activeTab || typeof activeTab.id !== 'number') {
      throw new Error('No active browser tab to navigate back.');
    }
    appendLog('TX', `chrome.tabs.goBack(Tab #${activeTab.id})`);
    await chrome.tabs.goBack(activeTab.id);
    setUIState('connected', 'Navigated back', 1800);
    appendLog('RX', 'NAV_BACK OK');
    return { ok: true };
  } catch (error) {
    setUIState('error', 'Cannot go back on this tab', 2400);
    appendLog('ERR', error instanceof Error ? error.message : String(error));
    return { ok: false, error };
  }
}

// =========================================================================
// Jarvis Voice Assistant Integration
// =========================================================================

async function handleVoiceCommand(cmd) {
  switch (cmd.type) {
    case 'SHOW_NUMBERS':
      return runTabCommand({ type: 'SHOW_NUMBERS' }, 'SHOW_NUMBERS (voice)', ({ response, latencyMs }) => {
        syncNumbersButton(true, response.count);
        setUIState('connected', `Showing ${response.count} numbered targets`, 1800);
        appendLog('RX', `SHOW_NUMBERS OK (${latencyMs} ms) — ${response.count} elements`);
      });

    case 'HIDE_NUMBERS':
      return runTabCommand({ type: 'HIDE_NUMBERS' }, 'HIDE_NUMBERS (voice)', ({ latencyMs }) => {
        syncNumbersButton(false, 0);
        setUIState('connected', 'Number badges hidden', 1600);
        appendLog('RX', `HIDE_NUMBERS OK (${latencyMs} ms)`);
      });

    case 'CLICK_NUMBER':
      return runTabCommand(
        { type: 'CLICK_NUMBER', number: cmd.number },
        `CLICK_NUMBER(${cmd.number}) (voice)`,
        ({ response }) => {
          setUIState('connected', `Clicked #${cmd.number}: ${response.label}`, 1800);
          appendLog('RX', `CLICK_NUMBER(${cmd.number}) OK -> <${response.tag}> "${response.label}"`);
        }
      );

    case 'SCROLL':
      return runTabCommand(
        { type: 'SCROLL', direction: cmd.direction, amount: cmd.amount || 460 },
        `SCROLL(${cmd.direction}) (voice)`,
        ({ response }) => {
          setUIState('connected', `Scrolled ${cmd.direction}`, 1400);
          appendLog('RX', `SCROLL(${cmd.direction}) OK (scrollY=${response.scrollY})`);
        }
      );

    case 'NAV_BACK':
      return executeNavigationBack();

    case 'TYPE_TEXT':
      return runTabCommand(
        { type: 'TYPE_TEXT', text: cmd.text, submit: Boolean(cmd.submit) },
        `TYPE_TEXT("${cmd.text}"${cmd.submit ? ', submit' : ''}) (voice)`,
        ({ response }) => {
          setUIState('connected', `Typed "${response.text}"`, 1800);
          appendLog('RX', `TYPE_TEXT OK -> "${response.text}"${response.submitted ? ' [submitted]' : ''}`);
        }
      );

    case 'TRIGGER_MAGNET_CLICK':
      return runTabCommand({ type: 'TRIGGER_MAGNET_CLICK' }, 'TRIGGER_MAGNET_CLICK (voice)', ({ response }) => {
        setUIState('connected', `Magnet clicked: ${response.label}`, 1600);
        appendLog('RX', `MAGNET_CLICK OK -> "${response.label}"`);
      });

    default:
      return { ok: false };
  }
}

const voiceAssistant = new JarvisVoiceAssistant({
  lang: 'en-US',
  onStateChange: ({ mode, enabled, lang, detail }) => {
    voiceToggleBtn.dataset.active = String(enabled);
    voiceToggleLabel.textContent = enabled ? 'Stop Jarvis Voice' : 'Start Jarvis Voice';

    const langShort = SUPPORTED_LANGUAGES[lang]?.short || 'EN';
    voiceChip.dataset.state = mode;
    if (mode === 'off') voiceChip.textContent = `Voice: Off (${langShort})`;
    else if (mode === 'standby') voiceChip.textContent = `Voice: Standby (${langShort})`;
    else if (mode === 'listening') voiceChip.textContent = `Voice: Listening (${langShort})`;
    else if (mode === 'speaking') voiceChip.textContent = `Voice: Speaking (Muted)`;
    else voiceChip.textContent = `Voice: Error`;

    const orbState = mode === 'off' ? 'idle' : mode;
    setUIState(orbState, detail || orbLabel.textContent, 0);
  },
  onTranscript: ({ text, isFinal }) => {
    transcriptBox.classList.toggle('is-interim', !isFinal);
    transcriptText.textContent = `"${text}"`;
  },
  onCommand: handleVoiceCommand,
  onLog: (kind, msg) => appendLog(kind, msg),
  onActiveTimerTick: (remainingMs, totalMs) => {
    const pct = totalMs > 0 ? Math.max(0, Math.min(100, (remainingMs / totalMs) * 100)) : 0;
    activeTimerFill.style.width = `${pct}%`;
  },
});

function updateLangButtonsUI(langCode) {
  langButtons.forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.lang === langCode));
  });
}

async function selectLanguage(langCode) {
  if (!SUPPORTED_LANGUAGES[langCode]) return;
  updateLangButtonsUI(langCode);
  await voiceAssistant.setLanguage(langCode);
  try {
    await chrome.storage.local.set({ qolqanatVoiceLang: langCode });
  } catch {
    // Storage optional in constrained contexts
  }
}

async function restoreSavedLanguage() {
  try {
    const stored = await chrome.storage.local.get('qolqanatVoiceLang');
    const saved = stored?.qolqanatVoiceLang;
    if (saved && SUPPORTED_LANGUAGES[saved]) {
      updateLangButtonsUI(saved);
      await voiceAssistant.setLanguage(saved);
    }
  } catch {
    // Ignore storage lookup issues
  }
}

async function toggleVoiceAssistant() {
  if (voiceAssistant.enabled) {
    voiceAssistant.stop();
  } else {
    await voiceAssistant.start();
  }
}

// =========================================================================
// Manual Controls & Event Bindings
// =========================================================================

async function testPageConnection() {
  testBtn.disabled = true;
  await runTabCommand({ type: 'PING' }, 'PING -> Active Tab', ({ response, latencyMs }) => {
    setUIState('connected', `Connected (${latencyMs} ms) — Viewport flashed`, 2200);
    appendLog('RX', `OK (${latencyMs} ms) from "${response.title || 'Active Page'}"`);
  });
  testBtn.disabled = false;
}

async function toggleNumbers() {
  const nextType = numbersShown ? 'HIDE_NUMBERS' : 'SHOW_NUMBERS';
  await runTabCommand({ type: nextType }, nextType, ({ response, latencyMs }) => {
    syncNumbersButton(response.visible, response.count);
    setUIState(
      'connected',
      numbersShown ? `Showing ${response.count} numbered targets` : 'Number badges hidden',
      1800
    );
    appendLog('RX', `${nextType} OK (${latencyMs} ms) — ${response.count} elements`);
  });
}

async function clickNumberFromInput() {
  const n = Number(clickNumberInput.value);
  if (!Number.isInteger(n) || n < 1) {
    appendLog('ERR', 'Enter a valid element number (1, 2, 3...) before clicking.');
    return;
  }
  await runTabCommand({ type: 'CLICK_NUMBER', number: n }, `CLICK_NUMBER(${n})`, ({ response }) => {
    setUIState('connected', `Clicked #${n}: ${response.label}`, 2000);
    appendLog(
      'RX',
      `CLICK_NUMBER(${n}) OK -> <${response.tag}> "${response.label}"${response.isInput ? ' [active input]' : ''}`
    );
  });
}

async function typeTextFromInput(submit = false) {
  const text = dictateTextInput.value;
  if (!text) {
    appendLog('ERR', 'Type text to dictate first.');
    return;
  }
  await runTabCommand(
    { type: 'TYPE_TEXT', text, submit },
    `TYPE_TEXT("${text}"${submit ? ', submit' : ''})`,
    ({ response }) => {
      setUIState('connected', `Typed into <${response.tag}>`, 1800);
      appendLog('RX', `TYPE_TEXT OK -> "${response.text}"${response.submitted ? ' [submitted]' : ''}`);
    }
  );
}

voiceToggleBtn.addEventListener('click', toggleVoiceAssistant);
statusOrb.addEventListener('click', toggleVoiceAssistant);
langButtons.forEach((btn) => {
  btn.addEventListener('click', () => selectLanguage(btn.dataset.lang));
});

testBtn.addEventListener('click', testPageConnection);
toggleNumbersBtn.addEventListener('click', toggleNumbers);
scrollUpBtn.addEventListener('click', () =>
  runTabCommand({ type: 'SCROLL', direction: 'up', amount: 420 }, 'SCROLL(up, 420)', ({ response }) => {
    setUIState('connected', 'Scrolled up smoothly', 1400);
    appendLog('RX', `SCROLL OK (scrollY=${response.scrollY})`);
  })
);
scrollDownBtn.addEventListener('click', () =>
  runTabCommand(
    { type: 'SCROLL', direction: 'down', amount: 420 },
    'SCROLL(down, 420)',
    ({ response }) => {
      setUIState('connected', 'Scrolled down smoothly', 1400);
      appendLog('RX', `SCROLL OK (scrollY=${response.scrollY})`);
    }
  )
);
clickNumberBtn.addEventListener('click', clickNumberFromInput);
typeTextBtn.addEventListener('click', () => typeTextFromInput(false));
dictateTextInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') typeTextFromInput(true);
});
clearLogBtn.addEventListener('click', () => {
  commandLog.innerHTML = '';
  appendLog('SYS', 'Command log cleared.');
});

// =========================================================================
// Local MediaPipe Head-Tracking + Tremor Smoothing + 1.2s Dwell-Click
// =========================================================================

function describeSmoothing(alpha) {
  if (alpha <= 0.12) return 'Max Tremor Filter';
  if (alpha <= 0.22) return 'Strong';
  if (alpha <= 0.38) return 'Balanced';
  return 'Fast / Low Filter';
}

function updateSmoothingLabel(alpha) {
  const val = Number(alpha);
  smoothingValue.textContent = `α = ${val.toFixed(2)} · ${describeSmoothing(val)}`;
}

const headTracker = new HeadTrackingController({
  videoEl: headVideo,
  canvasEl: headCanvas,
  sendToTab: sendToActiveTab,
  onStateChange: ({ running, status, detail, calibration }) => {
    cameraToggleBtn.dataset.active = String(Boolean(running));
    cameraToggleLabel.textContent = running ? 'Camera On' : 'Camera Off';
    calibrateBtn.disabled = !running;
    cameraPreviewWrap.hidden = !running;

    headChip.dataset.state = status || (running ? 'tracking' : 'off');
    if (status === 'loading') headChip.textContent = 'Head-Track: Loading';
    else if (status === 'calibrating') headChip.textContent = 'Head-Track: Calibrating';
    else if (status === 'tracking') headChip.textContent = 'Head-Track: Active';
    else if (status === 'error') headChip.textContent = 'Head-Track: Error';
    else headChip.textContent = 'Head-Track: Off';

    if (detail) {
      orbLabel.textContent = detail;
    }

    if (calibration) {
      try {
        chrome.storage.local.set({ qolqanatHeadCalibration: calibration });
      } catch {
        // Ignore optional storage failure
      }
    }
  },
  onCalibrationTick: ({ active, remainingSec, step }) => {
    calibrationBanner.hidden = !active;
    if (active && step) {
      calibrationArrow.textContent = step.arrow;
      calibrationText.textContent = step.label;
      calibrationSec.textContent = `${remainingSec.toFixed(1)}s`;
    }
  },
  onLog: (kind, msg) => appendLog(kind, msg),
  onDwellClick: (clickRes) => {
    setUIState('connected', `Dwell clicked: ${clickRes.label}`, 1600);
  },
});

async function toggleCameraTracking() {
  cameraToggleBtn.disabled = true;
  if (headTracker.running) {
    await headTracker.stop();
  } else {
    await headTracker.start();
  }
  cameraToggleBtn.disabled = false;
}

async function restoreHeadSettings() {
  try {
    const stored = await chrome.storage.local.get([
      'qolqanatSmoothingAlpha',
      'qolqanatHeadCalibration',
    ]);
    if (typeof stored?.qolqanatSmoothingAlpha === 'number') {
      smoothingSlider.value = String(stored.qolqanatSmoothingAlpha);
      headTracker.setSmoothingAlpha(stored.qolqanatSmoothingAlpha);
      updateSmoothingLabel(stored.qolqanatSmoothingAlpha);
    } else {
      updateSmoothingLabel(DEFAULT_EMA_ALPHA);
    }
    if (stored?.qolqanatHeadCalibration) {
      headTracker.setCalibration(stored.qolqanatHeadCalibration);
    }
  } catch {
    updateSmoothingLabel(DEFAULT_EMA_ALPHA);
  }
}

cameraToggleBtn.addEventListener('click', toggleCameraTracking);
calibrateBtn.addEventListener('click', () => headTracker.startCalibration());
smoothingSlider.addEventListener('input', () => {
  const alpha = Number(smoothingSlider.value);
  updateSmoothingLabel(alpha);
  headTracker.setSmoothingAlpha(alpha);
  try {
    chrome.storage.local.set({ qolqanatSmoothingAlpha: alpha });
  } catch {
    // Ignore storage issues
  }
});

// Expose clean bridges for automated live E2E tests & upcoming modules
window.QolqanatBridge = { sendToActiveTab };
window.QolqanatVoice = {
  assistant: voiceAssistant,
  setLanguage: selectLanguage,
  simulateTranscript: (text, opts) => voiceAssistant.simulateTranscript(text, opts),
  getState: () => ({
    enabled: voiceAssistant.enabled,
    mode: voiceAssistant.mode,
    lang: voiceAssistant.lang,
    isSpeaking: voiceAssistant.isSpeaking,
    activeExpiresAt: voiceAssistant.activeExpiresAt,
  }),
};
window.QolqanatHead = {
  tracker: headTracker,
  loadLocalLandmarker: () => headTracker.ensureLandmarkerLoaded(),
  setAlpha: (alpha) => {
    smoothingSlider.value = String(alpha);
    updateSmoothingLabel(alpha);
    headTracker.setSmoothingAlpha(alpha);
  },
  setCalibration: (cal) => headTracker.setCalibration(cal),
  getCalibration: () => headTracker.getCalibration(),
  processSimulatedNose: (x, y, nowMs) => headTracker.processSimulatedNose(x, y, nowMs),
};

restoreSavedLanguage();
restoreHeadSettings();
appendLog('SYS', 'Qolqanat Voice (EN/RU/KZ) & Local MediaPipe Head-Tracking ready.');
