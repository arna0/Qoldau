// Qolqanat MV3 Service Worker
// 1. Opens the Side Panel when the extension toolbar icon is clicked.
// 2. Relays the global Ctrl+Shift+S Critical Mode shortcut even when a webpage has focus.

async function enableOpenPanelOnActionClick() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (error) {
    console.error('[Qolqanat] Failed to configure sidePanel behavior:', error);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  enableOpenPanelOnActionClick();
});

chrome.runtime.onStartup.addListener(() => {
  enableOpenPanelOnActionClick();
});

chrome.commands?.onCommand?.addListener(async (command) => {
  if (command === 'trigger-critical-mode') {
    try {
      await chrome.runtime.sendMessage({
        type: 'GLOBAL_CRITICAL_HOTKEY',
        timestamp: Date.now(),
      });
    } catch {
      // Side panel may not be open yet; ignore cleanly
    }
  }
});

// Ensure behavior is registered whenever the service worker wakes up.
enableOpenPanelOnActionClick();
