// Qoldau first-run setup guide.
// A short, skippable 5-step dialog: language → camera & mic → head mouse →
// voice → done. Each step calls the same functions as the regular side-panel
// buttons, so the guide never duplicates feature logic. It opens automatically
// once (until finished or skipped) and can be reopened with the "?" button.

export const ONBOARDING_STORAGE_KEY = 'qoldauOnboardingDone';
export const ONBOARDING_STEPS = Object.freeze(['welcome', 'permissions', 'head', 'voice', 'done']);

/** Pure step state machine (unit-tested). */
export class OnboardingFlow {
  constructor({ storage = globalThis.chrome?.storage?.local } = {}) {
    this.storage = storage;
    this.index = 0;
  }

  get step() {
    return ONBOARDING_STEPS[this.index];
  }

  get isFirst() {
    return this.index === 0;
  }

  get isLast() {
    return this.index === ONBOARDING_STEPS.length - 1;
  }

  next() {
    if (!this.isLast) this.index += 1;
    return this.step;
  }

  back() {
    if (!this.isFirst) this.index -= 1;
    return this.step;
  }

  reset() {
    this.index = 0;
  }

  async shouldAutoOpen() {
    try {
      const stored = await this.storage.get(ONBOARDING_STORAGE_KEY);
      return !stored?.[ONBOARDING_STORAGE_KEY];
    } catch {
      return false;
    }
  }

  async markDone() {
    try {
      await this.storage.set({ [ONBOARDING_STORAGE_KEY]: true });
    } catch {
      // Storage optional
    }
  }
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'text') node.textContent = value;
    else if (key === 'class') node.className = value;
    else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) if (child) node.append(child);
  return node;
}

/**
 * Builds the guide dialog and returns { open, close, flow }.
 * @param {object} deps
 * @param {(key: string) => string} deps.tr translation lookup for the current UI language
 * @param {object} deps.actions side-panel actions the steps trigger
 */
export function mountOnboarding({ tr, actions, storage, root = document.body }) {
  const flow = new OnboardingFlow({ storage });
  let lastFocus = null;

  const dialog = el('div', {
    id: 'onboarding-dialog',
    class: 'onboarding-backdrop',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': 'onboarding-title',
  });
  dialog.hidden = true;
  const card = el('div', { class: 'onboarding-card frosted-card' });
  const progress = el('p', { id: 'onboarding-progress', class: 'onboarding-progress' });
  const title = el('h2', { id: 'onboarding-title', class: 'onboarding-title' });
  const body = el('p', { id: 'onboarding-text', class: 'onboarding-text' });
  const stepActions = el('div', { class: 'onboarding-step-actions' });
  const status = el('p', { id: 'onboarding-status', class: 'onboarding-status', 'aria-live': 'polite' });
  const backBtn = el('button', { id: 'onboarding-back', type: 'button', class: 'soft-btn' });
  const nextBtn = el('button', { id: 'onboarding-next', type: 'button', class: 'gradient-cta-btn' });
  const skipBtn = el('button', { id: 'onboarding-skip', type: 'button', class: 'link-btn' });
  const nav = el('div', { class: 'onboarding-nav' }, [backBtn, nextBtn]);
  card.append(progress, title, body, stepActions, status, nav, skipBtn);
  dialog.append(card);
  root.append(dialog);

  const actionButton = (id, labelKey, handler) => {
    const btn = el('button', { id, type: 'button', class: 'soft-btn onboarding-action', text: tr(labelKey) });
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const msg = await handler();
        if (typeof msg === 'string') status.textContent = msg;
      } catch (err) {
        status.textContent = String(err?.message || err);
      } finally {
        btn.disabled = false;
      }
    });
    return btn;
  };

  async function renderPermissionStatus() {
    const state = await actions.checkPermissions();
    status.textContent = state.camera && state.microphone ? tr('obPermGranted') : tr('obPermNeeded');
  }

  function render() {
    const step = flow.step;
    const n = flow.index + 1;
    progress.textContent = tr('obStep').replace('{n}', n).replace('{total}', ONBOARDING_STEPS.length);
    const keyIndex = n;
    title.textContent = tr(`obTitle${keyIndex}`);
    body.textContent = tr(`obText${keyIndex}`);
    stepActions.replaceChildren();
    status.textContent = '';

    if (step === 'welcome') {
      for (const [code, label] of [
        ['en-US', 'English'],
        ['ru-RU', 'Русский'],
        ['kk-KZ', 'Қазақша'],
      ]) {
        const btn = el('button', {
          type: 'button',
          class: 'soft-btn onboarding-action',
          'data-lang': code,
          'aria-pressed': String(actions.getLanguage() === code),
          text: label,
        });
        btn.addEventListener('click', async () => {
          await actions.setLanguage(code);
          render();
        });
        stepActions.append(btn);
      }
    } else if (step === 'permissions') {
      stepActions.append(
        actionButton('onboarding-allow', 'obAllowBtn', async () => {
          await actions.openPermissions();
          return tr('obPermOpened');
        }),
        actionButton('onboarding-recheck', 'obRecheckBtn', async () => {
          await renderPermissionStatus();
        })
      );
      renderPermissionStatus();
    } else if (step === 'head') {
      stepActions.append(
        actionButton('onboarding-start-head', 'obStartHead', async () => {
          await actions.startHeadTracking();
          return tr('obHeadStarted');
        }),
        actionButton('onboarding-calibrate', 'obCalibrate', async () => {
          const ok = await actions.startCalibration();
          return ok ? tr('obCalibrating') : tr('obStartHeadFirst');
        })
      );
    } else if (step === 'voice') {
      stepActions.append(
        actionButton('onboarding-start-voice', 'obStartVoice', async () => {
          await actions.startVoice();
          return tr('obVoiceStarted');
        })
      );
    }

    backBtn.textContent = tr('obBack');
    backBtn.hidden = flow.isFirst;
    nextBtn.textContent = flow.isLast ? tr('obFinish') : tr('obNext');
    skipBtn.textContent = tr('obSkip');
    skipBtn.hidden = flow.isLast;
  }

  async function close() {
    dialog.hidden = true;
    await flow.markDone();
    lastFocus?.focus?.();
  }

  function open() {
    lastFocus = document.activeElement;
    flow.reset();
    render();
    dialog.hidden = false;
    nextBtn.focus();
  }

  backBtn.addEventListener('click', () => {
    flow.back();
    render();
    nextBtn.focus();
  });
  nextBtn.addEventListener('click', () => {
    if (flow.isLast) {
      close();
      return;
    }
    flow.next();
    render();
    nextBtn.focus();
  });
  skipBtn.addEventListener('click', close);
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
  });

  return { open, close, flow, render, shouldAutoOpen: () => flow.shouldAutoOpen() };
}
