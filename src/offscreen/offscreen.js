// Qoldau MV3 Offscreen Document — Persistent Webcam, MediaPipe Face Landmarker & Offline SOS Audio
// Keeps getUserMedia + ML inference alive seamlessly across tab switches and Side Panel close/reopen.
// Zero memory leaks, strict 30 FPS inference cap, graceful face/camera recovery, auto-reconnecting Port.

import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import {
  BlinkGate,
  DEFAULT_BLINK_FREEZE_MS,
  DEFAULT_CALIBRATION,
  DEFAULT_ONE_EURO_BETA,
  DEFAULT_ONE_EURO_MIN_CUTOFF,
  HeadCursorFilter,
  applyCenterDeadZone,
  computeHeadAutoScroll,
  extractBetweenEyesPoint,
  extractForeheadPoint,
  extractGazeFeatures,
  readBlendshapeScores,
} from '../sidepanel/headFilter.js';
import { DEFAULT_SETTINGS, MSG, PORT_NAMES, sanitizeSettings } from '../shared/settings.js';
import { extractWakeWord, parseVoiceCommand } from '../sidepanel/voiceParser.js';

const MAX_FPS_INTERVAL_MS = 33; // ~30 FPS fixed inference cap (low CPU, silky output)
const FACE_LOST_GRACE_MS = 650;
const PORT_RECONNECT_MS = 800;

const videoEl = document.getElementById('offscreen-video');

let port = null;
let reconnectTimer = null;
let landmarker = null;
let mediaStream = null;
let rafId = null;
let running = false;
let lastVideoTime = -1;
let lastInferTs = 0;
let lastFaceSeenTs = 0;
let faceLostReported = false;
let hasAutoCentered = false;

let config = { ...DEFAULT_SETTINGS };
const filter = new HeadCursorFilter({
  alpha: config.smoothingAlpha,
  minCutoff: DEFAULT_ONE_EURO_MIN_CUTOFF,
  beta: DEFAULT_ONE_EURO_BETA,
  sensitivity: config.sensitivity,
  calibration: DEFAULT_CALIBRATION,
});
const blinkGate = new BlinkGate({ freezeMs: DEFAULT_BLINK_FREEZE_MS });

// Offline Web Audio API Distress Alarm (works with zero internet / zero external files)
let alarmCtx = null;
let alarmIntervalId = null;
let alarmPlaying = false;

// Always-On Background "Mila" Wake-Word Listener (runs ONLY when Side Panel is closed)
const OFFSCREEN_WAKE_WINDOW_MS = 8000;
const WAKE_FATAL_ERRORS = new Set(['not-allowed', 'service-not-allowed', 'audio-capture']);
let wakeEnabled = false;
let wakeLang = DEFAULT_SETTINGS.lang;
let wakeRecognition = null;
let wakeRunning = false;
let wakeIntentionalStop = false;
let wakeRestartTimer = null;
let wakeActiveUntil = 0;
let wakeWindowTimer = null;
let wakeLastKey = '';
let wakeLastTs = 0;

function postToHub(payload) {
  if (!port) return;
  try {
    port.postMessage(payload);
  } catch {
    // Port disconnected; reconnect loop will re-establish
  }
}

function connectHubPort() {
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  try {
    port = chrome.runtime.connect({ name: PORT_NAMES.OFFSCREEN });
  } catch {
    scheduleReconnect();
    return;
  }

  port.onMessage.addListener((message) => {
    if (!message || typeof message !== 'object') return;
    handleHubMessage(message);
  });

  port.onDisconnect.addListener(() => {
    port = null;
    scheduleReconnect();
  });

  postToHub({
    type: MSG.OFFSCREEN_STATUS,
    ready: true,
    running,
    paused: config.trackingPaused,
    alarmPlaying,
  });
}

function scheduleReconnect() {
  if (reconnectTimer !== null) return;
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    connectHubPort();
  }, PORT_RECONNECT_MS);
}

