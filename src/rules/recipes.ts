import { partsOf, type Recipe } from './kitchen';

/**
 * A recipe as a row of pictures, left to right: what to take and what to do with it.
 * Shown on the order ticket and in the menu of the day, so a new dish needs no text.
 *
 *   salad:     tomato → knife → plate
 *   soup:      tomato → knife → pot → plate
 *   sandwich:  sausage → knife + bread → plate
 *   club:      sausage + tomato → knife + bread → plate   (everything that is chopped, joined by plus)
 */
export type StripPart =
  | { kind: 'product'; ref: string }
  | { kind: 'step'; ref: 'knife' | 'pot' | 'plate' }
  | { kind: 'join'; ref: 'arrow' | 'plus' };

const ARROW: StripPart = { kind: 'join', ref: 'arrow' };
const PLUS: StripPart = { kind: 'join', ref: 'plus' };

export function recipeStrip(recipe: Recipe): StripPart[] {
  const parts: StripPart[] = partsOf(recipe).flatMap((ref, i): StripPart[] => [...(i ? [PLUS] : []), { kind: 'product', ref }]);
  parts.push(ARROW, { kind: 'step', ref: 'knife' });
  if (recipe.base) parts.push(PLUS, { kind: 'product', ref: recipe.base });
  if (recipe.cook) parts.push(ARROW, { kind: 'step', ref: 'pot' });
  parts.push(ARROW, { kind: 'step', ref: 'plate' });
  return parts;
}
