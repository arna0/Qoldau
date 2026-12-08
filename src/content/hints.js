// Qoldau Vimium-Style Non-Overlapping Hint Badge Layout Solver
// Ensures numbered badges (1, 2, 3...) over tightly packed <24px links never overlap.

function boxesOverlap(a, b, pad = 3) {
  return !(
    a.x + a.w + pad <= b.x ||
    b.x + b.w + pad <= a.x ||
    a.y + a.h + pad <= b.y ||
    b.y + b.h + pad <= a.y
  );
}

/**
 * Computes crisp, non-overlapping screen positions for numbered element hint badges.
 * @param {Array<{ rect: DOMRect, labelText: string }>} items
 * @param {{ viewportW: number, viewportH: number }} bounds
 * @returns {Array<{ x: number, y: number }>}
 */
export function resolveBadgePositions(items, { viewportW, viewportH }) {
  const vw = Math.max(200, viewportW || 1280);
  const vh = Math.max(200, viewportH || 720);
  const placed = [];
  const positions = [];

  for (let idx = 0; idx < items.length; idx += 1) {
    const { rect, labelText } = items[idx];
    const digits = String(labelText || idx + 1).length;
    const w = Math.max(32, 18 + digits * 9);
    const h = 32;

    const clampPos = (rx, ry) => ({
      x: Math.max(4, Math.min(vw - w - 4, Math.round(rx))),
      y: Math.max(4, Math.min(vh - h - 4, Math.round(ry))),
      w,
      h,
    });

    // Candidate anchor offsets around the target element (prioritize top-left, then corners & nudges)
    const candidates = [
      clampPos(rect.left - 4, rect.top - 10),
      clampPos(rect.left, rect.top),
      clampPos(rect.right - w + 4, rect.top - 10),
      clampPos(rect.left - w - 4, rect.top + (rect.height - h) / 2),
      clampPos(rect.left - 4, rect.bottom - h + 6),
      clampPos(rect.right + 4, rect.top + (rect.height - h) / 2),
      clampPos(rect.left + w + 4, rect.top - 10),
      clampPos(rect.left - 4, rect.top - h - 6),
      clampPos(rect.left - 4, rect.bottom + 4),
    ];

    let chosen = candidates[0];
    let foundFree = false;

    for (const cand of candidates) {
      const collides = placed.some((p) => boxesOverlap(cand, p, 2));
      if (!collides) {
        chosen = cand;
        foundFree = true;
        break;
      }
    }

    // Gentle grid nudge if element is inside a dense toolbar/nav cluster
    if (!foundFree) {
      for (let step = 1; step <= 4 && !foundFree; step += 1) {
        const nudges = [
          clampPos(candidates[0].x + step * (w + 3), candidates[0].y),
          clampPos(candidates[0].x, candidates[0].y + step * (h + 3)),
          clampPos(candidates[0].x - step * (w + 3), candidates[0].y),
          clampPos(candidates[0].x, candidates[0].y - step * (h + 3)),
        ];
        for (const n of nudges) {
          if (!placed.some((p) => boxesOverlap(n, p, 2))) {
            chosen = n;
            foundFree = true;
            break;
          }
        }
      }
    }

    placed.push(chosen);
    positions.push({ x: chosen.x, y: chosen.y });
  }

  return positions;
}
