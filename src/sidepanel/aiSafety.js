// Qoldau AI Safety Gate
// ---------------------------------------------------------------------------
// Gemini receives untrusted webpage content (visible text, element labels and an
// optional screenshot). A malicious page can try to smuggle instructions into
// that content ("prompt injection") to make Mila open a phishing site, type data
// the user never said, or press "Buy" / "Delete" / "Send".
//
// This module is pure (no DOM / chrome.* access) so it can be unit-tested. It:
//   1. wraps page-derived content in clearly delimited, tag-safe blocks;
//   2. scores every AI-proposed action and decides whether it needs an explicit
//      "yes" from the user before it runs;
//   3. parses the user's yes / no reply in EN / RU / KZ.

export const UNTRUSTED_TAG = 'untrusted_page_content';

/** Words that mark an irreversible or money / data related control. */
const SENSITIVE_PATTERNS = [
  // English
  /\b(buy|purchase|checkout|check out|pay|payment|order|subscribe|donate|transfer|send|submit|confirm|delete|remove|erase|unsubscribe|sign ?out|log ?out|install|download|accept|agree|allow|grant|authorize|withdraw|book|reserve)\b/i,
  // Russian
  /(купи|покуп|оплат|заказ|подпис|оформ|перев[её]д|отправ|подтверд|удал|стер|выйти|выход|установ|скача|принять|соглас|разреш|авториз|списа|забронир)/i,
  // Kazakh
  /(сатып|төле|тапсырыс|жазыл|аудар|жібер|раста|жою|өшір|шығу|орнат|жүкте|қабылда|келіс|рұқсат|броньда)/i,
];

const YES_WORDS = new Set([
  'yes',
  'yeah',
  'yep',
  'yup',
  'sure',
  'ok',
  'okay',
  'confirm',
  'confirmed',
  'do it',
  'go ahead',
  'proceed',
  'да',
  'ага',
  'угу',
  'конечно',
  'подтверждаю',
  'подтвердить',
  'давай',
  'делай',
  'хорошо',
  'ок',
  'иә',
  'ия',
  'иа',
  'әрине',
  'растаймын',
  'жарайды',
  'болады',
  'макул',
  'мақұл',
]);

const NO_WORDS = new Set([
  'no',
  'nope',
  'cancel',
  'stop',
  'abort',
  "don't",
  'do not',
  'never mind',
  'nevermind',
  'нет',
  'не надо',
  'не нужно',
  'отмена',
  'отменить',
  'отмени',
  'стоп',
  'не',
  'жоқ',
  'жок',
  'керек емес',
  'тоқта',
  'токта',
  'болдырма',
  'бас тарту',
]);

/** Hosts a spoken request maps to without the user naming the domain. */
const SITE_ALIASES = {
  youtube: ['youtube.com', 'youtu.be'],
  ютуб: ['youtube.com'],
  google: ['google.com', 'google.kz', 'google.ru'],
  гугл: ['google.com', 'google.kz', 'google.ru'],
  wikipedia: ['wikipedia.org'],
  википеди: ['wikipedia.org'],
  уикипеди: ['wikipedia.org'],
  yandex: ['yandex.ru', 'yandex.kz', 'ya.ru'],
  яндекс: ['yandex.ru', 'yandex.kz', 'ya.ru'],
  gmail: ['mail.google.com', 'gmail.com'],
  почт: ['mail.google.com', 'mail.ru', 'mail.yandex.ru'],
  карт: ['google.com', 'maps.google.com', '2gis.kz', 'yandex.kz'],
  maps: ['google.com', 'maps.google.com'],
  '2gis': ['2gis.kz', '2gis.ru'],
  '2гис': ['2gis.kz', '2gis.ru'],
};

