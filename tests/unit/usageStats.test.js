import { describe, expect, it, vi } from 'vitest';
import {
  addCounts,
  createUsageStats,
  dayKey,
  summarizeUsage,
  USAGE_STATS_STORAGE_KEY,
} from '../../src/shared/usageStats.js';
import { buildReportCsv, buildReportHtml, escapeHtml, reportLines } from '../../src/sidepanel/usageReport.js';
import { t } from '../../src/shared/i18n.js';

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    get: vi.fn(async (key) => (key in data ? { [key]: structuredClone(data[key]) } : {})),
    set: vi.fn(async (obj) => Object.assign(data, structuredClone(obj))),
    remove: vi.fn(async (key) => delete data[key]),
  };
}

const NOW = new Date(2026, 11, 10, 15, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

describe('usage statistics', () => {
  it('counts per local day and ignores unknown metrics and bad numbers', () => {
    const state = { days: {} };
    addCounts(state, { dwellClicks: 2, hacked: 5, voiceCommands: -1, activeMinutes: 'x' }, NOW);
    addCounts(state, { dwellClicks: 1 }, NOW);
    expect(state.days[dayKey(NOW)]).toEqual({ dwellClicks: 3 });
  });

  it('keeps at most 90 days', () => {
    const state = { days: {} };
    addCounts(state, { activeMinutes: 5 }, new Date(NOW.getTime() - 120 * DAY));
    addCounts(state, { activeMinutes: 5 }, NOW);
    expect(Object.keys(state.days)).toEqual([dayKey(NOW)]);
  });

  it('summarizes a period with totals, active days and accuracy', () => {
    const state = { days: {} };
    addCounts(state, { activeMinutes: 20, dwellClicks: 10, corrections: 1 }, new Date(NOW.getTime() - 2 * DAY));
    addCounts(state, { activeMinutes: 40, dwellClicks: 10, corrections: 1, voiceCommands: 7 }, NOW);
    addCounts(state, { activeMinutes: 999 }, new Date(NOW.getTime() - 10 * DAY)); // outside 7 days
    const s = summarizeUsage(state, { days: 7, now: NOW });
    expect(s.perDay).toHaveLength(7);
    expect(s.to).toBe(dayKey(NOW));
    expect(s.totals.activeMinutes).toBe(60);
    expect(s.activeDays).toBe(2);
    expect(s.avgMinutesPerActiveDay).toBe(30);
    expect(s.dwellAccuracy).toBeCloseTo(0.9);
    expect(summarizeUsage(null, { now: NOW }).dwellAccuracy).toBeNull();
  });

  it('buffers records and writes them in one batch', async () => {
    vi.useFakeTimers();
    try {
      const storage = memoryStorage();
      const stats = createUsageStats({ storage, now: () => NOW, flushDelayMs: 1000 });
      stats.record('dwellClicks');
      stats.record('dwellClicks');
      stats.record('nope');
      expect(storage.set).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1100);
      expect(storage.set).toHaveBeenCalledTimes(1);
      expect(storage.data[USAGE_STATS_STORAGE_KEY].days[dayKey(NOW)]).toEqual({ dwellClicks: 2 });
      const summary = await stats.summary(7);
      expect(summary.totals.dwellClicks).toBe(2);
      await stats.clear();
      expect(storage.data[USAGE_STATS_STORAGE_KEY]).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('progress report', () => {
  const tr = (key) => t('ru-RU', key);
  const state = { days: {} };
  addCounts(state, { activeMinutes: 30, dwellClicks: 4, corrections: 1, aacPhrases: 3 }, NOW);
  const summary = summarizeUsage(state, { days: 7, now: NOW });

  it('lists translated lines with accuracy', () => {
    const lines = reportLines(summary, tr);
    expect(lines[0]).toEqual(['Активных дней', '1 / 7']);
    expect(lines.find(([k]) => k === 'Отменённые авто-клики')[1]).toBe('1 (точность 75%)');
  });

  it('builds a printable HTML file that escapes the profile name', () => {
    const html = buildReportHtml(summary, {
      tr,
      lang: 'ru',
      profileName: '<img src=x onerror=alert(1)>',
      settings: [['Время удержания для клика', '1000 ms']],
      generatedAt: NOW,
    });
    expect(html).toContain('<html lang="ru">');
    expect(html).toContain('Отчёт об использовании Qoldau');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img');
    expect(html).not.toMatch(/<script/i);
    expect(html.match(/<tr>/g)).toHaveLength(8); // header + 7 days
    expect(escapeHtml(`"'&`)).toBe('&quot;&#39;&amp;');
  });

  it('exports CSV with one row per day', () => {
    const csv = buildReportCsv(summary).trim().split('\n');
    expect(csv[0]).toBe(
      'date,activeMinutes,dwellClicks,gestureClicks,voiceCommands,corrections,struggles,sosAlerts,aacPhrases,typedWords'
    );
    expect(csv).toHaveLength(8);
    expect(csv[7]).toBe(`${dayKey(NOW)},30,4,0,0,1,0,0,3,0`);
  });
});
