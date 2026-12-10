// Qoldau Minimal High-Contrast Floating Status HUD (Shadow DOM Isolated)
// Shows ONLY essential state:
//   1. Tracking Active / Paused (click to toggle)
//   2. Current Mode (Cursor / Scroll / Hints)
//   3. Mic Status (On / Standby / Off)
//   4. Quick SOS access (deliberate 1.5s hold prevents false alarms)
// Plus a subtle Safe Rest Corner indicator (top-left) for hands-free pause/resume.

import { t } from '../shared/i18n.js';

const SOS_HOLD_MS = 1400;

export class QoldauFloatingHud {
  constructor(rootLayer, { onAction = () => {} } = {}) {
    this.rootLayer = rootLayer;
    this.onAction = onAction;
    this.state = {
      trackingActive: false,
      paused: false,
      controlMode: 'cursor',
      hintsVisible: false,
      micState: 'off',
      lang: 'en-US',
      highContrastHud: true,
      hudVisible: true,
      faceLost: false,
      sosPhase: 'normal',
    };

    this.sosHoldTimer = null;
    this.sosHoldStart = 0;
    this.sosHoldRaf = null;
    this.sosHintTimer = null;

    this.buildDom();
    this.render();
  }

  buildDom() {
    this.hudEl = document.createElement('div');
    this.hudEl.className = 'qoldau-hud-pill is-high-contrast';
    this.hudEl.setAttribute('role', 'region');
    this.hudEl.setAttribute('aria-label', 'Qoldau Hands-Free Status');

    // 1. Tracking Active / Paused toggle button
    this.trackBtn = document.createElement('button');
    this.trackBtn.type = 'button';
    this.trackBtn.className = 'qoldau-hud-btn qoldau-hud-track';
    this.trackBtn.title = 'Click or press Alt+Shift+P to Pause / Resume tracking';
    this.trackDot = document.createElement('span');
    this.trackDot.className = 'qoldau-hud-dot';
    this.trackText = document.createElement('span');
    this.trackText.textContent = 'Ready';
    this.trackBtn.append(this.trackDot, this.trackText);
    this.trackBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      // HUD lives in an open shadow root; ignore synthetic events from webpage scripts.
      if (!e.isTrusted) return;
      this.onAction('TOGGLE_PAUSE');
    });

    // 2. Mode pill (Cursor / Scroll) + Hints toggle
    this.modeBtn = document.createElement('button');
    this.modeBtn.type = 'button';
    this.modeBtn.className = 'qoldau-hud-btn qoldau-hud-mode';
    this.modeBtn.title = 'Switch between Virtual Cursor and Smooth Auto-Scroll Mode';
    this.modeBtn.textContent = 'Cursor';
    this.modeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!e.isTrusted) return;
      this.onAction('CYCLE_MODE');
    });

    this.hintsBtn = document.createElement('button');
    this.hintsBtn.type = 'button';
    this.hintsBtn.className = 'qoldau-hud-btn qoldau-hud-hints';
    this.hintsBtn.title = 'Toggle numbered clickable hints';
    this.hintsBtn.textContent = 'Hints';
    this.hintsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!e.isTrusted) return;
      this.onAction('TOGGLE_HINTS');
    });

    // 3. Mic status pill (compact, non-cluttered)
    this.micBadge = document.createElement('span');
    this.micBadge.className = 'qoldau-hud-mic';
    this.micDot = document.createElement('span');
    this.micDot.className = 'qoldau-hud-dot';
    this.micText = document.createElement('span');
    this.micText.textContent = 'Mic Off';
    this.micBadge.append(this.micDot, this.micText);

    // 4. Deliberate Hold Quick SOS button (prevents accidental triggers!)
    this.sosBtn = document.createElement('button');
    this.sosBtn.type = 'button';
    this.sosBtn.className = 'qoldau-hud-btn qoldau-hud-sos';
    this.sosBtn.title = 'Hold 1.4s to trigger Emergency SOS Alert';
    this.sosFill = document.createElement('span');
    this.sosFill.className = 'qoldau-hud-sos-fill';
    this.sosLabel = document.createElement('span');
    this.sosLabel.className = 'qoldau-hud-sos-label';
    this.sosLabel.textContent = 'SOS';
    this.sosBtn.append(this.sosFill, this.sosLabel);

    const startSosHold = (e) => {
      e.stopPropagation();
      // A webpage script must never be able to fake an SOS (it would alert the caregiver).
      if (!e.isTrusted) return;
      if (this.state.sosPhase !== 'normal') {
        this.onAction('CANCEL_SOS', { source: 'hud_button' });
        return;
      }
      this.cancelSosHold();
      this.sosHoldStart = performance.now();
      this.sosBtn.classList.add('is-holding');
      const tick = (now) => {
        const p = Math.min(1, (now - this.sosHoldStart) / SOS_HOLD_MS);
        this.sosFill.style.transform = `scaleX(${p.toFixed(3)})`;
        if (p >= 1) {
          this.cancelSosHold();
          this.onAction('TRIGGER_SOS', { reason: 'HUD Quick SOS deliberate hold', immediate: false });
          return;
        }
        this.sosHoldRaf = window.requestAnimationFrame(tick);
      };
      this.sosHoldRaf = window.requestAnimationFrame(tick);
    };

    const endSosHold = (e) => {
      e.stopPropagation();
      if (!this.sosHoldStart) return;
      const held = performance.now() - this.sosHoldStart;
      this.cancelSosHold();
      if (held < SOS_HOLD_MS && this.state.sosPhase === 'normal') {
        this.showSosHoldHint();
      }
    };

    this.sosBtn.addEventListener('pointerdown', startSosHold);
    this.sosBtn.addEventListener('pointerup', endSosHold);
    this.sosBtn.addEventListener('pointerleave', endSosHold);
    this.sosBtn.addEventListener('pointercancel', endSosHold);

    this.hudEl.append(this.trackBtn, this.modeBtn, this.hintsBtn, this.micBadge, this.sosBtn);

    // Subtle Safe Rest Corner indicator (top-left) for hands-free Pause/Resume
    this.cornerEl = document.createElement('div');
    this.cornerEl.className = 'qoldau-safe-corner';
    this.cornerBar = document.createElement('div');
    this.cornerBar.className = 'qoldau-safe-corner-fill';
    this.cornerLabel = document.createElement('span');
    this.cornerLabel.className = 'qoldau-safe-corner-label';
    this.cornerLabel.textContent = 'Hold to Pause';
    this.cornerEl.append(this.cornerBar, this.cornerLabel);

    this.rootLayer.append(this.hudEl, this.cornerEl);
  }

  showSosHoldHint() {
    this.sosLabel.textContent = t(this.state.lang, 'hudHoldSos');
    if (this.sosHintTimer !== null) window.clearTimeout(this.sosHintTimer);
    this.sosHintTimer = window.setTimeout(() => {
      this.sosHintTimer = null;
      this.sosLabel.textContent =
        this.state.sosPhase !== 'normal' ? t(this.state.lang, 'hudStopSos') : t(this.state.lang, 'hudSos');
    }, 1400);
  }

  cancelSosHold() {
    this.sosHoldStart = 0;
    if (this.sosHoldRaf !== null) {
      window.cancelAnimationFrame(this.sosHoldRaf);
      this.sosHoldRaf = null;
    }
    this.sosBtn.classList.remove('is-holding');
    this.sosFill.style.transform = 'scaleX(0)';
  }

  updateState(nextPartial = {}) {
    this.state = { ...this.state, ...nextPartial };
    this.render();
  }

  updateSafeCorner({ visible = false, progress = 0, paused = false } = {}) {
    if (!this.cornerEl) return;
    this.cornerEl.classList.toggle('is-visible', Boolean(visible));
    this.cornerBar.style.transform = `scaleX(${Math.max(0, Math.min(1, progress)).toFixed(3)})`;
    this.cornerLabel.textContent = paused ? t(this.state.lang, 'cornerResume') : t(this.state.lang, 'cornerPause');
  }

  /**
   * Allows gaze/head dwell directly over the HUD SOS button (1.4s hold) as a physical hands-free trigger.
   */
  getSosButtonRect() {
    return this.sosBtn ? this.sosBtn.getBoundingClientRect() : null;
  }

  setSosDwellProgress(progress = 0) {
    const clamped = Math.max(0, Math.min(1, Number(progress) || 0));
    this.sosBtn.classList.toggle('is-holding', clamped > 0.02);
    this.sosFill.style.transform = `scaleX(${clamped.toFixed(3)})`;
  }

  render() {
    const s = this.state;
    const lang = s.lang || 'en-US';
    this.hudEl.hidden = s.hudVisible === false;
    this.hudEl.classList.toggle('is-high-contrast', Boolean(s.highContrastHud));

    // Tracking state
    let trackLabel = t(lang, 'hudStandby');
    let trackState = 'idle';
    if (s.paused) {
      trackLabel = t(lang, 'hudPaused');
      trackState = 'paused';
    } else if (s.trackingActive) {
      trackLabel = s.faceLost ? t(lang, 'hudNoFace') : t(lang, 'hudActive');
      trackState = s.faceLost ? 'warn' : 'active';
    }
    this.trackBtn.dataset.state = trackState;
    this.trackText.textContent = trackLabel;

    // Mode pill
    const modeLabel = s.controlMode === 'scroll' ? t(lang, 'hudScroll') : t(lang, 'hudCursor');
    this.modeBtn.textContent = modeLabel;
    this.modeBtn.dataset.mode = s.controlMode;

    // Hints pill
    this.hintsBtn.dataset.active = String(Boolean(s.hintsVisible));
    this.hintsBtn.textContent = s.hintsVisible ? t(lang, 'hudHintsOn') : t(lang, 'hudHints');

    // Mic state
    const micMap = {
      listening: [t(lang, 'hudMicLive'), 'live'],
      speaking: [t(lang, 'hudSpeaking'), 'live'],
      standby: [t(lang, 'hudMicReady'), 'standby'],
      off: [t(lang, 'hudMicOff'), 'off'],
    };
    const [mLabel, mState] = micMap[s.micState] || micMap.off;
    this.micBadge.dataset.state = mState;
    this.micText.textContent = mLabel;

    // SOS state
    const sosActive = s.sosPhase !== 'normal';
    this.sosBtn.dataset.active = String(sosActive);
    if (!this.sosHintTimer) {
      this.sosLabel.textContent = sosActive ? t(lang, 'hudStopSos') : t(lang, 'hudSos');
    }
  }
}
