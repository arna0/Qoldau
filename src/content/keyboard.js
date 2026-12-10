// Qoldau on-screen keyboard (Shadow DOM, docked at the bottom of the page).
// Big keys that the head pointer can snap to and dwell-click, EN / RU / KZ
// layouts, automatic capitals, and three word suggestions above the keys.
// It types into the page field the person last selected.

import { t } from '../shared/i18n.js';
import { setNativeInputValue } from './domUtils.js';
import {
  KEYBOARD_LANGS,
  KEYBOARD_LAYOUTS,
  SYMBOL_ROWS,
  createWordMemory,
  currentWord,
  shouldAutoCapitalize,
  suggestWords,
} from '../shared/wordSuggest.js';

function textOf(el) {
  return el.isContentEditable ? el.textContent || '' : String(el.value ?? '');
}

function caretOf(el) {
  if (!el.isContentEditable) {
    try {
      if (typeof el.selectionStart === 'number' && el.selectionStart !== null) {
        return { start: el.selectionStart, end: el.selectionEnd ?? el.selectionStart };
      }
    } catch {
      // email / number inputs have no selection API
    }
  }
  const len = textOf(el).length;
  return { start: len, end: len };
}

// Replace [start, end) with `insert`, move the caret after it and notify the page.
export function replaceText(el, start, end, insert, inputType = 'insertText') {
  const text = textOf(el);
  const next = text.slice(0, start) + insert + text.slice(end);
  setNativeInputValue(el, next);
  const caret = start + insert.length;
  try {
    el.setSelectionRange?.(caret, caret);
  } catch {
    // ignore
  }
  const init = { bubbles: true, cancelable: true, data: insert || null, inputType };
  el.dispatchEvent(typeof InputEvent === 'function' ? new InputEvent('input', init) : new Event('input', init));
  return next;
}

export class OnScreenKeyboard {
  constructor(
    rootLayer,
    {
      getTarget = () => null,
      onSubmit = () => {},
      onWord = () => {},
      getLang = () => 'en-US',
      onVisibility = () => {},
    } = {}
  ) {
    this.rootLayer = rootLayer;
    this.getTarget = getTarget;
    this.onSubmit = onSubmit;
    this.onWord = onWord;
    this.getLang = getLang;
    this.onVisibility = onVisibility;
    this.lang = 'en-US';
    this.symbols = false;
    this.shift = false; // one capital, pressed by hand
    this.shiftLocked = false; // caps lock
    this.autoShift = false; // start of the field or of a sentence
    this.memory = createWordMemory();
    this.build();
  }

  get visible() {
    return !this.panel.hidden;
  }

  build() {
    this.panel = document.createElement('div');
    this.panel.className = 'qoldau-kb';
    this.panel.hidden = true;
    this.panel.setAttribute('role', 'group');

    const top = document.createElement('div');
    top.className = 'qoldau-kb-top';
    this.suggestEl = document.createElement('div');
    this.suggestEl.className = 'qoldau-kb-suggest';
    this.hintEl = document.createElement('div');
    this.hintEl.className = 'qoldau-kb-hint';
    this.closeBtn = this.makeKey('✕', { action: 'close' });
    this.closeBtn.classList.add('qoldau-kb-close');
    top.append(this.suggestEl, this.hintEl, this.closeBtn);

    this.rowsEl = document.createElement('div');
    this.rowsEl.className = 'qoldau-kb-rows';
    this.panel.append(top, this.rowsEl);

    // Keep the caret in the page field when keys are pressed with a real mouse.
    const keepFocus = (e) => e.preventDefault();
    this.panel.addEventListener('mousedown', keepFocus);
    this.panel.addEventListener('pointerdown', keepFocus);
    this.panel.addEventListener('click', (e) => {
      // Webpage scripts can reach this open shadow root: only real clicks count.
      // Head-pointer clicks come in through activate().
      if (!e.isTrusted) return;
      const key = e.target.closest?.('[data-kb]');
      if (key) this.activate(key);
    });
    this.rootLayer.appendChild(this.panel);
    window.addEventListener('resize', () => {
      if (this.visible) this.fitToViewport();
    });
  }

