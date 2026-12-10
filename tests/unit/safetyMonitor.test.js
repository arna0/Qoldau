import { test } from 'vitest';
import assert from 'node:assert/strict';
import { SafetyAnomalyMonitor } from '../../src/sidepanel/safetyMonitor.js';
import { isCriticalCancelPhrase } from '../../src/sidepanel/voiceParser.js';

const cal = { minX: 0.35, maxX: 0.65, minY: 0.35, maxY: 0.65 };

test('Trigger A: brief 2s disappearance does NOT trigger; 4+ seconds triggers TRIGGER_A', () => {
  const monitor = new SafetyAnomalyMonitor();
  assert.equal(monitor.evaluateFrame({ x: 0.5, y: 0.5 }, cal, 0).triggered, false);
  assert.equal(monitor.evaluateFrame(null, cal, 1000).triggered, false);
  assert.equal(monitor.evaluateFrame(null, cal, 3000).triggered, false); // only 2s
  const res = monitor.evaluateFrame(null, cal, 5100); // 4.1s missing
  assert.equal(res.triggered, true);
  assert.equal(res.triggerType, 'TRIGGER_A');
});

test('Trigger A: sudden drop below calibrated lower bound for 4+ seconds triggers TRIGGER_A', () => {
  const monitor = new SafetyAnomalyMonitor();
  assert.equal(monitor.evaluateFrame({ x: 0.5, y: 0.5 }, cal, 0).triggered, false);
  assert.equal(monitor.evaluateFrame({ x: 0.5, y: 0.85 }, cal, 1000).triggered, false);
  const res = monitor.evaluateFrame({ x: 0.5, y: 0.88 }, cal, 5200);
  assert.equal(res.triggered, true);
  assert.equal(res.triggerType, 'TRIGGER_A');
});

test('Trigger B: sustained 3+ seconds of erratic spikes followed by freeze triggers TRIGGER_B', () => {
  const monitor = new SafetyAnomalyMonitor();
  let t = 0;
  // 3.5 seconds of high-amplitude erratic spikes (jump > 0.14 every 350ms)
  for (let i = 0; i <= 10; i += 1) {
    const pos = i % 2 === 0 ? { x: 0.25, y: 0.4 } : { x: 0.75, y: 0.6 };
    const r = monitor.evaluateFrame(pos, cal, t);
    assert.equal(r.triggered, false);
    t += 350;
  }
  // Now prolonged freeze for 1.3s
  assert.equal(monitor.evaluateFrame({ x: 0.75, y: 0.6 }, cal, t).triggered, false);
  const res = monitor.evaluateFrame({ x: 0.752, y: 0.601 }, cal, t + 1300);
  assert.equal(res.triggered, true);
  assert.equal(res.triggerType, 'TRIGGER_B');
});

test('Normal deliberate browsing movement does NOT false-trigger', () => {
  const monitor = new SafetyAnomalyMonitor();
  for (let i = 0; i < 60; i += 1) {
    const x = 0.4 + (i % 20) * 0.01;
    const y = 0.45 + Math.sin(i / 5) * 0.05;
    const r = monitor.evaluateFrame({ x, y }, cal, i * 100);
    assert.equal(r.triggered, false);
  }
});

test('Phase 1 recovery: steady center look at screen auto-cancels check-in', () => {
  const monitor = new SafetyAnomalyMonitor();
  assert.equal(monitor.evaluateCheckinRecovery({ x: 0.5, y: 0.5 }, cal, 0).recovered, false);
  assert.equal(monitor.evaluateCheckinRecovery({ x: 0.51, y: 0.49 }, cal, 500).recovered, false);
  const rec = monitor.evaluateCheckinRecovery({ x: 0.5, y: 0.5 }, cal, 950);
  assert.equal(rec.recovered, true);
});

test('Voice cancel phrases work across EN, RU, and KK', () => {
  assert.equal(isCriticalCancelPhrase('Cancel'), true);
  assert.equal(isCriticalCancelPhrase("I'm okay"), true);
  assert.equal(isCriticalCancelPhrase('Отмена'), true);
  assert.equal(isCriticalCancelPhrase('Всё хорошо'), true);
  assert.equal(isCriticalCancelPhrase('Тоқта'), true);
  assert.equal(isCriticalCancelPhrase('Жақсымын'), true);
  assert.equal(isCriticalCancelPhrase('scroll down'), false);
});


test('SOS webhook URLs must be https (http only for localhost)', async () => {
  const { isAllowedWebhookUrl } = await import('../../src/sidepanel/criticalMode.js');
  assert.equal(isAllowedWebhookUrl('https://hooks.example.com/sos'), true);
  assert.equal(isAllowedWebhookUrl('http://127.0.0.1:8080/webhook'), true);
  assert.equal(isAllowedWebhookUrl('http://localhost/webhook'), true);
  assert.equal(isAllowedWebhookUrl('http://hooks.example.com/sos'), false);
  assert.equal(isAllowedWebhookUrl('https://user:pass@hooks.example.com/'), false);
  assert.equal(isAllowedWebhookUrl('javascript:alert(1)'), false);
  assert.equal(isAllowedWebhookUrl(''), false);
});
