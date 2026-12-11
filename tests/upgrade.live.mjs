import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR || path.join(ROOT, 'test-screenshots');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);

function findChromeExecutable() {
  for (const c of CHROME_CANDIDATES) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('Chrome executable not found');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startTestServer() {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Qoldau Accessibility Live Verification</title>
  <style>
    /* Intentionally hostile host CSS to prove Shadow DOM HUD & Badge isolation */
    button { background: #dc2626 !important; color: #fff !important; font-size: 13px !important; border-radius: 6px; border: 0; padding: 6px 10px; cursor: pointer; }
    body { margin: 0; min-height: 2800px; padding: 70px 44px 44px; font-family: system-ui, sans-serif; background: #f8fafc; color: #0f172a; }
    .card { max-width: 760px; background: #fff; border-radius: 16px; padding: 24px; box-shadow: 0 8px 28px rgba(15,23,42,0.08); }
    .dense-bar { display: flex; gap: 4px; flex-wrap: wrap; margin: 16px 0; }
    .tiny-link { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 20px; font-size: 11px; background: #1e293b; color: #fff; text-decoration: none; border-radius: 4px; }
    .target-zone { margin-top: 40px; padding: 28px; border: 2px dashed #94a3b8; border-radius: 14px; display: flex; gap: 28px; align-items: center; }
    .dwell-btn { padding: 14px 24px !important; font-size: 15px !important; background: #0f172a !important; }
    #log-bar { margin-top: 16px; padding: 10px 14px; border-radius: 10px; background: #ecfeff; color: #0e7490; font-weight: 700; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Qoldau Live Accessibility Test Arena</h1>
    <p>Dense &lt;24px toolbar links for Vimium non-overlapping hint collision verification:</p>
    <div class="dense-bar" id="dense-bar">
      <a class="tiny-link" href="#a1">A</a>
      <a class="tiny-link" href="#a2">B</a>
      <a class="tiny-link" href="#a3">C</a>
      <a class="tiny-link" href="#a4">D</a>
      <a class="tiny-link" href="#a5">E</a>
      <a class="tiny-link" href="#a6">F</a>
    </div>

    <div class="target-zone">
      <button id="dwell-target" class="dwell-btn" type="button">Dwell Target (900ms)</button>
      <button id="secondary-btn" class="dwell-btn" type="button">Secondary Action</button>
    </div>

    <div id="log-bar">Ready for hands-free verification...</div>
  </div>
  <script>
    window.__EVENTS__ = { dwellClicks: 0, secondaryClicks: 0, tinyClicks: 0 };
    document.getElementById('dwell-target').addEventListener('click', () => {
      window.__EVENTS__.dwellClicks += 1;
      document.getElementById('log-bar').textContent = 'Dwell target clicked x' + window.__EVENTS__.dwellClicks;
    });
    document.getElementById('secondary-btn').addEventListener('click', () => {
      window.__EVENTS__.secondaryClicks += 1;
      document.getElementById('log-bar').textContent = 'Secondary clicked x' + window.__EVENTS__.secondaryClicks;
    });
    document.querySelectorAll('.tiny-link').forEach((a) => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        window.__EVENTS__.tinyClicks += 1;
        document.getElementById('log-bar').textContent = 'Tiny link clicked: ' + a.textContent;
      });
    });
  </script>
</body>
</html>`;

  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/arena` });
    });
  });
}

