// Local usage statistics for the parent / specialist report.
//
// Privacy: only daily COUNTERS are stored (minutes of use, number of clicks,
// voice commands, ...). No page addresses, no page text, no speech, no video.
// Data stays in chrome.storage.local, belongs to the active profile (see
// shared/profiles.js) and is kept for at most 90 days.

export const USAGE_STATS_STORAGE_KEY = 'qoldauUsageStats';
export const USAGE_RETENTION_DAYS = 90;

export const USAGE_METRICS = Object.freeze([
  'activeMinutes',
  'dwellClicks',
  'gestureClicks',
  'voiceCommands',
  'corrections',
  'struggles',
  'sosAlerts',
  'aacPhrases',
  'typedWords',
]);

const DAY_MS = 24 * 60 * 60 * 1000;

export function dayKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function cleanState(raw) {
  const days = {};
  const src = raw && typeof raw === 'object' && raw.days && typeof raw.days === 'object' ? raw.days : {};
  for (const [key, counts] of Object.entries(src)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !counts || typeof counts !== 'object') continue;
    const row = {};
    for (const metric of USAGE_METRICS) {
      const n = Number(counts[metric]);
      if (Number.isFinite(n) && n > 0) row[metric] = Math.round(n);
    }
    days[key] = row;
  }
  return { version: 1, days };
}

export function pruneDays(state, now = new Date(), keepDays = USAGE_RETENTION_DAYS) {
  const oldest = dayKey(new Date(now.getTime() - (keepDays - 1) * DAY_MS));
  for (const key of Object.keys(state.days)) {
    if (key < oldest) delete state.days[key];
  }
  return state;
}

export function addCounts(state, counts, now = new Date()) {
  const key = dayKey(now);
  const row = state.days[key] || (state.days[key] = {});
  for (const [metric, amount] of Object.entries(counts)) {
    if (!USAGE_METRICS.includes(metric)) continue;
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) continue;
    row[metric] = (row[metric] || 0) + Math.round(n);
  }
  return pruneDays(state, now);
}

// Totals and a per-day table for the last `days` days (today included).
export function summarizeUsage(rawState, { days = 7, now = new Date() } = {}) {
  const state = cleanState(rawState);
  const span = Math.max(1, Math.min(USAGE_RETENTION_DAYS, Math.round(days)));
  const perDay = [];
  for (let i = span - 1; i >= 0; i -= 1) {
    const key = dayKey(new Date(now.getTime() - i * DAY_MS));
    const row = { date: key };
    for (const metric of USAGE_METRICS) row[metric] = state.days[key]?.[metric] || 0;
    perDay.push(row);
  }
  const totals = Object.fromEntries(USAGE_METRICS.map((m) => [m, perDay.reduce((sum, r) => sum + r[m], 0)]));
  const activeDays = perDay.filter((r) => USAGE_METRICS.some((m) => r[m] > 0)).length;
  const pointerClicks = totals.dwellClicks + totals.gestureClicks;
  return {
    from: perDay[0].date,
    to: perDay[perDay.length - 1].date,
    days: span,
    perDay,
    totals,
    activeDays,
    avgMinutesPerActiveDay: activeDays ? Math.round(totals.activeMinutes / activeDays) : 0,
    // Share of auto-clicks that were NOT undone right away; null without data.
    dwellAccuracy: totals.dwellClicks ? Math.max(0, 1 - totals.corrections / totals.dwellClicks) : null,
    pointerClicks,
  };
}

// Buffers counters in memory and writes them at most every few seconds.
export function createUsageStats({
  storage = globalThis.chrome?.storage?.local,
  now = () => new Date(),
  flushDelayMs = 4000,
} = {}) {
  let pending = {};
  let timer = null;
  let writing = Promise.resolve();

  async function read() {
    try {
      const stored = await storage.get(USAGE_STATS_STORAGE_KEY);
      return cleanState(stored?.[USAGE_STATS_STORAGE_KEY]);
    } catch {
      return cleanState(null);
    }
  }

  async function flush() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const batch = pending;
    pending = {};
    if (!Object.keys(batch).length) return writing;
    writing = writing.then(async () => {
      const state = addCounts(await read(), batch, now());
      try {
        await storage.set({ [USAGE_STATS_STORAGE_KEY]: state });
      } catch {
        // Storage full or unavailable: statistics are optional.
      }
    });
    return writing;
  }

  function record(metric, amount = 1) {
    if (!USAGE_METRICS.includes(metric)) return;
    pending[metric] = (pending[metric] || 0) + amount;
    if (!timer) timer = setTimeout(flush, flushDelayMs);
  }

  async function summary(days = 7) {
    await flush();
    return summarizeUsage(await read(), { days, now: now() });
  }

  async function clear() {
    pending = {};
    await flush();
    try {
      await storage.remove(USAGE_STATS_STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  return { record, flush, summary, clear, read };
}
