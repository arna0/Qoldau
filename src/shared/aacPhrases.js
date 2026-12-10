// AAC (augmentative and alternative communication) phrase board content.
// Four ready categories in EN / RU / KZ plus the family's own phrases.

export const AAC_STORAGE_KEY = 'qoldauAacBoard';
export const AAC_MAX_CUSTOM = 16;
export const AAC_MAX_LEN = 80;

// [emoji, en, ru, kz]
const P = (emoji, en, ru, kz) => ({ emoji, text: { 'en-US': en, 'ru-RU': ru, 'kk-KZ': kz } });

export const AAC_CATEGORIES = Object.freeze([
  {
    id: 'needs',
    emoji: '🙋',
    label: { 'en-US': 'Needs', 'ru-RU': 'Нужно', 'kk-KZ': 'Қажет' },
    phrases: [
      P('🥤', 'I want to drink', 'Я хочу пить', 'Су ішкім келеді'),
      P('🍎', 'I am hungry', 'Я хочу есть', 'Қарным ашты'),
      P('🚻', 'I need the toilet', 'Мне нужно в туалет', 'Дәретханаға барғым келеді'),
      P('😴', 'I am tired', 'Я устал', 'Шаршадым'),
      P('🤕', 'It hurts', 'Мне больно', 'Ауырып тұр'),
      P('🆘', 'Help me, please', 'Помогите мне, пожалуйста', 'Көмектесіңізші'),
      P('🥶', 'I am cold', 'Мне холодно', 'Тоңып тұрмын'),
      P('🔄', 'Please change my position', 'Поменяйте мне положение, пожалуйста', 'Қалпымды өзгертіңізші'),
    ],
  },
  {
    id: 'feelings',
    emoji: '😊',
    label: { 'en-US': 'Feelings', 'ru-RU': 'Чувства', 'kk-KZ': 'Сезім' },
    phrases: [
      P('😊', 'I feel good', 'Мне хорошо', 'Көңілім жақсы'),
      P('😢', 'I am sad', 'Мне грустно', 'Көңілсізмін'),
      P('😠', 'I am angry', 'Я злюсь', 'Ашуланып тұрмын'),
      P('😨', 'I am scared', 'Мне страшно', 'Қорқып тұрмын'),
      P('🥱', 'I am bored', 'Мне скучно', 'Іш пысты'),
      P('❤️', 'I love you', 'Я тебя люблю', 'Сені жақсы көремін'),
      P('🤗', 'Hug me', 'Обними меня', 'Құшақташы'),
      P('🙏', 'Thank you', 'Спасибо', 'Рахмет'),
    ],
  },
  {
    id: 'answers',
    emoji: '👍',
    label: { 'en-US': 'Answers', 'ru-RU': 'Ответы', 'kk-KZ': 'Жауаптар' },
    phrases: [
      P('👍', 'Yes', 'Да', 'Иә'),
      P('👎', 'No', 'Нет', 'Жоқ'),
      P('🤔', 'I do not know', 'Не знаю', 'Білмеймін'),
      P('✋', 'Wait, please', 'Подождите, пожалуйста', 'Күте тұрыңызшы'),
      P('🔁', 'Again', 'Ещё раз', 'Тағы да'),
      P('⏹️', 'Stop, enough', 'Хватит', 'Жетеді'),
      P('❓', 'What is it?', 'Что это?', 'Бұл не?'),
      P('👂', 'Please say it again', 'Повторите, пожалуйста', 'Қайталаңызшы'),
    ],
  },
  {
    id: 'people',
    emoji: '👪',
    label: { 'en-US': 'People & play', 'ru-RU': 'Люди и игры', 'kk-KZ': 'Адамдар мен ойын' },
    phrases: [
      P('👩', 'Mom', 'Мама', 'Анашым'),
      P('👨', 'Dad', 'Папа', 'Әкешім'),
      P('👋', 'Hello!', 'Привет!', 'Сәлем!'),
      P('🫡', 'Goodbye!', 'Пока!', 'Сау бол!'),
      P('🎮', 'I want to play', 'Я хочу играть', 'Ойнағым келеді'),
      P('📺', 'I want to watch cartoons', 'Хочу смотреть мультики', 'Мультфильм көргім келеді'),
      P('🎵', 'Turn on music', 'Включи музыку', 'Музыка қосшы'),
      P('📚', 'Read to me', 'Почитай мне', 'Маған кітап оқып берші'),
    ],
  },
]);

export const AAC_CUSTOM_LABEL = { 'en-US': 'My phrases', 'ru-RU': 'Мои фразы', 'kk-KZ': 'Менің сөздерім' };

const LEADING_EMOJI = /^(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*)\s*/u;

// "🍕 Pizza, please" -> { emoji: '🍕', text: 'Pizza, please' }. One phrase per line.
export function parseCustomPhrases(text) {
  const out = [];
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    const m = line.match(LEADING_EMOJI);
    const emoji = m ? m[1] : '💬';
    const phrase = (m ? line.slice(m[0].length) : line).slice(0, AAC_MAX_LEN).trim();
    if (!phrase) continue;
    out.push({ emoji, text: phrase });
    if (out.length >= AAC_MAX_CUSTOM) break;
  }
  return out;
}

export function formatCustomPhrases(list) {
  return (Array.isArray(list) ? list : []).map((p) => `${p.emoji} ${p.text}`).join('\n');
}

// Sanitize what comes back from storage.
export function cleanBoard(raw) {
  const custom = Array.isArray(raw?.custom) ? raw.custom : [];
  return {
    custom: custom
      .filter((p) => p && typeof p.text === 'string' && p.text.trim())
      .slice(0, AAC_MAX_CUSTOM)
      .map((p) => ({
        emoji: typeof p.emoji === 'string' && p.emoji.length <= 16 ? p.emoji : '💬',
        text: p.text.slice(0, AAC_MAX_LEN),
      })),
  };
}

// Tiles of one category for a language.
export function boardTiles(categoryId, lang, board = { custom: [] }) {
  if (categoryId === 'custom') return cleanBoard(board).custom.map((p) => ({ emoji: p.emoji, text: p.text }));
  const cat = AAC_CATEGORIES.find((c) => c.id === categoryId) || AAC_CATEGORIES[0];
  return cat.phrases.map((p) => ({ emoji: p.emoji, text: p.text[lang] || p.text['en-US'] }));
}
