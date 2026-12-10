// Qoldau Side Panel ↔ browser tab bridge.
// Resolves which tab the user is working in, refuses browser-internal pages,
// and delivers commands to the content script (injecting it on demand).

let cachedActiveTab = null;
let log = () => {};

/** Lets the side panel route bridge diagnostics into its command log. */
export function setTabBridgeLogger(fn) {
  log = typeof fn === 'function' ? fn : () => {};
}

export function isRestrictedUrl(url = '') {
  return (
    !url ||
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('https://chrome.google.com/webstore') ||
    url.startsWith('https://chromewebstore.google.com')
  );
}

export function invalidateActiveTabCache() {
  cachedActiveTab = null;
}

export async function getTargetActiveTab({ useCache = false } = {}) {
  if (useCache && cachedActiveTab && typeof cachedActiveTab.id === 'number') {
    return cachedActiveTab;
  }

  const [currentTab] = await chrome.tabs.query({
    active: true,
    currentWindow: true,
  });

  if (currentTab && currentTab.url && !currentTab.url.startsWith('chrome-extension://')) {
    cachedActiveTab = currentTab;
    return currentTab;
  }

  const activeNormalTabs = await chrome.tabs.query({
    active: true,
    windowType: 'normal',
  });
  // Tabs whose URL we cannot see (chrome://, other extensions) are still real targets:
  // sendToActiveTab() reports them as restricted instead of falling back to our own UI tab.
  const webTab = activeNormalTabs.find((tab) => !tab.url?.startsWith('chrome-extension://'));
  const resolved = webTab || currentTab || null;
  cachedActiveTab = resolved && !resolved.url?.startsWith('chrome-extension://') ? resolved : null;
  return resolved;
}

export async function sendToActiveTab(payload) {
  const isHighFreqCursor = payload?.type === 'HIGHLIGHT_NEAREST';
  let activeTab = await getTargetActiveTab({ useCache: isHighFreqCursor });

  if (!activeTab || typeof activeTab.id !== 'number') {
    throw new Error('No active browser tab found.');
  }

  if (isRestrictedUrl(activeTab.url)) {
    const err = new Error(`Cannot access ${activeTab.url || 'internal page'}. Open any regular website and retry.`);
    err.code = 'RESTRICTED_URL';
    throw err;
  }

  const startedAt = performance.now();
  const message = { ...payload, source: 'qoldau-sidepanel', timestamp: Date.now() };

  let response;
  try {
    response = await chrome.tabs.sendMessage(activeTab.id, message);
  } catch {
    // Re-resolve active tab in case cached tab was closed or navigated
    invalidateActiveTabCache();
    activeTab = await getTargetActiveTab({ useCache: false });
    if (!activeTab || typeof activeTab.id !== 'number') {
      throw new Error('No active browser tab found.');
    }
    if (isRestrictedUrl(activeTab.url)) {
      const err = new Error(`Cannot access ${activeTab.url || 'internal page'}. Open any regular website and retry.`);
      err.code = 'RESTRICTED_URL';
      throw err;
    }
    log('SYS', 'Content script not yet attached; injecting content.js...');
    await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      files: ['content.js'],
    });
    response = await chrome.tabs.sendMessage(activeTab.id, message);
  }

  const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
  return { response, latencyMs, tab: activeTab };
}
