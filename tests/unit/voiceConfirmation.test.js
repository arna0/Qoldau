import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

globalThis.window = globalThis.window || {};
const { JarvisVoiceAssistant } = await import('../../src/sidepanel/voiceAssistant.js');

function makeAssistant({ verdict }) {
  const onCommand = vi.fn(async () => ({ ok: true }));
  const changes = [];
  const va = new JarvisVoiceAssistant({
    onCommand,
    assessCommand: async () => verdict,
    onConfirmationChange: (c) => changes.push(c),
  });
  va.voiceRepliesEnabled = false;
  va.directMode = true;
  va.playEarcon = () => {};
  return { va, onCommand, changes };
}

const risky = { requiresConfirmation: true, reason: 'unrequested_site', summary: 'Open evil.example' };
const cmd = { type: 'OPEN_URL', url: 'https://evil.example', viaAI: true, raw: 'summarize' };

describe('AI confirmation gate in the voice assistant', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test('safe AI command runs without asking', async () => {
    const { va, onCommand, changes } = makeAssistant({ verdict: { requiresConfirmation: false } });
    const res = await va.executeParsedCommand(cmd);
    expect(res.executed).toBe(true);
    expect(onCommand).toHaveBeenCalledOnce();
    expect(changes).toHaveLength(0);
  });

  test('risky command waits and runs after a spoken "yes"', async () => {
    const { va, onCommand, changes } = makeAssistant({ verdict: risky });
    const pending = va.executeParsedCommand(cmd);
    await vi.waitFor(() => expect(va.pendingConfirmation).not.toBeNull());
    expect(changes[0]).toMatchObject({ pending: true, summary: 'Open evil.example' });
    expect(onCommand).not.toHaveBeenCalled();
    await va.handleTranscript('да', { isFinal: true });
    const res = await pending;
    expect(res.executed).toBe(true);
    expect(onCommand).toHaveBeenCalledOnce();
  });

  test('unclear speech never approves; "no" cancels', async () => {
    const { va, onCommand } = makeAssistant({ verdict: risky });
    const pending = va.executeParsedCommand(cmd);
    await vi.waitFor(() => expect(va.pendingConfirmation).not.toBeNull());
    const unclear = await va.handleTranscript('hmm maybe', { isFinal: true });
    expect(unclear.reason).toBe('confirmation_unclear');
    expect(va.pendingConfirmation).not.toBeNull();
    await va.handleTranscript('no', { isFinal: true });
    expect((await pending).cancelled).toBe(true);
    expect(onCommand).not.toHaveBeenCalled();
  });

  test('silence times out as "no"', async () => {
    const { va, onCommand } = makeAssistant({ verdict: risky });
    const pending = va.executeParsedCommand(cmd);
    await vi.waitFor(() => expect(va.pendingConfirmation).not.toBeNull());
    await vi.advanceTimersByTimeAsync(21000);
    expect((await pending).cancelled).toBe(true);
    expect(onCommand).not.toHaveBeenCalled();
  });

  test('a failing safety check fails closed (asks the user)', async () => {
    const { va, onCommand } = makeAssistant({ verdict: null });
    va.assessCommand = async () => {
      throw new Error('tab gone');
    };
    const pending = va.executeParsedCommand(cmd);
    await vi.waitFor(() => expect(va.pendingConfirmation).not.toBeNull());
    va.resolveConfirmation(false, 'button');
    expect((await pending).cancelled).toBe(true);
    expect(onCommand).not.toHaveBeenCalled();
  });
});

describe('spoken feedback prompts', () => {
  test('scroll prompts name the right direction in every language', async () => {
    const { SUPPORTED_LANGUAGES } = await import('../../src/sidepanel/voiceAssistant.js');
    expect(SUPPORTED_LANGUAGES['ru-RU'].prompts.scrolled('top')).toBe('Наверх');
    expect(SUPPORTED_LANGUAGES['ru-RU'].prompts.scrolled('bottom')).toBe('В конец');
    expect(SUPPORTED_LANGUAGES['kk-KZ'].prompts.scrolled('top')).toBe('Басына');
    expect(SUPPORTED_LANGUAGES['en-US'].prompts.scrolled('down')).toBe('Scrolling down');
    for (const lang of Object.values(SUPPORTED_LANGUAGES)) {
      expect(typeof lang.prompts.pressed).toBe('string');
      expect(typeof lang.prompts.confirm('x')).toBe('string');
    }
  });
});
