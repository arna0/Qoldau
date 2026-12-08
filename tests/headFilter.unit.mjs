import assert from 'node:assert/strict';
import {
  BlinkGate,
  CALIBRATION_STEPS,
  CalibrationRecorder,
  DEFAULT_BLINK_FREEZE_MS,
  DEFAULT_MAX_STEP_PER_FRAME,
  DEFAULT_MICRO_KNEE,
  DEFAULT_MICRO_SCALE,
  DEFAULT_ONE_EURO_BETA,
  DEFAULT_ONE_EURO_MIN_CUTOFF,
  DEFAULT_UI_ALPHA,
  DEFAULT_UI_SENSITIVITY,
  DwellClickTracker,
  GazeRegressor,
  GestureClickDetector,
  HeadCursorFilter,
  OneEuroFilter1D,
  PupilVerifier,
  TOTAL_CALIBRATION_MS,
  applyCenterDeadZone,
  computeEyeAspectRatio,
  computeHeadAutoScroll,
  extractBetweenEyesPoint,
  extractForeheadPoint,
  extractGazeFeatures,
  extractNosePoint,
  extractPupilGazePoint,
  readBlendshapeScores,
  shapePrecisionDelta,
} from '../src/sidepanel/headFilter.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}: ${err.message}`);
  }
}

console.log('\n=== Qoldau Head Filter — Calibration, Tremor EMA & Dwell Unit Tests ===\n');

test('extractNosePoint mirrors X and blends nose tip (1) + nose bridge (6)', () => {
  const fakeLandmarks = Array.from({ length: 10 }, () => ({ x: 0.5, y: 0.5 }));
  fakeLandmarks[1] = { x: 0.3, y: 0.4 };
  fakeLandmarks[6] = { x: 0.3, y: 0.4 };
  const pt = extractNosePoint(fakeLandmarks);
  assert.ok(Math.abs(pt.x - 0.7) < 1e-6, `Expected mirrored X=0.7, got ${pt.x}`);
  assert.ok(Math.abs(pt.y - 0.4) < 1e-6);
});

test('CalibrationRecorder maps small 3-5cm movement to full 0..1 range and trims outlier spikes', () => {
  const rec = new CalibrationRecorder();
  // Simulate 5 seconds of small head movement in 0.45..0.55 with 1 glitch outlier at 0.99
  for (let i = 0; i < 40; i += 1) {
    const t = i / 39;
    rec.addSample(0.45 + t * 0.1, 0.46 + t * 0.08);
  }
  rec.addSample(0.99, 0.01); // single-frame glitch outlier

  const range = rec.computeRange();
  assert.ok(range.minX >= 0.44 && range.minX <= 0.47, `Unexpected minX: ${range.minX}`);
  assert.ok(range.maxX >= 0.53 && range.maxX <= 0.57, `Outlier should be trimmed, maxX: ${range.maxX}`);

  const filter = new HeadCursorFilter({ calibration: range });
  const leftEdge = filter.mapToScreen(range.minX, 0.5);
  const rightEdge = filter.mapToScreen(range.maxX, 0.5);
  assert.equal(leftEdge.x, 0);
  assert.equal(rightEdge.x, 1);
});

test('HeadCursorFilter EMA (alpha=0.15) suppresses high-frequency tremor jitter', () => {
  const filter = new HeadCursorFilter({
    alpha: 0.15,
    deadzone: 0.008,
    calibration: { minX: 0, maxX: 1, minY: 0, maxY: 1 },
  });

  // Start stable at center
  filter.update(0.5, 0.5);

  // Feed alternating +/- 0.04 tremor shakes around 0.5
  let maxDeviation = 0;
  for (let i = 0; i < 20; i += 1) {
    const shake = i % 2 === 0 ? 0.54 : 0.46;
    const out = filter.update(shake, 0.5);
    maxDeviation = Math.max(maxDeviation, Math.abs(out.normX - 0.5));
  }
  assert.ok(
    maxDeviation < 0.015,
    `EMA + deadzone should strongly suppress +/-0.04 tremor; maxDeviation=${maxDeviation}`
  );
});

test('HeadCursorFilter deadzone suppresses tiny involuntary micro-shakes completely', () => {
  const filter = new HeadCursorFilter({
    alpha: 0.15,
    deadzone: 0.01,
    calibration: { minX: 0, maxX: 1, minY: 0, maxY: 1 },
  });

  filter.update(0.5, 0.5);
  const micro = filter.update(0.503, 0.502);
  assert.equal(micro.suppressedByDeadzone, true);
  assert.equal(micro.normX, 0.5);
  assert.equal(micro.normY, 0.5);
});

test('DwellClickTracker progresses smoothly to 1.2s, clicks once, and enforces cooldown', () => {
  const dwell = new DwellClickTracker({ dwellMs: 1200, cooldownMs: 1000 });

  const t0 = dwell.update(7, 1000);
  assert.equal(t0.progress, 0);
  assert.equal(t0.shouldClick, false);

  const tHalf = dwell.update(7, 1600);
  assert.ok(Math.abs(tHalf.progress - 0.5) < 1e-6);
  assert.equal(tHalf.shouldClick, false);

  const tFire = dwell.update(7, 2200);
  assert.equal(tFire.progress, 1);
  assert.equal(tFire.shouldClick, true);

  // Holding on the same element immediately after click should stay in cooldown (no double click)
  const tCooldown = dwell.update(7, 2500);
  assert.equal(tCooldown.shouldClick, false);
  assert.equal(tCooldown.inCooldown, true);

  // Moving off target resets cleanly
  const tOff = dwell.update(null, 2600);
  assert.equal(tOff.progress, 0);
});

