import { describe, expect, it } from 'vitest';
import { AdaptiveDwell, adaptiveBounds, ADAPTIVE_DWELL_LIMITS as L } from '../../src/shared/adaptiveDwell.js';
import { DwellClickTracker } from '../../src/sidepanel/headFilter.js';
import { format } from '../../src/shared/i18n.js';

function nearMissThenClick(a, { target = 't1', t0 = 10_000, gap = 500 } = {}) {
  a.observe(target, 0, t0);
  a.observe(target, 0.75, t0 + 700); // ring 75% full
  a.observe(null, 0, t0 + 750); // slipped off
  a.observe(target, 0, t0 + 750 + gap); // came back
  return a.recordClick(target, t0 + 750 + gap + 900);
}

describe('AdaptiveDwell', () => {
  it('is off by default and then returns the preset unchanged', () => {
    const a = new AdaptiveDwell();
    a.setBase(1500);
    expect(a.enabled).toBe(false);
    expect(a.effectiveMs()).toBe(1500);
    a.recordClick('x', 1000);
    expect(a.recordCorrection(2000)).toBeNull();
    expect(a.effectiveMs()).toBe(1500);
    expect(a.corrections).toBe(1); // still counted for the report
  });

  it('raises hold time after a click that is undone within the window', () => {
    const a = new AdaptiveDwell({ enabled: true, baseMs: 900 });
    a.recordClick('x', 1000);
    const change = a.recordCorrection(1000 + L.correctionWindowMs - 1);
    expect(change).toMatchObject({ reason: 'correction', fromMs: 900, toMs: 1000 });
    expect(a.effectiveMs()).toBe(1000);
    // A second "back" for the same click does not count twice.
    expect(a.recordCorrection(1000 + 10)).toBeNull();
  });

  it('ignores "back" long after the last click', () => {
    const a = new AdaptiveDwell({ enabled: true, baseMs: 900 });
    a.recordClick('x', 1000);
    expect(a.recordCorrection(1000 + L.correctionWindowMs + 1)).toBeNull();
    expect(a.effectiveMs()).toBe(900);
  });

  it('lowers hold time when the person nearly held, slipped and came back to finish', () => {
    const a = new AdaptiveDwell({ enabled: true, baseMs: 1500 });
    const change = nearMissThenClick(a);
    expect(change).toMatchObject({ reason: 'struggle', toMs: 1450 });
    expect(a.struggles).toBe(1);
  });

  it('does not treat a click on a different target or a slow return as a struggle', () => {
    const a = new AdaptiveDwell({ enabled: true, baseMs: 1500 });
    a.observe('t1', 0.8, 1000);
    a.observe('t2', 0, 1100);
    expect(a.recordClick('t2', 2500)).toBeNull();
    expect(nearMissThenClick(a, { gap: L.reacquireWindowMs + 500 })).toBeNull();
    expect(a.effectiveMs()).toBe(1500);
  });

  it('stays inside 70%..160% of the preset and the global limits', () => {
    const a = new AdaptiveDwell({ enabled: true, baseMs: 1000 });
    for (let i = 0; i < 30; i += 1) {
      a.recordClick('x', i * 10_000);
      a.recordCorrection(i * 10_000 + 100);
    }
    expect(a.effectiveMs()).toBe(1600);
    for (let i = 0; i < 40; i += 1) nearMissThenClick(a, { t0: 500_000 + i * 10_000 });
    expect(a.effectiveMs()).toBe(700);
    expect(adaptiveBounds(3000)).toEqual({ min: 2100, max: 3500 });
    expect(adaptiveBounds(600)).toEqual({ min: 500, max: 960 });
  });

  it('restarts learning when a new preset is chosen and survives a save/load', () => {
    const a = new AdaptiveDwell({ enabled: true, baseMs: 900 });
    a.recordClick('x', 0);
    a.recordCorrection(100);
    const restored = new AdaptiveDwell(JSON.parse(JSON.stringify(a.toJSON())));
    expect(restored.effectiveMs()).toBe(1000);
    expect(restored.corrections).toBe(1);
    restored.setBase(2200);
    expect(restored.effectiveMs()).toBe(2200);
  });

  it('rejects garbage saved state', () => {
    const a = new AdaptiveDwell({ enabled: 'yes', baseMs: 'abc', offsetMs: 99999, clicks: -3 });
    expect(a.baseMs).toBe(900);
    expect(a.effectiveMs()).toBe(1440);
    expect(a.clicks).toBe(0);
  });
});

describe('DwellClickTracker.setDwellMs', () => {
  it('keeps the post-click cooldown so a new hold time cannot double click', () => {
    const d = new DwellClickTracker({ dwellMs: 500, cooldownMs: 1100 });
    d.update('btn', 0);
    expect(d.update('btn', 600).shouldClick).toBe(true);
    d.setDwellMs(400);
    expect(d.update('btn', 700).inCooldown).toBe(true);
    expect(d.update('btn', 1200).shouldClick).toBe(false);
  });
});

describe('format', () => {
  it('fills named placeholders and leaves unknown ones', () => {
    expect(format('Now {ms} ms ({base})', { ms: 900 })).toBe('Now 900 ms ({base})');
  });
});
