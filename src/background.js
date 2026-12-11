// Qoldau MV3 Service Worker Hub & Port Relay
// 1. Manages Offscreen Document singleton (persistent getUserMedia + MediaPipe + Offline SOS Alarm)
// 2. Relays long-lived Ports across Offscreen <-> Side Panel <-> Active Tab Content Scripts
// 3. Re-syncs HUD & tracking automatically on tab switch so hands-free browsing never drops
// 4. Handles global shortcuts (Ctrl+Shift+S SOS, Alt+Shift+P Pause/Resume)

import { DEFAULT_SETTINGS, MSG, PORT_NAMES, loadSettings, saveSettings } from './shared/settings.js';

const OFFSCREEN_URL = 'offscreen.html';

let offscreenPort = null;
let creatingOffscreenPromise = null;
const sidepanelPorts = new Set();
const contentPorts = new Map(); // tabId -> chrome.runtime.Port
let activeTabId = null;
let pendingAutoWake = null; // Delivered to Side Panel if opened within 30s of an offscreen wake
let offscreenMicResetTimer = null;

// Canonical live runtime hub state (synced to HUD on every tab)
const hubState = {
  trackingActive: false,
  offscreenRunning: false,
  offscreenWakeRunning: false,
  paused: false,
  controlMode: DEFAULT_SETTINGS.controlMode, // 'cursor' | 'scroll'
  hintsVisible: false,
  micState: 'off', // 'off' | 'standby' | 'listening' | 'speaking'
  lang: DEFAULT_SETTINGS.lang,
  alwaysOnWake: DEFAULT_SETTINGS.alwaysOnWake,
  micGranted: DEFAULT_SETTINGS.micGranted,
  highContrastHud: DEFAULT_SETTINGS.highContrastHud,
  hudVisible: DEFAULT_SETTINGS.hudVisible,
  faceLost: false,
  sosPhase: 'normal', // 'normal' | 'checkin' | 'sos'
  sosMuted: false,
  contactName: DEFAULT_SETTINGS.contactName,
  contactPhone: DEFAULT_SETTINGS.contactPhone,
  emergencyNote: DEFAULT_SETTINGS.emergencyNote,
  dwellMs: DEFAULT_SETTINGS.dwellMs,
  deadZoneRadius: DEFAULT_SETTINGS.deadZoneRadius,
  scrollSpeed: DEFAULT_SETTINGS.scrollSpeed,
};

async function enableOpenPanelOnActionClick() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (error) {
    console.error('[Qoldau] Failed to configure sidePanel behavior:', error);
  }
}

async function hydrateHubStateFromStorage() {
  const s = await loadSettings();
  hubState.paused = Boolean(s.trackingPaused);
  hubState.controlMode = s.controlMode;
  hubState.lang = s.lang || DEFAULT_SETTINGS.lang;
  hubState.alwaysOnWake = s.alwaysOnWake !== false;
  hubState.micGranted = Boolean(s.micGranted);
  hubState.highContrastHud = s.highContrastHud;
  hubState.hudVisible = s.hudVisible;
  hubState.contactName = s.contactName;
  hubState.contactPhone = s.contactPhone;
  hubState.emergencyNote = s.emergencyNote;
  hubState.dwellMs = s.dwellMs;
  hubState.deadZoneRadius = s.deadZoneRadius;
  hubState.scrollSpeed = s.scrollSpeed;
  broadcastHudState();
  reconcileWakeListenerOwner().catch(() => {});
}

async function hasOffscreenDocument() {
  if (typeof chrome.runtime.getContexts === 'function') {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)],
    });
    return contexts.length > 0;
  }
  return Boolean(offscreenPort);
}

