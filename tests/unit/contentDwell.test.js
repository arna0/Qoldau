import { describe, expect, it } from 'vitest';
import { ContentDwellController, SafeCornerHoldDetector } from '../../src/content/dwell.js';
import { resolveBadgePositions } from '../../src/content/hints.js';

describe('content-side dwell (used when the side panel is closed)', () => {
  it('clicks after the hold time, cancels on exit and cools down', () => {
    const d = new ContentDwellController({ dwellMs: 900 });
    d.update('a', 0);
    expect(d.update('a', 450).progress).toBeCloseTo(0.5);
    expect(d.update(null, 500).progress).toBe(0); // left the target: cancelled
    d.update('a', 600);
    expect(d.update('a', 1500).shouldClick).toBe(true);
    expect(d.update('a', 1600).inCooldown).toBe(true);
    d.setDwellMs(99999);
    expect(d.dwellMs).toBe(4000);
  });

  it('pauses only after holding in the top-left safe corner', () => {
    const c = new SafeCornerHoldDetector({ holdMs: 1500 });
    const t0 = 10_000;
    expect(c.update(0.5, 0.5, t0).inCorner).toBe(false);
    c.update(0.05, 0.05, t0);
    expect(c.update(0.05, 0.05, t0 + 1000).triggered).toBe(false);
    expect(c.update(0.05, 0.05, t0 + 1500).triggered).toBe(true);
    expect(c.update(0.05, 0.05, t0 + 1600).inCooldown).toBe(true);
  });
});

describe('number badges', () => {
  it('never overlap on tightly packed links and stay on screen', () => {
    const items = Array.from({ length: 12 }, (_, i) => ({
      rect: { left: 10 + i * 14, top: 10, right: 22 + i * 14, bottom: 22, width: 12, height: 12 },
      labelText: String(i + 1),
    }));
    const pos = resolveBadgePositions(items, { viewportW: 1280, viewportH: 720 });
    const boxes = pos.map((p, i) => ({ ...p, w: Math.max(32, 18 + String(i + 1).length * 9), h: 32 }));
    for (let i = 0; i < boxes.length; i += 1) {
      expect(boxes[i].x).toBeGreaterThanOrEqual(4);
      expect(boxes[i].y).toBeGreaterThanOrEqual(4);
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        const overlap = !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
        expect(overlap, `${i} vs ${j}`).toBe(false);
      }
    }
  });
});
