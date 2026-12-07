// Qolqanat AI Brain вЂ” Google Gemini API (free tier via Google AI Studio key)
// Turns ANY natural phrase (EN / RU / KZ) into a safe, validated browser action plus a
// short, friendly spoken reply generated live by Gemini (no hardcoded answers).
//
// Privacy: only the spoken words, the page title/URL, visible button names and a short
// slice of visible page text are sent. Camera video NEVER leaves the device.

export const DEFAULT_GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta';
export const DEFAULT_GEMINI_MODEL = 'gemini-flash-lite-latest';
export const GEMINI_KEY_URL = 'https://aistudio.google.com/apikey';

export const AI_ACTIONS = Object.freeze([
  'CLICK_ELEMENT',
  'TYPE_TEXT',
  'SCROLL',
  'NAV_BACK',
  'NAV_REFRESH',
  'NAV_NEW_TAB',
  'NAV_CLOSE_TAB',
  'OPEN_URL',
  'SHOW_NUMBERS',
  'HIDE_NUMBERS',
  'SLEEP',
  'ANSWER',
]);

const LANG_NAMES = {
  'en-US': 'English',
  'ru-RU': 'Russian',
  'kk-KZ': 'Kazakh',
};

const SCROLL_DIRECTIONS = ['up', 'down', 'top', 'bottom'];

export const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    action: { type: 'STRING', enum: [...AI_ACTIONS] },
    element: { type: 'INTEGER', description: 'Element number [n] for CLICK_ELEMENT' },
    text: { type: 'STRING', description: 'Text to type for TYPE_TEXT' },
    submit: { type: 'BOOLEAN', description: 'Press Enter after typing (searches)' },
    direction: { type: 'STRING', enum: SCROLL_DIRECTIONS },
    url: { type: 'STRING', description: 'Full https URL for OPEN_URL' },
    reply: { type: 'STRING', description: 'Short friendly spoken reply in the user language' },
  },
  required: ['action', 'reply'],
};

export function buildSystemInstruction(lang = 'en-US') {
  const language = LANG_NAMES[lang] || 'English';
  return [
    'You are Jarvis, the voice brain of Qolqanat вЂ” a hands-free web assistant for people with motor and speech impairments.',
    'The user speaks a request; you choose exactly ONE browser action and write a short spoken reply.',
    `Always write "reply" in ${language}, max 22 words, warm, simple everyday words, no markdown, no emojis.`,
    'Actions:',
    '- CLICK_ELEMENT: press a visible control. Set "element" to its [n] from the element list. Match by meaning, synonyms and any language (e.g. "play", "РІРѕР№С‚Рё" = login, "С–Р·РґРµСѓ" = search).',
    '- TYPE_TEXT: type "text" into the focused/search field. Set submit=true for searches. If a search box exists but is not focused, prefer TYPE_TEXT (the app focuses inputs automatically).',
    '- SCROLL: direction up/down/top/bottom.',
    '- NAV_BACK, NAV_REFRESH, NAV_NEW_TAB, NAV_CLOSE_TAB: browser navigation.',
    '- OPEN_URL: open a website. Give a full https URL. For "search X on YouTube/Google/Wikipedia" build the search URL.',
    '- SHOW_NUMBERS / HIDE_NUMBERS: show or hide numbered labels on all clickable things.',
    '- SLEEP: user wants you to stop listening.',
    '- ANSWER: just talk вЂ” answer a question, summarize or describe the page using the page text, explain what the user can say, or ask a short clarifying question if the request is unclear.',
    'Never invent element numbers that are not in the list. Never click buttons that buy, pay, delete or send private data unless the user clearly asked for exactly that.',
    'Output JSON only.',
  ].join('\n');
}

export function buildUserPrompt({ transcript, page = null, history = [] }) {
  const lines = [];
  if (page) {
    lines.push(`PAGE TITLE: ${String(page.title || '').slice(0, 160)}`);
    lines.push(`PAGE URL: ${String(page.url || '').slice(0, 300)}`);
    lines.push(`NUMBER LABELS VISIBLE ON SCREEN: ${page.numbersVisible ? 'yes' : 'no'}`);
    const items = Array.isArray(page.items) ? page.items : [];
    lines.push('VISIBLE ELEMENTS:');
    if (items.length === 0) lines.push('(none)');
    items.forEach((it) => {
      const label = String(it.label || '').replace(/\s+/g, ' ').slice(0, 80);
      lines.push(`[${it.n}] ${it.tag}${it.isInput ? ' (text field)' : ''} "${label}"`);
    });
    if (page.text) {
      lines.push(`VISIBLE PAGE TEXT (excerpt): ${String(page.text).slice(0, 2500)}`);
    }
  } else {
    lines.push('PAGE: not available (restricted browser page or no tab).');
  }
  if (history.length) {
    lines.push('RECENT CONVERSATION:');
    history.slice(-6).forEach((h) => lines.push(`${h.role === 'user' ? 'User' : 'Jarvis'}: ${h.text}`));
  }
  lines.push(`USER SAID: "${String(transcript || '').slice(0, 400)}"`);
  return lines.join('\n');
}

