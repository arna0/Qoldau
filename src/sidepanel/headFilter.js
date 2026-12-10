// Qoldau Head-Tracking Signal Processing Engine (Pure Math — Zero DOM/MediaPipe deps)
// Implements:
// 1. Nose tip + nose bridge extraction (mirrored for natural screen movement)
// 2. 5-second personal range calibration (minX, maxX, minY, maxY -> 0..1)
// 3. Tremor & spasticity filter: Exponential Moving Average (EMA, default alpha=0.15) + deadzone
// 4. 1.2-second dwell-click state machine with post-click cooldown

export const DEFAULT_CALIBRATION = Object.freeze({
  minX: 0.38,
  maxX: 0.62,
  minY: 0.38,
  maxY: 0.62,
});

export const CALIBRATION_STEPS = Object.freeze([
  { id: 'center', label: 'Look Center', arrow: '●', x: 0.5, y: 0.5, durationMs: 1500 },
  { id: 'left', label: 'Look Left Edge', arrow: '←', x: 0.03, y: 0.5, durationMs: 1500 },
  { id: 'right', label: 'Look Right Edge', arrow: '→', x: 0.97, y: 0.5, durationMs: 1500 },
  { id: 'top', label: 'Look Top Edge', arrow: '↑', x: 0.5, y: 0.04, durationMs: 1500 },
  { id: 'bottom', label: 'Look Bottom Edge', arrow: '↓', x: 0.5, y: 0.96, durationMs: 1500 },
]);

export const TOTAL_CALIBRATION_MS = CALIBRATION_STEPS.reduce((sum, s) => sum + s.durationMs, 0);
export const DEFAULT_EMA_ALPHA = 0.15;
export const DEFAULT_UI_ALPHA = 0.11;
export const DEFAULT_ONE_EURO_MIN_CUTOFF = 0.8;
export const DEFAULT_ONE_EURO_BETA = 0.05;
export const DEFAULT_ONE_EURO_D_CUTOFF = 1.0;
export const DEFAULT_BLINK_FREEZE_MS = 150;
export const DEFAULT_HYBRID_HEAD_WEIGHT = 0.65;
export const DEFAULT_HYBRID_IRIS_WEIGHT = 0.35;
export const DEFAULT_MAX_STEP_PER_FRAME = 0.045; // <= ~58px per 33ms frame on 1280px screen (blocks teleports)
export const DEFAULT_MICRO_KNEE = 0.14; // Precision zone radius (~180px) where small eye shifts are refined
export const DEFAULT_MICRO_SCALE = 0.22; // Compresses small ~5px iris shifts to ~25px accurate screen steps
export const DEFAULT_DEADZONE = 0.008;
export const DEFAULT_CENTER_DEADZONE_RADIUS = 0.08;
export const DEFAULT_SCROLL_SPEED = 1.0;
export const DEFAULT_SENSITIVITY = 1.0;
export const DEFAULT_UI_SENSITIVITY = 0.75;
export const DEFAULT_DWELL_MS = 900;
export const DEFAULT_UI_DWELL_MS = 900;
export const DEFAULT_DWELL_COOLDOWN_MS = 1400;
export const CONTROL_MODES = Object.freeze(['cursor', 'scroll']);
export const MIN_CLOSEUP_EYE_WIDTH = 0.036;
export const PUPIL_VERIFY_HOLD_MS = 1200;

export function clamp01(value) {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(0, Math.min(1, value));
}

/**
 * Extracts a stable, horizontally mirrored nose coordinate (0..1) from MediaPipe's
 * 478-point Face Landmarker output (landmark 1 = nose tip, landmark 6 = nose bridge).
 */
export function extractNosePoint(landmarks) {
  if (!Array.isArray(landmarks) || landmarks.length < 7) {
    return null;
  }
  const tip = landmarks[1];
  const bridge = landmarks[6];
  if (!tip || !bridge) return null;

  const rawX = tip.x * 0.65 + bridge.x * 0.35;
  const rawY = tip.y * 0.65 + bridge.y * 0.35;

  // Mirror X so turning the head left moves the cursor left on screen
  return {
    x: clamp01(1 - rawX),
    y: clamp01(rawY),
  };
}

export const TRACKING_MODES = Object.freeze(['pupils', 'nose_bridge', 'forehead']);

/**
 * Computes a sub-pixel iris center by averaging MediaPipe's iris center landmark
 * (468 or 473) with its 4 perimeter landmarks (469..472 or 474..477) whenever all
 * 478 landmarks are populated. Falls back cleanly to the single center landmark
 * for sparse synthetic meshes.
 */
function computeIrisCenterAndRadius(landmarks, centerIdx, ringIndices, aspect = 1) {
  const c = landmarks[centerIdx];
  if (!c) return null;

  let sumX = 0;
  let sumY = 0;
  let validRing = 0;
  const ringPts = [];
  for (const idx of ringIndices) {
    const p = landmarks[idx];
    if (!p) continue;
    const d = Math.hypot((p.x - c.x) * aspect, p.y - c.y);
    // Real MediaPipe iris perimeter points sit ~0.003..0.06 around the iris center
    if (d > 1e-4 && d < 0.09) {
      sumX += p.x;
      sumY += p.y;
      validRing += 1;
      ringPts.push(p);
    }
  }

  if (validRing === 4) {
    const ringMeanX = sumX / 4;
    const ringMeanY = sumY / 4;
    const cx = c.x * 0.5 + ringMeanX * 0.5;
    const cy = c.y * 0.5 + ringMeanY * 0.5;
    let rSum = 0;
    for (const p of ringPts) {
      rSum += Math.hypot((p.x - cx) * aspect, p.y - cy);
    }
    return { x: cx, y: cy, radius: rSum / 4 };
  }

  return { x: c.x, y: c.y, radius: 0 };
}

/**
 * Extracts mirrored eye-gaze coordinates (0..1) directly from MediaPipe's 478-point
 * Face Landmarker iris/pupil landmarks (468..472 = right iris, 473..477 = left iris),
 * normalized in aspect-ratio-corrected space against the bone-anchored eye corners
 * (33/133 and 362/263) + stable lower eyelids (145 & 374).
 *
 * Uses MediaPipe neural eyeBlink blendshapes when provided so looking downward
 * never falsely triggers a blink-freeze.
 */
export function extractPupilGazePoint(landmarks, { aspect = 1, blendScores = null } = {}) {
  if (!Array.isArray(landmarks) || landmarks.length < 474) {
    return extractForeheadPoint(landmarks);
  }
  const safeAspect = Number.isFinite(aspect) && aspect > 0.3 && aspect < 4 ? aspect : 1;

  const irisR = computeIrisCenterAndRadius(landmarks, 468, [469, 470, 471, 472], safeAspect);
  const outerR = landmarks[33];
  const innerR = landmarks[133];
  const upperR = landmarks[159];
  const lowerR = landmarks[145];

  const irisL = computeIrisCenterAndRadius(landmarks, 473, [474, 475, 476, 477], safeAspect);
  const innerL = landmarks[362];
  const outerL = landmarks[263];
  const upperL = landmarks[386];
  const lowerL = landmarks[374];

  if (!irisR || !outerR || !innerR || !upperR || !lowerR || !irisL || !innerL || !outerL || !upperL || !lowerL) {
    return extractForeheadPoint(landmarks);
  }

  const measureEye = (iris, leftCorner, rightCorner, upper, lower) => {
    // Aspect-corrected isotropic coordinates so head roll & vertical distances are geometrically exact
    const vx = (rightCorner.x - leftCorner.x) * safeAspect;
    const vy = rightCorner.y - leftCorner.y;
    const eyeW = Math.hypot(vx, vy);
    const rawEyeW = Math.hypot(rightCorner.x - leftCorner.x, rightCorner.y - leftCorner.y);
    if (eyeW < 1e-4) return null;

    // Horizontal ratio along bone-anchored eye-corner axis (0 = leftCorner, 0.5 = center, 1 = rightCorner)
    const dx = (iris.x - leftCorner.x) * safeAspect;
    const dy = iris.y - leftCorner.y;
    const relX = (dx * vx + dy * vy) / (eyeW * eyeW);

    // Vertical offset perpendicular to eye-corner baseline (immune to upper eyelid droop)
    const midX = ((leftCorner.x + rightCorner.x) / 2) * safeAspect;
    const midY = (leftCorner.y + rightCorner.y) / 2;
    const nx = -vy / eyeW;
    const ny = vx / eyeW; // points downward (+y) when vx > 0
    const perpCorner = ((iris.x * safeAspect - midX) * nx + (iris.y - midY) * ny) / eyeW;

    // Secondary vertical anchor against the lower eyelid (barely moves during gaze or blink)
    const lowerPerp = ((lower.x * safeAspect - midX) * nx + (lower.y - midY) * ny) / eyeW;
    const irisAboveLower = lowerPerp - perpCorner; // shrinks when looking down, grows when looking up
    const relYCorner = 0.5 + perpCorner * 3.0;
    const relYLower = 0.5 + (0.14 - irisAboveLower) * 2.4;
    const relY = lowerPerp > 0.04 ? relYCorner * 0.65 + relYLower * 0.35 : relYCorner;

    const eyeH = Math.hypot((lower.x - upper.x) * safeAspect, lower.y - upper.y);
    const ear = eyeH / eyeW;

    return { relX, relY, ear, eyeW: rawEyeW, isoEyeW: eyeW, irisRadius: iris.radius };
  };

  const right = measureEye(irisR, outerR, innerR, upperR, lowerR);
  const left = measureEye(irisL, innerL, outerL, upperL, lowerL);
  if (!right || !left) {
    return extractForeheadPoint(landmarks);
  }

  const avgRelX = (right.relX + left.relX) / 2;
  const avgRelY = (right.relY + left.relY) / 2;
  const ear = (right.ear + left.ear) / 2;
  const eyeWidth = (right.eyeW + left.eyeW) / 2;
  const irisRadius = (right.irisRadius + left.irisRadius) / 2;

  // Prefer neural MediaPipe blink blendshapes when available so looking DOWN never falsely freezes gaze!
  const hasNeuralBlink =
    blendScores && typeof blendScores.blinkL === 'number' && typeof blendScores.blinkR === 'number';
  const blinking = hasNeuralBlink ? blendScores.blinkL > 0.62 && blendScores.blinkR > 0.62 : ear < 0.14;

  // Mirror X so looking toward the left of the screen moves the cursor left
  const pureGazeX = clamp01(1 - avgRelX);
  const pureGazeY = clamp01(avgRelY);

  // Legacy composite x/y (kept for backwards compatibility when extractPupilGazePoint is called standalone)
  const head = extractForeheadPoint(landmarks) || { x: 0.5, y: 0.5 };
  const x = clamp01(pureGazeX * 0.85 + head.x * 0.15);
  const y = clamp01(pureGazeY * 0.85 + head.y * 0.15);

  return {
    x,
    y,
    pureGazeX,
    pureGazeY,
    blinking,
    ear,
    eyeWidth,
    irisRadius,
    closeEnough: eyeWidth >= MIN_CLOSEUP_EYE_WIDTH,
    rightPupil: { x: clamp01(1 - irisR.x), y: clamp01(irisR.y) },
    leftPupil: { x: clamp01(1 - irisL.x), y: clamp01(irisL.y) },
    rightCorners: [
      { x: clamp01(1 - outerR.x), y: clamp01(outerR.y) },
      { x: clamp01(1 - innerR.x), y: clamp01(innerR.y) },
    ],
    leftCorners: [
      { x: clamp01(1 - innerL.x), y: clamp01(innerL.y) },
      { x: clamp01(1 - outerL.x), y: clamp01(outerL.y) },
    ],
  };
}