test('extractBetweenEyesPoint blends glabella (168) + inner eye corners (133, 362) and mirrors X', () => {
  const mesh = Array.from({ length: 400 }, () => ({ x: 0.5, y: 0.5 }));
  mesh[168] = { x: 0.4, y: 0.35 };
  mesh[133] = { x: 0.35, y: 0.37 };
  mesh[362] = { x: 0.45, y: 0.37 };
  // Midpoint of inner corners = (0.40, 0.37), blended 50/50 with (0.40, 0.35) -> raw (0.40, 0.36) -> mirrored X=0.60
  const pt = extractBetweenEyesPoint(mesh);
  assert.ok(Math.abs(pt.x - 0.6) < 1e-6, `Expected mirrored X=0.6, got ${pt.x}`);
  assert.ok(Math.abs(pt.y - 0.36) < 1e-6, `Expected Y=0.36, got ${pt.y}`);
});

test('readBlendshapeScores extracts blink, jawOpen and averaged smile scores cleanly', () => {
  const scores = readBlendshapeScores([
    { categoryName: 'eyeBlinkLeft', score: 0.8 },
    { categoryName: 'eyeBlinkRight', score: 0.72 },
    { categoryName: 'jawOpen', score: 0.55 },
    { categoryName: 'mouthSmileLeft', score: 0.6 },
    { categoryName: 'mouthSmileRight', score: 0.8 },
  ]);
  assert.equal(scores.blinkL, 0.8);
  assert.equal(scores.blinkR, 0.72);
  assert.equal(scores.jawOpen, 0.55);
  assert.ok(Math.abs(scores.smile - 0.7) < 1e-6);
});

test('GestureClickDetector ignores quick 150ms natural blink and fires once on 400ms deliberate blink', () => {
  const det = new GestureClickDetector({ mode: 'blink', cooldownMs: 900 });
  // Natural quick blink (150ms): must NOT trigger
  assert.equal(det.update({ blinkL: 0.7, blinkR: 0.7 }, 1000).shouldClick, false);
  assert.equal(det.update({ blinkL: 0.7, blinkR: 0.7 }, 1150).shouldClick, false);
  assert.equal(det.update({ blinkL: 0.1, blinkR: 0.1 }, 1200).released, true);

  // Deliberate 400ms blink: triggers once at 400ms, ignores held frame, enforces cooldown
  assert.equal(det.update({ blinkL: 0.75, blinkR: 0.75 }, 2000).active, true);
  const mid = det.update({ blinkL: 0.75, blinkR: 0.75 }, 2200);
  assert.ok(mid.progress >= 0.45 && mid.progress < 1 && !mid.shouldClick);
  const fire = det.update({ blinkL: 0.75, blinkR: 0.75 }, 2420);
  assert.equal(fire.shouldClick, true);
  // Still holding eyes closed -> must not fire twice
  assert.equal(det.update({ blinkL: 0.75, blinkR: 0.75 }, 2550).shouldClick, false);
  // Release
  det.update({ blinkL: 0.05, blinkR: 0.05 }, 2600);
  // During cooldown -> must not re-engage
  assert.equal(det.update({ blinkL: 0.8, blinkR: 0.8 }, 3000).active, false);
});

test('GestureClickDetector supports open-mouth and off modes cleanly', () => {
  const det = new GestureClickDetector({ mode: 'mouth', cooldownMs: 800 });
  assert.equal(det.update({ jawOpen: 0.6 }, 1000).active, true);
  assert.equal(det.update({ jawOpen: 0.6 }, 1320).shouldClick, true);

  det.setMode('off');
  assert.equal(det.update({ jawOpen: 0.9, blinkL: 0.9, blinkR: 0.9 }, 5000).active, false);
});

test('HeadCursorFilter sensitivity scales head displacement calmly around center', () => {
  const filter = new HeadCursorFilter({
    calibration: { minX: 0, maxX: 1, minY: 0, maxY: 1 },
    sensitivity: 0.5,
  });
  // Moving +0.2 from center (0.5 -> 0.7) at 0.5x sensitivity moves cursor only +0.1 (0.5 -> 0.6)
  const gentle = filter.mapToScreen(0.7, 0.5);
  assert.ok(Math.abs(gentle.x - 0.6) < 1e-6, `Expected 0.6 at 0.5x sensitivity, got ${gentle.x}`);

  // At 1.5x sensitivity, +0.2 from center moves cursor +0.3 (0.5 -> 0.8)
  filter.setSensitivity(1.5);
  const fast = filter.mapToScreen(0.7, 0.5);
  assert.ok(Math.abs(fast.x - 0.8) < 1e-6, `Expected 0.8 at 1.5x sensitivity, got ${fast.x}`);
});

test('extractForeheadPoint blends frontal lobe (151), mid-brow (9) & brow anchors (107/336) and rejects spikes via median3', () => {
  const mesh = Array.from({ length: 400 }, () => ({ x: 0.5, y: 0.5 }));
  mesh[151] = { x: 0.4, y: 0.24 }; // forehead lobe (higher than eyes!)
  mesh[9] = { x: 0.4, y: 0.30 };
  mesh[107] = { x: 0.36, y: 0.28 };
  mesh[336] = { x: 0.44, y: 0.28 };
  // Expected rawX = 0.4 -> mirrored X = 0.6; rawY = 0.24*0.5 + 0.30*0.3 + 0.28*0.2 = 0.266
  const pt = extractForeheadPoint(mesh);
  assert.ok(Math.abs(pt.x - 0.6) < 1e-6, `Expected mirrored X=0.6, got ${pt.x}`);
  assert.ok(Math.abs(pt.y - 0.266) < 1e-6, `Expected forehead Y=0.266, got ${pt.y}`);

  // Single-frame MediaPipe glitch spike (0.5 -> 0.5 -> 0.95 -> 0.5) must be rejected by median3!
  const filter = new HeadCursorFilter({
    alpha: 0.2,
    deadzone: 0.005,
    calibration: { minX: 0, maxX: 1, minY: 0, maxY: 1 },
  });
  filter.update(0.5, 0.5);
  filter.update(0.5, 0.5);
  const spikeFrame = filter.update(0.95, 0.95);
  assert.equal(spikeFrame.normX, 0.5, 'Single-frame landmark glitch spike should be rejected completely');
});

