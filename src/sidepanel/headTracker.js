// Qoldau Local MediaPipe Face Landmarker Head-Tracking Controller
// Runs 100% locally inside the MV3 Side Panel using bundled dist/wasm & dist/models/face_landmarker.task.

import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import {
  BlinkGate,
  CALIBRATION_STEPS,
  CONTROL_MODES,
  CalibrationRecorder,
  DEFAULT_BLINK_FREEZE_MS,
  DEFAULT_CALIBRATION,
  DEFAULT_CENTER_DEADZONE_RADIUS,
  DEFAULT_DWELL_MS,
  DEFAULT_EMA_ALPHA,
  DEFAULT_ONE_EURO_BETA,
  DEFAULT_ONE_EURO_MIN_CUTOFF,
  DEFAULT_SCROLL_SPEED,
  DwellClickTracker,
  GazeRegressor,
  GestureClickDetector,
  HeadCursorFilter,
  PupilVerifier,
  TOTAL_CALIBRATION_MS,
  TRACKING_MODES,
  applyCenterDeadZone,
  computeHeadAutoScroll,
  extractBetweenEyesPoint,
  extractForeheadPoint,
  extractGazeFeatures,
  extractPupilGazePoint,
  readBlendshapeScores,
} from './headFilter.js';
import { extractBiometricWellnessCues } from './careEngine.js';

const STREAM_INTERVAL_MS = 16; // ~60 Hz silky cursor updates to content.js
const INFERENCE_INTERVAL_MS = 28; // ~35 FPS MediaPipe inference keeps Side Panel UI responsive on all laptops

export class HeadTrackingController {
  constructor({
    videoEl,
    canvasEl,
    sendToTab,
    onStateChange = () => {},
    onCalibrationTick = () => {},
    onLog = () => {},
    onDwellClick = () => {},
    onDwellUpdate = () => {},
    onFrameSample = () => {},
    onBeforeVideoPlay = () => {},
    onPermissionNeeded = () => {},
    onFilterSample = () => {},
    onSpeakCue = () => {},
    onCursorTelemetry = () => {},
    onGesture = () => {},
    onPupilVerification = () => {},
    onBiometricSample = () => {},
  }) {
    this.videoEl = videoEl;
    this.canvasEl = canvasEl;
    this.ctx = canvasEl ? canvasEl.getContext('2d') : null;
    this.sendToTab = sendToTab;
    this.onStateChange = onStateChange;
    this.onCalibrationTick = onCalibrationTick;
    this.onLog = onLog;
    this.onDwellClick = onDwellClick;
    this.onDwellUpdate = onDwellUpdate;
    this.onFrameSample = onFrameSample;
    this.onBeforeVideoPlay = onBeforeVideoPlay;
    this.onPermissionNeeded = onPermissionNeeded;
    this.onFilterSample = onFilterSample;
    this.onSpeakCue = onSpeakCue;
    this.onCursorTelemetry = onCursorTelemetry;
    this.onGesture = onGesture;
    this.onPupilVerification = onPupilVerification;
    this.onBiometricSample = onBiometricSample;
    this.gesture = new GestureClickDetector({ mode: 'blink' });
    this.blinkGate = new BlinkGate({ freezeMs: DEFAULT_BLINK_FREEZE_MS });
    this.pupilVerifier = new PupilVerifier();
    this.pupilsVerified = false;
    this.pupilNeutral = null;
    this.hybridPrecision = true; // Toggleable 65% head-pose / 35% normalized iris mode
    this.flipX = false; // Optional horizontal flip for pre-mirrored webcam hardware
    this.trackingMode = 'pupils'; // 'pupils' | 'nose_bridge' | 'forehead'
    this.controlMode = 'cursor'; // 'cursor' | 'scroll' (Smooth Auto-Scroll Mode)
    this.deadZoneRadius = DEFAULT_CENTER_DEADZONE_RADIUS;
    this.scrollSpeed = DEFAULT_SCROLL_SPEED;
    this.paused = false;
    this.dwellEnabled = true;
    this.lastGestureProgress = 0;
    this.gestureClickInFlight = false;
    this.sessionToken = 0;

    this.filter = new HeadCursorFilter({
      alpha: DEFAULT_EMA_ALPHA,
      minCutoff: DEFAULT_ONE_EURO_MIN_CUTOFF,
      beta: DEFAULT_ONE_EURO_BETA,
      calibration: DEFAULT_CALIBRATION,
    });
    this.filter.setPrecisionMode(true);
    this.dwell = new DwellClickTracker({ dwellMs: DEFAULT_DWELL_MS });
    this.calibrator = new CalibrationRecorder();
    this.gazeRegressor = new GazeRegressor();

    this.landmarker = null;
    this.landmarkerDelegate = null;
    this.stream = null;
    this.running = false;
    this.calibrating = false;
    this.calibrationStartTs = 0;
    this.lastCalibrationStepId = null;

    this.rafId = null;
    this.lastVideoTime = -1;
    this.lastInferenceTs = 0;
    this.lastSendTs = 0;
    this.ipcInFlight = false;
    this.lastDwellProgress = 0;
    this.lastTargetId = null;
    this.lastSnappedLabel = null;
    this.loggedInferenceError = false;
    this.edgeScrollEnabled = true;
    this.hasAutoCentered = false;
    this.hasCustomCalibration = false;
    this.lastNose = null;
    this.lastTabErrorMsg = '';
  }

