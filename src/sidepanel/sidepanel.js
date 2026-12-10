// Qoldau Side Panel Controller
// Integrates the Jarvis Voice Assistant (Wake-Word + EN/RU/KK + TTS self-echo guard)
// with the MV3 active-tab interaction bridge (content.js).

import { JarvisVoiceAssistant, SUPPORTED_LANGUAGES } from './voiceAssistant.js';
import { HeadTrackingController } from './headTracker.js';
import {
  DEFAULT_CENTER_DEADZONE_RADIUS,
  DEFAULT_EMA_ALPHA,
  DEFAULT_SCROLL_SPEED,
  DEFAULT_UI_ALPHA,
  DEFAULT_UI_DWELL_MS,
  DEFAULT_UI_SENSITIVITY,
} from './headFilter.js';
import { MSG, PORT_NAMES, loadSettings, saveSettings } from '../shared/settings.js';
import { LANG_SHORT, nextUiLang, normalizeUiLang, t } from '../shared/i18n.js';
import { SafetyAnomalyMonitor } from './safetyMonitor.js';
import { CriticalModeController } from './criticalMode.js';
import { VoiceReactiveSphere } from './voiceSphere.js';
import { GeminiBrain, DEFAULT_GEMINI_MODEL, GEMINI_KEY_URL } from './aiBrain.js';
import { assessAiCommand } from './aiSafety.js';
import { AI_SECRET_FIELDS, SAFETY_SECRET_FIELDS, openFields, sealFields } from '../shared/secretStore.js';
import {
  DEFAULT_LOCATION,
  analyzeCareWithGemini,
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsSearchUrl,
  detectRedFlags,
  findBestCareCenters,
  summarizeBiometricSamples,
} from './careEngine.js';
import { CareMapCanvas } from './careMap.js';

const tabButtons = Array.from(document.querySelectorAll('.tab-btn'));
const tabPanels = {
  voice: document.getElementById('panel-voice'),
  head: document.getElementById('panel-head'),
  care: document.getElementById('panel-care'),
  safety: document.getElementById('panel-safety'),
  ai: document.getElementById('panel-ai'),
};

const statusOrb = document.getElementById('status-orb');
const sphereCanvas = document.getElementById('sphere-canvas');
const voiceWaveformCanvas = document.getElementById('voice-waveform');
const sphereCaption = document.getElementById('sphere-caption');
const statusPill = document.getElementById('status-pill');
const orbLabel = document.getElementById('orb-label');
const activeTimerFill = document.getElementById('active-timer-fill');
const transcriptBox = document.getElementById('transcript-box');
const transcriptText = document.getElementById('transcript-text');
const matchedActionText = document.getElementById('matched-action-text');
const aiReplyText = document.getElementById('ai-reply-text');
const aiConfirmCard = document.getElementById('ai-confirm-card');
const aiConfirmSummary = document.getElementById('ai-confirm-summary');
const aiConfirmYesBtn = document.getElementById('ai-confirm-yes');
const aiConfirmNoBtn = document.getElementById('ai-confirm-no');
const askForm = document.getElementById('ask-form');
const askInput = document.getElementById('ask-input');
const askBtn = document.getElementById('ask-btn');
const voiceChip = document.getElementById('voice-chip');
const headChip = document.getElementById('head-chip');
const voiceToggleBtn = document.getElementById('voice-toggle-btn');
const voiceToggleLabel = document.getElementById('voice-toggle-label');
const modeWakeBtn = document.getElementById('mode-wake-btn');
const modeDirectBtn = document.getElementById('mode-direct-btn');
const voiceRepliesCheck = document.getElementById('voice-replies-check');
const langButtons = Array.from(document.querySelectorAll('.lang-btn'));

const topbarLangBtn = document.getElementById('topbar-lang-btn');
const themeToggleBtn = document.getElementById('theme-toggle-btn');
const largeTextBtn = document.getElementById('large-text-btn');
const openSetupBtn = document.getElementById('open-setup-btn');
const permissionBanner = document.getElementById('permission-banner');
const permissionBannerBtn = document.getElementById('permission-banner-btn');
const goBackBtn = document.getElementById('go-back-btn');

const voiceSphere = new VoiceReactiveSphere(sphereCanvas, voiceWaveformCanvas);
voiceSphere.start();

const cameraToggleBtn = document.getElementById('camera-toggle-btn');
const cameraToggleLabel = document.getElementById('camera-toggle-label');
const recenterBtn = document.getElementById('recenter-btn');
const calibrateBtn = document.getElementById('calibrate-btn');
const cameraPreviewWrap = document.getElementById('camera-preview-wrap');
const headVideo = document.getElementById('head-video');
const headCanvas = document.getElementById('head-canvas');
const faceLockBadge = document.getElementById('face-lock-badge');
const headTargetLabel = document.getElementById('head-target-label');
const screenMapPad = document.getElementById('screen-map-pad');
const screenMapDot = document.getElementById('screen-map-dot');
const edgeScrollCheck = document.getElementById('edge-scroll-check');
const dwellPctLabel = document.getElementById('dwell-pct-label');
const dwellBarFill = document.getElementById('dwell-bar-fill');
const headTabWarning = document.getElementById('head-tab-warning');
const tremorSparkline = document.getElementById('tremor-sparkline');
const calibrationBanner = document.getElementById('calibration-banner');
const calibrationArrow = document.getElementById('calibration-arrow');
const calibrationText = document.getElementById('calibration-text');
const calibrationSec = document.getElementById('calibration-sec');
const smoothingSlider = document.getElementById('smoothing-slider');
const smoothingValue = document.getElementById('smoothing-value');
const sensitivitySlider = document.getElementById('sensitivity-slider');
const sensitivityValue = document.getElementById('sensitivity-value');
const sensitivityPresetButtons = Array.from(document.querySelectorAll('.preset-btn[data-sensitivity]'));
const trackModeButtons = Array.from(document.querySelectorAll('.track-mode-btn[data-track-mode]'));
const hybridPrecisionCheck = document.getElementById('hybrid-precision-check');
const flipXCheck = document.getElementById('flip-x-check');
const pupilQualityBadge = document.getElementById('pupil-quality-badge');
const verifyPupilsBtn = document.getElementById('verify-pupils-btn');
const pupilVerifyHint = document.getElementById('pupil-verify-hint');
const gestureButtons = Array.from(document.querySelectorAll('.gesture-btn'));
const gestureStatusText = document.getElementById('gesture-status-text');
const gestureMeterFill = document.getElementById('gesture-meter-fill');
const dwellEnabledCheck = document.getElementById('dwell-enabled-check');
const dwellTimeButtons = Array.from(document.querySelectorAll('.dwell-time-btn[data-dwell-ms]'));
const pauseTrackingBtn = document.getElementById('pause-tracking-btn');
const controlModeButtons = Array.from(document.querySelectorAll('.control-mode-btn[data-control-mode]'));
const offscreenPersistCheck = document.getElementById('offscreen-persist-check');
const deadzoneSlider = document.getElementById('deadzone-slider');
const deadzoneValue = document.getElementById('deadzone-value');
const scrollSpeedSlider = document.getElementById('scroll-speed-slider');
const scrollSpeedValue = document.getElementById('scroll-speed-value');
const hudContrastCheck = document.getElementById('hud-contrast-check');

const aiStatusChip = document.getElementById('ai-status-chip');
const aiEnabledCheck = document.getElementById('ai-enabled-check');
const aiKeyInput = document.getElementById('ai-key-input');
const aiGetKeyBtn = document.getElementById('ai-get-key-btn');
const aiModelSelect = document.getElementById('ai-model-select');
const aiVisionCheck = document.getElementById('ai-vision-check');
const aiFirstCheck = document.getElementById('ai-first-check');
const aiSaveBtn = document.getElementById('ai-save-btn');
const aiTestBtn = document.getElementById('ai-test-btn');
const aiTestResult = document.getElementById('ai-test-result');

const careStatusChip = document.getElementById('care-status-chip');
const careEmergencyBanner = document.getElementById('care-emergency-banner');
const careFeelingChips = Array.from(document.querySelectorAll('.care-chip'));
const careVoiceFeelingBtn = document.getElementById('care-voice-feeling-btn');
const careVoiceConditionBtn = document.getElementById('care-voice-condition-btn');
const careFeelingInput = document.getElementById('care-feeling-input');
const careConditionInput = document.getElementById('care-condition-input');
const careBioBadge = document.getElementById('care-bio-badge');
const bioEyeVal = document.getElementById('bio-eye-val');
const bioEyeBar = document.getElementById('bio-eye-bar');
const bioTensionVal = document.getElementById('bio-tension-val');
const bioTensionBar = document.getElementById('bio-tension-bar');
const bioPostureVal = document.getElementById('bio-posture-val');
const bioPostureBar = document.getElementById('bio-posture-bar');
const careScanBtn = document.getElementById('care-scan-btn');
const careAnalyzeBtn = document.getElementById('care-analyze-btn');
const careResultCard = document.getElementById('care-result-card');
const careResultTitle = document.getElementById('care-result-title');
const careUrgencyChip = document.getElementById('care-urgency-chip');
const careResultSummary = document.getElementById('care-result-summary');
const careStepsList = document.getElementById('care-steps-list');
const careSpecialistText = document.getElementById('care-specialist-text');
const careQuestionsList = document.getElementById('care-questions-list');
const careSpeakBtn = document.getElementById('care-speak-btn');
const careOpenMapsBtn = document.getElementById('care-open-maps-btn');
const careLocateBtn = document.getElementById('care-locate-btn');
const careLocationLabel = document.getElementById('care-location-label');
const careMapCanvasEl = document.getElementById('care-map-canvas');
const careCentersList = document.getElementById('care-centers-list');

const safetySettingsToggle = document.getElementById('safety-settings-toggle');
const safetyFormPanel = document.getElementById('safety-form-panel');
const simulateCriticalBtn = document.getElementById('simulate-critical-btn');
const testAlertBtn = document.getElementById('test-alert-btn');
const trustedContactInput = document.getElementById('trusted-contact-input');
const webhookUrlInput = document.getElementById('webhook-url-input');
const tgTokenInput = document.getElementById('tg-token-input');
const tgChatInput = document.getElementById('tg-chat-input');

const criticalOverlay = document.getElementById('critical-overlay');
const criticalCheckinCard = document.getElementById('critical-checkin-card');
const criticalSosCard = document.getElementById('critical-sos-card');
const checkinCountdownNum = document.getElementById('checkin-countdown-num');
const checkinBarFill = document.getElementById('checkin-bar-fill');
const checkinReasonText = document.getElementById('checkin-reason-text');
const criticalCancelBtn = document.getElementById('critical-cancel-btn');
const sosContactName = document.getElementById('sos-contact-name');
const sosEventSummary = document.getElementById('sos-event-summary');
const sosEventTime = document.getElementById('sos-event-time');
const sosDeliveryStatus = document.getElementById('sos-delivery-status');
const sosMuteBtn = document.getElementById('sos-mute-btn');
const sosResolveBtn = document.getElementById('sos-resolve-btn');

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
let currentUiLang = 'en-US';
let latestHeadCursor = { active: false, normX: 0.5, normY: 0.5, snapped: false, label: null };

function tr(key) {
  return t(currentUiLang, key);
}

const STATE_PILL_KEYS = {
  idle: 'stateIdle',
  standby: 'stateStandby',
  listening: 'stateListening',
  speaking: 'stateSpeaking',
  thinking: 'stateThinking',
  pinging: 'statePinging',
  connected: 'stateConnected',
  error: 'stateError',
};

const SPHERE_CAPTION_KEYS = {
  idle: 'sphereIdle',
  standby: 'sphereStandby',
  listening: 'sphereListening',
  speaking: 'sphereSpeaking',
  thinking: 'sphereThinking',
  pinging: 'spherePinging',
  connected: 'sphereConnected',
  error: 'sphereError',
};