test('extractPupilGazePoint tracks left/right/up/down pupil movement and flags blinks', () => {
  const makeMesh = ({ pupilShiftX = 0, pupilShiftY = 0, lidOpen = 0.025 } = {}) => {
    const m = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
    // Forehead anchors steady at center
    m[151] = { x: 0.5, y: 0.25 };
    m[9] = { x: 0.5, y: 0.30 };
    m[107] = { x: 0.45, y: 0.28 };
    m[336] = { x: 0.55, y: 0.28 };
    // Right eye (outer 33 -> inner 133, width=0.08)
    m[33] = { x: 0.36, y: 0.40 };
    m[133] = { x: 0.44, y: 0.40 };
    m[159] = { x: 0.40, y: 0.40 - lidOpen / 2 };
    m[145] = { x: 0.40, y: 0.40 + lidOpen / 2 };
    m[468] = { x: 0.40 + pupilShiftX, y: 0.40 + pupilShiftY };
    // Left eye (inner 362 -> outer 263, width=0.08)
    m[362] = { x: 0.56, y: 0.40 };
    m[263] = { x: 0.64, y: 0.40 };
    m[386] = { x: 0.60, y: 0.40 - lidOpen / 2 };
    m[374] = { x: 0.60, y: 0.40 + lidOpen / 2 };
    m[473] = { x: 0.60 + pupilShiftX, y: 0.40 + pupilShiftY };
    return m;
  };

  const center = extractPupilGazePoint(makeMesh());
  const lookLeft = extractPupilGazePoint(makeMesh({ pupilShiftX: +0.02 })); // raw +x = user looking left -> mirrored X < center
  const lookRight = extractPupilGazePoint(makeMesh({ pupilShiftX: -0.02 }));
  const lookUp = extractPupilGazePoint(makeMesh({ pupilShiftY: -0.01 }));
  const blinking = extractPupilGazePoint(makeMesh({ lidOpen: 0.005 }));

  assert.equal(center.blinking, false);
  assert.ok(lookLeft.x < center.x - 0.1, `Looking left should decrease mirrored X (${lookLeft.x} vs ${center.x})`);
  assert.ok(lookRight.x > center.x + 0.1, `Looking right should increase mirrored X (${lookRight.x} vs ${center.x})`);
  assert.ok(lookUp.y < center.y - 0.1, `Looking up should decrease Y (${lookUp.y} vs ${center.y})`);
  assert.equal(blinking.blinking, true, 'Closed eyelids (low EAR) should flag blinking=true to freeze cursor');
  assert.ok(center.rightPupil && center.leftPupil, 'Should return mirrored pupil preview coords');
});

test('PupilVerifier prompts user to move closer when far and locks precision baseline at close-up', () => {
  const verifier = new PupilVerifier({ minEyeWidth: 0.048, holdMs: 1200 });
  verifier.start();

  const far = verifier.update({ x: 0.5, y: 0.5, eyeWidth: 0.028, blinking: false }, 1000);
  assert.equal(far.status, 'too_far');

  const h1 = verifier.update({ x: 0.51, y: 0.49, eyeWidth: 0.06, blinking: false }, 2000);
  assert.equal(h1.status, 'holding');
  const h2 = verifier.update({ x: 0.50, y: 0.50, eyeWidth: 0.062, blinking: false }, 2600);
  assert.equal(h2.status, 'holding');
  assert.ok(h2.progress >= 0.45 && h2.progress < 1);

  const done = verifier.update({ x: 0.50, y: 0.50, eyeWidth: 0.061, blinking: false }, 3250);
  assert.equal(done.status, 'verified');
  assert.ok(done.baseline && done.baseline.range.maxX > done.baseline.range.minX);
});

test('extractGazeFeatures is translation-invariant (sliding chair does not shift gaze) and responds to eyeLook + yaw/pitch', () => {
  const makeFace = ({ shiftX = 0, shiftY = 0, yawNoseOffset = 0, pitchNoseOffset = 0 } = {}) => {
    const m = Array.from({ length: 478 }, () => ({ x: 0.5 + shiftX, y: 0.5 + shiftY }));
    m[234] = { x: 0.35 + shiftX, y: 0.50 + shiftY }; // right cheek
    m[454] = { x: 0.65 + shiftX, y: 0.50 + shiftY }; // left cheek
    m[10] = { x: 0.50 + shiftX, y: 0.25 + shiftY };  // forehead top
    m[152] = { x: 0.50 + shiftX, y: 0.75 + shiftY }; // chin
    m[1] = { x: 0.50 + shiftX + yawNoseOffset, y: 0.50 + shiftY + pitchNoseOffset };
    return m;
  };

  const center = extractGazeFeatures(makeFace(), { lookOutL: 0, lookInL: 0, lookOutR: 0, lookInR: 0 });
  const slidChair = extractGazeFeatures(makeFace({ shiftX: 0.14, shiftY: -0.08 }), { lookOutL: 0, lookInL: 0, lookOutR: 0, lookInR: 0 });
  assert.ok(Math.abs(center.yaw - slidChair.yaw) < 1e-6, 'Sliding chair horizontally must not change head yaw');
  assert.ok(Math.abs(center.pitch - slidChair.pitch) < 1e-6, 'Sliding chair vertically must not change head pitch');

  const lookLeft = extractGazeFeatures(makeFace(), { lookOutL: 0.7, lookInR: 0.7, lookOutR: 0, lookInL: 0 });
  const lookRight = extractGazeFeatures(makeFace(), { lookOutR: 0.7, lookInL: 0.7, lookOutL: 0, lookInR: 0 });
  assert.ok(lookLeft.x < center.x - 0.15, 'Looking left via eye blendshapes must shift gaze left');
  assert.ok(lookRight.x > center.x + 0.15, 'Looking right via eye blendshapes must shift gaze right');
});

