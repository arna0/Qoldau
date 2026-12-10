// Qoldau content-script DOM helpers.
// Pure functions for inspecting and interacting with arbitrary webpages:
// accessible labels, deep (Shadow DOM aware) hit-testing and queries,
// visibility checks, realistic click dispatch and native input setting.
// They hold no state, so they can be unit-tested with a DOM implementation.

export const HOST_ID = 'qoldau-overlay-host';

export function isEditableElement(el) {
  if (!el || !(el instanceof Element)) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  if (tag === 'INPUT') {
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    return !['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'hidden'].includes(type);
  }
  return false;
}

export function getAccessibleLabel(el) {
  if (!el) return '';
  let labelledByText = '';
  const labelledBy = el.getAttribute?.('aria-labelledby');
  if (labelledBy) {
    labelledByText = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent || '')
      .join(' ')
      .trim();
  }
  const innerImgAlt = el.querySelector?.('img[alt]')?.getAttribute('alt') || '';
  const innerSvgTitle = el.querySelector?.('svg title')?.textContent || '';

  const raw =
    el.getAttribute?.('aria-label') ||
    labelledByText ||
    el.getAttribute?.('title') ||
    el.getAttribute?.('data-tooltip') ||
    el.getAttribute?.('placeholder') ||
    el.getAttribute?.('alt') ||
    (el.tagName === 'INPUT' ? el.value : '') ||
    el.innerText ||
    innerImgAlt ||
    innerSvgTitle ||
    el.textContent ||
    el.tagName.toLowerCase();
  return String(raw).replace(/\s+/g, ' ').trim().slice(0, 56) || el.tagName.toLowerCase();
}

