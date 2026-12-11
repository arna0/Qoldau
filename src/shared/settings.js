// Qoldau Canonical Settings & Message Schema (Shared across Background, Offscreen, Side Panel, Content)

export const STORAGE_KEYS = Object.freeze({
  SETTINGS: 'qoldauAccessibilitySettings',
  SAFETY_LOG: 'qoldauSafetyLog',
});

export const DEFAULT_SETTINGS = Object.freeze({
  // Head/Eye Tracking & Ergonomics
  controlMode: 'cursor', // 'cursor' | 'scroll'
  trackingAnchor: 'pupils', // 'pupils' | 'nose_bridge' | 'forehead'
  sensitivity: 0.75,
  smoothingAlpha: 0.11,
  deadZoneRadius: 0.08, // Normalized center dead-zone radius (0.03..0.22) for tremor & auto-scroll stability
  scrollSpeed: 1.0, // Multiplier (0.4..2.5) for Smooth Auto-Scroll Mode
  dwellEnabled: true,
  dwellMs: 900, // Configurable dwell-to-click default 900ms (anti-fatigue)
  edgeScrollEnabled: true,
  hybridPrecision: true,
  flipX: false,
  trackingPaused: false,
  offscreenPersistent: true, // Keep tracking alive across tab switches via MV3 Offscreen Document

  // Voice Engine
  lang: 'en-US',
  voiceConfidenceMin: 0.45,
  directVoiceMode: false,
  alwaysOnWake: true, // Always listen passively for "Mila" / "Мила" even when Voice is turned OFF (Yandex Alisa mode)
  micGranted: false, // Persisted once mic permission is granted so MV3 Offscreen wake-word can auto-arm

  // HUD & Theme
  highContrastHud: true,
  hudVisible: true,

  // Fail-Safe SOS
  contactName: 'Trusted Caregiver',
  contactPhone: '103 / 112',
  emergencyNote: 'Child with motor accessibility needs — please check in immediately.',
  webhookUrl: '',
  telegramBotToken: '',
  telegramChatId: '',
});

export const PORT_NAMES = Object.freeze({
  OFFSCREEN: 'qoldau-offscreen',
  SIDEPANEL: 'qoldau-sidepanel',
  CONTENT: 'qoldau-content',
});

export const MSG = Object.freeze({
  // Offscreen lifecycle & pipeline
  OFFSCREEN_START: 'OFFSCREEN_START_TRACKING',
  OFFSCREEN_STOP: 'OFFSCREEN_STOP_TRACKING',
  OFFSCREEN_CONFIG: 'OFFSCREEN_UPDATE_CONFIG',
  OFFSCREEN_STATUS: 'OFFSCREEN_STATUS',
  OFFSCREEN_PLAY_ALARM: 'OFFSCREEN_PLAY_SOS_ALARM',
  OFFSCREEN_STOP_ALARM: 'OFFSCREEN_STOP_SOS_ALARM',
  OFFSCREEN_WAKE_START: 'OFFSCREEN_WAKE_START',
  OFFSCREEN_WAKE_STOP: 'OFFSCREEN_WAKE_STOP',
  OFFSCREEN_SIMULATE_WAKE: 'OFFSCREEN_SIMULATE_WAKE',
  WAKE_WORD_DETECTED: 'WAKE_WORD_DETECTED',

  // Real-time tracking & HUD sync
  TRACKING_FRAME: 'TRACKING_FRAME',
  HUD_STATE_SYNC: 'HUD_STATE_SYNC',
  SETTINGS_UPDATED: 'SETTINGS_UPDATED',

  // Content -> Hub actions (HUD pills, safe-corner pause, SOS confirmation)
  CONTENT_ACTION: 'CONTENT_ACTION',
  GET_HUB_STATE: 'GET_HUB_STATE',

  // Global hotkeys & safety
  GLOBAL_CRITICAL_HOTKEY: 'GLOBAL_CRITICAL_HOTKEY',
  GLOBAL_PAUSE_HOTKEY: 'GLOBAL_PAUSE_HOTKEY',
  SOS_BROADCAST: 'SOS_BROADCAST',
  SOS_RESOLVE: 'SOS_RESOLVE',
});

export function sanitizeSettings(raw = {}) {
  const num = (v, min, max, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    controlMode: raw.controlMode === 'scroll' ? 'scroll' : 'cursor',
    trackingAnchor: ['pupils', 'nose_bridge', 'forehead'].includes(raw.trackingAnchor)
      ? raw.trackingAnchor
      : DEFAULT_SETTINGS.trackingAnchor,
    sensitivity: num(raw.sensitivity, 0.3, 2.0, DEFAULT_SETTINGS.sensitivity),
    smoothingAlpha: num(raw.smoothingAlpha, 0.04, 0.6, DEFAULT_SETTINGS.smoothingAlpha),
    deadZoneRadius: num(raw.deadZoneRadius, 0.02, 0.25, DEFAULT_SETTINGS.deadZoneRadius),
    scrollSpeed: num(raw.scrollSpeed, 0.35, 2.5, DEFAULT_SETTINGS.scrollSpeed),
    dwellMs: num(raw.dwellMs, 400, 3500, DEFAULT_SETTINGS.dwellMs),
    voiceConfidenceMin: num(raw.voiceConfidenceMin, 0.2, 0.9, DEFAULT_SETTINGS.voiceConfidenceMin),
    dwellEnabled: typeof raw.dwellEnabled === 'boolean' ? raw.dwellEnabled : DEFAULT_SETTINGS.dwellEnabled,
    edgeScrollEnabled:
      typeof raw.edgeScrollEnabled === 'boolean' ? raw.edgeScrollEnabled : DEFAULT_SETTINGS.edgeScrollEnabled,
    hybridPrecision:
      typeof raw.hybridPrecision === 'boolean' ? raw.hybridPrecision : DEFAULT_SETTINGS.hybridPrecision,
    flipX: typeof raw.flipX === 'boolean' ? raw.flipX : DEFAULT_SETTINGS.flipX,
    trackingPaused: typeof raw.trackingPaused === 'boolean' ? raw.trackingPaused : false,
    offscreenPersistent:
      typeof raw.offscreenPersistent === 'boolean' ? raw.offscreenPersistent : DEFAULT_SETTINGS.offscreenPersistent,
    alwaysOnWake:
      typeof raw.alwaysOnWake === 'boolean' ? raw.alwaysOnWake : DEFAULT_SETTINGS.alwaysOnWake,
    micGranted:
      typeof raw.micGranted === 'boolean' ? raw.micGranted : DEFAULT_SETTINGS.micGranted,
    highContrastHud:
      typeof raw.highContrastHud === 'boolean' ? raw.highContrastHud : DEFAULT_SETTINGS.highContrastHud,
    hudVisible: typeof raw.hudVisible === 'boolean' ? raw.hudVisible : DEFAULT_SETTINGS.hudVisible,
  };
}

export async function loadSettings() {
  try {
    const res = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
    return sanitizeSettings(res?.[STORAGE_KEYS.SETTINGS] || {});
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

let settingsWriteQueue = Promise.resolve();

export function saveSettings(partial) {
  const run = async () => {
    const current = await loadSettings();
    const merged = sanitizeSettings({ ...current, ...partial });
    try {
      await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: merged });
    } catch {
      // Optional storage fallback
    }
    return merged;
  };
  const next = settingsWriteQueue.then(run, run);
  settingsWriteQueue = next.catch(() => {});
  return next;
}
