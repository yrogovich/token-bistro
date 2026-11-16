/**
 * Progress across levels: how well a shift went (stars) and which levels of the map can be
 * entered. Pure rules; the save file keeps the results, the map screen shows them.
 */

export const MAX_STARS = 3;

/** Every unhappy customer costs a star. */
export function starsFor(unhappy: number): number {
  return Math.max(0, MAX_STARS - unhappy);
}

/** A replay never takes stars away. */
export function bestStars(previous: number | undefined, earned: number): number {
  return Math.max(previous ?? 0, earned);
}

/** One shift of one level, as the save and the map name it: "level-1/2". */
export function shiftKey(levelId: string, shift: number): string {
  return `${levelId}/${shift}`;
}

export function parseShiftKey(key: string): { levelId: string; shift: number } {
  const at = key.lastIndexOf('/');
  return { levelId: key.slice(0, at), shift: Number(key.slice(at + 1)) };
}

/** open: can be played · locked: the shift before it is not finished yet · soon: not made yet */
export type LevelState = 'open' | 'locked' | 'soon';

/**
 * `order`: the shifts along the road of the map, as keys · `built`: those that exist in the game ·
 * `completed`: those the player has finished. The first one is always open.
 */
export function levelStates(order: string[], built: string[], completed: string[]): Record<string, LevelState> {
  const states: Record<string, LevelState> = {};
  order.forEach((id, i) => {
    if (!built.includes(id)) states[id] = 'soon';
    else states[id] = i === 0 || completed.includes(order[i - 1]!) ? 'open' : 'locked';
  });
  return states;
}

/** Where to go next: the first open shift that is not finished; with everything finished, the last open one. */
export function nextShift(order: string[], built: string[], completed: string[]): string | undefined {
  const states = levelStates(order, built, completed);
  const open = order.filter((key) => states[key] === 'open');
  return open.find((key) => !completed.includes(key)) ?? open[open.length - 1];
}