/**
 * Guides the user to position their eyes clearly in the webcam, verifies crisp sub-pixel
 * pupil lock without resetting on single dropped frames or quick blinks, and captures
 * their personal neutral eye-socket baseline (subtracting anatomical resting offset).
 */
export class PupilVerifier {
  constructor({ minEyeWidth = MIN_CLOSEUP_EYE_WIDTH, holdMs = PUPIL_VERIFY_HOLD_MS } = {}) {
    this.minEyeWidth = minEyeWidth;
    this.holdMs = holdMs;
    this.reset();
  }

  reset() {
    this.active = false;
    this.holdStartTs = 0;
    this.lastGoodTs = 0;
    this.samplesX = [];
    this.samplesY = [];
    this.eyeWidths = [];
    this.neutralSamples = [];
  }

  start() {
    this.reset();
    this.active = true;
  }

  stop() {
    this.active = false;
  }

  update(pupilPoint, nowMs = Date.now()) {
    if (!this.active) {
      return { status: 'idle', progress: 0, message: '' };
    }
    const GRACE_MS = 350;
    if (!pupilPoint || typeof pupilPoint.eyeWidth !== 'number' || pupilPoint.eyeWidth <= 0) {
      if (this.holdStartTs && nowMs - this.lastGoodTs <= GRACE_MS) {
        const progress = Math.min(0.95, Math.max(0, (nowMs - this.holdStartTs) / this.holdMs));
        return {
          status: 'holding',
          progress,
          eyeWidth: this.eyeWidths.length ? this.eyeWidths[this.eyeWidths.length - 1] : 0,
          message: 'Keep looking straight ahead...',
        };
      }
      this.holdStartTs = 0;
      this.samplesX = [];
      this.samplesY = [];
      this.eyeWidths = [];
      this.neutralSamples = [];
      return {
        status: 'no_face',
        progress: 0,
        eyeWidth: 0,
        message: 'Look toward the camera so both eyes are clearly visible',
      };
    }
    if (pupilPoint.blinking) {
      // Do NOT reset progress on a natural blink — simply pause sample collection!
      return {
        status: 'blinking',
        progress: this.holdStartTs ? Math.min(0.95, (nowMs - this.holdStartTs) / this.holdMs) : 0,
        eyeWidth: pupilPoint.eyeWidth,
        message: 'Keep eyes open and look straight at the center',
      };
    }
    if (pupilPoint.eyeWidth < this.minEyeWidth) {
      // Allow tiny momentary distance fluctuation if already holding
      if (this.holdStartTs && pupilPoint.eyeWidth >= this.minEyeWidth * 0.88 && nowMs - this.lastGoodTs <= GRACE_MS) {
        const progress = Math.min(0.95, Math.max(0, (nowMs - this.holdStartTs) / this.holdMs));
        return {
          status: 'holding',
          progress,
          eyeWidth: pupilPoint.eyeWidth,
          message: 'Almost locked — hold steady...',
        };
      }
      this.holdStartTs = 0;
      this.samplesX = [];
      this.samplesY = [];
      this.eyeWidths = [];
      this.neutralSamples = [];
      const pctClose = Math.min(99, Math.round((pupilPoint.eyeWidth / this.minEyeWidth) * 100));
      return {
        status: 'too_far',
        progress: Math.min(0.35, (pctClose / 100) * 0.35),
        eyeWidth: pupilPoint.eyeWidth,
        message: `Move a little closer to the camera (${pctClose}% — aim for 100%)`,
      };
    }

    if (!this.holdStartTs) {
      this.holdStartTs = nowMs;
    }
    this.lastGoodTs = nowMs;
    this.samplesX.push(pupilPoint.x);
    this.samplesY.push(pupilPoint.y);
    this.eyeWidths.push(pupilPoint.eyeWidth);
    this.neutralSamples.push({
      pupilOffsetX: Number(pupilPoint.pupilOffsetX) || 0,
      pupilOffsetY: Number(pupilPoint.pupilOffsetY) || 0,
      eyeLookX: Number(pupilPoint.eyeLookX) || 0,
      eyeLookY: Number(pupilPoint.eyeLookY) || 0,
      yaw: Number(pupilPoint.yaw) || 0,
      pitch: Number(pupilPoint.pitch) || 0,
    });

    const elapsed = Math.max(0, nowMs - this.holdStartTs);
    const progress = Math.min(1, elapsed / this.holdMs);

    if (progress >= 1 && this.samplesX.length >= 3) {
      const median = (arr) => {
        const s = [...arr].sort((a, b) => a - b);
        return s[Math.floor(s.length / 2)];
      };
      const midX = median(this.samplesX);
      const midY = median(this.samplesY);
      const avgEyeW = this.eyeWidths.reduce((a, b) => a + b, 0) / this.eyeWidths.length;

      const neutral = {
        pupilOffsetX: median(this.neutralSamples.map((s) => s.pupilOffsetX)),
        pupilOffsetY: median(this.neutralSamples.map((s) => s.pupilOffsetY)),
        eyeLookX: median(this.neutralSamples.map((s) => s.eyeLookX)),
        eyeLookY: median(this.neutralSamples.map((s) => s.eyeLookY)),
        yaw: median(this.neutralSamples.map((s) => s.yaw)),
        pitch: median(this.neutralSamples.map((s) => s.pitch)),
      };

      // Comfortable range centered on verified resting gaze (used only when 5-point GazeRegressor isn't fitted)
      const halfSpanX = 0.14;
      const halfSpanY = 0.11;
      const range = {
        minX: clamp01(midX - halfSpanX),
        maxX: clamp01(midX + halfSpanX),
        minY: clamp01(midY - halfSpanY),
        maxY: clamp01(midY + halfSpanY),
      };
      this.active = false;
      return {
        status: 'verified',
        progress: 1,
        eyeWidth: avgEyeW,
        message: 'Pupils verified! Now tap Calibrate Gaze (5 Dots) on any webpage for pinpoint aim.',
        baseline: { x: midX, y: midY, eyeWidth: avgEyeW, range, neutral },
      };
    }

    return {
      status: 'holding',
      progress,
      eyeWidth: pupilPoint.eyeWidth,
      message: 'Locked on both pupils! Hold steady...',
    };
  }
}

/**
 * Extracts a rigid, ultra-stable point on the lower-center FOREHEAD (frontal lobe,
 * just above between the eyes/eyebrows) from MediaPipe's 478-point Face Landmarker.
 *
 * Blends 4 skull-anchored landmarks:
 * - 151 (frontal lobe / lower-center forehead, 50%)
 * - 9   (mid-brow ridge right above glabella, 30%)
 * - midpoint of 107 & 336 (symmetric inner-upper brow bone, 20%)
 *
 * Sitting slightly higher on the frontal bone eliminates BOTH jaw/mouth drift AND
 * eyelid/blink pull while cutting per-frame landmark variance.
 */