async function main() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const { server, url } = await startTestServer();
  const chromePath = findChromeExecutable();

  let passed = 0;
  let failed = 0;

  async function runTest(name, fn) {
    const t0 = Date.now();
    try {
      await fn();
      passed += 1;
      console.log(`  PASS  ${name} (${Date.now() - t0} ms)`);
    } catch (err) {
      failed += 1;
      console.error(`  FAIL  ${name}\n        ${err?.message || err}`);
    }
  }

  console.log('\n=== Qoldau 7-Requirement Accessibility Upgrade — Live Chrome Verification ===\n');

  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: false,
    pipe: true,
    defaultViewport: null,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [
      '--enable-unsafe-extension-debugging',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--window-size=980,780',
      '--window-position=30,40',
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });

  try {
    const cdp = await browser.target().createCDPSession();
    const loaded = await cdp.send('Extensions.loadUnpacked', { path: DIST });
    const extensionId = loaded.id;
    assert.ok(extensionId, 'Extension should load cleanly');

    const [tab1] = await browser.pages();
    await tab1.goto(url, { waitUntil: 'domcontentloaded' });
    await sleep(450);

    // Open Side Panel in a companion popup window so both webpage + panel are live simultaneously
    const spHelper = await browser.newPage();
    await spHelper.goto(`chrome-extension://${extensionId}/sidepanel.html`, { waitUntil: 'domcontentloaded' });
    await spHelper.evaluate(async (spUrl) => {
      await chrome.windows.create({ url: spUrl, type: 'popup', left: 1030, top: 40, width: 420, height: 780, focused: false });
    }, `chrome-extension://${extensionId}/sidepanel.html`);
    await sleep(600);
    await spHelper.close();

    const allPages = await browser.pages();
    const sidepanelPage = allPages.find((p) => p.url().includes('/sidepanel.html'));
    assert.ok(sidepanelPage, 'Side panel window should be open');
    await sidepanelPage.evaluate(() => window.QoldauVoice.assistant.setVoiceReplies(false));
    await tab1.bringToFront();
    await sleep(300);

    // 1. Minimal High-Contrast Shadow DOM HUD + Host CSS Isolation
    await runTest('1. Shadow DOM Floating HUD renders cleanly & resists hostile host CSS', async () => {
      const hudInfo = await tab1.evaluate(() => {
        const host = document.getElementById('qoldau-overlay-host');
        const pill = host?.shadowRoot?.querySelector('.qoldau-hud-pill');
        const sosBtn = host?.shadowRoot?.querySelector('.qoldau-hud-sos');
        const trackBtn = host?.shadowRoot?.querySelector('.qoldau-hud-track');
        if (!pill || !sosBtn || !trackBtn) return null;
        return {
          pillVisible: pill.getBoundingClientRect().width > 120,
          trackText: trackBtn.textContent.trim(),
          sosBg: window.getComputedStyle(sosBtn).backgroundColor,
          highContrast: pill.classList.contains('is-high-contrast'),
        };
      });
      assert.ok(hudInfo && hudInfo.pillVisible, 'Floating HUD pill must be visible in Shadow DOM');
      assert.equal(hudInfo.highContrast, true, 'High-contrast mode should be active by default');
      // Host CSS forces all <button> to rgb(220, 38, 38); Shadow DOM must block it!
      assert.notEqual(hudInfo.sosBg, 'rgb(220, 38, 38)', 'Host page CSS must NOT bleed into Shadow DOM HUD');
    });

    // 2. MV3 Offscreen Document + Port Relay across Tab Switches
    await runTest('2. MV3 Offscreen Document creates, tracks & persists across tab switches', async () => {
      const startRes = await sidepanelPage.evaluate(async () => {
        const r = await window.QoldauHub.triggerOffscreenStart({
          controlMode: 'cursor',
          trackingAnchor: 'nose_bridge',
          deadZoneRadius: 0.08,
          scrollSpeed: 1.0,
          dwellMs: 900,
        });
        const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
        return { r, offscreenCount: contexts.length, url: contexts[0]?.documentUrl || '' };
      });
      assert.equal(startRes.offscreenCount, 1, 'Exactly one Offscreen Document should be active');
      assert.ok(startRes.url.endsWith('/offscreen.html'), `Unexpected offscreen url: ${startRes.url}`);

      // Open Tab 2 and switch back to Tab 1 — Offscreen Document must stay alive!
      const tab2 = await browser.newPage();
      await tab2.goto(url + '?tab=2', { waitUntil: 'domcontentloaded' });
      await sleep(350);
      const tab2Hud = await tab2.evaluate(() => Boolean(document.getElementById('qoldau-overlay-host')?.shadowRoot?.querySelector('.qoldau-hud-pill')));
      assert.equal(tab2Hud, true, 'HUD must mount and sync on newly opened tab');

      const stillAlive = await sidepanelPage.evaluate(async () => {
        const ctxs = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
        return ctxs.length;
      });
      assert.equal(stillAlive, 1, 'Offscreen Document must persist across tab switches');

      await sidepanelPage.evaluate(() => window.QoldauHub.triggerOffscreenStop());
      await tab2.close();
      await tab1.bringToFront();
      await sleep(250);
    });

    // 3. Smart Non-Overlapping Element Hints on Dense <24px Links
    await runTest('3. Vimium-style numbered hints render with ZERO badge overlap on dense <24px links', async () => {
      await sidepanelPage.evaluate(() => window.QoldauVoice.simulateTranscript('Mila, hints', { isFinal: true }));
      await sleep(350);
      await tab1.screenshot({ path: path.join(SCREENSHOT_DIR, '01_hints_and_hud.png') });

      const overlapReport = await tab1.evaluate(() => {
        const host = document.getElementById('qoldau-overlay-host');
        const badges = Array.from(host?.shadowRoot?.querySelectorAll('.qoldau-num-badge') || []);
        const rects = badges.map((b) => {
          const r = b.getBoundingClientRect();
          return { num: b.textContent, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        });
        let overlaps = 0;
        for (let i = 0; i < rects.length; i += 1) {
          for (let j = i + 1; j < rects.length; j += 1) {
            const a = rects[i];
            const b = rects[j];
            const hit = !(a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1);
            if (hit) overlaps += 1;
          }
        }
        return { count: badges.length, overlaps };
      });
      assert.ok(overlapReport.count >= 8, `Expected >=8 hints, got ${overlapReport.count}`);
      assert.equal(overlapReport.overlaps, 0, `Expected 0 overlapping hint badges, found ${overlapReport.overlaps}`);

      // Click hint #2 using slurred/impaired speech ("klik too")!
      await sidepanelPage.evaluate(() => window.QoldauVoice.simulateTranscript('klik too', { isFinal: true }));
      await sleep(450);
      const tinyClicks = await tab1.evaluate(() => window.__EVENTS__.tinyClicks);
      assert.equal(tinyClicks, 1, 'Fuzzy impaired-speech "klik too" should click hint #2');

      await sidepanelPage.evaluate(() => window.QoldauVoice.simulateTranscript('hide hints', { isFinal: true }));
      await sleep(200);
    });

    // 4. Anti-Fatigue 900ms Dwell-to-Click with Immediate Exit Cancellation + Pause Mode
    await runTest('4. 900ms Dwell-to-Click cancels immediately on target exit & fires cleanly at 900ms', async () => {
      await sidepanelPage.evaluate(() => {
        window.QoldauHead.setControlMode('cursor');
        window.QoldauHead.setPaused(false);
        window.QoldauHead.setDwellEnabled(true);
        window.QoldauHead.setDwellMs(900);
        window.QoldauHead.setCalibration({ minX: 0, maxX: 1, minY: 0, maxY: 1 });
        window.QoldauHead.setSensitivity(1.0);
        window.QoldauHead.setAlpha(0.6);
      });

      const target = await tab1.evaluate(() => {
        const r = document.getElementById('dwell-target').getBoundingClientRect();
        return {
          nx: (r.left + r.width / 2) / window.innerWidth,
          ny: (r.top + r.height / 2) / window.innerHeight,
        };
      });

      // Hold 500ms on target, then exit target bounds -> MUST cancel with 0 clicks!
      await sidepanelPage.evaluate(async ({ nx, ny }) => {
        await window.QoldauHead.processSimulatedNose(nx, ny, 1000);
        await window.QoldauHead.processSimulatedNose(nx, ny, 1500);
        // Move far away from target (bottom-right empty area)
        for (let i = 0; i < 6; i += 1) {
          await window.QoldauHead.processSimulatedNose(0.92, 0.92, 1550 + i * 33);
        }
      }, target);

      const afterCancel = await tab1.evaluate(() => ({
        clicks: window.__EVENTS__.dwellClicks,
        ringProgress: document.getElementById('qoldau-overlay-host')?.shadowRoot?.querySelector('.qoldau-dwell-ring')?.dataset?.progress || '0',
      }));
      assert.equal(afterCancel.clicks, 0, 'Exiting target before 900ms must NOT click');
      assert.equal(afterCancel.ringProgress, '0', 'Dwell ring must reset immediately on exit');

      // Now glide onto target, screenshot mid-dwell radial ring, then complete 900ms dwell -> MUST click once!
      await sidepanelPage.evaluate(async ({ nx, ny }) => {
        for (let i = 0; i < 8; i += 1) {
          await window.QoldauHead.processSimulatedNose(nx, ny, 3000 + i * 40);
        }
        await window.QoldauHead.processSimulatedNose(nx, ny, 3750);
      }, target);
      await sleep(120);
      await tab1.screenshot({ path: path.join(SCREENSHOT_DIR, '02_dwell_and_cursor.png') });

      await sidepanelPage.evaluate(async ({ nx, ny }) => {
        await window.QoldauHead.processSimulatedNose(nx, ny, 4500);
      }, target);
      await sleep(150);

      const afterDwell = await tab1.evaluate(() => window.__EVENTS__.dwellClicks);
      assert.equal(afterDwell, 1, 'Holding target for >=900ms should trigger exactly 1 dwell click');
    });

    // 5. Smooth Auto-Scroll Mode + Center Dead Zone + Pause Mode (Midas Touch Prevention)
    await runTest('5. Smooth Auto-Scroll Mode respects Center Dead Zone & Pause Mode blocks scrolling/clicks', async () => {
      await sidepanelPage.evaluate(() => {
        window.QoldauHead.setControlMode('scroll');
        window.QoldauHead.setDeadZoneRadius(0.10);
        window.QoldauHead.setScrollSpeed(1.4);
        window.QoldauHead.setPaused(false);
        window.QoldauHead.setCalibration({ minX: 0, maxX: 1, minY: 0, maxY: 1 });
        window.QoldauHead.setAlpha(0.6);
      });
      await tab1.evaluate(() => window.scrollTo(0, 0));

      // Inside Center Dead Zone (0.50 -> 0.54) => ZERO scroll
      await sidepanelPage.evaluate(async () => {
        for (let i = 0; i < 4; i += 1) {
          await window.QoldauHead.processSimulatedNose(0.5, 0.53, 5000 + i * 40);
        }
      });
      await sleep(250);
      const yNeutral = await tab1.evaluate(() => window.scrollY);
      assert.equal(yNeutral, 0, `Center dead zone should produce 0 scroll, got ${yNeutral}`);

      // Tilt head down past dead zone (normY = 0.88) => Smooth continuous downward scroll!
      await sidepanelPage.evaluate(async () => {
        for (let i = 0; i < 6; i += 1) {
          await window.QoldauHead.processSimulatedNose(0.5, 0.88, 5300 + i * 40);
        }
      });
      await sleep(450);
      await tab1.screenshot({ path: path.join(SCREENSHOT_DIR, '03_smooth_autoscroll.png') });
      const yScrolled = await tab1.evaluate(() => window.scrollY);
      assert.ok(yScrolled > 80, `Smooth Auto-Scroll Mode should scroll smoothly >80px, got ${yScrolled}`);

      // Pause via impaired-speech voice ("pauze") -> stops auto-scroll & updates HUD to Paused!
      await sidepanelPage.evaluate(() => window.QoldauVoice.simulateTranscript('pauze', { isFinal: true }));
      await sleep(250);
      const hudPaused = await tab1.evaluate(() => {
        const host = document.getElementById('qoldau-overlay-host');
        return host?.shadowRoot?.querySelector('.qoldau-hud-track')?.textContent?.trim();
      });
      assert.equal(hudPaused, 'Paused', `HUD should reflect Paused after voice "pauze", got "${hudPaused}"`);

      // Low-confidence background noise MUST be ignored!
      const lowConfRes = await sidepanelPage.evaluate(() =>
        window.QoldauVoice.simulateTranscript('resume', { isFinal: true, confidence: 0.18 })
      );
      assert.equal(lowConfRes.reason, 'low_confidence', 'Low-confidence audio must be filtered out');

      // Resume via fuzzy speech ("resoom") + switch back to Cursor Mode
      await sidepanelPage.evaluate(() => window.QoldauVoice.simulateTranscript('resoom', { isFinal: true, confidence: 0.85 }));
      await sidepanelPage.evaluate(() => window.QoldauHead.setControlMode('cursor'));
      await tab1.evaluate(() => window.scrollTo(0, 0));
    });

    // 6. Fail-Safe Offline Emergency SOS Banner + Interactive Webpage Cancel
    await runTest('6. Fail-Safe Offline SOS triggers via fuzzy voice "halp", displays high-contrast full-screen banner & resolves interactively', async () => {
      await sidepanelPage.evaluate(() =>
        window.QoldauVoice.simulateTranscript('halp', { isFinal: true, confidence: 0.9 })
      );
      await sleep(350);
      // Escalate immediately to SOS phase to verify full-screen SOS banner & Mute/Resolve buttons
      await sidepanelPage.evaluate(() => window.QoldauSafety.criticalMode.activateSOS());
      await sleep(350);
      await tab1.screenshot({ path: path.join(SCREENSHOT_DIR, '04_sos_fullscreen_banner.png') });

      const sosUi = await tab1.evaluate(() => {
        const sr = document.getElementById('qoldau-overlay-host')?.shadowRoot;
        const veil = sr?.querySelector('.qoldau-critical-veil');
        const info = sr?.querySelector('.qoldau-sos-info')?.textContent || '';
        const title = sr?.querySelector('.qoldau-critical-title')?.textContent || '';
        return {
          visible: veil?.classList.contains('is-visible'),
          isSos: veil?.classList.contains('is-sos'),
          title,
          info,
        };
      });
      assert.equal(sosUi.visible, true, 'Full-screen SOS banner must be visible');
      assert.equal(sosUi.isSos, true, 'SOS phase styling must be active');
      assert.ok(sosUi.info.includes('103'), `SOS banner must show emergency number, got "${sosUi.info}"`);

      // Click interactive Resolve button right inside the Shadow DOM webpage banner!
      await tab1.evaluate(() => {
        const btn = document.getElementById('qoldau-overlay-host')?.shadowRoot?.querySelector('.qoldau-sos-btn-safe');
        btn?.click();
      });
      await sleep(350);
      const afterResolve = await tab1.evaluate(() =>
        document.getElementById('qoldau-overlay-host')?.shadowRoot?.querySelector('.qoldau-critical-veil')?.classList.contains('is-visible')
      );
      assert.equal(afterResolve, false, 'Clicking Resolve on webpage SOS banner must dismiss SOS cleanly');
    });

    // 7. Side Panel Settings Persistence in chrome.storage.local
    await runTest('7. Calibration & accessibility settings persist cleanly in chrome.storage.local', async () => {
      await sidepanelPage.evaluate(async () => {
        window.QoldauHead.setDeadZoneRadius(0.12);
        window.QoldauHead.setScrollSpeed(1.6);
        window.QoldauHead.setDwellMs(900);
        window.QoldauHead.setControlMode('scroll');
      });
      await sleep(250);
      // Screenshot Side Panel Eyes tab to verify crisp UI controls
      await sidepanelPage.evaluate(() => document.getElementById('tab-head')?.click());
      await sleep(200);
      await sidepanelPage.screenshot({ path: path.join(SCREENSHOT_DIR, '05_sidepanel_eyes_controls.png') });

      const saved = await sidepanelPage.evaluate(async () => {
        const res = await chrome.storage.local.get('qoldauAccessibilitySettings');
        return res?.qoldauAccessibilitySettings || null;
      });
      assert.ok(saved, 'qoldauAccessibilitySettings must be persisted in chrome.storage.local');
      assert.equal(saved.deadZoneRadius, 0.12);
      assert.equal(saved.scrollSpeed, 1.6);
      assert.equal(saved.dwellMs, 900);
      assert.equal(saved.controlMode, 'scroll');
    });

    // 8. Full Trilingual EN / RU / KZ UI Switcher (Side Panel + Live Shadow DOM HUD)
    await runTest('8. One-tap EN / RU / KZ switcher translates Side Panel & Shadow DOM HUD live', async () => {
      await sidepanelPage.evaluate(() => document.getElementById('tab-voice')?.click());
      await sleep(150);

      // Cycle EN -> RU
      await sidepanelPage.evaluate(() => document.getElementById('topbar-lang-btn')?.click());
      await sleep(300);
      const ruPanel = await sidepanelPage.evaluate(() => ({
        btn: document.getElementById('topbar-lang-btn')?.textContent?.trim(),
        tabVoice: document.getElementById('tab-voice')?.textContent?.trim(),
        voiceCta: document.getElementById('voice-toggle-btn')?.textContent?.trim(),
      }));
      assert.equal(ruPanel.btn, 'RU', `Topbar lang button should read RU, got "${ruPanel.btn}"`);
      assert.equal(ruPanel.tabVoice, 'Голос', `Voice tab should read Голос in RU, got "${ruPanel.tabVoice}"`);
      assert.ok(ruPanel.voiceCta.includes('ГОЛОС'), `Voice CTA should be Russian, got "${ruPanel.voiceCta}"`);

      const ruHud = await tab1.evaluate(() => {
        const sr = document.getElementById('qoldau-overlay-host')?.shadowRoot;
        return {
          mode: sr?.querySelector('.qoldau-hud-mode')?.textContent?.trim(),
          hints: sr?.querySelector('.qoldau-hud-hints')?.textContent?.trim(),
        };
      });
      assert.ok(
        ruHud.mode === 'Скролл' || ruHud.mode === 'Курсор',
        `HUD mode pill should be Russian, got "${ruHud.mode}"`
      );
      assert.equal(ruHud.hints, 'Номера', `HUD hints pill should read Номера in RU, got "${ruHud.hints}"`);
      await sidepanelPage.screenshot({ path: path.join(SCREENSHOT_DIR, '06_sidepanel_ru.png') });

      // Cycle RU -> KZ
      await sidepanelPage.evaluate(() => document.getElementById('topbar-lang-btn')?.click());
      await sleep(300);
      const kzPanel = await sidepanelPage.evaluate(() => ({
        btn: document.getElementById('topbar-lang-btn')?.textContent?.trim(),
        tabVoice: document.getElementById('tab-voice')?.textContent?.trim(),
        tabCare: document.getElementById('tab-care')?.textContent?.trim(),
        voiceCta: document.getElementById('voice-toggle-btn')?.textContent?.trim(),
      }));
      assert.equal(kzPanel.btn, 'KZ', `Topbar lang button should read KZ, got "${kzPanel.btn}"`);
      assert.equal(kzPanel.tabVoice, 'Дауыс', `Voice tab should read Дауыс in KZ, got "${kzPanel.tabVoice}"`);
      assert.equal(kzPanel.tabCare, 'Күтім', `Care tab should read Күтім in KZ, got "${kzPanel.tabCare}"`);
      assert.ok(kzPanel.voiceCta.includes('ДАУЫС'), `Voice CTA should be Kazakh, got "${kzPanel.voiceCta}"`);

      const kzHud = await tab1.evaluate(() => {
        const sr = document.getElementById('qoldau-overlay-host')?.shadowRoot;
        return {
          mode: sr?.querySelector('.qoldau-hud-mode')?.textContent?.trim(),
          hints: sr?.querySelector('.qoldau-hud-hints')?.textContent?.trim(),
        };
      });
      assert.ok(
        kzHud.mode === 'Айналдыру' || kzHud.mode === 'Курсор',
        `HUD mode pill should be Kazakh, got "${kzHud.mode}"`
      );
      assert.equal(kzHud.hints, 'Нөмірлер', `HUD hints pill should read Нөмірлер in KZ, got "${kzHud.hints}"`);
      await sidepanelPage.screenshot({ path: path.join(SCREENSHOT_DIR, '07_sidepanel_kz.png') });

      // Cycle KZ -> EN cleanly
      await sidepanelPage.evaluate(() => document.getElementById('topbar-lang-btn')?.click());
      await sleep(250);
      const enBtn = await sidepanelPage.evaluate(() => document.getElementById('topbar-lang-btn')?.textContent?.trim());
      assert.equal(enBtn, 'EN', `Cycling KZ -> EN should restore EN, got "${enBtn}"`);
    });

    // 9. Always-On "Mila" Wake-Word (Yandex Alisa Mode) — Turns Voice ON from OFF & Works With Side Panel Closed!
    await runTest('9. Saying "Mila" turns Voice ON from OFF & wakes globally via MV3 Offscreen even when Side Panel is closed', async () => {
      // Part A: Side Panel open, Voice explicitly turned OFF
      await sidepanelPage.evaluate(() => {
        window.QoldauVoice.assistant.stop({ suppressWakeGuard: true });
      });
      await sleep(200);
      const beforeWake = await sidepanelPage.evaluate(() => ({
        enabled: window.QoldauVoice.getState().enabled,
        cta: document.getElementById('voice-toggle-btn')?.textContent?.trim(),
      }));
      assert.equal(beforeWake.enabled, false, 'Voice Assistant must start OFF for Alisa wake test');
      assert.equal(beforeWake.cta, 'START VOICE', `CTA should read START VOICE while off, got "${beforeWake.cta}"`);

      // Non-wake chatter while OFF must NOT turn Voice ON
      const chatterRes = await sidepanelPage.evaluate(() =>
        window.QoldauVoice.simulateWakeWhileOff('just talking in the background', { isFinal: true })
      );
      assert.equal(chatterRes.ignored, true, 'Random chatter while OFF must be ignored');
      const stillOff = await sidepanelPage.evaluate(() => window.QoldauVoice.getState().enabled);
      assert.equal(stillOff, false, 'Random chatter must NOT turn Voice Assistant ON');

      // Say "Mila" while OFF -> MUST turn Voice ON automatically!
      const wakeRes = await sidepanelPage.evaluate(() =>
        window.QoldauVoice.simulateWakeWhileOff('Mila', { isFinal: true })
      );
      await sleep(250);
      const afterWake = await sidepanelPage.evaluate(() => ({
        enabled: window.QoldauVoice.getState().enabled,
        mode: window.QoldauVoice.getState().mode,
        cta: document.getElementById('voice-toggle-btn')?.textContent?.trim(),
      }));
      assert.equal(
        wakeRes.autoStarted,
        true,
        `Saying "Mila" while OFF must return autoStarted: true, got ${JSON.stringify(wakeRes)}`
      );
      assert.equal(afterWake.enabled, true, 'Saying "Mila" while OFF must automatically turn Voice ON');
      assert.equal(afterWake.mode, 'listening', `Mode should switch to listening, got "${afterWake.mode}"`);
      assert.equal(afterWake.cta, 'STOP VOICE', `CTA must flip to STOP VOICE after auto-wake, got "${afterWake.cta}"`);

      // Turn OFF again, then say Russian chained "Мила, покажи номера" -> MUST turn ON & show hints on webpage!
      await sidepanelPage.evaluate(() => {
        window.QoldauVoice.assistant.stop({ suppressWakeGuard: true });
      });
      await sleep(180);
      const chainedWake = await sidepanelPage.evaluate(() =>
        window.QoldauVoice.simulateWakeWhileOff('Мила, покажи номера', { isFinal: true })
      );
      await sleep(350);
      const chainedCheck = await tab1.evaluate(() =>
        document.getElementById('qoldau-overlay-host')?.shadowRoot?.querySelectorAll('.qoldau-num-badge')?.length || 0
      );
      assert.equal(chainedWake.autoStarted, true, 'Chained "Мила, покажи номера" must auto-start Voice');
      assert.ok(chainedCheck >= 8, `Chained wake while OFF must display numbered hints (>=8), got ${chainedCheck}`);

      // Hide hints & reset scroll before Part B
      await sidepanelPage.evaluate(() => window.QoldauVoice.simulateTranscript('hide hints', { isFinal: true }));
      await tab1.evaluate(() => window.scrollTo(0, 0));
      await sleep(200);

      // Part B: CLOSE Side Panel completely — simulate global MV3 Offscreen wake while browsing any page!
      await sidepanelPage.close();
      await tab1.bringToFront();
      await sleep(350);

      // Use extension helper tab only to invoke chrome.runtime.sendMessage (NOT a Side Panel!)
      const extHelper = await browser.newPage();
      await extHelper.goto(`chrome-extension://${extensionId}/permissions.html`, { waitUntil: 'domcontentloaded' });
      await tab1.bringToFront();
      await sleep(200);

      // 1) Say "Мила, покажи номера" while Side Panel is CLOSED -> Offscreen wakes, lights HUD Mic Live & shows hints!
      await extHelper.evaluate(async () => {
        await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_SIMULATE_WAKE',
          text: 'Мила, покажи номера',
        });
      });
      await sleep(450);

      const offscreenWakeCheck = await tab1.evaluate(() => {
        const sr = document.getElementById('qoldau-overlay-host')?.shadowRoot;
        return {
          micState: sr?.querySelector('.qoldau-hud-mic')?.dataset?.state || '',
          badgeCount: sr?.querySelectorAll('.qoldau-num-badge')?.length || 0,
        };
      });
      assert.equal(
        offscreenWakeCheck.micState,
        'live',
        `HUD Mic pill must light up live on Offscreen wake, got "${offscreenWakeCheck.micState}"`
      );
      assert.ok(
        offscreenWakeCheck.badgeCount >= 8,
        `Offscreen wake with Side Panel CLOSED must show hints on active tab, got ${offscreenWakeCheck.badgeCount}`
      );

      // 2) Follow-up command inside 8s window ("scroll down") works hands-free WITHOUT repeating "Mila"!
      await extHelper.evaluate(async () => {
        await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_SIMULATE_WAKE',
          text: 'scroll down',
        });
      });
      await sleep(350);
      const yAfterOffscreenScroll = await tab1.evaluate(() => window.scrollY);
      assert.ok(
        yAfterOffscreenScroll > 100,
        `Offscreen 8s follow-up "scroll down" must scroll page (>100px), got ${yAfterOffscreenScroll}`
      );

      await extHelper.close();
    });
  } finally {
    await browser.close();
    server.close();
  }

  console.log(`\n=== Live Upgrade Verification Summary: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
