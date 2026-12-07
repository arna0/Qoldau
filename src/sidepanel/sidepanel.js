// Qolqanat Side Panel Controller
// Manages assistant UI state, command log, and messaging to active tab content.js.

const statusOrb = document.getElementById('status-orb');
const statusPill = document.getElementById('status-pill');
const orbLabel = document.getElementById('orb-label');
const testBtn = document.getElementById('test-connection-btn');
const clearLogBtn = document.getElementById('clear-log-btn');
const commandLog = document.getElementById('command-log');

let resetStateTimer = null;

const STATE_PILL_TEXT = {
  idle: 'READY',
  pinging: 'PINGING',
  connected: 'LINK OK',
  error: 'BLOCKED',
};

function formatTime(date = new Date()) {
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function appendLog(kind, message) {
  const li = document.createElement('li');
  li.className = 'log-item';

  const timeEl = document.createElement('span');
  timeEl.className = 'log-time';
  timeEl.textContent = formatTime();

  const tagEl = document.createElement('span');
  tagEl.className = 'log-tag';
  tagEl.dataset.kind = kind;
  tagEl.textContent = kind;

  const msgEl = document.createElement('span');
  msgEl.className = 'log-msg';
  msgEl.textContent = message;

  li.append(timeEl, tagEl, msgEl);
  commandLog.appendChild(li);
  commandLog.scrollTop = commandLog.scrollHeight;
}

function setUIState(state, labelText, autoResetMs = 0) {
  statusOrb.dataset.state = state;
  statusPill.dataset.state = state;
  statusPill.textContent = STATE_PILL_TEXT[state] || 'READY';
  orbLabel.textContent = labelText;

  if (resetStateTimer !== null) {
    window.clearTimeout(resetStateTimer);
    resetStateTimer = null;
  }

  if (autoResetMs > 0) {
    resetStateTimer = window.setTimeout(() => {
      statusOrb.dataset.state = 'idle';
      statusPill.dataset.state = 'idle';
      statusPill.textContent = STATE_PILL_TEXT.idle;
      orbLabel.textContent = 'Standing by for active tab';
      resetStateTimer = null;
    }, autoResetMs);
  }
}

function isRestrictedUrl(url = '') {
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

async function getTargetActiveTab() {
  const [currentTab] = await chrome.tabs.query({
    active: true,
    currentWindow: true,
  });

  if (currentTab && currentTab.url && !currentTab.url.startsWith('chrome-extension://')) {
    return currentTab;
  }

  // Fallback when sidepanel.html is opened in a standalone test/devtools window:
  // target the active webpage tab in a normal browser window.
  const activeNormalTabs = await chrome.tabs.query({
    active: true,
    windowType: 'normal',
  });
  const webTab = activeNormalTabs.find(
    (tab) => tab.url && !tab.url.startsWith('chrome-extension://')
  );
  return webTab || currentTab || null;
}

async function sendPingToTab(tabId) {
  const startedAt = performance.now();
  const response = await chrome.tabs.sendMessage(tabId, {
    type: 'PING',
    source: 'qolqanat-sidepanel',
    timestamp: Date.now(),
  });
  const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
  return { response, latencyMs };
}

async function testPageConnection() {
  testBtn.disabled = true;
  setUIState('pinging', 'Sending PING to active tab...');

  try {
    const activeTab = await getTargetActiveTab();

    if (!activeTab || typeof activeTab.id !== 'number') {
      throw new Error('No active browser tab found.');
    }

    if (isRestrictedUrl(activeTab.url)) {
      setUIState('error', 'Restricted browser page (switch to a normal website)', 3500);
      appendLog(
        'ERR',
        `Cannot access ${activeTab.url || 'internal page'}. Open any regular website (e.g. wikipedia.org) and retry.`
      );
      return;
    }

    appendLog('TX', `PING -> Tab #${activeTab.id} (${activeTab.title || activeTab.url})`);

    let result;
    try {
      result = await sendPingToTab(activeTab.id);
    } catch (firstError) {
      // Tab may have been open prior to loading/reloading the extension.
      // Dynamically inject content.js and retry once.
      appendLog('SYS', 'Content script not yet attached; injecting content.js...');
      await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        files: ['content.js'],
      });
      result = await sendPingToTab(activeTab.id);
    }

    if (result?.response?.status === 'OK') {
      setUIState('connected', `Connected (${result.latencyMs} ms) — Viewport flashed`, 2500);
      appendLog(
        'RX',
        `OK (${result.latencyMs} ms) from "${result.response.title || 'Active Page'}"`
      );
    } else {
      throw new Error('Unexpected response from content script.');
    }
  } catch (error) {
    setUIState('error', 'Connection failed — see log', 3000);
    appendLog('ERR', error instanceof Error ? error.message : String(error));
  } finally {
    testBtn.disabled = false;
  }
}

testBtn.addEventListener('click', testPageConnection);
statusOrb.addEventListener('click', testPageConnection);
clearLogBtn.addEventListener('click', () => {
  commandLog.innerHTML = '';
  appendLog('SYS', 'Command log cleared.');
});

appendLog('SYS', 'Qolqanat Side Panel initialized (MV3). Click "Test Page Connection" on any webpage.');