export function extractForeheadPoint(landmarks) {
  if (!Array.isArray(landmarks) || landmarks.length < 337) {
    return extractBetweenEyesPoint(landmarks);
  }
  const forehead = landmarks[151];
  const browCenter = landmarks[9];
  const browR = landmarks[107];
  const browL = landmarks[336];
  if (!forehead || !browCenter || !browR || !browL) {
    return extractBetweenEyesPoint(landmarks);
  }

  const browMidX = (browR.x + browL.x) / 2;
  const browMidY = (browR.y + browL.y) / 2;
  const rawX = forehead.x * 0.5 + browCenter.x * 0.3 + browMidX * 0.2;
  const rawY = forehead.y * 0.5 + browCenter.y * 0.3 + browMidY * 0.2;

  return {
    x: clamp01(1 - rawX),
    y: clamp01(rawY),
  };
}

/**
 * Extracts the stable point BETWEEN THE EYES (glabella / top of the nose bridge),
 * horizontally mirrored, from MediaPipe's 478-point Face Landmarker output.
 *
 * Blends landmark 168 (mid-point between the eyes) with the midpoint of the two inner
 * eye corners (133 + 362). This point is unaffected by mouth/jaw movement (talking,
 * opening the mouth for a click gesture) and much less noisy than the nose tip, so the
 * head cursor is noticeably more precise.
 */
export function extractBetweenEyesPoint(landmarks) {
  if (!Array.isArray(landmarks) || landmarks.length < 363) {
    // Older/partial meshes: fall back to the nose bridge blend
    return extractNosePoint(landmarks);
  }
  const glabella = landmarks[168];
  const innerR = landmarks[133];
  const innerL = landmarks[362];
  if (!glabella || !innerR || !innerL) return extractNosePoint(landmarks);

  const eyesMidX = (innerR.x + innerL.x) / 2;
  const eyesMidY = (innerR.y + innerL.y) / 2;
  const rawX = glabella.x * 0.5 + eyesMidX * 0.5;
  const rawY = glabella.y * 0.5 + eyesMidY * 0.5;

  return {
    x: clamp01(1 - rawX),
    y: clamp01(rawY),
  };
}

/**
 * Reads a MediaPipe blendshape category list into a compact score map.
 */
export function readBlendshapeScores(categories) {
  const out = {
    blinkL: 0,
    blinkR: 0,
    jawOpen: 0,
    smile: 0,
    lookOutL: 0,
    lookInL: 0,
    lookOutR: 0,
    lookInR: 0,
    lookUpL: 0,
    lookUpR: 0,
    lookDownL: 0,
    lookDownR: 0,
  };
  if (!Array.isArray(categories)) return out;
  let smileL = 0;
  let smileR = 0;
  for (const c of categories) {
    switch (c?.categoryName) {
      case 'eyeBlinkLeft':
        out.blinkL = c.score;
        break;
      case 'eyeBlinkRight':
        out.blinkR = c.score;
        break;
      case 'jawOpen':
        out.jawOpen = c.score;
        break;
      case 'mouthSmileLeft':
        smileL = c.score;
        break;
      case 'mouthSmileRight':
        smileR = c.score;
        break;
      case 'eyeLookOutLeft':
        out.lookOutL = c.score;
        break;
      case 'eyeLookInLeft':
        out.lookInL = c.score;
        break;
      case 'eyeLookOutRight':
        out.lookOutR = c.score;
        break;
      case 'eyeLookInRight':
        out.lookInR = c.score;
        break;
      case 'eyeLookUpLeft':
        out.lookUpL = c.score;
        break;
      case 'eyeLookUpRight':
        out.lookUpR = c.score;
        break;
      case 'eyeLookDownLeft':
        out.lookDownL = c.score;
        break;
      case 'eyeLookDownRight':
        out.lookDownR = c.score;
        break;
      default:
        break;
    }
  }
  out.smile = (smileL + smileR) / 2;
  return out;
}

/**
 * Extracts a translation-invariant Gaze Feature Vector measuring WHERE YOU ARE LOOKING
 * (3D eye rotation blendshapes + 3D head yaw/pitch angles + pupil-in-socket offsets),
 * NOT where your eye happens to sit in the webcam frame.
 *
 * Sign convention:
 *   negative X = looking toward LEFT of screen,  positive X = looking toward RIGHT of screen
 *   negative Y = looking toward TOP of screen,   positive Y = looking toward BOTTOM of screen
 */
/**
 * Computes Eye Aspect Ratio (EAR) from MediaPipe eyelid landmarks:
 *   Right/Left vertical pairs: (159, 145) and (386, 374)
 *   Eye corner horizontal pairs: (33, 133) and (362, 263)
 */
export function computeEyeAspectRatio(landmarks, aspect = 1) {
  if (!Array.isArray(landmarks) || landmarks.length < 387) return null;
  const safeAspect = Number.isFinite(aspect) && aspect > 0.3 && aspect < 4 ? aspect : 1;
  const outerR = landmarks[33];
  const innerR = landmarks[133];
  const upperR = landmarks[159];
  const lowerR = landmarks[145];
  const innerL = landmarks[362];
  const outerL = landmarks[263];
  const upperL = landmarks[386];
  const lowerL = landmarks[374];
  if (!outerR || !innerR || !upperR || !lowerR || !innerL || !outerL || !upperL || !lowerL) {
    return null;
  }
  const wR = Math.hypot((innerR.x - outerR.x) * safeAspect, innerR.y - outerR.y);
  const hR = Math.hypot((lowerR.x - upperR.x) * safeAspect, lowerR.y - upperR.y);
  const wL = Math.hypot((outerL.x - innerL.x) * safeAspect, outerL.y - innerL.y);
  const hL = Math.hypot((lowerL.x - upperL.x) * safeAspect, lowerL.y - upperL.y);
  if (wR < 1e-4 || wL < 1e-4) return null;
  const earR = hR / wR;
  const earL = hL / wL;
  return { ear: (earR + earL) / 2, earR, earL };
}

/**
 * Blink Gate: monitors Eye Aspect Ratio (159/145 & 386/374) and neural blink scores.
 * When a blink is detected, freezes cursor updates for 150ms (configurable) so eyelid
 * closure and re-opening never cause the cursor to jump downward.
 */
export class BlinkGate {
  constructor({ freezeMs = DEFAULT_BLINK_FREEZE_MS, earThreshold = 0.14, blendThreshold = 0.62 } = {}) {
    this.freezeMs = Math.max(50, Math.min(600, Number(freezeMs) || DEFAULT_BLINK_FREEZE_MS));
    this.earThreshold = earThreshold;
    this.blendThreshold = blendThreshold;
    this.reset();
  }

  reset() {
    this.freezeUntilMs = 0;
    this.lastBlinkMs = 0;
  }

  update({ ear = null, blinking = false, blendScores = null } = {}, nowMs = Date.now()) {
    const hasNeural = blendScores && typeof blendScores.blinkL === 'number' && typeof blendScores.blinkR === 'number';
    const neuralBlink =
      hasNeural && blendScores.blinkL > this.blendThreshold && blendScores.blinkR > this.blendThreshold;
    const earBlink = typeof ear === 'number' && Number.isFinite(ear) && ear < this.earThreshold;
    // When neural blink scores are available and clearly open (<0.35), only extreme EAR (<0.09)
    // triggers so glancing downward doesn't false-freeze; without neural scores, EAR < threshold triggers directly.
    const detected = Boolean(
      blinking ||
      neuralBlink ||
      (hasNeural ? earBlink && (ear < 0.09 || Math.min(blendScores.blinkL, blendScores.blinkR) > 0.35) : earBlink)
    );

    if (detected) {
      this.lastBlinkMs = nowMs;
      this.freezeUntilMs = Math.max(this.freezeUntilMs, nowMs + this.freezeMs);
    }

    const frozen = nowMs < this.freezeUntilMs;
    return {
      blinking: detected,
      frozen,
      remainingFreezeMs: frozen ? Math.max(0, this.freezeUntilMs - nowMs) : 0,
    };
  }
}

/**
 * One Euro Filter (Casiez et al., CHI 2012) for 1D signals.
 * Smooths out high-frequency fixation jitter (low minCutoff=0.8) while dynamically
 * raising the cutoff frequency on fast intentional eye saccades (beta=0.05).
 */
export class OneEuroFilter1D {
  constructor({
    minCutoff = DEFAULT_ONE_EURO_MIN_CUTOFF,
    beta = DEFAULT_ONE_EURO_BETA,
    dCutoff = DEFAULT_ONE_EURO_D_CUTOFF,
  } = {}) {
    this.minCutoff = Math.max(0.05, Number(minCutoff) || DEFAULT_ONE_EURO_MIN_CUTOFF);
    this.beta = Math.max(0, Number.isFinite(Number(beta)) ? Number(beta) : DEFAULT_ONE_EURO_BETA);
    this.dCutoff = Math.max(0.1, Number(dCutoff) || DEFAULT_ONE_EURO_D_CUTOFF);
    this.reset();
  }

  reset() {
    this.xPrev = null;
    this.dxPrev = 0;
    this.lastTimeMs = null;
  }

