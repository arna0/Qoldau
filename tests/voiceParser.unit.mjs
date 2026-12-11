import assert from 'node:assert/strict';
import {
  extractWakeWord,
  parseSpokenNumber,
  parseVoiceCommand,
} from '../src/sidepanel/voiceParser.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}: ${err.message}`);
  }
}

console.log('\n=== Qoldau Voice Parser — Deterministic Unit Tests (EN / RU / KK) ===\n');

test('Wake-word detection for EN, RU, and KK primary wake words', () => {
  assert.equal(extractWakeWord('Mila').matched, true);
  assert.equal(extractWakeWord('Assistant').matched, true);
  assert.equal(extractWakeWord('Мила').matched, true);
  assert.equal(extractWakeWord('Көмек').matched, true);
  assert.equal(extractWakeWord('hello random sentence').matched, false);
});

test('Chained wake-word extraction ("Mila, click three")', () => {
  const wake = extractWakeWord('Mila, click three');
  assert.equal(wake.matched, true);
  assert.equal(wake.wakeWord, 'mila');
  assert.equal(wake.remainder, 'click three');
  assert.deepEqual(parseVoiceCommand(wake.remainder), {
    type: 'CLICK_NUMBER',
    number: 3,
    raw: 'click three',
  });
});

test('Chained RU & KK wake-word commands', () => {
  const ru = extractWakeWord('Мила, покажи номера');
  assert.equal(ru.matched, true);
  assert.equal(parseVoiceCommand(ru.remainder)?.type, 'SHOW_NUMBERS');

  const kk = extractWakeWord('Көмек, екіні бас');
  assert.equal(kk.matched, true);
  assert.deepEqual(parseVoiceCommand(kk.remainder), {
    type: 'CLICK_NUMBER',
    number: 2,
    raw: 'екіні бас',
  });
});

test('Spoken numbers: digits & words across EN, RU, KK', () => {
  assert.equal(parseSpokenNumber('one'), 1);
  assert.equal(parseSpokenNumber('two'), 2);
  assert.equal(parseSpokenNumber('three'), 3);
  assert.equal(parseSpokenNumber('twenty four'), 24);
  assert.equal(parseSpokenNumber('12'), 12);
  assert.equal(parseSpokenNumber('три'), 3);
  assert.equal(parseSpokenNumber('двадцать один'), 21);
  assert.equal(parseSpokenNumber('үш'), 3);
  assert.equal(parseSpokenNumber('он екі'), 12);
  assert.equal(parseSpokenNumber('жиырма бес'), 25);
});

test('Show/Hide numbers commands (EN / RU / KK)', () => {
  assert.equal(parseVoiceCommand('Show numbers')?.type, 'SHOW_NUMBERS');
  assert.equal(parseVoiceCommand('Numbers')?.type, 'SHOW_NUMBERS');
  assert.equal(parseVoiceCommand('Hide numbers')?.type, 'HIDE_NUMBERS');
  assert.equal(parseVoiceCommand('скрой номера')?.type, 'HIDE_NUMBERS');
  assert.equal(parseVoiceCommand('нөмірлерді көрсет')?.type, 'SHOW_NUMBERS');
  assert.equal(parseVoiceCommand('нөмірлерді жасыр')?.type, 'HIDE_NUMBERS');
});

test('Click/Open/Bare number commands', () => {
  assert.equal(parseVoiceCommand('Click 4')?.number, 4);
  assert.equal(parseVoiceCommand('Open seven')?.number, 7);
  assert.equal(parseVoiceCommand('three')?.number, 3);
  assert.equal(parseVoiceCommand('нажми два')?.number, 2);
  assert.equal(parseVoiceCommand('үшті бас')?.number, 3);
});