async function ensureLandmarker() {
  if (landmarker) return landmarker;
  const wasmRoot = chrome.runtime.getURL('wasm');
  const modelPath = chrome.runtime.getURL('models/face_landmarker.task');
  const vision = await FilesetResolver.forVisionTasks(wasmRoot);

  for (const delegate of ['GPU', 'CPU']) {
    try {
      landmarker = await FaceLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: modelPath, delegate },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: true,
        minFaceDetectionConfidence: 0.45,
        minFacePresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
      });
      return landmarker;
    } catch {
      // Try next delegate cleanly
    }
  }
  throw new Error('Could not initialize local MediaPipe FaceLandmarker in offscreen document.');
}

function applyConfig(nextPartial = {}) {
  config = sanitizeSettings({ ...config, ...nextPartial });
  filter.setAlpha(config.smoothingAlpha);
  filter.setSensitivity(config.sensitivity);
  filter.setPrecisionMode(config.trackingAnchor === 'pupils');
  if (nextPartial.calibration) {
    filter.setCalibration(nextPartial.calibration);
    hasAutoCentered = true;
  }
}

async function startCameraTracking(initialConfig = {}) {
  applyConfig(initialConfig);
  if (running) {
    postToHub({ type: MSG.OFFSCREEN_STATUS, ready: true, running: true, paused: config.trackingPaused });
    return { ok: true, alreadyRunning: true };
  }

  try {
    await ensureLandmarker();
    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 30, max: 30 }, facingMode: 'user' },
      audio: false,
    });

    // Clean recovery if hardware webcam unplugs or track ends
    mediaStream.getVideoTracks().forEach((track) => {
      track.addEventListener('ended', () => {
        postToHub({
          type: MSG.OFFSCREEN_STATUS,
          ready: true,
          running: false,
          error: 'Camera disconnected — tracking paused safely.',
        });
        stopCameraTracking();
      });
    });

    videoEl.srcObject = mediaStream;
    await videoEl.play();

    running = true;
    lastVideoTime = -1;
    lastInferTs = 0;
    lastFaceSeenTs = performance.now();
    faceLostReported = false;
    hasAutoCentered = Boolean(initialConfig.calibration);
    filter.reset();
    blinkGate.reset();

    postToHub({ type: MSG.OFFSCREEN_STATUS, ready: true, running: true, paused: config.trackingPaused });
    scheduleFrameLoop();
    return { ok: true };
  } catch (err) {
    stopCameraTracking();
    const message = err instanceof Error ? err.message : String(err);
    postToHub({ type: MSG.OFFSCREEN_STATUS, ready: true, running: false, error: message });
    return { ok: false, error: message };
  }
}

function stopCameraTracking() {
  running = false;
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId);
    rafId = null;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // Ignore stop errors
      }
    });
    mediaStream = null;
  }
  if (videoEl) {
    videoEl.pause();
    videoEl.srcObject = null;
  }
  filter.reset();
  blinkGate.reset();
  postToHub({ type: MSG.OFFSCREEN_STATUS, ready: true, running: false, paused: config.trackingPaused });
}

function extractAnchorPoint(landmarks, blendScores, aspect) {
  if (config.trackingAnchor === 'nose_bridge') {
    const pt = extractBetweenEyesPoint(landmarks);
    return pt ? (config.flipX ? { ...pt, x: 1 - pt.x } : pt) : null;
  }
  if (config.trackingAnchor === 'forehead') {
    const pt = extractForeheadPoint(landmarks);
    return pt ? (config.flipX ? { ...pt, x: 1 - pt.x } : pt) : null;
  }
  return extractGazeFeatures(landmarks, blendScores, {
    aspect,
    hybridPrecision: config.hybridPrecision,
    flipX: config.flipX,
  });
}

function scheduleFrameLoop() {
  if (!running) return;
  rafId = window.requestAnimationFrame(runFrame);
}

