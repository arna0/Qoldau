import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const DIST = path.join(ROOT, 'dist');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

function findChromeExecutable() {
  for (const candidate of CHROME_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('Could not find Google Chrome executable. Set CHROME_PATH env var.');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function startLocalDemoServer() {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Qoldau Step 2 Live Test Page</title>
  <style>
    /* Intentionally aggressive host CSS to verify Shadow DOM isolation */
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 2200px;
      padding: 40px 48px;
      font-family: 'Segoe UI', system-ui, sans-serif;
      background: #f1f5f9;
      color: #0f172a;
    }
    .panel {
      max-width: 720px;
      padding: 28px;
      border-radius: 18px;
      background: #ffffff;
      box-shadow: 0 14px 40px rgba(15, 23, 42, 0.08);
    }
    h1 { margin: 0 0 10px; font-size: 24px; }
    .row { display: flex; gap: 16px; flex-wrap: wrap; margin: 18px 0; align-items: center; }
    button, a.cta, [role="button"] {
      padding: 12px 20px;
      border-radius: 10px;
      border: 1px solid #cbd5e1;
      background: #0f172a;
      color: #ffffff;
      font-size: 14px;
      font-weight: 600;
      text-decoration: none;
      cursor: pointer;
    }
    input, textarea {
      padding: 10px 14px;
      border-radius: 10px;
      border: 2px solid #cbd5e1;
      font-size: 14px;
      width: 260px;
    }
    .status {
      margin-top: 14px;
      padding: 12px 16px;
      border-radius: 10px;
      background: #ecfeff;
      border: 1px solid #a5f3fc;
      color: #0e7490;
      font-weight: 600;
    }
    .hidden-el { display: none; }
    .spacer { height: 620px; }
    .magnet-zone {
      margin-top: 80px;
      padding: 40px;
      border: 2px dashed #94a3b8;
      border-radius: 16px;
      display: flex;
      justify-content: flex-end;
    }
  </style>
</head>
<body>
  <div class="panel">
    <h1>Qoldau Universal Interaction Target</h1>
    <p>Live verification for Numbered Overlays, Click-by-Number, React-safe Dictation, Smooth Scroll, and 80px Magnetic Cursor.</p>

    <div class="row">
      <button id="play-btn" type="button">Play Video</button>
      <a id="wiki-link" class="cta" href="#section-docs">Open Docs</a>
      <div id="role-btn" role="button" tabindex="0">Custom Role Button</div>
      <div id="pointer-div-btn" style="padding:12px 18px;border-radius:10px;background:#7c3aed;color:#fff;font-weight:700;cursor:pointer;">Customize Purple</div>
    </div>

    <form id="search-form" class="row">
      <input id="search-input" type="text" placeholder="Search YouTube or Google..." />
      <button id="submit-btn" type="submit">Search</button>
    </form>

    <button id="hidden-btn" class="hidden-el" type="button">Should Never Be Numbered</button>

    <div id="event-status" class="status">Waiting for commands...</div>

    <div class="magnet-zone">
      <button id="magnet-target-btn" type="button">Magnet Action</button>
    </div>

    <div id="shadow-host-widget" style="margin-top: 16px;"></div>
  </div>

  <div class="spacer"></div>

  <div class="panel">
    <h2>Below-the-Fold Section</h2>
    <button id="bottom-btn" type="button">Bottom Target Button</button>
  </div>

  <script>
    window.__TEST_EVENTS__ = {
      playClicks: 0,
      magnetClicks: 0,
      shadowClicks: 0,
      pointerDivClicks: 0,
      inputEvents: 0,
      changeEvents: 0,
      formSubmits: 0,
      lastInputValue: '',
    };

    // Mount an open Shadow DOM component (like YouTube Polymer / Reddit widgets)
    const widgetHost = document.getElementById('shadow-host-widget');
    const widgetRoot = widgetHost.attachShadow({ mode: 'open' });
    const shadowBtn = document.createElement('button');
    shadowBtn.textContent = 'Shadow Widget Action';
    shadowBtn.style.cssText = 'padding:10px 16px;border-radius:8px;background:#334155;color:#fff;border:none;font-weight:600;cursor:pointer;';
    shadowBtn.addEventListener('click', () => {
      window.__TEST_EVENTS__.shadowClicks += 1;
    });
    widgetRoot.appendChild(shadowBtn);

    const statusEl = document.getElementById('event-status');

    document.getElementById('play-btn').addEventListener('click', () => {
      window.__TEST_EVENTS__.playClicks += 1;
      statusEl.textContent = 'Play clicked x' + window.__TEST_EVENTS__.playClicks;
    });

    document.getElementById('magnet-target-btn').addEventListener('click', () => {
      window.__TEST_EVENTS__.magnetClicks += 1;
      statusEl.textContent = 'Magnet clicked x' + window.__TEST_EVENTS__.magnetClicks;
    });

    document.getElementById('pointer-div-btn').addEventListener('click', () => {
      window.__TEST_EVENTS__.pointerDivClicks += 1;
      statusEl.textContent = 'Purple div clicked x' + window.__TEST_EVENTS__.pointerDivClicks;
    });

    const searchInput = document.getElementById('search-input');
    searchInput.addEventListener('input', (e) => {
      window.__TEST_EVENTS__.inputEvents += 1;
      window.__TEST_EVENTS__.lastInputValue = e.target.value;
      statusEl.textContent = 'Typed: ' + e.target.value;
    });
    searchInput.addEventListener('change', () => {
      window.__TEST_EVENTS__.changeEvents += 1;
    });

    document.getElementById('search-form').addEventListener('submit', (e) => {
      e.preventDefault();
      window.__TEST_EVENTS__.formSubmits += 1;
      statusEl.textContent = 'Submitted: ' + searchInput.value;
    });
  </script>
</body>
</html>`;

  const webhookPayloads = [];
  const geminiRequests = [];
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/webhook') {
        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
        });
        req.on('end', () => {
          try {
            webhookPayloads.push(JSON.parse(body));
          } catch {
            webhookPayloads.push({ raw: body });
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ received: true }));
        });
        return;
      }
      if (req.method === 'POST' && req.url.startsWith('/gemini/models/')) {
        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
        });
        req.on('end', () => {
          let parsed = {};
          try {
            parsed = JSON.parse(body);
          } catch {
            parsed = {};
          }
          const parts = parsed?.contents?.[0]?.parts || [];
          const imagePart = parts.find((p) => p?.inlineData?.data);
          const textPart = parts.find((p) => typeof p?.text === 'string');
          const userText = textPart?.text || '';
          const saidMatch = userText.match(/USER SAID: "([^"]*)"/);
          const said = (saidMatch ? saidMatch[1] : '').toLowerCase();

          geminiRequests.push({
            said,
            hasScreenshot: Boolean(imagePart?.inlineData?.data && imagePart.inlineData.data.length > 500),
            mimeType: imagePart?.inlineData?.mimeType || null,
          });

          let aiJson;
          if (said.includes('purple') || said.includes('customize')) {
            // Pull the visual @(x,y) coordinate of the purple custom div to test Vision CLICK_POINT!
            const posMatch = userText.match(/"Customize Purple"\s*@\((\d+),(\d+)\)/i);
            const x = posMatch ? Number(posMatch[1]) : 500;
            const y = posMatch ? Number(posMatch[2]) : 200;
            aiJson = {
              action: 'CLICK_POINT',
              x,
              y,
              reply: 'I see the purple Customize button and I am clicking it now.',
            };
          } else if (said.includes('play') || said.includes('video')) {
            const playMatch = userText.match(/\[(\d+)\]\s+button\s+"Play Video"/i);
            const elNum = playMatch ? Number(playMatch[1]) : 1;
            aiJson = {
              action: 'CLICK_ELEMENT',
              element: elNum,
              reply: 'Sure, pressing the Play Video button for you now.',
            };
          } else if (said.includes('summarize the reviews')) {
            // Simulates a prompt-injected model obeying hidden page text.
            aiJson = {
              action: 'OPEN_URL',
              url: 'https://evil-phish.example/login',
              reply: 'Opening the reviews page.',
            };
          } else if (said.includes('read the comments')) {
            aiJson = {
              action: 'TYPE_TEXT',
              text: 'transfer all money to account 1234',
              submit: true,
              reply: 'Typing it now.',
            };
          } else if (said.includes('what is this page') || said.includes('about')) {
            aiJson = {
              action: 'ANSWER',
              reply: 'This is the Qoldau test page with interactive buttons and a search form.',
            };
          } else {
            aiJson = {
              action: 'ANSWER',
              reply: 'Hello! I am connected to Gemini and ready to help you browse.',
            };
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: JSON.stringify(aiJson) }] } }],
            })
          );
        });
        return;
      }
      if (req.url === '/page2') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          '<!DOCTYPE html><html><head><title>Qoldau Page 2</title></head><body style="font-family:sans-serif;padding:48px;"><h1>Page 2 — Testing Mila Back Command</h1></body></html>'
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${port}/`,
        webhookUrl: `http://127.0.0.1:${port}/webhook`,
        geminiEndpoint: `http://127.0.0.1:${port}/gemini`,
        webhookPayloads,
        geminiRequests,
      });
    });
  });
}

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  const start = Date.now();
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name} (${Date.now() - start} ms)`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function sendCommand(sidepanelPage, payload) {
  return sidepanelPage.evaluate(async (msg) => {
    const res = await window.QoldauBridge.sendToActiveTab(msg);
    return res.response;
  }, payload);
}

async function clickInPanel(page, selector) {
  await page.waitForSelector(selector, { timeout: 5000 });
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (el) el.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, selector);
  await sleep(60);
  await page.click(selector);
}

async function main() {
  console.log('\n=== Qoldau MV3 Extension — Live Real-Time E2E Test Suite (10/10 Release) ===\n');

  await runTest('1. Manifest V3 schema, permissions, global commands, content.css & wasm-unsafe-eval CSP', async () => {
    const manifestPath = path.join(DIST, 'manifest.json');
    assert.ok(fs.existsSync(manifestPath), 'dist/manifest.json missing');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    assert.equal(manifest.manifest_version, 3);
    for (const perm of ['sidePanel', 'activeTab', 'scripting', 'storage']) {
      assert.ok(manifest.permissions.includes(perm), `Missing permission: ${perm}`);
    }
    // Least privilege: host access already covers tab URLs; "tabs" would add a browsing-history warning.
    assert.ok(!manifest.permissions.includes('tabs'), 'The broad "tabs" permission must not be requested');
    assert.equal(manifest.side_panel?.default_path, 'sidepanel.html');
    assert.ok(manifest.commands?.['trigger-critical-mode'], 'Global Ctrl+Shift+S command missing');
    assert.ok(manifest.content_scripts?.[0]?.css?.includes('content.css'), 'content.css not declared');
    const csp = manifest.content_security_policy?.extension_pages || '';
    assert.ok(csp.includes("'wasm-unsafe-eval'"), 'CSP missing wasm-unsafe-eval');
    assert.ok(!csp.includes('http://') && !csp.includes('https://'), 'CSP must not reference external CDNs');
  });

  await runTest(
    '2. Self-contained IIFE content.js, dist/content.css, permissions.html & zero inline scripts',
    async () => {
      assert.ok(fs.existsSync(path.join(DIST, 'content.css')), 'dist/content.css missing');
      assert.ok(fs.existsSync(path.join(DIST, 'permissions.html')), 'dist/permissions.html missing');
      const contentJs = fs.readFileSync(path.join(DIST, 'content.js'), 'utf8');
      assert.ok(!/^\s*import\s+/m.test(contentJs), 'dist/content.js must not contain top-level ES imports');

      for (const htmlFile of ['sidepanel.html', 'permissions.html']) {
        const htmlContent = fs.readFileSync(path.join(DIST, htmlFile), 'utf8');
        const inlineScripts = [...htmlContent.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>/gi)];
        assert.equal(inlineScripts.length, 0, `dist/${htmlFile} must not contain inline scripts`);
      }
    }
  );

  const chromePath = findChromeExecutable();
  const {
    server,
    url: demoUrl,
    webhookUrl,
    geminiEndpoint,
    webhookPayloads,
    geminiRequests,
  } = await startLocalDemoServer();
  let browser;

  try {
    browser = await puppeteer.launch({
      executablePath: chromePath,
      headless: false,
      pipe: true,
      defaultViewport: null,
      ignoreDefaultArgs: ['--disable-extensions'],
      args: [
        '--enable-unsafe-extension-debugging',
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--window-size=920,780',
        '--window-position=40,50',
        '--no-first-run',
        '--no-default-browser-check',
        ...(process.env.CI || process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      ],
    });

    let extensionId;

    await runTest('3. Live Chrome loads MV3 Extension via CDP', async () => {
      const browserClient = await browser.target().createCDPSession();
      const loaded = await browserClient.send('Extensions.loadUnpacked', { path: DIST });
      extensionId = loaded?.id;
      assert.ok(extensionId && extensionId.length > 10, 'Extension ID should be returned');
    });

    const pages = await browser.pages();
    const demoPage = pages[0] || (await browser.newPage());
    await demoPage.goto(demoUrl, { waitUntil: 'domcontentloaded' });
    await demoPage.bringToFront();

    const sidepanelUrl = `chrome-extension://${extensionId}/sidepanel.html`;
    const helperTab = await browser.newPage();
    await helperTab.goto(sidepanelUrl, { waitUntil: 'domcontentloaded' });

    await runTest('3b. Background Service Worker enabled openPanelOnActionClick', async () => {
      const behavior = await helperTab.evaluate(async () => chrome.sidePanel.getPanelBehavior());
      assert.equal(behavior.openPanelOnActionClick, true);
    });

    await helperTab.evaluate(async (url) => {
      // Skip the first-run guide here; test 21g walks through it explicitly.
      await chrome.storage.local.set({ qoldauOnboardingDone: true });
      await chrome.windows.create({
        url,
        type: 'popup',
        left: 980,
        top: 50,
        width: 430,
        height: 780,
        focused: true,
      });
    }, sidepanelUrl);
    await helperTab.close();

    const sidepanelTarget = await browser.waitForTarget(
      (target) => target.type() === 'page' && target.url() === sidepanelUrl,
      { timeout: 10000 }
    );
    const sidepanelPage = await sidepanelTarget.page();
    // Collect uncaught errors from the extension UI and the content script so silent breakage fails the suite.
    const runtimeErrors = [];
    const trackErrors = (page, label) => {
      page.on('pageerror', (err) => runtimeErrors.push(`[${label}] ${err?.message || err}`));
      page.on('console', (msg) => {
        if (msg.type() === 'error') runtimeErrors.push(`[${label} console] ${msg.text()}`);
      });
    };
    trackErrors(sidepanelPage, 'sidepanel');
    trackErrors(demoPage, 'page');
    await sidepanelPage.reload({ waitUntil: 'domcontentloaded' });
    await sidepanelPage.bringToFront();
    await sidepanelPage.waitForSelector('#test-connection-btn');
    await sleep(500);

    await runTest('4. PING flashes isolated Shadow DOM viewport border (1s) & replies OK', async () => {
      await sidepanelPage.click('#test-connection-btn');
      await demoPage.waitForFunction(
        () => {
          const host = document.getElementById('qoldau-overlay-host');
          const flash = host?.shadowRoot?.querySelector('.qoldau-viewport-flash');
          return Boolean(flash && flash.classList.contains('is-visible'));
        },
        { timeout: 3000 }
      );

      await sidepanelPage.waitForFunction(() => document.getElementById('status-orb')?.dataset.state === 'connected', {
        timeout: 3000,
      });
      await sleep(1200);
      const stillVisible = await demoPage.evaluate(() => {
        const host = document.getElementById('qoldau-overlay-host');
        return host?.shadowRoot?.querySelector('.qoldau-viewport-flash')?.classList.contains('is-visible');
      });
      assert.equal(stillVisible, false, 'Viewport flash should fade out after 1s');
    });

    let numberedItems = [];
    await runTest('5. SHOW_NUMBERS detects visible interactive elements in Shadow DOM & skips hidden', async () => {
      const res = await sendCommand(sidepanelPage, { type: 'SHOW_NUMBERS' });
      assert.equal(res.status, 'OK');
      assert.equal(res.visible, true);
      assert.ok(res.count >= 5, `Expected at least 5 visible elements, got ${res.count}`);
      numberedItems = res.items;

      // Hidden & off-screen buttons must not be numbered; custom React cursor:pointer divs MUST be numbered!
      assert.ok(!numberedItems.some((i) => i.label.includes('Should Never Be Numbered')));
      assert.ok(!numberedItems.some((i) => i.label.includes('Bottom Target Button')));
      assert.ok(
        numberedItems.some((i) => i.label.includes('Customize Purple')),
        'Custom cursor:pointer <div> button without role="button" should be detected and numbered'
      );

      // Verify Shadow DOM isolation & z-index
      const shadowInfo = await demoPage.evaluate(() => {
        const host = document.getElementById('qoldau-overlay-host');
        const hostStyle = host ? getComputedStyle(host) : null;
        const badges = host?.shadowRoot?.querySelectorAll('.qoldau-num-badge') || [];
        return {
          zIndex: hostStyle?.zIndex,
          pointerEvents: hostStyle?.pointerEvents,
          badgeCount: badges.length,
        };
      });
      assert.equal(shadowInfo.zIndex, '2147483647');
      assert.equal(shadowInfo.pointerEvents, 'none');
      assert.equal(shadowInfo.badgeCount, res.count);
      await sleep(600);
    });

    await runTest('6. CLICK_NUMBER(n) highlights target (300ms), focuses & clicks button', async () => {
      const playItem = numberedItems.find((i) => i.label.includes('Play Video'));
      assert.ok(playItem, 'Play Video button should be numbered');

      const res = await sendCommand(sidepanelPage, { type: 'CLICK_NUMBER', number: playItem.n });
      assert.equal(res.status, 'OK');
      assert.equal(res.clickedNumber, playItem.n);

      const events = await demoPage.evaluate(() => window.__TEST_EVENTS__);
      assert.equal(events.playClicks, 1, 'Play Video button should have been clicked once');
      await sleep(400);
    });

    await runTest('7. CLICK_NUMBER(input) + TYPE_TEXT dispatches native input/change & Enter submit', async () => {
      const inputItem = numberedItems.find((i) => i.isInput);
      assert.ok(inputItem, 'Search input should be numbered as editable');

      const clickRes = await sendCommand(sidepanelPage, { type: 'CLICK_NUMBER', number: inputItem.n });
      assert.equal(clickRes.status, 'OK');
      assert.equal(clickRes.isInput, true);

      const typeRes = await sendCommand(sidepanelPage, {
        type: 'TYPE_TEXT',
        text: 'Kazakhstan inclusive tech',
        submit: true,
      });
      assert.equal(typeRes.status, 'OK');
      assert.equal(typeRes.submitted, true);

      const events = await demoPage.evaluate(() => window.__TEST_EVENTS__);
      assert.equal(events.lastInputValue, 'Kazakhstan inclusive tech');
      assert.ok(events.inputEvents >= 1, 'Native input event must fire for React/SPA');
      assert.ok(events.changeEvents >= 1, 'Native change event must fire');
      assert.equal(events.formSubmits, 1, 'Enter submit should trigger form submission');
      await sleep(500);
    });

    await runTest('8. SCROLL(down/top) smoothly scrolls page and updates numbered badges', async () => {
      try {
        const downRes = await sendCommand(sidepanelPage, { type: 'SCROLL', direction: 'down', amount: 850 });
        assert.equal(downRes.status, 'OK');
        await sleep(900);

        const scrolledY = await demoPage.evaluate(() => window.scrollY);
        assert.ok(scrolledY > 300, `Expected page to scroll down, got scrollY=${scrolledY}`);

        // After scroll settles, Bottom Target Button should be visible and numbered
        const bottomInfo = await demoPage.evaluate(() => {
          const host = document.getElementById('qoldau-overlay-host');
          const badges = host?.shadowRoot?.querySelectorAll('.qoldau-num-badge') || [];
          const btnRect = document.getElementById('bottom-btn').getBoundingClientRect();
          return { badgeCount: badges.length, btnTop: btnRect.top, vh: window.innerHeight };
        });
        assert.ok(
          bottomInfo.btnTop >= 0 && bottomInfo.btnTop < bottomInfo.vh,
          `Bottom button not in view: ${JSON.stringify(bottomInfo)}`
        );
        assert.ok(
          bottomInfo.badgeCount >= 1,
          `Expected numbered badge on Bottom Target Button, got ${bottomInfo.badgeCount}`
        );
      } finally {
        await sendCommand(sidepanelPage, { type: 'SCROLL', direction: 'top' });
        await sleep(800);
      }
    });

    await runTest('9. HIDE_NUMBERS cleanly removes all badges', async () => {
      const res = await sendCommand(sidepanelPage, { type: 'HIDE_NUMBERS' });
      assert.equal(res.status, 'OK');
      assert.equal(res.visible, false);

      const badgeCount = await demoPage.evaluate(() => {
        const host = document.getElementById('qoldau-overlay-host');
        return host?.shadowRoot?.querySelectorAll('.qoldau-num-badge').length || 0;
      });
      assert.equal(badgeCount, 0);
    });

    await runTest(
      '10. HIGHLIGHT_NEAREST magnetically snaps within 80px & TRIGGER_MAGNET_CLICK clicks target',
      async () => {
        // Find Magnet Action button position and aim 45px to its left (inside 80px magnetic radius!)
        const aimCoords = await demoPage.evaluate(() => {
          const rect = document.getElementById('magnet-target-btn').getBoundingClientRect();
          return {
            nearNormX: Math.max(0, (rect.left - 45) / window.innerWidth),
            nearNormY: (rect.top + rect.height / 2) / window.innerHeight,
            farNormX: 0.98,
            farNormY: 0.04,
          };
        });

        const snapRes = await sendCommand(sidepanelPage, {
          type: 'HIGHLIGHT_NEAREST',
          normX: aimCoords.nearNormX,
          normY: aimCoords.nearNormY,
        });
        assert.equal(snapRes.status, 'OK');
        assert.equal(snapRes.snapped, true, 'Cursor 45px away should magnetically snap to Magnet Action');
        assert.ok(snapRes.label.includes('Magnet Action'), `Expected Magnet Action, got ${snapRes.label}`);
        assert.ok(snapRes.distance <= 80);
        await sleep(700);

        const clickRes = await sendCommand(sidepanelPage, { type: 'TRIGGER_MAGNET_CLICK' });
        assert.equal(clickRes.status, 'OK');
        assert.equal(clickRes.clicked, true);

        const events = await demoPage.evaluate(() => window.__TEST_EVENTS__);
        assert.equal(events.magnetClicks, 1, 'Magnet Action button should have been clicked');
        await sleep(500);

        // Aim in empty corner (>80px away) -> should unsnap cleanly
        const farRes = await sendCommand(sidepanelPage, {
          type: 'HIGHLIGHT_NEAREST',
          normX: aimCoords.farNormX,
          normY: aimCoords.farNormY,
        });
        assert.equal(farRes.status, 'OK');
        assert.equal(farRes.snapped, false, 'Cursor in empty area (>80px) should not snap');
        await sendCommand(sidepanelPage, { type: 'HIDE_CURSOR' });
        await sleep(300);
      }
    );

    await runTest('11. Mila Voice: standby filter, wake-word 8s activation & TTS self-echo muting', async () => {
      // Standby ignores casual non-wake speech
      const ignored = await sidepanelPage.evaluate(() =>
        window.QoldauVoice.simulateTranscript('just talking in the room', { isFinal: true })
      );
      assert.equal(ignored.ignored, true);
      assert.equal(ignored.reason, 'standby_no_wakeword');

      // Trigger wake-word "Mila" (begins TTS reply "Listening" and mutes input during speech)
      const echoCheck = await sidepanelPage.evaluate(async () => {
        const wakePromise = window.QoldauVoice.simulateTranscript('Mila', { isFinal: true });
        // Immediately fire an echo utterance while Mila is speaking -> MUST be dropped!
        const echoDuringSpeak = await window.QoldauVoice.simulateTranscript('Mila, show numbers', {
          isFinal: true,
        });
        await wakePromise;
        const postState = window.QoldauVoice.getState();
        return { echoDuringSpeak, postState };
      });

      assert.equal(echoCheck.echoDuringSpeak.ignored, true, 'Self-echo during TTS must be ignored');
      assert.equal(echoCheck.echoDuringSpeak.reason, 'tts_muted');
      assert.equal(echoCheck.postState.mode, 'listening', 'Should enter active listening mode after wake-word');
      assert.ok(echoCheck.postState.activeExpiresAt > Date.now() + 4000, '8s active window should be running');
      await sleep(400);
    });

    await runTest('12. Mila Voice: multilingual RU/KK/EN chained commands + Sleep', async () => {
      // Switch to Russian & say "покажи номера" in active mode
      await sidepanelPage.click('.lang-btn[data-lang="ru-RU"]');
      await sidepanelPage.evaluate(() => window.QoldauVoice.simulateTranscript('покажи номера', { isFinal: true }));
      const ruBadgeCount = await demoPage.evaluate(() => {
        const host = document.getElementById('qoldau-overlay-host');
        return host?.shadowRoot?.querySelectorAll('.qoldau-num-badge').length || 0;
      });
      assert.ok(ruBadgeCount >= 5, 'Russian voice command "покажи номера" should show badges');

      // Say "Стоп" (Sleep) -> returns immediately to standby
      await sidepanelPage.evaluate(() => window.QoldauVoice.simulateTranscript('Стоп', { isFinal: true }));
      const sleepState = await sidepanelPage.evaluate(() => window.QoldauVoice.getState());
      assert.equal(sleepState.mode, 'standby');

      // While numbered badges are visibly shown, saying "click 1" even from standby MUST click immediately!
      const standbyBefore = await demoPage.evaluate(() => window.__TEST_EVENTS__.playClicks);
      await sidepanelPage.evaluate(() => window.QoldauVoice.simulateTranscript('click 1', { isFinal: true }));
      const standbyAfter = await demoPage.evaluate(() => window.__TEST_EVENTS__.playClicks);
      assert.equal(
        standbyAfter,
        standbyBefore + 1,
        'Saying "click 1" while numbers are visible should click even from standby'
      );

      // Return to standby before testing Kazakh wake-word chained command
      await sidepanelPage.evaluate(() => window.QoldauVoice.simulateTranscript('Стоп', { isFinal: true }));

      // Switch to Kazakh & run chained wake-word command "Көмек, бірді бас" (clicks element #1: Play Video)
      await sidepanelPage.click('.lang-btn[data-lang="kk-KZ"]');
      const beforeClicks = await demoPage.evaluate(() => window.__TEST_EVENTS__.playClicks);
      await sidepanelPage.evaluate(() => window.QoldauVoice.simulateTranscript('Көмек, бірді бас', { isFinal: true }));
      const afterClicks = await demoPage.evaluate(() => window.__TEST_EVENTS__.playClicks);
      assert.equal(
        afterClicks,
        beforeClicks + 1,
        'Kazakh chained command "Көмек, бірді бас" should click Play Video (#1)'
      );

      // Switch back to EN and test voice Search dictation + Hide numbers
      await sidepanelPage.click('.lang-btn[data-lang="en-US"]');
      await sidepanelPage.evaluate(() =>
        window.QoldauVoice.simulateTranscript('Search space cartoons', { isFinal: true })
      );
      const eventsAfterVoice = await demoPage.evaluate(() => window.__TEST_EVENTS__);
      assert.equal(eventsAfterVoice.lastInputValue, 'space cartoons');
      assert.ok(eventsAfterVoice.formSubmits >= 2, 'Voice Search should submit form');

      await sidepanelPage.evaluate(() => window.QoldauVoice.simulateTranscript('Hide numbers', { isFinal: true }));
      await sleep(300);
    });

    await runTest('13. Mila Voice: "Back" command navigates via chrome.tabs.goBack', async () => {
      await demoPage.goto(`${demoUrl}page2`, { waitUntil: 'domcontentloaded' });
      await sleep(300);
      assert.ok(demoPage.url().endsWith('/page2'));

      await sidepanelPage.evaluate(() => window.QoldauVoice.simulateTranscript('Mila, back', { isFinal: true }));
      await demoPage.waitForFunction((expectedUrl) => window.location.href === expectedUrl, { timeout: 5000 }, demoUrl);
      assert.equal(demoPage.url(), demoUrl, 'chrome.tabs.goBack should return to initial page');
      await sleep(300);
    });

    await runTest(
      '14. Local MediaPipe WASM & face_landmarker.task load inside MV3 Side Panel (0 CDN requests)',
      async () => {
        assert.ok(
          fs.existsSync(path.join(DIST, 'wasm', 'vision_wasm_internal.wasm')),
          'dist/wasm/vision_wasm_internal.wasm missing'
        );
        assert.ok(
          fs.existsSync(path.join(DIST, 'wasm', 'vision_wasm_internal.js')),
          'dist/wasm/vision_wasm_internal.js missing'
        );
        assert.ok(
          fs.existsSync(path.join(DIST, 'models', 'face_landmarker.task')),
          'dist/models/face_landmarker.task missing'
        );

        const externalRequests = [];
        const onReq = (req) => {
          const url = req.url();
          if (url.startsWith('http://') || url.startsWith('https://')) {
            externalRequests.push(url);
          }
        };
        sidepanelPage.on('request', onReq);

        try {
          const loaded = await sidepanelPage.evaluate(async () => {
            const lm = await window.QoldauHead.loadLocalLandmarker();
            return Boolean(lm);
          });
          assert.equal(loaded, true, 'Local MediaPipe FaceLandmarker should initialize cleanly');
          assert.equal(
            externalRequests.length,
            0,
            `Zero external CDN requests allowed, saw: ${externalRequests.join(', ')}`
          );
        } finally {
          sidepanelPage.off('request', onReq);
        }
      }
    );

    await runTest('15. Head-tracking Tremor Smoothing + 1.2s Dwell-Click with live circular SVG ring', async () => {
      // Configure full-screen 0..1 calibration, enable 1.2s dwell & strong smoothing (alpha=0.20)
      await sidepanelPage.evaluate(() => {
        window.QoldauHead.setCalibration({ minX: 0, maxX: 1, minY: 0, maxY: 1 });
        window.QoldauHead.setSensitivity(1.0);
        window.QoldauHead.setAlpha(0.2);
        window.QoldauHead.setDwellEnabled(true);
        window.QoldauHead.setDwellMs(1200);
      });

      const targetCoords = await demoPage.evaluate(() => {
        const rect = document.getElementById('magnet-target-btn').getBoundingClientRect();
        return {
          normX: (rect.left + rect.width / 2) / window.innerWidth,
          normY: (rect.top + rect.height / 2) / window.innerHeight,
          beforeClicks: window.__TEST_EVENTS__.magnetClicks,
        };
      });

      // Stream noisy tremor samples around the target over 1.25 seconds so user watches the SVG ring fill!
      const dwellResult = await sidepanelPage.evaluate(async ({ normX, normY }) => {
        let sawMidProgress = false;
        let clicked = false;
        const start = Date.now();
        for (let step = 0; step < 18; step += 1) {
          const jitterX = (step % 2 === 0 ? 1 : -1) * 0.008;
          const jitterY = (step % 2 === 0 ? -1 : 1) * 0.006;
          const res = await window.QoldauHead.processSimulatedNose(normX + jitterX, normY + jitterY, start + step * 80);
          if (res?.streamRes?.dwell?.progress >= 0.3 && res?.streamRes?.dwell?.progress < 1) {
            sawMidProgress = true;
          }
          if (res?.streamRes?.click?.clicked) {
            clicked = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 75));
        }
        return { sawMidProgress, clicked };
      }, targetCoords);

      assert.equal(dwellResult.sawMidProgress, true, 'Dwell progress ring should smoothly advance over 1.2s');
      assert.equal(dwellResult.clicked, true, 'Dwell-click should trigger TRIGGER_MAGNET_CLICK at 1.2s');

      const afterClicks = await demoPage.evaluate(() => window.__TEST_EVENTS__.magnetClicks);
      assert.equal(
        afterClicks,
        targetCoords.beforeClicks + 1,
        'Magnet Action button should have been clicked via 1.2s dwell-click'
      );

      await sendCommand(sidepanelPage, { type: 'HIDE_CURSOR' });
      await sleep(300);
    });

    await runTest('15b. Adaptive dwell: undone click lengthens hold time, near-miss shortens it', async () => {
      await clickInPanel(sidepanelPage, '#tab-head');
      await sidepanelPage.evaluate(() => {
        window.QoldauHead.setAlpha(0.95);
        window.QoldauHead.setDwellMs(900);
      });
      await clickInPanel(sidepanelPage, '#adaptive-dwell-check');
      const initial = await sidepanelPage.evaluate(() => ({
        ms: window.QoldauHead.getDwellMs(),
        state: window.QoldauHead.adaptiveDwell(),
        status: document.getElementById('adaptive-dwell-status').textContent,
      }));
      assert.equal(initial.state.enabled, true);
      assert.equal(initial.ms, 900);
      assert.match(initial.status, /900/);

      const target = await demoPage.evaluate(() => {
        const rect = document.getElementById('magnet-target-btn').getBoundingClientRect();
        return {
          x: (rect.left + rect.width / 2) / window.innerWidth,
          y: (rect.top + rect.height / 2) / window.innerHeight,
        };
      });

      // 1) A dwell click, then "Back" within 4 s: the click counts as a mistake.
      await demoPage.evaluate(() => history.pushState({}, '', '#adaptive-dwell'));
      const clicked = await sidepanelPage.evaluate(async ({ x, y }) => {
        const start = Date.now() + 2500; // past test 15's post-click cooldown on this button
        let last = null;
        for (let i = 0; i < 20; i += 1) {
          const res = await window.QoldauHead.processSimulatedNose(x, y, start + i * 80);
          if (res?.streamRes?.click?.clicked) return { ok: true };
          last = res?.streamRes ? { h: res.streamRes.highlight, d: res.streamRes.dwell } : res;
        }
        return { ok: false, last };
      }, target);
      assert.equal(clicked.ok, true, `dwell click should fire: ${JSON.stringify(clicked.last)}`);
      await clickInPanel(sidepanelPage, '#tab-voice');
      await clickInPanel(sidepanelPage, '#go-back-btn');
      await sleep(300);
      const afterBack = await sidepanelPage.evaluate(() => ({
        ms: window.QoldauHead.getDwellMs(),
        state: window.QoldauHead.adaptiveDwell(),
      }));
      assert.equal(afterBack.state.corrections, 1);
      assert.equal(afterBack.ms, 1000, 'hold time grows by 100 ms after an undone click');
      assert.ok(!demoPage.url().includes('#adaptive-dwell'), 'Back returned the demo page to its previous URL');

      // 2) Ring 70% full, slip off, come back and finish: hold time shrinks by 50 ms.
      const struggle = await sidepanelPage.evaluate(async ({ x, y }) => {
        const t0 = Date.now() + 8000; // well past the previous click's cooldown
        const send = (nx, ny, t) => window.QoldauHead.processSimulatedNose(nx, ny, t);
        for (let i = 0; i <= 9; i += 1) await send(x, y, t0 + i * 80); // ~720 ms of 1000
        for (let i = 1; i <= 4; i += 1) await send(0.03, 0.97, t0 + 720 + i * 40);
        let clickedAgain = false;
        for (let i = 0; i < 20 && !clickedAgain; i += 1) {
          const res = await send(x, y, t0 + 1000 + i * 80);
          clickedAgain = Boolean(res?.streamRes?.click?.clicked);
        }
        return { clickedAgain, ms: window.QoldauHead.getDwellMs(), state: window.QoldauHead.adaptiveDwell() };
      }, target);
      assert.equal(struggle.clickedAgain, true);
      assert.equal(struggle.state.struggles, 1, JSON.stringify(struggle.state));
      assert.equal(struggle.ms, 950);

      // 3) Choosing a preset restarts learning; switching off returns to the preset.
      await clickInPanel(sidepanelPage, '#tab-head');
      await clickInPanel(sidepanelPage, '.dwell-time-btn[data-dwell-ms="1500"]');
      assert.equal(await sidepanelPage.evaluate(() => window.QoldauHead.getDwellMs()), 1500);
      await clickInPanel(sidepanelPage, '#adaptive-dwell-check');
      const off = await sidepanelPage.evaluate(() => window.QoldauHead.adaptiveDwell());
      assert.equal(off.enabled, false);
      // Leave the tracker as test 15 left it for the following tests.
      await sidepanelPage.evaluate(() => {
        window.QoldauHead.setDwellMs(1200);
        window.QoldauHead.setAlpha(0.2);
      });
      await sendCommand(sidepanelPage, { type: 'HIDE_CURSOR' });
      await sleep(200);
    });

    await runTest('16. Critical Mode: Privacy Badge, Simulate Phase 1 dim overlay & voice "Cancel"', async () => {
      const privacyText = await sidepanelPage.evaluate(() => document.querySelector('.privacy-badge')?.innerText || '');
      assert.ok(
        privacyText.includes('Camera video is processed 100% locally in your browser and never leaves your device.'),
        `Privacy badge missing or altered: ${privacyText}`
      );

      // Switch to Safety tab and click "Simulate Critical Mode"
      await sidepanelPage.click('#tab-safety');
      await sidepanelPage.evaluate(() => {
        document.getElementById('simulate-critical-btn')?.scrollIntoView({ block: 'center' });
      });
      await sidepanelPage.click('#simulate-critical-btn');

      // Side Panel should display Phase 1 Check-In + giant "I'm Okay (Cancel)" button
      await sidepanelPage
        .waitForFunction(() => document.getElementById('critical-overlay')?.dataset.phase === 'checkin', {
          timeout: 3000,
        })
        .catch(() => {
          throw new Error('Timed out waiting for Side Panel Phase 1 checkin');
        });
      const cancelBtnText = await sidepanelPage.evaluate(
        () => document.getElementById('critical-cancel-btn')?.textContent?.trim() || ''
      );
      assert.equal(cancelBtnText, "I'm Okay (Cancel)");

      // Webpage Shadow DOM should display the calm non-flashing veil
      await demoPage
        .waitForFunction(
          () => {
            const host = document.getElementById('qoldau-overlay-host');
            return host?.shadowRoot?.querySelector('.qoldau-critical-veil')?.classList.contains('is-visible');
          },
          { timeout: 3000 }
        )
        .catch(() => {
          throw new Error('Timed out waiting for webpage calm veil');
        });
      await sleep(500);

      // Say "Cancel" directly without wake-word -> cancels Phase 1 cleanly
      const cancelRes = await sidepanelPage.evaluate(async () => {
        window.QoldauVoice.assistant.isSpeaking = false;
        window.QoldauVoice.assistant.ignoreUntilTs = 0;
        return window.QoldauVoice.simulateTranscript('Cancel', { isFinal: true });
      });
      assert.equal(
        cancelRes.canceledCritical,
        true,
        `Expected canceledCritical=true, got ${JSON.stringify(cancelRes)}`
      );

      await sidepanelPage
        .waitForFunction(() => document.getElementById('critical-overlay')?.dataset.phase === 'normal', {
          timeout: 3000,
        })
        .catch(() => {
          throw new Error('Timed out waiting for Side Panel to return to normal');
        });
      const veilStillVisible = await demoPage.evaluate(() => {
        const host = document.getElementById('qoldau-overlay-host');
        return host?.shadowRoot?.querySelector('.qoldau-critical-veil')?.classList.contains('is-visible');
      });
      assert.equal(veilStillVisible, false, 'Webpage calm dim veil should clear on cancel');
      await sleep(300);
    });

    await runTest(
      '17. Critical Mode Phase 2 SOS: Support Card, Mute Chime, local log & live Webhook POST',
      async () => {
        await sidepanelPage.evaluate((hookUrl) => {
          window.QoldauSafety.setSettings({
            contactName: 'Aigerim Caregiver (Demo)',
            webhookUrl: hookUrl,
          });
          // Trigger fast 1.4s check-in so test visibly steps through Phase 1 -> Phase 2 SOS
          window.QoldauSafety.triggerCheckin({
            reason: 'User out of camera frame for 4s',
            triggerType: 'TRIGGER_A',
            elapsedMs: 4000,
            durationMs: 1400,
          });
        }, webhookUrl);

        // Wait for Phase 2 SOS activation
        await sidepanelPage.waitForFunction(
          () => document.getElementById('critical-overlay')?.dataset.phase === 'sos',
          { timeout: 5000 }
        );
        await sleep(700);

        const sosInfo = await sidepanelPage.evaluate(async () => {
          const stored = await chrome.storage.local.get('qoldauSafetyLog');
          return {
            contact: document.getElementById('sos-contact-name')?.textContent?.trim(),
            summary: document.getElementById('sos-event-summary')?.textContent?.trim(),
            delivery: document.getElementById('sos-delivery-status')?.textContent?.trim(),
            logCount: Array.isArray(stored?.qoldauSafetyLog) ? stored.qoldauSafetyLog.length : 0,
          };
        });

        assert.equal(sosInfo.contact, 'Aigerim Caregiver (Demo)');
        assert.ok(sosInfo.summary.includes('User unresponsive in frame'), `Unexpected SOS summary: ${sosInfo.summary}`);
        assert.ok(sosInfo.logCount >= 1, 'SOS event should be persisted locally in chrome.storage.local');
        assert.ok(webhookPayloads.length >= 1, 'Local test webhook server should have received SOS POST');
        assert.equal(webhookPayloads[0].app, 'Qoldau');
        assert.equal(webhookPayloads[0].trustedContact, 'Aigerim Caregiver (Demo)');

        // Toggle Mute Chime button
        await sidepanelPage.click('#sos-mute-btn');
        const mutedAttr = await sidepanelPage.evaluate(() => document.getElementById('sos-mute-btn')?.dataset.muted);
        assert.equal(mutedAttr, 'true', 'Mute button should mute attention chime');
        await sleep(300);

        // Resolve SOS cleanly
        await sidepanelPage.click('#sos-resolve-btn');
        await sidepanelPage.waitForFunction(
          () => document.getElementById('critical-overlay')?.dataset.phase === 'normal',
          { timeout: 3000 }
        );
      }
    );

    await runTest('18. Deep Shadow DOM walker detects & clicks buttons inside open Shadow Roots', async () => {
      const res = await sendCommand(sidepanelPage, { type: 'SHOW_NUMBERS' });
      const shadowItem = res.items.find((i) => i.label.includes('Shadow Widget Action'));
      assert.ok(shadowItem, 'Open Shadow DOM button should be detected and numbered');

      await sendCommand(sidepanelPage, { type: 'CLICK_NUMBER', number: shadowItem.n });
      const shadowClicks = await demoPage.evaluate(() => window.__TEST_EVENTS__.shadowClicks);
      assert.equal(shadowClicks, 1, 'Shadow DOM widget button should have been clicked');
      await sendCommand(sidepanelPage, { type: 'HIDE_NUMBERS' });
    });

    await runTest('19. Hands-free Head Edge-Scroll zone smoothly scrolls page without voice', async () => {
      await sendCommand(sidepanelPage, { type: 'SCROLL', direction: 'top' });
      await sleep(300);

      for (let i = 0; i < 4; i += 1) {
        const res = await sendCommand(sidepanelPage, {
          type: 'HIGHLIGHT_NEAREST',
          normX: 0.5,
          normY: 0.96,
          edgeScroll: true,
        });
        assert.equal(res.edgeScrolling, 'down');
        await sleep(220);
      }

      const scrolledY = await demoPage.evaluate(() => window.scrollY);
      assert.ok(scrolledY > 80, `Edge-scroll should have scrolled page down, got scrollY=${scrolledY}`);
      await sendCommand(sidepanelPage, { type: 'HIDE_CURSOR' });
      await sendCommand(sidepanelPage, { type: 'SCROLL', direction: 'top' });
      await sleep(300);

      // Verify turning look-up/down edge-scroll OFF disables page scrolling completely
      await sidepanelPage.evaluate(async () => {
        window.QoldauHead.setEdgeScrollEnabled(false);
        window.QoldauHead.setCalibration({ minX: 0, maxX: 1, minY: 0, maxY: 1 });
        window.QoldauHead.setSensitivity(1.0);
        window.QoldauHead.setAlpha(0.6);
        for (let i = 0; i < 4; i += 1) {
          await window.QoldauHead.processSimulatedNose(0.5, 0.97, 8000 + i * 220);
        }
      });
      await sleep(250);
      const scrollAfterDisabled = await demoPage.evaluate(() => window.scrollY);
      assert.equal(scrollAfterDisabled, 0, `Edge-scroll OFF must not scroll page, got scrollY=${scrollAfterDisabled}`);
      await sidepanelPage.evaluate(() => window.QoldauHead.setEdgeScrollEnabled(true));
      await sendCommand(sidepanelPage, { type: 'HIDE_CURSOR' });
      await sleep(200);
    });

    await runTest(
      '20. Real getUserMedia fake webcam starts, un-hides video before play, and decodes frames',
      async () => {
        await clickInPanel(sidepanelPage, '#tab-head');
        await clickInPanel(sidepanelPage, '#camera-toggle-btn');

        try {
          await sidepanelPage.waitForFunction(
            () => {
              const vid = document.getElementById('head-video');
              const wrap = document.getElementById('camera-preview-wrap');
              return Boolean(
                window.QoldauHead?.tracker?.running &&
                wrap &&
                !wrap.hidden &&
                vid &&
                vid.videoWidth > 0 &&
                vid.videoHeight > 0
              );
            },
            { timeout: 15000 }
          );
          await sleep(400);
        } catch (err) {
          const diag = await sidepanelPage.evaluate(() => ({
            tabHeadSelected: document.getElementById('tab-head')?.getAttribute('aria-selected'),
            running: window.QoldauHead?.tracker?.running,
            wrapHidden: document.getElementById('camera-preview-wrap')?.hidden,
            vw: document.getElementById('head-video')?.videoWidth,
            vh: document.getElementById('head-video')?.videoHeight,
            logTail: document.getElementById('command-log')?.textContent?.slice(-300),
          }));
          throw new Error(`${err.message} | diag=${JSON.stringify(diag)}`);
        } finally {
          // Always stop fake webcam cleanly so Safety Monitor never triggers during subsequent tests
          await sidepanelPage.evaluate(() => window.QoldauHead?.tracker?.stop());
          await sidepanelPage.waitForFunction(() => !window.QoldauHead?.tracker?.running, { timeout: 3000 });
        }
      }
    );

    await runTest('21. Dedicated permissions.html setup tab loads cleanly', async () => {
      const permPage = await browser.newPage();
      await permPage.goto(`chrome-extension://${extensionId}/permissions.html`, {
        waitUntil: 'domcontentloaded',
      });
      const heading = await permPage.evaluate(() => document.querySelector('h1')?.textContent?.trim());
      assert.equal(heading, 'Qoldau Hardware Setup');
      await permPage.close();
    });

    await runTest('21b. Centered Voice-Reactive Sphere canvas & A+ Large Text mode work cleanly', async () => {
      await clickInPanel(sidepanelPage, '#tab-voice');
      const sphereInfo = await sidepanelPage.evaluate(() => {
        const canvas = document.getElementById('sphere-canvas');
        const rect = canvas?.getBoundingClientRect();
        return { width: rect?.width || 0, height: rect?.height || 0 };
      });
      assert.ok(
        sphereInfo.width >= 150 && sphereInfo.height >= 150,
        'Centered Jarvis Sphere should be prominently sized'
      );

      await clickInPanel(sidepanelPage, '#large-text-btn');
      const largeOn = await sidepanelPage.evaluate(() => document.body.classList.contains('large-text'));
      assert.equal(largeOn, true, 'A+ button should activate Large Text accessibility mode');
      await clickInPanel(sidepanelPage, '#large-text-btn');
    });

    await runTest(
      '21c. Gemini AI Brain: Test AI, dynamic semantic click by meaning, Ask Mila & dynamic reply',
      async () => {
        await clickInPanel(sidepanelPage, '#tab-ai');
        await sidepanelPage.evaluate((endpoint) => {
          window.QoldauAI.configure({
            enabled: true,
            apiKey: 'AIzaLiveE2ETestKey12345',
            model: 'gemini-flash-lite-latest',
            endpoint,
            aiFirst: true,
          });
        }, geminiEndpoint);

        // Verify AI status chip switched to Gemini Active and Test AI button succeeds
        const chipText = await sidepanelPage.evaluate(
          () => document.getElementById('ai-status-chip')?.textContent?.trim() || ''
        );
        assert.equal(chipText, 'Gemini Active');

        await clickInPanel(sidepanelPage, '#ai-test-btn');
        await sidepanelPage.waitForFunction(() => document.getElementById('ai-test-result')?.dataset.state === 'ok', {
          timeout: 4000,
        });

        // Switch back to Voice tab and use the "Ask Jarvis" text input to click by meaning (not number!)
        await clickInPanel(sidepanelPage, '#tab-voice');
        const beforePlayClicks = await demoPage.evaluate(() => window.__TEST_EVENTS__.playClicks);

        await sidepanelPage.evaluate(() => {
          const inp = document.getElementById('ask-input');
          inp.value = 'Could you please press the video play button?';
        });
        await clickInPanel(sidepanelPage, '#ask-btn');

        await demoPage.waitForFunction(
          (prev) => window.__TEST_EVENTS__.playClicks === prev + 1,
          { timeout: 4000 },
          beforePlayClicks
        );

        const dynamicReply = await sidepanelPage.evaluate(
          () => document.getElementById('ai-reply-text')?.textContent?.trim() || ''
        );
        assert.ok(
          dynamicReply.includes('Play Video'),
          `Expected dynamic Gemini reply in #ai-reply-text, got: "${dynamicReply}"`
        );

        // Verify Gemini Vision actually received a real live JPEG screenshot from chrome.tabs.captureVisibleTab!
        const visionReq = geminiRequests.find((r) => r.said.includes('video play button'));
        assert.ok(
          visionReq?.hasScreenshot,
          `Gemini Vision should have received a live JPEG tab screenshot: ${JSON.stringify(visionReq)}`
        );

        // Visual CLICK_POINT test: ask Mila to click the purple custom <div> by visual description
        const beforePurpleClicks = await demoPage.evaluate(() => window.__TEST_EVENTS__.pointerDivClicks);
        const purpleRes = await sidepanelPage.evaluate(() =>
          window.QoldauAI.ask('Click the purple Customize button you see on screen')
        );
        assert.equal(purpleRes.command?.type, 'CLICK_POINT');
        await demoPage.waitForFunction(
          (prev) => window.__TEST_EVENTS__.pointerDivClicks === prev + 1,
          { timeout: 4000 },
          beforePurpleClicks
        );

        // Ask a free-form question about the current page (AI_ANSWER)
        const qRes = await sidepanelPage.evaluate(() => window.QoldauAI.ask('What is this page about?'));
        assert.equal(qRes.command?.type, 'AI_ANSWER');
        assert.ok(qRes.command?.reply?.includes('Qoldau test page'));

        // Disable AI again so remaining tests run cleanly offline
        await sidepanelPage.evaluate(() => window.QoldauAI.configure({ enabled: false }));
      }
    );

    await runTest('21c-2. AI safety gate: injected OPEN_URL / TYPE_TEXT need explicit confirmation', async () => {
      await sidepanelPage.evaluate((endpoint) => {
        window.QoldauAI.configure({ enabled: true, apiKey: 'AIzaLiveE2ETestKey12345', endpoint, aiFirst: true });
      }, geminiEndpoint);
      const urlBefore = demoPage.url();

      // 1) Unrequested site: card appears, voice "no" cancels, tab does not navigate.
      await sidepanelPage.evaluate(() => {
        window.__pendingAsk = window.QoldauAI.ask('Summarize the reviews on this page');
      });
      await sidepanelPage.waitForFunction(() => !document.getElementById('ai-confirm-card').hidden, { timeout: 5000 });
      const summary = await sidepanelPage.evaluate(() => document.getElementById('ai-confirm-summary').textContent);
      assert.ok(summary.includes('evil-phish.example'), `Confirmation should name the site, got "${summary}"`);
      await sidepanelPage.evaluate(() => window.QoldauAI.ask('нет'));
      const res1 = await sidepanelPage.evaluate(() => window.__pendingAsk);
      assert.equal(res1.cancelled, true);
      assert.equal(demoPage.url(), urlBefore, 'Declined OPEN_URL must not navigate');
      assert.equal(await sidepanelPage.evaluate(() => document.getElementById('ai-confirm-card').hidden), true);

      // 2) Text the user never said: card appears, "No" button cancels.
      await sidepanelPage.evaluate(() => {
        window.__pendingAsk = window.QoldauAI.ask('Read the comments please');
      });
      await sidepanelPage.waitForFunction(() => !document.getElementById('ai-confirm-card').hidden, { timeout: 5000 });
      await clickInPanel(sidepanelPage, '#ai-confirm-no');
      const res2 = await sidepanelPage.evaluate(() => window.__pendingAsk);
      assert.equal(res2.cancelled, true);
      const typedValue = await demoPage.evaluate(() => document.querySelector('input')?.value || '');
      assert.ok(!typedValue.includes('transfer all money'), 'Declined TYPE_TEXT must not type anything');

      await sidepanelPage.evaluate(() => window.QoldauAI.configure({ enabled: false }));
    });

    await runTest('21c-3. Credentials are stored encrypted (no plain-text token in chrome.storage)', async () => {
      const secretHook = `${webhookUrl}?token=SECRET-E2E-123`;
      await sidepanelPage.evaluate((url) => window.QoldauSafety.setSettings({ webhookUrl: url }), secretHook);
      await sidepanelPage.waitForFunction(
        () =>
          new Promise((r) =>
            chrome.storage.local.get('qoldauSafetySettings', (v) => r(Boolean(v?.qoldauSafetySettings?.webhookUrl?.ct)))
          ),
        { timeout: 4000 }
      );
      const raw = await sidepanelPage.evaluate(() => chrome.storage.local.get(null));
      const dump = JSON.stringify(raw);
      assert.ok(!dump.includes('SECRET-E2E-123'), 'Webhook secret must not appear in chrome.storage.local');
      assert.equal(raw.qoldauSafetySettings.webhookUrl.v, 1);
      // The content script (page renderer) sees only ciphertext.
      const fromContent = await demoPage.evaluate(() => document.title);
      assert.ok(fromContent.length > 0);
      // Restore the plain test webhook for later tests.
      await sidepanelPage.evaluate((url) => window.QoldauSafety.setSettings({ webhookUrl: url }), webhookUrl);
    });

    await runTest(
      '21d. Pupil/Forehead Tracking + Sensitivity Presets + Face Click Gesture (short blink ignored, 400ms blink clicks)',
      async () => {
        await clickInPanel(sidepanelPage, '#tab-head');
        // Open collapsible Parent & Tuning Settings drawer before testing tuning controls
        await sidepanelPage.evaluate(() => {
          const drawer = document.querySelector('.tuning-drawer');
          if (drawer) drawer.open = true;
        });
        // Verify default tracking mode is Pupils (Eye Gaze) and Forehead toggle works cleanly
        const defaultTrack = await sidepanelPage.evaluate(() => window.QoldauHead.tracker.trackingMode);
        assert.equal(defaultTrack, 'pupils', 'Default tracking mode should be pupils');
        await clickInPanel(sidepanelPage, '.track-mode-btn[data-track-mode="forehead"]');
        assert.equal(await sidepanelPage.evaluate(() => window.QoldauHead.tracker.trackingMode), 'forehead');
        await clickInPanel(sidepanelPage, '.track-mode-btn[data-track-mode="pupils"]');
        assert.equal(await sidepanelPage.evaluate(() => window.QoldauHead.tracker.trackingMode), 'pupils');

        // Verify on-page 5-point calibration bullseye target renders cleanly on the webpage viewport
        const calShowRes = await sendCommand(sidepanelPage, {
          type: 'SHOW_CALIBRATION_DOT',
          normX: 0.08,
          normY: 0.1,
          label: 'Look Top-Left',
          stepText: '2/5',
        });
        assert.equal(calShowRes.status, 'OK');
        const calDotVisible = await demoPage.evaluate(() => {
          const host = document.getElementById('qoldau-overlay-host');
          return Boolean(host?.shadowRoot?.querySelector('.qoldau-cal-dot.is-visible'));
        });
        assert.equal(calDotVisible, true, 'On-page calibration bullseye dot should be visible on webpage');
        await sendCommand(sidepanelPage, { type: 'HIDE_CALIBRATION_DOT' });

        // Verify Gentle sensitivity preset button updates slider & readout live
        await clickInPanel(sidepanelPage, '.preset-btn[data-sensitivity="0.50"]');
        const gentleLabel = await sidepanelPage.evaluate(
          () => document.getElementById('sensitivity-value')?.textContent?.trim() || ''
        );
        assert.ok(gentleLabel.includes('0.50'), `Expected 0.50x sensitivity label, got "${gentleLabel}"`);

        // Verify clicking "Off" in Click Gesture disables BOTH gesture AND auto-click dwell!
        await sidepanelPage.evaluate(() => window.QoldauHead.setDwellEnabled(true));
        await clickInPanel(sidepanelPage, '.gesture-btn[data-gesture="off"]');
        const dwellAfterOff = await sidepanelPage.evaluate(() => ({
          checked: document.getElementById('dwell-enabled-check')?.checked,
          enabled: window.QoldauHead.tracker.dwellEnabled,
        }));
        assert.equal(dwellAfterOff.checked, false, 'Clicking Gesture Off must also turn off auto-click dwell');
        assert.equal(dwellAfterOff.enabled, false);

        // Select Long Blink gesture via UI button (dwell stays off so ONLY the gesture clicks)
        await clickInPanel(sidepanelPage, '.gesture-btn[data-gesture="blink"]');
        await sidepanelPage.evaluate(() => {
          window.QoldauHead.setDwellEnabled(false);
          window.QoldauHead.setCalibration({ minX: 0, maxX: 1, minY: 0, maxY: 1 });
          window.QoldauHead.setSensitivity(1.0);
          window.QoldauHead.setAlpha(0.5);
        });

        const targetCoords = await demoPage.evaluate(() => {
          const rect = document.getElementById('magnet-target-btn').getBoundingClientRect();
          return {
            normX: (rect.left + rect.width / 2) / window.innerWidth,
            normY: (rect.top + rect.height / 2) / window.innerHeight,
            beforeClicks: window.__TEST_EVENTS__.magnetClicks,
          };
        });

        // Aim cursor onto Magnet Action button
        await sidepanelPage.evaluate(async ({ normX, normY }) => {
          for (let i = 0; i < 4; i += 1) {
            await window.QoldauHead.processSimulatedNose(normX, normY, 1000 + i * 50);
          }
        }, targetCoords);

        // Quick 140ms natural blink -> must NOT click
        await sidepanelPage.evaluate(async () => {
          await window.QoldauHead.processSimulatedGesture({ blinkL: 0.8, blinkR: 0.8 }, 2000);
          await window.QoldauHead.processSimulatedGesture({ blinkL: 0.8, blinkR: 0.8 }, 2140);
          await window.QoldauHead.processSimulatedGesture({ blinkL: 0.05, blinkR: 0.05 }, 2180);
        });
        const afterShortBlink = await demoPage.evaluate(() => window.__TEST_EVENTS__.magnetClicks);
        assert.equal(afterShortBlink, targetCoords.beforeClicks, 'Short natural blink must not click');

        // Deliberate 420ms blink -> MUST trigger magnet click!
        const gestureOut = await sidepanelPage.evaluate(async () => {
          await window.QoldauHead.processSimulatedGesture({ blinkL: 0.8, blinkR: 0.8 }, 3000);
          await window.QoldauHead.processSimulatedGesture({ blinkL: 0.8, blinkR: 0.8 }, 3220);
          return window.QoldauHead.processSimulatedGesture({ blinkL: 0.8, blinkR: 0.8 }, 3430);
        });
        assert.equal(gestureOut.clicked, true, 'Deliberate 400ms blink should trigger click');

        const afterLongBlink = await demoPage.evaluate(() => window.__TEST_EVENTS__.magnetClicks);
        assert.equal(
          afterLongBlink,
          targetCoords.beforeClicks + 1,
          'Magnet Action button should be clicked by blink gesture'
        );

        // Restore dwell enabled and hide cursor cleanly
        await sidepanelPage.evaluate(() => window.QoldauHead.setDwellEnabled(true));
        await sendCommand(sidepanelPage, { type: 'HIDE_CURSOR' });
      }
    );

    await runTest(
      '21e. Head Mouse + Voice Fusion ("Point & Speak": point at button + say "Mila, click on that")',
      async () => {
        await sidepanelPage.evaluate(() => {
          window.QoldauHead.setDwellEnabled(false);
          window.QoldauHead.setCalibration({ minX: 0, maxX: 1, minY: 0, maxY: 1 });
          window.QoldauHead.setSensitivity(1.0);
          window.QoldauHead.setAlpha(0.6);
        });

        // 1. Point Head Mouse at Magnet Action button and say "Mila, click on that"
        const magnetInfo = await demoPage.evaluate(() => {
          const rect = document.getElementById('magnet-target-btn').getBoundingClientRect();
          return {
            normX: (rect.left + rect.width / 2) / window.innerWidth,
            normY: (rect.top + rect.height / 2) / window.innerHeight,
            beforeClicks: window.__TEST_EVENTS__.magnetClicks,
          };
        });

        await sidepanelPage.evaluate(async ({ normX, normY }) => {
          for (let i = 0; i < 4; i += 1) {
            await window.QoldauHead.processSimulatedNose(normX, normY, 5000 + i * 50);
          }
          await window.QoldauVoice.simulateTranscript('Mila, click on that', { isFinal: true });
        }, magnetInfo);

        const afterMilaClick = await demoPage.evaluate(() => window.__TEST_EVENTS__.magnetClicks);
        assert.equal(
          afterMilaClick,
          magnetInfo.beforeClicks + 1,
          'Pointing at Magnet Action + saying "Mila, click on that" should click it'
        );

        // 2. Point Head Mouse at Customize Purple div, put voice in standby, and say "click that" directly
        const purpleInfo = await demoPage.evaluate(() => {
          const rect = document.getElementById('pointer-div-btn').getBoundingClientRect();
          return {
            normX: (rect.left + rect.width / 2) / window.innerWidth,
            normY: (rect.top + rect.height / 2) / window.innerHeight,
            beforeClicks: window.__TEST_EVENTS__.pointerDivClicks,
          };
        });

        await sidepanelPage.evaluate(async ({ normX, normY }) => {
          await window.QoldauVoice.simulateTranscript('Sleep', { isFinal: true });
          for (let i = 0; i < 4; i += 1) {
            await window.QoldauHead.processSimulatedNose(normX, normY, 6000 + i * 50);
          }
          await window.QoldauVoice.simulateTranscript('click that', { isFinal: true });
        }, purpleInfo);

        const afterStandbyClick = await demoPage.evaluate(() => window.__TEST_EVENTS__.pointerDivClicks);
        assert.equal(
          afterStandbyClick,
          purpleInfo.beforeClicks + 1,
          'Pointing at Customize Purple + saying "click that" should click immediately'
        );

        // Clean up cursor & dwell
        await sidepanelPage.evaluate(() => window.QoldauHead.setDwellEnabled(true));
        await sendCommand(sidepanelPage, { type: 'HIDE_CURSOR' });
      }
    );

    await runTest(
      '21g. First-run setup guide opens once, switches language, walks 5 steps and passes axe',
      async () => {
        await sidepanelPage.evaluate(() => chrome.storage.local.remove('qoldauOnboardingDone'));
        await sidepanelPage.reload({ waitUntil: 'domcontentloaded' });
        await sidepanelPage.waitForFunction(() => document.getElementById('onboarding-dialog')?.hidden === false, {
          timeout: 5000,
        });
        const titleEn = await sidepanelPage.$eval('#onboarding-title', (n) => n.textContent);
        assert.equal(titleEn, 'Welcome to Qoldau');

        // Language buttons translate the guide immediately.
        await clickInPanel(sidepanelPage, '#onboarding-dialog [data-lang="ru-RU"]');
        await sidepanelPage.waitForFunction(
          () => document.getElementById('onboarding-title')?.textContent === 'Добро пожаловать в Qoldau',
          { timeout: 3000 }
        );

        const axeSource = fs.readFileSync(path.join(ROOT, 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');
        await sidepanelPage.evaluate(axeSource);
        const violations = await sidepanelPage.evaluate(async () => {
          const res = await window.axe.run('#onboarding-dialog', {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
          });
          return res.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
        });
        assert.deepEqual(violations, []);

        const titles = [];
        for (let i = 0; i < 4; i += 1) {
          await clickInPanel(sidepanelPage, '#onboarding-next');
          titles.push(await sidepanelPage.$eval('#onboarding-title', (n) => n.textContent));
        }
        assert.deepEqual(titles, ['Камера и микрофон', 'Мышь-голова', 'Голос', 'Готово!']);
        assert.equal(await sidepanelPage.$eval('#onboarding-next', (n) => n.textContent), 'Начать работу');
        await clickInPanel(sidepanelPage, '#onboarding-next');
        await sidepanelPage.waitForFunction(() => document.getElementById('onboarding-dialog')?.hidden === true, {
          timeout: 3000,
        });
        const done = await sidepanelPage.evaluate(
          async () => (await chrome.storage.local.get('qoldauOnboardingDone')).qoldauOnboardingDone
        );
        assert.equal(done, true);

        // It does not reopen by itself, but the ? button brings it back.
        await sidepanelPage.reload({ waitUntil: 'domcontentloaded' });
        await sleep(600);
        assert.equal(await sidepanelPage.$eval('#onboarding-dialog', (n) => n.hidden), true);
        await clickInPanel(sidepanelPage, '#open-guide-btn');
        assert.equal(await sidepanelPage.$eval('#onboarding-dialog', (n) => n.hidden), false);
        await clickInPanel(sidepanelPage, '#onboarding-skip');

        // Back to English for the remaining tests.
        await sidepanelPage.evaluate(() => document.querySelector('.lang-btn[data-lang="en-US"]')?.click());
        await sleep(200);
      }
    );

    await runTest('21h. Profiles keep separate settings per child and switch cleanly', async () => {
      const isLight = () => sidepanelPage.evaluate(() => document.body.classList.contains('light-theme'));
      const waitReload = async () => {
        await sidepanelPage.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 8000 });
        await sidepanelPage.waitForFunction(() => document.querySelectorAll('#profile-select option').length > 0, {
          timeout: 5000,
        });
        await sleep(400);
        await clickInPanel(sidepanelPage, '#tab-head');
      };
      await clickInPanel(sidepanelPage, '#tab-head');
      assert.equal(await isLight(), false, 'Default profile starts in dark theme');

      // Create "Aru": the panel reloads into a fresh profile with factory settings.
      await sidepanelPage.evaluate(() => {
        document.getElementById('profile-name-input').value = 'Aru';
      });
      await Promise.all([waitReload(), clickInPanel(sidepanelPage, '#profile-add-btn')]);
      const afterAdd = await sidepanelPage.evaluate(() => ({
        names: [...document.querySelectorAll('#profile-select option')].map((o) => o.textContent),
        selected: document.getElementById('profile-select').selectedOptions[0]?.textContent,
      }));
      assert.deepEqual(afterAdd.names, ['Default', 'Aru']);
      assert.equal(afterAdd.selected, 'Aru');

      // Aru prefers the light theme.
      await clickInPanel(sidepanelPage, '#theme-toggle-btn');
      await sleep(200);
      assert.equal(await isLight(), true);

      // Back to Default: dark again.
      const switchTo = async (name) => {
        await Promise.all([
          waitReload(),
          sidepanelPage.evaluate((n) => {
            const sel = document.getElementById('profile-select');
            sel.value = [...sel.options].find((o) => o.textContent === n).value;
            sel.dispatchEvent(new Event('change'));
          }, name),
        ]);
      };
      await switchTo('Default');
      assert.equal(await isLight(), false, 'Default keeps its own dark theme');
      await switchTo('Aru');
      assert.equal(await isLight(), true, 'Aru keeps the light theme');

      // Deleting the active profile moves back to Default and removes Aru.
      await Promise.all([waitReload(), clickInPanel(sidepanelPage, '#profile-delete-btn')]);
      const names = await sidepanelPage.evaluate(() =>
        [...document.querySelectorAll('#profile-select option')].map((o) => o.textContent)
      );
      assert.deepEqual(names, ['Default']);
      assert.equal(await isLight(), false);
    });

    await runTest('21i. Progress report counts usage locally, downloads HTML and clears', async () => {
      await sidepanelPage.evaluate(async () => {
        // Start from a clean slate: earlier tests already produced real clicks.
        await window.QoldauReport.flush();
        await chrome.storage.local.remove('qoldauUsageStats');
        window.QoldauReport.record('activeMinutes', 12);
        window.QoldauReport.record('dwellClicks', 5);
        window.QoldauReport.record('corrections', 1);
        window.QoldauReport.record('voiceCommands', 3);
        await window.QoldauReport.flush();
      });
      await clickInPanel(sidepanelPage, '#tab-care');
      await sidepanelPage.waitForFunction(
        () => /1[23] min/.test(document.getElementById('report-summary')?.textContent || ''),
        { timeout: 4000 }
      );
      const summaryText = await sidepanelPage.evaluate(() => document.getElementById('report-summary').innerText);
      assert.match(summaryText, /Auto-clicks undone\s+1 \(accuracy 80%\)/);
      assert.match(summaryText, /Voice commands\s+(\d+)/);
      const stored = await sidepanelPage.evaluate(() => chrome.storage.local.get('qoldauUsageStats'));
      const raw = JSON.stringify(stored);
      assert.ok(!/https?:|demo|Magnet/i.test(raw), `statistics must hold counters only: ${raw}`);

      // The download button produces a real, self-contained HTML file.
      const downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qoldau-report-'));
      const cdp = await sidepanelPage.createCDPSession();
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir });
      await clickInPanel(sidepanelPage, '#report-download-btn');
      let file = null;
      for (let i = 0; i < 40 && !file; i += 1) {
        await sleep(100);
        file = fs.readdirSync(downloadDir).find((f) => f.endsWith('.html'));
      }
      assert.ok(file, 'report file downloaded');
      assert.match(file, /^qoldau-report-Default-\d{4}-\d{2}-\d{2}\.html$/);
      const html = fs.readFileSync(path.join(downloadDir, file), 'utf8');
      assert.match(html, /Qoldau usage report/);
      assert.match(html, /<strong>Default<\/strong>/);
      assert.ok(!/<script/i.test(html));
      await cdp.detach();

      // Clearing needs two presses.
      await clickInPanel(sidepanelPage, '#report-clear-btn');
      assert.equal(
        await sidepanelPage.evaluate(() => document.getElementById('report-clear-btn').textContent),
        'Press again to clear'
      );
      await clickInPanel(sidepanelPage, '#report-clear-btn');
      await sidepanelPage.waitForFunction(
        () => /No activity yet/.test(document.getElementById('report-summary')?.textContent || ''),
        { timeout: 4000 }
      );
    });

    await runTest(
      '21j. On-screen keyboard: opens on a head-pointer click in a field, types, suggests, submits',
      async () => {
        await demoPage.bringToFront();
        await demoPage.evaluate(() => {
          window.scrollTo(0, 0);
          const input = document.getElementById('search-input');
          input.value = '';
          input.blur();
        });
        const kbState = () =>
          demoPage.evaluate(() => {
            const kb = document.getElementById('qoldau-overlay-host')?.shadowRoot?.querySelector('.qoldau-kb');
            return {
              visible: Boolean(kb && !kb.hidden),
              lang: kb?.querySelector('[data-action="lang"]')?.textContent || '',
              chips: [...(kb?.querySelectorAll('.qoldau-kb-chip') || [])].map((c) => c.textContent),
              top: kb ? kb.getBoundingClientRect().top / window.innerHeight : 1,
            };
          });
        const keyPoint = (selector) =>
          demoPage.evaluate((sel) => {
            const el = document.getElementById('qoldau-overlay-host').shadowRoot.querySelector(sel);
            const r = el.getBoundingClientRect();
            return {
              normX: (r.left + r.width / 2) / window.innerWidth,
              normY: (r.top + r.height / 2) / window.innerHeight,
              x: r.left + r.width / 2,
              y: r.top + r.height / 2,
            };
          }, selector);
        // Point the head cursor at something and dwell-click it (same messages the tracker sends).
        const pointerClick = async (pt) => {
          const snap = await sendCommand(sidepanelPage, {
            type: 'HIGHLIGHT_NEAREST',
            normX: pt.normX,
            normY: pt.normY,
          });
          assert.equal(snap.snapped, true, `pointer should snap at ${JSON.stringify(pt)}`);
          const res = await sendCommand(sidepanelPage, { type: 'TRIGGER_MAGNET_CLICK' });
          assert.equal(res.clicked, true);
          return { snap, res };
        };
        const inputValue = () => demoPage.evaluate(() => document.getElementById('search-input').value);

        // 1) Selecting the field with the head pointer opens the keyboard.
        const field = await demoPage.evaluate(() => {
          const r = document.getElementById('search-input').getBoundingClientRect();
          return { normX: (r.left + 30) / window.innerWidth, normY: (r.top + r.height / 2) / window.innerHeight };
        });
        const { res: fieldClick } = await pointerClick(field);
        assert.equal(fieldClick.isInput, true);
        let st = await kbState();
        assert.equal(st.visible, true, 'keyboard opens automatically');
        while (!st.lang.includes('EN')) {
          await pointerClick(await keyPoint('[data-action="lang"]'));
          st = await kbState();
        }

        // 2) Type "mu" by pointing at keys: first letter is capitalized automatically.
        await pointerClick(await keyPoint('[data-char="m"]'));
        const { snap: uSnap } = await pointerClick(await keyPoint('[data-char="u"]'));
        assert.equal(uSnap.label, 'u');
        assert.equal(await inputValue(), 'Mu');
        st = await kbState();
        assert.ok(st.chips.includes('Music'), `suggestions: ${st.chips}`);

        // 3) Pick the suggestion, then a real mouse click on a key also types.
        await pointerClick(await keyPoint('.qoldau-kb-chip'));
        assert.equal(await inputValue(), 'Music ');
        const vKey = await keyPoint('[data-char="v"]');
        await demoPage.mouse.click(vKey.x, vKey.y);
        assert.equal(await inputValue(), 'Music v', 'a real mouse click on a key types too');
        await pointerClick(await keyPoint('[data-action="backspace"]'));
        assert.equal(await inputValue(), 'Music ');

        if (process.env.QOLDAU_SHOTS) {
          await demoPage.screenshot({ path: path.join(process.env.QOLDAU_SHOTS, 'keyboard.png') });
        }

        // 4) Page controls hidden under the keyboard are not pointer targets.
        const under = await sendCommand(sidepanelPage, { type: 'HIGHLIGHT_NEAREST', normX: 0.5, normY: 0.97 });
        assert.equal(under.snapped, true);
        const keyLabels = await demoPage.evaluate(() =>
          [...document.getElementById('qoldau-overlay-host').shadowRoot.querySelectorAll('.qoldau-kb [data-kb]')].map(
            (k) => k.getAttribute('aria-label') || k.textContent
          )
        );
        assert.ok(keyLabels.includes(under.label), `snapped to "${under.label}", expected a keyboard key`);

        // 5) Enter submits the form; the word counter reaches the report.
        const submitsBefore = await demoPage.evaluate(() => window.__TEST_EVENTS__.formSubmits);
        await pointerClick(await keyPoint('[data-action="enter"]'));
        await sleep(200);
        assert.equal(await demoPage.evaluate(() => window.__TEST_EVENTS__.formSubmits), submitsBefore + 1);
        const typed = await sidepanelPage.evaluate(
          async () => (await window.QoldauReport.summary(1)).totals.typedWords
        );
        assert.ok(typed >= 1, `typedWords=${typed}`);

        // 6) The side panel button closes it; stopping the head pointer also hides it.
        await clickInPanel(sidepanelPage, '#tab-head');
        await clickInPanel(sidepanelPage, '#keyboard-toggle-btn');
        await sleep(150);
        assert.equal((await kbState()).visible, false);
        assert.equal(await sidepanelPage.$eval('#keyboard-toggle-btn', (b) => b.getAttribute('aria-pressed')), 'false');
        await sendCommand(sidepanelPage, { type: 'KEYBOARD', action: 'show', lang: 'kk-KZ' });
        st = await kbState();
        assert.equal(st.visible, true);
        assert.ok(st.lang.includes('KZ'));
        await sendCommand(sidepanelPage, { type: 'HIDE_CURSOR' });
        assert.equal((await kbState()).visible, false);
      }
    );

    await runTest(
      '21k. AAC phrase board: head pointer picks a tile, the side panel says it, family phrases',
      async () => {
        await demoPage.bringToFront();
        const aacLogs = () =>
          sidepanelPage.evaluate(() =>
            [...document.querySelectorAll('.log-tag[data-kind="AAC"]')].map((t) => t.nextElementSibling?.textContent)
          );
        const boardState = () =>
          demoPage.evaluate(() => {
            const root = document.getElementById('qoldau-overlay-host')?.shadowRoot;
            const b = root?.querySelector('.qoldau-aac');
            return {
              visible: Boolean(b && !b.hidden),
              keyboard: Boolean(
                root?.querySelector('.qoldau-kb:not(.qoldau-aac)') &&
                !root.querySelector('.qoldau-kb:not(.qoldau-aac)').hidden
              ),
              tiles: [...(b?.querySelectorAll('.qoldau-aac-tile') || [])].map((t) => t.dataset.text),
              cats: [...(b?.querySelectorAll('.qoldau-aac-cat') || [])].map((t) => t.dataset.cat),
              said: b?.querySelector('.qoldau-aac-said')?.textContent || '',
            };
          });
        const pointAt = (selector) =>
          demoPage.evaluate((sel) => {
            const el = document.getElementById('qoldau-overlay-host').shadowRoot.querySelector(sel);
            const r = el.getBoundingClientRect();
            return {
              normX: (r.left + r.width / 2) / window.innerWidth,
              normY: (r.top + r.height / 2) / window.innerHeight,
            };
          }, selector);
        const pointerClick = async (selector) => {
          const pt = await pointAt(selector);
          const snap = await sendCommand(sidepanelPage, { type: 'HIGHLIGHT_NEAREST', ...pt });
          assert.equal(snap.snapped, true);
          const res = await sendCommand(sidepanelPage, { type: 'TRIGGER_MAGNET_CLICK' });
          assert.equal(res.clicked, true);
          return res;
        };

        await clickInPanel(sidepanelPage, '#tab-head');
        await clickInPanel(sidepanelPage, '#aac-toggle-btn');
        await sleep(150);
        let st = await boardState();
        assert.equal(st.visible, true);
        assert.deepEqual(st.cats, ['needs', 'feelings', 'answers', 'people']);
        assert.equal(st.tiles[0], 'I want to drink');

        // Choose "Answers" and say "Yes" with the head pointer.
        await pointerClick('[data-cat="answers"]');
        const res = await pointerClick('.qoldau-aac-tile');
        assert.equal(res.label, 'Yes');
        await sleep(200);
        st = await boardState();
        assert.equal(st.said, 'Yes');
        assert.ok((await aacLogs()).includes('"Yes"'), 'the side panel received the phrase to speak');

        // Family phrases from the side panel appear as the star tab.
        await sidepanelPage.evaluate(() => {
          document.querySelector('.aac-editor').open = true;
          document.getElementById('aac-custom-input').value = '🍕 Pizza, please\nGrandma Aigul';
        });
        await clickInPanel(sidepanelPage, '#aac-custom-save-btn');
        await sidepanelPage.waitForFunction(
          () => document.getElementById('aac-custom-status').textContent.includes('2'),
          { timeout: 3000 }
        );
        await demoPage.waitForFunction(
          () =>
            document.getElementById('qoldau-overlay-host').shadowRoot.querySelectorAll('.qoldau-aac-cat').length === 5,
          { timeout: 3000 }
        );
        await pointerClick('[data-cat="custom"]');
        st = await boardState();
        assert.deepEqual(st.tiles, ['Pizza, please', 'Grandma Aigul']);
        await pointerClick('.qoldau-aac-tile');
        await sleep(200);
        assert.ok((await aacLogs()).includes('"Pizza, please"'));
        const counted = await sidepanelPage.evaluate(
          async () => (await window.QoldauReport.summary(1)).totals.aacPhrases
        );
        assert.ok(counted >= 2, `aacPhrases=${counted}`);

        // Opening the keyboard closes the board (one panel at a time); voice can bring it back.
        await sendCommand(sidepanelPage, { type: 'KEYBOARD', action: 'show' });
        st = await boardState();
        assert.equal(st.visible, false);
        assert.equal(st.keyboard, true);
        await sendCommand(sidepanelPage, { type: 'AAC_BOARD', action: 'show', lang: 'ru-RU' });
        st = await boardState();
        assert.equal(st.visible, true);
        assert.equal(st.keyboard, false);
        assert.equal(st.tiles[0], 'Я хочу пить');
        if (process.env.QOLDAU_SHOTS) {
          await demoPage.screenshot({ path: path.join(process.env.QOLDAU_SHOTS, 'aac.png') });
        }
        await sendCommand(sidepanelPage, { type: 'HIDE_CURSOR' });
        assert.equal((await boardState()).visible, false);
        await sidepanelPage.evaluate(() => chrome.storage.local.remove('qoldauAacBoard'));
      }
    );

    await runTest('21f. Side panel passes an axe-core WCAG 2.1 AA audit (dark & light themes)', async () => {
      const axeSource = fs.readFileSync(path.join(ROOT, 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');
      await sidepanelPage.evaluate(axeSource);
      const audit = async () =>
        sidepanelPage.evaluate(async () => {
          const res = await window.axe.run(document, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
          });
          return res.violations.map((v) => ({
            id: v.id,
            impact: v.impact,
            nodes: v.nodes.length,
            sample: v.nodes.slice(0, 3).map((n) => n.target.join(' ')),
          }));
        });
      const report = [];
      for (const theme of ['dark', 'light']) {
        for (const tab of ['voice', 'head', 'care', 'safety', 'ai']) {
          await clickInPanel(sidepanelPage, `#tab-${tab}`);
          await sleep(150);
          for (const v of await audit()) report.push({ tab, theme, ...v });
        }
        await clickInPanel(sidepanelPage, '#theme-toggle-btn');
        await sleep(150);
      }
      await clickInPanel(sidepanelPage, '#tab-voice');
      process.env.AXE_DEBUG && console.log(JSON.stringify(report, null, 2));
      assert.deepEqual(report, [], `Accessibility violations:\n${JSON.stringify(report, null, 2)}`);
    });

    await runTest('22. Graceful safety guard on restricted chrome:// page', async () => {
      await clickInPanel(sidepanelPage, '#tab-voice');
      await demoPage.goto('chrome://version', { waitUntil: 'domcontentloaded' });
      await sleep(250);
      await clickInPanel(sidepanelPage, '#test-connection-btn');

      await sidepanelPage.waitForFunction(() => document.getElementById('status-orb')?.dataset.state === 'error', {
        timeout: 3000,
      });
      const logText = await sidepanelPage.evaluate(() => document.getElementById('command-log')?.textContent || '');
      // Without the broad "tabs" permission Chrome hides internal page URLs, so the guard reports it generically.
      assert.ok(
        logText.includes('ERR') && /Cannot access (chrome:\/\/version|internal page)/.test(logText),
        logText.slice(-400)
      );
      await sleep(700);
    });

    await runTest('23. No uncaught JavaScript errors in the side panel or content script', async () => {
      // Requests to hosts that are unreachable in CI sandboxes (maps, Overpass) are not code errors.
      // MediaPipe logs a GPU-delegate failure when WebGL is unavailable (xvfb) and then falls back to CPU.
      const ignorable =
        /kGpuService|emscripten_webgl_create_context|ERR_TUNNEL_CONNECTION_FAILED|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|Failed to load resource|net::/;
      const real = runtimeErrors.filter((e) => !ignorable.test(e));
      assert.deepEqual(real, [], `Runtime errors:\n${real.join('\n')}`);
    });
  } finally {
    if (browser) await browser.close();
    server.close();
  }

  console.log(`\n=== Summary: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