function getStatePillText(state) {
  return tr(STATE_PILL_KEYS[state] || 'stateIdle');
}

function getSphereCaption(state) {
  return tr(SPHERE_CAPTION_KEYS[state] || 'sphereIdle');
}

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
  statusPill.textContent = getStatePillText(state);
  if (sphereCaption) {
    sphereCaption.textContent = getSphereCaption(state);
  }
  voiceSphere.setState(state);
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
      statusPill.textContent = getStatePillText(fallbackState);
      if (sphereCaption) {
        sphereCaption.textContent = getSphereCaption(fallbackState);
      }
      voiceSphere.setState(fallbackState);
      orbLabel.textContent =
        fallbackState === 'listening'
          ? 'Listening for your command...'
          : fallbackState === 'standby'
            ? 'Say "Mila" or "Мила"'
            : 'Tap the sphere or Start Voice below';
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

let cachedActiveTab = null;

function invalidateActiveTabCache() {
  cachedActiveTab = null;
}

async function getTargetActiveTab({ useCache = false } = {}) {
  if (useCache && cachedActiveTab && typeof cachedActiveTab.id === 'number') {
    return cachedActiveTab;
  }

  const [currentTab] = await chrome.tabs.query({
    active: true,
    currentWindow: true,
  });

  if (currentTab && currentTab.url && !currentTab.url.startsWith('chrome-extension://')) {
    cachedActiveTab = currentTab;
    return currentTab;
  }

  const activeNormalTabs = await chrome.tabs.query({
    active: true,
    windowType: 'normal',
  });
  // Tabs whose URL we cannot see (chrome://, other extensions) are still real targets:
  // sendToActiveTab() reports them as restricted instead of falling back to our own UI tab.
  const webTab = activeNormalTabs.find((tab) => !tab.url?.startsWith('chrome-extension://'));
  const resolved = webTab || currentTab || null;
  cachedActiveTab = resolved && !resolved.url?.startsWith('chrome-extension://') ? resolved : null;
  return resolved;
}

async function sendToActiveTab(payload) {
  const isHighFreqCursor = payload?.type === 'HIGHLIGHT_NEAREST';
  let activeTab = await getTargetActiveTab({ useCache: isHighFreqCursor });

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
  const message = { ...payload, source: 'qoldau-sidepanel', timestamp: Date.now() };

  let response;
  try {
    response = await chrome.tabs.sendMessage(activeTab.id, message);
  } catch {
    // Re-resolve active tab in case cached tab was closed or navigated
    invalidateActiveTabCache();
    activeTab = await getTargetActiveTab({ useCache: false });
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
  const labelSpan = toggleNumbersBtn.querySelector('span');
  const nextLabel = numbersShown ? `${tr('hideNumbers')} (${count})` : tr('showNumbers');
  if (labelSpan) labelSpan.textContent = nextLabel;
  else toggleNumbersBtn.textContent = nextLabel;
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

    case 'NAV_NEW_TAB': {
      try {
        await chrome.tabs.create({});
        appendLog('RX', 'NAV_NEW_TAB OK');
        return { ok: true };
      } catch (err) {
        appendLog('ERR', String(err));
        return { ok: false };
      }
    }

    case 'NAV_CLOSE_TAB': {
      try {
        const activeTab = await getTargetActiveTab();
        if (activeTab?.id) await chrome.tabs.remove(activeTab.id);
        appendLog('RX', 'NAV_CLOSE_TAB OK');
        return { ok: true };
      } catch (err) {
        appendLog('ERR', String(err));
        return { ok: false };
      }
    }

    case 'NAV_REFRESH': {
      try {
        const activeTab = await getTargetActiveTab();
        if (activeTab?.id) await chrome.tabs.reload(activeTab.id);
        appendLog('RX', 'NAV_REFRESH OK');
        return { ok: true };
      } catch (err) {
        appendLog('ERR', String(err));
        return { ok: false };
      }
    }

    case 'START_CALIBRATION': {
      const ok = headTracker.startCalibration();
      return { ok };
    }

    case 'TYPE_TEXT':
      return runTabCommand(
        { type: 'TYPE_TEXT', text: cmd.text, submit: Boolean(cmd.submit), fromAI: Boolean(cmd.viaAI) },
        `TYPE_TEXT("${cmd.text}"${cmd.submit ? ', submit' : ''}) (voice)`,
        ({ response }) => {
          setUIState('connected', `Typed "${response.text}"`, 1800);
          appendLog('RX', `TYPE_TEXT OK -> "${response.text}"${response.submitted ? ' [submitted]' : ''}`);
        }
      );

    case 'CLICK_ELEMENT':
      return runTabCommand(
        { type: 'CLICK_CONTEXT_ELEMENT', number: cmd.number },
        `CLICK_ELEMENT(#${cmd.number} "${cmd.label || ''}") (AI)`,
        ({ response }) => {
          setUIState('connected', `Clicked: ${response.label}`, 1800);
          appendLog('RX', `CLICK_ELEMENT(#${cmd.number}) OK -> <${response.tag}> "${response.label}"`);
        }
      );

    case 'CLICK_POINT':
      return runTabCommand(
        { type: 'CLICK_POINT', x: cmd.x, y: cmd.y },
        `CLICK_POINT(${cmd.x}, ${cmd.y}) (AI Vision)`,
        ({ response }) => {
          setUIState('connected', `Clicked: ${response.label}`, 1800);
          appendLog('RX', `CLICK_POINT(${cmd.x}, ${cmd.y}) OK -> <${response.tag}> "${response.label}"`);
        }
      );

    case 'OPEN_URL': {
      try {
        const activeTab = await getTargetActiveTab();
        appendLog('TX', `OPEN_URL(${cmd.url}) (AI)`);
        if (activeTab && typeof activeTab.id === 'number' && !activeTab.url?.startsWith('chrome-extension://')) {
          await chrome.tabs.update(activeTab.id, { url: cmd.url });
        } else {
          await chrome.tabs.create({ url: cmd.url });
        }
        setUIState('connected', `Opening ${new URL(cmd.url).hostname}`, 2000);
        appendLog('RX', `OPEN_URL OK -> ${cmd.url}`);
        return { ok: true };
      } catch (err) {
        setUIState('error', 'Could not open that website', 2200);
        appendLog('ERR', String(err));
        return { ok: false, error: err };
      }
    }

    case 'AI_ANSWER': {
      if (aiReplyText && cmd.reply) {
        aiReplyText.textContent = cmd.reply;
      }
      setUIState('connected', 'Answered by Gemini AI', 2200);
      return { ok: true };
    }

    case 'TRIGGER_MAGNET_CLICK':
      return runTabCommand({ type: 'TRIGGER_MAGNET_CLICK' }, 'TRIGGER_MAGNET_CLICK (voice)', ({ response }) => {
        setUIState('connected', `Magnet clicked: ${response.label}`, 1600);
        appendLog('RX', `MAGNET_CLICK OK -> "${response.label}"`);
      });

    case 'PAUSE_TRACKING': {
      applyPausedUI(true);
      setUIState('standby', 'Tracking paused — say "Resume" or hold top-left corner', 2200);
      appendLog('VOICE', 'Tracking paused via voice command.');
      return { ok: true, paused: true };
    }

    case 'RESUME_TRACKING': {
      applyPausedUI(false);
      setUIState('connected', 'Tracking resumed', 1800);
      appendLog('VOICE', 'Tracking resumed via voice command.');
      return { ok: true, paused: false };
    }

    case 'SET_CONTROL_MODE': {
      const nextMode = applyControlModeUI(cmd.mode === 'scroll' ? 'scroll' : 'cursor');
      setUIState('connected', nextMode === 'scroll' ? 'Smooth Auto-Scroll Mode' : 'Virtual Cursor Mode', 1800);
      appendLog('VOICE', `Switched to ${nextMode} mode.`);
      return { ok: true, mode: nextMode };
    }

    case 'TRIGGER_SOS': {
      syncSafetySettingsFromInputs();
      criticalMode.enterCheckin({
        reason: `Voice distress phrase ("${cmd.raw || 'help'}")`,
        triggerType: 'VOICE_SOS',
        elapsedMs: 1000,
      });
      return { ok: true, sos: true };
    }

    default:
      return { ok: false };
  }
}

// =========================================================================
// Google Gemini AI Brain (Dynamic Commands + Replies)
// =========================================================================

const aiBrain = new GeminiBrain({
  onLog: (kind, msg) => appendLog(kind, msg),
});

function updateAiStatusUI() {
  const ready = aiBrain.isReady();
  if (aiStatusChip) {
    aiStatusChip.dataset.state = ready ? 'tracking' : 'off';
    aiStatusChip.textContent = ready ? tr('aiActive') : tr('aiOffline');
  }
}

async function getPageContextForAI() {
  try {
    const { response } = await sendToActiveTab({ type: 'GET_PAGE_CONTEXT' });
    if (response?.status === 'OK') {
      if (latestHeadCursor.active || headTracker.running) {
        response.headCursor = {
          active: true,
          x: Math.round((latestHeadCursor.normX ?? 0.5) * 1000),
          y: Math.round((latestHeadCursor.normY ?? 0.5) * 1000),
          snapped: Boolean(latestHeadCursor.snapped),
          targetLabel: latestHeadCursor.label || null,
        };
      }
      return response;
    }
  } catch {
    // Restricted chrome:// page or no normal tab — Gemini can still answer or open URLs
  }
  return null;
}

/**
 * Collects what the AI safety gate needs to judge an AI-proposed action:
 * the current page URL and the real label of the control that would be pressed.
 */
async function assessAiCommandForSafety(cmd) {
  const activeTab = await getTargetActiveTab().catch(() => null);
  let targetLabel = '';
  if (cmd.type === 'CLICK_POINT') {
    const { response } = await sendToActiveTab({ type: 'PROBE_POINT', x: cmd.x, y: cmd.y });
    if (response?.status !== 'OK') {
      return { requiresConfirmation: true, reason: 'unknown_target', summary: `Click screen (${cmd.x}, ${cmd.y})` };
    }
    targetLabel = response.label || response.href || response.tag || '';
  } else if (cmd.type === 'TRIGGER_MAGNET_CLICK') {
    targetLabel = latestHeadCursor.label || '';
  } else if (cmd.type === 'CLICK_ELEMENT') {
    targetLabel = cmd.label || '';
  }
  return assessAiCommand(cmd, { transcript: cmd.raw || '', pageUrl: activeTab?.url || '', targetLabel });
}

function showAiConfirmation({ pending, summary }) {
  if (!aiConfirmCard) return;
  aiConfirmCard.hidden = !pending;
  if (pending) {
    if (aiConfirmSummary) aiConfirmSummary.textContent = summary || '';
    aiConfirmYesBtn?.focus({ preventScroll: false });
  }
}

aiConfirmYesBtn?.addEventListener('click', () => voiceAssistant.resolveConfirmation(true, 'button'));
aiConfirmNoBtn?.addEventListener('click', () => voiceAssistant.resolveConfirmation(false, 'button'));

async function captureActiveTabScreenshot() {
  try {
    const activeTab = await getTargetActiveTab();
    if (!activeTab || typeof activeTab.windowId !== 'number' || isRestrictedUrl(activeTab.url)) {
      return null;
    }
    const dataUrl = await chrome.tabs.captureVisibleTab(activeTab.windowId, {
      format: 'jpeg',
      quality: 65,
    });
    if (typeof dataUrl !== 'string') return null;
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return null;
    return {
      mimeType: 'image/jpeg',
      data: dataUrl.slice(commaIdx + 1),
    };
  } catch {
    return null;
  }
}

const sealedWriteQueues = new Map();

/** Seals secret fields and writes them in order (latest save always wins). */
function persistSealed(storageKey, value, fields) {
  const prev = sealedWriteQueues.get(storageKey) || Promise.resolve();
  const next = prev
    .then(() => sealFields(value, fields))
    .then((sealed) => chrome.storage.local.set({ [storageKey]: sealed }))
    .catch((err) => appendLog('ERR', `Could not save settings securely: ${err?.message || err}`));
  sealedWriteQueues.set(storageKey, next);
  return next;
}

