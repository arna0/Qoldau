import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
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
  <title>Qolqanat Live Test Page</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: 'Segoe UI', system-ui, sans-serif;
      background: linear-gradient(135deg, #f8fafc, #e2e8f0);
      color: #0f172a;
    }
    .card {
      max-width: 560px;
      padding: 36px;
      border-radius: 20px;
      background: white;
      box-shadow: 0 20px 50px rgba(15, 23, 42, 0.1);
      text-align: center;
    }
    h1 { margin: 0 0 12px; font-size: 28px; }
    p { color: #475569; line-height: 1.6; }
    .pill {
      display: inline-block;
      margin-top: 16px;
      padding: 8px 16px;
      border-radius: 999px;
      background: #ecfeff;
      color: #0e7490;
      font-weight: 600;
      font-size: 13px;
      border: 1px solid #a5f3fc;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>Qolqanat Live Test Target</h1>
    <p>Watch the viewport border flash bright cyan for 1 second whenever the Qolqanat Side Panel sends a <strong>PING</strong> command.</p>
    <span class="pill">MV3 Content Script Ready</span>
  </div>
</body>
</html>`;

  return new Promise((resolve) => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/` });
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

async function main() {
  console.log('\n=== Qolqanat MV3 Extension — Live Real-Time E2E Test Suite ===\n');

  // 1. Static build & MV3 CSP checks
  await runTest('1. Manifest V3 schema, permissions & wasm-unsafe-eval CSP', async () => {
    const manifestPath = path.join(DIST, 'manifest.json');
    assert.ok(fs.existsSync(manifestPath), 'dist/manifest.json missing');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    assert.equal(manifest.manifest_version, 3);
    for (const perm of ['sidePanel', 'activeTab', 'scripting', 'storage', 'tabs']) {
      assert.ok(manifest.permissions.includes(perm), `Missing permission: ${perm}`);
    }
    assert.equal(manifest.side_panel?.default_path, 'sidepanel.html');
    const csp = manifest.content_security_policy?.extension_pages || '';
    assert.ok(csp.includes("'wasm-unsafe-eval'"), 'CSP missing wasm-unsafe-eval');
    assert.ok(!csp.includes('http://') && !csp.includes('https://'), 'CSP must not reference external CDNs');
  });

  await runTest('2. Content script is self-contained IIFE & Side Panel has no inline scripts', async () => {
    const contentJs = fs.readFileSync(path.join(DIST, 'content.js'), 'utf8');
    assert.ok(!/^\s*import\s+/m.test(contentJs), 'dist/content.js must not contain top-level ES imports');

    const sidepanelHtml = fs.readFileSync(path.join(DIST, 'sidepanel.html'), 'utf8');
    const inlineScripts = [...sidepanelHtml.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>/gi)];
    assert.equal(inlineScripts.length, 0, 'dist/sidepanel.html must not contain inline scripts');
  });

  const chromePath = findChromeExecutable();
  const { server, url: demoUrl } = await startLocalDemoServer();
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
        '--window-size=920,760',
        '--window-position=40,60',
        '--no-first-run',
        '--no-default-browser-check',
      ],
    });

    let extensionId;

    await runTest('3. Live Chrome loads MV3 Extension via CDP & registers Side Panel behavior', async () => {
      const browserClient = await browser.target().createCDPSession();
      const loaded = await browserClient.send('Extensions.loadUnpacked', { path: DIST });
      extensionId = loaded?.id;
      assert.ok(extensionId && extensionId.length > 10, 'Extension ID should be returned by Extensions.loadUnpacked');
    });

    if (!extensionId) {
      throw new Error('Aborting remaining browser tests because extension did not load.');
    }

    const pages = await browser.pages();
    const demoPage = pages[0] || (await browser.newPage());
    await demoPage.goto(demoUrl, { waitUntil: 'domcontentloaded' });
    await demoPage.bringToFront();

    // Open Side Panel in a dedicated side-by-side popup window so both webpage and panel are visible live
    const sidepanelUrl = `chrome-extension://${extensionId}/sidepanel.html`;
    const helperTab = await browser.newPage();
    await helperTab.goto(sidepanelUrl, { waitUntil: 'domcontentloaded' });

    // Verify background.js registered openPanelOnActionClick: true
    await runTest('3b. Background Service Worker enabled openPanelOnActionClick', async () => {
      const behavior = await helperTab.evaluate(async () => chrome.sidePanel.getPanelBehavior());
      assert.equal(behavior.openPanelOnActionClick, true, 'openPanelOnActionClick must be true');
    });

    await helperTab.evaluate(async (url) => {
      await chrome.windows.create({
        url,
        type: 'popup',
        left: 980,
        top: 60,
        width: 420,
        height: 760,
        focused: true,
      });
    }, sidepanelUrl);
    await helperTab.close();
    await demoPage.bringToFront();

    const sidepanelTarget = await browser.waitForTarget(
      (target) => target.type() === 'page' && target.url() === sidepanelUrl,
      { timeout: 10000 }
    );
    const sidepanelPage = await sidepanelTarget.page();
    await sidepanelPage.bringToFront();
    await sidepanelPage.waitForSelector('#test-connection-btn');
    await sleep(700);

    await runTest('4. Live PING -> cyan viewport border flash (1s) -> OK response & DOM cleanup', async () => {
      await sidepanelPage.click('#test-connection-btn');

      // Verify cyan border overlay appears on active webpage
      await demoPage.waitForSelector('#qolqanat-viewport-flash-overlay', { timeout: 3000 });
      const overlayInfo = await demoPage.evaluate(() => {
        const el = document.getElementById('qolqanat-viewport-flash-overlay');
        return el ? { text: el.textContent, border: el.style.border, pointerEvents: el.style.pointerEvents } : null;
      });
      assert.ok(overlayInfo, 'Flash overlay should exist');
      assert.equal(overlayInfo.text, 'Qolqanat Connected');
      assert.equal(overlayInfo.pointerEvents, 'none');

      // Verify Side Panel orb & command log received OK
      await sidepanelPage.waitForFunction(
        () => document.getElementById('status-orb')?.dataset.state === 'connected',
        { timeout: 3000 }
      );
      const logText = await sidepanelPage.evaluate(() => document.getElementById('command-log')?.innerText || '');
      assert.ok(logText.includes('RX') && logText.includes('OK') && logText.includes('Qolqanat Live Test Page'), `Unexpected log: ${logText}`);

      // Wait for 1s flash + 240ms fade-out and verify clean DOM removal
      await sleep(1500);
      const stillPresent = await demoPage.evaluate(() => Boolean(document.getElementById('qolqanat-viewport-flash-overlay')));
      assert.equal(stillPresent, false, 'Viewport flash overlay should remove itself after 1s');
    });

    await runTest('5. Clicking central Jarvis Orb triggers second live PING -> OK round-trip', async () => {
      await sidepanelPage.click('#status-orb');
      await demoPage.waitForSelector('#qolqanat-viewport-flash-overlay', { timeout: 3000 });
      await sidepanelPage.waitForFunction(
        () => document.getElementById('status-pill')?.textContent === 'LINK OK',
        { timeout: 3000 }
      );
      await sleep(1400);
    });

    await runTest('6. Graceful safety guard on restricted chrome:// page', async () => {
      await demoPage.goto('chrome://version', { waitUntil: 'domcontentloaded' });
      await sleep(300);
      await sidepanelPage.click('#test-connection-btn');

      await sidepanelPage.waitForFunction(
        () => document.getElementById('status-orb')?.dataset.state === 'error',
        { timeout: 3000 }
      );
      const logText = await sidepanelPage.evaluate(() => document.getElementById('command-log')?.innerText || '');
      assert.ok(logText.includes('ERR') && logText.includes('chrome://version'), `Expected restricted URL log, got: ${logText}`);
      await sleep(1000);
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