export function deepElementFromPoint(x, y) {
  let el = document.elementFromPoint(x, y);
  while (el && el.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  return el;
}

export function isHitAcceptable(el, topEl) {
  if (!topEl || topEl === el || el.contains(topEl) || topEl.contains(el)) return true;
  // Associated <label for="..."> covering a styled checkbox/input
  if (topEl.tagName === 'LABEL' && ((el.id && topEl.htmlFor === el.id) || topEl.contains(el))) {
    return true;
  }
  // Common React / Canva / Tailwind pattern: sibling hover-ripple, stretched overlay, or decorative icon layer inside the same wrapper
  const parent = el.parentElement;
  if (parent && parent.contains(topEl)) {
    const topStyle = window.getComputedStyle(topEl);
    const topRect = topEl.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const sameRegion =
      Math.abs(topRect.left - elRect.left) <= 18 &&
      Math.abs(topRect.top - elRect.top) <= 18 &&
      Math.abs(topRect.width - elRect.width) <= 36 &&
      Math.abs(topRect.height - elRect.height) <= 36;
    if (sameRegion || parseFloat(topStyle.opacity) < 0.35) {
      return true;
    }
  }
  return false;
}

export function isElementVisibleInViewport(el) {
  if (!el || !el.isConnected) return false;
  if (el.id === HOST_ID || el.closest(`#${HOST_ID}`)) return false;
  if (el.disabled === true || el.getAttribute('aria-disabled') === 'true') return false;

  const rect = el.getBoundingClientRect();
  if (rect.width < 4 || rect.height < 4) return false;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (rect.bottom <= 2 || rect.top >= vh - 2 || rect.right <= 2 || rect.left >= vw - 2) {
    return false;
  }

  const style = window.getComputedStyle(el);
  if (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    style.visibility === 'collapse' ||
    style.pointerEvents === 'none' ||
    parseFloat(style.opacity) <= 0.05
  ) {
    return false;
  }

  // Check 3 visible clipped points so a sibling icon/badge at dead-center doesn't hide a valid button
  const visLeft = Math.max(0, rect.left);
  const visRight = Math.min(vw, rect.right);
  const visTop = Math.max(0, rect.top);
  const visBottom = Math.min(vh, rect.bottom);
  const visW = visRight - visLeft;
  const visH = visBottom - visTop;
  if (visW < 4 || visH < 4) return false;

  const samplePoints = [
    [visLeft + visW * 0.5, visTop + visH * 0.5],
    [visLeft + visW * 0.25, visTop + visH * 0.3],
    [visLeft + visW * 0.75, visTop + visH * 0.7],
  ];

  for (const [rawX, rawY] of samplePoints) {
    const sx = Math.min(vw - 1, Math.max(1, rawX));
    const sy = Math.min(vh - 1, Math.max(1, rawY));
    const topEl = deepElementFromPoint(sx, sy);
    if (isHitAcceptable(el, topEl)) {
      return true;
    }
  }

  return false;
}

/**
 * Deep selector walker that also traverses open Shadow Roots (YouTube Polymer,
 * Reddit, modern Web Components) AND discovers custom React/Canva cursor:pointer
 * clickable controls that omit semantic HTML tags or role="button".
 */
export function querySelectorAllDeep(selector, root = document, results = [], visited = new Set()) {
  if (!root || visited.has(root)) return results;
  visited.add(root);

  const matchedSet = new Set();
  let matched;
  try {
    matched = root.querySelectorAll(selector);
  } catch {
    matched = [];
  }
  for (const el of matched) {
    if (el.id === HOST_ID) continue;
    // Skip non-interactive bare <a> anchors that have neither href, onclick, role, nor pointer cursor
    if (el.tagName === 'A' && !el.hasAttribute('href') && !el.hasAttribute('onclick') && !el.getAttribute('role')) {
      const cs = window.getComputedStyle(el);
      if (cs.cursor !== 'pointer') continue;
    }
    // Skip giant scrollable containers that merely carry tabindex="0" for keyboard scrolling
    if (
      el.hasAttribute('tabindex') &&
      !el.matches?.('a, button, input, textarea, select, summary, [role], [onclick], [contenteditable="true"]')
    ) {
      const r = el.getBoundingClientRect();
      const cs = window.getComputedStyle(el);
      if (cs.cursor !== 'pointer' && (r.width > window.innerWidth * 0.75 || r.height > window.innerHeight * 0.7)) {
        continue;
      }
    }
    matchedSet.add(el);
    results.push(el);
  }

  // Walk DOM + open Shadow Roots to catch custom cursor:pointer buttons/cards (React/Canva/YouTube)
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  let node = walker.nextNode();
  let pointerChecks = 0;
  const MAX_POINTER_CHECKS = 1200;

  while (node) {
    if (node.id === HOST_ID) {
      node = walker.nextNode();
      continue;
    }
    if (node.shadowRoot) {
      querySelectorAllDeep(selector, node.shadowRoot, results, visited);
    }

    if (!matchedSet.has(node) && pointerChecks < MAX_POINTER_CHECKS) {
      const tag = node.tagName;
      if (
        tag === 'DIV' ||
        tag === 'SPAN' ||
        tag === 'LI' ||
        tag === 'IMG' ||
        tag === 'SVG' ||
        tag === 'ARTICLE' ||
        tag === 'LABEL'
      ) {
        const r = node.getBoundingClientRect();
        if (
          r.width >= 12 &&
          r.height >= 12 &&
          r.width <= vw * 0.85 &&
          r.height <= vh * 0.7 &&
          r.bottom > 2 &&
          r.top < vh - 2 &&
          r.right > 2 &&
          r.left < vw - 2
        ) {
          pointerChecks += 1;
          const cs = window.getComputedStyle(node);
          if (cs.cursor === 'pointer') {
            const parentCs = node.parentElement ? window.getComputedStyle(node.parentElement) : null;
            const parentAlreadyPointer = parentCs && parentCs.cursor === 'pointer';
            const insideInteractive = node.parentElement?.closest?.(
              'a[href], button, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], label[for]'
            );
            const hasContent =
              tag === 'IMG' ||
              tag === 'SVG' ||
              Boolean(node.getAttribute('aria-label') || node.getAttribute('title')) ||
              Boolean(node.textContent && node.textContent.trim().length > 0) ||
              Boolean(node.querySelector?.('svg, img'));

            if (!parentAlreadyPointer && !insideInteractive && hasContent) {
              matchedSet.add(node);
              results.push(node);
            }
          }
        }
      }
    }
    node = walker.nextNode();
  }
  return results;
}

export function resolveClickableTarget(el, clientX, clientY) {
  if (!el || !el.isConnected) return el;
  const tag = el.tagName?.toLowerCase();
  const isNative =
    tag === 'button' ||
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    tag === 'summary' ||
    (tag === 'a' && el.hasAttribute('href'));

  // If el is a generic wrapper (<div role="button">), check if the visual hit point is an inner native link/button
  if (!isNative && typeof el.querySelector === 'function') {
    const hit = deepElementFromPoint(clientX, clientY);
    if (hit && el.contains(hit)) {
      const hitNative = hit.closest?.('a[href], button, input, textarea, select, summary');
      if (hitNative && el.contains(hitNative)) return hitNative;
    }
  }
  return el;
}

export function triggerRealisticClick(rawEl) {
  const rect = rawEl.getBoundingClientRect();
  const clientX = Math.max(0, Math.min(window.innerWidth - 1, rect.left + rect.width / 2));
  const clientY = Math.max(0, Math.min(window.innerHeight - 1, rect.top + rect.height / 2));
  const el = resolveClickableTarget(rawEl, clientX, clientY);

  const commonInit = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: window,
    clientX,
    clientY,
    screenX: clientX,
    screenY: clientY,
    button: 0,
    detail: 1,
  };
  const downPointerInit = { ...commonInit, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true };
  const upPointerInit = { ...commonInit, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true };

  try {
    el.focus?.({ preventScroll: true });
  } catch {
    try {
      el.focus?.();
    } catch {
      // Non-focusable element (e.g. SVGElement)
    }
  }

  el.dispatchEvent(new PointerEvent('pointerover', upPointerInit));
  el.dispatchEvent(new MouseEvent('mouseover', { ...commonInit, buttons: 0 }));
  el.dispatchEvent(new PointerEvent('pointerdown', downPointerInit));
  el.dispatchEvent(new MouseEvent('mousedown', { ...commonInit, buttons: 1 }));
  el.dispatchEvent(new PointerEvent('pointerup', upPointerInit));
  el.dispatchEvent(new MouseEvent('mouseup', { ...commonInit, buttons: 0 }));

  // Use native .click() when available (triggers <a href> navigation & React/SPA handlers);
  // fall back to MouseEvent('click') for SVGElement or custom nodes without .click().
  if (typeof el.click === 'function') {
    el.click();
  } else {
    el.dispatchEvent(new MouseEvent('click', { ...commonInit, buttons: 0 }));
  }
}

