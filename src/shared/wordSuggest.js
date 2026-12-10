// Layouts and word suggestions for the on-screen keyboard (EN / RU / KZ).
// The word lists are short, child- and web-friendly, ordered by usefulness.
// Words the person types are remembered only for the current page session.

export const KEYBOARD_LANGS = Object.freeze(['en-US', 'ru-RU', 'kk-KZ']);

export const KEYBOARD_LAYOUTS = Object.freeze({
  'en-US': { label: 'EN', rows: ['qwertyuiop', 'asdfghjkl', 'zxcvbnm,'] },
  'ru-RU': { label: 'RU', rows: ['йцукенгшщзх', 'фывапролджэ', 'ячсмитьбюъ'] },
  'kk-KZ': { label: 'KZ', rows: ['әіңғүұқөһ', 'йцукенгшщзх', 'фывапролджэ', 'ячсмитьбю'] },
});

export const SYMBOL_ROWS = Object.freeze(['1234567890', '-/:;()?!"\'', '@#%&*+=_.,']);

const WORDS = {
  'en-US': `I you yes no please thank thanks hello hi help want need like love the and to a is it my me we what
    how where when who why can do not go get have this that for with are your play game games video videos music
    song cartoon cartoons watch read book school home mom dad friend friends teacher lesson homework today tomorrow
    now good happy sad tired hungry water eat food drink more stop again sorry okay look see make find search show
    open close next back new weather map news learn math english picture pictures animals dog cat birthday family
    name phone call message send write buy shop near youtube google translate kazakhstan almaty astana shymkent story
    stories draw drawing football lego minecraft dinosaurs space science`,
  'ru-RU': `я да нет привет спасибо пожалуйста хочу мне нужно можно помоги помощь как что где когда кто почему это
    мама папа бабушка дедушка брат сестра друг друзья школа учитель урок уроки домашнее задание игра игры играть
    мультики мультфильм видео музыка песня песни смотреть слушать читать книга рисовать картинки вода пить есть еда
    хорошо плохо устал устала больно люблю нравится сегодня завтра вчера сейчас потом дома домой сколько какой погода
    новости найти поиск открыть закрыть ещё стоп назад дальше здравствуйте добрый день утро вечер ночь математика русский
    язык английский казахский животные собака кошка рождения семья имя телефон позвонить сообщение написать купить
    магазин цена рядом дела ютуб переводчик шымкент алматы астана казахстан сказка сказки рецепт сделать рисунок лего
    футбол динозавры космос`,
  'kk-KZ': `мен иә жоқ сәлем рахмет өтінемін қалаймын керек маған болады көмектес көмек қалай не қайда қашан кім неге
    бұл анам әкем апа ата әже аға әпке іні қарындас дос достар мектеп мұғалім сабақ үй тапсырма ойын ойындар ойнау
    мультфильм бейне музыка ән әндер көру тыңдау оқу кітап сурет салу су ішу жеу тамақ жақсы жаман шаршадым ауырады
    жақсы көремін ұнайды бүгін ертең кеше қазір кейін үйде үйге қанша қандай ауа райы жаңалықтар табу іздеу ашу жабу
    тағы тоқта артқа әрі қарай қайырлы таң күн кеш түн математика қазақ тілі орыс ағылшын жануарлар ит мысық туған
    отбасы аты телефон қоңырау хабарлама жазу сатып алу дүкен баға жақын қалайсың аудармашы шымкент алматы астана
    қазақстан ертегі ертегілер футбол`,
};

const WORD_LISTS = Object.fromEntries(
  Object.entries(WORDS).map(([lang, text]) => [lang, [...new Set(text.split(/\s+/).filter(Boolean))]])
);

export function wordList(lang) {
  return WORD_LISTS[lang] || WORD_LISTS['en-US'];
}

const WORD_CHAR = /[\p{L}\p{N}'-]/u;

// The word being typed just before the caret.
export function currentWord(textBeforeCaret) {
  const text = String(textBeforeCaret ?? '');
  let start = text.length;
  while (start > 0 && WORD_CHAR.test(text[start - 1])) start -= 1;
  return { prefix: text.slice(start), start };
}

export function shouldAutoCapitalize(textBeforeCaret) {
  const text = String(textBeforeCaret ?? '');
  return text.trim() === '' || /[.!?]\s+$/.test(text);
}

export function matchCase(word, prefix) {
  if (!prefix) return word;
  const first = prefix[0];
  if (prefix.length > 1 && prefix === prefix.toUpperCase() && prefix !== prefix.toLowerCase()) {
    return word.toUpperCase();
  }
  if (first !== first.toLowerCase()) return word[0].toUpperCase() + word.slice(1);
  return word;
}

// Up to `limit` completions for the prefix: words learned this session first,
// then the built-in list. With an empty prefix, the most common words.
export function suggestWords(prefix, lang, { learned = [], limit = 3 } = {}) {
  const p = String(prefix ?? '').toLowerCase();
  const out = [];
  const seen = new Set();
  for (const word of [...learned, ...wordList(lang)]) {
    const w = String(word).toLowerCase();
    if (seen.has(w) || (p && (!w.startsWith(p) || w === p))) continue;
    seen.add(w);
    out.push(matchCase(w, prefix));
    if (out.length >= limit) break;
  }
  return out;
}

// Session memory of completed words, most used first.
export function createWordMemory(max = 200) {
  const counts = new Map();
  return {
    learn(word) {
      const w = String(word ?? '').toLowerCase();
      if (w.length < 3 || w.length > 30 || !/^[\p{L}'-]+$/u.test(w)) return;
      counts.set(w, (counts.get(w) || 0) + 1);
      if (counts.size > max) counts.delete(counts.keys().next().value);
    },
    words() {
      return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([w]) => w);
    },
    clear() {
      counts.clear();
    },
  };
}