test('Scroll & Back navigation commands', () => {
  assert.equal(parseVoiceCommand('Scroll down')?.direction, 'down');
  assert.equal(parseVoiceCommand('Scroll up')?.direction, 'up');
  assert.equal(parseVoiceCommand('листай вниз')?.direction, 'down');
  assert.equal(parseVoiceCommand('жоғары')?.direction, 'up');
  assert.equal(parseVoiceCommand('Back')?.type, 'NAV_BACK');
  assert.equal(parseVoiceCommand('назад')?.type, 'NAV_BACK');
  assert.equal(parseVoiceCommand('артқа')?.type, 'NAV_BACK');
});

test('Type & Search commands preserve dictated text', () => {
  assert.deepEqual(parseVoiceCommand('Type Hello World'), {
    type: 'TYPE_TEXT',
    text: 'Hello World',
    submit: false,
    raw: 'Type Hello World',
  });
  assert.deepEqual(parseVoiceCommand('Search cartoons for kids'), {
    type: 'TYPE_TEXT',
    text: 'cartoons for kids',
    submit: true,
    raw: 'Search cartoons for kids',
  });
  assert.deepEqual(parseVoiceCommand('найди сказки на казахском'), {
    type: 'TYPE_TEXT',
    text: 'сказки на казахском',
    submit: true,
    raw: 'найди сказки на казахском',
  });
});

test('Sleep / Stop returns SLEEP command', () => {
  assert.equal(parseVoiceCommand('Sleep')?.type, 'SLEEP');
  assert.equal(parseVoiceCommand('Stop')?.type, 'SLEEP');
  assert.equal(parseVoiceCommand('Стоп')?.type, 'SLEEP');
  assert.equal(parseVoiceCommand('Тоқта')?.type, 'SLEEP');
});

test('Extended navigation & calibration voice commands (EN / RU / KK)', () => {
  assert.equal(parseVoiceCommand('New tab')?.type, 'NAV_NEW_TAB');
  assert.equal(parseVoiceCommand('Жаңа бет')?.type, 'NAV_NEW_TAB');
  assert.equal(parseVoiceCommand('Close tab')?.type, 'NAV_CLOSE_TAB');
  assert.equal(parseVoiceCommand('Refresh')?.type, 'NAV_REFRESH');
  assert.equal(parseVoiceCommand('Обнови')?.type, 'NAV_REFRESH');
  assert.equal(parseVoiceCommand('Calibrate')?.type, 'START_CALIBRATION');
});

test('Natural speech alignment: polite fillers, "click number N" & ASR mishearings', () => {
  assert.equal(parseVoiceCommand('please show the numbers')?.type, 'SHOW_NUMBERS');
  assert.equal(parseVoiceCommand('click number 5')?.type, 'CLICK_NUMBER');
  assert.equal(parseVoiceCommand('click number 5')?.number, 5);
  assert.equal(parseVoiceCommand('quick 5')?.number, 5);
  assert.equal(parseVoiceCommand('clock 3')?.number, 3);
  assert.equal(parseVoiceCommand('жми 2')?.number, 2);
  assert.equal(parseVoiceCommand('тройка')?.number, 3);
  assert.equal(parseVoiceCommand('for', { numbersVisible: true })?.number, 4);
  assert.equal(parseVoiceCommand('tree', { numbersVisible: true })?.number, 3);
  assert.equal(parseVoiceCommand('number 3')?.type, 'CLICK_NUMBER');
  assert.equal(parseVoiceCommand('number 3')?.number, 3);
  assert.equal(parseVoiceCommand('press number two')?.number, 2);
  assert.equal(parseVoiceCommand('open number 12')?.number, 12);
  assert.equal(parseVoiceCommand('нажми номер 4')?.number, 4);
  assert.equal(parseVoiceCommand('click on button three')?.number, 3);
  assert.equal(parseVoiceCommand('click tree')?.number, 3);
  assert.equal(parseVoiceCommand('click to')?.number, 2);
  assert.equal(parseVoiceCommand('нажми пожалуйста на два')?.number, 2);
  assert.equal(extractWakeWord('Meela, scroll down please').matched, true);
  assert.equal(parseVoiceCommand(extractWakeWord('Meela, scroll down please').remainder)?.direction, 'down');
  assert.equal(extractWakeWord('Милла, покажи номера').matched, true);
});