  setParams({ minCutoff, beta, dCutoff } = {}) {
    if (Number.isFinite(Number(minCutoff)) && Number(minCutoff) > 0) {
      this.minCutoff = Math.max(0.05, Number(minCutoff));
    }
    if (Number.isFinite(Number(beta)) && Number(beta) >= 0) {
      this.beta = Number(beta);
    }
    if (Number.isFinite(Number(dCutoff)) && Number(dCutoff) > 0) {
      this.dCutoff = Math.max(0.1, Number(dCutoff));
    }
  }

  static smoothingFactor(dtSec, cutoffHz) {
    const tau = 1 / (2 * Math.PI * Math.max(1e-4, cutoffHz));
    return 1 / (1 + tau / dtSec);
  }

  filter(x, nowMs = null) {
    if (this.xPrev === null) {
      this.xPrev = x;
      this.dxPrev = 0;
      this.lastTimeMs = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : null;
      return x;
    }

    let dtSec = 1 / 30;
    if (typeof nowMs === 'number' && Number.isFinite(nowMs) && this.lastTimeMs !== null) {
      const rawDt = (nowMs - this.lastTimeMs) / 1000;
      if (rawDt > 0) {
        dtSec = Math.max(0.004, Math.min(0.25, rawDt));
      }
      this.lastTimeMs = nowMs;
    } else if (typeof nowMs === 'number' && Number.isFinite(nowMs)) {
      this.lastTimeMs = nowMs;
    }

    const dx = (x - this.xPrev) / dtSec;
    const alphaD = OneEuroFilter1D.smoothingFactor(dtSec, this.dCutoff);
    const dxHat = alphaD * dx + (1 - alphaD) * this.dxPrev;

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const alpha = OneEuroFilter1D.smoothingFactor(dtSec, cutoff);
    const xHat = alpha * x + (1 - alpha) * this.xPrev;

    this.xPrev = xHat;
    this.dxPrev = dxHat;
    return xHat;
  }
}

export function extractGazeFeatures(
  landmarks,
  blendScores = null,
  { aspect = 1, baseline = null, hybridPrecision = true, flipX = false } = {}
) {
  if (!Array.isArray(landmarks) || landmarks.length < 455) return null;

  const safeAspect = Number.isFinite(aspect) && aspect > 0.3 && aspect < 4 ? aspect : 1;
  const xSign = flipX ? -1 : 1;
  const nose = landmarks[1];
  const cheekR = landmarks[234];
  const cheekL = landmarks[454];
  const topHead = landmarks[10];
  const chin = landmarks[152];
  if (!nose || !cheekR || !cheekL || !topHead || !chin) return null;

  // 1. 3D Head Yaw & Pitch + Mirrored Head Position (both share exact same sign so moving OR turning head
  //    ALWAYS moves the cursor WITH your head — never reversed by camera perspective!)
  const faceW = Math.max(0.04, Math.hypot((cheekL.x - cheekR.x) * safeAspect, cheekL.y - cheekR.y));
  const faceH = Math.max(0.05, Math.hypot((chin.x - topHead.x) * safeAspect, chin.y - topHead.y));
  const midCheekX = (cheekR.x + cheekL.x) / 2;
  const midCheekY = (cheekR.y + cheekL.y) / 2;

  // Looking LEFT turns nose toward +x in unmirrored camera frame -> negate so LEFT is negative, RIGHT is positive
  const yaw = -(((nose.x - midCheekX) * safeAspect) / faceW);
  // Tilting head DOWN drops nose below cheek/ear midpoint -> positive = DOWN
  const pitch = (nose.y - midCheekY) / faceH;

  // Mirrored head position centered at 0 (moving head LEFT -> negative, RIGHT -> positive; UP -> negative, DOWN -> positive)
  const headPt = extractForeheadPoint(landmarks) || { x: clamp01(1 - nose.x), y: clamp01(nose.y) };
  const headPosX = headPt.x - 0.5;
  const headPosY = headPt.y - 0.5;

  // 2. Neural Eye-Gaze Blendshapes from MediaPipe FaceLandmarker (super smooth 3D eyeball rotation)
  const b = blendScores || {};
  const eyeLookX = ((b.lookOutR || 0) + (b.lookInL || 0) - ((b.lookInR || 0) + (b.lookOutL || 0))) / 2;
  const eyeLookY = ((b.lookDownL || 0) + (b.lookDownR || 0) - ((b.lookUpL || 0) + (b.lookUpR || 0))) / 2;

  // 3. Normalized Iris Position Relative to Eye Corners (33, 133, 468 & 362, 263, 473) averaged across both eyes
  const pupil = extractPupilGazePoint(landmarks, { aspect: safeAspect, blendScores });
  const earInfo = computeEyeAspectRatio(landmarks, safeAspect);
  const ear = earInfo ? earInfo.ear : (pupil?.ear ?? 0.3);
  const rawPupilOffsetX = pupil ? (typeof pupil.pureGazeX === 'number' ? pupil.pureGazeX : pupil.x) - 0.5 : 0;
  const rawPupilOffsetY = pupil ? (typeof pupil.pureGazeY === 'number' ? pupil.pureGazeY : pupil.y) - 0.5 : 0;

  // Subtract verified personal neutral eye-socket resting offset (when available)
  const base = baseline || {};
  const pupilOffsetX = rawPupilOffsetX - (Number(base.pupilOffsetX) || 0);
  const pupilOffsetY = rawPupilOffsetY - (Number(base.pupilOffsetY) || 0);
  const relEyeLookX = eyeLookX - (Number(base.eyeLookX) || 0);
  const relEyeLookY = eyeLookY - (Number(base.eyeLookY) || 0);
  const relYaw = yaw - (Number(base.yaw) || 0);
  const relPitch = pitch - (Number(base.pitch) || 0);
  const relHeadPosX = headPosX - (Number(base.headPosX) || 0);
  const relHeadPosY = headPosY - (Number(base.headPosY) || 0);

  const hasNeuralBlink = typeof b.blinkL === 'number' && typeof b.blinkR === 'number' && blendScores !== null;
  const blinking = hasNeuralBlink ? b.blinkL > 0.62 && b.blinkR > 0.62 : Boolean(pupil?.blinking || ear < 0.14);

  // Hybrid Precision Mode: 65% Head (head movement + head turn) / 35% Normalized Dual-Eye Iris
  // Pure Iris Mode (toggle off): primarily iris + neural eyeLook
  const headSignalX = xSign * (relHeadPosX * 0.85 + relYaw * 0.95);
  const headSignalY = relHeadPosY * 0.85 + relPitch * 1.1;
  const irisSignalX = xSign * (pupilOffsetX * 1.45 + relEyeLookX * 0.75);
  const irisSignalY = pupilOffsetY * 1.45 + relEyeLookY * 0.75;

  const headPoseX = clamp01(0.5 + headSignalX);
  const headPoseY = clamp01(0.5 + headSignalY);
  const irisGazeX = clamp01(0.5 + irisSignalX);
  const irisGazeY = clamp01(0.5 + irisSignalY);

  // Unclamped continuous gaze coordinates used by 5-edge calibration (prevents edge saturation!)
  const rawGazeX = hybridPrecision
    ? 0.5 + headSignalX * DEFAULT_HYBRID_HEAD_WEIGHT + irisSignalX * DEFAULT_HYBRID_IRIS_WEIGHT
    : 0.5 + irisSignalX * 0.85 + headSignalX * 0.15;
  const rawGazeY = hybridPrecision
    ? 0.5 + headSignalY * DEFAULT_HYBRID_HEAD_WEIGHT + irisSignalY * DEFAULT_HYBRID_IRIS_WEIGHT
    : 0.5 + irisSignalY * 0.85 + headSignalY * 0.15;

  const estX = hybridPrecision
    ? clamp01(headPoseX * DEFAULT_HYBRID_HEAD_WEIGHT + irisGazeX * DEFAULT_HYBRID_IRIS_WEIGHT)
    : clamp01(rawGazeX);
  const estY = hybridPrecision
    ? clamp01(headPoseY * DEFAULT_HYBRID_HEAD_WEIGHT + irisGazeY * DEFAULT_HYBRID_IRIS_WEIGHT)
    : clamp01(rawGazeY);

  // Feature vector respects Hybrid Precision toggle (pure iris mode zeros head yaw/pitch terms)
  const vector = hybridPrecision
    ? [1, xSign * eyeLookX, eyeLookY, xSign * yaw, pitch, xSign * rawPupilOffsetX, rawPupilOffsetY]
    : [1, xSign * eyeLookX, eyeLookY, 0, 0, xSign * rawPupilOffsetX, rawPupilOffsetY];

  return {
    x: estX,
    y: estY,
    rawGazeX,
    rawGazeY,
    yaw,
    pitch,
    headPosX,
    headPosY,
    eyeLookX,
    eyeLookY,
    pupilOffsetX: rawPupilOffsetX,
    pupilOffsetY: rawPupilOffsetY,
    headPoseX,
    headPoseY,
    irisGazeX,
    irisGazeY,
    hybridPrecision: Boolean(hybridPrecision),
    ear,
    blinking,
    eyeWidth: pupil?.eyeWidth ?? 0,
    irisRadius: pupil?.irisRadius ?? 0,
    closeEnough: Boolean(pupil?.closeEnough),
    rightPupil: pupil?.rightPupil || null,
    leftPupil: pupil?.leftPupil || null,
    rightCorners: pupil?.rightCorners || null,
    leftCorners: pupil?.leftCorners || null,
    vector,
  };
}

