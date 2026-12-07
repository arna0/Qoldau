// Qolqanat MV3 Service Worker
// Configures Chrome so clicking the extension toolbar icon opens the Side Panel.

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

// Ensure behavior is also registered whenever the service worker wakes up.
enableOpenPanelOnActionClick();
