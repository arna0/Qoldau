// Side-panel wiring for adaptive dwell (see shared/adaptiveDwell.js):
// the checkbox, the live status line, persistence and log messages.

import { AdaptiveDwell, ADAPTIVE_DWELL_STORAGE_KEY } from '../shared/adaptiveDwell.js';
import { format } from '../shared/i18n.js';

export function initAdaptiveDwellUI({
  tr,
  appendLog = () => {},
  applyEffectiveMs = () => {},
  storage = globalThis.chrome?.storage?.local,
}) {
  const check = document.getElementById('adaptive-dwell-check');
  const status = document.getElementById('adaptive-dwell-status');
  const resetBtn = document.getElementById('adaptive-dwell-reset-btn');
  let model = new AdaptiveDwell();

  function save() {
    try {
      storage?.set({ [ADAPTIVE_DWELL_STORAGE_KEY]: model.toJSON() })?.catch?.(() => {});
    } catch {
      // Optional storage
    }
  }

  function render() {
    if (check) check.checked = model.enabled;
    if (resetBtn) resetBtn.hidden = !model.enabled;
    if (!status) return;
    if (!model.enabled) {
      status.textContent = tr('adaptiveDwellOff');
      return;
    }
    const now = format(tr('adaptiveDwellOn'), { ms: model.effectiveMs(), base: model.baseMs });
    const stats = format(tr('adaptiveDwellStats'), {
      clicks: model.clicks,
      corrections: model.corrections,
      struggles: model.struggles,
    });
    status.textContent = `${now} · ${stats}`;
  }

  function apply() {
    applyEffectiveMs(model.effectiveMs());
    render();
  }

  function announce(change) {
    if (!change) return;
    const key = change.reason === 'correction' ? 'adaptiveDwellLonger' : 'adaptiveDwellShorter';
    appendLog('HEAD', format(tr(key), { ms: change.toMs }));
  }

  check?.addEventListener('change', () => {
    model.setEnabled(check.checked);
    save();
    apply();
  });

  resetBtn?.addEventListener('click', () => {
    model.reset();
    save();
    apply();
  });

  render();

  return {
    get model() {
      return model;
    },
    load(saved) {
      model = new AdaptiveDwell(saved);
      render();
    },
    // The parent picked a preset (or settings were restored).
    setBase(ms) {
      if (model.baseMs !== ms) {
        model.setBase(ms);
        save();
      }
      apply();
    },
    observe(targetId, progress, nowMs) {
      model.observe(targetId, progress, nowMs);
    },
    dwellClicked(targetId, nowMs = Date.now()) {
      const change = model.recordClick(targetId, nowMs);
      save();
      if (change) {
        announce(change);
        apply();
      } else {
        render();
      }
      return change;
    },
    corrected(nowMs = Date.now()) {
      const before = model.corrections;
      const change = model.recordCorrection(nowMs);
      if (model.corrections !== before) save();
      if (change) {
        announce(change);
        apply();
      } else {
        render();
      }
      return change;
    },
    render,
  };
}