  makeKey(label, data) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'qoldau-kb-key';
    btn.textContent = label;
    btn.dataset.kb = '1';
    for (const [k, v] of Object.entries(data)) btn.dataset[k] = v;
    return btn;
  }

  tr(key) {
    return t(this.lang, key);
  }

  get upper() {
    return !this.symbols && (this.shift || this.shiftLocked || this.autoShift);
  }

  render() {
    const rows = this.symbols ? SYMBOL_ROWS : KEYBOARD_LAYOUTS[this.lang].rows;
    const upper = this.upper;
    const rowEls = rows.map((chars, i) => {
      const row = document.createElement('div');
      row.className = 'qoldau-kb-row';
      const lastLetterRow = i === rows.length - 1;
      if (lastLetterRow && !this.symbols) {
        const shiftKey = this.makeKey('⇧', { action: 'shift' });
        shiftKey.classList.add('qoldau-kb-wide');
        shiftKey.setAttribute('aria-pressed', String(upper));
        shiftKey.setAttribute('aria-label', 'Shift');
        row.appendChild(shiftKey);
      }
      for (const ch of chars) {
        row.appendChild(this.makeKey(upper ? ch.toUpperCase() : ch, { char: ch }));
      }
      if (lastLetterRow) {
        const bs = this.makeKey('⌫', { action: 'backspace' });
        bs.classList.add('qoldau-kb-wide');
        bs.setAttribute('aria-label', this.tr('kbBackspace'));
        row.appendChild(bs);
      }
      return row;
    });

    const bottom = document.createElement('div');
    bottom.className = 'qoldau-kb-row';
    const mode = this.makeKey(this.symbols ? 'АБВ' : '123', { action: 'symbols' });
    if (this.symbols && this.lang === 'en-US') mode.textContent = 'ABC';
    mode.classList.add('qoldau-kb-wide');
    const lang = this.makeKey(`🌐 ${KEYBOARD_LAYOUTS[this.lang].label}`, { action: 'lang' });
    lang.classList.add('qoldau-kb-wide');
    lang.setAttribute('aria-label', this.tr('kbLanguage'));
    const space = this.makeKey(this.tr('kbSpace'), { action: 'space' });
    space.classList.add('qoldau-kb-space');
    const dot = this.makeKey('.', { char: '.' });
    const enter = this.makeKey('⏎', { action: 'enter' });
    enter.classList.add('qoldau-kb-wide', 'qoldau-kb-enter');
    enter.setAttribute('aria-label', this.tr('kbEnter'));
    bottom.append(mode, lang, space, dot, enter);

    this.closeBtn.setAttribute('aria-label', this.tr('kbClose'));
    this.panel.setAttribute('aria-label', this.tr('kbTitle'));
    this.rowsEl.replaceChildren(...rowEls, bottom);
    this.refreshSuggestions();
  }

  refreshSuggestions() {
    const target = this.getTarget();
    let prefix = '';
    this.autoShift = false;
    if (target) {
      const before = textOf(target).slice(0, caretOf(target).start);
      prefix = currentWord(before).prefix;
      this.autoShift = shouldAutoCapitalize(before);
    }
    this.updateCase();
    this.hintEl.textContent = target ? '' : this.tr('kbNoField');
    const words = target ? suggestWords(prefix, this.lang, { learned: this.memory.words() }) : [];
    this.suggestEl.replaceChildren(
      ...words.map((w) => {
        const chip = this.makeKey(w, { action: 'suggest', word: w });
        chip.classList.add('qoldau-kb-chip');
        return chip;
      })
    );
  }

  updateCase() {
    const upper = this.upper;
    for (const key of this.rowsEl.querySelectorAll('[data-char]')) {
      const ch = key.dataset.char;
      key.textContent = upper ? ch.toUpperCase() : ch;
    }
    this.rowsEl
      .querySelector('[data-action="shift"]')
      ?.setAttribute('aria-pressed', String(this.shift || this.shiftLocked));
  }

  show(lang) {
    const want = KEYBOARD_LANGS.includes(lang)
      ? lang
      : KEYBOARD_LANGS.includes(this.getLang())
        ? this.getLang()
        : 'en-US';
    this.lang = want;
    this.symbols = false;
    this.shiftLocked = false;
    this.panel.hidden = false;
    this.fitToViewport();
    this.render();
    this.keepTargetVisible();
    this.onVisibility(true);
  }

  hide() {
    if (this.panel.hidden) return;
    this.panel.hidden = true;
    this.onVisibility(false);
  }

  toggle(lang) {
    if (this.visible) this.hide();
    else this.show(lang);
    return this.visible;
  }

  // Center inside the visible page width (without the page scrollbar).
  fitToViewport() {
    const vw = document.documentElement?.clientWidth || window.innerWidth;
    const width = Math.min(1100, vw);
    this.panel.style.width = `${width}px`;
    this.panel.style.left = `${Math.max(0, Math.round((vw - width) / 2))}px`;
  }

  keepTargetVisible() {
    const target = this.getTarget();
    if (!target) return;
    const panelTop = this.panel.getBoundingClientRect().top;
    const rect = target.getBoundingClientRect();
    if (rect.bottom > panelTop - 12) {
      try {
        window.scrollBy({ top: rect.bottom - panelTop + 48, behavior: 'instant' });
      } catch {
        // Some pages lock scrolling; the field may stay partly covered.
      }
    }
  }

  owns(el) {
    return Boolean(el && this.panel.contains(el));
  }

  // Keys and suggestion chips as head-pointer targets.
  targets() {
    if (!this.visible) return [];
    return [...this.panel.querySelectorAll('[data-kb]')].map((el) => ({ el, rect: el.getBoundingClientRect() }));
  }

  // True when a page element sits under the keyboard (so the pointer ignores it).
  covers(rect) {
    if (!this.visible) return false;
    const box = this.panel.getBoundingClientRect();
    const cy = rect.top + rect.height / 2;
    const cx = rect.left + rect.width / 2;
    return cy >= box.top && cy <= box.bottom && cx >= box.left && cx <= box.right;
  }

  activate(key) {
    const { action, char, word } = key.dataset;
    if (action === 'close') {
      this.hide();
      return { ok: true, action };
    }
    if (action === 'lang') {
      this.lang = KEYBOARD_LANGS[(KEYBOARD_LANGS.indexOf(this.lang) + 1) % KEYBOARD_LANGS.length];
      this.symbols = false;
      this.render();
      return { ok: true, action, lang: this.lang };
    }
    if (action === 'symbols') {
      this.symbols = !this.symbols;
      this.render();
      return { ok: true, action };
    }
    if (action === 'shift') {
      // Tap: one capital letter. Tap again while on: caps lock. Third tap: off.
      if (this.shiftLocked) {
        this.shiftLocked = false;
        this.shift = false;
      } else if (this.shift) {
        this.shiftLocked = true;
      } else {
        this.shift = true;
      }
      this.updateCase();
      return { ok: true, action };
    }

    const target = this.getTarget();
    if (!target) {
      this.refreshSuggestions();
      return { ok: false, error: 'NO_FIELD' };
    }
    try {
      target.focus({ preventScroll: true });
    } catch {
      // ignore
    }
    const { start, end } = caretOf(target);
    const before = textOf(target).slice(0, start);

    if (char) {
      if (start === end && /[\s.,!?]/.test(char)) this.finishWord(before);
      const capital = !this.symbols && (this.shift || this.shiftLocked || shouldAutoCapitalize(before));
      replaceText(target, start, end, capital ? char.toUpperCase() : char);
      if (this.shift && !this.shiftLocked) this.shift = false;
    } else if (action === 'space') {
      this.finishWord(before);
      replaceText(target, start, end, ' ');
    } else if (action === 'backspace') {
      if (start !== end) replaceText(target, start, end, '', 'deleteContentBackward');
      else if (start > 0) replaceText(target, start - 1, start, '', 'deleteContentBackward');
    } else if (action === 'suggest' && word) {
      const { start: wordStart } = currentWord(before);
      replaceText(target, wordStart, end, `${word} `);
      this.finishWord(word, { force: true });
    } else if (action === 'enter') {
      this.finishWord(before);
      if (target instanceof HTMLTextAreaElement || target.isContentEditable) {
        replaceText(target, start, end, '\n', 'insertLineBreak');
      } else {
        this.onSubmit(target);
      }
    }
    this.refreshSuggestions();
    return { ok: true, action: action || 'char', text: textOf(target) };
  }

  finishWord(textOrWord, { force = false } = {}) {
    const word = force ? textOrWord : currentWord(textOrWord).prefix;
    if (!word) return;
    const target = this.getTarget();
    const secret =
      target &&
      (String(target.getAttribute?.('type') || '').toLowerCase() === 'password' ||
        /(cc-|password|one-time-code)/i.test(target.getAttribute?.('autocomplete') || ''));
    if (!secret) this.memory.learn(word);
    this.onWord();
  }
}
