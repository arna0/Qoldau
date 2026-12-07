// Qolqanat Side Panel Controller
// Manages assistant UI state, command log, and messaging to active tab content.js.

const statusOrb = document.getElementById('status-orb');
const statusPill = document.getElementById('status-pill');
const orbLabel = document.getElementById('orb-label');
const testBtn = document.getElementById('test-connection-btn');
const toggleNumbersBtn = document.getElementById('toggle-numbers-btn');
const scrollUpBtn = document.getElementById('scroll-up-btn');
const scrollDownBtn = document.getElementById('scroll-down-btn');
const clickNumberInput = document.getElementById('click-number-input');
const clickNumberBtn = document.getElementById('click-number-btn');
const dictateTextInput = document.getElementById('dictate-text-input');
const typeTextBtn = document.getElementById('type-text-btn');
const clearLogBtn = document.getElementById('clear-log-btn');
const commandLog = document.getElementById('command-log');

let resetStateTimer = null;
let numbersShown = false;

const STATE_PILL_TEXT = {
  idle: 'READY',
  pinging: 'ACTIVE',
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

  const activeNormalTabs = await chrome.tabs.query({
    active: true,
    windowType: 'normal',
  });
  const webTab = activeNormalTabs.find(
    (tab) => tab.url && !tab.url.startsWith('chrome-extension://')
  );
  return webTab || currentTab || null;
}

async function sendToActiveTab(payload) {
  const activeTab = await getTargetActiveTab();

  if (!activeTab || typeof activeTab.id !== 'number') {
    throw new Error('No active browser tab found.');
  }

  if (isRestrictedUrl(activeTab.url)) {
    const err = new Error(
      `Cannot access ${activeTab.url || 'internal page'}. Open any regular website and retry.`
    );
    err.code = 'RESTRICTED_URL';
    throw err;
  }

  const startedAt = performance.now();
  const message = { ...payload, source: 'qolqanat-sidepanel', timestamp: Date.now() };

  let response;
  try {
    response = await chrome.tabs.sendMessage(activeTab.id, message);
  } catch {
    appendLog('SYS', 'Content script not yet attached; injecting content.js...');
    await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      files: ['content.js'],
    });
    response = await chrome.tabs.sendMessage(activeTab.id, message);
  }

  const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
  return { response, latencyMs, tab: activeTab };
}

async function runTabCommand(payload, txSummary, onSuccess) {
  setUIState('pinging', `Running ${payload.type}...`);
  try {
    appendLog('TX', txSummary);
    const result = await sendToActiveTab(payload);
    if (result?.response?.status === 'OK') {
      onSuccess(result);
    } else {
      throw new Error(result?.response?.error || `Command ${payload.type} returned ${result?.response?.status}`);
    }
  } catch (error) {
    const label =
      error?.code === 'RESTRICTED_URL'
        ? 'Restricted browser page (switch to a normal website)'
        : 'Command failed — see log';
    setUIState('error', label, 3000);
    appendLog('ERR', error instanceof Error ? error.message : String(error));
  }
}

async function testPageConnection() {
  testBtn.disabled = true;
  await runTabCommand({ type: 'PING' }, 'PING -> Active Tab', ({ response, latencyMs }) => {
    setUIState('connected', `Connected (${latencyMs} ms) — Viewport flashed`, 2500);
    appendLog('RX', `OK (${latencyMs} ms) from "${response.title || 'Active Page'}"`);
  });
  testBtn.disabled = false;
}

async function toggleNumbers() {
  const nextType = numbersShown ? 'HIDE_NUMBERS' : 'SHOW_NUMBERS';
  await runTabCommand({ type: nextType }, nextType, ({ response, latencyMs }) => {
    numbersShown = Boolean(response.visible);
    toggleNumbersBtn.dataset.active = String(numbersShown);
    toggleNumbersBtn.textContent = numbersShown ? `Hide Numbers (${response.count})` : 'Show Numbers';
    setUIState(
      'connected',
      numbersShown ? `Showing ${response.count} numbered targets` : 'Number badges hidden',
      2000
    );
    appendLog('RX', `${nextType} OK (${latencyMs} ms) — ${response.count} elements`);
  });
}

async function clickNumberFromInput() {
  const n = Number(clickNumberInput.value);
  if (!Number.isInteger(n) || n < 1) {
    appendLog('ERR', 'Enter a valid element number (1, 2, 3...) before clicking.');
    return;
  }
  await runTabCommand({ type: 'CLICK_NUMBER', number: n }, `CLICK_NUMBER(${n})`, ({ response }) => {
    setUIState('connected', `Clicked #${n}: ${response.label}`, 2200);
    appendLog(
      'RX',
      `CLICK_NUMBER(${n}) OK -> <${response.tag}> "${response.label}"${response.isInput ? ' [active input]' : ''}`
    );
  });
}

async function typeTextFromInput(submit = false) {
  const text = dictateTextInput.value;
  if (!text) {
    appendLog('ERR', 'Type text to dictate first.');
    return;
  }
  await runTabCommand(
    { type: 'TYPE_TEXT', text, submit },
    `TYPE_TEXT("${text}"${submit ? ', submit' : ''})`,
    ({ response }) => {
      setUIState('connected', `Typed into <${response.tag}>`, 2000);
      appendLog('RX', `TYPE_TEXT OK -> "${response.text}"${response.submitted ? ' [submitted]' : ''}`);
    }
  );
}

testBtn.addEventListener('click', testPageConnection);
statusOrb.addEventListener('click', testPageConnection);
toggleNumbersBtn.addEventListener('click', toggleNumbers);
scrollUpBtn.addEventListener('click', () =>
  runTabCommand({ type: 'SCROLL', direction: 'up', amount: 420 }, 'SCROLL(up, 420)', ({ response }) => {
    setUIState('connected', 'Scrolled up smoothly', 1500);
    appendLog('RX', `SCROLL OK (scrollY=${response.scrollY})`);
  })
);
scrollDownBtn.addEventListener('click', () =>
  runTabCommand(
    { type: 'SCROLL', direction: 'down', amount: 420 },
    'SCROLL(down, 420)',
    ({ response }) => {
      setUIState('connected', 'Scrolled down smoothly', 1500);
      appendLog('RX', `SCROLL OK (scrollY=${response.scrollY})`);
    }
  )
);
clickNumberBtn.addEventListener('click', clickNumberFromInput);
typeTextBtn.addEventListener('click', () => typeTextFromInput(false));
dictateTextInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') typeTextFromInput(true);
});
clearLogBtn.addEventListener('click', () => {
  commandLog.innerHTML = '';
  appendLog('SYS', 'Command log cleared.');
});

// Expose clean messaging bridge for automated live E2E tests & upcoming voice/head modules
window.QolqanatBridge = { sendToActiveTab };

appendLog('SYS', 'Qolqanat Side Panel initialized (MV3). Ready for commands.');