function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) {
      if (Math.abs(M[row][col]) > Math.abs(M[pivot][col])) pivot = row;
    }
    if (Math.abs(M[pivot][col]) < 1e-10) return null;
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }
    const diag = M[col][col];
    for (let j = col; j <= n; j += 1) M[col][j] /= diag;
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = M[row][col];
      for (let j = col; j <= n; j += 1) M[row][j] -= factor * M[col][j];
    }
  }
  return M.map((row) => row[n]);
}

function medianOf(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export const GAZE_MODEL_VERSION = 2;

/**
 * Maps calibrated gaze onto the visible webpage viewport (0..1, 0..1).
 *
 * Primary mode ('edge5'): Piecewise 5-Edge Median Mapper fitted on the 5 webpage edges
 * (Center, Left Edge, Right Edge, Top Edge, Bottom Edge — 1.5s each). Uses the exact median
 * sample per edge to ignore outliers, compensates for asymmetric Side Panel & top-bezel
 * offsets, and automatically locks the exact direction so head movement is NEVER reversed!
 *
 * Also supports general 7-D Ridge Regression for backward compatibility.
 */
export class GazeRegressor {
  constructor({ lambda = 0.02 } = {}) {
    this.lambda = lambda;
    this.mode = null; // 'edge5' | 'ridge'
    this.edgeModel = null;
    this.weightsX = null;
    this.weightsY = null;
    this.samples = [];
    this.pointBuckets = new Map();
    this.edgeBuckets = new Map();
    this.pointMedians = [];
  }

  reset() {
    this.samples = [];
    this.pointBuckets = new Map();
    this.edgeBuckets = new Map();
    this.pointMedians = [];
  }

  clearModel() {
    this.mode = null;
    this.edgeModel = null;
    this.weightsX = null;
    this.weightsY = null;
    this.samples = [];
    this.pointBuckets = new Map();
    this.edgeBuckets = new Map();
    this.pointMedians = [];
  }

  get isFitted() {
    return (
      (this.mode === 'edge5' && Boolean(this.edgeModel)) ||
      (Array.isArray(this.weightsX) && Array.isArray(this.weightsY))
    );
  }

  addSample(featureVec, targetX, targetY) {
    if (!Array.isArray(featureVec) || featureVec.length !== 7) return;
    if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) return;
    this.samples.push({ f: [...featureVec], tx: clamp01(targetX), ty: clamp01(targetY) });
  }

  /**
   * Records a scalar (gazeX, gazeY) sample for one of the 5 webpage edge calibration dots
   * ('center', 'left', 'right', 'top', 'bottom'). Exact per-edge medians are computed on fit().
   */
  addEdgeSample(pointId, gazeX, gazeY, targetX, targetY) {
    if (!pointId || !Number.isFinite(gazeX) || !Number.isFinite(gazeY)) return;
    if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) return;
    if (!this.edgeBuckets.has(pointId)) {
      this.edgeBuckets.set(pointId, {
        id: pointId,
        tx: clamp01(targetX),
        ty: clamp01(targetY),
        xs: [],
        ys: [],
      });
    }
    const b = this.edgeBuckets.get(pointId);
    b.xs.push(gazeX);
    b.ys.push(gazeY);
  }

  /**
   * Records a sample belonging to one of the 5 named calibration points.
   * During fit(), each point is reduced to its exact coordinate-wise MEDIAN vector so outliers are ignored.
   */
  addPointSample(pointId, featureVec, targetX, targetY) {
    if (!pointId || !Array.isArray(featureVec) || featureVec.length !== 7) return;
    if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) return;
    this.addSample(featureVec, targetX, targetY);
    if (!this.pointBuckets.has(pointId)) {
      this.pointBuckets.set(pointId, {
        id: pointId,
        tx: clamp01(targetX),
        ty: clamp01(targetY),
        vectors: [],
      });
    }
    this.pointBuckets.get(pointId).vectors.push([...featureVec]);
  }

  computePointMedians() {
    const out = [];
    for (const bucket of this.pointBuckets.values()) {
      if (!bucket.vectors.length) continue;
      const medVec = [];
      for (let i = 0; i < 7; i += 1) {
        medVec.push(medianOf(bucket.vectors.map((v) => v[i])));
      }
      out.push({ id: bucket.id, f: medVec, tx: bucket.tx, ty: bucket.ty, count: bucket.vectors.length });
    }
    return out;
  }

  fitEdge5() {
    const req = ['center', 'left', 'right', 'top', 'bottom'];
    if (!req.every((id) => this.edgeBuckets.has(id) && this.edgeBuckets.get(id).xs.length >= 1)) {
      return false;
    }
    const med = {};
    this.pointMedians = [];
    for (const id of req) {
      const b = this.edgeBuckets.get(id);
      const mx = medianOf(b.xs);
      const my = medianOf(b.ys);
      med[id] = { x: mx, y: my, tx: b.tx, ty: b.ty, count: b.xs.length };
      this.pointMedians.push({ id, x: mx, y: my, tx: b.tx, ty: b.ty, count: b.xs.length });
    }

    const cx = med.center.x;
    const cy = med.center.y;
    const totalDx = med.right.x - med.left.x;
    const totalDy = med.bottom.y - med.top.y;

    // Preserve learned sign automatically (even if a user has a hardware-mirrored webcam!),
    // while enforcing a safe minimum span so division never explodes.
    const xDir = Math.abs(totalDx) >= 0.015 ? Math.sign(totalDx) : 1;
    const yDir = Math.abs(totalDy) >= 0.015 ? Math.sign(totalDy) : 1;
    const MIN_HALF_SPAN = 0.035;

    const rawLeftSpan = (cx - med.left.x) * xDir;
    const rawRightSpan = (med.right.x - cx) * xDir;
    const fallbackX = Math.max(MIN_HALF_SPAN, Math.abs(totalDx) / 2);
    const leftSpan = Math.max(MIN_HALF_SPAN, rawLeftSpan > 0.015 ? rawLeftSpan : fallbackX);
    const rightSpan = Math.max(MIN_HALF_SPAN, rawRightSpan > 0.015 ? rawRightSpan : fallbackX);

    const rawTopSpan = (cy - med.top.y) * yDir;
    const rawBottomSpan = (med.bottom.y - cy) * yDir;
    const fallbackY = Math.max(MIN_HALF_SPAN, Math.abs(totalDy) / 2);
    const topSpan = Math.max(MIN_HALF_SPAN, rawTopSpan > 0.015 ? rawTopSpan : fallbackY);
    const bottomSpan = Math.max(MIN_HALF_SPAN, rawBottomSpan > 0.015 ? rawBottomSpan : fallbackY);

    this.mode = 'edge5';
    this.weightsX = null;
    this.weightsY = null;
    this.edgeModel = {
      cx,
      cy,
      xDir,
      yDir,
      leftSpan,
      rightSpan,
      topSpan,
      bottomSpan,
      leftTarget: med.left.tx,
      rightTarget: med.right.tx,
      topTarget: med.top.ty,
      bottomTarget: med.bottom.ty,
    };
    return true;
  }

  fit() {
    // 1. Prefer exact 5-Edge Piecewise Median Model (immune to negative-weight inversion & outliers!)
    if (this.fitEdge5()) {
      return true;
    }

    // 2. General 7-D Ridge Regression fallback (for legacy 5-corner point sets & unit tests)
    let fitRows = this.samples;
    if (this.pointBuckets.size >= 5) {
      this.pointMedians = this.computePointMedians();
      if (this.pointMedians.length >= 5) {
        fitRows = this.pointMedians;
      }
    }
    if (fitRows.length < 5) return false;
    const d = 7;
    const AtA = Array.from({ length: d }, () => Array(d).fill(0));
    const AtBx = Array(d).fill(0);
    const AtBy = Array(d).fill(0);

    for (const { f, tx, ty } of fitRows) {
      for (let i = 0; i < d; i += 1) {
        AtBx[i] += f[i] * tx;
        AtBy[i] += f[i] * ty;
        for (let j = 0; j < d; j += 1) {
          AtA[i][j] += f[i] * f[j];
        }
      }
    }

    const effLambda = this.lambda * (fitRows.length / 5);
    for (let i = 1; i < d; i += 1) {
      AtA[i][i] += effLambda;
    }

    const wx = solveLinearSystem(AtA, AtBx);
    const wy = solveLinearSystem(AtA, AtBy);
    if (!wx || !wy || wx.some((v) => !Number.isFinite(v)) || wy.some((v) => !Number.isFinite(v))) {
      return false;
    }
    this.mode = 'ridge';
    this.edgeModel = null;
    this.weightsX = wx;
    this.weightsY = wy;
    return true;
  }

  predictEdge(gazeX, gazeY) {
    if (this.mode !== 'edge5' || !this.edgeModel) return null;
    if (!Number.isFinite(gazeX) || !Number.isFinite(gazeY)) return null;
    const m = this.edgeModel;
    const dx = (gazeX - m.cx) * m.xDir;
    const dy = (gazeY - m.cy) * m.yDir;

    const screenX =
      dx < 0 ? 0.5 + (dx / m.leftSpan) * (0.5 - m.leftTarget) : 0.5 + (dx / m.rightSpan) * (m.rightTarget - 0.5);
    const screenY =
      dy < 0 ? 0.5 + (dy / m.topSpan) * (0.5 - m.topTarget) : 0.5 + (dy / m.bottomSpan) * (m.bottomTarget - 0.5);

    return { x: clamp01(screenX), y: clamp01(screenY) };
  }

  recenterEdge(currentGazeX, currentGazeY) {
    if (this.mode !== 'edge5' || !this.edgeModel) return false;
    if (!Number.isFinite(currentGazeX) || !Number.isFinite(currentGazeY)) return false;
    this.edgeModel.cx = currentGazeX;
    this.edgeModel.cy = currentGazeY;
    return true;
  }

  predict(input) {
    if (!this.isFitted) return null;
    if (this.mode === 'edge5' && this.edgeModel) {
      if (input && typeof input === 'object' && !Array.isArray(input)) {
        const gx = typeof input.rawGazeX === 'number' ? input.rawGazeX : input.x;
        const gy = typeof input.rawGazeY === 'number' ? input.rawGazeY : input.y;
        return this.predictEdge(gx, gy);
      }
      return null;
    }
    const featureVec = Array.isArray(input) ? input : input?.vector;
    if (!Array.isArray(featureVec) || featureVec.length !== 7 || !this.weightsX || !this.weightsY) return null;
    let x = 0;
    let y = 0;
    for (let i = 0; i < 7; i += 1) {
      x += this.weightsX[i] * featureVec[i];
      y += this.weightsY[i] * featureVec[i];
    }
    return { x: clamp01(x), y: clamp01(y) };
  }

  toJSON() {
    if (!this.isFitted) return null;
    if (this.mode === 'edge5' && this.edgeModel) {
      return { version: GAZE_MODEL_VERSION, mode: 'edge5', edgeModel: { ...this.edgeModel } };
    }
    return {
      version: GAZE_MODEL_VERSION,
      mode: 'ridge',
      weightsX: [...this.weightsX],
      weightsY: [...this.weightsY],
    };
  }

  fromJSON(data) {
    // Reject legacy unversioned v1 models (which could hold inverted yaw weights from underdetermined 5-pt fits!)
    if (!data || data.version !== GAZE_MODEL_VERSION) {
      return false;
    }
    if (data.mode === 'edge5' && data.edgeModel && Number.isFinite(data.edgeModel.cx)) {
      this.mode = 'edge5';
      this.edgeModel = { ...data.edgeModel };
      this.weightsX = null;
      this.weightsY = null;
      return true;
    }
    if (
      Array.isArray(data.weightsX) &&
      data.weightsX.length === 7 &&
      Array.isArray(data.weightsY) &&
      data.weightsY.length === 7
    ) {
      this.mode = 'ridge';
      this.edgeModel = null;
      this.weightsX = [...data.weightsX];
      this.weightsY = [...data.weightsY];
      return true;
    }
    return false;
  }
}