test('Point-and-Speak Head Mouse + Voice click phrases (EN / RU / KK)', () => {
  for (const phrase of [
    'click on that',
    'click this',
    'press that button',
    'open this',
    'tap it',
    'click here',
    'нажми на это',
    'нажми сюда',
    'открой это',
    'осыны бас',
    'соны бас',
    'мынаны аш',
  ]) {
    assert.equal(
      parseVoiceCommand(phrase)?.type,
      'TRIGGER_MAGNET_CLICK',
      `Expected TRIGGER_MAGNET_CLICK for "${phrase}"`
    );
  }
  const chained = extractWakeWord('Mila, click on that');
  assert.equal(chained.matched, true);
  assert.equal(parseVoiceCommand(chained.remainder)?.type, 'TRIGGER_MAGNET_CLICK');
});

test('Compact accessibility whitelist: hints, pause, resume, scroll/cursor mode, help/SOS', () => {
  assert.equal(parseVoiceCommand('hints')?.type, 'SHOW_NUMBERS');
  assert.equal(parseVoiceCommand('show hints')?.type, 'SHOW_NUMBERS');
  assert.equal(parseVoiceCommand('hide hints')?.type, 'HIDE_NUMBERS');
  assert.equal(parseVoiceCommand('pause')?.type, 'PAUSE_TRACKING');
  assert.equal(parseVoiceCommand('resume')?.type, 'RESUME_TRACKING');
  assert.equal(parseVoiceCommand('scroll mode')?.mode, 'scroll');
  assert.equal(parseVoiceCommand('cursor mode')?.mode, 'cursor');
  assert.equal(parseVoiceCommand('help')?.type, 'TRIGGER_SOS');
  assert.equal(parseVoiceCommand('emergency')?.type, 'TRIGGER_SOS');
  assert.equal(parseVoiceCommand('помогите')?.type, 'TRIGGER_SOS');
  assert.equal(parseVoiceCommand('көмектесіңіз')?.type, 'TRIGGER_SOS');
});

test('Impaired-speech phonetic & Levenshtein fuzzy matching resolves slurred commands', () => {
  assert.equal(parseVoiceCommand('scrol don')?.direction, 'down');
  assert.equal(parseVoiceCommand('scrol ap')?.direction, 'up');
  assert.equal(parseVoiceCommand('hinds')?.type, 'SHOW_NUMBERS');
  assert.equal(parseVoiceCommand('pauze')?.type, 'PAUSE_TRACKING');
  assert.equal(parseVoiceCommand('resoom')?.type, 'RESUME_TRACKING');
  assert.equal(parseVoiceCommand('halp')?.type, 'TRIGGER_SOS');
  assert.equal(parseVoiceCommand('klik for')?.number, 4);
  assert.equal(parseVoiceCommand('random unrelated chatter'), null);
});

test('Always-On Alisa-style EN / RU / KZ wake-word variants & chained commands', () => {
  for (const phrase of ['окей мила', 'слушай мила', 'міла', 'myla', 'мела', 'hey milla', 'сәлем мила']) {
    const w = extractWakeWord(phrase);
    assert.equal(w.matched, true, `Expected wake match for "${phrase}"`);
  }
  const ruChain = extractWakeWord('Слушай Мила, покажи номера');
  assert.equal(ruChain.matched, true);
  assert.equal(parseVoiceCommand(ruChain.remainder)?.type, 'SHOW_NUMBERS');

  const kzChain = extractWakeWord('Сәлем Мила, төмен түс');
  assert.equal(kzChain.matched, true);
  assert.equal(parseVoiceCommand(kzChain.remainder)?.type, 'SCROLL');
});

console.log(`\n=== Unit Summary: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