function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[“”«»"'`.,!?;:()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Neutralises any attempt by page content to close our delimiter early and
 * returns the content wrapped in a clearly marked untrusted block.
 */
export function wrapUntrusted(label, content, maxLen = 2500) {
  const body = String(content ?? '')
    .slice(0, maxLen)
    .replace(new RegExp(`</?\\s*${UNTRUSTED_TAG}[^>]*>`, 'gi'), '[removed tag]');
  return `<${UNTRUSTED_TAG} source="${label}">\n${body}\n</${UNTRUSTED_TAG}>`;
}

export function isSensitiveLabel(label) {
  const text = String(label || '');
  if (!text.trim()) return false;
  return SENSITIVE_PATTERNS.some((re) => re.test(text));
}

/** Returns the registrable-ish domain (last two labels, three for e.g. co.uk / com.kz). */
export function baseDomain(hostname) {
  const parts = String(hostname || '')
    .toLowerCase()
    .replace(/^www\./, '')
    .split('.')
    .filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const secondLevel = parts[parts.length - 2];
  const twoPartTld = ['co', 'com', 'org', 'net', 'gov', 'edu', 'ac'].includes(secondLevel);
  return parts.slice(twoPartTld ? -3 : -2).join('.');
}

function safeHostname(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** True when the user's own words name (or clearly alias) the destination site. */
export function transcriptNamesHost(transcript, hostname) {
  const said = normalizeText(transcript).replace(/\s+/g, '');
  const saidSpaced = normalizeText(transcript);
  const domain = baseDomain(hostname);
  if (!domain) return false;
  const brand = domain.split('.')[0];
  if (brand.length >= 3 && said.includes(brand)) return true;
  if (said.includes(domain.replace(/\./g, ''))) return true;
  return Object.entries(SITE_ALIASES).some(
    ([alias, hosts]) => saidSpaced.includes(alias) && hosts.some((h) => baseDomain(h) === domain)
  );
}

/** True when (most of) the text to type actually came from the user's words. */
export function transcriptContainsText(transcript, text) {
  const said = normalizeText(transcript);
  const typed = normalizeText(text);
  if (!typed) return true;
  if (said.includes(typed)) return true;
  const words = typed.split(' ').filter((w) => w.length > 1);
  if (!words.length) return true;
  const hits = words.filter((w) => said.includes(w)).length;
  return hits / words.length >= 0.6;
}

/**
 * Decides whether an AI-proposed command must be confirmed by the user.
 * @param {object} cmd sanitized command (see aiBrain.sanitizeAiCommand)
 * @param {object} ctx { transcript, pageUrl, targetLabel }
 * @returns {{ requiresConfirmation: boolean, reason: string, summary: string }}
 */
export function assessAiCommand(cmd, { transcript = '', pageUrl = '', targetLabel = '' } = {}) {
  const ok = { requiresConfirmation: false, reason: '', summary: '' };
  if (!cmd || !cmd.viaAI) return ok;
  const userSaidSensitive = isSensitiveLabel(transcript);

  switch (cmd.type) {
    case 'OPEN_URL': {
      const host = safeHostname(cmd.url);
      if (!host) return { requiresConfirmation: true, reason: 'invalid_url', summary: `Open ${cmd.url}` };
      if (!String(cmd.url).startsWith('https://')) {
        return { requiresConfirmation: true, reason: 'insecure_url', summary: `Open ${host} (not secure)` };
      }
      const currentHost = safeHostname(pageUrl);
      const sameSite = currentHost && baseDomain(currentHost) === baseDomain(host);
      if (sameSite || transcriptNamesHost(transcript, host)) return ok;
      return { requiresConfirmation: true, reason: 'unrequested_site', summary: `Open ${host}` };
    }
    case 'TYPE_TEXT': {
      if (transcriptContainsText(transcript, cmd.text)) {
        if (cmd.submit && isSensitiveLabel(targetLabel) && !userSaidSensitive) {
          return { requiresConfirmation: true, reason: 'sensitive_submit', summary: `Type and submit "${cmd.text}"` };
        }
        return ok;
      }
      return { requiresConfirmation: true, reason: 'text_not_spoken', summary: `Type "${cmd.text}"` };
    }
    case 'CLICK_ELEMENT':
    case 'CLICK_POINT':
    case 'TRIGGER_MAGNET_CLICK': {
      const label = targetLabel || cmd.label || '';
      if (isSensitiveLabel(label) && !userSaidSensitive) {
        return { requiresConfirmation: true, reason: 'sensitive_click', summary: `Press "${label}"` };
      }
      return ok;
    }
    case 'NAV_CLOSE_TAB':
      return ok;
    default:
      return ok;
  }
}

/** Parses a yes / no answer. Returns 'yes', 'no' or null when unclear. */
export function parseConfirmationReply(text) {
  const t = normalizeText(text);
  if (!t) return null;
  if (NO_WORDS.has(t)) return 'no';
  if (YES_WORDS.has(t)) return 'yes';
  const words = t.split(' ');
  // "no" wins over "yes" in a mixed phrase ("yes, no, cancel") for safety.
  for (const phrase of NO_WORDS) {
    if (phrase.includes(' ') ? t.includes(phrase) : words.includes(phrase)) return 'no';
  }
  for (const phrase of YES_WORDS) {
    if (phrase.includes(' ') ? t.includes(phrase) : words.includes(phrase)) return 'yes';
  }
  return null;
}
