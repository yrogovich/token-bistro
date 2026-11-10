import type { Point, Rect } from '@/content/schema';

/** Geometry helpers in stage pixels. Pure, no Phaser. */

/** Distance from a point to a rectangle (0 when inside). */
export function distToRect(p: Point, r: Rect): number {
  const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.w));
  const dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.h));
  return Math.hypot(dx, dy);
}

export function nearestIndex(p: Point, points: Point[]): number {
  let best = -1;
  let bestD = Infinity;
  points.forEach((q, i) => {
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** Does a box centred on p (half extents hw × hh) overlap the rectangle? */
export function overlaps(p: Point, hw: number, hh: number, r: Rect): boolean {
  return p.x + hw > r.x && p.x - hw < r.x + r.w && p.y + hh > r.y && p.y - hh < r.y + r.h;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}
