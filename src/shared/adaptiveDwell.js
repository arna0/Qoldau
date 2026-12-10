// Adaptive dwell: the auto-click hold time slowly fits the person using it.
//
// Two signals, both cheap and explainable to a parent or therapist:
//  - Correction: a dwell click is followed within a few seconds by "go back"
//    (voice or button). The click was probably accidental, so hold time grows
//    (+100 ms). Accidental clicks are the worse failure, so this step is larger.
//  - Struggle: the ring was already more than 60% full, the cursor slipped off,
//    and the person came back to the same target and finished the click
//    within 3 s. They meant it but could not hold still long enough, so hold
//    time shrinks a little (-50 ms).
// The result always stays between 70% and 160% of the preset the parent chose
// (and inside 500..3500 ms), and choosing a preset starts learning again.

export const ADAPTIVE_DWELL_STORAGE_KEY = 'qoldauAdaptiveDwell';

export const ADAPTIVE_DWELL_LIMITS = Object.freeze({
  floorMs: 500,
  ceilMs: 3500,
  lowFactor: 0.7,
  highFactor: 1.6,
  upStepMs: 100,
  downStepMs: 50,
  correctionWindowMs: 4000,
  nearMissProgress: 0.6,
  reacquireWindowMs: 3000,
});

const L = ADAPTIVE_DWELL_LIMITS;

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function adaptiveBounds(baseMs) {
  const base = Math.max(L.floorMs, Math.min(L.ceilMs, num(baseMs, 900)));
  return {
    min: Math.max(L.floorMs, Math.round(base * L.lowFactor)),
    max: Math.min(L.ceilMs, Math.round(base * L.highFactor)),
  };
}

export class AdaptiveDwell {
  constructor(saved = {}) {
    const s = saved && typeof saved === 'object' ? saved : {};
    this.enabled = Boolean(s.enabled);
    this.baseMs = Math.max(L.floorMs, Math.min(L.ceilMs, num(s.baseMs, 900)));
    this.offsetMs = num(s.offsetMs, 0);
    this.clicks = Math.max(0, num(s.clicks, 0));
    this.corrections = Math.max(0, num(s.corrections, 0));
    this.struggles = Math.max(0, num(s.struggles, 0));
    this.lastChange = s.lastChange && typeof s.lastChange === 'object' ? s.lastChange : null;
    this.clampOffset();

    // Short-lived, never saved.
    this.lastClickAt = null;
    this.correctionUsed = true;
    this.lastTargetId = null;
    this.lastProgress = 0;
    this.nearMiss = null; // { targetId, at }
  }

  clampOffset() {
    const { min, max } = adaptiveBounds(this.baseMs);
    const eff = Math.max(min, Math.min(max, this.baseMs + this.offsetMs));
    this.offsetMs = eff - this.baseMs;
  }

  effectiveMs() {
    if (!this.enabled) return this.baseMs;
    return this.baseMs + this.offsetMs;
  }

  setEnabled(on) {
    this.enabled = Boolean(on);
    return this.effectiveMs();
  }

  // A parent picked a preset: learn again from that starting point.
  setBase(ms) {
    this.baseMs = Math.max(L.floorMs, Math.min(L.ceilMs, num(ms, this.baseMs)));
    this.offsetMs = 0;
    this.lastChange = null;
    return this.effectiveMs();
  }

  reset() {
    this.offsetMs = 0;
    this.clicks = 0;
    this.corrections = 0;
    this.struggles = 0;
    this.lastChange = null;
    this.nearMiss = null;
    return this.effectiveMs();
  }

  // Feed every dwell update (target under the cursor and ring progress 0..1).
  observe(targetId, progress, nowMs = Date.now()) {
    const p = num(progress, 0);
    if (targetId !== this.lastTargetId) {
      if (this.lastTargetId != null && this.lastProgress >= L.nearMissProgress) {
        this.nearMiss = { targetId: this.lastTargetId, at: nowMs };
      }
      this.lastTargetId = targetId ?? null;
    }
    this.lastProgress = targetId == null ? 0 : p;
  }

  adjust(deltaMs, reason, nowMs) {
    const before = this.effectiveMs();
    this.offsetMs += deltaMs;
    this.clampOffset();
    const after = this.effectiveMs();
    if (after === before) return null;
    this.lastChange = { reason, fromMs: before, toMs: after, at: nowMs };
    return this.lastChange;
  }

  // A dwell click fired on targetId. Returns a change record or null.
  recordClick(targetId, nowMs = Date.now()) {
    this.clicks += 1;
    this.lastClickAt = nowMs;
    this.correctionUsed = false;
    this.lastTargetId = null;
    this.lastProgress = 0;
    const miss = this.nearMiss;
    this.nearMiss = null;
    if (!miss || miss.targetId !== targetId || nowMs - miss.at > L.reacquireWindowMs) return null;
    this.struggles += 1;
    if (!this.enabled) return null;
    return this.adjust(-L.downStepMs, 'struggle', nowMs);
  }

  // The person undid something ("go back"). Counts only right after a dwell click.
  recordCorrection(nowMs = Date.now()) {
    if (this.correctionUsed || this.lastClickAt === null || nowMs - this.lastClickAt > L.correctionWindowMs) {
      return null;
    }
    this.correctionUsed = true;
    this.corrections += 1;
    if (!this.enabled) return null;
    return this.adjust(L.upStepMs, 'correction', nowMs);
  }

  toJSON() {
    return {
      enabled: this.enabled,
      baseMs: this.baseMs,
      offsetMs: this.offsetMs,
      clicks: this.clicks,
      corrections: this.corrections,
      struggles: this.struggles,
      lastChange: this.lastChange,
    };
  }
}