/** Reads a settings object, opening sealed fields and upgrading legacy plain-text secrets. */
async function restoreSealed(storageKey, fields) {
  const stored = await chrome.storage.local.get(storageKey);
  const raw = stored?.[storageKey];
  if (!raw) return null;
  const { value, hadPlaintext } = await openFields(raw, fields);
  if (hadPlaintext) {
    persistSealed(storageKey, value, fields);
    appendLog('SYS', 'Upgraded saved credentials to encrypted storage.');
  }
  return value;
}

function saveAiSettingsFromUI() {
  const next = {
    enabled: Boolean(aiEnabledCheck?.checked),
    apiKey: String(aiKeyInput?.value || '').trim(),
    model: String(aiModelSelect?.value || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL,
    aiFirst: Boolean(aiFirstCheck?.checked),
    visionEnabled: aiVisionCheck ? Boolean(aiVisionCheck.checked) : true,
  };
  aiBrain.setSettings(next);
  updateAiStatusUI();
  persistSealed('qoldauAiSettings', next, AI_SECRET_FIELDS);
  return next;
}

async function restoreAiSettings() {
  try {
    const saved = await restoreSealed('qoldauAiSettings', AI_SECRET_FIELDS);
    if (saved) {
      if (aiEnabledCheck) aiEnabledCheck.checked = Boolean(saved.enabled);
      if (aiKeyInput && saved.apiKey) aiKeyInput.value = saved.apiKey;
      if (aiModelSelect && saved.model) aiModelSelect.value = saved.model;
      if (aiFirstCheck && typeof saved.aiFirst === 'boolean') aiFirstCheck.checked = saved.aiFirst;
      if (aiVisionCheck && typeof saved.visionEnabled === 'boolean') aiVisionCheck.checked = saved.visionEnabled;
      aiBrain.setSettings(saved);
    }
  } catch {
    // Ignore storage lookup errors
  }
  updateAiStatusUI();
}

const voiceAssistant = new JarvisVoiceAssistant({
  lang: 'en-US',
  isNumbersVisible: () => numbersShown,
  isHeadCursorActive: () => Boolean(headTracker.running || latestHeadCursor.active || latestHeadCursor.snapped),
  interpretWithAI: async (text) => {
    if (!aiBrain.isReady()) return null;
    const [page, screenshot] = await Promise.all([
      getPageContextForAI(),
      aiBrain.settings.visionEnabled ? captureActiveTabScreenshot() : Promise.resolve(null),
    ]);
    return aiBrain.interpret(text, { lang: voiceAssistant.lang, page, screenshot });
  },
  isAiFirst: () => Boolean(aiBrain.isReady() && aiBrain.settings.aiFirst),
  assessCommand: assessAiCommandForSafety,
  onConfirmationChange: showAiConfirmation,
  onThinking: (active) => {
    if (active) {
      setUIState('thinking', 'Asking Gemini AI...', 0);
      if (matchedActionText) matchedActionText.textContent = 'Thinking with Gemini...';
    }
  },
  onStateChange: ({ mode, enabled, lang, detail }) => {
    voiceToggleBtn.dataset.active = String(enabled);
    voiceToggleLabel.textContent = enabled ? tr('stopVoice') : tr('startVoice');

    const langShort = SUPPORTED_LANGUAGES[lang]?.short || LANG_SHORT[currentUiLang] || 'EN';
    voiceChip.dataset.state = mode;
    if (mode === 'off') voiceChip.textContent = `${tr('voiceOffChip')} (${langShort})`;
    else if (mode === 'standby') voiceChip.textContent = `${tr('stateStandby')} (${langShort})`;
    else if (mode === 'listening') voiceChip.textContent = `${tr('stateListening')} (${langShort})`;
    else if (mode === 'speaking') voiceChip.textContent = tr('stateSpeaking');
    else voiceChip.textContent = tr('allowBtn');

    const orbState = mode === 'off' ? 'idle' : mode;
    setUIState(orbState, detail || orbLabel.textContent, 0);
    syncHubState({ micState: mode });
  },
  onTranscript: ({ text, isFinal, matchedAction, reply }) => {
    transcriptBox.classList.toggle('is-interim', !isFinal);
    transcriptText.textContent = `"${text}"`;
    // React visually on the 3D Jarvis Sphere with every spoken syllable / phrase!
    voiceSphere.pulse(isFinal ? 0.95 : 0.6);
    if (matchedActionText) {
      if (!isFinal) matchedActionText.textContent = 'Listening...';
      else if (matchedAction) matchedActionText.textContent = matchedAction;
      else
        matchedActionText.textContent = voiceAssistant.directMode
          ? 'Not recognized — try again'
          : 'Say "Mila" first (or switch to Direct mode)';
    }
    if (aiReplyText && reply) {
      aiReplyText.textContent = reply;
    }
  },
  onCommand: handleVoiceCommand,
  onLog: (kind, msg) => appendLog(kind, msg),
  onActiveTimerTick: (remainingMs, totalMs) => {
    const pct = totalMs > 0 ? Math.max(0, Math.min(100, (remainingMs / totalMs) * 100)) : 0;
    activeTimerFill.style.width = `${pct}%`;
  },
  isInCriticalCheckin: () => criticalMode.phase === 'checkin',
  onCriticalCancel: (source) => {
    criticalMode.cancel(source);
  },
  onPermissionNeeded: () => {
    permissionBanner.hidden = false;
  },
  onAudioActivity: (active) => {
    statusOrb.dataset.hearing = String(Boolean(active));
    voiceSphere.setHearing(Boolean(active));
  },
});

function updateLangButtonsUI(langCode) {
  const norm = normalizeUiLang(langCode);
  langButtons.forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.lang === norm));
  });
  if (topbarLangBtn) {
    topbarLangBtn.textContent = LANG_SHORT[norm] || 'EN';
  }
}

function applyUiLanguage(langCode) {
  const norm = normalizeUiLang(langCode);
  currentUiLang = norm;
  document.documentElement.lang = norm.split('-')[0];
  updateLangButtonsUI(norm);

  // Translate all static [data-i18n] and [data-i18n-placeholder] elements
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(norm, key);
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) el.setAttribute('placeholder', t(norm, key));
  });

  // Refresh dynamic state labels so nothing stays in the previous language
  const curState = statusOrb?.dataset?.state || 'idle';
  if (statusPill) statusPill.textContent = getStatePillText(curState);
  if (sphereCaption) sphereCaption.textContent = getSphereCaption(curState);
  if (voiceToggleLabel) {
    voiceToggleLabel.textContent = voiceAssistant.enabled ? tr('stopVoice') : tr('startVoice');
  }
  if (cameraToggleLabel) {
    cameraToggleLabel.textContent = headTracker.running ? tr('stopCamera') : tr('startCamera');
  }
  if (pauseTrackingBtn) {
    pauseTrackingBtn.textContent = headTracker.paused ? tr('resumeTracking') : tr('pauseTracking');
  }
  const numSpan = toggleNumbersBtn?.querySelector('span');
  if (numSpan) {
    numSpan.textContent = numbersShown ? tr('hideNumbers') : tr('showNumbers');
  }
  if (voiceChip) {
    const short = LANG_SHORT[norm] || 'EN';
    const m = voiceAssistant.mode;
    if (m === 'off') voiceChip.textContent = `${tr('voiceOffChip')} (${short})`;
    else if (m === 'standby') voiceChip.textContent = `${tr('stateStandby')} (${short})`;
    else if (m === 'listening') voiceChip.textContent = `${tr('stateListening')} (${short})`;
    else if (m === 'speaking') voiceChip.textContent = tr('stateSpeaking');
  }
  if (headChip) {
    if (!headTracker.running) headChip.textContent = tr('cameraOffChip');
    else if (headTracker.paused) headChip.textContent = tr('cameraPausedChip');
    else headChip.textContent = tr('cameraActiveChip');
  }
  if (faceLockBadge) {
    faceLockBadge.textContent = faceLockBadge.dataset.locked === 'true' ? tr('faceLocked') : tr('noFace');
  }
  if (aiStatusChip) {
    aiStatusChip.textContent = aiBrain.isReady() ? tr('aiActive') : tr('aiOffline');
  }
  if (gestureStatusText) {
    const gMap = {
      blink: tr('gestureBlink'),
      mouth: tr('gestureMouth'),
      smile: tr('gestureSmile'),
      off: tr('gestureOff'),
    };
    gestureStatusText.textContent = gMap[headTracker.gesture.mode] || tr('gestureOff');
  }
  if (safetySettingsToggle && safetyFormPanel) {
    safetySettingsToggle.textContent = safetyFormPanel.hidden ? tr('showBtn') : tr('hideBtn');
  }
  if (sosMuteBtn) {
    sosMuteBtn.textContent = criticalMode.muted ? tr('unmuteChime') : tr('muteChime');
  }

  // Sync language live to Background Hub & all open tabs (Floating Shadow DOM HUD + SOS Banner)
  syncHubState({ lang: norm });
}

async function selectLanguage(langCode) {
  if (!SUPPORTED_LANGUAGES[langCode]) return;
  applyUiLanguage(langCode);
  await voiceAssistant.setLanguage(langCode);
  try {
    await chrome.storage.local.set({ qoldauVoiceLang: langCode });
    await saveSettings({ lang: langCode });
  } catch {
    // Storage optional in constrained contexts
  }
}

async function restoreSavedLanguage() {
  try {
    const stored = await chrome.storage.local.get('qoldauVoiceLang');
    const saved = stored?.qoldauVoiceLang;
    if (saved && SUPPORTED_LANGUAGES[saved]) {
      applyUiLanguage(saved);
      await voiceAssistant.setLanguage(saved);
      return;
    }
  } catch {
    // Ignore storage lookup issues
  }
  applyUiLanguage('en-US');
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
    // When numbers appear and Voice is on, open an active listening window right away
    if (numbersShown && voiceAssistant.enabled && !voiceAssistant.directMode) {
      voiceAssistant.enterActiveWindow();
    }
    setUIState(
      'connected',
      numbersShown ? `Showing ${response.count} numbered targets — say any number to click` : 'Number badges hidden',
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
topbarLangBtn?.addEventListener('click', () => {
  selectLanguage(nextUiLang(currentUiLang));
});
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
clickNumberInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') clickNumberFromInput();
});
typeTextBtn.addEventListener('click', () => typeTextFromInput(false));
dictateTextInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') typeTextFromInput(true);
});
clearLogBtn.addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  commandLog.innerHTML = '';
  appendLog('SYS', 'Activity history cleared.');
});

goBackBtn?.addEventListener('click', executeNavigationBack);

function applyTheme(isLight) {
  const light = Boolean(isLight);
  document.body.classList.toggle('light-theme', light);
  if (themeToggleBtn) {
    themeToggleBtn.setAttribute('aria-pressed', String(light));
    themeToggleBtn.textContent = light ? '☾' : '☀';
  }
  voiceSphere.setLightMode(light);
  if (typeof careMap !== 'undefined' && careMap) {
    careMap.setLightMode(light);
  }
}

themeToggleBtn?.addEventListener('click', () => {
  const next = !document.body.classList.contains('light-theme');
  applyTheme(next);
  try {
    chrome.storage.local.set({ qoldauTheme: next ? 'light' : 'dark' });
  } catch {
    // Optional preference storage
  }
});

async function restoreTheme() {
  try {
    const stored = await chrome.storage.local.get('qoldauTheme');
    if (stored?.qoldauTheme === 'light') {
      applyTheme(true);
    }
  } catch {
    // Ignore
  }
}

function applyLargeText(enabled) {
  document.body.classList.toggle('large-text', Boolean(enabled));
  largeTextBtn?.setAttribute('aria-pressed', String(Boolean(enabled)));
}