function runFrame(nowPerf) {
  if (!running) return;

  if (
    landmarker &&
    videoEl &&
    videoEl.readyState >= 2 &&
    videoEl.videoWidth > 0 &&
    videoEl.currentTime !== lastVideoTime &&
    nowPerf - lastInferTs >= MAX_FPS_INTERVAL_MS
  ) {
    lastInferTs = nowPerf;
    lastVideoTime = videoEl.currentTime;
    const aspect = videoEl.videoWidth / Math.max(1, videoEl.videoHeight);

    try {
      const result = landmarker.detectForVideo(videoEl, nowPerf);
      const landmarks = result?.faceLandmarks?.[0] || null;
      const rawCats = result?.faceBlendshapes?.[0]?.categories || null;
      const blendScores = landmarks && rawCats ? readBlendshapeScores(rawCats) : null;
      const anchor = landmarks ? extractAnchorPoint(landmarks, blendScores, aspect) : null;

      if (!anchor) {
        if (!faceLostReported && nowPerf - lastFaceSeenTs >= FACE_LOST_GRACE_MS) {
          faceLostReported = true;
          postToHub({
            type: MSG.TRACKING_FRAME,
            faceDetected: false,
            faceLost: true,
            paused: config.trackingPaused,
            controlMode: config.controlMode,
            timestamp: Date.now(),
          });
        }
      } else {
        lastFaceSeenTs = nowPerf;
        faceLostReported = false;

        if (!hasAutoCentered && !anchor.blinking) {
          const halfX = config.trackingAnchor === 'pupils' ? 0.14 : 0.115;
          const halfY = config.trackingAnchor === 'pupils' ? 0.11 : 0.09;
          filter.setCalibration({
            minX: Math.max(0, anchor.x - halfX),
            maxX: Math.min(1, anchor.x + halfX),
            minY: Math.max(0, anchor.y - halfY),
            maxY: Math.min(1, anchor.y + halfY),
          });
          filter.reset();
          hasAutoCentered = true;
        }

        const nowMs = Date.now();
        const blinkState =
          config.trackingAnchor === 'pupils'
            ? blinkGate.update({ ear: anchor.ear, blinking: anchor.blinking, blendScores }, nowMs)
            : { frozen: false };

        const filtered = blinkState.frozen
          ? { normX: filter.committedX, normY: filter.committedY }
          : filter.update(anchor.x, anchor.y, nowPerf);

        const dz = applyCenterDeadZone(filtered.normX, filtered.normY, config.deadZoneRadius);
        const autoScroll =
          config.controlMode === 'scroll'
            ? computeHeadAutoScroll(filtered.normY, {
                deadZoneRadius: config.deadZoneRadius,
                scrollSpeed: config.scrollSpeed,
              })
            : { active: false, direction: null, intensity: 0, speedPxPerSec: 0 };

        postToHub({
          type: MSG.TRACKING_FRAME,
          faceDetected: true,
          faceLost: false,
          normX: config.controlMode === 'cursor' ? dz.x : filtered.normX,
          normY: config.controlMode === 'cursor' ? dz.y : filtered.normY,
          rawNormY: filtered.normY,
          inDeadZone: dz.inDeadZone,
          controlMode: config.controlMode,
          autoScroll,
          paused: config.trackingPaused,
          dwellEnabled: config.dwellEnabled,
          dwellMs: config.dwellMs,
          edgeScrollEnabled: config.edgeScrollEnabled,
          timestamp: nowMs,
        });
      }
    } catch {
      // Skip malformed frame without crashing persistent loop
    }
  }

  scheduleFrameLoop();
}

// ============================================================================
// Offline Web Audio API Distress Alarm (100% Local, Zero Network Required)
// ============================================================================