test('GazeRegressor fits 5-point on-page calibration and maps gaze accurately onto offset webpage viewport', () => {
  const reg = new GazeRegressor({ lambda: 0.005 });
  // Simulate a webcam mounted above & to the right of the webpage (huge constant offset!)
  const targets = [
    { x: 0.5, y: 0.5, lookX: -0.15, lookY: 0.25, yaw: -0.05, pitch: 0.10 },
    { x: 0.08, y: 0.1, lookX: -0.55, lookY: 0.05, yaw: -0.25, pitch: -0.05 },
    { x: 0.92, y: 0.1, lookX: 0.25, lookY: 0.05, yaw: 0.15, pitch: -0.05 },
    { x: 0.92, y: 0.9, lookX: 0.25, lookY: 0.45, yaw: 0.15, pitch: 0.25 },
    { x: 0.08, y: 0.9, lookX: -0.55, lookY: 0.45, yaw: -0.25, pitch: 0.25 },
  ];
  for (const t of targets) {
    for (let k = 0; k < 5; k += 1) {
      reg.addSample([1, t.lookX, t.lookY, t.yaw, t.pitch, t.lookX * 0.2, t.lookY * 0.2], t.x, t.y);
    }
  }
  assert.equal(reg.fit(), true, 'Ridge regression should fit cleanly');

  const predCenter = reg.predict([1, -0.15, 0.25, -0.05, 0.10, -0.03, 0.05]);
  const predTopLeft = reg.predict([1, -0.55, 0.05, -0.25, -0.05, -0.11, 0.01]);
  const predBottomRight = reg.predict([1, 0.25, 0.45, 0.15, 0.25, 0.05, 0.09]);

  assert.ok(Math.abs(predCenter.x - 0.5) < 0.06 && Math.abs(predCenter.y - 0.5) < 0.06, `Center off: ${JSON.stringify(predCenter)}`);
  assert.ok(predTopLeft.x < 0.18 && predTopLeft.y < 0.2, `Top-Left off: ${JSON.stringify(predTopLeft)}`);
  assert.ok(predBottomRight.x > 0.82 && predBottomRight.y > 0.8, `Bottom-Right off: ${JSON.stringify(predBottomRight)}`);

  // Serialization round-trip
  const restored = new GazeRegressor();
  assert.equal(restored.fromJSON(reg.toJSON()), true);
  const pred2 = restored.predict([1, -0.15, 0.25, -0.05, 0.10, -0.03, 0.05]);
  assert.ok(Math.abs(pred2.x - predCenter.x) < 1e-6);
});

test('extractPupilGazePoint uses 5-landmark iris centroid, lower-lid anchor, and avoids false blink when looking down', () => {
  const m = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  m[151] = { x: 0.5, y: 0.25 };
  m[9] = { x: 0.5, y: 0.30 };
  m[107] = { x: 0.45, y: 0.28 };
  m[336] = { x: 0.55, y: 0.28 };
  // Right eye with narrow lid aperture (user looking downward!) + full 5-point iris ring
  m[33] = { x: 0.36, y: 0.40 };
  m[133] = { x: 0.44, y: 0.40 };
  m[159] = { x: 0.40, y: 0.396 }; // upper lid drooped while looking down
  m[145] = { x: 0.40, y: 0.404 };
  m[468] = { x: 0.40, y: 0.405 };
  m[469] = { x: 0.41, y: 0.405 };
  m[470] = { x: 0.40, y: 0.395 };
  m[471] = { x: 0.39, y: 0.405 };
  m[472] = { x: 0.40, y: 0.415 };
  // Left eye + full 5-point iris ring
  m[362] = { x: 0.56, y: 0.40 };
  m[263] = { x: 0.64, y: 0.40 };
  m[386] = { x: 0.60, y: 0.396 };
  m[374] = { x: 0.60, y: 0.404 };
  m[473] = { x: 0.60, y: 0.405 };
  m[474] = { x: 0.61, y: 0.405 };
  m[475] = { x: 0.60, y: 0.395 };
  m[476] = { x: 0.59, y: 0.405 };
  m[477] = { x: 0.60, y: 0.415 };

  // Neural blink scores low (eyes open, just looking down) -> MUST NOT freeze as blinking!
  const lookingDown = extractPupilGazePoint(m, { aspect: 16 / 9, blendScores: { blinkL: 0.12, blinkR: 0.1 } });
  assert.equal(lookingDown.blinking, false, 'Looking downward with open eyes must not false-trigger blink freeze');
  assert.ok(lookingDown.irisRadius > 0.005, '5-landmark iris perimeter should compute positive irisRadius');
  assert.equal(lookingDown.rightCorners.length, 2);

  // Real neural blink -> MUST freeze
  const realBlink = extractPupilGazePoint(m, { aspect: 16 / 9, blendScores: { blinkL: 0.78, blinkR: 0.81 } });
  assert.equal(realBlink.blinking, true, 'High neural blink scores must flag blinking=true');
});