largeTextBtn?.addEventListener('click', () => {
  const next = !document.body.classList.contains('large-text');
  applyLargeText(next);
  try {
    chrome.storage.local.set({ qoldauLargeText: next });
  } catch {
    // Optional preference storage
  }
});

async function restoreLargeText() {
  try {
    const stored = await chrome.storage.local.get('qoldauLargeText');
    if (stored?.qoldauLargeText) {
      applyLargeText(true);
    }
  } catch {
    // Ignore
  }
}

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

function describeSensitivity(val) {
  if (val <= 0.55) return 'Gentle / Precise';
  if (val <= 0.85) return 'Comfortable';
  if (val <= 1.15) return 'Balanced';
  return 'High Speed';
}

function applySensitivityUI(val) {
  const num = Math.max(0.35, Math.min(1.6, Number(val) || DEFAULT_UI_SENSITIVITY));
  if (sensitivitySlider) sensitivitySlider.value = num.toFixed(2);
  if (sensitivityValue) sensitivityValue.textContent = `${num.toFixed(2)}× · ${describeSensitivity(num)}`;
  sensitivityPresetButtons.forEach((btn) => {
    const presetVal = Number(btn.dataset.sensitivity);
    btn.setAttribute('aria-pressed', String(Math.abs(presetVal - num) < 0.03));
  });
  headTracker.setSensitivity(num);
  return num;
}

// =========================================================================
// Critical Mode (Non-Medical Safety & Support Mode) + Anomaly Monitor
// =========================================================================

const safetyMonitor = new SafetyAnomalyMonitor();

const criticalMode = new CriticalModeController({
  sendToTab: sendToActiveTab,
  speakCalm: (text) => voiceAssistant.speak(text),
  getLanguage: () => voiceAssistant.lang,
  onLog: (kind, msg) => appendLog(kind, msg),
  onStateChange: (state) => {
    criticalOverlay.dataset.phase = state.phase;

    if (state.phase === 'normal') {
      criticalOverlay.hidden = true;
      criticalCheckinCard.hidden = true;
      criticalSosCard.hidden = true;
      safetyMonitor.reset();
      return;
    }

    criticalOverlay.hidden = false;

    if (state.phase === 'checkin') {
      criticalCheckinCard.hidden = false;
      criticalSosCard.hidden = true;
      const sec = Math.max(0, Math.ceil((state.remainingMs ?? 6000) / 1000));
      const pct = state.totalMs ? Math.max(0, Math.min(100, (state.remainingMs / state.totalMs) * 100)) : 100;
      checkinCountdownNum.textContent = String(sec);
      checkinBarFill.style.width = `${pct}%`;
      checkinReasonText.textContent = state.reason || '';
      return;
    }

    if (state.phase === 'sos') {
      criticalCheckinCard.hidden = true;
      criticalSosCard.hidden = false;
      sosContactName.textContent = state.contactName || 'Trusted Caregiver (Demo)';
      sosMuteBtn.dataset.muted = String(Boolean(state.muted));
      sosMuteBtn.textContent = state.muted ? 'Unmute Chime' : 'Mute Chime';

      if (state.event) {
        sosEventSummary.textContent = state.event.summary;
        sosEventTime.textContent = `Logged: ${state.event.timestamp}`;
        const parts = [];
        if (state.event.webhookStatus && state.event.webhookStatus !== 'not_configured') {
          parts.push(`Webhook: ${state.event.webhookStatus}`);
        }
        if (state.event.telegramStatus && state.event.telegramStatus !== 'not_configured') {
          parts.push(`Telegram: ${state.event.telegramStatus}`);
        }
        sosDeliveryStatus.textContent = parts.length
          ? parts.join(' · ')
          : 'Logged locally on this device (no external webhook configured)';
      }
    }
  },
});

function syncSafetySettingsFromInputs() {
  const settings = {
    contactName: trustedContactInput.value.trim() || 'Trusted Caregiver (Demo)',
    webhookUrl: webhookUrlInput.value.trim(),
    telegramBotToken: tgTokenInput.value.trim(),
    telegramChatId: tgChatInput.value.trim(),
  };
  criticalMode.setSettings(settings);
  persistSealed('qoldauSafetySettings', settings, SAFETY_SECRET_FIELDS);
}

async function restoreSafetySettings() {
  try {
    const saved = await restoreSealed('qoldauSafetySettings', SAFETY_SECRET_FIELDS);
    if (saved) {
      if (saved.contactName) trustedContactInput.value = saved.contactName;
      if (saved.webhookUrl) webhookUrlInput.value = saved.webhookUrl;
      if (saved.telegramBotToken) tgTokenInput.value = saved.telegramBotToken;
      if (saved.telegramChatId) tgChatInput.value = saved.telegramChatId;
      criticalMode.setSettings(saved);
    }
  } catch {
    // Ignore storage lookup errors
  }
}

function handleSafetyFrameSample(nose, calibration, nowMs) {
  if (criticalMode.phase === 'checkin') {
    const recovery = safetyMonitor.evaluateCheckinRecovery(nose, calibration, nowMs);
    if (recovery.recovered) {
      criticalMode.cancel('look_at_screen');
    }
    return true; // Suppress normal cursor streaming while dimmed
  }

  if (criticalMode.phase === 'sos') {
    return true;
  }

  const anomaly = safetyMonitor.evaluateFrame(nose, calibration, nowMs);
  if (anomaly.triggered) {
    criticalMode.enterCheckin({
      reason: anomaly.reason,
      triggerType: anomaly.triggerType,
      elapsedMs: anomaly.elapsedMs,
    });
    return true;
  }
  return false;
}

// =========================================================================
// Live Tremor Filter Sparkline (Raw vs Filtered EMA+Deadzone)
// =========================================================================

const sparkHistory = [];
const SPARK_MAX = 64;
const sparkCtx = tremorSparkline ? tremorSparkline.getContext('2d') : null;

function pushSparklineSample({ rawX, normX, faceDetected }) {
  if (faceLockBadge) {
    faceLockBadge.dataset.locked = String(Boolean(faceDetected));
    faceLockBadge.textContent = faceDetected ? tr('faceLocked') : tr('noFace');
  }
  if (typeof rawX !== 'number' || typeof normX !== 'number') return;

  sparkHistory.push({ rawX, normX });
  if (sparkHistory.length > SPARK_MAX) sparkHistory.shift();
  drawSparkline();
}

function drawSparkline() {
  if (!sparkCtx || !tremorSparkline) return;
  const w = tremorSparkline.width;
  const h = tremorSparkline.height;
  sparkCtx.clearRect(0, 0, w, h);

  // Subtle center reference line
  sparkCtx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  sparkCtx.lineWidth = 1;
  sparkCtx.beginPath();
  sparkCtx.moveTo(0, h / 2);
  sparkCtx.lineTo(w, h / 2);
  sparkCtx.stroke();

  if (sparkHistory.length < 2) return;
  const stepX = w / (SPARK_MAX - 1);

  // Raw noisy signal (vivid orchid-coral)
  sparkCtx.strokeStyle = 'rgba(255, 95, 86, 0.85)';
  sparkCtx.lineWidth = 1.5;
  sparkCtx.beginPath();
  sparkHistory.forEach((pt, idx) => {
    const x = idx * stepX;
    const y = (1 - pt.rawX) * (h - 6) + 3;
    if (idx === 0) sparkCtx.moveTo(x, y);
    else sparkCtx.lineTo(x, y);
  });
  sparkCtx.stroke();

  // Filtered smooth signal (Qoldau luminous chartreuse)
  sparkCtx.strokeStyle = '#C7F03D';
  sparkCtx.lineWidth = 2.2;
  sparkCtx.beginPath();
  sparkHistory.forEach((pt, idx) => {
    const x = idx * stepX;
    const y = (1 - pt.normX) * (h - 6) + 3;
    if (idx === 0) sparkCtx.moveTo(x, y);
    else sparkCtx.lineTo(x, y);
  });
  sparkCtx.stroke();
}

function updateCursorTelemetry({ normX, normY, snapped, label, dwellProgress, edgeScrolling, tabError }) {
  latestHeadCursor = {
    active: Boolean(headTracker.running || snapped),
    normX: typeof normX === 'number' ? normX : latestHeadCursor.normX,
    normY: typeof normY === 'number' ? normY : latestHeadCursor.normY,
    snapped: Boolean(snapped),
    label: label || null,
  };

  if (screenMapDot && typeof normX === 'number' && typeof normY === 'number') {
    screenMapDot.style.left = `${Math.round(normX * 100)}%`;
    screenMapDot.style.top = `${Math.round(normY * 100)}%`;
    screenMapDot.classList.toggle('is-snapped', Boolean(snapped));
  }

  const pct = Math.round(Math.max(0, Math.min(1, Number(dwellProgress) || 0)) * 100);
  if (dwellPctLabel) dwellPctLabel.textContent = `${pct}%`;
  if (dwellBarFill) dwellBarFill.style.width = `${pct}%`;

  if (headTabWarning) {
    if (tabError) {
      headTabWarning.hidden = false;
      headTabWarning.textContent = 'Open a normal website (e.g., Wikipedia or YouTube) — Chrome restricts internal pages.';
    } else {
      headTabWarning.hidden = true;
      headTabWarning.textContent = '';
    }
  }

  if (headTargetLabel) {
    if (tabError) headTargetLabel.textContent = 'Restricted page';
    else if (edgeScrolling) headTargetLabel.textContent = edgeScrolling === 'up' ? 'Edge scrolling up' : 'Edge scrolling down';
    else if (snapped && label) headTargetLabel.textContent = `Target: ${label}`;
    else headTargetLabel.textContent = 'Move head toward any button or link';
  }
}

function gestureLabel(mode) {
  const keyMap = {
    blink: 'gestureBlink',
    mouth: 'gestureMouth',
    smile: 'gestureSmile',
    off: 'gestureOff',
  };
  return tr(keyMap[mode] || 'gestureOff');
}

function updateGestureUI(mode) {
  gestureButtons.forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.gesture === mode));
  });
  if (gestureStatusText) {
    gestureStatusText.textContent = gestureLabel(mode);
  }
}

function handleGestureUpdate({ mode, active, progress, shouldClick }) {
  if (gestureMeterFill) {
    const pct = Math.round(Math.max(0, Math.min(1, Number(progress) || 0)) * 100);
    gestureMeterFill.style.width = `${pct}%`;
    gestureMeterFill.dataset.active = String(Boolean(active));
  }
  if (gestureStatusText) {
    if (shouldClick) gestureStatusText.textContent = '✓';
    else if (active) gestureStatusText.textContent = `${gestureLabel(mode)}...`;
    else gestureStatusText.textContent = gestureLabel(mode);
  }
}

function handlePupilVerificationUpdate({ active, status, progress, message }) {
  if (pupilQualityBadge) {
    if (status === 'verified') {
      pupilQualityBadge.dataset.state = 'tracking';
      pupilQualityBadge.textContent = 'Pupils Verified ✓';
    } else if (status === 'optimal' || status === 'holding') {
      pupilQualityBadge.dataset.state = 'listening';
      pupilQualityBadge.textContent = active ? `Verifying ${Math.round((progress || 0) * 100)}%` : 'Close-Up Optimal';
    } else if (status === 'too_far') {
      pupilQualityBadge.dataset.state = 'off';
      pupilQualityBadge.textContent = 'Move Closer';
    } else if (status === 'blinking') {
      pupilQualityBadge.dataset.state = 'off';
      pupilQualityBadge.textContent = 'Open Eyes';
    }
  }

  if (pupilVerifyHint) {
    if (active && message) {
      pupilVerifyHint.hidden = false;
      pupilVerifyHint.textContent = message;
    } else if (status === 'verified' && message) {
      pupilVerifyHint.hidden = false;
      pupilVerifyHint.textContent = message;
    } else if (!active) {
      pupilVerifyHint.hidden = true;
    }
  }

  if (active && calibrationBanner) {
    calibrationBanner.hidden = false;
    calibrationBanner.classList.add('is-pupil-verify');
    calibrationArrow.textContent = status === 'too_far' ? '⤢' : status === 'blinking' ? '◉' : '◎';
    calibrationText.textContent =
      status === 'too_far'
        ? 'Move Closer'
        : status === 'no_face'
          ? 'Look at Camera'
          : status === 'blinking'
            ? 'Open Eyes'
            : 'Locked · Hold Steady';
    calibrationSec.textContent = `${Math.round((progress || 0) * 100)}%`;
  } else if (!headTracker.calibrating && calibrationBanner) {
    calibrationBanner.classList.remove('is-pupil-verify');
    calibrationBanner.hidden = true;
  }

  if (verifyPupilsBtn) {
    verifyPupilsBtn.textContent = active
      ? 'Cancel Verification'
      : status === 'verified'
        ? 'Re-Verify Pupils (Close-Up)'
        : 'Verify Pupils (Close-Up)';
  }
}

