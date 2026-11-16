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

/** open: can be played · locked: the level before it is not finished yet · soon: not made yet */
export type LevelState = 'open' | 'locked' | 'soon';

/**
 * `order`: level ids along the road of the map · `built`: levels that exist in the game ·
 * `completed`: levels the player has finished. The first level is always open.
 */
export function levelStates(order: string[], built: string[], completed: string[]): Record<string, LevelState> {
  const states: Record<string, LevelState> = {};
  order.forEach((id, i) => {
    if (!built.includes(id)) states[id] = 'soon';
    else states[id] = i === 0 || completed.includes(order[i - 1]!) ? 'open' : 'locked';
  });
  return states;
}