test('PupilVerifier survives brief dropped frames/blinks via grace period and outputs personal neutral offset', () => {
  const verifier = new PupilVerifier({ minEyeWidth: 0.036, holdMs: 1200 });
  verifier.start();

  const sample = {
    x: 0.52,
    y: 0.48,
    eyeWidth: 0.045,
    blinking: false,
    pupilOffsetX: 0.04,
    pupilOffsetY: -0.03,
    eyeLookX: 0.05,
    eyeLookY: -0.02,
    yaw: 0.01,
    pitch: 0.02,
  };
  assert.equal(verifier.update(sample, 1000).status, 'holding');
  // Brief 100ms dropped/null frame must NOT reset progress to 0!
  const dropped = verifier.update(null, 1100);
  assert.equal(dropped.status, 'holding');
  // Quick blink at 1500ms must pause, NOT reset progress!
  const blink = verifier.update({ ...sample, blinking: true }, 1500);
  assert.equal(blink.status, 'blinking');
  assert.ok(blink.progress >= 0.35);

  verifier.update(sample, 1800);
  const done = verifier.update(sample, 2250);
  assert.equal(done.status, 'verified');
  assert.ok(done.baseline?.neutral, 'Should output personal neutral eye-socket offset');
  assert.ok(Math.abs(done.baseline.neutral.pupilOffsetX - 0.04) < 1e-6);
});

test('BlinkGate computes EAR (159/145 & 386/374) and freezes cursor for 150ms on blink', () => {
  assert.equal(DEFAULT_BLINK_FREEZE_MS, 150);
  const m = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  m[33] = { x: 0.36, y: 0.40 };
  m[133] = { x: 0.44, y: 0.40 };
  m[159] = { x: 0.40, y: 0.398 };
  m[145] = { x: 0.40, y: 0.402 }; // height=0.004, width=0.08 -> EAR=0.05 (closed!)
  m[362] = { x: 0.56, y: 0.40 };
  m[263] = { x: 0.64, y: 0.40 };
  m[386] = { x: 0.60, y: 0.398 };
  m[374] = { x: 0.60, y: 0.402 };

  const earInfo = computeEyeAspectRatio(m, 1);
  assert.ok(earInfo && earInfo.ear < 0.1, `Expected closed EAR < 0.1, got ${earInfo?.ear}`);

  const gate = new BlinkGate({ freezeMs: 150 });
  const t0 = gate.update({ ear: earInfo.ear }, 1000);
  assert.equal(t0.blinking, true);
  assert.equal(t0.frozen, true);

  // Even 100ms later when eyes reopen (EAR=0.30), BlinkGate MUST stay frozen for the full 150ms!
  const t100 = gate.update({ ear: 0.30 }, 1100);
  assert.equal(t100.blinking, false);
  assert.equal(t100.frozen, true);
  assert.ok(t100.remainingFreezeMs >= 45);

  // After 150ms expires, cursor unlocks cleanly
  const t160 = gate.update({ ear: 0.30 }, 1160);
  assert.equal(t160.frozen, false);
});

test('OneEuroFilter1D (minCutoff=0.8, beta=0.05) damps fixation jitter while tracking fast saccades', () => {
  assert.equal(DEFAULT_ONE_EURO_MIN_CUTOFF, 0.8);
  assert.equal(DEFAULT_ONE_EURO_BETA, 0.05);
  const f = new OneEuroFilter1D({ minCutoff: 0.8, beta: 0.05 });

  // Fixation with +/- 0.02 jitter at 30 Hz
  f.filter(0.5, 0);
  let maxJitter = 0;
  for (let i = 1; i <= 20; i += 1) {
    const out = f.filter(0.5 + (i % 2 === 0 ? 0.02 : -0.02), i * 33);
    maxJitter = Math.max(maxJitter, Math.abs(out - 0.5));
  }
  assert.ok(maxJitter < 0.008, `One Euro should strongly damp fixation jitter; got ${maxJitter}`);

  // Fast intentional eye saccade to 0.90 should ramp up rapidly (beta increases cutoff)
  let fastVal = 0.5;
  for (let i = 1; i <= 8; i += 1) {
    fastVal = f.filter(0.9, 1000 + i * 33);
  }
  assert.ok(fastVal > 0.72, `One Euro should respond rapidly to fast saccade; got ${fastVal}`);
});

test('Hybrid Precision Mode blends 65% head pose / 35% iris and 5-point calibration (1.5s each) uses per-point medians', () => {
  assert.equal(CALIBRATION_STEPS.length, 5);
  assert.ok(CALIBRATION_STEPS.every((s) => s.durationMs === 1500), 'Each calibration point should be 1.5s');
  assert.equal(TOTAL_CALIBRATION_MS, 7500);

  // Build face turned slightly right (yaw > 0) with centered iris
  const m = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  m[234] = { x: 0.35, y: 0.50 };
  m[454] = { x: 0.65, y: 0.50 };
  m[10] = { x: 0.50, y: 0.25 };
  m[152] = { x: 0.50, y: 0.75 };
  m[1] = { x: 0.44, y: 0.50 }; // nose shifted right -> yaw > 0
  m[33] = { x: 0.36, y: 0.40 };
  m[133] = { x: 0.44, y: 0.40 };
  m[159] = { x: 0.40, y: 0.388 };
  m[145] = { x: 0.40, y: 0.412 };
  m[468] = { x: 0.40, y: 0.40 };
  m[362] = { x: 0.56, y: 0.40 };
  m[263] = { x: 0.64, y: 0.40 };
  m[386] = { x: 0.60, y: 0.388 };
  m[374] = { x: 0.60, y: 0.412 };
  m[473] = { x: 0.60, y: 0.40 };

  const hybridOn = extractGazeFeatures(m, null, { hybridPrecision: true });
  const hybridOff = extractGazeFeatures(m, null, { hybridPrecision: false });
  assert.equal(hybridOn.hybridPrecision, true);
  assert.equal(hybridOff.hybridPrecision, false);
  assert.ok(hybridOn.x > hybridOff.x + 0.05, 'Hybrid 65% head / 35% iris should respond strongly to head pose');
  assert.equal(hybridOff.vector[3], 0, 'Pure iris mode should zero yaw in regression vector');

  // 5-point MEDIAN calibration must ignore extreme outlier spikes injected into each point!
  const reg = new GazeRegressor({ lambda: 0.005 });
  const pts = [
    { id: 'center', x: 0.5, y: 0.5, v: [1, 0, 0, 0, 0, 0, 0] },
    { id: 'tl', x: 0.08, y: 0.1, v: [1, -0.4, -0.3, -0.2, -0.15, -0.1, -0.08] },
    { id: 'tr', x: 0.92, y: 0.1, v: [1, 0.4, -0.3, 0.2, -0.15, 0.1, -0.08] },
    { id: 'br', x: 0.92, y: 0.9, v: [1, 0.4, 0.3, 0.2, 0.15, 0.1, 0.08] },
    { id: 'bl', x: 0.08, y: 0.9, v: [1, -0.4, 0.3, -0.2, 0.15, -0.1, 0.08] },
  ];
  for (const p of pts) {
    for (let k = 0; k < 5; k += 1) reg.addPointSample(p.id, p.v, p.x, p.y);
    // Inject wild outlier blink/glitch sample into every point!
    reg.addPointSample(p.id, [1, 9.9, -9.9, 8.8, -8.8, 5.5, -5.5], p.x, p.y);
  }
  assert.equal(reg.fit(), true);
  assert.equal(reg.pointMedians.length, 5);
  const predTL = reg.predict([1, -0.4, -0.3, -0.2, -0.15, -0.1, -0.08]);
  assert.ok(predTL.x < 0.16 && predTL.y < 0.18, `Median fit should ignore outliers; got ${JSON.stringify(predTL)}`);
});

