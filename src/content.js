// Qoldau Universal Webpage Interaction Engine (Content Script)
// Isolated inside an open Shadow DOM root (z-index: 2147483647, pointer-events: none)
// so host site styles never interfere and host layouts never shift.

import overlayStyles from './content.css';
import { resolveBadgePositions } from './content/hints.js';
import { ContentDwellController, SafeCornerHoldDetector, SmoothAutoScroller } from './content/dwell.js';
import { QoldauFloatingHud } from './content/hud.js';
import { ContentSosBanner } from './content/sos.js';
import { MSG, PORT_NAMES } from './shared/settings.js';

(() => {
  if (window.__QOLDAU_CONTENT_INITIALIZED__) {
    return;
  }
  window.__QOLDAU_CONTENT_INITIALIZED__ = true;

  const HOST_ID = 'qoldau-overlay-host';
  const MAGNET_RADIUS_PX = 110;
  const MAGNET_RELEASE_RADIUS_PX = 138;
  const MAGNET_SWITCH_MARGIN_PX = 24;
  const CLICK_HIGHLIGHT_MS = 300;
  const FLASH_DURATION_MS = 1000;

  const INTERACTIVE_SELECTOR = [
    'a',
    'button',
    'input:not([type="hidden"])',
    'textarea',
    'select',
    'summary',
    'label[for]',
    '[role="button"]',
    '[role="link"]',
    '[role="tab"]',
    '[role="menuitem"]',
    '[role="menuitemcheckbox"]',
    '[role="menuitemradio"]',
    '[role="option"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="switch"]',
    '[role="combobox"]',
    '[role="searchbox"]',
    '[role="slider"]',
    '[role="spinbutton"]',
    '[role="treeitem"]',
    '[contenteditable="true"]',
    '[onclick]',
    '[tabindex]:not([tabindex="-1"])',
  ].join(', ');

  // State
  let shadowRoot = null;
  let rootLayer = null;
  let viewportFlashEl = null;
  let badgesLayerEl = null;
  let actionHighlightEl = null;
  let magnetBoxEl = null;
  let magnetLabelEl = null;
  let cursorEl = null;
  let dwellRingEl = null;
  let dwellArcEl = null;
  let edgeScrollEl = null;
  let calDotEl = null;
  let calDotLabelEl = null;

  // Modular controllers (HUD, Fail-Safe SOS, Dwell, Safe-Corner Pause, Smooth Auto-Scroll, Port)
  let floatingHud = null;
  let sosBanner = null;
  let contentPort = null;
  let portReconnectTimer = null;
  let hubSyncState = {
    trackingActive: false,
    paused: false,
    controlMode: 'cursor',
    hintsVisible: false,
    micState: 'off',
    lang: 'en-US',
    highContrastHud: true,
    hudVisible: true,
    sosPhase: 'normal',
    contactName: 'Trusted Caregiver',
    contactPhone: '103 / 112',
    emergencyNote: 'Child with motor accessibility needs — please check in immediately.',
    dwellMs: 900,
  };
  const localDwell = new ContentDwellController({ dwellMs: 900 });
  const safeCornerDetector = new SafeCornerHoldDetector({ holdMs: 1500 });
  const smoothAutoScroller = new SmoothAutoScroller(() => findScrollableContainer());
  let sosDwellStartTs = 0;
  let sosDwellTriggered = false;
  const SOS_DWELL_HOLD_MS = 1400;

  // Spatial cache (2000ms TTL, debounced MutationObserver invalidation) so animated SPAs never stutter the 60fps cursor
  const SPATIAL_CACHE_TTL_MS = 2000;
  const MUTATION_DEBOUNCE_MS = 450;
  const EDGE_SCROLL_THRESHOLD = 0.08;
  const EDGE_SCROLL_INTERVAL_MS = 180;
  let cachedInteractiveItems = null;
  let cachedInteractiveTs = 0;
  let lastEdgeScrollTs = 0;
  let cacheInvalidationObserver = null;
  let mutationInvalidateTimerId = null;

  function invalidateSpatialCache() {
    cachedInteractiveItems = null;
    cachedInteractiveTs = 0;
  }

  function scheduleMutationCacheInvalidation() {
    if (mutationInvalidateTimerId !== null) return;
    mutationInvalidateTimerId = window.setTimeout(() => {
      mutationInvalidateTimerId = null;
      invalidateSpatialCache();
    }, MUTATION_DEBOUNCE_MS);
  }

  function ensureCacheListeners() {
    if (cacheInvalidationObserver) return;
    window.addEventListener('scroll', invalidateSpatialCache, { capture: true, passive: true });
    window.addEventListener('resize', invalidateSpatialCache, { passive: true });

    if (typeof MutationObserver === 'function' && document.documentElement) {
      cacheInvalidationObserver = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.target && m.target.id === HOST_ID) continue;
          scheduleMutationCacheInvalidation();
          break;
        }
      });
      cacheInvalidationObserver.observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
    }
  }

  const DWELL_RADIUS = 22;
  const DWELL_CIRCUMFERENCE = 2 * Math.PI * DWELL_RADIUS;
  const elementIdMap = new WeakMap();
  let nextElementId = 1;

  function getStableElementId(el) {
    if (!el) return null;
    let id = elementIdMap.get(el);
    if (!id) {
      id = nextElementId;
      nextElementId += 1;
      elementIdMap.set(el, id);
    }
    return id;
  }

  let numbersVisible = false;
  const numberedElements = new Map(); // number -> HTMLElement
  const badgeNodes = new Map(); // number -> HTMLElement (inside shadowRoot)

  let activeInput = null;
  let magnetTarget = null;
  let lastCursorPos = { x: 0, y: 0 };
  let displayCursorPos = { x: 0, y: 0 };
  let cursorInitialized = false;
  let cursorRafId = null;
  let lastCursorFrameTs = 0;

  function stepSmoothCursor(nowMs) {
    if (!cursorEl || !cursorEl.classList.contains('is-visible')) {
      cursorRafId = null;
      return;
    }
    const dt = lastCursorFrameTs ? Math.min(0.05, (nowMs - lastCursorFrameTs) / 1000) : 0.016;
    lastCursorFrameTs = nowMs;
    // Frame-rate independent exponential smoothing (silky 60-120fps liquid glide!)
    const factor = 1 - Math.exp(-10.5 * dt);
    displayCursorPos.x += (lastCursorPos.x - displayCursorPos.x) * factor;
    displayCursorPos.y += (lastCursorPos.y - displayCursorPos.y) * factor;

    cursorEl.style.transform = `translate3d(${displayCursorPos.x.toFixed(2)}px, ${displayCursorPos.y.toFixed(2)}px, 0)`;

    const remaining = Math.hypot(lastCursorPos.x - displayCursorPos.x, lastCursorPos.y - displayCursorPos.y);
    if (remaining > 0.15) {
      cursorRafId = window.requestAnimationFrame(stepSmoothCursor);
    } else {
      displayCursorPos.x = lastCursorPos.x;
      displayCursorPos.y = lastCursorPos.y;
      cursorEl.style.transform = `translate3d(${displayCursorPos.x.toFixed(2)}px, ${displayCursorPos.y.toFixed(2)}px, 0)`;
      cursorRafId = null;
    }
  }

  function setSmoothCursorTarget(x, y) {
    lastCursorPos = { x, y };
    if (!cursorInitialized) {
      cursorInitialized = true;
      displayCursorPos = { x, y };
      cursorEl.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    }
    if (cursorRafId === null) {
      lastCursorFrameTs = 0;
      cursorRafId = window.requestAnimationFrame(stepSmoothCursor);
    }
  }

  let flashTimerId = null;
  let actionHighlightTimerId = null;
  let magnetClickTimerId = null;
  let rafRepositionId = null;
  let scrollRescanTimerId = null;

  // =========================================================================
  // Shadow DOM Overlay Bootstrap
  // =========================================================================

  function ensureOverlay() {
    if (shadowRoot && document.getElementById(HOST_ID)) {
      return;
    }

    let host = document.getElementById(HOST_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = HOST_ID;
      host.setAttribute('aria-hidden', 'true');
      Object.assign(host.style, {
        all: 'initial',
        position: 'fixed',
        inset: '0',
        width: '100vw',
        height: '100vh',
        zIndex: '2147483647',
        pointerEvents: 'none',
      });
      (document.documentElement || document.body).appendChild(host);
    }

    shadowRoot = host.shadowRoot || host.attachShadow({ mode: 'open' });
    shadowRoot.innerHTML = '';

    const styleEl = document.createElement('style');
    styleEl.textContent = overlayStyles;

    rootLayer = document.createElement('div');
    rootLayer.className = 'qoldau-root';

    // 1. Viewport flash (PING)
    viewportFlashEl = document.createElement('div');
    viewportFlashEl.className = 'qoldau-viewport-flash';
    const flashBadge = document.createElement('div');
    flashBadge.className = 'qoldau-viewport-badge';
    flashBadge.textContent = 'Qoldau Connected';
    viewportFlashEl.appendChild(flashBadge);

    // 2. Numbered badges layer
    badgesLayerEl = document.createElement('div');
    badgesLayerEl.className = 'qoldau-badges-layer';

    // 3. Action highlight box (CLICK_NUMBER / TYPE_TEXT)
    actionHighlightEl = document.createElement('div');
    actionHighlightEl.className = 'qoldau-action-highlight';

    // 4. Magnetic snap target highlight box
    magnetBoxEl = document.createElement('div');
    magnetBoxEl.className = 'qoldau-magnet-box';
    magnetLabelEl = document.createElement('div');
    magnetLabelEl.className = 'qoldau-magnet-label';
    magnetBoxEl.appendChild(magnetLabelEl);

    // 5. Smooth custom cursor + circular SVG dwell-click progress ring
    cursorEl = document.createElement('div');
    cursorEl.className = 'qoldau-cursor';

    const svgNS = 'http://www.w3.org/2000/svg';
    dwellRingEl = document.createElementNS(svgNS, 'svg');
    dwellRingEl.setAttribute('class', 'qoldau-dwell-ring');
    dwellRingEl.setAttribute('viewBox', '0 0 54 54');

    const trackCircle = document.createElementNS(svgNS, 'circle');
    trackCircle.setAttribute('class', 'qoldau-dwell-track');
    trackCircle.setAttribute('cx', '27');
    trackCircle.setAttribute('cy', '27');
    trackCircle.setAttribute('r', String(DWELL_RADIUS));

    dwellArcEl = document.createElementNS(svgNS, 'circle');
    dwellArcEl.setAttribute('class', 'qoldau-dwell-arc');
    dwellArcEl.setAttribute('cx', '27');
    dwellArcEl.setAttribute('cy', '27');
    dwellArcEl.setAttribute('r', String(DWELL_RADIUS));
    dwellArcEl.setAttribute('stroke-dasharray', String(DWELL_CIRCUMFERENCE));
    dwellArcEl.setAttribute('stroke-dashoffset', String(DWELL_CIRCUMFERENCE));

    dwellRingEl.append(trackCircle, dwellArcEl);
    cursorEl.appendChild(dwellRingEl);

    // 6. Hands-free Head Edge-Scroll / Smooth Auto-Scroll indicator
    edgeScrollEl = document.createElement('div');
    edgeScrollEl.className = 'qoldau-edge-scroll';

    calDotEl = document.createElement('div');
    calDotEl.className = 'qoldau-cal-dot';
    const calDotInner = document.createElement('span');
    calDotInner.className = 'qoldau-cal-dot-inner';
    calDotLabelEl = document.createElement('span');
    calDotLabelEl.className = 'qoldau-cal-dot-label';
    calDotEl.append(calDotInner, calDotLabelEl);

    rootLayer.append(
      viewportFlashEl,
      badgesLayerEl,
      actionHighlightEl,
      magnetBoxEl,
      cursorEl,
      edgeScrollEl,
      calDotEl
    );

    // 7. Minimal High-Contrast Floating HUD Pill + Safe Rest Corner indicator
    floatingHud = new QoldauFloatingHud(rootLayer, {
      onAction: (action, detail) => dispatchHubAction(action, detail),
    });
    floatingHud.updateState(hubSyncState);

    // 8. Fail-Safe Offline Full-Screen SOS Banner (with interactive Cancel / Mute)
    sosBanner = new ContentSosBanner(rootLayer, {
      onCancel: (source) => dispatchHubAction('CANCEL_SOS', { source }),
      onToggleMute: () => dispatchHubAction('MUTE_SOS'),
      onEscalate: () => dispatchHubAction('TRIGGER_SOS', { immediate: true, reason: 'Check-in timeout' }),
    });

    shadowRoot.append(styleEl, rootLayer);
    ensureCacheListeners();
  }

  function dispatchHubAction(action, detail = {}) {
    // Immediate local responsiveness even if SW is waking up
    if (action === 'TOGGLE_HINTS') {
      if (numbersVisible) hideNumbers();
      else showNumbers();
    } else if (action === 'TOGGLE_PAUSE') {
      hubSyncState.paused = !hubSyncState.paused;
      if (hubSyncState.paused) {
        smoothAutoScroller.stop();
        localDwell.reset();
        updateDwellRing(0);
      }
      floatingHud?.updateState({ paused: hubSyncState.paused });
    } else if (action === 'CYCLE_MODE') {
      hubSyncState.controlMode = hubSyncState.controlMode === 'cursor' ? 'scroll' : 'cursor';
      if (hubSyncState.controlMode !== 'scroll') smoothAutoScroller.stop();
      floatingHud?.updateState({ controlMode: hubSyncState.controlMode });
    }

    const msg = { type: MSG.CONTENT_ACTION, action, detail };
    if (contentPort) {
      try {
        contentPort.postMessage(msg);
        return;
      } catch {
        // Fall through to one-shot message
      }
    }
    try {
      chrome.runtime.sendMessage(msg).catch(() => {});
    } catch {
      // Extension context may be reloading
    }
  }

  // =========================================================================
  // Element Inspection & Visibility Helpers
  // =========================================================================

  function isEditableElement(el) {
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

  function getAccessibleLabel(el) {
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

  function deepElementFromPoint(x, y) {
    let el = document.elementFromPoint(x, y);
    while (el && el.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  }

  function isHitAcceptable(el, topEl) {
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

  function isElementVisibleInViewport(el) {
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
  function querySelectorAllDeep(selector, root = document, results = [], visited = new Set()) {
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
        if (tag === 'DIV' || tag === 'SPAN' || tag === 'LI' || tag === 'IMG' || tag === 'SVG' || tag === 'ARTICLE' || tag === 'LABEL') {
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

  function scanVisibleInteractiveElements({ useCache = false } = {}) {
    const now = performance.now();
    if (useCache && cachedInteractiveItems && now - cachedInteractiveTs < SPATIAL_CACHE_TTL_MS) {
      return cachedInteractiveItems;
    }

    const candidates = querySelectorAllDeep(INTERACTIVE_SELECTOR);
    const visible = [];

    for (const el of candidates) {
      if (!isElementVisibleInViewport(el)) continue;
      visible.push({ el, rect: el.getBoundingClientRect() });
    }

    // Deduplicate nested interactive elements sharing nearly identical boxes.
    // Prefer native interactive controls (<button>, <a href>, <input>, <select>, <textarea>)
    // over generic wrapper <div>/<span> elements so clicks always hit the real handler.
    const isNativeControl = (el) => {
      const tag = el.tagName?.toLowerCase();
      return (
        tag === 'button' ||
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        tag === 'summary' ||
        (tag === 'a' && el.hasAttribute('href'))
      );
    };

    const deduped = visible.filter((item, idx) => {
      for (let j = 0; j < visible.length; j += 1) {
        if (idx === j) continue;
        const other = visible[j];
        const sameBox =
          Math.abs(other.rect.left - item.rect.left) < 6 &&
          Math.abs(other.rect.top - item.rect.top) < 6 &&
          Math.abs(other.rect.width - item.rect.width) < 12 &&
          Math.abs(other.rect.height - item.rect.height) < 12;
        if (!sameBox) continue;

        // If an outer wrapper contains an inner native control, drop the outer wrapper instead!
        if (item.el.contains(other.el) && !isNativeControl(item.el) && isNativeControl(other.el)) {
          return false;
        }
        // Otherwise drop the inner duplicate when the outer element is already native (or equal priority)
        if (other.el.contains(item.el) && (isNativeControl(other.el) || !isNativeControl(item.el))) {
          return false;
        }
      }
      return true;
    });

    // Sort in natural visual reading order (row bands of 14px, then left-to-right)
    deduped.sort((a, b) => {
      const rowDiff = Math.round(a.rect.top / 14) - Math.round(b.rect.top / 14);
      if (rowDiff !== 0) return rowDiff;
      return a.rect.left - b.rect.left;
    });

    cachedInteractiveItems = deduped;
    cachedInteractiveTs = now;
    return deduped;
  }

  function positionBox(boxEl, rect, pad = 3) {
    const left = Math.max(2, rect.left - pad);
    const top = Math.max(2, rect.top - pad);
    const width = Math.max(12, rect.width + pad * 2);
    const height = Math.max(12, rect.height + pad * 2);
    boxEl.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
    boxEl.style.width = `${Math.round(width)}px`;
    boxEl.style.height = `${Math.round(height)}px`;
  }

  function showActionHighlight(rect, durationMs = CLICK_HIGHLIGHT_MS) {
    ensureOverlay();
    positionBox(actionHighlightEl, rect, 4);
    actionHighlightEl.classList.add('is-visible');

    if (actionHighlightTimerId !== null) {
      window.clearTimeout(actionHighlightTimerId);
    }
    actionHighlightTimerId = window.setTimeout(() => {
      actionHighlightEl.classList.remove('is-visible');
      actionHighlightTimerId = null;
    }, durationMs);
  }

  function resolveClickableTarget(el, clientX, clientY) {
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

  function triggerRealisticClick(rawEl) {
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

  // =========================================================================
  // Feature 1: Viewport Flash (PING)
  // =========================================================================

  function flashViewportBorder() {
    ensureOverlay();
    viewportFlashEl.classList.add('is-visible');

    if (flashTimerId !== null) {
      window.clearTimeout(flashTimerId);
    }
    flashTimerId = window.setTimeout(() => {
      viewportFlashEl.classList.remove('is-visible');
      flashTimerId = null;
    }, FLASH_DURATION_MS);
  }

  // =========================================================================
  // Feature 2: Smart Element Detection & Numbering (SHOW_NUMBERS / HIDE_NUMBERS)
  // =========================================================================

  function positionBadgeForElement(badgeEl, rect) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const x = Math.max(4, Math.min(vw - 34, rect.left - 4));
    const y = Math.max(4, Math.min(vh - 32, rect.top - 10));
    badgeEl.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
  }

  function repositionVisibleBadges() {
    if (!numbersVisible) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    for (const [num, el] of numberedElements.entries()) {
      const badgeEl = badgeNodes.get(num);
      if (!badgeEl) continue;

      if (!el.isConnected) {
        badgeEl.style.display = 'none';
        continue;
      }

      const rect = el.getBoundingClientRect();
      const inView =
        rect.width >= 6 &&
        rect.height >= 6 &&
        rect.bottom > 0 &&
        rect.top < vh &&
        rect.right > 0 &&
        rect.left < vw;

      if (!inView) {
        badgeEl.style.display = 'none';
      } else {
        badgeEl.style.display = 'inline-flex';
        positionBadgeForElement(badgeEl, rect);
      }
    }
  }

  function handleViewportChange() {
    if (!numbersVisible) return;
    if (rafRepositionId === null) {
      rafRepositionId = window.requestAnimationFrame(() => {
        rafRepositionId = null;
        repositionVisibleBadges();
      });
    }

    if (scrollRescanTimerId !== null) {
      window.clearTimeout(scrollRescanTimerId);
    }
    scrollRescanTimerId = window.setTimeout(() => {
      scrollRescanTimerId = null;
      if (numbersVisible) {
        showNumbers();
      }
    }, 220);
  }

  function attachViewportListeners() {
    window.addEventListener('scroll', handleViewportChange, { capture: true, passive: true });
    window.addEventListener('resize', handleViewportChange, { passive: true });
  }

  function detachViewportListeners() {
    window.removeEventListener('scroll', handleViewportChange, { capture: true });
    window.removeEventListener('resize', handleViewportChange);
    if (rafRepositionId !== null) {
      window.cancelAnimationFrame(rafRepositionId);
      rafRepositionId = null;
    }
    if (scrollRescanTimerId !== null) {
      window.clearTimeout(scrollRescanTimerId);
      scrollRescanTimerId = null;
    }
  }

  function showNumbers() {
    ensureOverlay();
    numberedElements.clear();
    badgeNodes.clear();
    badgesLayerEl.innerHTML = '';

    const items = scanVisibleInteractiveElements();
    const badgePositions = resolveBadgePositions(
      items.map((it, idx) => ({ rect: it.rect, labelText: String(idx + 1) })),
      { viewportW: window.innerWidth, viewportH: window.innerHeight }
    );
    const fragment = document.createDocumentFragment();
    const summary = [];

    items.forEach(({ el, rect }, index) => {
      const num = index + 1;
      const editable = isEditableElement(el);
      numberedElements.set(num, el);

      const badge = document.createElement('div');
      badge.className = editable ? 'qoldau-num-badge is-input' : 'qoldau-num-badge';
      badge.dataset.qoldauNumber = String(num);
      badge.textContent = String(num);
      const pos = badgePositions[index];
      if (pos) {
        badge.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0)`;
      } else {
        positionBadgeForElement(badge, rect);
      }

      badgeNodes.set(num, badge);
      fragment.appendChild(badge);
      summary.push({
        n: num,
        tag: el.tagName.toLowerCase(),
        label: getAccessibleLabel(el),
        isInput: editable,
      });
    });

    badgesLayerEl.appendChild(fragment);
    if (!numbersVisible) {
      numbersVisible = true;
      attachViewportListeners();
    }
    hubSyncState.hintsVisible = true;
    floatingHud?.updateState({ hintsVisible: true });

    return {
      status: 'OK',
      visible: true,
      count: summary.length,
      items: summary.slice(0, 50),
    };
  }

  function hideNumbers() {
    numbersVisible = false;
    detachViewportListeners();
    numberedElements.clear();
    badgeNodes.clear();
    if (badgesLayerEl) {
      badgesLayerEl.innerHTML = '';
    }
    hubSyncState.hintsVisible = false;
    floatingHud?.updateState({ hintsVisible: false });
    return { status: 'OK', visible: false, count: 0 };
  }

  // =========================================================================
  // AI page context: compact snapshot of visible controls + readable text for Gemini
  // =========================================================================

  const contextElements = new Map(); // n -> HTMLElement (same numbering as badges when shown)

  function getPageContext() {
    contextElements.clear();
    const items = [];
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);

    const pushItem = (el, n) => {
      if (!el || !el.isConnected) return;
      contextElements.set(n, el);
      const r = el.getBoundingClientRect();
      items.push({
        n,
        tag: el.tagName.toLowerCase(),
        label: getAccessibleLabel(el),
        isInput: isEditableElement(el),
        x: Math.round(((r.left + r.width / 2) / vw) * 1000),
        y: Math.round(((r.top + r.height / 2) / vh) * 1000),
      });
    };

    if (numbersVisible && numberedElements.size > 0) {
      numberedElements.forEach((el, n) => pushItem(el, n));
    } else {
      scanVisibleInteractiveElements().forEach(({ el }, index) => pushItem(el, index + 1));
    }

    let text = '';
    try {
      text = String(document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 2500);
    } catch {
      text = '';
    }

    return {
      status: 'OK',
      title: document.title || '',
      url: window.location.href,
      viewport: { width: vw, height: vh },
      numbersVisible,
      items: items.slice(0, 100),
      text,
    };
  }

  /**
   * Clicks an exact visual screen coordinate chosen by Gemini Vision (0..1000 or 0..1 scale).
   * Walks up from the hit element to the nearest clickable control so icon/span clicks work reliably.
   */
  function resolvePointTarget(rawX, rawY) {
    const nx = Number(rawX);
    const ny = Number(rawY);
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) {
      return { error: 'Invalid screen coordinates.' };
    }

    // Accept either 0..1 normalized or 0..1000 Gemini spatial grounding scale
    const normX = nx > 1 ? Math.max(0, Math.min(1, nx / 1000)) : Math.max(0, Math.min(1, nx));
    const normY = ny > 1 ? Math.max(0, Math.min(1, ny / 1000)) : Math.max(0, Math.min(1, ny));

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const px = Math.max(1, Math.min(vw - 1, Math.round(normX * vw)));
    const py = Math.max(1, Math.min(vh - 1, Math.round(normY * vh)));

    const hit = deepElementFromPoint(px, py);
    if (!hit) {
      return { error: `No element found at (${px}, ${py}).` };
    }

    const clickable =
      hit.closest?.(
        'a[href], button, input, textarea, select, summary, label[for], [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], [onclick]'
      ) || hit;
    return { px, py, vw, vh, clickable };
  }

  /** Read-only lookup used by the AI safety gate before an AI-requested click. */
  function probePoint(rawX, rawY) {
    const target = resolvePointTarget(rawX, rawY);
    if (target.error) return { status: 'ERROR', error: target.error };
    const { clickable } = target;
    return {
      status: 'OK',
      tag: clickable.tagName?.toLowerCase() || '',
      label: getAccessibleLabel(clickable),
      href: clickable.getAttribute?.('href') || '',
    };
  }

  async function clickPoint(rawX, rawY) {
    const target = resolvePointTarget(rawX, rawY);
    if (target.error) return { status: 'ERROR', error: target.error };
    const { px, py, vw, vh, clickable } = target;

    const rect = clickable.getBoundingClientRect();
    const isTinyOrCanvas = clickable.tagName === 'CANVAS' || rect.width > vw * 0.85 || rect.height > vh * 0.7;
    const highlightRect = isTinyOrCanvas
      ? { left: px - 22, top: py - 22, width: 44, height: 44 }
      : rect;

    const editable = isEditableElement(clickable);
    if (editable) activeInput = clickable;
    const label = getAccessibleLabel(clickable);

    showActionHighlight(highlightRect, CLICK_HIGHLIGHT_MS);
    await new Promise((resolve) => window.setTimeout(resolve, CLICK_HIGHLIGHT_MS));

    if (clickable.isConnected) {
      // Dispatch full pointer/mouse sequence at the exact requested (px, py)
      const commonInit = {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: window,
        clientX: px,
        clientY: py,
        screenX: px,
        screenY: py,
        button: 0,
        detail: 1,
      };
      const downInit = { ...commonInit, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true };
      const upInit = { ...commonInit, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true };
      try {
        clickable.focus?.({ preventScroll: true });
      } catch {
        // Ignore non-focusable
      }
      clickable.dispatchEvent(new PointerEvent('pointerover', upInit));
      clickable.dispatchEvent(new MouseEvent('mouseover', { ...commonInit, buttons: 0 }));
      clickable.dispatchEvent(new PointerEvent('pointerdown', downInit));
      clickable.dispatchEvent(new MouseEvent('mousedown', { ...commonInit, buttons: 1 }));
      clickable.dispatchEvent(new PointerEvent('pointerup', upInit));
      clickable.dispatchEvent(new MouseEvent('mouseup', { ...commonInit, buttons: 0 }));
      if (typeof clickable.click === 'function' && !isTinyOrCanvas) {
        clickable.click();
      } else {
        clickable.dispatchEvent(new MouseEvent('click', { ...commonInit, buttons: 0 }));
      }
    }

    return {
      status: 'OK',
      x: px,
      y: py,
      tag: clickable.tagName.toLowerCase(),
      label,
      isInput: editable,
    };
  }

  async function clickContextElement(rawNum) {
    const n = Number(rawNum);
    const target = contextElements.get(n) || (numbersVisible ? numberedElements.get(n) : null);
    if (!target || !target.isConnected) {
      return { status: 'ERROR', error: `Element #${rawNum} is no longer on screen.` };
    }
    const rect = target.getBoundingClientRect();
    const editable = isEditableElement(target);
    const label = getAccessibleLabel(target);
    if (editable) activeInput = target;

    showActionHighlight(rect, CLICK_HIGHLIGHT_MS);
    await new Promise((resolve) => window.setTimeout(resolve, CLICK_HIGHLIGHT_MS));
    if (target.isConnected) triggerRealisticClick(target);

    return { status: 'OK', clickedNumber: n, tag: target.tagName.toLowerCase(), label, isInput: editable };
  }

  // =========================================================================
  // Feature 3: CLICK_NUMBER(n)
  // =========================================================================

  async function clickNumber(rawNum) {
    const n = Number(rawNum);
    if (!Number.isInteger(n) || n < 1) {
      return { status: 'ERROR', error: `Invalid element number: ${rawNum}` };
    }

    if (!numbersVisible || numberedElements.size === 0) {
      showNumbers();
    }

    let target = numberedElements.get(n);
    if (!target || !target.isConnected) {
      // React/SPA pages can re-render nodes between SHOW_NUMBERS and CLICK_NUMBER — rescan once!
      showNumbers();
      target = numberedElements.get(n);
    }
    if (!target || !target.isConnected) {
      return { status: 'ERROR', error: `Element #${n} not found in current viewport.` };
    }

    const rect = target.getBoundingClientRect();
    const editable = isEditableElement(target);
    const label = getAccessibleLabel(target);

    if (editable) {
      activeInput = target;
    }

    const badge = badgeNodes.get(n);
    if (badge) badge.classList.add('is-active');
    showActionHighlight(rect, CLICK_HIGHLIGHT_MS);

    await new Promise((resolve) => window.setTimeout(resolve, CLICK_HIGHLIGHT_MS));

    if (badge) badge.classList.remove('is-active');
    if (target.isConnected) {
      triggerRealisticClick(target);
    }

    return {
      status: 'OK',
      clickedNumber: n,
      tag: target.tagName.toLowerCase(),
      label,
      isInput: editable,
    };
  }

  // =========================================================================
  // Feature 4: SCROLL(direction, amount)
  // =========================================================================

  function findScrollableContainer() {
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
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        el.scrollHeight > el.clientHeight + 20;
      if (!canScrollY) continue;
      const area = el.clientWidth * el.clientHeight;
      if (area > bestArea) {
        bestArea = area;
        bestEl = el;
      }
    }
    return bestEl || window;
  }

  function handleScroll(direction = 'down', rawAmount) {
    const dir = String(direction || 'down').toLowerCase();
    const amount =
      typeof rawAmount === 'number' && Number.isFinite(rawAmount) && rawAmount > 0
        ? rawAmount
        : Math.round(window.innerHeight * 0.65);

    const scroller = findScrollableContainer();

    if (dir === 'top') {
      scroller.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (dir === 'bottom') {
      const maxY =
        scroller === window
          ? document.documentElement.scrollHeight
          : scroller.scrollHeight;
      scroller.scrollTo({ top: maxY, behavior: 'smooth' });
    } else {
      const delta = dir === 'up' ? -amount : amount;
      scroller.scrollBy({ top: delta, behavior: 'smooth' });
    }

    return {
      status: 'OK',
      direction: dir,
      amount,
      scrollY: scroller === window ? Math.round(window.scrollY) : Math.round(scroller.scrollTop),
    };
  }

  // =========================================================================
  // Feature 5: TYPE_TEXT(text, submit) — React & SPA Compatible
  // =========================================================================

  function resolveTargetInput() {
    if (magnetTarget && magnetTarget.isConnected && isEditableElement(magnetTarget)) {
      activeInput = magnetTarget;
      return activeInput;
    }
    if (activeInput && activeInput.isConnected && isEditableElement(activeInput)) {
      return activeInput;
    }
    if (document.activeElement && isEditableElement(document.activeElement)) {
      activeInput = document.activeElement;
      return activeInput;
    }
    // Helpful fallback: pick first visible editable input on screen
    const visibleItems = scanVisibleInteractiveElements();
    const firstInput = visibleItems.find(({ el }) => isEditableElement(el));
    if (firstInput) {
      activeInput = firstInput.el;
      return activeInput;
    }
    return null;
  }

  function setNativeInputValue(el, value) {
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

  function isSecretField(el) {
    const type = String(el?.getAttribute?.('type') || '').toLowerCase();
    const autocomplete = String(el?.getAttribute?.('autocomplete') || '').toLowerCase();
    return type === 'password' || /\b(cc-|current-password|new-password|one-time-code)/.test(autocomplete);
  }

  function handleTypeText(text, submit = false, append = false, { fromAI = false } = {}) {
    const inputEl = resolveTargetInput();
    if (!inputEl) {
      return {
        status: 'ERROR',
        error: 'No active input field found. Select an input with CLICK_NUMBER or Magnet Click first.',
      };
    }
    // The AI must never fill passwords, card numbers or one-time codes.
    if (fromAI && isSecretField(inputEl)) {
      return { status: 'ERROR', error: 'For your safety, Mila does not type into password or payment fields.' };
    }

    const strText = String(text ?? '');
    try {
      inputEl.focus({ preventScroll: true });
    } catch {
      inputEl.focus?.();
    }

    const currentVal = inputEl.isContentEditable ? inputEl.textContent || '' : inputEl.value || '';
    const nextVal = append && currentVal ? `${currentVal} ${strText}` : strText;

    setNativeInputValue(inputEl, nextVal);

    // Move caret to end where supported
    if (typeof inputEl.setSelectionRange === 'function') {
      try {
        inputEl.setSelectionRange(nextVal.length, nextVal.length);
      } catch {
        // Ignore for input types like email/number that disallow setSelectionRange
      }
    }

    // Dispatch native input + change events so React/YouTube/Google controlled inputs update
    const inputEvt =
      typeof InputEvent === 'function'
        ? new InputEvent('input', {
            bubbles: true,
            cancelable: true,
            data: strText,
            inputType: 'insertText',
          })
        : new Event('input', { bubbles: true, cancelable: true });

    inputEl.dispatchEvent(inputEvt);
    inputEl.dispatchEvent(new Event('change', { bubbles: true }));

    showActionHighlight(inputEl.getBoundingClientRect(), 420);

    let submitted = false;
    if (submit) {
      const enterInit = {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true,
      };
      const keydownNotCanceled = inputEl.dispatchEvent(new KeyboardEvent('keydown', enterInit));
      inputEl.dispatchEvent(new KeyboardEvent('keypress', enterInit));
      inputEl.dispatchEvent(new KeyboardEvent('keyup', enterInit));

      if (keydownNotCanceled && inputEl.form) {
        if (typeof inputEl.form.requestSubmit === 'function') {
          inputEl.form.requestSubmit();
        } else {
          inputEl.form.submit();
        }
      } else if (keydownNotCanceled) {
        // SPA fallback (e.g., YouTube/Google custom search widgets without native form submit)
        const container = inputEl.closest('form, [role="search"], header, div') || document;
        const submitBtn = container.querySelector(
          'button[type="submit"], button[aria-label*="Search" i], button[aria-label*="Поиск" i], button[aria-label*="Іздеу" i]'
        );
        if (submitBtn && submitBtn !== inputEl && isElementVisibleInViewport(submitBtn)) {
          triggerRealisticClick(submitBtn);
        }
      }
      submitted = true;
    }

    return {
      status: 'OK',
      text: nextVal,
      submitted,
      tag: inputEl.tagName.toLowerCase(),
      label: getAccessibleLabel(inputEl),
    };
  }

  // =========================================================================
  // Feature 6: Magnetic Cursor (HIGHLIGHT_NEAREST & TRIGGER_MAGNET_CLICK)
  // =========================================================================

  function pointToRectDistance(px, py, rect) {
    const dx = Math.max(rect.left - px, 0, px - rect.right);
    const dy = Math.max(rect.top - py, 0, py - rect.bottom);
    return Math.hypot(dx, dy);
  }

  function findNearestInteractive(px, py, radiusPx = MAGNET_RADIUS_PX) {
    const items = scanVisibleInteractiveElements({ useCache: true });
    const releaseRadiusPx = Math.max(radiusPx, MAGNET_RELEASE_RADIUS_PX);
    let best = null;
    let bestEdgeDist = Infinity;
    let bestCenterDist = Infinity;
    let currentTargetEntry = null;
    let currentTargetEdgeDist = Infinity;

    for (const item of items) {
      const edgeDist = pointToRectDistance(px, py, item.rect);
      const isCurrentTarget = Boolean(magnetTarget && item.el === magnetTarget);

      if (isCurrentTarget && edgeDist <= releaseRadiusPx) {
        currentTargetEntry = item;
        currentTargetEdgeDist = edgeDist;
      }

      if (edgeDist > radiusPx) continue;

      const cx = item.rect.left + item.rect.width / 2;
      const cy = item.rect.top + item.rect.height / 2;
      const centerDist = Math.hypot(px - cx, py - cy);

      if (
        edgeDist < bestEdgeDist - 0.5 ||
        (Math.abs(edgeDist - bestEdgeDist) <= 0.5 && centerDist < bestCenterDist)
      ) {
        best = item;
        bestEdgeDist = edgeDist;
        bestCenterDist = centerDist;
      }
    }

    // Sticky Hysteresis (110px snap / 138px release / 24px switch margin):
    // 1. If still inside sticky release radius and no competitor is inside acquire radius, keep locked!
    if (currentTargetEntry && !best) {
      return { ...currentTargetEntry, distance: Math.round(currentTargetEdgeDist) };
    }
    // 2. Keep current locked target unless another button is noticeably (24px) closer,
    //    eliminating highlight flicker between adjacent buttons.
    if (
      currentTargetEntry &&
      best &&
      best.el !== currentTargetEntry.el &&
      currentTargetEdgeDist <= bestEdgeDist + MAGNET_SWITCH_MARGIN_PX
    ) {
      return { ...currentTargetEntry, distance: Math.round(currentTargetEdgeDist) };
    }

    return best ? { ...best, distance: Math.round(bestEdgeDist) } : null;
  }

  function updateDwellRing(progress = 0) {
    if (!dwellRingEl || !dwellArcEl) return;
    const clamped = Math.max(0, Math.min(1, Number(progress) || 0));
    if (clamped > 0.01) {
      dwellRingEl.classList.add('is-active');
      dwellRingEl.dataset.progress = clamped.toFixed(2);
      const offset = DWELL_CIRCUMFERENCE * (1 - clamped);
      dwellArcEl.setAttribute('stroke-dashoffset', offset.toFixed(2));
    } else {
      dwellRingEl.classList.remove('is-active');
      dwellRingEl.dataset.progress = '0';
      dwellArcEl.setAttribute('stroke-dashoffset', String(DWELL_CIRCUMFERENCE));
    }
  }

  function handleEdgeScrollZone(clampedY, enabled) {
    if (!edgeScrollEl) return null;
    if (!enabled) {
      edgeScrollEl.classList.remove('is-visible', 'is-top', 'is-bottom');
      return null;
    }

    const now = performance.now();
    if (clampedY <= EDGE_SCROLL_THRESHOLD) {
      edgeScrollEl.textContent = '▲ Scrolling Up';
      edgeScrollEl.classList.remove('is-bottom');
      edgeScrollEl.classList.add('is-top', 'is-visible');
      if (now - lastEdgeScrollTs >= EDGE_SCROLL_INTERVAL_MS) {
        lastEdgeScrollTs = now;
        handleScroll('up', 140);
      }
      return 'up';
    }
    if (clampedY >= 1 - EDGE_SCROLL_THRESHOLD) {
      edgeScrollEl.textContent = '▼ Scrolling Down';
      edgeScrollEl.classList.remove('is-top');
      edgeScrollEl.classList.add('is-bottom', 'is-visible');
      if (now - lastEdgeScrollTs >= EDGE_SCROLL_INTERVAL_MS) {
        lastEdgeScrollTs = now;
        handleScroll('down', 140);
      }
      return 'down';
    }

    edgeScrollEl.classList.remove('is-visible', 'is-top', 'is-bottom');
    return null;
  }

  function checkHudSosDwell(rawX, rawY, nowMs = Date.now()) {
    if (!floatingHud || hubSyncState.sosPhase !== 'normal') {
      sosDwellStartTs = 0;
      sosDwellTriggered = false;
      floatingHud?.setSosDwellProgress(0);
      return false;
    }
    const rect = floatingHud.getSosButtonRect();
    if (!rect || rect.width <= 0) return false;
    const pad = 16;
    const inside =
      rawX >= rect.left - pad &&
      rawX <= rect.right + pad &&
      rawY >= rect.top - pad &&
      rawY <= rect.bottom + pad;
    if (!inside) {
      sosDwellStartTs = 0;
      sosDwellTriggered = false;
      floatingHud.setSosDwellProgress(0);
      return false;
    }
    if (!sosDwellStartTs) sosDwellStartTs = nowMs;
    const progress = Math.min(1, (nowMs - sosDwellStartTs) / SOS_DWELL_HOLD_MS);
    floatingHud.setSosDwellProgress(progress);
    if (progress >= 1 && !sosDwellTriggered) {
      sosDwellTriggered = true;
      floatingHud.setSosDwellProgress(0);
      dispatchHubAction('TRIGGER_SOS', { reason: 'Hands-free SOS dwell hold (1.4s)', immediate: false });
    }
    return true;
  }

  function handleHighlightNearest(
    normX,
    normY,
    dwellProgress = 0,
    edgeScroll = false,
    { controlMode = 'cursor', autoScroll = null, paused = false, useLocalDwell = false } = {}
  ) {
    ensureOverlay();

    const clampedX = Math.max(0, Math.min(1, Number(normX) || 0));
    const clampedY = Math.max(0, Math.min(1, Number(normY) || 0));
    const rawX = clampedX * window.innerWidth;
    const rawY = clampedY * window.innerHeight;
    const nowMs = Date.now();

    // 1. Safe-Corner Hold (top-left) lets user Pause / Resume hands-free anytime!
    const corner = safeCornerDetector.update(clampedX, clampedY, nowMs);
    floatingHud?.updateSafeCorner({
      visible: corner.inCorner && !corner.inCooldown,
      progress: corner.progress,
      paused: Boolean(paused),
    });
    if (corner.triggered) {
      dispatchHubAction('TOGGLE_PAUSE');
    }

    // 2. Deliberate Hands-Free SOS Dwell Gesture on the HUD SOS button
    if (!paused && checkHudSosDwell(rawX, rawY, nowMs)) {
      cursorEl.classList.add('is-visible');
      cursorEl.classList.remove('is-snapped', 'is-paused');
      setSmoothCursorTarget(rawX, rawY);
      magnetBoxEl.classList.remove('is-visible');
      updateDwellRing(0);
      return { status: 'OK', snapped: false, targetId: null, x: Math.round(rawX), y: Math.round(rawY) };
    }

    // 3. Explicit Pause Mode (anti-fatigue / Midas Touch protection while watching video or reading)
    if (paused) {
      smoothAutoScroller.stop();
      localDwell.reset();
      magnetTarget = null;
      cursorEl.classList.add('is-visible', 'is-paused');
      cursorEl.classList.remove('is-snapped');
      setSmoothCursorTarget(rawX, rawY);
      magnetBoxEl.classList.remove('is-visible');
      edgeScrollEl.classList.remove('is-visible', 'is-top', 'is-bottom');
      updateDwellRing(0);
      return {
        status: 'OK',
        paused: true,
        snapped: false,
        targetId: null,
        x: Math.round(rawX),
        y: Math.round(rawY),
      };
    }

    cursorEl.classList.remove('is-paused');

    // 4. Smooth Auto-Scroll Mode (head tilt up/down beyond configurable Center Dead Zone)
    if (controlMode === 'scroll') {
      localDwell.reset();
      magnetTarget = null;
      magnetBoxEl.classList.remove('is-visible');
      cursorEl.classList.remove('is-visible', 'is-snapped');
      updateDwellRing(0);

      if (autoScroll && autoScroll.active && autoScroll.direction) {
        smoothAutoScroller.setTarget(autoScroll);
        edgeScrollEl.textContent =
          autoScroll.direction === 'up'
            ? `▲ Auto-Scroll Up (${autoScroll.speedPxPerSec} px/s)`
            : `▼ Auto-Scroll Down (${autoScroll.speedPxPerSec} px/s)`;
        edgeScrollEl.classList.toggle('is-top', autoScroll.direction === 'up');
        edgeScrollEl.classList.toggle('is-bottom', autoScroll.direction === 'down');
        edgeScrollEl.classList.add('is-visible');
      } else {
        smoothAutoScroller.stop();
        edgeScrollEl.classList.remove('is-visible', 'is-top', 'is-bottom');
      }

      return {
        status: 'OK',
        controlMode: 'scroll',
        snapped: false,
        targetId: null,
        edgeScrolling: autoScroll?.active ? autoScroll.direction : null,
        x: Math.round(rawX),
        y: Math.round(rawY),
      };
    }

    // 5. Cursor Mode
    smoothAutoScroller.stop();
    const edgeScrolling = handleEdgeScrollZone(clampedY, Boolean(edgeScroll));
    const nearest = findNearestInteractive(rawX, rawY, MAGNET_RADIUS_PX);

    if (nearest) {
      magnetTarget = nearest.el;
      const targetId = getStableElementId(nearest.el);
      const cx = nearest.rect.left + nearest.rect.width / 2;
      const cy = nearest.rect.top + nearest.rect.height / 2;

      // Gentle continuous magnetic pull (never teleports 80px violently across nearby buttons!)
      const pull = Math.max(0, 1 - nearest.distance / MAGNET_RADIUS_PX) * 0.36;
      const glideX = rawX + (cx - rawX) * pull;
      const glideY = rawY + (cy - rawY) * pull;
      cursorEl.classList.add('is-visible', 'is-snapped');
      setSmoothCursorTarget(glideX, glideY);

      let effectiveDwellProgress = dwellProgress;
      if (useLocalDwell) {
        const dState = localDwell.update(targetId, nowMs);
        effectiveDwellProgress = dState.progress;
        if (dState.shouldClick) {
          handleTriggerMagnetClick();
          effectiveDwellProgress = 0;
        }
      }
      updateDwellRing(effectiveDwellProgress);

      positionBox(magnetBoxEl, nearest.rect, 4);
      let matchedHintNum = null;
      if (numbersVisible) {
        for (const [num, el] of numberedElements.entries()) {
          if (el === nearest.el) {
            matchedHintNum = num;
            break;
          }
        }
      }
      const label = getAccessibleLabel(nearest.el);
      magnetLabelEl.textContent = matchedHintNum !== null ? `#${matchedHintNum} · ${label}` : label;
      if (nearest.rect.top < 36) {
        magnetLabelEl.style.bottom = 'auto';
        magnetLabelEl.style.top = 'calc(100% + 6px)';
      } else {
        magnetLabelEl.style.top = 'auto';
        magnetLabelEl.style.bottom = 'calc(100% + 6px)';
      }
      magnetBoxEl.classList.add('is-visible');

      return {
        status: 'OK',
        snapped: true,
        targetId,
        hintNumber: matchedHintNum,
        distance: nearest.distance,
        tag: nearest.el.tagName.toLowerCase(),
        label,
        x: Math.round(cx),
        y: Math.round(cy),
        edgeScrolling,
      };
    }

    // Immediate cancellation of dwell when cursor leaves target bounds!
    if (useLocalDwell) localDwell.reset();
    magnetTarget = null;
    cursorEl.classList.add('is-visible');
    cursorEl.classList.remove('is-snapped');
    setSmoothCursorTarget(rawX, rawY);
    magnetBoxEl.classList.remove('is-visible');
    updateDwellRing(0);

    return {
      status: 'OK',
      snapped: false,
      targetId: null,
      distance: null,
      tag: null,
      label: null,
      x: Math.round(rawX),
      y: Math.round(rawY),
      edgeScrolling,
    };
  }

  function handleTriggerMagnetClick() {
    ensureOverlay();

    let target = magnetTarget && magnetTarget.isConnected ? magnetTarget : null;

    // Multimodal fallback: if Head Mouse cursor is visible over a custom element/canvas outside the magnet list,
    // click whatever interactive element is directly underneath lastCursorPos!
    if (!target && cursorEl && cursorEl.classList.contains('is-visible')) {
      const hit = deepElementFromPoint(lastCursorPos.x, lastCursorPos.y);
      if (hit && hit.id !== HOST_ID && !hit.closest?.(`#${HOST_ID}`)) {
        target =
          hit.closest?.(
            'a[href], button, input, textarea, select, summary, label[for], [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], [onclick]'
          ) || hit;
      }
    }

    if (!target || !target.isConnected) {
      updateDwellRing(0);
      return { status: 'NO_TARGET', clicked: false };
    }

    const editable = isEditableElement(target);
    const label = getAccessibleLabel(target);

    if (editable) {
      activeInput = target;
    }

    updateDwellRing(0);
    cursorEl.classList.add('is-clicking');
    magnetBoxEl.classList.add('is-clicking');

    if (magnetClickTimerId !== null) {
      window.clearTimeout(magnetClickTimerId);
    }
    magnetClickTimerId = window.setTimeout(() => {
      cursorEl.classList.remove('is-clicking');
      magnetBoxEl.classList.remove('is-clicking');
      magnetClickTimerId = null;
    }, 260);

    triggerRealisticClick(target);

    return {
      status: 'OK',
      clicked: true,
      tag: target.tagName.toLowerCase(),
      label,
      isInput: editable,
    };
  }

  function handleHideCursor() {
    magnetTarget = null;
    cursorInitialized = false;
    smoothAutoScroller.stop();
    localDwell.reset();
    safeCornerDetector.reset();
    floatingHud?.updateSafeCorner({ visible: false, progress: 0 });
    if (cursorRafId !== null) {
      window.cancelAnimationFrame(cursorRafId);
      cursorRafId = null;
    }
    updateDwellRing(0);
    if (edgeScrollEl) {
      edgeScrollEl.classList.remove('is-visible', 'is-top', 'is-bottom');
    }
    if (cursorEl) {
      cursorEl.classList.remove('is-visible', 'is-snapped', 'is-clicking', 'is-paused');
    }
    if (magnetBoxEl) {
      magnetBoxEl.classList.remove('is-visible', 'is-clicking');
    }
    return { status: 'OK', visible: false };
  }

  function handleCriticalOverlay(message) {
    ensureOverlay();
    const phase = message.phase === 'sos' ? 'sos' : 'checkin';
    hubSyncState.sosPhase = phase;
    floatingHud?.updateState({ sosPhase: phase });
    sosBanner.show({
      phase,
      lang: message.lang || hubSyncState.lang || 'en-US',
      remainingSec: typeof message.remainingSec === 'number' ? message.remainingSec : 6,
      contactName: message.contactName || hubSyncState.contactName,
      contactPhone: message.contactPhone || hubSyncState.contactPhone,
      emergencyNote: message.emergencyNote || hubSyncState.emergencyNote,
      message: message.message || '',
      playLocalAudio: Boolean(message.playLocalAudio),
      autoEscalate: Boolean(message.autoEscalate),
    });
    return { status: 'OK', phase, visible: true };
  }

  function handleExitCriticalOverlay() {
    hubSyncState.sosPhase = 'normal';
    floatingHud?.updateState({ sosPhase: 'normal' });
    sosBanner?.hide();
    return { status: 'OK', visible: false };
  }

  function handleShowCalibrationDot({ normX = 0.5, normY = 0.5, label = 'Look here', stepText = '' } = {}) {
    ensureOverlay();
    const px = Math.max(24, Math.min(window.innerWidth - 24, Math.round(normX * window.innerWidth)));
    const py = Math.max(24, Math.min(window.innerHeight - 24, Math.round(normY * window.innerHeight)));
    calDotEl.style.transform = `translate3d(${px}px, ${py}px, 0)`;
    calDotLabelEl.textContent = stepText ? `${stepText} · ${label}` : label;
    // Flip label cleanly inward from whichever edge the dot sits on so it never clips offscreen
    calDotEl.classList.toggle('is-bottom-edge', normY > 0.78);
    calDotEl.classList.toggle('is-top-edge', normY < 0.22);
    calDotEl.classList.toggle('is-right-edge', normX > 0.75);
    calDotEl.classList.toggle('is-left-edge', normX < 0.25);
    calDotEl.classList.add('is-visible');
    return { status: 'OK', x: px, y: py };
  }

  function handleHideCalibrationDot() {
    if (calDotEl) {
      calDotEl.classList.remove('is-visible');
    }
    return { status: 'OK', visible: false };
  }

  // =========================================================================
  // Chrome Runtime Message Router
  // =========================================================================

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') {
      return false;
    }

    switch (message.type) {
      case 'PING': {
        flashViewportBorder();
        sendResponse({
          status: 'OK',
          title: document.title || window.location.hostname,
          url: window.location.href,
        });
        return false;
      }

      case 'SHOW_NUMBERS': {
        sendResponse(showNumbers());
        return false;
      }

      case 'HIDE_NUMBERS': {
        sendResponse(hideNumbers());
        return false;
      }

      case 'CLICK_NUMBER': {
        clickNumber(message.number ?? message.n)
          .then((res) => sendResponse(res))
          .catch((err) => sendResponse({ status: 'ERROR', error: String(err) }));
        return true; // Keep message channel open for 300ms highlight + click
      }

      case 'GET_PAGE_CONTEXT': {
        sendResponse(getPageContext());
        return false;
      }

      case 'CLICK_CONTEXT_ELEMENT': {
        clickContextElement(message.number)
          .then((res) => sendResponse(res))
          .catch((err) => sendResponse({ status: 'ERROR', error: String(err) }));
        return true;
      }

      case 'PROBE_POINT': {
        sendResponse(probePoint(message.x, message.y));
        return false;
      }

      case 'CLICK_POINT': {
        clickPoint(message.x, message.y)
          .then((res) => sendResponse(res))
          .catch((err) => sendResponse({ status: 'ERROR', error: String(err) }));
        return true;
      }

      case 'SCROLL': {
        sendResponse(handleScroll(message.direction, message.amount));
        return false;
      }

      case 'TYPE_TEXT': {
        sendResponse(
          handleTypeText(message.text, Boolean(message.submit), Boolean(message.append), {
            fromAI: Boolean(message.fromAI),
          })
        );
        return false;
      }

      case 'HIGHLIGHT_NEAREST': {
        sendResponse(
          handleHighlightNearest(
            message.normX,
            message.normY,
            message.dwellProgress,
            Boolean(message.edgeScroll),
            {
              controlMode: message.controlMode || hubSyncState.controlMode || 'cursor',
              autoScroll: message.autoScroll || null,
              paused: typeof message.paused === 'boolean' ? message.paused : hubSyncState.paused,
              useLocalDwell: Boolean(message.useLocalDwell),
            }
          )
        );
        return false;
      }

      case 'TRIGGER_MAGNET_CLICK': {
        sendResponse(handleTriggerMagnetClick());
        return false;
      }

      case 'HIDE_CURSOR': {
        sendResponse(handleHideCursor());
        return false;
      }

      case 'ENTER_CRITICAL_OVERLAY':
      case 'UPDATE_CRITICAL_OVERLAY': {
        sendResponse(handleCriticalOverlay(message));
        return false;
      }

      case 'EXIT_CRITICAL_OVERLAY': {
        sendResponse(handleExitCriticalOverlay());
        return false;
      }

      case 'SHOW_CALIBRATION_DOT': {
        sendResponse(handleShowCalibrationDot(message));
        return false;
      }

      case 'HIDE_CALIBRATION_DOT': {
        sendResponse(handleHideCalibrationDot());
        return false;
      }

      case MSG.HUD_STATE_SYNC: {
        applyHubSyncState(message.state || {});
        sendResponse({ status: 'OK' });
        return false;
      }

      case MSG.SOS_BROADCAST: {
        sendResponse(
          handleCriticalOverlay({
            ...message,
            playLocalAudio: message.phase === 'sos',
            autoEscalate: message.phase === 'checkin',
          })
        );
        return false;
      }

      case MSG.SOS_RESOLVE: {
        sendResponse(handleExitCriticalOverlay());
        return false;
      }

      default:
        return false;
    }
  });

  // =========================================================================
  // Long-Lived Port Connection to Background Hub (Auto-Reconnects on SW Idle)
  // =========================================================================

  function applyHubSyncState(nextState) {
    hubSyncState = { ...hubSyncState, ...nextState };
    if (typeof hubSyncState.dwellMs === 'number') {
      localDwell.setDwellMs(hubSyncState.dwellMs);
    }
    ensureOverlay();
    floatingHud?.updateState(hubSyncState);
    if (hubSyncState.paused) {
      smoothAutoScroller.stop();
      localDwell.reset();
    }
  }

  function handlePortMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === MSG.HUD_STATE_SYNC && msg.state) {
      applyHubSyncState(msg.state);
    } else if (msg.type === MSG.TRACKING_FRAME) {
      if (msg.faceLost) {
        floatingHud?.updateState({ faceLost: true, trackingActive: true });
        smoothAutoScroller.stop();
        localDwell.reset();
        updateDwellRing(0);
        return;
      }
      floatingHud?.updateState({ faceLost: false, trackingActive: true, paused: Boolean(msg.paused) });
      if (typeof msg.dwellMs === 'number') localDwell.setDwellMs(msg.dwellMs);
      handleHighlightNearest(msg.normX, msg.normY, 0, Boolean(msg.edgeScrollEnabled), {
        controlMode: msg.controlMode || hubSyncState.controlMode,
        autoScroll: msg.autoScroll || null,
        paused: Boolean(msg.paused || hubSyncState.paused),
        useLocalDwell: Boolean(msg.dwellEnabled),
      });
    } else if (msg.type === 'SHOW_NUMBERS') {
      showNumbers();
    } else if (msg.type === 'HIDE_NUMBERS') {
      hideNumbers();
    } else if (msg.type === 'HIDE_CURSOR') {
      handleHideCursor();
    } else if (msg.type === MSG.SOS_BROADCAST) {
      handleCriticalOverlay({
        ...msg,
        playLocalAudio: msg.phase === 'sos',
        autoEscalate: msg.phase === 'checkin',
      });
    } else if (msg.type === MSG.SOS_RESOLVE) {
      handleExitCriticalOverlay();
    }
  }

  function connectContentPort() {
    if (portReconnectTimer !== null) {
      window.clearTimeout(portReconnectTimer);
      portReconnectTimer = null;
    }
    try {
      contentPort = chrome.runtime.connect({ name: PORT_NAMES.CONTENT });
    } catch {
      schedulePortReconnect();
      return;
    }
    contentPort.onMessage.addListener(handlePortMessage);
    contentPort.onDisconnect.addListener(() => {
      contentPort = null;
      schedulePortReconnect();
    });
  }

  function schedulePortReconnect() {
    if (portReconnectTimer !== null) return;
    portReconnectTimer = window.setTimeout(() => {
      portReconnectTimer = null;
      connectContentPort();
    }, 1500);
  }

  // Mount minimal Shadow DOM HUD cleanly & establish long-lived Port
  ensureOverlay();
  connectContentPort();
})();