const headTracker = new HeadTrackingController({
  videoEl: headVideo,
  canvasEl: headCanvas,
  sendToTab: sendToActiveTab,
  onFrameSample: handleSafetyFrameSample,
  onBeforeVideoPlay: () => {
    cameraPreviewWrap.hidden = false;
  },
  onPermissionNeeded: () => {
    permissionBanner.hidden = false;
  },
  onFilterSample: pushSparklineSample,
  onCursorTelemetry: updateCursorTelemetry,
  onGesture: handleGestureUpdate,
  onPupilVerification: handlePupilVerificationUpdate,
  onBiometricSample: (bio) => handleLiveBiometricCue(bio),
  onSpeakCue: (text) => {
    if (window.speechSynthesis && typeof window.SpeechSynthesisUtterance === 'function') {
      try {
        window.speechSynthesis.cancel();
        const u = new window.SpeechSynthesisUtterance(text);
        u.rate = 1.1;
        window.speechSynthesis.speak(u);
      } catch {
        // Ignore optional audio cue errors
      }
    }
  },
  onStateChange: ({ running, status, detail, calibration, gazeModel, pupilBaseline }) => {
    cameraToggleBtn.dataset.active = String(Boolean(running));
    cameraToggleLabel.textContent = running ? tr('stopCamera') : tr('startCamera');
    if (recenterBtn) recenterBtn.disabled = !running;
    calibrateBtn.disabled = !running;
    if (verifyPupilsBtn) {
      verifyPupilsBtn.disabled = !running;
      if (!running) verifyPupilsBtn.textContent = tr('verifyPupilsBtn');
    }
    cameraPreviewWrap.hidden = !running;

    headChip.dataset.state = status || (running ? 'tracking' : 'off');
    if (status === 'loading') headChip.textContent = tr('cameraLoadingChip');
    else if (status === 'calibrating') headChip.textContent = tr('cameraCalChip');
    else if (status === 'tracking') headChip.textContent = tr('cameraActiveChip');
    else if (status === 'error') headChip.textContent = tr('cameraErrChip');
    else if (status === 'paused') headChip.textContent = tr('cameraPausedChip');
    else headChip.textContent = tr('cameraOffChip');

    syncHubState({
      trackingActive: Boolean(running),
      paused: Boolean(headTracker.paused),
      controlMode: headTracker.controlMode,
    });

    if (!running) {
      latestHeadCursor = { active: false, normX: 0.5, normY: 0.5, snapped: false, label: null };
      updateCursorTelemetry({ normX: 0.5, normY: 0.5, snapped: false, label: null, dwellProgress: 0, tabError: null });
      if (headTargetLabel) headTargetLabel.textContent = 'Turn on camera on any regular website';
      if (calibrationBanner) {
        calibrationBanner.classList.remove('is-pupil-verify');
        calibrationBanner.hidden = true;
      }
    }

    if (detail) {
      orbLabel.textContent = detail;
    }

    if (calibration || gazeModel || pupilBaseline) {
      try {
        const toSave = {};
        if (calibration) toSave.qoldauHeadCalibration = calibration;
        if (gazeModel) toSave.qoldauGazeModel = gazeModel;
        if (pupilBaseline) toSave.qoldauPupilBaseline = pupilBaseline;
        chrome.storage.local.set(toSave);
      } catch {
        // Ignore optional storage failure
      }
    }
  },
  onCalibrationTick: ({ active, remainingSec, step }) => {
    calibrationBanner.classList.remove('is-pupil-verify');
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
    postToBackgroundPort({ type: MSG.OFFSCREEN_STOP });
  } else {
    // Stop offscreen camera first if running so webcam hardware transfers cleanly into Side Panel preview
    postToBackgroundPort({ type: MSG.OFFSCREEN_STOP });
    await headTracker.start();
  }
  cameraToggleBtn.disabled = false;
}

// Seamless MV3 Offscreen handoff when Side Panel closes while tracking is active
window.addEventListener('pagehide', () => {
  if (headTracker.running && offscreenPersistCheck?.checked) {
    try {
      chrome.runtime.sendMessage({
        type: MSG.OFFSCREEN_START,
        config: {
          controlMode: headTracker.controlMode,
          trackingAnchor: headTracker.trackingMode,
          sensitivity: headTracker.filter.sensitivity,
          smoothingAlpha: headTracker.filter.alpha,
          deadZoneRadius: headTracker.deadZoneRadius,
          scrollSpeed: headTracker.scrollSpeed,
          dwellEnabled: headTracker.dwellEnabled,
          dwellMs: headTracker.dwell.dwellMs,
          edgeScrollEnabled: headTracker.edgeScrollEnabled,
          hybridPrecision: headTracker.hybridPrecision,
          flipX: headTracker.flipX,
          trackingPaused: headTracker.paused,
          calibration: headTracker.getCalibration(),
        },
      });
    } catch {
      // Ignore during unload
    }
  }
});

function applyDwellTimeUI(ms) {
  const val = Math.max(400, Math.min(5000, Number(ms) || DEFAULT_UI_DWELL_MS));
  headTracker.setDwellMs(val);
  dwellTimeButtons.forEach((btn) => {
    btn.setAttribute('aria-pressed', String(Number(btn.dataset.dwellMs) === val));
  });
  syncHubState({ dwellMs: val });
  return val;
}

function applyPausedUI(paused, { persist = true } = {}) {
  const next = headTracker.setPaused(Boolean(paused));
  if (pauseTrackingBtn) {
    pauseTrackingBtn.setAttribute('aria-pressed', String(next));
    pauseTrackingBtn.textContent = next ? tr('resumeTracking') : tr('pauseTracking');
  }
  syncHubState({ paused: next });
  if (persist) saveSettings({ trackingPaused: next }).catch(() => {});
  return next;
}

function applyControlModeUI(mode, { persist = true } = {}) {
  const next = headTracker.setControlMode(mode);
  controlModeButtons.forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.controlMode === next));
  });
  syncHubState({ controlMode: next });
  if (persist) saveSettings({ controlMode: next }).catch(() => {});
  return next;
}

function applyDeadZoneUI(radius, { persist = true } = {}) {
  const next = headTracker.setDeadZoneRadius(radius);
  if (deadzoneSlider) deadzoneSlider.value = next.toFixed(2);
  if (deadzoneValue) deadzoneValue.textContent = `${Math.round(next * 100)}% · ${next <= 0.05 ? 'Fine' : next >= 0.14 ? 'Wide Rest' : 'Calm Center'}`;
  syncHubState({ deadZoneRadius: next });
  if (persist) saveSettings({ deadZoneRadius: next }).catch(() => {});
  return next;
}

function applyScrollSpeedUI(speed, { persist = true } = {}) {
  const next = headTracker.setScrollSpeed(speed);
  if (scrollSpeedSlider) scrollSpeedSlider.value = next.toFixed(1);
  if (scrollSpeedValue) scrollSpeedValue.textContent = `${next.toFixed(1)}× · ${next <= 0.7 ? 'Gentle' : next >= 1.6 ? 'Fast' : 'Smooth'}`;
  syncHubState({ scrollSpeed: next });
  if (persist) saveSettings({ scrollSpeed: next }).catch(() => {});
  return next;
}

function applyDwellEnabledUI(enabled) {
  const on = Boolean(enabled);
  headTracker.setDwellEnabled(on);
  if (dwellEnabledCheck) dwellEnabledCheck.checked = on;
  dwellTimeButtons.forEach((btn) => {
    btn.disabled = !on;
  });
  return on;
}

function applyEdgeScrollUI(enabled) {
  const on = Boolean(enabled);
  headTracker.setEdgeScrollEnabled(on);
  if (edgeScrollCheck) edgeScrollCheck.checked = on;
  if (screenMapPad) screenMapPad.classList.toggle('is-no-scroll', !on);
  return on;
}

function applyTrackingModeUI(mode) {
  const next = headTracker.setTrackingMode(mode);
  trackModeButtons.forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.trackMode === next));
  });
  if (pupilQualityBadge) {
    pupilQualityBadge.dataset.state = 'off';
    pupilQualityBadge.textContent =
      next === 'pupils' ? 'Pupils · Ready' : next === 'nose_bridge' ? 'Nose Bridge' : 'Forehead Mode';
  }
  return next;
}

async function restoreHeadSettings() {
  try {
    const stored = await chrome.storage.local.get([
      'qoldauSmoothingAlpha',
      'qoldauHeadSensitivity',
      'qoldauTrackingMode',
      'qoldauHybridPrecision',
      'qoldauFlipX',
      'qoldauHeadCalibration',
      'qoldauGazeModel',
      'qoldauPupilBaseline',
      'qoldauGestureMode',
      'qoldauDwellEnabled',
      'qoldauDwellMs',
      'qoldauEdgeScrollEnabled',
    ]);
    if (typeof stored?.qoldauSmoothingAlpha === 'number') {
      smoothingSlider.value = String(stored.qoldauSmoothingAlpha);
      headTracker.setSmoothingAlpha(stored.qoldauSmoothingAlpha);
      updateSmoothingLabel(stored.qoldauSmoothingAlpha);
    } else {
      smoothingSlider.value = String(DEFAULT_UI_ALPHA);
      headTracker.setSmoothingAlpha(DEFAULT_UI_ALPHA);
      updateSmoothingLabel(DEFAULT_UI_ALPHA);
    }
    if (typeof stored?.qoldauHeadSensitivity === 'number') {
      applySensitivityUI(stored.qoldauHeadSensitivity);
    } else {
      applySensitivityUI(DEFAULT_UI_SENSITIVITY);
    }
    applyTrackingModeUI(typeof stored?.qoldauTrackingMode === 'string' ? stored.qoldauTrackingMode : 'pupils');
    const hybridOn =
      typeof stored?.qoldauHybridPrecision === 'boolean' ? stored.qoldauHybridPrecision : true;
    headTracker.setHybridPrecision(hybridOn);
    if (hybridPrecisionCheck) hybridPrecisionCheck.checked = hybridOn;
    const flipXOn = Boolean(stored?.qoldauFlipX);
    headTracker.setFlipX(flipXOn);
    if (flipXCheck) flipXCheck.checked = flipXOn;
    if (stored?.qoldauHeadCalibration) {
      headTracker.setCalibration(stored.qoldauHeadCalibration);
    }
    if (stored?.qoldauGazeModel) {
      const ok = headTracker.setGazeModel(stored.qoldauGazeModel);
      if (!ok) {
        // Auto-clear legacy v1 gaze models that could have inverted yaw weights
        chrome.storage.local.remove('qoldauGazeModel').catch(() => {});
      }
    }
    if (stored?.qoldauPupilBaseline) {
      headTracker.setPupilNeutral(stored.qoldauPupilBaseline);
    }
    if (typeof stored?.qoldauGestureMode === 'string') {
      headTracker.setGestureMode(stored.qoldauGestureMode);
      updateGestureUI(stored.qoldauGestureMode);
    } else {
      updateGestureUI(headTracker.gesture.mode);
    }
    applyDwellTimeUI(
      typeof stored?.qoldauDwellMs === 'number' ? stored.qoldauDwellMs : DEFAULT_UI_DWELL_MS
    );
    // Default Hold-to-Click OFF so the pointer never ambushes the user with unexpected fast clicks
    applyDwellEnabledUI(
      typeof stored?.qoldauDwellEnabled === 'boolean' ? stored.qoldauDwellEnabled : false
    );
    applyEdgeScrollUI(
      typeof stored?.qoldauEdgeScrollEnabled === 'boolean' ? stored.qoldauEdgeScrollEnabled : true
    );
    const unified = await loadSettings();
    applyControlModeUI(unified.controlMode, { persist: false });
    applyPausedUI(Boolean(unified.trackingPaused), { persist: false });
    applyDeadZoneUI(unified.deadZoneRadius ?? DEFAULT_CENTER_DEADZONE_RADIUS, { persist: false });
    applyScrollSpeedUI(unified.scrollSpeed ?? DEFAULT_SCROLL_SPEED, { persist: false });
    if (offscreenPersistCheck) offscreenPersistCheck.checked = Boolean(unified.offscreenPersistent);
    if (hudContrastCheck) hudContrastCheck.checked = Boolean(unified.highContrastHud);
    syncHubState({ highContrastHud: Boolean(unified.highContrastHud) });
  } catch {
    headTracker.setSmoothingAlpha(DEFAULT_UI_ALPHA || DEFAULT_EMA_ALPHA);
    updateSmoothingLabel(DEFAULT_UI_ALPHA || DEFAULT_EMA_ALPHA);
    applyDwellTimeUI(DEFAULT_UI_DWELL_MS);
    applyDwellEnabledUI(false);
    applyEdgeScrollUI(true);
    applyControlModeUI('cursor', { persist: false });
    applyDeadZoneUI(DEFAULT_CENTER_DEADZONE_RADIUS, { persist: false });
    applyScrollSpeedUI(DEFAULT_SCROLL_SPEED, { persist: false });
  }
}

