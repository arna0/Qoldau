// Qolqanat Content Script (injected into <all_urls>)
// Listens for commands from the Side Panel and performs safe DOM feedback/actions.

(() => {
  if (window.__QOLQANAT_CONTENT_INITIALIZED__) {
    return;
  }
  window.__QOLQANAT_CONTENT_INITIALIZED__ = true;

  const OVERLAY_ID = 'qolqanat-viewport-flash-overlay';
  const FLASH_DURATION_MS = 1000;
  let clearTimerId = null;

  function flashViewportBorder() {
    let overlay = document.getElementById(OVERLAY_ID);

    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = OVERLAY_ID;
      overlay.setAttribute('aria-hidden', 'true');
      Object.assign(overlay.style, {
        position: 'fixed',
        inset: '0',
        zIndex: '2147483647',
        pointerEvents: 'none',
        boxSizing: 'border-box',
        border: '6px solid #22d3ee',
        boxShadow: 'inset 0 0 28px rgba(34, 211, 238, 0.55)',
        borderRadius: '4px',
        opacity: '1',
        transition: 'opacity 220ms ease-out',
      });

      const badge = document.createElement('div');
      badge.textContent = 'Qolqanat Connected';
      Object.assign(badge.style, {
        position: 'fixed',
        top: '14px',
        right: '14px',
        padding: '6px 12px',
        borderRadius: '999px',
        background: 'rgba(7, 11, 20, 0.9)',
        border: '1px solid rgba(34, 211, 238, 0.7)',
        color: '#67e8f9',
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: '12px',
        fontWeight: '600',
        letterSpacing: '0.04em',
        boxShadow: '0 6px 20px rgba(0, 0, 0, 0.35)',
      });
      overlay.appendChild(badge);
      document.documentElement.appendChild(overlay);
    } else {
      overlay.style.opacity = '1';
    }

    if (clearTimerId !== null) {
      window.clearTimeout(clearTimerId);
    }

    clearTimerId = window.setTimeout(() => {
      const activeOverlay = document.getElementById(OVERLAY_ID);
      if (!activeOverlay) return;
      activeOverlay.style.opacity = '0';
      window.setTimeout(() => {
        activeOverlay.remove();
      }, 240);
      clearTimerId = null;
    }, FLASH_DURATION_MS);
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') {
      return false;
    }

    if (message.type === 'PING') {
      flashViewportBorder();
      sendResponse({
        status: 'OK',
        title: document.title || window.location.hostname,
        url: window.location.href,
      });
      return false;
    }

    return false;
  });
})();