export function findScrollableContainer() {
  const docEl = document.scrollingElement || document.documentElement;
  if (docEl && docEl.scrollHeight > window.innerHeight + 8) {
    return window;
  }

  // Fallback for SPA layouts whose main scroll lives in a nested container
  let bestEl = null;
  let bestArea = 0;
  for (const el of document.querySelectorAll('main, [role="main"], div, section')) {
    const style = window.getComputedStyle(el);
    const canScrollY =
      (style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 20;
    if (!canScrollY) continue;
    const area = el.clientWidth * el.clientHeight;
    if (area > bestArea) {
      bestArea = area;
      bestEl = el;
    }
  }
  return bestEl || window;
}

export function setNativeInputValue(el, value) {
  if (el.isContentEditable) {
    el.textContent = value;
    return;
  }
  const proto =
    el instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? window.HTMLSelectElement.prototype
        : window.HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor && typeof descriptor.set === 'function') {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }
}

export function isSecretField(el) {
  const type = String(el?.getAttribute?.('type') || '').toLowerCase();
  const autocomplete = String(el?.getAttribute?.('autocomplete') || '').toLowerCase();
  return type === 'password' || /\b(cc-|current-password|new-password|one-time-code)/.test(autocomplete);
}

export function pointToRectDistance(px, py, rect) {
  const dx = Math.max(rect.left - px, 0, px - rect.right);
  const dy = Math.max(rect.top - py, 0, py - rect.bottom);
  return Math.hypot(dx, dy);
}