function switchTab(tabName) {
  tabButtons.forEach((btn) => {
    btn.setAttribute('aria-selected', String(btn.dataset.tab === tabName));
  });
  Object.entries(tabPanels).forEach(([key, panel]) => {
    if (panel) panel.hidden = key !== tabName;
  });
  if (tabName === 'care' && typeof careMap !== 'undefined' && careMap) {
    careMap.render();
  }
}

tabButtons.forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

modeWakeBtn?.addEventListener('click', () => {
  modeWakeBtn.setAttribute('aria-pressed', 'true');
  modeDirectBtn.setAttribute('aria-pressed', 'false');
  voiceAssistant.setDirectMode(false);
});

modeDirectBtn?.addEventListener('click', () => {
  modeWakeBtn.setAttribute('aria-pressed', 'false');
  modeDirectBtn.setAttribute('aria-pressed', 'true');
  voiceAssistant.setDirectMode(true);
});

voiceRepliesCheck?.addEventListener('change', () => {
  voiceAssistant.setVoiceReplies(voiceRepliesCheck.checked);
});

cameraToggleBtn.addEventListener('click', toggleCameraTracking);
recenterBtn?.addEventListener('click', () => headTracker.recenterOnCurrentNose());
calibrateBtn.addEventListener('click', () => headTracker.startCalibration());
verifyPupilsBtn?.addEventListener('click', () => {
  if (headTracker.pupilVerifier.active) {
    headTracker.pupilVerifier.stop();
    handlePupilVerificationUpdate({ active: false, status: 'idle', progress: 0, message: '' });
    return;
  }
  applyTrackingModeUI('pupils');
  headTracker.startPupilVerification();
});
hybridPrecisionCheck?.addEventListener('change', () => {
  const on = headTracker.setHybridPrecision(hybridPrecisionCheck.checked);
  try {
    chrome.storage.local.set({ qoldauHybridPrecision: on });
  } catch {
    // Optional storage
  }
});
flipXCheck?.addEventListener('change', () => {
  const on = headTracker.setFlipX(flipXCheck.checked);
  try {
    chrome.storage.local.set({ qoldauFlipX: on });
  } catch {
    // Optional storage
  }
});
gestureButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.gesture || 'off';
    headTracker.setGestureMode(mode);
    updateGestureUI(mode);
    // Clicking "Off" disables ALL automatic camera clicking (including hold-to-click dwell)
    if (mode === 'off') {
      applyDwellEnabledUI(false);
    }
    try {
      const payload = { qoldauGestureMode: mode };
      if (mode === 'off') payload.qoldauDwellEnabled = false;
      chrome.storage.local.set(payload);
    } catch {
      // Optional storage
    }
  });
});
dwellEnabledCheck?.addEventListener('change', () => {
  const on = applyDwellEnabledUI(dwellEnabledCheck.checked);
  try {
    chrome.storage.local.set({ qoldauDwellEnabled: on });
  } catch {
    // Optional storage
  }
});
edgeScrollCheck?.addEventListener('change', () => {
  const on = applyEdgeScrollUI(edgeScrollCheck.checked);
  try {
    chrome.storage.local.set({ qoldauEdgeScrollEnabled: on });
  } catch {
    // Optional storage
  }
});
dwellTimeButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const ms = applyDwellTimeUI(btn.dataset.dwellMs);
    applyDwellEnabledUI(true);
    try {
      chrome.storage.local.set({ qoldauDwellMs: ms, qoldauDwellEnabled: true });
      saveSettings({ dwellMs: ms, dwellEnabled: true }).catch(() => {});
    } catch {
      // Optional storage
    }
  });
});

pauseTrackingBtn?.addEventListener('click', () => {
  applyPausedUI(!headTracker.paused);
});

controlModeButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    applyControlModeUI(btn.dataset.controlMode);
  });
});

offscreenPersistCheck?.addEventListener('change', () => {
  const on = Boolean(offscreenPersistCheck.checked);
  saveSettings({ offscreenPersistent: on }).catch(() => {});
  if (!on) {
    postToBackgroundPort({ type: MSG.OFFSCREEN_STOP });
  }
});

deadzoneSlider?.addEventListener('input', () => {
  applyDeadZoneUI(Number(deadzoneSlider.value));
});

scrollSpeedSlider?.addEventListener('input', () => {
  applyScrollSpeedUI(Number(scrollSpeedSlider.value));
});

hudContrastCheck?.addEventListener('change', () => {
  const on = Boolean(hudContrastCheck.checked);
  saveSettings({ highContrastHud: on }).catch(() => {});
  syncHubState({ highContrastHud: on });
});

// Ask Mila text bar (same AI + offline command pipeline without needing a mic)
askForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = String(askInput?.value || '').trim();
  if (!text) return;
  if (askBtn) askBtn.disabled = true;
  try {
    await voiceAssistant.runCommandText(text);
    askInput.value = '';
  } finally {
    if (askBtn) askBtn.disabled = false;
  }
});

// Gemini AI tab controls
aiGetKeyBtn?.addEventListener('click', () => {
  chrome.tabs.create({ url: GEMINI_KEY_URL });
});

aiSaveBtn?.addEventListener('click', () => {
  if (aiKeyInput?.value.trim() && aiEnabledCheck && !aiEnabledCheck.checked) {
    aiEnabledCheck.checked = true;
  }
  const saved = saveAiSettingsFromUI();
  if (aiTestResult) {
    aiTestResult.dataset.state = saved.enabled && saved.apiKey ? 'ok' : 'idle';
    aiTestResult.textContent =
      saved.enabled && saved.apiKey
        ? `Saved (${saved.model}). Tap "Test AI" to verify connection.`
        : 'Saved (Offline mode — paste a free Gemini API key to enable AI).';
  }
  appendLog('AI', saved.enabled && saved.apiKey ? `Gemini AI enabled (${saved.model}).` : 'Gemini AI set to Offline mode.');
});

aiEnabledCheck?.addEventListener('change', saveAiSettingsFromUI);
aiVisionCheck?.addEventListener('change', saveAiSettingsFromUI);
aiFirstCheck?.addEventListener('change', saveAiSettingsFromUI);
aiModelSelect?.addEventListener('change', saveAiSettingsFromUI);

aiTestBtn?.addEventListener('click', async () => {
  saveAiSettingsFromUI();
  aiTestBtn.disabled = true;
  if (aiTestResult) {
    aiTestResult.dataset.state = 'idle';
    aiTestResult.textContent = 'Contacting Gemini...';
  }
  const res = await aiBrain.test(voiceAssistant.lang);
  if (aiTestResult) {
    aiTestResult.dataset.state = res.ok ? 'ok' : 'err';
    aiTestResult.textContent = res.ok
      ? `Connected (${res.latencyMs} ms): "${res.reply}"`
      : `Error: ${res.error}`;
  }
  if (res.ok && aiReplyText && res.reply) {
    aiReplyText.textContent = res.reply;
  }
  aiTestBtn.disabled = false;
});
smoothingSlider.addEventListener('input', () => {
  const alpha = Number(smoothingSlider.value);
  updateSmoothingLabel(alpha);
  headTracker.setSmoothingAlpha(alpha);
  try {
    chrome.storage.local.set({ qoldauSmoothingAlpha: alpha });
  } catch {
    // Ignore storage issues
  }
});

sensitivitySlider?.addEventListener('input', () => {
  const val = applySensitivityUI(sensitivitySlider.value);
  try {
    chrome.storage.local.set({ qoldauHeadSensitivity: val });
  } catch {
    // Ignore storage issues
  }
});

sensitivityPresetButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const val = applySensitivityUI(btn.dataset.sensitivity);
    try {
      chrome.storage.local.set({ qoldauHeadSensitivity: val });
    } catch {
      // Ignore storage issues
    }
  });
});

trackModeButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = applyTrackingModeUI(btn.dataset.trackMode);
    try {
      chrome.storage.local.set({ qoldauTrackingMode: mode });
    } catch {
      // Ignore storage issues
    }
  });
});

safetySettingsToggle.addEventListener('click', () => {
  const nextOpen = safetyFormPanel.hidden;
  safetyFormPanel.hidden = !nextOpen;
  safetySettingsToggle.setAttribute('aria-expanded', String(nextOpen));
  safetySettingsToggle.textContent = nextOpen ? 'Hide' : 'Show';
});

// Critical Mode buttons, Settings inputs & Discreet Pitch Hotkey (Ctrl+Shift+S)
simulateCriticalBtn.addEventListener('click', () => {
  syncSafetySettingsFromInputs();
  criticalMode.enterCheckin({
    reason: 'Simulated safety anomaly (live demo trigger)',
    triggerType: 'SIMULATED',
    elapsedMs: 4000,
  });
});

criticalCancelBtn.addEventListener('click', () => criticalMode.cancel('button'));
sosMuteBtn.addEventListener('click', () => criticalMode.toggleMute());
sosResolveBtn.addEventListener('click', () => criticalMode.cancel('resolved_button', { announce: false }));

[trustedContactInput, webhookUrlInput, tgTokenInput, tgChatInput].forEach((el) => {
  el.addEventListener('change', syncSafetySettingsFromInputs);
});

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 's') {
    e.preventDefault();
    syncSafetySettingsFromInputs();
    criticalMode.enterCheckin({
      reason: 'Hotkey Ctrl+Shift+S safety demo trigger',
      triggerType: 'HOTKEY_DEMO',
      elapsedMs: 4000,
    });
  } else if (e.key === 'Escape' && criticalMode.phase === 'checkin') {
    criticalMode.cancel('escape_key');
  }
});