function playAlarmPulse() {
  if (!alarmPlaying) return;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;
  try {
    if (!alarmCtx) alarmCtx = new AudioCtx();
    if (alarmCtx.state === 'suspended') alarmCtx.resume().catch(() => {});

    const now = alarmCtx.currentTime;
    // Unmistakable, high-clarity two-tone medical/accessibility distress cadence (660 Hz -> 880 Hz -> 660 Hz)
    const tones = [
      { freq: 660, start: 0.0, dur: 0.22 },
      { freq: 880, start: 0.26, dur: 0.26 },
      { freq: 660, start: 0.56, dur: 0.22 },
    ];
    for (const t of tones) {
      const osc = alarmCtx.createOscillator();
      const gain = alarmCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(t.freq, now + t.start);
      gain.gain.setValueAtTime(0.0001, now + t.start);
      gain.gain.exponentialRampToValueAtTime(0.22, now + t.start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + t.start + t.dur);
      osc.connect(gain);
      gain.connect(alarmCtx.destination);
      osc.start(now + t.start);
      osc.stop(now + t.start + t.dur + 0.02);
    }
  } catch {
    // Ignore autoplay restrictions
  }
}

function startSosAlarm() {
  if (alarmPlaying) return;
  alarmPlaying = true;
  playAlarmPulse();
  alarmIntervalId = window.setInterval(playAlarmPulse, 1600);
  postToHub({ type: MSG.OFFSCREEN_STATUS, ready: true, running, paused: config.trackingPaused, alarmPlaying: true });
}

function stopSosAlarm() {
  alarmPlaying = false;
  if (alarmIntervalId !== null) {
    window.clearInterval(alarmIntervalId);
    alarmIntervalId = null;
  }
  if (alarmCtx) {
    alarmCtx.close().catch(() => {});
    alarmCtx = null;
  }
  postToHub({ type: MSG.OFFSCREEN_STATUS, ready: true, running, paused: config.trackingPaused, alarmPlaying: false });
}

function playWakeChime(isFollowUp = false) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;
  try {
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = isFollowUp
      ? [{ freq: 880, start: 0.0, dur: 0.09 }]
      : [
          { freq: 587.33, start: 0.0, dur: 0.09 },
          { freq: 880.0, start: 0.085, dur: 0.14 },
        ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(0.09, now + n.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }
    window.setTimeout(() => ctx.close().catch(() => {}), 380);
  } catch {
    // Optional audio feedback
  }
}

function scheduleWakeWindowExpiry() {
  if (wakeWindowTimer !== null) {
    window.clearTimeout(wakeWindowTimer);
  }
  wakeWindowTimer = window.setTimeout(() => {
    wakeWindowTimer = null;
    wakeActiveUntil = 0;
    postToHub({
      type: MSG.OFFSCREEN_STATUS,
      ready: true,
      running,
      paused: config.trackingPaused,
      alarmPlaying,
      wakeRunning,
      wakeActive: false,
    });
  }, OFFSCREEN_WAKE_WINDOW_MS);
}