  getAssetUrls() {
    if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
      return {
        wasmRoot: chrome.runtime.getURL('wasm'),
        modelPath: chrome.runtime.getURL('models/face_landmarker.task'),
      };
    }
    return {
      wasmRoot: '/wasm',
      modelPath: '/models/face_landmarker.task',
    };
  }

  /**
   * Initializes @mediapipe/tasks-vision FaceLandmarker using 100% local WASM & .task files.
   * Tries GPU delegate first and gracefully falls back to CPU delegate if WebGL is restricted.
   */
  async ensureLandmarkerLoaded() {
    if (this.landmarker) return this.landmarker;

    const { wasmRoot, modelPath } = this.getAssetUrls();
    this.onStateChange({ running: this.running, status: 'loading', detail: 'Loading local MediaPipe WASM...' });
    this.onLog('SYS', `Loading local FaceLandmarker (${wasmRoot} + models/face_landmarker.task)...`);

    const vision = await FilesetResolver.forVisionTasks(wasmRoot);

    for (const delegate of ['GPU', 'CPU']) {
      try {
        this.landmarker = await FaceLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: modelPath,
            delegate,
          },
          runningMode: 'VIDEO',
          numFaces: 1,
          outputFaceBlendshapes: true,
          minFaceDetectionConfidence: 0.45,
          minFacePresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });
        this.landmarkerDelegate = delegate;
        this.onLog('SYS', `Local MediaPipe FaceLandmarker ready (delegate: ${delegate}, 0 CDN requests).`);
        return this.landmarker;
      } catch (err) {
        this.onLog(
          'SYS',
          `FaceLandmarker ${delegate} delegate unavailable (${err?.message || err}); trying fallback...`
        );
      }
    }

    throw new Error('Failed to initialize local MediaPipe FaceLandmarker on GPU and CPU.');
  }

  setSmoothingAlpha(alpha) {
    this.filter.setAlpha(alpha);
    this.onStateChange({
      running: this.running,
      status: this.running ? (this.calibrating ? 'calibrating' : 'tracking') : 'off',
      alpha: this.filter.alpha,
      deadzone: this.filter.deadzone,
      sensitivity: this.filter.sensitivity,
    });
  }

  setSensitivity(sensitivity) {
    this.filter.setSensitivity(sensitivity);
    this.onStateChange({
      running: this.running,
      status: this.running ? (this.calibrating ? 'calibrating' : 'tracking') : 'off',
      alpha: this.filter.alpha,
      deadzone: this.filter.deadzone,
      sensitivity: this.filter.sensitivity,
    });
  }

  setCalibration(cal, { isCustom = true } = {}) {
    this.filter.setCalibration(cal);
    if (isCustom) {
      this.hasCustomCalibration = true;
      this.hasAutoCentered = true;
    }
  }

  recenterOnCurrentNose() {
    if (!this.lastNose) {
      this.onLog('ERR', 'Look at the camera first so Qoldau can lock your face before re-centering.');
      return false;
    }
    // If 5-edge GazeRegressor is fitted, shift only its center so current look maps to exact center (0.5, 0.5)
    if (this.gazeRegressor.isFitted) {
      if (this.gazeRegressor.mode === 'edge5') {
        const gx = typeof this.lastNose.rawGazeX === 'number' ? this.lastNose.rawGazeX : this.lastNose.x;
        const gy = typeof this.lastNose.rawGazeY === 'number' ? this.lastNose.rawGazeY : this.lastNose.y;
        if (this.gazeRegressor.recenterEdge(gx, gy)) {
          this.filter.reset();
          this.onLog('SYS', 'Re-centered 5-edge calibrated gaze to screen center (0.50, 0.50).');
          return true;
        }
      } else if (Array.isArray(this.lastNose.vector)) {
        const pred = this.gazeRegressor.predict(this.lastNose.vector);
        if (pred && this.gazeRegressor.weightsX && this.gazeRegressor.weightsY) {
          this.gazeRegressor.weightsX[0] += 0.5 - pred.x;
          this.gazeRegressor.weightsY[0] += 0.5 - pred.y;
          this.filter.reset();
          this.onLog('SYS', 'Re-centered calibrated eye gaze to screen center (0.50, 0.50).');
          return true;
        }
      }
    }

    const cx = this.lastNose.x;
    const cy = this.lastNose.y;
    const halfSpanX = this.trackingMode === 'pupils' ? 0.14 : 0.115;
    const halfSpanY = this.trackingMode === 'pupils' ? 0.11 : 0.09;
    const range = {
      minX: Math.max(0, cx - halfSpanX),
      maxX: Math.min(1, cx + halfSpanX),
      minY: Math.max(0, cy - halfSpanY),
      maxY: Math.min(1, cy + halfSpanY),
    };
    this.filter.setCalibration(range);
    this.filter.reset();
    this.hasAutoCentered = true;
    this.onLog(
      'SYS',
      `Cursor centered on your ${this.trackingMode === 'pupils' ? 'gaze direction' : 'forehead'} (X:${cx.toFixed(2)}, Y:${cy.toFixed(2)}).`
    );
    return true;
  }

  setGazeModel(data) {
    if (this.gazeRegressor.fromJSON(data)) {
      this.hasAutoCentered = true;
      this.hasCustomCalibration = true;
      this.filter.setCalibration({ minX: 0, maxX: 1, minY: 0, maxY: 1 });
      return true;
    }
    return false;
  }

  getGazeModel() {
    return this.gazeRegressor.toJSON();
  }

  setPupilNeutral(neutral) {
    if (neutral && typeof neutral === 'object') {
      this.pupilNeutral = {
        pupilOffsetX: Number(neutral.pupilOffsetX) || 0,
        pupilOffsetY: Number(neutral.pupilOffsetY) || 0,
        eyeLookX: Number(neutral.eyeLookX) || 0,
        eyeLookY: Number(neutral.eyeLookY) || 0,
        yaw: Number(neutral.yaw) || 0,
        pitch: Number(neutral.pitch) || 0,
      };
      this.pupilsVerified = true;
      return true;
    }
    return false;
  }

  getPupilNeutral() {
    return this.pupilNeutral ? { ...this.pupilNeutral } : null;
  }

  setHybridPrecision(enabled) {
    const next = Boolean(enabled);
    if (this.hybridPrecision === next) return next;
    this.hybridPrecision = next;
    this.filter.reset();
    this.onLog(
      'HEAD',
      `Hybrid Precision Mode ${next ? 'ON (65% head pose / 35% normalized iris)' : 'OFF (pure iris gaze)'}.`
    );
    return next;
  }

  setFlipX(enabled) {
    const next = Boolean(enabled);
    if (this.flipX === next) return next;
    this.flipX = next;
    // Flip direction of any active 5-edge model immediately without requiring re-calibration
    if (this.gazeRegressor.mode === 'edge5' && this.gazeRegressor.edgeModel) {
      this.gazeRegressor.edgeModel.xDir *= -1;
    }
    this.filter.reset();
    this.onLog('HEAD', `Horizontal direction flipped: ${next ? 'Inverted' : 'Standard (moves with head)'}.`);
    return next;
  }

  setTrackingMode(mode) {
    const next = TRACKING_MODES.includes(mode) ? mode : 'pupils';
    if (this.trackingMode === next) return next;
    this.trackingMode = next;
    this.filter.setPrecisionMode(next === 'pupils');
    this.pupilVerifier.stop();
    this.gazeRegressor.clearModel();
    this.hasAutoCentered = false;
    this.hasCustomCalibration = false;
    this.filter.reset();
    const modeLabel =
      next === 'pupils' ? 'Pupils (Eye Gaze)' : next === 'nose_bridge' ? 'Nose Bridge (Stabilized)' : 'Forehead (Lobe)';
    this.onLog('HEAD', `Tracking anchor switched to: ${modeLabel}`);
    return next;
  }

  setControlMode(mode) {
    const next = CONTROL_MODES.includes(mode) ? mode : 'cursor';
    if (this.controlMode === next) return next;
    this.controlMode = next;
    this.dwell.reset();
    this.lastDwellProgress = 0;
    this.onLog('HEAD', `Control mode switched to: ${next === 'scroll' ? 'Smooth Auto-Scroll' : 'Virtual Cursor'}.`);
    this.onStateChange({
      running: this.running,
      status: this.running ? (this.paused ? 'paused' : 'tracking') : 'off',
      controlMode: this.controlMode,
      paused: this.paused,
    });
    return next;
  }

  setDeadZoneRadius(radius) {
    const val = Number(radius);
    if (!Number.isFinite(val)) return this.deadZoneRadius;
    this.deadZoneRadius = Math.max(0.02, Math.min(0.25, val));
    return this.deadZoneRadius;
  }

  setScrollSpeed(speed) {
    const val = Number(speed);
    if (!Number.isFinite(val)) return this.scrollSpeed;
    this.scrollSpeed = Math.max(0.35, Math.min(2.5, val));
    return this.scrollSpeed;
  }

  setPaused(paused) {
    const next = Boolean(paused);
    if (this.paused === next) return next;
    this.paused = next;
    this.dwell.reset();
    this.lastDwellProgress = 0;
    this.onLog('HEAD', next ? 'Tracking PAUSED (anti-fatigue / Midas Touch protection).' : 'Tracking RESUMED.');
    this.onStateChange({
      running: this.running,
      status: this.running ? (next ? 'paused' : 'tracking') : 'off',
      paused: this.paused,
      controlMode: this.controlMode,
    });
    return next;
  }

  startPupilVerification() {
    if (!this.running) {
      this.onLog('ERR', 'Turn Camera ON before verifying pupils.');
      return false;
    }
    if (this.trackingMode !== 'pupils') {
      this.setTrackingMode('pupils');
    }
    this.calibrating = false;
    this.pupilsVerified = false;
    this.pupilVerifier.start();
    this.dwell.reset();
    this.onSpeakCue('Move a little closer to the camera and look at the center');
    this.onPupilVerification({
      active: true,
      status: 'starting',
      progress: 0,
      message: 'Move closer to the camera so your pupils are sharp...',
    });
    this.onLog('HEAD', 'Started close-up pupil verification.');
    return true;
  }

  getCalibration() {
    return { ...this.filter.calibration };
  }

  setGestureMode(mode) {
    this.gesture.setMode(mode);
    this.lastGestureProgress = 0;
    this.onLog('HEAD', `Click gesture set to: ${this.gesture.mode}`);
  }

  setDwellEnabled(enabled) {
    this.dwellEnabled = Boolean(enabled);
    this.dwell.reset();
    this.lastDwellProgress = 0;
  }

  setDwellMs(dwellMs) {
    this.dwell.setDwellMs(dwellMs);
    this.lastDwellProgress = 0;
  }

  setEdgeScrollEnabled(enabled) {
    const next = Boolean(enabled);
    if (this.edgeScrollEnabled === next) return next;
    this.edgeScrollEnabled = next;
    this.onLog('HEAD', `Look up/down edge-scroll ${next ? 'ON' : 'OFF'}.`);
    return next;
  }

  /**
   * Runs one face-gesture frame. Returns true while a gesture is in progress so the
   * cursor is frozen on its current target (eyelids/jaw shift landmarks slightly).
   */
  async processGestureScores(scores, nowMs = Date.now()) {
    const g = this.gesture.update(scores, nowMs);
    this.lastGestureProgress = g.progress;
    this.onGesture({ mode: this.gesture.mode, ...g });

    if (g.shouldClick && !this.gestureClickInFlight) {
      this.gestureClickInFlight = true;
      try {
        if (this.lastTargetId === null || this.lastTargetId === undefined) {
          this.onLog('HEAD', 'Gesture detected — point the cursor at a button first.');
          return { ...g, clicked: false };
        }
        const clickOut = await this.sendToTab({ type: 'TRIGGER_MAGNET_CLICK' });
        const res = clickOut?.response;
        if (res?.clicked) {
          this.dwell.reset();
          this.lastDwellProgress = 0;
          this.onLog('HEAD', `GESTURE CLICK (${this.gesture.mode}) -> <${res.tag}> "${res.label}"`);
          this.onDwellClick(res, { source: 'gesture', targetId: this.lastTargetId });
          return { ...g, clicked: true, click: res };
        }
        return { ...g, clicked: false };
      } catch (err) {
        this.onLog('ERR', `Gesture click failed: ${err?.message || err}`);
        return { ...g, clicked: false };
      } finally {
        this.gestureClickInFlight = false;
      }
    }
    return { ...g, clicked: false };
  }

  /** Test/demo hook: feed synthetic blendshape scores (blinkL, blinkR, jawOpen, smile). */
  processSimulatedGesture(scores, nowMs = Date.now()) {
    return this.processGestureScores(scores, nowMs);
  }

  async start() {
    if (this.running) return true;

    try {
      await this.ensureLandmarkerLoaded();

      this.onStateChange({ running: false, status: 'loading', detail: 'Requesting webcam access...' });
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          facingMode: 'user',
        },
        audio: false,
      });

      // CRITICAL CHROME FIX: Unhide video container BEFORE calling play()
      // so Chrome actually decodes frames instead of staying at 0x0!
      this.onBeforeVideoPlay();
      this.videoEl.srcObject = this.stream;

      await new Promise((resolve) => {
        if (this.videoEl.readyState >= 1 && this.videoEl.videoWidth > 0) {
          resolve();
          return;
        }
        const onReady = () => {
          this.videoEl.removeEventListener('loadedmetadata', onReady);
          resolve();
        };
        this.videoEl.addEventListener('loadedmetadata', onReady);
        window.setTimeout(resolve, 1500);
      });

      await this.videoEl.play();

      this.running = true;
      this.sessionToken += 1;
      this.lastVideoTime = -1;
      this.loggedInferenceError = false;
      this.hasAutoCentered = this.hasCustomCalibration;
      this.lastTabErrorMsg = '';
      this.filter.reset();
      this.blinkGate.reset();
      this.dwell.reset();
      this.lastDwellProgress = 0;

      this.onStateChange({
        running: true,
        status: 'tracking',
        detail: `Head-tracking active (${this.videoEl.videoWidth || 640}×${this.videoEl.videoHeight || 480})`,
        alpha: this.filter.alpha,
      });
      this.onLog(
        'SYS',
        `Camera tracking started (${this.trackingMode === 'pupils' ? 'pupil iris gaze' : 'forehead lobe'}, 60Hz smooth cursor, edge-scroll, gesture click).`
      );

      this.loop();
      return true;
    } catch (error) {
      this.stop({ silent: true });
      const errName = error?.name || 'Error';
      const msg = error instanceof Error ? error.message : String(error);
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        this.onPermissionNeeded('camera');
      }
      this.onStateChange({ running: false, status: 'error', detail: `Camera error (${errName}): ${msg}` });
      this.onLog('ERR', `Head-tracking failed to start (${errName}): ${msg}`);
      return false;
    }
  }

  async stop({ silent = false } = {}) {
    this.running = false;
    this.calibrating = false;
    this.pupilVerifier.stop();
    this.blinkGate.reset();
    this.sessionToken += 1;

    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }

    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }

    this.dwell.reset();
    this.lastDwellProgress = 0;
    this.lastTargetId = null;

    const hideCursorSafe = async () => {
      try {
        await this.sendToTab({ type: 'HIDE_CURSOR' });
        await this.sendToTab({ type: 'HIDE_CALIBRATION_DOT' });
      } catch {
        // Tab may be restricted or closed
      }
    };
    await hideCursorSafe();
    // Guard against an in-flight HIGHLIGHT_NEAREST arriving slightly after stop()
    window.setTimeout(() => {
      if (!this.running) hideCursorSafe();
    }, 120);

    if (!silent) {
      this.onStateChange({ running: false, status: 'off', detail: 'Camera off' });
      this.onLog('SYS', 'Camera head-tracking stopped.');
    }
  }

  startCalibration() {
    if (!this.running) {
      this.onLog('ERR', 'Turn Camera ON before starting 5-point gaze calibration.');
      return false;
    }
    this.calibrator.reset();
    this.gazeRegressor.reset();
    this.calibrating = true;
    this.calibrationStartTs = performance.now();
    this.lastCalibrationStepId = null;
    this.dwell.reset();
    this.onStateChange({
      running: true,
      status: 'calibrating',
      detail: 'Edge Calibration: Look at Center + all 4 webpage edges',
    });
    this.onLog('SYS', 'Started 5-dot webpage edge calibration (Center -> Left -> Right -> Top -> Bottom, 1.5s each).');
    return true;
  }

  updateCalibrationProgress(nowPerfMs, trackPoint) {
    const elapsed = nowPerfMs - this.calibrationStartTs;

    if (elapsed >= TOTAL_CALIBRATION_MS) {
      this.calibrating = false;
      this.lastCalibrationStepId = null;
      this.sendToTab({ type: 'HIDE_CALIBRATION_DOT' }).catch(() => {});

      const fitted = this.gazeRegressor.fit();
      const range = fitted ? { minX: 0, maxX: 1, minY: 0, maxY: 1 } : this.calibrator.computeRange();

      this.hasAutoCentered = true;
      this.hasCustomCalibration = true;
      this.filter.setCalibration(range);
      this.filter.reset();

      this.onSpeakCue('Calibration complete');
      this.onCalibrationTick({ active: false, progress: 1, step: null, range });
      this.onStateChange({
        running: true,
        status: 'tracking',
        detail: fitted
          ? '5-edge webpage calibration saved — pointer follows every edge'
          : 'Calibration complete — full screen reachable',
        calibration: range,
        gazeModel: fitted ? this.gazeRegressor.toJSON() : null,
      });
      this.onLog(
        'SYS',
        fitted
          ? `5-edge Median Calibration fitted (${this.gazeRegressor.pointMedians.length || 5} edge medians) — mapped edge-to-edge on webpage.`
          : `Calibration saved (${this.calibrator.sampleCount} samples): X[${range.minX.toFixed(2)}..${range.maxX.toFixed(2)}] Y[${range.minY.toFixed(2)}..${range.maxY.toFixed(2)}]`
      );
      return;
    }

    let acc = 0;
    let currentStepIdx = CALIBRATION_STEPS.length - 1;
    let stepElapsed = 0;
    for (let i = 0; i < CALIBRATION_STEPS.length; i += 1) {
      const step = CALIBRATION_STEPS[i];
      if (elapsed < acc + step.durationMs) {
        currentStepIdx = i;
        stepElapsed = elapsed - acc;
        break;
      }
      acc += step.durationMs;
    }
    const currentStep = CALIBRATION_STEPS[currentStepIdx];

    if (currentStep.id !== this.lastCalibrationStepId) {
      this.lastCalibrationStepId = currentStep.id;
      this.onSpeakCue(currentStep.label);
      this.sendToTab({
        type: 'SHOW_CALIBRATION_DOT',
        normX: currentStep.x ?? 0.5,
        normY: currentStep.y ?? 0.5,
        label: currentStep.label,
        stepText: `${currentStepIdx + 1}/${CALIBRATION_STEPS.length}`,
      }).catch(() => {});
    }

    // Skip first 320ms of each 1.5s edge dot so eyes/head finish moving onto the dot before recording samples
    if (trackPoint && stepElapsed >= 320) {
      const gx = typeof trackPoint.rawGazeX === 'number' ? trackPoint.rawGazeX : trackPoint.x;
      const gy = typeof trackPoint.rawGazeY === 'number' ? trackPoint.rawGazeY : trackPoint.y;
      this.calibrator.addPointSample(currentStep.id, trackPoint.x, trackPoint.y);
      this.gazeRegressor.addEdgeSample(currentStep.id, gx, gy, currentStep.x ?? 0.5, currentStep.y ?? 0.5);
      if (Array.isArray(trackPoint.vector)) {
        this.gazeRegressor.addPointSample(
          currentStep.id,
          trackPoint.vector,
          currentStep.x ?? 0.5,
          currentStep.y ?? 0.5
        );
      }
    }

    this.onCalibrationTick({
      active: true,
      progress: Math.min(1, elapsed / TOTAL_CALIBRATION_MS),
      remainingSec: Math.max(0.1, (TOTAL_CALIBRATION_MS - elapsed) / 1000),
      step: currentStep,
    });
  }

  /**
   * Maps a normalized mirrored video coordinate (0..1, 0..1) onto canvas pixel
   * coordinates while accounting for CSS `object-fit: cover` aspect-ratio cropping!
   * Without this, 4:3 webcams inside a 16:9 preview render pupil rings shifted vertically.
   */
  mapVideoToCanvas(normX, normY, canvasW, canvasH) {
    const vw = this.videoEl?.videoWidth || canvasW || 16;
    const vh = this.videoEl?.videoHeight || canvasH || 9;
    const scale = Math.max(canvasW / vw, canvasH / vh);
    const drawW = vw * scale;
    const drawH = vh * scale;
    const offsetX = (canvasW - drawW) / 2;
    const offsetY = (canvasH - drawH) / 2;
    return {
      x: offsetX + normX * drawW,
      y: offsetY + normY * drawH,
    };
  }

  drawEyeLoupe(pupil, boxX, boxY, boxSize) {
    if (!this.ctx || !this.videoEl || this.videoEl.videoWidth <= 0 || !pupil) return;
    const vw = this.videoEl.videoWidth;
    const vh = this.videoEl.videoHeight;
    // Unmirror X to sample from the raw video element, then mirror draw horizontally
    const rawCenterX = (1 - pupil.x) * vw;
    const rawCenterY = pupil.y * vh;
    const cropSize = Math.max(36, Math.round(vw * 0.085));
    const sx = Math.max(0, Math.min(vw - cropSize, rawCenterX - cropSize / 2));
    const sy = Math.max(0, Math.min(vh - cropSize, rawCenterY - cropSize / 2));

    this.ctx.save();
    this.ctx.beginPath();
    this.ctx.roundRect(boxX, boxY, boxSize, boxSize, 8);
    this.ctx.clip();

    // Draw mirrored zoomed eye patch
    this.ctx.translate(boxX + boxSize, boxY);
    this.ctx.scale(-1, 1);
    this.ctx.drawImage(this.videoEl, sx, sy, cropSize, cropSize, 0, 0, boxSize, boxSize);
    this.ctx.restore();

    // Exact sub-pixel pupil crosshair inside the zoomed loupe
    const relX = 1 - (rawCenterX - sx) / cropSize;
    const relY = (rawCenterY - sy) / cropSize;
    const cx = boxX + relX * boxSize;
    const cy = boxY + relY * boxSize;

    this.ctx.save();
    this.ctx.strokeStyle = 'rgba(44, 230, 245, 0.9)';
    this.ctx.lineWidth = 1.25;
    this.ctx.beginPath();
    this.ctx.arc(cx, cy, 6.5, 0, Math.PI * 2);
    this.ctx.stroke();

    this.ctx.beginPath();
    this.ctx.moveTo(cx - 10, cy);
    this.ctx.lineTo(cx - 3.5, cy);
    this.ctx.moveTo(cx + 3.5, cy);
    this.ctx.lineTo(cx + 10, cy);
    this.ctx.moveTo(cx, cy - 10);
    this.ctx.lineTo(cx, cy - 3.5);
    this.ctx.moveTo(cx, cy + 3.5);
    this.ctx.lineTo(cx, cy + 10);
    this.ctx.stroke();

    this.ctx.beginPath();
    this.ctx.arc(cx, cy, 1.8, 0, Math.PI * 2);
    this.ctx.fillStyle = '#34d399';
    this.ctx.fill();

    // Crisp border around the loupe
    this.ctx.strokeStyle = 'rgba(44, 230, 245, 0.72)';
    this.ctx.lineWidth = 1.5;
    this.ctx.beginPath();
    this.ctx.roundRect(boxX, boxY, boxSize, boxSize, 8);
    this.ctx.stroke();
    this.ctx.restore();
  }

  drawPreviewOverlay(nose) {
    if (!this.ctx || !this.canvasEl) return;
    // Keep canvas pixel buffer crisp & matched to rendered CSS aspect ratio (prevents blurry/offset rings)
    const rectW = Math.round(this.canvasEl.clientWidth || 240);
    const rectH = Math.round(this.canvasEl.clientHeight || 135);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.max(160, Math.round(rectW * dpr));
    const targetH = Math.max(90, Math.round(rectH * dpr));
    if (this.canvasEl.width !== targetW || this.canvasEl.height !== targetH) {
      this.canvasEl.width = targetW;
      this.canvasEl.height = targetH;
    }
    const w = this.canvasEl.width;
    const h = this.canvasEl.height;
    this.ctx.clearRect(0, 0, w, h);

    // Draw effective sensitivity bounding box guide in Forehead mode (in Pupils mode it clutters the eye view)
    if (this.trackingMode === 'forehead') {
      const { minX, maxX, minY, maxY } = this.filter.calibration;
      const midX = (minX + maxX) / 2;
      const midY = (minY + maxY) / 2;
      const effHalfW = (maxX - minX) / 2 / Math.max(0.3, this.filter.sensitivity);
      const effHalfH = (maxY - minY) / 2 / Math.max(0.3, this.filter.sensitivity);
      const tl = this.mapVideoToCanvas(Math.max(0, midX - effHalfW), Math.max(0, midY - effHalfH), w, h);
      const br = this.mapVideoToCanvas(Math.min(1, midX + effHalfW), Math.min(1, midY + effHalfH), w, h);
      this.ctx.strokeStyle = this.calibrating ? 'rgba(250, 204, 21, 0.85)' : 'rgba(44, 230, 245, 0.52)';
      this.ctx.lineWidth = 1.5 * dpr;
      this.ctx.setLineDash([4 * dpr, 3 * dpr]);
      this.ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
      this.ctx.setLineDash([]);
    }

    if (!nose) return;

    const accentColor = this.gesture.engaged ? '#E83DFF' : '#2CE6F5';

    // In Pupils mode, draw pixel-accurate iris rings + bone-anchored eye-corner ticks on BOTH pupils!
    if (this.trackingMode === 'pupils' && nose.rightPupil && nose.leftPupil) {
      if (this.pupilVerifier.active) {
        // Subtle close-up face framing oval guide while verifying distance
        this.ctx.strokeStyle = nose.closeEnough ? 'rgba(52, 211, 153, 0.9)' : 'rgba(255, 189, 46, 0.9)';
        this.ctx.lineWidth = 1.8 * dpr;
        this.ctx.setLineDash([5 * dpr, 4 * dpr]);
        this.ctx.beginPath();
        this.ctx.ellipse(w / 2, h * 0.44, w * 0.21, h * 0.34, 0, 0, Math.PI * 2);
        this.ctx.stroke();
        this.ctx.setLineDash([]);
      }

      // Draw subtle eye-corner anchor axis lines so user can verify exact socket lock
      for (const corners of [nose.rightCorners, nose.leftCorners]) {
        if (!Array.isArray(corners) || corners.length !== 2) continue;
        const c0 = this.mapVideoToCanvas(corners[0].x, corners[0].y, w, h);
        const c1 = this.mapVideoToCanvas(corners[1].x, corners[1].y, w, h);
        this.ctx.strokeStyle = 'rgba(44, 230, 245, 0.38)';
        this.ctx.lineWidth = 1 * dpr;
        this.ctx.beginPath();
        this.ctx.moveTo(c0.x, c0.y);
        this.ctx.lineTo(c1.x, c1.y);
        this.ctx.stroke();
      }

      for (const pupil of [nose.rightPupil, nose.leftPupil]) {
        const pt = this.mapVideoToCanvas(pupil.x, pupil.y, w, h);
        this.ctx.beginPath();
        this.ctx.arc(pt.x, pt.y, 4.2 * dpr, 0, Math.PI * 2);
        this.ctx.strokeStyle = accentColor;
        this.ctx.lineWidth = 1.35 * dpr;
        this.ctx.stroke();

        this.ctx.beginPath();
        this.ctx.arc(pt.x, pt.y, 1.45 * dpr, 0, Math.PI * 2);
        this.ctx.fillStyle = nose.blinking ? '#FFBD2E' : '#34d399';
        this.ctx.fill();
      }

      // During Pupil Verification, render crisp magnified dual-eye zoom loupes in top corners!
      if (this.pupilVerifier.active) {
        const loupeSize = Math.round(Math.min(w * 0.22, h * 0.38));
        const pad = Math.round(6 * dpr);
        this.drawEyeLoupe(nose.leftPupil, pad, pad, loupeSize);
        this.drawEyeLoupe(nose.rightPupil, w - loupeSize - pad, pad, loupeSize);
      }
      return;
    }

    // Forehead mode: draw tracked forehead point with a small crosshair
    const pt = this.mapVideoToCanvas(nose.x, nose.y, w, h);
    this.ctx.strokeStyle = 'rgba(44, 230, 245, 0.85)';
    this.ctx.lineWidth = 1.5 * dpr;
    this.ctx.beginPath();
    this.ctx.moveTo(pt.x - 11 * dpr, pt.y);
    this.ctx.lineTo(pt.x + 11 * dpr, pt.y);
    this.ctx.moveTo(pt.x, pt.y - 11 * dpr);
    this.ctx.lineTo(pt.x, pt.y + 11 * dpr);
    this.ctx.stroke();
    this.ctx.beginPath();
    this.ctx.arc(pt.x, pt.y, 4.5 * dpr, 0, Math.PI * 2);
    this.ctx.fillStyle = this.gesture.engaged ? '#E83DFF' : '#34d399';
    this.ctx.fill();
    this.ctx.lineWidth = 2 * dpr;
    this.ctx.strokeStyle = '#1c1e33';
    this.ctx.stroke();
  }

  async streamPointToPage(normX, normY, nowMs = Date.now()) {
    if (this.ipcInFlight) return null;
    const token = this.sessionToken;
    this.ipcInFlight = true;

    try {
      const autoScroll =
        !this.paused && this.controlMode === 'scroll'
          ? computeHeadAutoScroll(normY, {
              deadZoneRadius: this.deadZoneRadius,
              scrollSpeed: this.scrollSpeed,
            })
          : { active: false, direction: null, intensity: 0, speedPxPerSec: 0 };

      const { response } = await this.sendToTab({
        type: 'HIGHLIGHT_NEAREST',
        normX,
        normY,
        dwellProgress:
          !this.paused && this.controlMode === 'cursor' && (this.dwellEnabled || this.gesture.mode !== 'off')
            ? this.lastDwellProgress
            : 0,
        edgeScroll: !this.paused && this.controlMode === 'cursor' && this.edgeScrollEnabled,
        controlMode: this.controlMode,
        autoScroll,
        paused: this.paused,
      });

      if (token !== this.sessionToken) {
        return null;
      }

      if (response && response.status === 'OK') {
        this.lastTabErrorMsg = '';
      } else {
        this.dwell.reset();
        this.lastDwellProgress = 0;
        this.onCursorTelemetry({ normX, normY, snapped: false, label: null, dwellProgress: 0, tabError: null });
        return response;
      }

      if (this.paused || this.controlMode === 'scroll') {
        this.dwell.reset();
        this.lastDwellProgress = 0;
        this.lastTargetId = null;
        this.lastSnappedLabel = null;
        this.onCursorTelemetry({
          normX,
          normY,
          snapped: false,
          label: this.paused
            ? 'Paused — rest mode'
            : autoScroll.active
              ? `Auto-Scroll ${autoScroll.direction === 'up' ? 'Up' : 'Down'} (${autoScroll.speedPxPerSec} px/s)`
              : 'Auto-Scroll — center dead zone',
          dwellProgress: 0,
          edgeScrolling: autoScroll.direction || null,
          tabError: null,
        });
        return { highlight: response, dwell: { progress: 0, shouldClick: false }, click: null };
      }

      const targetId = response.snapped ? response.targetId : null;
      const dwellState = this.dwellEnabled
        ? this.dwell.update(targetId, nowMs)
        : { progress: 0, shouldClick: false, targetId };
      this.lastDwellProgress = Math.max(dwellState.progress, this.lastGestureProgress || 0);
      if (this.dwellEnabled) this.onDwellUpdate(targetId, dwellState.progress, nowMs);
      this.lastTargetId = targetId;
      this.lastSnappedLabel = response.label || null;

      this.onCursorTelemetry({
        normX,
        normY,
        snapped: Boolean(response.snapped),
        label: response.label || null,
        dwellProgress: dwellState.progress,
        edgeScrolling: response.edgeScrolling || null,
        tabError: null,
      });

      if (dwellState.shouldClick) {
        this.lastDwellProgress = 0;
        const clickOut = await this.sendToTab({ type: 'TRIGGER_MAGNET_CLICK' });
        if (clickOut?.response?.clicked) {
          this.onLog(
            'HEAD',
            `DWELL CLICK (${this.dwell.dwellMs}ms) -> <${clickOut.response.tag}> "${clickOut.response.label}"`
          );
          this.onDwellClick(clickOut.response, { source: 'dwell', targetId, nowMs });
        }
        return { highlight: response, dwell: dwellState, click: clickOut?.response };
      }

      return { highlight: response, dwell: dwellState, click: null };
    } catch (err) {
      this.dwell.reset();
      this.lastDwellProgress = 0;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg !== this.lastTabErrorMsg) {
        this.lastTabErrorMsg = msg;
        this.onLog('ERR', `Head cursor paused on this tab: ${msg}`);
      }
      this.onCursorTelemetry({
        normX,
        normY,
        snapped: false,
        label: null,
        dwellProgress: 0,
        tabError: msg,
      });
      return null;
    } finally {
      this.ipcInFlight = false;
    }
  }

  /**
   * Direct simulation hook for deterministic live Chrome E2E tests (without hardware webcam).
   * Runs the exact same calibration, EMA/deadzone filter, IPC stream, and 1.2s dwell-click logic.
   */
  async processSimulatedNose(rawX, rawY, nowMs = Date.now()) {
    const filtered = this.filter.update(rawX, rawY, nowMs);
    this.onFilterSample({
      rawX: filtered.mappedX,
      normX: filtered.normX,
      suppressedByDeadzone: filtered.suppressedByDeadzone,
      faceDetected: true,
    });
    const streamRes = await this.streamPointToPage(filtered.normX, filtered.normY, nowMs);
    return { filtered, streamRes };
  }

  loop() {
    if (!this.running) return;

    const nowPerf = performance.now();
    let didInfer = false;
    let trackPoint = null;
    let safetyHeadPoint = null;
    let gestureScores = null;

    if (
      this.landmarker &&
      this.videoEl &&
      this.videoEl.readyState >= 2 &&
      this.videoEl.videoWidth > 0 &&
      this.videoEl.videoHeight > 0 &&
      this.videoEl.currentTime !== this.lastVideoTime &&
      nowPerf - this.lastInferenceTs >= INFERENCE_INTERVAL_MS
    ) {
      didInfer = true;
      this.lastInferenceTs = nowPerf;
      this.lastVideoTime = this.videoEl.currentTime;
      const videoAspect = this.videoEl.videoWidth / this.videoEl.videoHeight;
      try {
        const result = this.landmarker.detectForVideo(this.videoEl, nowPerf);
        const landmarks = result?.faceLandmarks?.[0];
        const rawCategories = result?.faceBlendshapes?.[0]?.categories || null;
        if (landmarks && rawCategories) {
          gestureScores = readBlendshapeScores(rawCategories);
        }
        if (landmarks) {
          const bio = extractBiometricWellnessCues(landmarks, rawCategories, videoAspect);
          if (bio) this.onBiometricSample(bio);
        }
        safetyHeadPoint = extractForeheadPoint(landmarks);
        if (this.trackingMode === 'pupils') {
          trackPoint =
            extractGazeFeatures(landmarks, gestureScores, {
              aspect: videoAspect,
              baseline: this.pupilNeutral,
              hybridPrecision: this.hybridPrecision,
              flipX: this.flipX,
            }) || extractPupilGazePoint(landmarks, { aspect: videoAspect, blendScores: gestureScores });
        } else if (this.trackingMode === 'nose_bridge') {
          const bridgePt = extractBetweenEyesPoint(landmarks);
          if (bridgePt) {
            trackPoint = this.flipX ? { ...bridgePt, x: 1 - bridgePt.x } : bridgePt;
          }
        } else if (safetyHeadPoint) {
          trackPoint = this.flipX ? { ...safetyHeadPoint, x: 1 - safetyHeadPoint.x } : safetyHeadPoint;
        }
      } catch (err) {
        if (!this.loggedInferenceError) {
          this.loggedInferenceError = true;
          this.onLog('ERR', `FaceLandmarker inference frame error: ${err?.message || err}`);
        }
      }
    }

    // CRITICAL: Only process tracking/verification/calibration when a fresh inference frame ran!
    // Otherwise non-inference rAF frames feed null -> resetting PupilVerifier & flickering the canvas.
    if (didInfer) {
      if (this.pupilVerifier.active) {
        const vRes = this.pupilVerifier.update(trackPoint, Date.now());
        this.drawPreviewOverlay(trackPoint);
        if (vRes.status === 'verified' && vRes.baseline) {
          this.pupilsVerified = true;
          this.pupilNeutral = vRes.baseline.neutral || null;
          this.hasAutoCentered = true;
          this.hasCustomCalibration = true;
          // Preserve a fitted 5-point GazeRegressor (never squeeze it into a tiny box!)
          const nextRange = this.gazeRegressor.isFitted ? { minX: 0, maxX: 1, minY: 0, maxY: 1 } : vRes.baseline.range;
          this.filter.setCalibration(nextRange);
          this.filter.reset();
          this.onSpeakCue('Pupils verified');
          this.onPupilVerification({ active: false, ...vRes });
          this.onStateChange({
            running: true,
            status: 'tracking',
            detail: 'Pupils verified — sub-pixel iris lock active',
            calibration: nextRange,
            pupilBaseline: this.pupilNeutral,
          });
          this.onLog(
            'HEAD',
            `Pupils verified (eyeWidth=${vRes.baseline.eyeWidth.toFixed(3)}) — neutral eye-socket baseline saved.`
          );
        } else {
          this.onPupilVerification({ active: true, ...vRes });
        }
      } else if (this.calibrating) {
        this.updateCalibrationProgress(nowPerf, trackPoint && !trackPoint.blinking ? trackPoint : null);
        this.drawPreviewOverlay(trackPoint);
      } else {
        // Live distance quality hint when in Pupils mode
        if (this.trackingMode === 'pupils' && trackPoint && typeof trackPoint.eyeWidth === 'number') {
          this.onPupilVerification({
            active: false,
            status: this.pupilsVerified ? 'verified' : trackPoint.closeEnough ? 'optimal' : 'too_far',
            eyeWidth: trackPoint.eyeWidth,
            progress: this.pupilsVerified ? 1 : 0,
          });
        }
        // Feed rigid head presence (not eye glances!) to the non-medical safety monitor so looking down doesn't false-trigger
        const suppressCursor = this.onFrameSample(safetyHeadPoint, this.filter.calibration, Date.now()) === true;
        this.drawPreviewOverlay(trackPoint);

        if (trackPoint && !suppressCursor) {
          if (!trackPoint.blinking) {
            this.lastNose = trackPoint;
          }
          if (!this.hasAutoCentered && !trackPoint.blinking) {
            this.recenterOnCurrentNose();
          }

          // Blink Gate (150ms cursor freeze via EAR 159/145 & 386/374) + click gesture freeze
          const nowMs = Date.now();
          const blinkState =
            this.trackingMode === 'pupils'
              ? this.blinkGate.update(
                  { ear: trackPoint.ear, blinking: trackPoint.blinking, blendScores: gestureScores },
                  nowMs
                )
              : { blinking: false, frozen: false };
          let freezeCursor = Boolean(blinkState.frozen);
          if (gestureScores && this.gesture.mode !== 'off') {
            this.processGestureScores(gestureScores, nowMs);
            if (this.gesture.engaged) freezeCursor = true;
          }

          if (!freezeCursor) {
            // Use 5-edge on-page Median calibration model when calibrated (maps every webpage edge accurately!)
            let inputX = trackPoint.x;
            let inputY = trackPoint.y;
            if (this.gazeRegressor.isFitted) {
              const pred = this.gazeRegressor.predict(trackPoint);
              if (pred) {
                inputX = pred.x;
                inputY = pred.y;
              }
            }
            const filtered = this.filter.update(inputX, inputY, nowPerf);
            const ergonomicPt =
              this.trackingMode === 'nose_bridge' && this.controlMode === 'cursor'
                ? applyCenterDeadZone(filtered.normX, filtered.normY, this.deadZoneRadius * 0.5)
                : { x: filtered.normX, y: filtered.normY };
            this.onFilterSample({
              rawX: filtered.mappedX,
              normX: ergonomicPt.x,
              suppressedByDeadzone: filtered.suppressedByDeadzone,
              faceDetected: true,
            });
            if (nowPerf - this.lastSendTs >= STREAM_INTERVAL_MS) {
              this.lastSendTs = nowPerf;
              this.streamPointToPage(ergonomicPt.x, ergonomicPt.y, nowMs);
            }
          } else if (nowPerf - this.lastSendTs >= STREAM_INTERVAL_MS) {
            // Keep cursor frozen at last stable position during 150ms blink gate or gesture hold
            this.lastSendTs = nowPerf;
            this.streamPointToPage(this.filter.committedX, this.filter.committedY, nowMs);
          }
        } else if (!trackPoint) {
          this.onFilterSample({ faceDetected: false });
        }
      }
    } else if (this.calibrating) {
      // Keep calibration countdown timer & step transitions smooth between inference frames
      this.updateCalibrationProgress(nowPerf, null);
    }

    this.rafId = window.requestAnimationFrame(() => this.loop());
  }
}