async function ensureOffscreenDocument() {
  if (!chrome.offscreen?.createDocument) return false;
  if (await hasOffscreenDocument()) return true;
  if (creatingOffscreenPromise) {
    await creatingOffscreenPromise;
    return true;
  }
  creatingOffscreenPromise = chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
      justification:
        'Keep hands-free MediaPipe head/eye tracking and offline Web Audio emergency distress alarm alive across tab switches.',
    })
    .finally(() => {
      creatingOffscreenPromise = null;
    });
  try {
    await creatingOffscreenPromise;
    return true;
  } catch (err) {
    console.warn('[Qoldau] Offscreen creation note:', err?.message || err);
    return await hasOffscreenDocument();
  }
}

async function refreshActiveTabId() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.id !== undefined) {
      activeTabId = tab.id;
    }
  } catch {
    // Ignore when no focused window exists
  }
  return activeTabId;
}

function safePost(port, msg) {
  if (!port) return false;
  try {
    port.postMessage(msg);
    return true;
  } catch {
    return false;
  }
}

function buildHudSyncPayload() {
  return {
    type: MSG.HUD_STATE_SYNC,
    state: {
      trackingActive: hubState.trackingActive || hubState.offscreenRunning,
      offscreenRunning: hubState.offscreenRunning,
      paused: hubState.paused,
      controlMode: hubState.controlMode,
      hintsVisible: hubState.hintsVisible,
      micState: hubState.micState,
      lang: hubState.lang,
      alwaysOnWake: hubState.alwaysOnWake,
      highContrastHud: hubState.highContrastHud,
      hudVisible: hubState.hudVisible,
      faceLost: hubState.faceLost,
      sosPhase: hubState.sosPhase,
      sosMuted: hubState.sosMuted,
      contactName: hubState.contactName,
      contactPhone: hubState.contactPhone,
      emergencyNote: hubState.emergencyNote,
      dwellMs: hubState.dwellMs,
      deadZoneRadius: hubState.deadZoneRadius,
      scrollSpeed: hubState.scrollSpeed,
    },
  };
}

function broadcastHudState({ excludePort = null } = {}) {
  const payload = buildHudSyncPayload();
  for (const [tabId, port] of contentPorts.entries()) {
    if (!safePost(port, payload)) {
      contentPorts.delete(tabId);
    }
  }
  for (const sp of sidepanelPorts) {
    if (sp === excludePort) continue;
    if (!safePost(sp, payload)) {
      sidepanelPorts.delete(sp);
    }
  }
}