test('5-Edge calibration covers all 4 webpage edges, moves WITH head (never reversed), and rejects stale v1 models', () => {
  const ids = CALIBRATION_STEPS.map((s) => s.id);
  assert.deepEqual(ids, ['center', 'left', 'right', 'top', 'bottom']);

  // Verify physically moving head LEFT/RIGHT/UP/DOWN moves cursor WITH head (never reversed!)
  const makeShiftedHead = (shiftX = 0, shiftY = 0) => {
    const m = Array.from({ length: 478 }, () => ({ x: 0.5 + shiftX, y: 0.5 + shiftY }));
    m[151] = { x: 0.50 + shiftX, y: 0.25 + shiftY };
    m[9] = { x: 0.50 + shiftX, y: 0.30 + shiftY };
    m[107] = { x: 0.45 + shiftX, y: 0.28 + shiftY };
    m[336] = { x: 0.55 + shiftX, y: 0.28 + shiftY };
    m[234] = { x: 0.35 + shiftX, y: 0.50 + shiftY };
    m[454] = { x: 0.65 + shiftX, y: 0.50 + shiftY };
    m[10] = { x: 0.50 + shiftX, y: 0.25 + shiftY };
    m[152] = { x: 0.50 + shiftX, y: 0.75 + shiftY };
    m[1] = { x: 0.50 + shiftX, y: 0.50 + shiftY };
    m[33] = { x: 0.36 + shiftX, y: 0.40 + shiftY };
    m[133] = { x: 0.44 + shiftX, y: 0.40 + shiftY };
    m[159] = { x: 0.40 + shiftX, y: 0.388 + shiftY };
    m[145] = { x: 0.40 + shiftX, y: 0.412 + shiftY };
    m[468] = { x: 0.40 + shiftX, y: 0.40 + shiftY };
    m[362] = { x: 0.56 + shiftX, y: 0.40 + shiftY };
    m[263] = { x: 0.64 + shiftX, y: 0.40 + shiftY };
    m[386] = { x: 0.60 + shiftX, y: 0.388 + shiftY };
    m[374] = { x: 0.60 + shiftX, y: 0.412 + shiftY };
    m[473] = { x: 0.60 + shiftX, y: 0.40 + shiftY };
    return m;
  };
  const center = extractGazeFeatures(makeShiftedHead(0, 0));
  // Moving head LEFT = +x in raw unmirrored webcam -> cursor MUST move LEFT (< center.x)
  const headMovedLeft = extractGazeFeatures(makeShiftedHead(+0.12, 0));
  // Moving head RIGHT = -x in raw unmirrored webcam -> cursor MUST move RIGHT (> center.x)
  const headMovedRight = extractGazeFeatures(makeShiftedHead(-0.12, 0));
  const headMovedUp = extractGazeFeatures(makeShiftedHead(0, -0.10));
  const headMovedDown = extractGazeFeatures(makeShiftedHead(0, +0.10));
  assert.ok(headMovedLeft.x < center.x - 0.04, `Moving head left must move cursor left (${headMovedLeft.x} vs ${center.x})`);
  assert.ok(headMovedRight.x > center.x + 0.04, `Moving head right must move cursor right (${headMovedRight.x} vs ${center.x})`);
  assert.ok(headMovedUp.y < center.y - 0.03, 'Moving head up must move cursor up');
  assert.ok(headMovedDown.y > center.y + 0.03, 'Moving head down must move cursor down');

  // 5-Edge calibration automatically maps asymmetric edges AND even inverted webcam signals accurately!
  const reg = new GazeRegressor();
  // Simulate an INVERTED webcam where looking Left produces HIGHER x (0.72) and looking Right produces LOWER x (0.36)!
  const edgeData = [
    { id: 'center', gx: 0.52, gy: 0.55, tx: 0.5, ty: 0.5 },
    { id: 'left', gx: 0.72, gy: 0.55, tx: 0.03, ty: 0.5 },
    { id: 'right', gx: 0.36, gy: 0.55, tx: 0.97, ty: 0.5 },
    { id: 'top', gx: 0.52, gy: 0.44, tx: 0.5, ty: 0.04 },
    { id: 'bottom', gx: 0.52, gy: 0.71, tx: 0.5, ty: 0.96 },
  ];
  for (const e of edgeData) {
    for (let k = 0; k < 5; k += 1) reg.addEdgeSample(e.id, e.gx, e.gy, e.tx, e.ty);
    reg.addEdgeSample(e.id, 9.9, -9.9, e.tx, e.ty); // extreme outlier ignored by median!
  }
  assert.equal(reg.fit(), true);
  assert.equal(reg.mode, 'edge5');

  const pLeft = reg.predict({ rawGazeX: 0.72, rawGazeY: 0.55 });
  const pRight = reg.predict({ rawGazeX: 0.36, rawGazeY: 0.55 });
  const pTop = reg.predict({ rawGazeX: 0.52, rawGazeY: 0.44 });
  const pBottom = reg.predict({ rawGazeX: 0.52, rawGazeY: 0.71 });
  assert.ok(Math.abs(pLeft.x - 0.03) < 0.02, `Left edge off: ${JSON.stringify(pLeft)}`);
  assert.ok(Math.abs(pRight.x - 0.97) < 0.02, `Right edge off: ${JSON.stringify(pRight)}`);
  assert.ok(Math.abs(pTop.y - 0.04) < 0.02, `Top edge off: ${JSON.stringify(pTop)}`);
  assert.ok(Math.abs(pBottom.y - 0.96) < 0.02, `Bottom edge off: ${JSON.stringify(pBottom)}`);

  // Legacy unversioned v1 JSON must be rejected cleanly so stale inverted weights are auto-cleared
  const stale = new GazeRegressor();
  assert.equal(stale.fromJSON({ weightsX: [0, 1, 0, -5, 0, 0, 0], weightsY: [0, 0, 1, 0, -5, 0, 0] }), false);
  assert.equal(stale.fromJSON(reg.toJSON()), true);
});