function processOffscreenTranscript(rawText, { alternatives = [], simulated = false } = {}) {
  const text = String(rawText || '').trim();
  if (!text) return { ignored: true, reason: 'empty' };

  const now = Date.now();
  const key = text.toLowerCase();
  if (!simulated && key === wakeLastKey && now - wakeLastTs < 800) {
    return { ignored: true, reason: 'duplicate' };
  }
  wakeLastKey = key;
  wakeLastTs = now;

  const candidates = [text, ...alternatives.filter((a) => a && a !== text)];
  let wake = extractWakeWord(text);
  if (!wake.matched && candidates.length > 1) {
    for (let i = 1; i < candidates.length; i += 1) {
      const altWake = extractWakeWord(candidates[i]);
      if (altWake.matched) {
        wake = altWake;
        break;
      }
    }
  }

  const inFollowUp = now < wakeActiveUntil;

  if (!wake.matched && !inFollowUp) {
    // Allow urgent SOS distress phrase even before wake-word
    const urgent = parseVoiceCommand(text, { numbersVisible: true });
    if (urgent && urgent.type === 'TRIGGER_SOS') {
      postToHub({
        type: MSG.WAKE_WORD_DETECTED,
        wakeWord: 'sos',
        remainder: text,
        text,
        command: urgent,
        lang: wakeLang,
        source: 'offscreen',
        timestamp: now,
      });
      return { woke: true, command: urgent };
    }
    return { ignored: true, reason: 'no_wakeword' };
  }

  const commandText = wake.matched ? wake.remainder : text;
  let parsedCommand = null;
  if (commandText) {
    parsedCommand = parseVoiceCommand(commandText, { numbersVisible: true });
  }

  wakeActiveUntil = now + OFFSCREEN_WAKE_WINDOW_MS;
  scheduleWakeWindowExpiry();
  playWakeChime(!wake.matched && inFollowUp);

  postToHub({
    type: MSG.WAKE_WORD_DETECTED,
    wakeWord: wake.matched ? wake.wakeWord : 'mila',
    remainder: commandText,
    text,
    command: parsedCommand,
    lang: wakeLang,
    followUp: !wake.matched && inFollowUp,
    source: 'offscreen',
    timestamp: now,
  });

  return {
    woke: true,
    wakeWord: wake.matched ? wake.wakeWord : 'mila',
    remainder: commandText,
    command: parsedCommand,
  };
}

function clearWakeRestartTimer() {
  if (wakeRestartTimer !== null) {
    window.clearTimeout(wakeRestartTimer);
    wakeRestartTimer = null;
  }
}

function scheduleWakeRestart(delayMs = 320) {
  clearWakeRestartTimer();
  if (!wakeEnabled) return;
  wakeRestartTimer = window.setTimeout(() => {
    wakeRestartTimer = null;
    if (wakeEnabled && !wakeRunning) {
      startWakeRecognitionInternal();
    }
  }, delayMs);
}

function stopWakeRecognitionInternal(intentional = true) {
  wakeIntentionalStop = intentional;
  if (!wakeRecognition) return;
  try {
    wakeRecognition.abort();
  } catch {
    try {
      wakeRecognition.stop();
    } catch {
      // Ignore already-stopped recognition
    }
  }
  wakeRunning = false;
}

function startWakeRecognitionInternal() {
  if (!wakeEnabled || wakeRunning) return;
  const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognitionCtor) return;

  const rec = new SpeechRecognitionCtor();
  rec.continuous = true;
  rec.interimResults = false;
  rec.maxAlternatives = 5;
  rec.lang = wakeLang;

  rec.onstart = () => {
    if (wakeRecognition !== rec) return;
    wakeRunning = true;
    wakeIntentionalStop = false;
    postToHub({
      type: MSG.OFFSCREEN_STATUS,
      ready: true,
      running,
      paused: config.trackingPaused,
      alarmPlaying,
      wakeRunning: true,
    });
  };

  rec.onresult = (event) => {
    if (wakeRecognition !== rec) return;
    let finalText = '';
    const alts = [];
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const res = event.results[i];
      if (!res.isFinal) continue;
      finalText += ` ${res[0]?.transcript || ''}`;
      for (let a = 0; a < res.length; a += 1) {
        const alt = String(res[a]?.transcript || '').trim();
        if (alt && !alts.includes(alt)) alts.push(alt);
      }
    }
    if (finalText.trim()) {
      processOffscreenTranscript(finalText.trim(), { alternatives: alts });
    }
  };

  rec.onerror = (event) => {
    if (wakeRecognition !== rec) return;
    const code = event?.error || 'unknown';
    wakeRunning = false;
    if (wakeIntentionalStop) return;
    if (WAKE_FATAL_ERRORS.has(code)) {
      wakeEnabled = false;
      postToHub({
        type: MSG.OFFSCREEN_STATUS,
        ready: true,
        running,
        paused: config.trackingPaused,
        alarmPlaying,
        wakeRunning: false,
      });
      return;
    }
    scheduleWakeRestart(360);
  };

  rec.onend = () => {
    if (wakeRecognition !== rec) return;
    wakeRunning = false;
    if (!wakeEnabled) return;
    scheduleWakeRestart(320);
  };

  wakeRecognition = rec;
  try {
    rec.start();
  } catch {
    wakeRunning = false;
    scheduleWakeRestart(600);
  }
}