async function relayToActiveContent(payload) {
  let targetId = activeTabId;
  if (targetId === null || !contentPorts.has(targetId)) {
    targetId = await refreshActiveTabId();
  }
  const port = targetId !== null ? contentPorts.get(targetId) : null;
  if (port && safePost(port, payload)) {
    return true;
  }
  // Fallback to one-shot tabs.sendMessage if Port hasn't connected yet
  if (targetId !== null) {
    try {
      await chrome.tabs.sendMessage(targetId, payload);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

async function sendToOffscreen(payload) {
  await ensureOffscreenDocument();
  if (offscreenPort && safePost(offscreenPort, payload)) {
    return { ok: true };
  }
  try {
    return await chrome.runtime.sendMessage({ ...payload, target: 'offscreen' });
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

/**
 * Single-Mic Arbitrator:
 * - When Side Panel is open: Side Panel owns SpeechRecognition (stop Offscreen wake listener to avoid dual-mic conflicts).
 * - When Side Panel is CLOSED and alwaysOnWake + micGranted are true: Offscreen Document silently listens for "Mila".
 */
async function reconcileWakeListenerOwner() {
  const shouldOffscreenListen = sidepanelPorts.size === 0 && hubState.alwaysOnWake && hubState.micGranted;
  if (shouldOffscreenListen) {
    await sendToOffscreen({ type: MSG.OFFSCREEN_WAKE_START, lang: hubState.lang });
  } else if (offscreenPort || (await hasOffscreenDocument())) {
    if (offscreenPort) {
      safePost(offscreenPort, { type: MSG.OFFSCREEN_WAKE_STOP });
    } else {
      try {
        await chrome.runtime.sendMessage({ type: MSG.OFFSCREEN_WAKE_STOP, target: 'offscreen' });
      } catch {
        // Ignore if offscreen not yet ready
      }
    }
  }
}

async function executeOffscreenWakeCommand(command) {
  if (!command || typeof command !== 'object') return false;
  switch (command.type) {
    case 'SHOW_NUMBERS':
      hubState.hintsVisible = true;
      await relayToActiveContent({ type: 'SHOW_NUMBERS' });
      broadcastHudState();
      return true;
    case 'HIDE_NUMBERS':
      hubState.hintsVisible = false;
      await relayToActiveContent({ type: 'HIDE_NUMBERS' });
      broadcastHudState();
      return true;
    case 'CLICK_NUMBER':
      await relayToActiveContent({ type: 'CLICK_NUMBER', number: command.number });
      return true;
    case 'SCROLL':
      await relayToActiveContent({
        type: 'SCROLL',
        direction: command.direction || 'down',
        amount: command.amount || 420,
      });
      return true;
    case 'NAV_BACK':
      await relayToActiveContent({ type: 'GO_BACK' });
      return true;
    case 'TYPE_TEXT':
      await relayToActiveContent({
        type: 'TYPE_TEXT',
        text: command.text || '',
        submit: Boolean(command.submit),
      });
      return true;
    case 'TRIGGER_MAGNET_CLICK':
      await relayToActiveContent({ type: 'TRIGGER_MAGNET_CLICK' });
      return true;
    case 'PAUSE_TRACKING':
      await handleContentOrHubAction('TOGGLE_PAUSE', { paused: true });
      return true;
    case 'RESUME_TRACKING':
      await handleContentOrHubAction('TOGGLE_PAUSE', { paused: false });
      return true;
    case 'SET_CONTROL_MODE':
      await handleContentOrHubAction('CYCLE_MODE', { mode: command.mode });
      return true;
    case 'TRIGGER_SOS':
      await handleContentOrHubAction('TRIGGER_SOS', {
        immediate: false,
        reason: 'Background voice distress phrase',
      });
      return true;
    default:
      return false;
  }
}

async function handleOffscreenWakeDetected(msg) {
  hubState.micState = 'listening';
  broadcastHudState();

  if (offscreenMicResetTimer !== null) {
    clearTimeout(offscreenMicResetTimer);
    offscreenMicResetTimer = null;
  }

  if (sidepanelPorts.size > 0) {
    for (const sp of sidepanelPorts) {
      safePost(sp, {
        type: MSG.WAKE_WORD_DETECTED,
        wakeWord: msg.wakeWord || 'mila',
        remainder: msg.remainder || '',
        text: msg.text || '',
        source: msg.source || 'offscreen',
        alreadyExecuted: false,
      });
    }
    return;
  }

  // Side Panel is CLOSED: execute deterministic command right on the active webpage!
  let executed = false;
  if (msg.command) {
    executed = await executeOffscreenWakeCommand(msg.command);
  }
  pendingAutoWake = {
    wakeWord: msg.wakeWord || 'mila',
    remainder: msg.remainder || '',
    text: msg.text || '',
    source: msg.source || 'offscreen',
    alreadyExecuted: executed,
    ts: Date.now(),
  };

  offscreenMicResetTimer = setTimeout(() => {
    offscreenMicResetTimer = null;
    if (sidepanelPorts.size === 0) {
      hubState.micState = hubState.alwaysOnWake && hubState.micGranted ? 'standby' : 'off';
      broadcastHudState();
    }
  }, 8500);
}

async function handleContentOrHubAction(action, detail = {}) {
  switch (action) {
    case 'TOGGLE_PAUSE': {
      hubState.paused = typeof detail.paused === 'boolean' ? detail.paused : !hubState.paused;
      await saveSettings({ trackingPaused: hubState.paused });
      if (offscreenPort) {
        safePost(offscreenPort, { type: MSG.OFFSCREEN_CONFIG, config: { trackingPaused: hubState.paused } });
      }
      broadcastHudState();
      break;
    }
    case 'CYCLE_MODE': {
      const next = detail.mode
        ? detail.mode === 'scroll'
          ? 'scroll'
          : 'cursor'
        : hubState.controlMode === 'cursor'
          ? 'scroll'
          : 'cursor';
      hubState.controlMode = next;
      await saveSettings({ controlMode: next });
      if (offscreenPort) {
        safePost(offscreenPort, { type: MSG.OFFSCREEN_CONFIG, config: { controlMode: next } });
      }
      broadcastHudState();
      break;
    }
    case 'TOGGLE_HINTS': {
      const nextVisible = typeof detail.visible === 'boolean' ? detail.visible : !hubState.hintsVisible;
      hubState.hintsVisible = nextVisible;
      await relayToActiveContent({ type: nextVisible ? 'SHOW_NUMBERS' : 'HIDE_NUMBERS' });
      broadcastHudState();
      break;
    }
    case 'TRIGGER_SOS': {
      const phase = detail.immediate ? 'sos' : 'checkin';
      hubState.sosPhase = phase;
      hubState.sosMuted = false;
      if (phase === 'sos') {
        await sendToOffscreen({ type: MSG.OFFSCREEN_PLAY_ALARM });
      }
      const sosPayload = {
        type: MSG.SOS_BROADCAST,
        phase,
        reason: detail.reason || 'Distress alert triggered',
        contactName: hubState.contactName,
        contactPhone: hubState.contactPhone,
        emergencyNote: hubState.emergencyNote,
        timestamp: Date.now(),
      };
      for (const port of contentPorts.values()) safePost(port, sosPayload);
      for (const sp of sidepanelPorts) safePost(sp, sosPayload);
      broadcastHudState();
      break;
    }
    case 'CANCEL_SOS': {
      hubState.sosPhase = 'normal';
      hubState.sosMuted = false;
      await sendToOffscreen({ type: MSG.OFFSCREEN_STOP_ALARM });
      const resolvePayload = { type: MSG.SOS_RESOLVE, source: detail.source || 'hud' };
      for (const port of contentPorts.values()) safePost(port, resolvePayload);
      for (const sp of sidepanelPorts) safePost(sp, resolvePayload);
      broadcastHudState();
      break;
    }
    case 'MUTE_SOS': {
      hubState.sosMuted = !hubState.sosMuted;
      await sendToOffscreen({
        type: hubState.sosMuted ? MSG.OFFSCREEN_STOP_ALARM : MSG.OFFSCREEN_PLAY_ALARM,
      });
      broadcastHudState();
      break;
    }
    default:
      break;
  }
}

// ============================================================================
// Long-Lived Port Hub (Offscreen <-> Background <-> Side Panel <-> Content)
// ============================================================================

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === PORT_NAMES.OFFSCREEN) {
    offscreenPort = port;
    port.onMessage.addListener((msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === MSG.TRACKING_FRAME) {
        hubState.faceLost = Boolean(msg.faceLost);
        relayToActiveContent(msg);
      } else if (msg.type === MSG.OFFSCREEN_STATUS) {
        hubState.offscreenRunning = Boolean(msg.running);
        if (typeof msg.wakeRunning === 'boolean') {
          hubState.offscreenWakeRunning = msg.wakeRunning;
        }
        if (msg.wakeActive === false && sidepanelPorts.size === 0) {
          hubState.micState = hubState.offscreenWakeRunning ? 'standby' : 'off';
        }
        if (!msg.running) {
          hubState.trackingActive = false;
          hubState.faceLost = false;
        }
        broadcastHudState();
      } else if (msg.type === MSG.WAKE_WORD_DETECTED) {
        handleOffscreenWakeDetected(msg);
      }
    });
    port.onDisconnect.addListener(() => {
      if (offscreenPort === port) {
        offscreenPort = null;
        hubState.offscreenRunning = false;
        hubState.offscreenWakeRunning = false;
        broadcastHudState();
      }
    });
    return;
  }

  if (port.name === PORT_NAMES.SIDEPANEL) {
    sidepanelPorts.add(port);
    safePost(port, buildHudSyncPayload());
    reconcileWakeListenerOwner().catch(() => {});

    // If Offscreen woke Qoldau within the last 30s, hand off seamlessly to the newly opened Side Panel!
    if (pendingAutoWake && Date.now() - pendingAutoWake.ts < 30000) {
      safePost(port, { type: MSG.WAKE_WORD_DETECTED, ...pendingAutoWake });
      pendingAutoWake = null;
    }

    port.onMessage.addListener(async (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === MSG.HUD_STATE_SYNC && msg.state) {
        Object.assign(hubState, msg.state);
        if (offscreenPort && (msg.state.paused !== undefined || msg.state.controlMode !== undefined)) {
          safePost(offscreenPort, {
            type: MSG.OFFSCREEN_CONFIG,
            config: {
              trackingPaused: hubState.paused,
              controlMode: hubState.controlMode,
              deadZoneRadius: hubState.deadZoneRadius,
              scrollSpeed: hubState.scrollSpeed,
              dwellMs: hubState.dwellMs,
            },
          });
        }
        if (
          msg.state.alwaysOnWake !== undefined ||
          msg.state.micGranted !== undefined ||
          msg.state.lang !== undefined
        ) {
          reconcileWakeListenerOwner().catch(() => {});
        }
        broadcastHudState({ excludePort: port });
      } else if (msg.type === MSG.OFFSCREEN_START) {
        const res = await sendToOffscreen(msg);
        safePost(port, { type: MSG.OFFSCREEN_STATUS, ...res });
      } else if (msg.type === MSG.OFFSCREEN_STOP) {
        await sendToOffscreen(msg);
        hubState.offscreenRunning = false;
        broadcastHudState();
      } else if (msg.type === MSG.OFFSCREEN_CONFIG) {
        await sendToOffscreen(msg);
      } else if (msg.type === MSG.OFFSCREEN_PLAY_ALARM || msg.type === MSG.OFFSCREEN_STOP_ALARM) {
        await sendToOffscreen(msg);
      } else if (msg.type === MSG.CONTENT_ACTION) {
        await handleContentOrHubAction(msg.action, msg.detail);
      }
    });
    port.onDisconnect.addListener(() => {
      sidepanelPorts.delete(port);
      reconcileWakeListenerOwner().catch(() => {});
    });
    return;
  }

  if (port.name === PORT_NAMES.CONTENT) {
    const tabId = port.sender?.tab?.id;
    if (tabId !== undefined) {
      contentPorts.set(tabId, port);
      if (port.sender?.tab?.active) activeTabId = tabId;
    }
    safePost(port, buildHudSyncPayload());

    port.onMessage.addListener(async (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === MSG.CONTENT_ACTION) {
        await handleContentOrHubAction(msg.action, msg.detail);
      } else if (msg.type === MSG.GET_HUB_STATE) {
        safePost(port, buildHudSyncPayload());
      }
    });

    port.onDisconnect.addListener(() => {
      if (tabId !== undefined && contentPorts.get(tabId) === port) {
        contentPorts.delete(tabId);
      }
    });
  }
});

