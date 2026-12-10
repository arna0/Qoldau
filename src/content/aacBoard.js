// AAC phrase board on the page: big picture tiles the head pointer can reach.
// Selecting a tile says the phrase out loud (through the side panel's voice,
// see speak()) and shows it in large text for the people nearby.

import { DockPanel } from './dockPanel.js';
import { t } from '../shared/i18n.js';
import { KEYBOARD_LANGS, KEYBOARD_LAYOUTS } from '../shared/wordSuggest.js';
import { AAC_CATEGORIES, AAC_CUSTOM_LABEL, boardTiles, cleanBoard } from '../shared/aacPhrases.js';

export class AacBoard extends DockPanel {
  constructor(rootLayer, { getLang = () => 'en-US', speak = async () => {}, onVisibility = () => {} } = {}) {
    super(rootLayer, { className: 'qoldau-aac', onVisibility });
    this.getLang = getLang;
    this.speak = speak;
    this.lang = 'en-US';
    this.category = AAC_CATEGORIES[0].id;
    this.board = cleanBoard(null);

    const top = document.createElement('div');
    top.className = 'qoldau-kb-top qoldau-aac-cats';
    this.catsEl = document.createElement('div');
    this.catsEl.className = 'qoldau-kb-suggest';
    this.langBtn = this.makeKey('', { action: 'lang' });
    this.langBtn.classList.add('qoldau-aac-lang');
    this.closeBtn = this.makeKey('✕', { action: 'close' });
    this.closeBtn.classList.add('qoldau-kb-close');
    top.append(this.catsEl, this.langBtn, this.closeBtn);

    this.saidEl = document.createElement('div');
    this.saidEl.className = 'qoldau-aac-said';
    this.saidEl.setAttribute('aria-live', 'polite');

    this.gridEl = document.createElement('div');
    this.gridEl.className = 'qoldau-aac-grid';
    this.panel.append(top, this.saidEl, this.gridEl);
  }

  setBoard(board) {
    this.board = cleanBoard(board);
    if (this.category === 'custom' && !this.board.custom.length) this.category = AAC_CATEGORIES[0].id;
    if (this.visible) this.render();
  }

  categories() {
    const cats = AAC_CATEGORIES.map((c) => ({ id: c.id, emoji: c.emoji, label: c.label[this.lang] }));
    if (this.board.custom.length) cats.push({ id: 'custom', emoji: '⭐', label: AAC_CUSTOM_LABEL[this.lang] });
    return cats;
  }

  render() {
    this.panel.setAttribute('aria-label', t(this.lang, 'aacTitle'));
    this.closeBtn.setAttribute('aria-label', t(this.lang, 'aacClose'));
    this.langBtn.textContent = `🌐 ${KEYBOARD_LAYOUTS[this.lang].label}`;
    this.catsEl.replaceChildren(
      ...this.categories().map((c) => {
        const btn = this.makeKey(`${c.emoji} ${c.label}`, { action: 'cat', cat: c.id });
        btn.classList.add('qoldau-aac-cat');
        btn.setAttribute('aria-pressed', String(c.id === this.category));
        return btn;
      })
    );
    this.gridEl.replaceChildren(
      ...boardTiles(this.category, this.lang, this.board).map((tile) => {
        const btn = this.makeKey('', { action: 'say', text: tile.text });
        btn.classList.add('qoldau-aac-tile');
        btn.setAttribute('aria-label', tile.text);
        const emoji = document.createElement('span');
        emoji.className = 'qoldau-aac-emoji';
        emoji.textContent = tile.emoji;
        const label = document.createElement('span');
        label.className = 'qoldau-aac-text';
        label.textContent = tile.text;
        btn.append(emoji, label);
        return btn;
      })
    );
  }

  show(lang) {
    const want = KEYBOARD_LANGS.includes(lang) ? lang : this.getLang();
    this.lang = KEYBOARD_LANGS.includes(want) ? want : 'en-US';
    // Always open on "Needs": the most urgent phrases come first.
    this.category = AAC_CATEGORIES[0].id;
    this.saidEl.textContent = '';
    this.open();
    this.render();
  }

  toggle(lang) {
    if (this.visible) this.hide();
    else this.show(lang);
    return this.visible;
  }

  activate(el) {
    const { action, cat, text } = el.dataset;
    if (action === 'close') {
      this.hide();
      return { ok: true, action };
    }
    if (action === 'lang') {
      this.lang = KEYBOARD_LANGS[(KEYBOARD_LANGS.indexOf(this.lang) + 1) % KEYBOARD_LANGS.length];
      this.render();
      return { ok: true, action, lang: this.lang };
    }
    if (action === 'cat' && cat) {
      this.category = cat;
      this.render();
      return { ok: true, action, category: cat };
    }
    if (action === 'say' && text) {
      this.saidEl.textContent = text;
      for (const tile of this.gridEl.querySelectorAll('.is-speaking')) tile.classList.remove('is-speaking');
      el.classList.add('is-speaking');
      setTimeout(() => el.classList.remove('is-speaking'), 1500);
      Promise.resolve(this.speak(text, this.lang)).catch(() => {});
      return { ok: true, action, text };
    }
    return { ok: false };
  }
}
