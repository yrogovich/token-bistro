/**
 * Per-order patience timer (design doc §7). Timers belong to tickets, not to the level.
 */

export interface Patience {
  totalSec: number;
  remainingSec: number;
}

export function startPatience(totalSec: number): Patience {
  return { totalSec, remainingSec: totalSec };
}

export function tickPatience(p: Patience, dtSec: number): Patience {
  return { ...p, remainingSec: Math.max(0, p.remainingSec - dtSec) };
}

export function isExpired(p: Patience): boolean {
  return p.remainingSec <= 0;
}

/** 0..1, how much patience is left. */
export function fraction(p: Patience): number {
  if (p.totalSec <= 0) return 0;
  return p.remainingSec / p.totalSec;
}