export const GESTURE_MODES = Object.freeze(['off', 'blink', 'mouth', 'smile']);

const GESTURE_CONFIG = Object.freeze({
  // Long deliberate blink: natural blinks last ~100-150ms, so require 400ms hold
  blink: { enter: 0.5, exit: 0.3, holdMs: 400, read: (s) => Math.min(s.blinkL, s.blinkR) },
  mouth: { enter: 0.42, exit: 0.22, holdMs: 300, read: (s) => s.jawOpen },
  smile: { enter: 0.55, exit: 0.3, holdMs: 350, read: (s) => s.smile },
});

/**
 * Face-gesture click detector (blink-hold / open-mouth / smile) with hysteresis,
 * minimum hold duration, single-fire per gesture and cooldown — so involuntary
 * quick blinks or speech never trigger accidental clicks.
 */
export class GestureClickDetector {
  constructor({ mode = 'blink', cooldownMs = 900 } = {}) {
    this.cooldownMs = cooldownMs;
    this.setMode(mode);
  }

  setMode(mode) {
    this.mode = GESTURE_MODES.includes(mode) ? mode : 'off';
    this.reset();
  }

  reset() {
    this.engaged = false;
    this.startTs = 0;
    this.fired = false;
    this.cooldownUntil = 0;
  }

  update(scores, nowMs = Date.now()) {
    const cfg = GESTURE_CONFIG[this.mode];
    if (!cfg || !scores) {
      return { active: false, progress: 0, shouldClick: false, value: 0 };
    }
    const value = Number(cfg.read(scores)) || 0;

    if (!this.engaged) {
      if (value >= cfg.enter && nowMs >= this.cooldownUntil) {
        this.engaged = true;
        this.startTs = nowMs;
        this.fired = false;
        return { active: true, progress: 0, shouldClick: false, value };
      }
      return { active: false, progress: 0, shouldClick: false, value };
    }

    // Engaged: release when below exit threshold (hysteresis)
    if (value < cfg.exit) {
      this.engaged = false;
      return { active: false, progress: 0, shouldClick: false, value, released: true };
    }

    if (this.fired) {
      return { active: true, progress: 1, shouldClick: false, value };
    }

    const progress = Math.min(1, (nowMs - this.startTs) / cfg.holdMs);
    if (progress >= 1) {
      this.fired = true;
      this.cooldownUntil = nowMs + this.cooldownMs;
      return { active: true, progress: 1, shouldClick: true, value };
    }
    return { active: true, progress, shouldClick: false, value };
  }
}

/**
 * Records raw nose points over the 5-second calibration sequence and computes a
 * personal [minX..maxX, minY..maxY] range using robust 5th/95th percentile trimming
 * so involuntary single-frame spikes do not shrink sensitivity.
 */
export class CalibrationRecorder {
  constructor() {
    this.xs = [];
    this.ys = [];
    this.pointBuckets = new Map();
  }

  reset() {
    this.xs = [];
    this.ys = [];
    this.pointBuckets = new Map();
  }

  addSample(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.xs.push(clamp01(x));
    this.ys.push(clamp01(y));
  }

  addPointSample(pointId, x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const cx = clamp01(x);
    const cy = clamp01(y);
    this.xs.push(cx);
    this.ys.push(cy);
    if (pointId) {
      if (!this.pointBuckets.has(pointId)) {
        this.pointBuckets.set(pointId, { xs: [], ys: [] });
      }
      const b = this.pointBuckets.get(pointId);
      b.xs.push(cx);
      b.ys.push(cy);
    }
  }

  get sampleCount() {
    return this.xs.length;
  }

  computeRange() {
    // When 5 calibration point buckets exist, use the exact MEDIAN sample per point to ignore outliers
    if (this.pointBuckets.size >= 5) {
      const medXs = [];
      const medYs = [];
      for (const b of this.pointBuckets.values()) {
        if (b.xs.length && b.ys.length) {
          medXs.push(medianOf(b.xs));
          medYs.push(medianOf(b.ys));
        }
      }
      if (medXs.length >= 5) {
        let minX = Math.min(...medXs);
        let maxX = Math.max(...medXs);
        let minY = Math.min(...medYs);
        let maxY = Math.max(...medYs);
        const MIN_SPAN = 0.03;
        if (maxX - minX < MIN_SPAN) {
          const midX = (minX + maxX) / 2;
          minX = clamp01(midX - MIN_SPAN / 2);
          maxX = clamp01(midX + MIN_SPAN / 2);
        }
        if (maxY - minY < MIN_SPAN) {
          const midY = (minY + maxY) / 2;
          minY = clamp01(midY - MIN_SPAN / 2);
          maxY = clamp01(midY + MIN_SPAN / 2);
        }
        return { minX, maxX, minY, maxY };
      }
    }

    if (this.xs.length < 5) {
      return { ...DEFAULT_CALIBRATION };
    }

    const sortedX = [...this.xs].sort((a, b) => a - b);
    const sortedY = [...this.ys].sort((a, b) => a - b);

    const lowIdx = Math.floor(sortedX.length * 0.05);
    const highIdx = Math.min(sortedX.length - 1, Math.ceil(sortedX.length * 0.95) - 1);

    let minX = sortedX[lowIdx];
    let maxX = sortedX[highIdx];
    let minY = sortedY[lowIdx];
    let maxY = sortedY[highIdx];

    // Ensure minimum comfortable span (~3cm movement) to avoid division instability
    const MIN_SPAN = 0.03;
    if (maxX - minX < MIN_SPAN) {
      const midX = (minX + maxX) / 2;
      minX = clamp01(midX - MIN_SPAN / 2);
      maxX = clamp01(midX + MIN_SPAN / 2);
    }
    if (maxY - minY < MIN_SPAN) {
      const midY = (minY + maxY) / 2;
      minY = clamp01(midY - MIN_SPAN / 2);
      maxY = clamp01(midY + MIN_SPAN / 2);
    }

    // Slight inward padding (4%) so reaching screen edges feels effortless
    const padX = (maxX - minX) * 0.04;
    const padY = (maxY - minY) * 0.04;

    return {
      minX: clamp01(minX + padX),
      maxX: clamp01(maxX - padX),
      minY: clamp01(minY + padY),
      maxY: clamp01(maxY - padY),
    };
  }
}

/**
 * Smooth, strictly monotonic precision transfer curve for small gaze displacements.
 * Compresses tiny eye movements (e.g., ~5px iris move -> ~25px screen move) for surgical
 * button targeting while preserving 100% linear reach for larger moves (|delta| >= knee).
 */