function startWakeListener(lang = wakeLang) {
  const nextLang = typeof lang === 'string' && lang ? lang : wakeLang;
  const langChanged = nextLang !== wakeLang;
  wakeLang = nextLang;
  wakeEnabled = true;

  if (wakeRunning && langChanged) {
    stopWakeRecognitionInternal(true);
    scheduleWakeRestart(140);
  } else if (!wakeRunning) {
    startWakeRecognitionInternal();
  }
  return { ok: true, wakeEnabled: true, lang: wakeLang };
}

function stopWakeListener() {
  wakeEnabled = false;
  wakeActiveUntil = 0;
  clearWakeRestartTimer();
  if (wakeWindowTimer !== null) {
    window.clearTimeout(wakeWindowTimer);
    wakeWindowTimer = null;
  }
  stopWakeRecognitionInternal(true);
  postToHub({
    type: MSG.OFFSCREEN_STATUS,
    ready: true,
    running,
    paused: config.trackingPaused,
    alarmPlaying,
    wakeRunning: false,
    wakeActive: false,
  });
  return { ok: true, wakeEnabled: false };
}

function handleHubMessage(message) {
  switch (message.type) {
    case MSG.OFFSCREEN_START:
      startCameraTracking(message.config || {});
      break;
    case MSG.OFFSCREEN_STOP:
      stopCameraTracking();
      break;
    case MSG.OFFSCREEN_CONFIG:
      applyConfig(message.config || {});
      break;
    case MSG.OFFSCREEN_PLAY_ALARM:
      startSosAlarm();
      break;
    case MSG.OFFSCREEN_STOP_ALARM:
      stopSosAlarm();
      break;
    case MSG.OFFSCREEN_WAKE_START:
      startWakeListener(message.lang || config.lang);
      break;
    case MSG.OFFSCREEN_WAKE_STOP:
      stopWakeListener();
      break;
    case MSG.OFFSCREEN_SIMULATE_WAKE:
      processOffscreenTranscript(message.text || '', {
        alternatives: message.alternatives || [],
        simulated: true,
      });
      break;
    default:
      break;
  }
}

// Fallback one-shot runtime message handler (used if SW sends message right after creating offscreen doc)
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen') return false;
  if (message.type === MSG.OFFSCREEN_START) {
    startCameraTracking(message.config || {})
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }
  if (message.type === MSG.OFFSCREEN_STOP) {
    stopCameraTracking();
    sendResponse({ ok: true });
    return false;
  }
  if (message.type === MSG.OFFSCREEN_CONFIG) {
    applyConfig(message.config || {});
    sendResponse({ ok: true });
    return false;
  }
  if (message.type === MSG.OFFSCREEN_PLAY_ALARM) {
    startSosAlarm();
    sendResponse({ ok: true });
    return false;
  }
  if (message.type === MSG.OFFSCREEN_STOP_ALARM) {
    stopSosAlarm();
    sendResponse({ ok: true });
    return false;
  }
  if (message.type === MSG.OFFSCREEN_WAKE_START) {
    sendResponse(startWakeListener(message.lang || config.lang));
    return false;
  }
  if (message.type === MSG.OFFSCREEN_WAKE_STOP) {
    sendResponse(stopWakeListener());
    return false;
  }
  if (message.type === MSG.OFFSCREEN_SIMULATE_WAKE) {
    sendResponse(
      processOffscreenTranscript(message.text || '', {
        alternatives: message.alternatives || [],
        simulated: true,
      })
    );
    return false;
  }
  return false;
});

window.addEventListener('beforeunload', () => {
  stopCameraTracking();
  stopSosAlarm();
  stopWakeListener();
});

connectHubPort();
