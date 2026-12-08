// Qoldau Content-Side Dwell-to-Click, Safe-Corner Pause/Resume, and Smooth Auto-Scroll Engine
// Enables zero-latency anti-fatigue controls even when the Side Panel is closed (Offscreen Port mode).

export class ContentDwellController {
  constructor({ dwellMs = 900, cooldownMs = 1100 } = {}) {
    this.dwellMs = Math.max(400, Math.min(4000, Number(dwellMs) || 900));
    this.cooldownMs = cooldownMs;
    this.reset();
  }

  setDwellMs(ms) {
    const val = Number(ms);
    if (!Number.isFinite(val)) return;
    this.dwellMs = Math.max(400, Math.min(4000, Math.round(val)));
    this.reset();
  }

  reset() {
    this.targetId = null;
    this.lockStartTs = 0;
    this.cooldownTargetId = null;
    this.cooldownUntilTs = 0;
  }

  /**
   * Cancels immediately if targetId is null or changes (cursor exits target bounds).
   */
  update(targetId, nowMs = Date.now()) {
    if (targetId === null || targetId === undefined) {
      this.targetId = null;
      this.lockStartTs = 0;
      this.cooldownTargetId = null;
      return { progress: 0, shouldClick: false };
    }

    if (this.cooldownTargetId === targetId && nowMs < this.cooldownUntilTs) {
      return { progress: 0, shouldClick: false, inCooldown: true };
    }

    if (this.targetId !== targetId) {
      this.targetId = targetId;
      this.lockStartTs = nowMs;
      return { progress: 0, shouldClick: false };
    }

    const elapsed = Math.max(0, nowMs - this.lockStartTs);
    const progress = Math.min(1, elapsed / this.dwellMs);
    if (progress >= 1) {
      this.cooldownTargetId = targetId;
      this.cooldownUntilTs = nowMs + this.cooldownMs;
      this.targetId = null;
      this.lockStartTs = 0;
      return { progress: 1, shouldClick: true };
    }
    return { progress, shouldClick: false };
  }
}

/**
 * Safe-Corner Pause / Resume Detector:
 * Holding head/gaze steadily in the top-left Safe Rest Corner (normX <= 0.13, normY <= 0.13)
 * for `holdMs` (default 1500ms) toggles Pause/Resume hands-free without accidental clicks.
 */
export class SafeCornerHoldDetector {
  constructor({ holdMs = 1500, cooldownMs = 2200, cornerThreshold = 0.13 } = {}) {
    this.holdMs = holdMs;
    this.cooldownMs = cooldownMs;
    this.cornerThreshold = cornerThreshold;
    this.reset();
  }

  reset() {
    this.holdStartTs = 0;
    this.cooldownUntilTs = 0;
  }

  update(normX, normY, nowMs = Date.now()) {
    const inCorner = normX <= this.cornerThreshold && normY <= this.cornerThreshold;
    if (!inCorner) {
      this.holdStartTs = 0;
      return { inCorner: false, progress: 0, triggered: false };
    }

    if (nowMs < this.cooldownUntilTs) {
      return { inCorner: true, progress: 0, triggered: false, inCooldown: true };
    }

    if (!this.holdStartTs) {
      this.holdStartTs = nowMs;
      return { inCorner: true, progress: 0.02, triggered: false };
    }

    const elapsed = Math.max(0, nowMs - this.holdStartTs);
    const progress = Math.min(1, elapsed / this.holdMs);
    if (progress >= 1) {
      this.holdStartTs = 0;
      this.cooldownUntilTs = nowMs + this.cooldownMs;
      return { inCorner: true, progress: 1, triggered: true };
    }
    return { inCorner: true, progress, triggered: false };
  }
}

/**
 * Silky 60fps requestAnimationFrame Smooth Auto-Scroll Driver.
 * Driven by head-tilt velocity (`speedPxPerSec`, `direction`) outside the center dead zone.
 */
export class SmoothAutoScroller {
  constructor(findScrollerFn) {
    this.findScroller = findScrollerFn;
    this.active = false;
    this.direction = null;
    this.speedPxPerSec = 0;
    this.rafId = null;
    this.lastTs = 0;
  }

  setTarget({ active = false, direction = null, speedPxPerSec = 0 } = {}) {
    this.active = Boolean(active && direction && speedPxPerSec > 0);
    this.direction = this.active ? direction : null;
    this.speedPxPerSec = this.active ? Number(speedPxPerSec) : 0;

    if (this.active && this.rafId === null) {
      this.lastTs = 0;
      this.rafId = window.requestAnimationFrame((ts) => this.step(ts));
    } else if (!this.active && this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
      this.lastTs = 0;
    }
  }

  stop() {
    this.setTarget({ active: false });
  }

  step(nowMs) {
    if (!this.active || !this.direction || this.speedPxPerSec <= 0) {
      this.rafId = null;
      return;
    }
    const dtSec = this.lastTs ? Math.min(0.05, Math.max(0.004, (nowMs - this.lastTs) / 1000)) : 0.016;
    this.lastTs = nowMs;

    const delta = (this.direction === 'up' ? -1 : 1) * this.speedPxPerSec * dtSec;
    try {
      const scroller = this.findScroller();
      if (scroller === window) {
        window.scrollBy(0, delta);
      } else if (scroller) {
        scroller.scrollTop += delta;
      }
    } catch {
      // Ignore restricted scroll errors
    }

    this.rafId = window.requestAnimationFrame((ts) => this.step(ts));
  }
}