// ============================================================================
// One-shot runtime messages (backwards compatible & storage sync)
// ============================================================================

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object' || message.target === 'offscreen') {
    return false;
  }

  if (message.type === MSG.GET_HUB_STATE) {
    sendResponse(buildHudSyncPayload());
    return false;
  }

  if (message.type === MSG.OFFSCREEN_START) {
    sendToOffscreen(message)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (message.type === MSG.OFFSCREEN_STOP) {
    sendToOffscreen(message)
      .then((res) => {
        hubState.offscreenRunning = false;
        hubState.trackingActive = false;
        broadcastHudState();
        sendResponse(res);
      })
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (message.type === MSG.OFFSCREEN_CONFIG) {
    if (message.config) {
      if (typeof message.config.controlMode === 'string') hubState.controlMode = message.config.controlMode;
      if (typeof message.config.trackingPaused === 'boolean') hubState.paused = message.config.trackingPaused;
      if (typeof message.config.deadZoneRadius === 'number') hubState.deadZoneRadius = message.config.deadZoneRadius;
      if (typeof message.config.scrollSpeed === 'number') hubState.scrollSpeed = message.config.scrollSpeed;
      if (typeof message.config.dwellMs === 'number') hubState.dwellMs = message.config.dwellMs;
      broadcastHudState();
    }
    sendToOffscreen(message)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (message.type === MSG.CONTENT_ACTION) {
    handleContentOrHubAction(message.action, message.detail)
      .then(() => sendResponse({ ok: true, state: buildHudSyncPayload().state }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (message.type === MSG.HUD_STATE_SYNC && message.state) {
    Object.assign(hubState, message.state);
    broadcastHudState();
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'PERMISSIONS_GRANTED') {
    hubState.micGranted = true;
    saveSettings({ micGranted: true }).catch(() => {});
    reconcileWakeListenerOwner().catch(() => {});
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === MSG.OFFSCREEN_SIMULATE_WAKE) {
    sendToOffscreen({
      type: MSG.OFFSCREEN_SIMULATE_WAKE,
      text: message.text || '',
      alternatives: message.alternatives || [],
    })
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  return false;
});

// Sync active tab + hide stale cursor on previous tab seamlessly on tab switch
chrome.tabs.onActivated.addListener(({ tabId }) => {
  const prevTabId = activeTabId;
  activeTabId = tabId;
  if (prevTabId !== null && prevTabId !== tabId) {
    const prevPort = contentPorts.get(prevTabId);
    if (prevPort) safePost(prevPort, { type: 'HIDE_CURSOR' });
  }
  const nextPort = contentPorts.get(tabId);
  if (nextPort) safePost(nextPort, buildHudSyncPayload());
});

chrome.tabs.onRemoved.addListener((tabId) => {
  contentPorts.delete(tabId);
  if (activeTabId === tabId) activeTabId = null;
});

chrome.commands?.onCommand?.addListener(async (command) => {
  if (command === 'trigger-critical-mode') {
    await handleContentOrHubAction('TRIGGER_SOS', {
      reason: 'Global emergency shortcut (Ctrl+Shift+S)',
      immediate: false,
    });
    try {
      await chrome.runtime.sendMessage({
        type: MSG.GLOBAL_CRITICAL_HOTKEY,
        timestamp: Date.now(),
      });
    } catch {
      // Side panel may be closed — SOS still fires cleanly via Content HUD + Offscreen Audio!
    }
  } else if (command === 'toggle-pause-tracking') {
    await handleContentOrHubAction('TOGGLE_PAUSE');
    try {
      await chrome.runtime.sendMessage({
        type: MSG.GLOBAL_PAUSE_HOTKEY,
        paused: hubState.paused,
        timestamp: Date.now(),
      });
    } catch {
      // Side panel optional
    }
  }
});

chrome.runtime.onInstalled.addListener(() => {
  enableOpenPanelOnActionClick();
  hydrateHubStateFromStorage();
});

chrome.runtime.onStartup.addListener(() => {
  enableOpenPanelOnActionClick();
  hydrateHubStateFromStorage();
});

enableOpenPanelOnActionClick();
hydrateHubStateFromStorage();
refreshActiveTabId();
