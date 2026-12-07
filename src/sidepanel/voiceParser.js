// Deterministic Multilingual Voice Command & Wake-Word Parser (EN / RU / KK)
// Zero LLM dependency, sub-millisecond execution, handles digits & spoken numbers,
// wake-word detection, and chained commands like "Jarvis, click three".

export const WAKE_WORDS = [
  'hey jarvis',
  'ok jarvis',
  'jarvis',
  'assistant',
  'джарвис',
  'эй джарвис',
  'ассистент',
  'көмекші',
  'көмек',
  'комек',
];

const SINGLE_NUMBER_WORDS = {
  // English (plus common ASR homophones for short numbers)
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
  один: 1,
  одна: 1,
  одну: 1,
  первый: 1,
  первую: 1,
  первое: 1,
  два: 2,
  две: 2,
  второй: 2,
  вторую: 2,
  три: 3,
  третий: 3,
  третью: 3,
  четыре: 4,
  четвертый: 4,
  четвёртый: 4,
  пять: 5,
  пятый: 5,
  шесть: 6,
  шестой: 6,
  семь: 7,
  седьмой: 7,
  восемь: 8,
  восьмой: 8,
  девять: 9,
  девятый: 9,
  десять: 10,
  десятый: 10,
  одиннадцать: 11,
  двенадцать: 12,
  тринадцать: 13,
  четырнадцать: 14,
  пятнадцать: 15,
  шестнадцать: 16,
  семнадцать: 17,
  восемнадцать: 18,
  девятнадцать: 19,

  // Kazakh (base, ordinal, and common accusative forms)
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

// Contextual homophones allowed ONLY right after click/open/number verbs
const CONTEXTUAL_HOMOPHONES = {
  to: 2,
  too: 2,
  tree: 3,
  for: 4,
  ate: 8,
};

export function normalizeSpeechText(raw = '') {
  return String(raw)
    .toLowerCase()
    .replace(/[.,!?;:«»"'()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Checks whether a transcript contains a wake-word and extracts any chained command
 * spoken right after it (e.g., "Jarvis, click three" -> remainder: "click three").
 */
export function extractWakeWord(rawTranscript) {
  const normalized = normalizeSpeechText(rawTranscript);
  if (!normalized) {
    return { matched: false, wakeWord: null, remainder: '' };
  }

  for (const wake of WAKE_WORDS) {
    // Word-boundary safe match for Latin + Cyrillic/Kazakh characters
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

/**
 * Parses a positive integer (1..99) from digits or EN/RU/KK spoken words.
 */
export function parseSpokenNumber(rawFragment, { allowHomophones = false } = {}) {
  const clean = normalizeSpeechText(rawFragment).replace(/#/g, '');
  if (!clean) return null;

  // 1. Direct digits (e.g., "3", "12", "number 5")
  const digitMatch = clean.match(/\b(\d{1,3})\b/);
  if (digitMatch) {
    const val = Number(digitMatch[1]);
    return val >= 1 ? val : null;
  }

  const tokens = clean.split(' ').filter(Boolean);

  // 2. Kazakh compound teens: "он бір" -> 11, "он екі" -> 12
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

/**
 * Checks if transcript is a calm cancel / "I'm okay" phrase during Critical Mode Phase 1.
 */
export function isCriticalCancelPhrase(rawText) {
  const text = normalizeSpeechText(rawText);
  if (!text) return false;
  return /(?:^|\s)(cancel|i am okay|im okay|i m okay|okay|ok|im fine|i am fine|stop|отмена|всё хорошо|все хорошо|я в порядке|стоп|тоқта|жақсымын|бәрі жақсы|болды)(?=\s|$)/i.test(
    text
  );
}

/**
 * Deterministically maps a spoken command string (EN / RU / KK) into an action payload.
 * Returns null if no known command matched.
 */
export function parseVoiceCommand(rawText) {
  const originalTrimmed = String(rawText || '').trim();
  const text = normalizeSpeechText(rawText);
  if (!text) return null;

  // 1. Sleep / Stop (highest priority for instant safety/quiet)
  if (
    /^(sleep|go to sleep|stop|stop listening|cancel|standby|спи|стоп|хватит|отмена|выключись|ұйықта|тоқта|болды)$/.test(
      text
    )
  ) {
    return { type: 'SLEEP', raw: originalTrimmed };
  }

  // 2. Hide numbers (check before show numbers because both contain "numbers")
  if (
    /^(hide numbers?|clear numbers?|remove numbers?|numbers? off|скрой номера|убери номера|спрячь номера|выключи номера|нөмірлерді жасыр|сандарды жасыр|жасыр)$/.test(
      text
    )
  ) {
    return { type: 'HIDE_NUMBERS', raw: originalTrimmed };
  }

  // 3. Show numbers
  if (
    /^(show numbers?|numbers?|show labels?|покажи номера|номера|цифры|покажи цифры|нөмірлер|нөмірлерді көрсет|сандар|сандарды көрсет)$/.test(
      text
    )
  ) {
    return { type: 'SHOW_NUMBERS', raw: originalTrimmed };
  }

  // 4. Scroll commands
  if (
    /^(scroll down|go down|page down|down|листай вниз|прокрути вниз|вниз|төмен|төмен түс|төмен сырғыт)$/.test(
      text
    )
  ) {
    return { type: 'SCROLL', direction: 'down', raw: originalTrimmed };
  }

  if (
    /^(scroll up|go up|page up|up|листай вверх|прокрути вверх|вверх|жоғары|жоғары көтеріл|жоғары сырғыт)$/.test(
      text
    )
  ) {
    return { type: 'SCROLL', direction: 'up', raw: originalTrimmed };
  }

  if (/^(scroll to top|scroll top|go to top|в самый верх|наверх|ең жоғары)$/.test(text)) {
    return { type: 'SCROLL', direction: 'top', raw: originalTrimmed };
  }

  if (/^(scroll to bottom|scroll bottom|go to bottom|в самый низ|ең төмен)$/.test(text)) {
    return { type: 'SCROLL', direction: 'bottom', raw: originalTrimmed };
  }

  // 5. Browser Navigation & Tab commands
  if (/^(back|go back|previous page|назад|вернись|артқа|артқа қайт)$/.test(text)) {
    return { type: 'NAV_BACK', raw: originalTrimmed };
  }

  if (/^(new tab|open new tab|новая вкладка|открой вкладку|жаңа бет)$/.test(text)) {
    return { type: 'NAV_NEW_TAB', raw: originalTrimmed };
  }

  if (/^(close tab|закрой вкладку|бетті жап)$/.test(text)) {
    return { type: 'NAV_CLOSE_TAB', raw: originalTrimmed };
  }

  if (/^(refresh|reload|reload page|обнови|обновить|перезагрузи|жаңарт)$/.test(text)) {
    return { type: 'NAV_REFRESH', raw: originalTrimmed };
  }

  if (/^(calibrate|start calibration|калибровка|калибруй|калибрлеу)$/.test(text)) {
    return { type: 'START_CALIBRATION', raw: originalTrimmed };
  }

  // 6. Dictate / Type / Search (preserve original casing/punctuation of dictated payload!)
  const searchMatch = originalTrimmed.match(
    /^(?:search(?:\s+for)?|find|найди|поиск|ізде)\s+(.+)$/i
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
    /^(?:type|dictate|write|enter|напечатай|напиши|введи|жаз|тер)\s+(.+)$/i
  );
  if (typeMatch && typeMatch[1].trim()) {
    return {
      type: 'TYPE_TEXT',
      text: typeMatch[1].trim(),
      submit: false,
      raw: originalTrimmed,
    };
  }

  // 7. Click / Open [number] (prefix or Kazakh suffix verb like "үшті бас")
  const clickPrefixMatch = text.match(
    /^(?:click|open|press|select|choose|tap|number|нажми|открой|кликни|выбери|номер|бас|аш|таңда)\s+(?:number\s+|номер\s+)?(.+)$/i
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

  // 8. Bare number (e.g., "three", "3", "два", "екі")
  const tokens = text.split(' ').filter(Boolean);
  if (tokens.length <= 2) {
    const bareNum = parseSpokenNumber(text, { allowHomophones: false });
    if (bareNum !== null) {
      return { type: 'CLICK_NUMBER', number: bareNum, raw: originalTrimmed };
    }
  }

  // 9. Magnet click voice trigger (ties into Step 2 magnetic cursor)
  if (/^(click|click here|press here|нажми|клик|бас)$/.test(text)) {
    return { type: 'TRIGGER_MAGNET_CLICK', raw: originalTrimmed };
  }

  return null;
}
