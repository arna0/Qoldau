// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AacBoard } from '../../src/content/aacBoard.js';
import {
  AAC_CATEGORIES,
  AAC_MAX_CUSTOM,
  boardTiles,
  cleanBoard,
  formatCustomPhrases,
  parseCustomPhrases,
} from '../../src/shared/aacPhrases.js';
import { parseVoiceCommand } from '../../src/sidepanel/voiceParser.js';

describe('AAC phrases', () => {
  it('has every ready phrase in EN, RU and KZ', () => {
    for (const cat of AAC_CATEGORIES) {
      expect(cat.phrases).toHaveLength(8);
      for (const p of cat.phrases) {
        for (const lang of ['en-US', 'ru-RU', 'kk-KZ']) expect(p.text[lang], `${cat.id} ${lang}`).toBeTruthy();
      }
    }
    expect(boardTiles('needs', 'kk-KZ')[0]).toEqual({ emoji: '🥤', text: 'Су ішкім келеді' });
  });

  it('parses the family phrases: emoji first, trimmed, limited', () => {
    const parsed = parseCustomPhrases('🍕 Pizza, please\n\n  Grandma Aigul   \n❤️ Love you');
    expect(parsed).toEqual([
      { emoji: '🍕', text: 'Pizza, please' },
      { emoji: '💬', text: 'Grandma Aigul' },
      { emoji: '❤️', text: 'Love you' },
    ]);
    expect(formatCustomPhrases(parsed)).toBe('🍕 Pizza, please\n💬 Grandma Aigul\n❤️ Love you');
    const many = Array.from({ length: 40 }, (_, i) => `phrase ${i}`).join('\n');
    expect(parseCustomPhrases(many)).toHaveLength(AAC_MAX_CUSTOM);
    expect(parseCustomPhrases('x'.repeat(500))[0].text).toHaveLength(80);
  });

  it('cleans stored data', () => {
    expect(cleanBoard({ custom: [{ text: 'ok', emoji: '🙂' }, { text: '' }, null, { text: 5 }] })).toEqual({
      custom: [{ text: 'ok', emoji: '🙂' }],
    });
    expect(cleanBoard('garbage')).toEqual({ custom: [] });
  });

  it.each([
    ['talk board', 'show'],
    ['доска фраз', 'show'],
    ['сөз тақтасы', 'show'],
    ['закрой фразы', 'hide'],
    ['сөз тақтасын жап', 'hide'],
  ])('voice "%s" -> %s', (phrase, action) => {
    expect(parseVoiceCommand(phrase)).toMatchObject({ type: 'AAC_BOARD', action });
  });
});

describe('AacBoard', () => {
  let root;
  let board;
  let speak;

  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
    root = document.getElementById('root');
    speak = vi.fn(async () => {});
    board = new AacBoard(root, { getLang: () => 'ru-RU', speak });
  });

  it('shows the first category in the page language and speaks a tile', () => {
    board.show();
    expect(board.visible).toBe(true);
    const tile = root.querySelector('.qoldau-aac-tile');
    expect(tile.dataset.text).toBe('Я хочу пить');
    board.activate(tile);
    expect(speak).toHaveBeenCalledWith('Я хочу пить', 'ru-RU');
    expect(root.querySelector('.qoldau-aac-said').textContent).toBe('Я хочу пить');
    expect(tile.classList.contains('is-speaking')).toBe(true);
  });

  it('switches categories and language, and adds the custom tab only when there are phrases', () => {
    board.show('en-US');
    expect(root.querySelectorAll('.qoldau-aac-cat')).toHaveLength(4);
    board.activate(root.querySelector('[data-cat="answers"]'));
    expect(root.querySelector('.qoldau-aac-tile').dataset.text).toBe('Yes');
    board.activate(root.querySelector('[data-action="lang"]'));
    expect(board.lang).toBe('ru-RU');
    expect(root.querySelector('.qoldau-aac-tile').dataset.text).toBe('Да');
    board.setBoard({ custom: [{ emoji: '🍕', text: 'Пиццу, пожалуйста' }] });
    expect(root.querySelectorAll('.qoldau-aac-cat')).toHaveLength(5);
    board.activate(root.querySelector('[data-cat="custom"]'));
    expect(root.querySelector('.qoldau-aac-tile').dataset.text).toBe('Пиццу, пожалуйста');
    board.setBoard({ custom: [] });
    expect(board.category).toBe('needs');
  });

  it('ignores page-forged clicks and closes', () => {
    board.show();
    root.querySelector('.qoldau-aac-tile').click();
    expect(speak).not.toHaveBeenCalled();
    expect(board.targets().length).toBe(4 + 2 + 8);
    board.activate(root.querySelector('[data-action="close"]'));
    expect(board.visible).toBe(false);
  });
});