test('Quantitative Pixel Benchmark: 1.5px tremor -> ~0px, 5px eye move -> ~25px, full edge reachable, max step restricted', () => {
  const CAM_W = 1280;
  const SCREEN_W = 1280;
  const EYE_W_PX = 64; // Typical eye corner-to-corner width at ~45cm on 1280x720 webcam (eyeWidth = 0.05)

  const makeCamMesh = ({ irisShiftPx = 0, headShiftPx = 0, yawPx = 0 } = {}) => {
    const m = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
    const hShift = headShiftPx / CAM_W;
    const iShift = irisShiftPx / CAM_W;
    const eyeHalf = EYE_W_PX / (2 * CAM_W);
    m[151] = { x: 0.5 + hShift, y: 0.25 };
    m[9] = { x: 0.5 + hShift, y: 0.30 };
    m[107] = { x: 0.45 + hShift, y: 0.28 };
    m[336] = { x: 0.55 + hShift, y: 0.28 };
    m[234] = { x: 0.35 + hShift, y: 0.50 };
    m[454] = { x: 0.65 + hShift, y: 0.50 };
    m[10] = { x: 0.5 + hShift, y: 0.25 };
    m[152] = { x: 0.5 + hShift, y: 0.75 };
    m[1] = { x: 0.5 + hShift + yawPx / CAM_W, y: 0.50 };
    // Right eye
    m[33] = { x: 0.40 - eyeHalf + hShift, y: 0.40 };
    m[133] = { x: 0.40 + eyeHalf + hShift, y: 0.40 };
    m[159] = { x: 0.40 + hShift, y: 0.388 };
    m[145] = { x: 0.40 + hShift, y: 0.412 };
    m[468] = { x: 0.40 + hShift + iShift, y: 0.40 };
    // Left eye
    m[362] = { x: 0.60 - eyeHalf + hShift, y: 0.40 };
    m[263] = { x: 0.60 + eyeHalf + hShift, y: 0.40 };
    m[386] = { x: 0.60 + hShift, y: 0.388 };
    m[374] = { x: 0.60 + hShift, y: 0.412 };
    m[473] = { x: 0.60 + hShift + iShift, y: 0.40 };
    return m;
  };

  // 1. Calibrate 5 edges cleanly with realistic full-page head+eye motion (~16px iris + ~45px head shift/turn)
  const reg = new GazeRegressor();
  const calSpecs = [
    { id: 'center', tx: 0.5, ty: 0.5, feat: extractGazeFeatures(makeCamMesh(), null, { aspect: 16 / 9 }) },
    { id: 'left', tx: 0.03, ty: 0.5, feat: extractGazeFeatures(makeCamMesh({ irisShiftPx: +14, headShiftPx: +40, yawPx: +35 }), null, { aspect: 16 / 9 }) },
    { id: 'right', tx: 0.97, ty: 0.5, feat: extractGazeFeatures(makeCamMesh({ irisShiftPx: -14, headShiftPx: -40, yawPx: -35 }), null, { aspect: 16 / 9 }) },
    { id: 'top', tx: 0.5, ty: 0.04, feat: { rawGazeX: 0.5, rawGazeY: 0.36 } },
    { id: 'bottom', tx: 0.5, ty: 0.96, feat: { rawGazeX: 0.5, rawGazeY: 0.64 } },
  ];
  for (const s of calSpecs) {
    reg.addEdgeSample(s.id, s.feat.rawGazeX, s.feat.rawGazeY, s.tx, s.ty);
  }
  assert.equal(reg.fit(), true);

  const makeFilter = () => {
    const f = new HeadCursorFilter({
      alpha: DEFAULT_UI_ALPHA,
      sensitivity: DEFAULT_UI_SENSITIVITY,
      calibration: { minX: 0, maxX: 1, minY: 0, maxY: 1 },
    });
    f.setPrecisionMode(true);
    return f;
  };

  // Measure A: +/- 1.5px eye tremor while fixating at center -> near-zero cursor drift
  const fTremor = makeFilter();
  let t = 0;
  fTremor.update(0.5, 0.5, t);
  let maxTremorPx = 0;
  for (let i = 1; i <= 25; i += 1) {
    t += 33;
    const feat = extractGazeFeatures(makeCamMesh({ irisShiftPx: i % 2 === 0 ? 1.5 : -1.5 }), null, { aspect: 16 / 9 });
    const pred = reg.predict(feat);
    const out = fTremor.update(pred.x, pred.y, t);
    maxTremorPx = Math.max(maxTremorPx, Math.abs(out.normX - 0.5) * SCREEN_W);
  }

  // Measure B: Deliberate 5px eye shift on 1280x720 camera -> accurate ~25px cursor step!
  const f5px = makeFilter();
  t = 0;
  for (let i = 0; i < 6; i += 1) {
    t += 33;
    f5px.update(0.5, 0.5, t);
  }
  const feat5 = extractGazeFeatures(makeCamMesh({ irisShiftPx: -5 }), null, { aspect: 16 / 9 });
  const pred5 = reg.predict(feat5);
  let out5 = null;
  for (let i = 0; i < 12; i += 1) {
    t += 33;
    out5 = f5px.update(pred5.x, pred5.y, t);
  }
  const move5pxScreen = Math.abs(out5.normX - 0.5) * SCREEN_W;

  // Measure C: Medium 10px eye shift -> smooth ~55-95px reach
  const f10px = makeFilter();
  t = 0;
  for (let i = 0; i < 6; i += 1) {
    t += 33;
    f10px.update(0.5, 0.5, t);
  }
  const feat10 = extractGazeFeatures(makeCamMesh({ irisShiftPx: -10 }), null, { aspect: 16 / 9 });
  const pred10 = reg.predict(feat10);
  let out10 = null;
  for (let i = 0; i < 15; i += 1) {
    t += 33;
    out10 = f10px.update(pred10.x, pred10.y, t);
  }
  const move10pxScreen = Math.abs(out10.normX - 0.5) * SCREEN_W;

  // Measure D: Sudden 600px jump -> per-frame step strictly clamped (<= maxStepPerFrame * SCREEN_W) & reaches edge smoothly
  const fJump = makeFilter();
  fJump.setSensitivity(1.0);
  t = 0;
  fJump.update(0.5, 0.5, t);
  let maxSingleFramePx = 0;
  let finalEdgeX = 0.5;
  for (let i = 1; i <= 25; i += 1) {
    t += 33;
    const prevX = fJump.committedX;
    const out = fJump.update(0.97, 0.5, t);
    maxSingleFramePx = Math.max(maxSingleFramePx, Math.abs(out.normX - prevX) * SCREEN_W);
    finalEdgeX = out.normX;
  }

  console.log(
    `    [Measured @ 1280px] ±1.5px tremor=${maxTremorPx.toFixed(1)}px | 5px eye->${move5pxScreen.toFixed(1)}px (${(move5pxScreen / 5).toFixed(1)}x) | 10px eye->${move10pxScreen.toFixed(1)}px | maxStep=${maxSingleFramePx.toFixed(1)}px/frame | edge=${finalEdgeX.toFixed(2)}`
  );

  assert.ok(maxTremorPx <= 3.0, `±1.5px tremor drift should be <=3px, got ${maxTremorPx.toFixed(1)}px`);
  assert.ok(
    move5pxScreen >= 18 && move5pxScreen <= 34,
    `5px eye shift should move cursor ~25px (18..34px), got ${move5pxScreen.toFixed(1)}px`
  );
  assert.ok(
    move10pxScreen > move5pxScreen * 1.8,
    `10px eye shift (${move10pxScreen.toFixed(1)}px) should scale smoothly above 5px move (${move5pxScreen.toFixed(1)}px)`
  );
  assert.ok(
    maxSingleFramePx <= DEFAULT_MAX_STEP_PER_FRAME * SCREEN_W + 2,
    `Per-frame step must be strictly capped, got ${maxSingleFramePx.toFixed(1)}px`
  );
  assert.ok(finalEdgeX >= 0.90, `Full-page glance should still reach right edge smoothly, got ${finalEdgeX.toFixed(2)}`);
});