// Expose clean bridges for automated live E2E tests & upcoming modules
window.QoldauBridge = { sendToActiveTab };
window.QoldauVoice = {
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
window.QoldauHead = {
  tracker: headTracker,
  loadLocalLandmarker: () => headTracker.ensureLandmarkerLoaded(),
  setAlpha: (alpha) => {
    smoothingSlider.value = String(alpha);
    updateSmoothingLabel(alpha);
    headTracker.setSmoothingAlpha(alpha);
  },
  setSensitivity: (val) => applySensitivityUI(val),
  setTrackingMode: (mode) => applyTrackingModeUI(mode),
  setCalibration: (cal) => headTracker.setCalibration(cal),
  getCalibration: () => headTracker.getCalibration(),
  setGestureMode: (mode) => {
    headTracker.setGestureMode(mode);
    updateGestureUI(mode);
  },
  setDwellEnabled: (on) => applyDwellEnabledUI(on),
  setDwellMs: (ms) => applyDwellTimeUI(ms),
  setEdgeScrollEnabled: (on) => applyEdgeScrollUI(on),
  setControlMode: (mode) => applyControlModeUI(mode),
  setPaused: (paused) => applyPausedUI(paused),
  setDeadZoneRadius: (r) => applyDeadZoneUI(r),
  setScrollSpeed: (s) => applyScrollSpeedUI(s),
  processSimulatedNose: (x, y, nowMs) => headTracker.processSimulatedNose(x, y, nowMs),
  processSimulatedGesture: (scores, nowMs) => headTracker.processSimulatedGesture(scores, nowMs),
};
window.QoldauHub = {
  syncHubState,
  triggerOffscreenStart: (cfg = {}) =>
    chrome.runtime.sendMessage({ type: MSG.OFFSCREEN_START, config: cfg }),
  triggerOffscreenStop: () => chrome.runtime.sendMessage({ type: MSG.OFFSCREEN_STOP }),
  getHubState: () => chrome.runtime.sendMessage({ type: MSG.GET_HUB_STATE }),
  dispatchContentAction: (action, detail = {}) =>
    chrome.runtime.sendMessage({ type: MSG.CONTENT_ACTION, action, detail }),
};
window.QoldauAI = {
  brain: aiBrain,
  configure: (opts) => {
    aiBrain.setSettings(opts);
    if (aiEnabledCheck && typeof opts.enabled === 'boolean') aiEnabledCheck.checked = opts.enabled;
    if (aiKeyInput && typeof opts.apiKey === 'string') aiKeyInput.value = opts.apiKey;
    if (aiModelSelect && typeof opts.model === 'string') aiModelSelect.value = opts.model;
    if (aiFirstCheck && typeof opts.aiFirst === 'boolean') aiFirstCheck.checked = opts.aiFirst;
    if (aiVisionCheck && typeof opts.visionEnabled === 'boolean') aiVisionCheck.checked = opts.visionEnabled;
    updateAiStatusUI();
  },
  ask: (text) => voiceAssistant.runCommandText(text),
  test: () => aiBrain.test(voiceAssistant.lang),
  getState: () => ({
    ready: aiBrain.isReady(),
    model: aiBrain.settings.model,
    aiFirst: aiBrain.settings.aiFirst,
    historyLength: aiBrain.history.length,
  }),
};
window.QoldauSafety = {
  monitor: safetyMonitor,
  criticalMode,
  triggerCheckin: (opts) => criticalMode.enterCheckin(opts),
  feedSafetyFrame: (nose, nowMs) => handleSafetyFrameSample(nose, headTracker.getCalibration(), nowMs),
  setSettings: (s) => {
    if (s.contactName !== undefined) trustedContactInput.value = s.contactName;
    if (s.webhookUrl !== undefined) webhookUrlInput.value = s.webhookUrl;
    syncSafetySettingsFromInputs();
  },
  getState: () => ({
    phase: criticalMode.phase,
    muted: criticalMode.muted,
    events: criticalMode.eventHistory,
  }),
};

function openPermissionsSetupTab() {
  const url = chrome.runtime.getURL('permissions.html');
  chrome.tabs.create({ url });
}

async function checkHardwarePermissionsBanner() {
  try {
    if (!navigator.permissions?.query) return;
    const [cam, mic] = await Promise.all([
      navigator.permissions.query({ name: 'camera' }),
      navigator.permissions.query({ name: 'microphone' }),
    ]);
    const needsSetup = cam.state !== 'granted' || mic.state !== 'granted';
    permissionBanner.hidden = !needsSetup;
  } catch {
    // Ignore permission query unsupported
  }
}

openSetupBtn.addEventListener('click', openPermissionsSetupTab);
permissionBannerBtn.addEventListener('click', openPermissionsSetupTab);

testAlertBtn.addEventListener('click', async () => {
  syncSafetySettingsFromInputs();
  testAlertBtn.disabled = true;
  const res = await criticalMode.sendTestAlert();
  appendLog('SOS', `Test Alert -> Webhook: ${res.webhookStatus}, Telegram: ${res.telegramStatus}`);
  testAlertBtn.disabled = false;
});

// Listen for global Ctrl+Shift+S command from background.js & permission updates from permissions.html
chrome.runtime.onMessage.addListener((message) => {
  if (!message || typeof message !== 'object') return false;
  if (message.type === 'GLOBAL_CRITICAL_HOTKEY') {
    syncSafetySettingsFromInputs();
    criticalMode.enterCheckin({
      reason: 'Global hotkey Ctrl+Shift+S safety trigger',
      triggerType: 'GLOBAL_HOTKEY',
      elapsedMs: 4000,
    });
  } else if (message.type === 'GLOBAL_PAUSE_HOTKEY') {
    applyPausedUI(typeof message.paused === 'boolean' ? message.paused : !headTracker.paused, { persist: false });
  } else if (message.type === 'PERMISSIONS_GRANTED') {
    permissionBanner.hidden = true;
    appendLog('SYS', 'Camera & Microphone permissions granted! You can now start Voice and Camera.');
  }
  return false;
});

// =========================================================================
// Long-Lived Port to MV3 Background Hub (Syncs HUD, Offscreen & Tab Switch)
// =========================================================================

let backgroundPort = null;
let bgPortReconnectTimer = null;

function postToBackgroundPort(msg) {
  if (backgroundPort) {
    try {
      backgroundPort.postMessage(msg);
      return;
    } catch {
      // Fallback below
    }
  }
  try {
    chrome.runtime.sendMessage(msg).catch(() => {});
  } catch {
    // Ignore optional relay errors
  }
}

function syncHubState(partialState) {
  postToBackgroundPort({ type: MSG.HUD_STATE_SYNC, state: partialState });
  sendToActiveTab({ type: MSG.HUD_STATE_SYNC, state: partialState }).catch(() => {});
}

function connectSidepanelPort() {
  if (bgPortReconnectTimer !== null) {
    window.clearTimeout(bgPortReconnectTimer);
    bgPortReconnectTimer = null;
  }
  try {
    backgroundPort = chrome.runtime.connect({ name: PORT_NAMES.SIDEPANEL });
  } catch {
    bgPortReconnectTimer = window.setTimeout(connectSidepanelPort, 1500);
    return;
  }
  backgroundPort.onMessage.addListener((msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === MSG.HUD_STATE_SYNC && msg.state) {
      if (typeof msg.state.paused === 'boolean' && msg.state.paused !== headTracker.paused) {
        applyPausedUI(msg.state.paused, { persist: false });
      }
      if (msg.state.controlMode && msg.state.controlMode !== headTracker.controlMode) {
        applyControlModeUI(msg.state.controlMode, { persist: false });
      }
    } else if (msg.type === MSG.SOS_BROADCAST && criticalMode.phase === 'normal') {
      syncSafetySettingsFromInputs();
      criticalMode.enterCheckin({
        reason: msg.reason || 'HUD Distress Alert',
        triggerType: 'HUD_SOS',
        elapsedMs: 1000,
      });
    } else if (msg.type === MSG.SOS_RESOLVE && criticalMode.phase !== 'normal') {
      criticalMode.cancel('hud_resolve', { announce: false });
    }
  });
  backgroundPort.onDisconnect.addListener(() => {
    backgroundPort = null;
    bgPortReconnectTimer = window.setTimeout(connectSidepanelPort, 1500);
  });
}

connectSidepanelPort();

// Auto-sync Side Panel "Show Numbers" button & cached active tab when user switches tabs or navigates
chrome.tabs.onActivated?.addListener(() => {
  invalidateActiveTabCache();
  syncNumbersButton(false, 0);
});
chrome.tabs.onUpdated?.addListener((_tabId, changeInfo) => {
  if (changeInfo.status === 'loading' || changeInfo.url) {
    invalidateActiveTabCache();
  }
  if (changeInfo.status === 'loading') {
    syncNumbersButton(false, 0);
  }
});
chrome.windows?.onFocusChanged?.addListener(() => {
  invalidateActiveTabCache();
});

restoreSavedLanguage();
restoreHeadSettings();
restoreSafetySettings();
restoreAiSettings();
restoreLargeText();
restoreTheme();

// =========================================================================
// Care Navigator: Local Biometric Wellness Scan + Gemini Guidance + Care Map
// =========================================================================

let careUserLocation = { ...DEFAULT_LOCATION };
let careCenters = [];
let careSelectedCenterId = null;
let careLatestBio = null;
let careBioScanActive = false;
let careBioSamples = [];
let careLastPlan = null;

const careMap = new CareMapCanvas(careMapCanvasEl, {
  onSelectCenter: (center) => {
    careSelectedCenterId = center.id;
    renderCareCentersList();
  },
});

function updateBiometricMetersUI(bio) {
  if (!bio) return;
  if (bioEyeVal) bioEyeVal.textContent = `${bio.eyeStrain}% · ${bio.eyeStrainLabel}`;
  if (bioEyeBar) bioEyeBar.style.width = `${Math.max(4, Math.min(100, bio.eyeStrain))}%`;
  if (bioTensionVal) bioTensionVal.textContent = `${bio.facialTension}% · ${bio.facialTensionLabel}`;
  if (bioTensionBar) bioTensionBar.style.width = `${Math.max(4, Math.min(100, bio.facialTension))}%`;
  if (bioPostureVal) bioPostureVal.textContent = bio.postureLabel || 'Balanced';
  if (bioPostureBar) bioPostureBar.style.width = `${Math.max(4, Math.min(100, bio.postureScore ?? 80))}%`;
}

function handleLiveBiometricCue(bio) {
  if (!bio) return;
  if (careBioScanActive) {
    careBioSamples.push(bio);
    updateBiometricMetersUI(bio);
  } else if (tabPanels.care && !tabPanels.care.hidden) {
    careLatestBio = bio;
    updateBiometricMetersUI(bio);
    if (careBioBadge) {
      careBioBadge.dataset.state = 'tracking';
      careBioBadge.textContent = 'Live Camera';
    }
  }
}

async function runLocalBiometricScan() {
  if (careBioScanActive) return;
  careBioScanActive = true;
  careBioSamples = [];
  const startedCameraForScan = !headTracker.running;

  if (careScanBtn) {
    careScanBtn.disabled = true;
    careScanBtn.textContent = 'Scanning face cues (3s)...';
  }
  if (careBioBadge) {
    careBioBadge.dataset.state = 'listening';
    careBioBadge.textContent = 'Scanning...';
  }

  try {
    if (startedCameraForScan) {
      const ok = await headTracker.start();
      if (!ok) {
        if (careBioBadge) {
          careBioBadge.dataset.state = 'off';
          careBioBadge.textContent = 'Camera Needed';
        }
        appendLog('ERR', 'Allow camera access in Setup to scan local facial comfort cues.');
        return;
      }
    }

    await new Promise((resolve) => window.setTimeout(resolve, 3000));

    const summary = summarizeBiometricSamples(careBioSamples);
    if (summary) {
      careLatestBio = summary;
      updateBiometricMetersUI(summary);
      if (careBioBadge) {
        careBioBadge.dataset.state = 'tracking';
        careBioBadge.textContent = `Scanned (${summary.sampleCount} frames)`;
      }
      appendLog(
        'SYS',
        `Local wellness cues scanned: eye fatigue ${summary.eyeStrain}%, facial tension ${summary.facialTension}%, posture ${summary.postureLabel}.`
      );
    } else if (careBioBadge) {
      careBioBadge.dataset.state = 'off';
      careBioBadge.textContent = 'No Face Seen';
    }
  } finally {
    careBioScanActive = false;
    if (startedCameraForScan && headTracker.running) {
      await headTracker.stop({ silent: true });
    }
    if (careScanBtn) {
      careScanBtn.disabled = false;
      careScanBtn.textContent = 'Scan Face Cues (3s Local)';
    }
  }
}

