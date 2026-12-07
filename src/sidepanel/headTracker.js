// Qolqanat Local MediaPipe Face Landmarker Head-Tracking Controller
// Runs 100% locally inside the MV3 Side Panel using bundled dist/wasm & dist/models/face_landmarker.task.

import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import {
  CALIBRATION_STEPS,
  CalibrationRecorder,
  DEFAULT_CALIBRATION,
  DEFAULT_DWELL_MS,
  DEFAULT_EMA_ALPHA,
  DwellClickTracker,
  GestureClickDetector,
  HeadCursorFilter,
  PupilVerifier,
  TOTAL_CALIBRATION_MS,
  TRACKING_MODES,
  extractForeheadPoint,
  extractPupilGazePoint,
  readBlendshapeScores,
} from './headFilter.js';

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
    onFrameSample = () => {},
    onBeforeVideoPlay = () => {},
    onPermissionNeeded = () => {},
    onFilterSample = () => {},
    onSpeakCue = () => {},
    onCursorTelemetry = () => {},
    onGesture = () => {},
    onPupilVerification = () => {},
  }) {
    this.videoEl = videoEl;
    this.canvasEl = canvasEl;
    this.ctx = canvasEl ? canvasEl.getContext('2d') : null;
    this.sendToTab = sendToTab;
    this.onStateChange = onStateChange;
    this.onCalibrationTick = onCalibrationTick;
    this.onLog = onLog;
    this.onDwellClick = onDwellClick;
    this.onFrameSample = onFrameSample;
    this.onBeforeVideoPlay = onBeforeVideoPlay;
    this.onPermissionNeeded = onPermissionNeeded;
    this.onFilterSample = onFilterSample;
    this.onSpeakCue = onSpeakCue;
    this.onCursorTelemetry = onCursorTelemetry;
    this.onGesture = onGesture;
    this.onPupilVerification = onPupilVerification;
    this.gesture = new GestureClickDetector({ mode: 'blink' });
    this.pupilVerifier = new PupilVerifier();
    this.pupilsVerified = false;
    this.trackingMode = 'pupils'; // 'pupils' (iris gaze) | 'forehead' (rigid frontal lobe)
    this.dwellEnabled = true;
    this.lastGestureProgress = 0;
    this.gestureClickInFlight = false;
    this.sessionToken = 0;

    this.filter = new HeadCursorFilter({
      alpha: DEFAULT_EMA_ALPHA,
      calibration: DEFAULT_CALIBRATION,
    });
    this.filter.setPrecisionMode(true);
    this.dwell = new DwellClickTracker({ dwellMs: DEFAULT_DWELL_MS });
    this.calibrator = new CalibrationRecorder();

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
        this.onLog('SYS', `FaceLandmarker ${delegate} delegate unavailable (${err?.message || err}); trying fallback...`);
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
      this.onLog('ERR', 'Look at the camera first so Qolqanat can lock your face before re-centering.');
      return false;
    }
    const cx = this.lastNose.x;
    const cy = this.lastNose.y;
    // Pupils move within a narrower relative range than full head turns
    const halfSpanX = this.trackingMode === 'pupils' ? 0.095 : 0.115;
    const halfSpanY = this.trackingMode === 'pupils' ? 0.075 : 0.09;
    const range = {
      minX: Math.max(0, cx - halfSpanX),
      maxX: Math.min(1, cx + halfSpanX),
      minY: Math.max(0, cy - halfSpanY),
      maxY: Math.min(1, cy + halfSpanY),
    };
    this.filter.setCalibration(range);
    this.filter.reset();
    this.hasAutoCentered = true;
    this.onLog('SYS', `Cursor centered on your ${this.trackingMode === 'pupils' ? 'pupil gaze' : 'forehead'} (X:${cx.toFixed(2)}, Y:${cy.toFixed(2)}).`);
    return true;
  }

  setTrackingMode(mode) {
    const next = TRACKING_MODES.includes(mode) ? mode : 'pupils';
    if (this.trackingMode === next) return next;
    this.trackingMode = next;
    this.filter.setPrecisionMode(next === 'pupils');
    this.pupilVerifier.stop();
    this.hasAutoCentered = false;
    this.hasCustomCalibration = false;
    this.filter.reset();
    this.onLog('HEAD', `Tracking anchor switched to: ${next === 'pupils' ? 'Pupils (Eye Gaze)' : 'Forehead (Lobe)'}`);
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
          this.onDwellClick(res);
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
          width: { ideal: 960 },
          height: { ideal: 540 },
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
      this.onLog('ERR', 'Turn Camera ON before starting 5-second calibration.');
      return false;
    }
    this.calibrator.reset();
    this.calibrating = true;
    this.calibrationStartTs = performance.now();
    this.lastCalibrationStepId = null;
    this.dwell.reset();
    this.onStateChange({
      running: true,
      status: 'calibrating',
      detail: 'Calibration (5s): Look Center',
    });
    this.onLog('SYS', 'Started 5-second audio-guided head calibration: Center -> Left -> Right -> Up -> Down.');
    return true;
  }

  updateCalibrationProgress(nowPerfMs, nose) {
    const elapsed = nowPerfMs - this.calibrationStartTs;
    if (nose) {
      this.calibrator.addSample(nose.x, nose.y);
    }

    if (elapsed >= TOTAL_CALIBRATION_MS) {
      const range = this.calibrator.computeRange();
      this.calibrating = false;
      this.lastCalibrationStepId = null;
      this.filter.setCalibration(range);
      this.filter.reset();

      this.onSpeakCue('Calibration complete');
      this.onCalibrationTick({ active: false, progress: 1, step: null, range });
      this.onStateChange({
        running: true,
        status: 'tracking',
        detail: 'Calibration complete — full screen reachable',
        calibration: range,
      });
      this.onLog(
        'SYS',
        `Calibration saved (${this.calibrator.sampleCount} samples): X[${range.minX.toFixed(2)}..${range.maxX.toFixed(2)}] Y[${range.minY.toFixed(2)}..${range.maxY.toFixed(2)}]`
      );
      return;
    }

    let acc = 0;
    let currentStep = CALIBRATION_STEPS[CALIBRATION_STEPS.length - 1];
    for (const step of CALIBRATION_STEPS) {
      acc += step.durationMs;
      if (elapsed < acc) {
        currentStep = step;
        break;
      }
    }

    if (currentStep.id !== this.lastCalibrationStepId) {
      this.lastCalibrationStepId = currentStep.id;
      this.onSpeakCue(currentStep.label);
    }

    this.onCalibrationTick({
      active: true,
      progress: Math.min(1, elapsed / TOTAL_CALIBRATION_MS),
      remainingSec: Math.max(0.1, (TOTAL_CALIBRATION_MS - elapsed) / 1000),
      step: currentStep,
    });
  }

  drawPreviewOverlay(nose) {
    if (!this.ctx || !this.canvasEl) return;
    const w = this.canvasEl.width;
    const h = this.canvasEl.height;
    this.ctx.clearRect(0, 0, w, h);

    // Draw effective sensitivity bounding box guide (reflects both calibration and sensitivity slider)
    const { minX, maxX, minY, maxY } = this.filter.calibration;
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    const effHalfW = ((maxX - minX) / 2) / Math.max(0.3, this.filter.sensitivity);
    const effHalfH = ((maxY - minY) / 2) / Math.max(0.3, this.filter.sensitivity);
    const boxLeft = Math.max(0, midX - effHalfW);
    const boxTop = Math.max(0, midY - effHalfH);
    const boxW = Math.min(1 - boxLeft, effHalfW * 2);
    const boxH = Math.min(1 - boxTop, effHalfH * 2);
    this.ctx.strokeStyle = this.calibrating ? 'rgba(250, 204, 21, 0.85)' : 'rgba(44, 230, 245, 0.52)';
    this.ctx.lineWidth = 1.5;
    this.ctx.setLineDash([4, 3]);
    this.ctx.strokeRect(boxLeft * w, boxTop * h, boxW * w, boxH * h);
    this.ctx.setLineDash([]);

    if (!nose) return;

    const accentColor = this.gesture.engaged ? '#E83DFF' : '#2CE6F5';

    // In Pupils mode, draw crisp micro-precision iris rings directly on BOTH pupils!
    if (this.trackingMode === 'pupils' && nose.rightPupil && nose.leftPupil) {
      if (this.pupilVerifier.active) {
        // Subtle close-up face framing oval guide while verifying distance
        this.ctx.strokeStyle = nose.closeEnough ? 'rgba(52, 211, 153, 0.85)' : 'rgba(255, 189, 46, 0.85)';
        this.ctx.lineWidth = 1.6;
        this.ctx.setLineDash([5, 4]);
        this.ctx.beginPath();
        this.ctx.ellipse(w / 2, h / 2, w * 0.24, h * 0.38, 0, 0, Math.PI * 2);
        this.ctx.stroke();
        this.ctx.setLineDash([]);
      }

      for (const pupil of [nose.rightPupil, nose.leftPupil]) {
        const px = pupil.x * w;
        const py = pupil.y * h;
        this.ctx.beginPath();
        this.ctx.arc(px, py, 3.8, 0, Math.PI * 2);
        this.ctx.strokeStyle = accentColor;
        this.ctx.lineWidth = 1.25;
        this.ctx.stroke();

        this.ctx.beginPath();
        this.ctx.arc(px, py, 1.35, 0, Math.PI * 2);
        this.ctx.fillStyle = nose.blinking ? '#FFBD2E' : '#34d399';
        this.ctx.fill();
      }
      return;
    }

    // Forehead mode: draw tracked forehead point with a small crosshair
    const px = nose.x * w;
    const py = nose.y * h;
    this.ctx.strokeStyle = 'rgba(44, 230, 245, 0.85)';
    this.ctx.lineWidth = 1.5;
    this.ctx.beginPath();
    this.ctx.moveTo(px - 11, py);
    this.ctx.lineTo(px + 11, py);
    this.ctx.moveTo(px, py - 11);
    this.ctx.lineTo(px, py + 11);
    this.ctx.stroke();
    this.ctx.beginPath();
    this.ctx.arc(px, py, 4.5, 0, Math.PI * 2);
    this.ctx.fillStyle = this.gesture.engaged ? '#E83DFF' : '#34d399';
    this.ctx.fill();
    this.ctx.lineWidth = 2;
    this.ctx.strokeStyle = '#1c1e33';
    this.ctx.stroke();
  }

  async streamPointToPage(normX, normY, nowMs = Date.now()) {
    if (this.ipcInFlight) return null;
    const token = this.sessionToken;
    this.ipcInFlight = true;

    try {
      const { response } = await this.sendToTab({
        type: 'HIGHLIGHT_NEAREST',
        normX,
        normY,
        dwellProgress: this.dwellEnabled || this.gesture.mode !== 'off' ? this.lastDwellProgress : 0,
        edgeScroll: this.edgeScrollEnabled,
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

      const targetId = response.snapped ? response.targetId : null;
      const dwellState = this.dwellEnabled
        ? this.dwell.update(targetId, nowMs)
        : { progress: 0, shouldClick: false, targetId };
      this.lastDwellProgress = Math.max(dwellState.progress, this.lastGestureProgress || 0);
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
          this.onLog('HEAD', `DWELL CLICK (1.2s) -> <${clickOut.response.tag}> "${clickOut.response.label}"`);
          this.onDwellClick(clickOut.response);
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
    const filtered = this.filter.update(rawX, rawY);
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
      this.lastInferenceTs = nowPerf;
      this.lastVideoTime = this.videoEl.currentTime;
      try {
        const result = this.landmarker.detectForVideo(this.videoEl, nowPerf);
        const landmarks = result?.faceLandmarks?.[0];
        safetyHeadPoint = extractForeheadPoint(landmarks);
        trackPoint =
          this.trackingMode === 'pupils' ? extractPupilGazePoint(landmarks) : safetyHeadPoint;
        if (trackPoint && result?.faceBlendshapes?.[0]?.categories) {
          gestureScores = readBlendshapeScores(result.faceBlendshapes[0].categories);
        }
      } catch (err) {
        if (!this.loggedInferenceError) {
          this.loggedInferenceError = true;
          this.onLog('ERR', `FaceLandmarker inference frame error: ${err?.message || err}`);
        }
      }
    }

    if (this.pupilVerifier.active) {
      const vRes = this.pupilVerifier.update(trackPoint, Date.now());
      this.drawPreviewOverlay(trackPoint);
      if (vRes.status === 'verified' && vRes.baseline) {
        this.pupilsVerified = true;
        this.hasAutoCentered = true;
        this.hasCustomCalibration = true;
        this.filter.setCalibration(vRes.baseline.range);
        this.filter.reset();
        this.onSpeakCue('Pupils verified');
        this.onPupilVerification({ active: false, ...vRes });
        this.onStateChange({
          running: true,
          status: 'tracking',
          detail: 'Pupils verified — precise eye tracking active',
          calibration: vRes.baseline.range,
        });
        this.onLog(
          'HEAD',
          `Pupils verified at close-up (eyeWidth=${vRes.baseline.eyeWidth.toFixed(3)}) — precision baseline locked.`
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

        // Freeze cursor while a click gesture is engaged OR while eyes are blinking in Pupils mode
        let freezeCursor = Boolean(this.trackingMode === 'pupils' && trackPoint.blinking);
        if (gestureScores && this.gesture.mode !== 'off') {
          this.processGestureScores(gestureScores, Date.now());
          if (this.gesture.engaged) freezeCursor = true;
        }

        if (!freezeCursor) {
          const filtered = this.filter.update(trackPoint.x, trackPoint.y);
          this.onFilterSample({
            rawX: filtered.mappedX,
            normX: filtered.normX,
            suppressedByDeadzone: filtered.suppressedByDeadzone,
            faceDetected: true,
          });
          if (nowPerf - this.lastSendTs >= STREAM_INTERVAL_MS) {
            this.lastSendTs = nowPerf;
            this.streamPointToPage(filtered.normX, filtered.normY, Date.now());
          }
        } else if (nowPerf - this.lastSendTs >= STREAM_INTERVAL_MS) {
          // Keep the on-page ring showing gesture progress at the frozen position
          this.lastSendTs = nowPerf;
          this.streamPointToPage(this.filter.committedX, this.filter.committedY, Date.now());
        }
      } else if (!trackPoint) {
        this.onFilterSample({ faceDetected: false });
      }
    }

    this.rafId = window.requestAnimationFrame(() => this.loop());
  }
}