test('Center Dead Zone suppresses involuntary tremor inside neutral zone & remaps smoothly outside', () => {
  const inside = applyCenterDeadZone(0.54, 0.47, 0.08);
  assert.equal(inside.inDeadZone, true);
  assert.equal(inside.x, 0.5);
  assert.equal(inside.y, 0.5);

  const outside = applyCenterDeadZone(0.85, 0.5, 0.08);
  assert.equal(outside.inDeadZone, false);
  assert.ok(outside.x > 0.8 && outside.x <= 1.0, `Expected smooth remap > 0.8, got ${outside.x}`);
});

test('Smooth Auto-Scroll Mode holds still inside dead zone & ramps speed proportionally on tilt', () => {
  const neutral = computeHeadAutoScroll(0.53, { deadZoneRadius: 0.08, scrollSpeed: 1.0 });
  assert.equal(neutral.active, false);
  assert.equal(neutral.speedPxPerSec, 0);

  const downMild = computeHeadAutoScroll(0.68, { deadZoneRadius: 0.08, scrollSpeed: 1.0 });
  const downDeep = computeHeadAutoScroll(0.92, { deadZoneRadius: 0.08, scrollSpeed: 1.0 });
  assert.equal(downMild.active, true);
  assert.equal(downMild.direction, 'down');
  assert.ok(downDeep.speedPxPerSec > downMild.speedPxPerSec * 2, 'Deep tilt should scroll smoothly faster');

  const up = computeHeadAutoScroll(0.15, { deadZoneRadius: 0.08, scrollSpeed: 1.5 });
  assert.equal(up.active, true);
  assert.equal(up.direction, 'up');
  assert.ok(up.speedPxPerSec > 400);
});

console.log(`\n=== Head Filter Unit Summary: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
