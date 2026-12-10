// Deterministic Multilingual Voice Command & Wake-Word Parser (EN / RU / KK)
// Designed for real-world Chrome Web Speech API transcripts:
// - Tolerates polite filler words ("please", "the", "on", "button", "пожалуйста", "на")
// - Tolerates common ASR mishearings ("milla", "meela", "miller", "милла", "мило", "tree"/"free" -> 3)
// - Supports wake-word chaining ("Mila, click three") and direct command mode

export const WAKE_WORDS = [
  'hey mila',
  'ok mila',
  'hi mila',
  'mila',
  'milla',
  'meela',
  'miller',
  'эй мила',
  'привет мила',
  'сәлем мила',
  'мила',
  'милла',
  'мило',
  'мыла',
  'assistant',
  'hey assistant',
  'ассистент',
  'помощник',
  'көмекші',
  'көмек',
  'комек',
];

const SINGLE_NUMBER_WORDS = {
  // English
  one: 1,
  first: 1,
  won: 1,
  two: 2,
  second: 2,
  three: 3,
  third: 3,
  four: 4,
  fourth: 4,
  five: 5,
  fifth: 5,
  six: 6,
  sixth: 6,
  seven: 7,
  seventh: 7,
  eight: 8,
  eighth: 8,
  nine: 9,
  ninth: 9,
  ten: 10,
  tenth: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,

  // Russian
  раз: 1,
  единица: 1,
  один: 1,
  одна: 1,
  одну: 1,
  первый: 1,
  первую: 1,
  первое: 1,
  два: 2,
  две: 2,
  двойка: 2,
  второй: 2,
  вторую: 2,
  три: 3,
  тройка: 3,
  третий: 3,
  третью: 3,
  четыре: 4,
  четверка: 4,
  четвёрка: 4,
  четвертый: 4,
  четвёртый: 4,
  четвертую: 4,
  четвёртую: 4,
  пять: 5,
  пятерка: 5,
  пятёрка: 5,
  пятый: 5,
  пятую: 5,
  шесть: 6,
  шестерка: 6,
  шестёрка: 6,
  шестой: 6,
  шестую: 6,
  семь: 7,
  семерка: 7,
  семёрка: 7,
  седьмой: 7,
  седьмую: 7,
  восемь: 8,
  восьмерка: 8,
  восьмёрка: 8,
  восьмой: 8,
  восьмую: 8,
  девять: 9,
  девятка: 9,
  девятый: 9,
  девятую: 9,
  десять: 10,
  десятка: 10,
  десятый: 10,
  десятую: 10,
  одиннадцать: 11,
  двенадцать: 12,
  тринадцать: 13,
  четырнадцать: 14,
  пятнадцать: 15,
  шестнадцать: 16,
  семнадцать: 17,
  восемнадцать: 18,
  девятнадцать: 19,

  // Kazakh (base, ordinal, accusative)
  бір: 1,
  бірді: 1,
  бірінші: 1,
  екі: 2,
  екіні: 2,
  екінші: 2,
  үш: 3,
  үшті: 3,
  үшінші: 3,
  төрт: 4,
  төртті: 4,
  төртінші: 4,
  бес: 5,
  бесті: 5,
  бесінші: 5,
  алты: 6,
  алтыны: 6,
  алтыншы: 6,
  жеті: 7,
  жетіні: 7,
  жетінші: 7,
  сегіз: 8,
  сегізді: 8,
  сегізінші: 8,
  тоғыз: 9,
  тоғызды: 9,
  тоғызыншы: 9,
  он: 10,
  онды: 10,
  оныншы: 10,
};

const TENS_WORDS = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  двадцать: 20,
  тридцать: 30,
  сорок: 40,
  пятьдесят: 50,
  шестьдесят: 60,
  семьдесят: 70,
  восемьдесят: 80,
  девяносто: 90,
  жиырма: 20,
  отыз: 30,
  қырық: 40,
  елу: 50,
  алпыс: 60,
  жетпіс: 70,
  сексен: 80,
  тоқсан: 90,
};

