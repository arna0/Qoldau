// Qolqanat Non-Medical Safety & Presence Anomaly Detector (Pure Logic)
// Detects two configurable ergonomic/accessibility anomalies during active head-tracking:
//   Trigger A: Sudden drop below calibrated lower bound or out-of-frame for 4+ seconds
//   Trigger B: High-amplitude erratic spikes lasting 3+ seconds followed by prolonged freeze
// Strictly a safety/support accessibility helper — performs NO medical diagnosis.

export const DEFAULT_SAFETY_THRESHOLDS = Object.freeze({
  dropOutMs: 4000,           // Trigger A: 4+ seconds missing or dropped below lower bound
  dropLowerMargin: 0.08,     // Margin below calibration.maxY counted as sudden drop
  spikeDeltaThreshold: 0.14, // Trigger B: single-step jump magnitude indicating erratic spike
  spikeDurationMs: 3000,     // Trigger B: erratic spikes sustained for 3+ seconds
  freezeAfterSpikeMs: 1200,  // Trigger B: freeze / no intentional control after spikes
  freezeDeltaMax: 0.012,     // Maximum delta considered "frozen"
  lookRecoveryMs: 850,       // Steady center gaze needed in Phase 1 to auto-cancel
});

export class SafetyAnomalyMonitor {
  constructor(thresholds = {}) {
    this.thresholds = { ...DEFAULT_SAFETY_THRESHOLDS, ...thresholds };
    this.reset();
  }

  reset() {
    this.dropStartTs = null;
    this.dropKind = null; // 'out_of_frame' | 'below_bound'

    this.prevRaw = null;
    this.spikeStartTs = null;
    this.lastSpikeTs = null;
    this.spikeCount = 0;
    this.postSpikeFreezeStartTs = null;

    this.centerLookStartTs = null;
  }

