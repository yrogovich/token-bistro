import type { Recipe } from './kitchen';

/**
 * A recipe as a row of pictures, left to right: what to take and what to do with it.
 * Shown on the order ticket and in the menu of the day, so a new dish needs no text.
 *
 *   salad:     tomato → knife → plate
 *   soup:      tomato → knife → pot → plate
 *   sandwich:  sausage → knife + bread → plate
 *   club:      sausage → knife + bread → plate + tomato → knife
 *
 * A bigger dish (`extra`) is built the way the kitchen builds it: the smaller dish first,
 * on its plate, then each extra product chopped and put on top.
 */
export type StripPart =
  | { kind: 'product'; ref: string }
  | { kind: 'step'; ref: 'knife' | 'pot' | 'plate' }
  | { kind: 'join'; ref: 'arrow' | 'plus' };

const ARROW: StripPart = { kind: 'join', ref: 'arrow' };
const PLUS: StripPart = { kind: 'join', ref: 'plus' };

export function recipeStrip(recipe: Recipe): StripPart[] {
  const parts: StripPart[] = [{ kind: 'product', ref: recipe.chop }, ARROW, { kind: 'step', ref: 'knife' }];
  if (recipe.base) parts.push(PLUS, { kind: 'product', ref: recipe.base });
  if (recipe.cook) parts.push(ARROW, { kind: 'step', ref: 'pot' });
  parts.push(ARROW, { kind: 'step', ref: 'plate' });
  for (const ref of recipe.extra ?? []) parts.push(PLUS, { kind: 'product', ref }, ARROW, { kind: 'step', ref: 'knife' });
  return parts;
}