// Contextual ASR homophones accepted after click/open/number verbs
const CONTEXTUAL_HOMOPHONES = {
  to: 2,
  too: 2,
  tu: 2,
  tree: 3,
  free: 3,
  for: 4,
  fore: 4,
  sex: 6,
  ate: 8,
  nein: 9,
  tin: 10,
};

const FILLER_REGEX =
  /(?:^|\s)(?:please|can you|could you|the|a|an|on|button|item|element|link|пожалуйста|мне|на|кнопку|элемент|өтінемін)(?=\s|$)/gi;

export function normalizeSpeechText(raw = '') {
  return String(raw)
    .toLowerCase()
    .replace(/[.,!?;:«»"'()[\]{}\-–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripFillers(normalized) {
  return normalized.replace(FILLER_REGEX, ' ').replace(/\s+/g, ' ').trim();
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function extractWakeWord(rawTranscript) {
  const normalized = normalizeSpeechText(rawTranscript);
  if (!normalized) {
    return { matched: false, wakeWord: null, remainder: '' };
  }

  for (const wake of WAKE_WORDS) {
    const pattern = new RegExp(`(?:^|\\s)(${escapeRegExp(wake)})(?=\\s|$)`, 'i');
    const match = pattern.exec(normalized);
    if (match) {
      const afterIndex = match.index + match[0].length;
      const remainder = normalized.slice(afterIndex).trim();
      return {
        matched: true,
        wakeWord: match[1],
        remainder,
      };
    }
  }

  return { matched: false, wakeWord: null, remainder: normalized };
}

export function parseSpokenNumber(rawFragment, { allowHomophones = false } = {}) {
  const clean = normalizeSpeechText(rawFragment).replace(/[#№]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return null;

  const digitMatch = clean.match(/\b(\d{1,3})(?:st|nd|rd|th)?\b/i);
  if (digitMatch) {
    const val = Number(digitMatch[1]);
    return val >= 1 ? val : null;
  }

  const tokens = clean.split(' ').filter(Boolean);

  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    const next = tokens[i + 1];

    if (t === 'он' && next && SINGLE_NUMBER_WORDS[next] && SINGLE_NUMBER_WORDS[next] < 10) {
      return 10 + SINGLE_NUMBER_WORDS[next];
    }

    if (TENS_WORDS[t]) {
      const tens = TENS_WORDS[t];
      const ones = next ? SINGLE_NUMBER_WORDS[next] || 0 : 0;
      if (ones > 0 && ones < 10) {
        return tens + ones;
      }
      return tens;
    }

    if (SINGLE_NUMBER_WORDS[t]) {
      return SINGLE_NUMBER_WORDS[t];
    }

    if (allowHomophones && CONTEXTUAL_HOMOPHONES[t]) {
      return CONTEXTUAL_HOMOPHONES[t];
    }
  }

  return null;
}

export function isCriticalCancelPhrase(rawText) {
  const text = normalizeSpeechText(rawText);
  if (!text) return false;
  return /(?:^|\s)(cancel|i am okay|im okay|i m okay|okay|ok|im fine|i am fine|stop|отмена|всё хорошо|все хорошо|я в порядке|стоп|тоқта|жақсымын|бәрі жақсы|болды)(?=\s|$)/i.test(
    text
  );
}

// =========================================================================
// Impaired-Speech Phonetic & Levenshtein Fuzzy Matching Engine
// Prioritizes a compact, phonetically distinct command whitelist so slow or
// slurred speech resolves reliably without false triggers.
// =========================================================================

export const COMMAND_WHITELIST = Object.freeze([
  { phrase: 'scroll down', cmd: { type: 'SCROLL', direction: 'down' }, minSim: 0.72 },
  { phrase: 'scroll up', cmd: { type: 'SCROLL', direction: 'up' }, minSim: 0.72 },
  { phrase: 'hints', cmd: { type: 'SHOW_NUMBERS' }, minSim: 0.72 },
  { phrase: 'show hints', cmd: { type: 'SHOW_NUMBERS' }, minSim: 0.72 },
  { phrase: 'hide hints', cmd: { type: 'HIDE_NUMBERS' }, minSim: 0.72 },
  { phrase: 'back', cmd: { type: 'NAV_BACK' }, minSim: 0.75 },
  { phrase: 'stop', cmd: { type: 'SLEEP' }, minSim: 0.75 },
  { phrase: 'pause', cmd: { type: 'PAUSE_TRACKING' }, minSim: 0.72 },
  { phrase: 'pause tracking', cmd: { type: 'PAUSE_TRACKING' }, minSim: 0.72 },
  { phrase: 'resume', cmd: { type: 'RESUME_TRACKING' }, minSim: 0.72 },
  { phrase: 'resume tracking', cmd: { type: 'RESUME_TRACKING' }, minSim: 0.72 },
  { phrase: 'scroll mode', cmd: { type: 'SET_CONTROL_MODE', mode: 'scroll' }, minSim: 0.74 },
  { phrase: 'cursor mode', cmd: { type: 'SET_CONTROL_MODE', mode: 'cursor' }, minSim: 0.74 },
  { phrase: 'help', cmd: { type: 'TRIGGER_SOS' }, minSim: 0.75 },
  { phrase: 'help me', cmd: { type: 'TRIGGER_SOS' }, minSim: 0.74 },
  { phrase: 'emergency', cmd: { type: 'TRIGGER_SOS' }, minSim: 0.72 },
  { phrase: 'sos', cmd: { type: 'TRIGGER_SOS' }, minSim: 0.85 },
  { phrase: 'пауза', cmd: { type: 'PAUSE_TRACKING' }, minSim: 0.75 },
  { phrase: 'продолжи', cmd: { type: 'RESUME_TRACKING' }, minSim: 0.72 },
  { phrase: 'помогите', cmd: { type: 'TRIGGER_SOS' }, minSim: 0.72 },
  { phrase: 'көмектес', cmd: { type: 'TRIGGER_SOS' }, minSim: 0.72 },
]);

export function phoneticKey(raw = '') {
  const s = normalizeSpeechText(raw);
  if (!s) return '';
  return s
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/th/g, 't')
    .replace(/sh/g, 's')
    .replace(/ch/g, 'c')
    .replace(/oo/g, 'u')
    .replace(/ee/g, 'i')
    .replace(/[z]/g, 's')
    .replace(/[w]/g, 'v')
    .replace(/[q]/g, 'k')
    .replace(/ё/g, 'е')
    .replace(/([a-zа-яәғқңөұүһі])\1+/g, '$1')
    .replace(/([a-z]{3,})e\b/g, '$1')
    .trim();
}

export function levenshteinDistance(a, b) {
  const s1 = String(a || '');
  const s2 = String(b || '');
  if (s1 === s2) return 0;
  if (!s1.length) return s2.length;
  if (!s2.length) return s1.length;

  const prev = Array.from({ length: s2.length + 1 }, (_, i) => i);
  const curr = new Array(s2.length + 1);
  for (let i = 1; i <= s1.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= s2.length; j += 1) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= s2.length; j += 1) prev[j] = curr[j];
  }
  return prev[s2.length];
}

export function computeCommandSimilarity(spoken, target) {
  const a = normalizeSpeechText(spoken);
  const b = normalizeSpeechText(target);
  if (!a || !b) return 0;
  if (a === b) return 1;

  const maxLen = Math.max(a.length, b.length);
  const rawSim = 1 - levenshteinDistance(a, b) / maxLen;

  const pa = phoneticKey(a);
  const pb = phoneticKey(b);
  const pMax = Math.max(1, pa.length, pb.length);
  const phonSim = pa === pb ? 0.96 : 1 - levenshteinDistance(pa, pb) / pMax;

  return Math.max(rawSim, phonSim);
}

function fuzzyMatchWhitelistCommand(text, originalTrimmed) {
  const tokens = text.split(' ').filter(Boolean);
  if (tokens.length === 0 || tokens.length > 3) return null;

  // Fuzzy "clik/klik/hint + [number]" for impaired speech
  if (tokens.length === 2) {
    const verbSim = Math.max(
      computeCommandSimilarity(tokens[0], 'click'),
      computeCommandSimilarity(tokens[0], 'open'),
      computeCommandSimilarity(tokens[0], 'hint'),
      computeCommandSimilarity(tokens[0], 'press')
    );
    if (verbSim >= 0.72) {
      const num = parseSpokenNumber(tokens[1], { allowHomophones: true });
      if (num !== null) {
        return {
          type: 'CLICK_NUMBER',
          number: num,
          raw: originalTrimmed,
          fuzzy: true,
          similarity: Number(verbSim.toFixed(2)),
        };
      }
    }
  }

  let bestEntry = null;
  let bestSim = 0;
  for (const entry of COMMAND_WHITELIST) {
    const sim = computeCommandSimilarity(text, entry.phrase);
    if (sim >= entry.minSim && sim > bestSim) {
      bestSim = sim;
      bestEntry = entry;
    }
  }

  if (bestEntry) {
    return {
      ...bestEntry.cmd,
      raw: originalTrimmed,
      fuzzy: true,
      similarity: Number(bestSim.toFixed(2)),
    };
  }
  return null;
}

/**
 * Deterministically maps natural spoken phrases (EN / RU / KK) into structured actions.
 * Handles polite fillers and real Chrome ASR variations gracefully.
 */
export function parseVoiceCommand(rawText, { numbersVisible = false } = {}) {
  const originalTrimmed = String(rawText || '').trim();
  const normalized = normalizeSpeechText(rawText);
  const text = stripFillers(normalized);
  if (!text) return null;

  // 1. Dictate / Search first so payloads like "type scroll down" aren't misrouted
  const searchMatch = originalTrimmed.match(
    /^(?:please\s+)?(?:search(?:\s+for)?|find|google|найди|поиск|поищи|ізде)\s+(.+)$/i
  );
  if (searchMatch && searchMatch[1].trim()) {
    return {
      type: 'TYPE_TEXT',
      text: searchMatch[1].trim(),
      submit: true,
      raw: originalTrimmed,
    };
  }

  const typeMatch = originalTrimmed.match(
    /^(?:please\s+)?(?:type|dictate|write|enter|input|напечатай|напиши|введи|жаз|тер)\s+(.+)$/i
  );
  if (typeMatch && typeMatch[1].trim()) {
    return {
      type: 'TYPE_TEXT',
      text: typeMatch[1].trim(),
      submit: false,
      raw: originalTrimmed,
    };
  }

  // 1b. Emergency SOS Distress Phrase (EN / RU / KZ) — always checked before navigation
  if (
    /^(help|help me|emergency|sos|call help|i need help|помогите|помощь|срочно|экстренно|көмек керек|көмектесіңіз|көмектес)$/.test(
      text
    )
  ) {
    return { type: 'TRIGGER_SOS', raw: originalTrimmed };
  }

  // 1c. Explicit Pause / Resume Tracking & Control Mode Switches (Anti-Fatigue)
  if (/^(pause|pause tracking|pause head|rest mode|пауза|приостанови|кідірт|тоқтата тұр)$/.test(text)) {
    return { type: 'PAUSE_TRACKING', raw: originalTrimmed };
  }
  if (/^(resume|resume tracking|continue tracking|unpause|продолжи|возобнови|жалғастыр)$/.test(text)) {
    return { type: 'RESUME_TRACKING', raw: originalTrimmed };
  }
  if (/^(scroll mode|auto scroll|auto scroll mode|режим прокрутки|айналдыру режимі)$/.test(text)) {
    return { type: 'SET_CONTROL_MODE', mode: 'scroll', raw: originalTrimmed };
  }
  if (/^(cursor mode|pointer mode|режим курсора|курсор режимі)$/.test(text)) {
    return { type: 'SET_CONTROL_MODE', mode: 'cursor', raw: originalTrimmed };
  }

  // 2. Sleep / Stop
  if (
    /(?:^|\s)(sleep|go to sleep|stop listening|stop|cancel|standby|спи|стоп|хватит|отмена|выключись|ұйықта|тоқта|болды)(?=\s|$)/.test(
      text
    ) &&
    text.split(' ').length <= 3
  ) {
    return { type: 'SLEEP', raw: originalTrimmed };
  }

  // 2b. On-screen keyboard ("keyboard", "закрой клавиатуру", "пернетақтаны жап")
  const kbWord = '(?:keyboard|key board|клавиатур[аыуе]?|пернетақта(?:ны)?)';
  if (
    new RegExp(
      `(?:^|\\s)(?:close|hide|remove|закрой|закрыть|убери|скрой|спрячь|жап|жасыр)\\s+${kbWord}(?=\\s|$)|(?:^|\\s)${kbWord}\\s+(?:off|close|жап|жасыр)(?=\\s|$)`
    ).test(text)
  ) {
    return { type: 'KEYBOARD', action: 'hide', raw: originalTrimmed };
  }
  if (new RegExp(`(?:^|\\s)${kbWord}(?=\\s|$)`).test(text) && text.split(' ').length <= 4) {
    return { type: 'KEYBOARD', action: 'show', raw: originalTrimmed };
  }

  // 2c. AAC phrase board ("talk board", "доска фраз", "сөз тақтасы")
  const boardWord =
    '(?:talk board|phrase board|communication board|phrases|доск[аиу] фраз|доск[аиу] общения|фразы|карточки|сөз тақтасы(?:н)?|тіркестер(?:ді)?)';
  if (
    new RegExp(
      `(?:^|\\s)(?:close|hide|remove|закрой|закрыть|убери|скрой|спрячь|жап|жасыр)\\s+${boardWord}(?=\\s|$)|(?:^|\\s)${boardWord}\\s+(?:off|close|жап|жасыр)(?=\\s|$)`
    ).test(text)
  ) {
    return { type: 'AAC_BOARD', action: 'hide', raw: originalTrimmed };
  }
  if (new RegExp(`(?:^|\\s)${boardWord}(?=\\s|$)`).test(text) && text.split(' ').length <= 4) {
    return { type: 'AAC_BOARD', action: 'show', raw: originalTrimmed };
  }

  // 3. Explicit Click / Open [number] BEFORE Show Numbers so "click number 5" or "number 3" never triggers SHOW_NUMBERS!
  const clickPrefixMatch = text.match(
    /(?:^|\s)(?:click|clicked|clique|clock|quick|clip|flick|kick|tick|open|press|select|choose|tap|pick|hit|push|go to|number|жми|нажми|нажать|нажимать|открой|открыть|клик|кликни|тыкни|выбери|выбрать|номер|бас|басып|аш|таңда)\s+(?:number\s+|номер\s+|нөмір\s+)?(.+)$/i
  );
  if (clickPrefixMatch) {
    const num = parseSpokenNumber(clickPrefixMatch[1], { allowHomophones: true });
    if (num !== null) {
      return { type: 'CLICK_NUMBER', number: num, raw: originalTrimmed };
    }
  }

  const clickSuffixMatch = text.match(/^(.+?)\s+(?:бас|аш|таңда|click|open)$/i);
  if (clickSuffixMatch) {
    const num = parseSpokenNumber(clickSuffixMatch[1], { allowHomophones: true });
    if (num !== null) {
      return { type: 'CLICK_NUMBER', number: num, raw: originalTrimmed };
    }
  }

  // 4. Hide numbers / hints (must check before Show numbers / hints)
  if (
    /(?:^|\s)(hide numbers?|hide hints?|clear numbers?|clear hints?|remove numbers?|numbers? off|hints? off|close numbers?|скрой номера|убери номера|спрячь номера|выключи номера|убери цифры|нөмірлерді жасыр|сандарды жасыр|жасыр)(?=\s|$)/.test(
      text
    )
  ) {
    return { type: 'HIDE_NUMBERS', raw: originalTrimmed };
  }

  // 5. Show numbers / hints (explicit show-phrase or standalone plural "numbers"/"hints", never hijacking "number 5")
  if (
    /(?:^|\s)(show numbers?|show hints?|shoo numbers?|show labels?|покажи номера|показать номера|покажи цифры|нөмірлерді көрсет|сандарды көрсет)(?=\s|$)/.test(
      text
    ) ||
    /^(numbers|hints|номера|цифры|нөмірлер|сандар)$/.test(text)
  ) {
    return { type: 'SHOW_NUMBERS', raw: originalTrimmed };
  }

  // 6. Scroll commands (flexible natural phrasing)
  if (/(?:^|\s)(scroll to top|scroll top|go to top|в самый верх|наверх|ең жоғары)(?=\s|$)/.test(text)) {
    return { type: 'SCROLL', direction: 'top', raw: originalTrimmed };
  }
  if (/(?:^|\s)(scroll to bottom|scroll bottom|go to bottom|в самый низ|ең төмен)(?=\s|$)/.test(text)) {
    return { type: 'SCROLL', direction: 'bottom', raw: originalTrimmed };
  }
  if (
    /(?:^|\s)(scroll down|go down|move down|page down|down|листай вниз|прокрути вниз|вниз|төмен|төмен түс|төмен сырғыт)(?=\s|$)/.test(
      text
    )
  ) {
    return { type: 'SCROLL', direction: 'down', raw: originalTrimmed };
  }
  if (
    /(?:^|\s)(scroll up|go up|move up|page up|up|листай вверх|прокрути вверх|вверх|жоғары|жоғары көтеріл|жоғары сырғыт)(?=\s|$)/.test(
      text
    )
  ) {
    return { type: 'SCROLL', direction: 'up', raw: originalTrimmed };
  }

  // 7. Browser Navigation & Calibration
  if (/(?:^|\s)(go back|back|previous page|назад|вернись|артқа|артқа қайт)(?=\s|$)/.test(text)) {
    return { type: 'NAV_BACK', raw: originalTrimmed };
  }
  if (/(?:^|\s)(new tab|open new tab|новая вкладка|открой вкладку|жаңа бет)(?=\s|$)/.test(text)) {
    return { type: 'NAV_NEW_TAB', raw: originalTrimmed };
  }
  if (/(?:^|\s)(close tab|закрой вкладку|бетті жап)(?=\s|$)/.test(text)) {
    return { type: 'NAV_CLOSE_TAB', raw: originalTrimmed };
  }
  if (/(?:^|\s)(refresh|reload|reload page|обнови|обновить|перезагрузи|жаңарт)(?=\s|$)/.test(text)) {
    return { type: 'NAV_REFRESH', raw: originalTrimmed };
  }
  if (/(?:^|\s)(calibrate|start calibration|калибровка|калибруй|калибрлеу)(?=\s|$)/.test(text)) {
    return { type: 'START_CALIBRATION', raw: originalTrimmed };
  }

  // 8. Bare number (e.g. "three", "3", "два", "екі")
  // When numbered badges are visible on screen, also accept common ASR homophones ("to"->2, "tree"->3, "for"->4)
  const tokens = text.split(' ').filter(Boolean);
  if (tokens.length <= 2) {
    const bareNum = parseSpokenNumber(text, { allowHomophones: Boolean(numbersVisible) });
    if (bareNum !== null) {
      return { type: 'CLICK_NUMBER', number: bareNum, raw: originalTrimmed };
    }
  }

  // 9. Point-and-Speak Head Mouse click trigger (EN / RU / KZ)
  // Remember stripFillers already removes "on", "the", "button", "item", "link", "please", "на", "кнопку", "пожалуйста", etc.
  if (
    /^(click|clicked|clique|clock|quick|press|tap|select|choose|hit|push|open)(\s+(it|this|that|here|there|one))?$/.test(
      text
    ) ||
    /^(нажми|нажать|жми|клик|кликни|тыкни|открой|открыть|выбери|выбрать)(\s+(это|то|сюда|туда|тут|здесь))?$/.test(
      text
    ) ||
    /^(бас|басып|аш|таңда)$/.test(text) ||
    /^(осыны|соны|мынаны|мұнда|осында)\s+(бас|басып|аш|таңда)$/.test(text)
  ) {
    return { type: 'TRIGGER_MAGNET_CLICK', raw: originalTrimmed };
  }

  // 10. Impaired-speech fuzzy & phonetic whitelist fallback (e.g., "scrol don", "hinds", "paws", "halp", "clik for")
  const fuzzy = fuzzyMatchWhitelistCommand(text, originalTrimmed);
  if (fuzzy) {
    return fuzzy;
  }

  return null;
}