  /**
   * Evaluates one frame during normal active tracking.
   * @param {{x:number, y:number} | null} nose - Mirrored nose point (0..1), or null if face not detected
   * @param {{minX:number, maxX:number, minY:number, maxY:number}} calibration
   * @param {number} nowMs
   */
  evaluateFrame(nose, calibration, nowMs = Date.now()) {
    const t = this.thresholds;
    const cal = calibration || { minX: 0.38, maxX: 0.62, minY: 0.38, maxY: 0.62 };

    // --- Trigger A: Out-of-frame OR sudden drop below calibrated lower bound (4+ seconds) ---
    const isMissing = !nose;
    const isBelowBound = Boolean(nose && nose.y > Math.min(0.98, cal.maxY + t.dropLowerMargin));

    if (isMissing || isBelowBound) {
      if (this.dropStartTs === null) {
        this.dropStartTs = nowMs;
        this.dropKind = isMissing ? 'out_of_frame' : 'below_bound';
      }
      const dropElapsedMs = nowMs - this.dropStartTs;
      if (dropElapsedMs >= t.dropOutMs) {
        const sec = Math.round(dropElapsedMs / 1000);
        const detail =
          this.dropKind === 'out_of_frame'
            ? `User out of camera frame for ${sec}s`
            : `Sudden drop below calibrated range for ${sec}s`;
        return {
          triggered: true,
          triggerType: 'TRIGGER_A',
          elapsedMs: dropElapsedMs,
          reason: detail,
        };
      }
    } else {
      this.dropStartTs = null;
      this.dropKind = null;
    }

    // --- Trigger B: High-amplitude erratic spikes (3+ seconds) followed by prolonged freeze ---
    if (nose) {
      if (this.prevRaw) {
        const delta = Math.hypot(nose.x - this.prevRaw.x, nose.y - this.prevRaw.y);

        if (delta >= t.spikeDeltaThreshold) {
          if (this.spikeStartTs === null) {
            this.spikeStartTs = nowMs;
            this.spikeCount = 0;
          }
          this.lastSpikeTs = nowMs;
          this.spikeCount += 1;
          this.postSpikeFreezeStartTs = null;
        } else if (this.spikeStartTs !== null) {
          const spikeSpanMs = (this.lastSpikeTs || nowMs) - this.spikeStartTs;

          // Had sustained erratic spikes for 3+ seconds? Check for prolonged freeze/unresponsiveness
          if (spikeSpanMs >= t.spikeDurationMs && this.spikeCount >= 4) {
            if (delta <= t.freezeDeltaMax) {
              if (this.postSpikeFreezeStartTs === null) {
                this.postSpikeFreezeStartTs = this.lastSpikeTs || nowMs;
              }
              const freezeMs = nowMs - this.postSpikeFreezeStartTs;
              if (freezeMs >= t.freezeAfterSpikeMs) {
                return {
                  triggered: true,
                  triggerType: 'TRIGGER_B',
                  elapsedMs: spikeSpanMs + freezeMs,
                  reason: `High-amplitude erratic spikes (${Math.round(spikeSpanMs / 1000)}s) followed by unresponsiveness`,
                };
              }
            } else {
              // Deliberate smooth recovery motion -> clear spike episode
              this.clearSpikeState();
            }
          } else if (nowMs - (this.lastSpikeTs || nowMs) > 1500) {
            // Brief isolated jolt that stopped cleanly -> reset
            this.clearSpikeState();
          }
        }
      }
      this.prevRaw = { x: nose.x, y: nose.y };
    } else if (this.spikeStartTs !== null) {
      // Face vanished right after 3+ seconds of spikes -> counts as freeze/unresponsive too
      const spikeSpanMs = (this.lastSpikeTs || nowMs) - this.spikeStartTs;
      if (spikeSpanMs >= t.spikeDurationMs && this.spikeCount >= 4) {
        if (this.postSpikeFreezeStartTs === null) {
          this.postSpikeFreezeStartTs = nowMs;
        }
        const freezeMs = nowMs - this.postSpikeFreezeStartTs;
        if (freezeMs >= t.freezeAfterSpikeMs) {
          return {
            triggered: true,
            triggerType: 'TRIGGER_B',
            elapsedMs: spikeSpanMs + freezeMs,
            reason: `High-amplitude erratic spikes (${Math.round(spikeSpanMs / 1000)}s) followed by loss of presence`,
          };
        }
      }
    }

    return {
      triggered: false,
      triggerType: null,
      dropElapsedMs: this.dropStartTs ? nowMs - this.dropStartTs : 0,
      spikeElapsedMs:
        this.spikeStartTs && this.lastSpikeTs ? this.lastSpikeTs - this.spikeStartTs : 0,
    };
  }

  clearSpikeState() {
    this.spikeStartTs = null;
    this.lastSpikeTs = null;
    this.spikeCount = 0;
    this.postSpikeFreezeStartTs = null;
  }

  /**
   * During Phase 1 (6s soft check-in), returns true once the user steadily looks
   * back inside the central portion of their calibrated range ("look at the screen").
   */
  evaluateCheckinRecovery(nose, calibration, nowMs = Date.now()) {
    if (!nose) {
      this.centerLookStartTs = null;
      return { recovered: false, progress: 0 };
    }

    const cal = calibration || { minX: 0.38, maxX: 0.62, minY: 0.38, maxY: 0.62 };
    const normX = (nose.x - cal.minX) / Math.max(0.01, cal.maxX - cal.minX);
    const normY = (nose.y - cal.minY) / Math.max(0.01, cal.maxY - cal.minY);
    const lookingAtScreen = normX >= 0.15 && normX <= 0.85 && normY >= 0.15 && normY <= 0.85;

    if (!lookingAtScreen) {
      this.centerLookStartTs = null;
      return { recovered: false, progress: 0 };
    }

    if (this.centerLookStartTs === null) {
      this.centerLookStartTs = nowMs;
      return { recovered: false, progress: 0 };
    }

    const elapsed = nowMs - this.centerLookStartTs;
    const progress = Math.min(1, elapsed / this.thresholds.lookRecoveryMs);
    return {
      recovered: progress >= 1,
      progress,
    };
  }
}