function renderCareCentersList() {
  if (!careCentersList) return;
  careCentersList.innerHTML = '';
  if (!careCenters.length) {
    const empty = document.createElement('p');
    empty.className = 'helper-text';
    empty.textContent = 'Tap "Search on Maps" to find nearby care specialists.';
    careCentersList.appendChild(empty);
    return;
  }

  careCenters.forEach((center, idx) => {
    const item = document.createElement('div');
    item.className = `care-center-item${center.id === careSelectedCenterId ? ' is-selected' : ''}`;
    item.addEventListener('click', () => {
      careSelectedCenterId = center.id;
      careMap.selectCenter(center.id);
      renderCareCentersList();
    });

    const top = document.createElement('div');
    top.className = 'care-center-top';
    const nameEl = document.createElement('span');
    nameEl.className = 'care-center-name';
    nameEl.textContent = `#${idx + 1} ${center.name}`;
    const distEl = document.createElement('span');
    distEl.className = 'care-center-dist';
    distEl.textContent = `${center.distanceKm.toFixed(1)} km`;
    top.append(nameEl, distEl);

    const meta = document.createElement('p');
    meta.className = 'care-center-meta';
    meta.textContent = `${center.bestPractice}${center.address ? ` · ${center.address}` : ''}`;

    const actions = document.createElement('div');
    actions.className = 'care-center-actions';
    const phone = document.createElement('span');
    phone.className = 'disclaimer-text';
    phone.textContent = center.phone || (center.source === 'verified' ? 'Best-practice center' : 'Nearby OSM clinic');

    const routeBtn = document.createElement('button');
    routeBtn.className = 'care-route-btn';
    routeBtn.type = 'button';
    routeBtn.textContent = 'Route in Maps';
    routeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      chrome.tabs.create({ url: buildGoogleMapsDirectionsUrl(center, careUserLocation) });
    });

    actions.append(phone, routeBtn);
    item.append(top, meta, actions);
    careCentersList.appendChild(item);
  });
}

async function refreshCareMapCenters(queryText = '', urgent = false) {
  careCenters = await findBestCareCenters({
    lat: careUserLocation.lat,
    lng: careUserLocation.lng,
    queryText,
    urgent,
  });
  careSelectedCenterId = careCenters[0]?.id || null;
  careMap.setLightMode(document.body.classList.contains('light-theme'));
  careMap.setData({ userLoc: careUserLocation, centers: careCenters, selectedId: careSelectedCenterId });
  renderCareCentersList();
}

function locateUserForCareMap() {
  if (!navigator.geolocation) {
    if (careLocationLabel) careLocationLabel.textContent = 'Geolocation unavailable — showing Shymkent centers';
    return;
  }
  if (careLocateBtn) careLocateBtn.textContent = 'Locating...';
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      careUserLocation = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        label: `Your location (${pos.coords.latitude.toFixed(3)}, ${pos.coords.longitude.toFixed(3)})`,
        isDefault: false,
      };
      if (careLocationLabel) careLocationLabel.textContent = careUserLocation.label;
      if (careLocateBtn) careLocateBtn.textContent = 'Refresh GPS';
      const q = `${careFeelingInput?.value || ''} ${careConditionInput?.value || ''}`;
      await refreshCareMapCenters(q, detectRedFlags(q));
    },
    () => {
      if (careLocationLabel) careLocationLabel.textContent = 'Location not granted — showing Shymkent best-practice centers';
      if (careLocateBtn) careLocateBtn.textContent = 'Use My Location';
    },
    { enableHighAccuracy: false, timeout: 6000, maximumAge: 60000 }
  );
}

function renderCarePlanResult(plan) {
  if (!plan || !careResultCard) return;
  careLastPlan = plan;
  careResultCard.hidden = false;
  if (careResultTitle) careResultTitle.textContent = plan.title;
  if (careResultSummary) careResultSummary.textContent = plan.whatMayBeHappening;
  if (careSpecialistText) careSpecialistText.textContent = plan.specialistType;

  const isUrgent = plan.urgency === 'urgent_103';
  if (careEmergencyBanner) careEmergencyBanner.classList.toggle('is-urgent', isUrgent);
  if (careUrgencyChip) {
    careUrgencyChip.dataset.state = isUrgent ? 'error' : plan.urgency === 'consult_soon' ? 'listening' : 'standby';
    careUrgencyChip.textContent = isUrgent ? 'Urgent · 103' : plan.urgency === 'consult_soon' ? 'Consult Specialist' : 'Calm Support';
  }
  if (careStatusChip) {
    careStatusChip.dataset.state = plan.source?.startsWith('gemini') ? 'tracking' : 'off';
    careStatusChip.textContent = plan.source?.startsWith('gemini') ? 'Gemini Ready' : 'Offline Guide';
  }

  if (careStepsList) {
    careStepsList.innerHTML = '';
    (plan.gentleStepsNow || []).forEach((step) => {
      const li = document.createElement('li');
      li.textContent = step;
      careStepsList.appendChild(li);
    });
  }
  if (careQuestionsList) {
    careQuestionsList.innerHTML = '';
    (plan.questionsForDoctor || []).forEach((q) => {
      const li = document.createElement('li');
      li.textContent = q;
      careQuestionsList.appendChild(li);
    });
  }
}

async function runCareAnalysis() {
  const feeling = String(careFeelingInput?.value || '').trim();
  const knownCondition = String(careConditionInput?.value || '').trim();

  if (careAnalyzeBtn) {
    careAnalyzeBtn.disabled = true;
    careAnalyzeBtn.textContent = 'ANALYZING & FINDING CARE...';
  }

  try {
    // Save local-only support profile for user convenience (never sent unless user clicks Analyze)
    try {
      chrome.storage.local.set({ qoldauCareCondition: knownCondition });
    } catch {
      // Optional storage
    }

    const plan = await analyzeCareWithGemini({
      feeling,
      knownCondition,
      biometrics: careLatestBio,
      lang: voiceAssistant.lang,
      locationLabel: careUserLocation.label,
      aiBrain,
    });
    renderCarePlanResult(plan);

    const queryForMap = `${plan.specialistType} ${plan.mapSearchQuery} ${feeling} ${knownCondition}`;
    await refreshCareMapCenters(queryForMap, plan.urgency === 'urgent_103');
    appendLog('AI', `Care Navigator (${plan.source}): ${plan.title} -> ${plan.specialistType}`);
  } finally {
    if (careAnalyzeBtn) {
      careAnalyzeBtn.disabled = false;
      careAnalyzeBtn.textContent = 'ANALYZE WITH GEMINI & FIND CARE';
    }
  }
}

careFeelingChips.forEach((chip) => {
  chip.addEventListener('click', () => {
    const pressed = chip.getAttribute('aria-pressed') === 'true';
    chip.setAttribute('aria-pressed', String(!pressed));
    const selected = careFeelingChips
      .filter((c) => c.getAttribute('aria-pressed') === 'true')
      .map((c) => c.dataset.feeling);
    if (careFeelingInput && selected.length) {
      careFeelingInput.value = selected.join('. ');
    }
  });
});

careScanBtn?.addEventListener('click', runLocalBiometricScan);
careAnalyzeBtn?.addEventListener('click', () => {
  stopCareDictation();
  runCareAnalysis();
});
careLocateBtn?.addEventListener('click', locateUserForCareMap);

// 1-tap Voice Dictation for Care Navigator fields (EN / RU / KZ)
let careRecInstance = null;
let careRecActiveBtn = null;
let carePausedMainVoice = false;

function stopCareDictation() {
  if (careRecInstance) {
    try {
      careRecInstance.onend = null;
      careRecInstance.onerror = null;
      careRecInstance.stop();
    } catch {
      // Ignore stop errors
    }
    careRecInstance = null;
  }
  if (careRecActiveBtn) {
    careRecActiveBtn.dataset.listening = 'false';
    const sp = careRecActiveBtn.querySelector('span');
    if (sp) sp.textContent = tr('speakBtn');
    careRecActiveBtn = null;
  }
  if (carePausedMainVoice) {
    carePausedMainVoice = false;
    voiceAssistant.start().catch(() => {});
  }
}

function toggleCareVoiceInput(targetInput, triggerBtn) {
  if (!targetInput || !triggerBtn) return;
  if (careRecActiveBtn === triggerBtn) {
    stopCareDictation();
    return;
  }
  stopCareDictation();

  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    appendLog('ERR', 'Speech recognition is not supported in this browser context.');
    return;
  }

  // Pause main Mila listener temporarily so both don't contend for the mic
  if (voiceAssistant.enabled) {
    carePausedMainVoice = true;
    voiceAssistant.stop();
  }

  const baseText = targetInput.value.trim();
  const rec = new SpeechRec();
  rec.lang = voiceAssistant.lang || 'en-US';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;

  careRecInstance = rec;
  careRecActiveBtn = triggerBtn;
  triggerBtn.dataset.listening = 'true';
  const labelSpan = triggerBtn.querySelector('span');
  if (labelSpan) labelSpan.textContent = tr('listeningBtn');
  targetInput.focus();

  rec.onresult = (event) => {
    let transcript = '';
    for (let i = 0; i < event.results.length; i += 1) {
      transcript += event.results[i][0]?.transcript || '';
    }
    const clean = transcript.trim();
    if (clean) {
      targetInput.value = baseText ? `${baseText}. ${clean}` : clean;
      targetInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
  };

  rec.onerror = (event) => {
    if (event?.error === 'not-allowed' || event?.error === 'service-not-allowed') {
      permissionBanner.hidden = false;
      appendLog('ERR', 'Microphone access needed — tap Setup to allow mic.');
    }
    stopCareDictation();
  };

  rec.onend = () => {
    stopCareDictation();
  };

  try {
    rec.start();
  } catch {
    stopCareDictation();
  }
}

careVoiceFeelingBtn?.addEventListener('click', () => toggleCareVoiceInput(careFeelingInput, careVoiceFeelingBtn));
careVoiceConditionBtn?.addEventListener('click', () => toggleCareVoiceInput(careConditionInput, careVoiceConditionBtn));
careOpenMapsBtn?.addEventListener('click', () => {
  const q = careLastPlan?.mapSearchQuery || `${careConditionInput?.value || ''} specialist rehabilitation clinic`;
  chrome.tabs.create({ url: buildGoogleMapsSearchUrl(q, careUserLocation) });
});
careSpeakBtn?.addEventListener('click', () => {
  if (!careLastPlan || !window.speechSynthesis) return;
  try {
    window.speechSynthesis.cancel();
    const spoken = `${careLastPlan.title}. ${careLastPlan.whatMayBeHappening} Recommended specialist: ${careLastPlan.specialistType}.`;
    const u = new window.SpeechSynthesisUtterance(spoken);
    u.lang = voiceAssistant.lang || 'en-US';
    u.rate = 1.02;
    window.speechSynthesis.speak(u);
  } catch {
    // Ignore optional speech errors
  }
});

// Initialize Care Map & saved local profile on panel startup
(async () => {
  try {
    const stored = await chrome.storage.local.get('qoldauCareCondition');
    if (careConditionInput && typeof stored?.qoldauCareCondition === 'string') {
      careConditionInput.value = stored.qoldauCareCondition;
    }
  } catch {
    // Optional storage
  }
  await refreshCareMapCenters('', false);
})();
checkHardwarePermissionsBanner();
drawSparkline();
appendLog('SYS', 'Qoldau 2.0 ready — Gemini AI Voice (EN/RU/KZ), Between-Eyes Head Mouse + Gesture Click & Safety Mode.');