export function normalizeUrl(raw) {
  let url = String(raw || '').trim();
  if (!url) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) {
    url = `https://${url.replace(/^\/+/, '')}`;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Validates raw Gemini JSON and converts it to an internal Qolqanat command.
 * Anything malformed or unsafe is rejected (returns null) or downgraded to ANSWER.
 */
export function sanitizeAiCommand(obj, { transcript = '', items = [] } = {}) {
  if (!obj || typeof obj !== 'object') return null;
  const action = String(obj.action || '').toUpperCase().trim();
  const reply = typeof obj.reply === 'string' ? obj.reply.replace(/\s+/g, ' ').trim().slice(0, 320) : '';
  const base = { raw: transcript, reply, viaAI: true };

  if (!AI_ACTIONS.includes(action)) {
    return reply ? { ...base, type: 'AI_ANSWER' } : null;
  }

  switch (action) {
    case 'CLICK_ELEMENT': {
      const n = Number(obj.element);
      const item = items.find((it) => it.n === n);
      if (!Number.isInteger(n) || n < 1 || (items.length && !item)) {
        return reply ? { ...base, type: 'AI_ANSWER' } : null;
      }
      return { ...base, type: 'CLICK_ELEMENT', number: n, label: item?.label || `#${n}` };
    }
    case 'TYPE_TEXT': {
      const text = typeof obj.text === 'string' ? obj.text.trim().slice(0, 500) : '';
      if (!text) return reply ? { ...base, type: 'AI_ANSWER' } : null;
      return { ...base, type: 'TYPE_TEXT', text, submit: Boolean(obj.submit) };
    }
    case 'SCROLL': {
      const direction = SCROLL_DIRECTIONS.includes(String(obj.direction || '').toLowerCase())
        ? String(obj.direction).toLowerCase()
        : 'down';
      return { ...base, type: 'SCROLL', direction };
    }
    case 'OPEN_URL': {
      const url = normalizeUrl(obj.url);
      if (!url) return reply ? { ...base, type: 'AI_ANSWER' } : null;
      return { ...base, type: 'OPEN_URL', url };
    }
    case 'ANSWER':
      return reply ? { ...base, type: 'AI_ANSWER' } : null;
    default:
      return { ...base, type: action };
  }
}

export function extractCandidateJson(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return null;
  const text = parts.map((p) => p?.text || '').join('').trim();
  if (!text) return null;
  const cleaned = text.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

export class GeminiBrain {
  constructor({ fetchImpl = (...args) => globalThis.fetch(...args), onLog = () => {} } = {}) {
    this.fetchImpl = fetchImpl;
    this.onLog = onLog;
    this.settings = {
      enabled: false,
      apiKey: '',
      model: DEFAULT_GEMINI_MODEL,
      endpoint: DEFAULT_GEMINI_ENDPOINT,
      aiFirst: true,
    };
    this.history = [];
    this.lastLatencyMs = 0;
  }

  setSettings(next = {}) {
    this.settings = { ...this.settings, ...next };
    if (!this.settings.model) this.settings.model = DEFAULT_GEMINI_MODEL;
    if (!this.settings.endpoint) this.settings.endpoint = DEFAULT_GEMINI_ENDPOINT;
  }

  isReady() {
    return Boolean(this.settings.enabled && this.settings.apiKey && this.settings.apiKey.length >= 8);
  }

  clearHistory() {
    this.history = [];
  }

  async callGemini(body, { timeoutMs = 9000, model = this.settings.model } = {}) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    const url = `${this.settings.endpoint.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:generateContent`;
    try {
      const res = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.settings.apiKey,
        },
        body: JSON.stringify(body),
        signal: controller?.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data?.error?.message || `HTTP ${res.status}`;
        const err = new Error(msg);
        err.status = res.status;
        throw err;
      }
      return data;
    } catch (err) {
      if (err?.name === 'AbortError') throw new Error('Gemini did not answer in time (timeout).');
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Interprets a spoken phrase into a validated command with a dynamic reply.
   */
  async interpret(transcript, { lang = 'en-US', page = null } = {}) {
    if (!this.isReady()) return null;
    const started = Date.now();
    const body = {
      systemInstruction: { parts: [{ text: buildSystemInstruction(lang) }] },
      contents: [{ role: 'user', parts: [{ text: buildUserPrompt({ transcript, page, history: this.history }) }] }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 1024,
        responseMimeType: 'application/json',
        responseSchema: RESPONSE_SCHEMA,
      },
    };

    const data = await this.callGemini(body);
    this.lastLatencyMs = Date.now() - started;
    const json = extractCandidateJson(data);
    const cmd = sanitizeAiCommand(json, { transcript, items: page?.items || [] });

    this.history.push({ role: 'user', text: String(transcript).slice(0, 200) });
    if (cmd?.reply) this.history.push({ role: 'assistant', text: cmd.reply.slice(0, 200) });
    if (this.history.length > 12) this.history = this.history.slice(-12);

    this.onLog('AI', `Gemini (${this.lastLatencyMs} ms): ${cmd ? cmd.type : 'no valid action'}${cmd?.reply ? ` вЂ” "${cmd.reply}"` : ''}`);
    return cmd;
  }

  /** Quick connectivity + key check. Returns { ok, latencyMs, reply | error }. */
  async test(lang = 'en-US') {
    if (!this.settings.apiKey) return { ok: false, error: 'Add your free Gemini API key first.' };
    const started = Date.now();
    try {
      const data = await this.callGemini({
        systemInstruction: { parts: [{ text: buildSystemInstruction(lang) }] },
        contents: [{ role: 'user', parts: [{ text: buildUserPrompt({ transcript: 'Say hello and tell me in one sentence what you can do.' }) }] }],
        generationConfig: {
          temperature: 0.4,
          maxOutputTokens: 1024,
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
        },
      });
      const json = extractCandidateJson(data);
      return { ok: true, latencyMs: Date.now() - started, reply: json?.reply || 'Connected.' };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - started, error: err?.message || String(err) };
    }
  }
}
