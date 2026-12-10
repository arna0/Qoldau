import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

globalThis.window = globalThis.window || globalThis;
const { CriticalModeController } = await import('../../src/sidepanel/criticalMode.js');

function make({ sendToTab } = {}) {
  const sent = [];
  const ctrl = new CriticalModeController({
    sendToTab: sendToTab || (async (msg) => sent.push(msg)),
    speakCalm: () => {},
    getLanguage: () => 'ru-RU',
  });
  ctrl.persistEventLog = async () => {};
  ctrl.sendWebhookNotification = async () => 'not_configured';
  ctrl.sendTelegramNotification = async () => 'not_configured';
  return { ctrl, sent };
}

describe('CriticalModeController check-in', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test('page overlay message uses the selected language', async () => {
    const { ctrl, sent } = make();
    await ctrl.enterCheckin({ durationMs: 6000 });
    expect(sent[0].message).toContain('Скажи Отмена');
    await ctrl.cancel('test', { announce: false });
  });

  test('cancelling while the overlay is being shown leaves no running timers', async () => {
    const pending = [];
    const { ctrl } = make({ sendToTab: () => new Promise((r) => pending.push(r)) });
    const entering = ctrl.enterCheckin({ durationMs: 6000 });
    const cancelling = ctrl.cancel('voice', { announce: false });
    pending.forEach((r) => r());
    await Promise.all([entering, cancelling]);
    expect(ctrl.phase).toBe('normal');
    expect(ctrl.checkinIntervalId).toBeNull();
    expect(ctrl.checkinTimeoutId).toBeNull();
    await vi.advanceTimersByTimeAsync(10000);
    expect(ctrl.phase).toBe('normal');
  });

  test('an unanswered check-in escalates to SOS after the countdown', async () => {
    const { ctrl } = make();
    await ctrl.enterCheckin({ durationMs: 6000 });
    await vi.advanceTimersByTimeAsync(6100);
    expect(ctrl.phase).toBe('sos');
  });
});