export function shapePrecisionDelta(delta, knee = DEFAULT_MICRO_KNEE, microScale = DEFAULT_MICRO_SCALE) {
  const absD = Math.abs(delta);
  if (absD === 0 || knee <= 0 || absD >= knee) return delta;
  const t = absD / knee;
  const scale = Math.max(0.05, Math.min(1, microScale));
  return Math.sign(delta) * absD * (scale + (1 - scale) * t * t);
}

/**
 * Maps calibrated raw gaze/head coordinates to 0..1 screen coordinates and applies:
 * 1. Median-3 spike rejection (eliminates 1-frame landmark glitches)
 * 2. Precision micro-zone shaping (small ~5px iris moves -> ~25px accurate cursor moves)
 * 3. One Euro Filter (minCutoff = 0.8, beta = 0.05)
 * 4. Micro-tremor deadzone + Hard per-frame velocity/step cap (prevents wild teleports)
 */
export class HeadCursorFilter {
  constructor({
    alpha = DEFAULT_EMA_ALPHA,
    minCutoff = DEFAULT_ONE_EURO_MIN_CUTOFF,
    beta = DEFAULT_ONE_EURO_BETA,
    dCutoff = DEFAULT_ONE_EURO_D_CUTOFF,
    deadzone = DEFAULT_DEADZONE,
    sensitivity = DEFAULT_SENSITIVITY,
    maxStepPerFrame = DEFAULT_MAX_STEP_PER_FRAME,
    microKnee = DEFAULT_MICRO_KNEE,
    microScale = DEFAULT_MICRO_SCALE,
    calibration = DEFAULT_CALIBRATION,
  } = {}) {
    this.alpha = Math.max(0.03, Math.min(1, alpha));
    this.minCutoff = Math.max(0.05, Number(minCutoff) || DEFAULT_ONE_EURO_MIN_CUTOFF);
    this.beta = Math.max(0, Number.isFinite(Number(beta)) ? Number(beta) : DEFAULT_ONE_EURO_BETA);
    this.dCutoff = Math.max(0.1, Number(dCutoff) || DEFAULT_ONE_EURO_D_CUTOFF);
    this.deadzone = Math.max(0, Math.min(0.05, deadzone));
    this.maxStepPerFrame = Math.max(0.01, Math.min(0.25, Number(maxStepPerFrame) || DEFAULT_MAX_STEP_PER_FRAME));
    this.microKnee = Math.max(0.02, Math.min(0.35, Number(microKnee) || DEFAULT_MICRO_KNEE));
    this.microScale = Math.max(0.05, Math.min(1, Number(microScale) || DEFAULT_MICRO_SCALE));
    this.precisionMode = false;
    this.sensitivity = Math.max(0.3, Math.min(2.0, Number(sensitivity) || DEFAULT_SENSITIVITY));
    this.calibration = { ...DEFAULT_CALIBRATION, ...calibration };

    this.euroX = new OneEuroFilter1D({ minCutoff: this.minCutoff, beta: this.beta, dCutoff: this.dCutoff });
    this.euroY = new OneEuroFilter1D({ minCutoff: this.minCutoff, beta: this.beta, dCutoff: this.dCutoff });
    this.smoothX = null;
    this.smoothY = null;
    this.anchorX = null;
    this.anchorY = null;
    this.lastUpdateMs = null;
    this.recentX = [];
    this.recentY = [];
    this.stillBufX = [];
    this.stillBufY = [];
    this.committedX = 0.5;
    this.committedY = 0.5;
  }

  setMotionRestrictions({ maxStepPerFrame, microKnee, microScale } = {}) {
    if (Number.isFinite(Number(maxStepPerFrame)) && Number(maxStepPerFrame) > 0) {
      this.maxStepPerFrame = Math.max(0.01, Math.min(0.25, Number(maxStepPerFrame)));
    }
    if (Number.isFinite(Number(microKnee)) && Number(microKnee) > 0) {
      this.microKnee = Math.max(0.02, Math.min(0.35, Number(microKnee)));
    }
    if (Number.isFinite(Number(microScale)) && Number(microScale) > 0) {
      this.microScale = Math.max(0.05, Math.min(1, Number(microScale)));
    }
  }

  setPrecisionMode(enabled) {
    this.precisionMode = Boolean(enabled);
    this.setAlpha(this.alpha);
  }

  setSensitivity(sensitivity) {
    const val = Number(sensitivity);
    if (!Number.isFinite(val)) return;
    this.sensitivity = Math.max(0.3, Math.min(2.0, val));
  }

  setOneEuroParams({ minCutoff, beta, dCutoff } = {}) {
    if (Number.isFinite(Number(minCutoff)) && Number(minCutoff) > 0) {
      this.minCutoff = Math.max(0.05, Number(minCutoff));
    }
    if (Number.isFinite(Number(beta)) && Number(beta) >= 0) {
      this.beta = Number(beta);
    }
    if (Number.isFinite(Number(dCutoff)) && Number(dCutoff) > 0) {
      this.dCutoff = Math.max(0.1, Number(dCutoff));
    }
    this.euroX.setParams({ minCutoff: this.minCutoff, beta: this.beta, dCutoff: this.dCutoff });
    this.euroY.setParams({ minCutoff: this.minCutoff, beta: this.beta, dCutoff: this.dCutoff });
  }

  setAlpha(alpha) {
    this.alpha = Math.max(0.03, Math.min(1, Number(alpha) || DEFAULT_EMA_ALPHA));
    // Map Smoothness slider cleanly onto One Euro minCutoff (centered on 0.8 Hz at default UI alpha=0.11..0.15)
    const scaledCutoff = Math.max(0.35, Math.min(2.4, (this.alpha / DEFAULT_UI_ALPHA) * DEFAULT_ONE_EURO_MIN_CUTOFF));
    this.minCutoff = Number(scaledCutoff.toFixed(3));
    this.euroX.setParams({ minCutoff: this.minCutoff, beta: this.beta, dCutoff: this.dCutoff });
    this.euroY.setParams({ minCutoff: this.minCutoff, beta: this.beta, dCutoff: this.dCutoff });

    // Scale micro-shake deadzone gently; in pupil precision mode keep it extra fine so small eye glances register
    const strength = 1 - this.alpha;
    const rawDz = this.precisionMode ? 0.0015 + strength * 0.0038 : 0.002 + strength * 0.008;
    this.deadzone = Number(rawDz.toFixed(4));
  }

  setCalibration(cal) {
    if (!cal) return;
    if (
      Number.isFinite(cal.minX) &&
      Number.isFinite(cal.maxX) &&
      Number.isFinite(cal.minY) &&
      Number.isFinite(cal.maxY) &&
      cal.maxX > cal.minX &&
      cal.maxY > cal.minY
    ) {
      this.calibration = {
        minX: cal.minX,
        maxX: cal.maxX,
        minY: cal.minY,
        maxY: cal.maxY,
      };
    }
  }

  reset() {
    this.euroX.reset();
    this.euroY.reset();
    this.smoothX = null;
    this.smoothY = null;
    this.anchorX = null;
    this.anchorY = null;
    this.lastUpdateMs = null;
    this.recentX = [];
    this.recentY = [];
    this.stillBufX = [];
    this.stillBufY = [];
  }

  mapToScreen(rawX, rawY) {
    const { minX, maxX, minY, maxY } = this.calibration;
    const spanX = Math.max(0.01, maxX - minX);
    const spanY = Math.max(0.01, maxY - minY);
    const linearX = (rawX - minX) / spanX;
    const linearY = (rawY - minY) / spanY;
    const x = this.sensitivity === 1 ? linearX : 0.5 + (linearX - 0.5) * this.sensitivity;
    const y = this.sensitivity === 1 ? linearY : 0.5 + (linearY - 0.5) * this.sensitivity;
    return { x: clamp01(x), y: clamp01(y) };
  }

  median3(buf, val) {
    buf.push(val);
    if (buf.length > 3) buf.shift();
    if (buf.length < 3) return val;
    const [a, b, c] = buf;
    return a + b + c - Math.min(a, b, c) - Math.max(a, b, c);
  }

