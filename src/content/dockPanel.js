// Base for big-target panels docked at the bottom of the page (on-screen
// keyboard, AAC phrase board). Every element with [data-kb] is a target the
// head pointer can snap to; page controls hidden behind the panel are not.

export class DockPanel {
  constructor(rootLayer, { className = '', onVisibility = () => {} } = {}) {
    this.rootLayer = rootLayer;
    this.onVisibility = onVisibility;
    this.panel = document.createElement('div');
    this.panel.className = `qoldau-kb ${className}`.trim();
    this.panel.hidden = true;
    this.panel.setAttribute('role', 'group');

    // Keep the caret in the page field when a real mouse presses a key.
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
    rootLayer.appendChild(this.panel);
    window.addEventListener('resize', () => {
      if (this.visible) this.fitToViewport();
    });
  }

  get visible() {
    return !this.panel.hidden;
  }

  makeKey(label, data = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'qoldau-kb-key';
    btn.textContent = label;
    btn.dataset.kb = '1';
    for (const [k, v] of Object.entries(data)) btn.dataset[k] = v;
    return btn;
  }

  open() {
    this.panel.hidden = false;
    this.fitToViewport();
    this.onVisibility(true);
  }

  hide() {
    if (this.panel.hidden) return;
    this.panel.hidden = true;
    this.onVisibility(false);
  }

  // Center inside the visible page width (without the page scrollbar).
  fitToViewport() {
    const vw = document.documentElement?.clientWidth || window.innerWidth;
    const width = Math.min(1100, vw);
    this.panel.style.width = `${width}px`;
    this.panel.style.left = `${Math.max(0, Math.round((vw - width) / 2))}px`;
  }

  owns(el) {
    return Boolean(el && this.panel.contains(el));
  }

  targets() {
    if (!this.visible) return [];
    return [...this.panel.querySelectorAll('[data-kb]')].map((el) => ({ el, rect: el.getBoundingClientRect() }));
  }

  covers(rect) {
    if (!this.visible) return false;
    const box = this.panel.getBoundingClientRect();
    const cy = rect.top + rect.height / 2;
    const cx = rect.left + rect.width / 2;
    return cy >= box.top && cy <= box.bottom && cx >= box.left && cx <= box.right;
  }

  // Subclasses handle a pressed target.
  activate() {
    return { ok: false };
  }
}
