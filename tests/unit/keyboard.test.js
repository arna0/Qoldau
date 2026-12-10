// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OnScreenKeyboard } from '../../src/content/keyboard.js';
import {
  createWordMemory,
  currentWord,
  matchCase,
  shouldAutoCapitalize,
  suggestWords,
  KEYBOARD_LAYOUTS,
} from '../../src/shared/wordSuggest.js';
import { parseVoiceCommand } from '../../src/sidepanel/voiceParser.js';

describe('word suggestions', () => {
  it('finds the word before the caret', () => {
    expect(currentWord('hello wor')).toEqual({ prefix: 'wor', start: 6 });
    expect(currentWord('hello ')).toEqual({ prefix: '', start: 6 });
    expect(currentWord('мама и па')).toEqual({ prefix: 'па', start: 7 });
  });

  it('suggests completions per language and keeps the typed case', () => {
    expect(suggestWords('mu', 'en-US')).toContain('music');
    expect(suggestWords('мул', 'ru-RU')).toEqual(['мультики', 'мультфильм']);
    expect(suggestWords('ойы', 'kk-KZ')).toEqual(['ойын', 'ойындар']);
    expect(suggestWords('Шым', 'ru-RU')).toEqual(['Шымкент']);
    expect(matchCase('music', 'MU')).toBe('MUSIC');
    expect(suggestWords('', 'en-US')).toHaveLength(3);
  });

  it('puts words learned this session first and never suggests the exact prefix', () => {
    const mem = createWordMemory();
    mem.learn('Minecraft');
    mem.learn('Minecraft');
    mem.learn('ab'); // too short
    mem.learn('<script>'); // not a word
    expect(mem.words()).toEqual(['minecraft']);
    expect(suggestWords('mi', 'en-US', { learned: mem.words() })[0]).toBe('minecraft');
    expect(suggestWords('music', 'en-US')).not.toContain('music');
  });

  it('capitalizes at the start and after a sentence', () => {
    expect(shouldAutoCapitalize('')).toBe(true);
    expect(shouldAutoCapitalize('Hi. ')).toBe(true);
    expect(shouldAutoCapitalize('Hi ')).toBe(false);
  });

  it('has the Kazakh letters on the KZ layout', () => {
    expect(KEYBOARD_LAYOUTS['kk-KZ'].rows[0]).toBe('әіңғүұқөһ');
  });
});

describe('voice commands for the keyboard', () => {
  it.each([
    ['keyboard', 'show'],
    ['open keyboard', 'show'],
    ['клавиатура', 'show'],
    ['открой клавиатуру', 'show'],
    ['пернетақта', 'show'],
    ['close keyboard', 'hide'],
    ['закрой клавиатуру', 'hide'],
    ['пернетақтаны жап', 'hide'],
  ])('"%s" -> %s', (phrase, action) => {
    expect(parseVoiceCommand(phrase)).toMatchObject({ type: 'KEYBOARD', action });
  });

  it('does not steal "hide numbers"', () => {
    expect(parseVoiceCommand('hide numbers')?.type).toBe('HIDE_NUMBERS');
  });
});

describe('OnScreenKeyboard', () => {
  let root;
  let input;
  let kb;
  let words;

  const press = (selector) => kb.activate(root.querySelector(selector));
  const key = (ch) => [...root.querySelectorAll('[data-char]')].find((k) => k.dataset.char.toLowerCase() === ch);

  beforeEach(() => {
    document.body.innerHTML = '<form><input id="q" /></form><div id="root"></div>';
    root = document.getElementById('root');
    input = document.getElementById('q');
    words = 0;
    kb = new OnScreenKeyboard(root, {
      getTarget: () => input,
      onSubmit: vi.fn(),
      onWord: () => (words += 1),
      getLang: () => 'ru-RU',
    });
  });

  it('opens in the page language with a capital first letter, then lower case', () => {
    kb.show();
    expect(kb.visible).toBe(true);
    expect(kb.lang).toBe('ru-RU');
    expect(key('м').textContent).toBe('М');
    kb.activate(key('м'));
    expect(input.value).toBe('М');
    expect(key('а').textContent).toBe('а');
    kb.activate(key('а'));
    expect(input.value).toBe('Ма');
  });

  it('fires input events, deletes with backspace and completes words', () => {
    kb.show('en-US');
    const onInput = vi.fn();
    input.addEventListener('input', onInput);
    for (const ch of 'mus') kb.activate(key(ch));
    expect(input.value).toBe('Mus');
    press('[data-action="backspace"]');
    expect(input.value).toBe('Mu');
    const chip = root.querySelector('.qoldau-kb-chip');
    expect(chip.dataset.word).toBe('Music');
    kb.activate(chip);
    expect(input.value).toBe('Music ');
    expect(words).toBe(1);
    expect(onInput).toHaveBeenCalledTimes(5);
  });

  it('inserts at the caret, switches language and symbols, and submits on Enter', () => {
    kb.show('en-US');
    input.value = 'ac';
    input.setSelectionRange(1, 1);
    kb.activate(key('b'));
    expect(input.value).toBe('abc');
    press('[data-action="lang"]');
    expect(kb.lang).toBe('ru-RU');
    press('[data-action="lang"]');
    expect(kb.lang).toBe('kk-KZ');
    expect(key('ә')).toBeTruthy();
    press('[data-action="symbols"]');
    expect(key('7')).toBeTruthy();
    press('[data-action="enter"]');
    expect(kb.onSubmit).toHaveBeenCalledWith(input);
  });

  it('ignores untrusted (page-forged) clicks but exposes keys as pointer targets', () => {
    kb.show('en-US');
    key('q').click();
    expect(input.value).toBe('');
    expect(kb.targets().length).toBeGreaterThan(30);
    expect(kb.owns(key('q'))).toBe(true);
    expect(kb.owns(input)).toBe(false);
    press('[data-action="close"]');
    expect(kb.visible).toBe(false);
    expect(kb.targets()).toEqual([]);
  });

  it('reports a missing field instead of typing', () => {
    root.replaceChildren();
    kb = new OnScreenKeyboard(root, { getTarget: () => null, getLang: () => 'en-US' });
    kb.show();
    expect(kb.activate(key('q'))).toEqual({ ok: false, error: 'NO_FIELD' });
    expect(root.querySelector('.qoldau-kb-hint').textContent).toMatch(/text field/);
  });
});

describe('OnScreenKeyboard shift', () => {
  it('one tap gives one capital, two taps lock caps, three taps turn it off', () => {
    document.body.innerHTML = '<input id="q" value="hi " /><div id="root"></div>';
    const input = document.getElementById('q');
    const root = document.getElementById('root');
    const kb = new OnScreenKeyboard(root, { getTarget: () => input, getLang: () => 'en-US' });
    kb.show();
    const key = (ch) => root.querySelector(`[data-char="${ch}"]`);
    const shift = () => kb.activate(root.querySelector('[data-action="shift"]'));
    shift();
    kb.activate(key('a'));
    kb.activate(key('b'));
    expect(input.value).toBe('hi Ab');
    shift();
    shift();
    kb.activate(key('c'));
    kb.activate(key('d'));
    expect(input.value).toBe('hi AbCD');
    shift();
    kb.activate(key('e'));
    expect(input.value).toBe('hi AbCDe');
  });
});