  update(rawX, rawY, nowMs = null) {
    const mappedRaw = this.mapToScreen(rawX, rawY);
    // Reject single-frame MediaPipe landmark glitch spikes before filtering
    const mapped = {
      x: this.median3(this.recentX, mappedRaw.x),
      y: this.median3(this.recentY, mappedRaw.y),
    };

    if (this.smoothX === null || this.smoothY === null) {
      this.euroX.reset();
      this.euroY.reset();
      this.smoothX = this.euroX.filter(mapped.x, nowMs);
      this.smoothY = this.euroY.filter(mapped.y, nowMs);
      this.anchorX = mapped.x;
      this.anchorY = mapped.y;
      this.lastUpdateMs = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : null;
      this.committedX = this.smoothX;
      this.committedY = this.smoothY;
      return {
        normX: this.committedX,
        normY: this.committedY,
        mappedX: mapped.x,
        mappedY: mapped.y,
        suppressedByDeadzone: false,
        clampedByMaxStep: false,
        stepDist: 0,
      };
    }

    // Track dt for frame-rate-independent velocity restriction (default 30 Hz = 1/30s)
    let dtSec = 1 / 30;
    if (typeof nowMs === 'number' && Number.isFinite(nowMs) && this.lastUpdateMs !== null) {
      const rawDt = (nowMs - this.lastUpdateMs) / 1000;
      if (rawDt > 0) dtSec = Math.max(0.004, Math.min(0.25, rawDt));
      this.lastUpdateMs = nowMs;
    } else if (typeof nowMs === 'number' && Number.isFinite(nowMs)) {
      this.lastUpdateMs = nowMs;
    }

    // Track 4-frame stillness spread so fixating calmly on a button stays rock-steady
    this.stillBufX.push(mapped.x);
    this.stillBufY.push(mapped.y);
    if (this.stillBufX.length > 4) {
      this.stillBufX.shift();
      this.stillBufY.shift();
    }
    const spreadX = Math.max(...this.stillBufX) - Math.min(...this.stillBufX);
    const spreadY = Math.max(...this.stillBufY) - Math.min(...this.stillBufY);
    const isSteadyFixation = this.precisionMode && this.stillBufX.length === 4 && Math.hypot(spreadX, spreadY) < 0.012;

    // Precision Micro-Zone Restriction (Pupils/Iris precision mode):
    // Compresses small eye shifts around the fixation anchor (e.g., 5px iris -> ~25px screen)
    // while keeping full 100% reach for larger glances and re-anchoring cleanly after large moves!
    let targetX = mapped.x;
    let targetY = mapped.y;
    if (this.precisionMode && this.anchorX !== null && this.anchorY !== null) {
      const adx = mapped.x - this.anchorX;
      const ady = mapped.y - this.anchorY;
      const adist = Math.hypot(adx, ady);

      if (adist >= this.microKnee) {
        // Large deliberate gaze move -> full reach, and glide anchor cleanly once settled
        if (isSteadyFixation) {
          this.anchorX += adx * 0.35;
          this.anchorY += ady * 0.35;
        }
      } else if (adist > 1e-6) {
        const shapedDist = shapePrecisionDelta(adist, this.microKnee, this.microScale);
        targetX = clamp01(this.anchorX + (adx / adist) * shapedDist);
        targetY = clamp01(this.anchorY + (ady / adist) * shapedDist);
      }
    }

    // One Euro Filter (minCutoff = 0.8, beta = 0.05):
    // Rock-solid when fixating (extra calm cutoff), fast & lag-free on eye saccades.
    const activeMinCutoff = isSteadyFixation ? this.minCutoff * 0.65 : this.minCutoff;
    this.euroX.setParams({ minCutoff: activeMinCutoff, beta: this.beta, dCutoff: this.dCutoff });
    this.euroY.setParams({ minCutoff: activeMinCutoff, beta: this.beta, dCutoff: this.dCutoff });

    this.smoothX = this.euroX.filter(targetX, nowMs);
    this.smoothY = this.euroY.filter(targetY, nowMs);

    // Deadzone filter: suppress tiny involuntary micro-tremors completely, with smooth ramp out
    const dx = this.smoothX - this.committedX;
    const dy = this.smoothY - this.committedY;
    const dist = Math.hypot(dx, dy);
    if (dist < this.deadzone) {
      return {
        normX: this.committedX,
        normY: this.committedY,
        mappedX: mapped.x,
        mappedY: mapped.y,
        suppressedByDeadzone: true,
        clampedByMaxStep: false,
        stepDist: 0,
      };
    }

    // Subtract deadzone edge softly + enforce hard per-frame step restriction (blocks teleports)
    // Scales cleanly with dt and the user's responsiveness slider (default alpha=0.11 -> ~58px/frame at 30Hz)
    const desiredStep = dist - this.deadzone * 0.65;
    const responsivenessScale = Math.max(0.85, Math.min(2.6, 0.8 + this.alpha * 2.0));
    const maxStep = this.maxStepPerFrame * responsivenessScale * (dtSec / (1 / 30));
    const clampedByMaxStep = desiredStep > maxStep;
    const actualStep = Math.min(desiredStep, maxStep);
    this.committedX = clamp01(this.committedX + (dx / dist) * actualStep);
    this.committedY = clamp01(this.committedY + (dy / dist) * actualStep);

    return {
      normX: this.committedX,
      normY: this.committedY,
      mappedX: mapped.x,
      mappedY: mapped.y,
      suppressedByDeadzone: false,
      clampedByMaxStep,
      stepDist: actualStep,
    };
  }
}

/**
 * Tracks continuous lock on the same magnetized element and triggers a dwell click
 * after dwellMs (default 1200ms) with a post-click cooldown to prevent double-clicks.
 */
export class DwellClickTracker {
  constructor({ dwellMs = DEFAULT_DWELL_MS, cooldownMs = DEFAULT_DWELL_COOLDOWN_MS } = {}) {
    this.dwellMs = dwellMs;
    this.cooldownMs = cooldownMs;
    this.currentTargetId = null;
    this.lockStartTs = 0;
    this.cooldownTargetId = null;
    this.cooldownUntilTs = 0;
  }

  reset() {
    this.currentTargetId = null;
    this.lockStartTs = 0;
    this.cooldownTargetId = null;
    this.cooldownUntilTs = 0;
  }

  setDwellMs(dwellMs) {
    const val = Number(dwellMs);
    if (!Number.isFinite(val)) return;
    this.dwellMs = Math.max(400, Math.min(5000, Math.round(val)));
    // Restart the current lock but keep the post-click cooldown, so a new hold
    // time (preset or adaptive) can never cause an instant double click.
    this.currentTargetId = null;
    this.lockStartTs = 0;
  }

  update(targetId, nowMs = Date.now()) {
    if (targetId === null || targetId === undefined) {
      this.currentTargetId = null;
      this.lockStartTs = 0;
      this.cooldownTargetId = null;
      return { progress: 0, shouldClick: false, targetId: null };
    }

    // Prevent rapid repeated clicks if user keeps looking at the just-clicked element
    if (this.cooldownTargetId === targetId && nowMs < this.cooldownUntilTs) {
      return { progress: 0, shouldClick: false, targetId, inCooldown: true };
    }

    if (this.currentTargetId !== targetId) {
      this.currentTargetId = targetId;
      this.lockStartTs = nowMs;
      return { progress: 0, shouldClick: false, targetId };
    }

    const elapsed = Math.max(0, nowMs - this.lockStartTs);
    const progress = Math.min(1, elapsed / this.dwellMs);

    if (progress >= 1) {
      this.cooldownTargetId = targetId;
      this.cooldownUntilTs = nowMs + this.cooldownMs;
      this.currentTargetId = null;
      this.lockStartTs = 0;
      return { progress: 1, shouldClick: true, targetId };
    }

    return { progress, shouldClick: false, targetId };
  }
}

/**
 * Ergonomic radial Center Dead Zone around neutral (0.5, 0.5).
 * Minor involuntary head tremors inside `deadZoneRadius` hold cleanly at center
 * while larger intentional movements remap smoothly across 0..1 with no jump.
 */
export function applyCenterDeadZone(normX, normY, deadZoneRadius = DEFAULT_CENTER_DEADZONE_RADIUS) {
  const r = Math.max(0, Math.min(0.35, Number(deadZoneRadius) || 0));
  const cx = clamp01(normX);
  const cy = clamp01(normY);
  if (r <= 0.001) {
    return { x: cx, y: cy, inDeadZone: false };
  }
  const dx = cx - 0.5;
  const dy = cy - 0.5;
  const dist = Math.hypot(dx, dy);
  if (dist <= r) {
    return { x: 0.5, y: 0.5, inDeadZone: true };
  }
  const maxReach = 0.5;
  const remapped = Math.min(maxReach, ((dist - r) / Math.max(0.05, maxReach - r)) * maxReach);
  const scale = remapped / dist;
  return {
    x: clamp01(0.5 + dx * scale),
    y: clamp01(0.5 + dy * scale),
    inDeadZone: false,
  };
}

/**
 * Smooth Auto-Scroll Mode velocity calculator.
 * Tilting head up/down beyond the configurable center dead zone produces
 * continuous, quadratic-ramped smooth scroll velocity (px/sec) proportional to tilt.
 */
export function computeHeadAutoScroll(
  normY,
  { deadZoneRadius = DEFAULT_CENTER_DEADZONE_RADIUS, scrollSpeed = DEFAULT_SCROLL_SPEED } = {}
) {
  const dz = Math.max(0.02, Math.min(0.35, Number(deadZoneRadius) || DEFAULT_CENTER_DEADZONE_RADIUS));
  const speedMul = Math.max(0.3, Math.min(2.5, Number(scrollSpeed) || DEFAULT_SCROLL_SPEED));
  const dy = clamp01(normY) - 0.5;
  const absDy = Math.abs(dy);

  if (absDy <= dz) {
    return { active: false, direction: null, intensity: 0, speedPxPerSec: 0 };
  }

  const maxTilt = Math.max(0.08, 0.5 - dz);
  const linear = Math.min(1, (absDy - dz) / maxTilt);
  // Gentle quadratic curve: slow & controllable near dead-zone edge, faster at deep tilt
  const intensity = Number((0.18 * linear + 0.82 * linear * linear).toFixed(3));
  const maxPxPerSec = 920 * speedMul;
  const speedPxPerSec = Math.round(intensity * maxPxPerSec);

  return {
    active: speedPxPerSec > 0,
    direction: dy < 0 ? 'up' : 'down',
    intensity,
    speedPxPerSec,
  };
}
