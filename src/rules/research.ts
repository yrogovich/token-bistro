import { knownRecipes, type Item, type KitchenState, type Recipe } from './kitchen';
import { clarify, isClarified, isDelegated, openOrders, remainingDishes, remembers, type OrderDef, type ShiftState } from './orders';

/**
 * Looking things up = reading files. Some orders cannot be cooked until something is found out:
 * - "the same as last time" (`recall`): what the customer had is written in the order book;
 * - a dish off the menu (`hidden`): its recipe is in the cookbooks.
 * Both are in the archive. Read by the chef himself, the answer comes with pages he did not need,
 * and all of it lands on his table. The scout and the planner (`sous.ts`) read in the back room and
 * bring back only the answer.
 */

export type Lookup = { kind: 'recall' } | { kind: 'recipe'; dish: string };

/** Pages read along with the answer when the chef searches the archive himself. */
export const WASTED_PAGES = 3;
export const PAGE: Item = { kind: 'leftover', ref: 'page' };

/** What has to be found out before this order can be cooked; null when nothing. */
export function lookupFor(kitchen: KitchenState, shift: ShiftState, recipes: Record<string, Recipe>, order: OrderDef): Lookup | null {
  if (order.recall && !isClarified(shift, order)) return { kind: 'recall' };
  const known = knownRecipes(kitchen);
  const dish = remainingDishes(shift, order).find((d) => recipes[d]?.hidden && !known.includes(d));
  return dish ? { kind: 'recipe', dish } : null;
}

/** How many cells the answer and the wasted pages take. */
export const archiveCells = (): number => 1 + WASTED_PAGES;

export type ArchiveEvent = { type: 'none' } | { type: 'full' } | { type: 'found'; order: OrderDef; lookup: Lookup };

export interface ArchiveResult {
  kitchen: KitchenState;
  shift: ShiftState;
  event: ArchiveEvent;
}

/** The first open order the chef remembers (and has not handed over) that needs something looked up. */
export function orderToLookUp(kitchen: KitchenState, shift: ShiftState, recipes: Record<string, Recipe>): { order: OrderDef; lookup: Lookup } | undefined {
  for (const order of openOrders(shift)) {
    if (!remembers(kitchen, order) || isDelegated(shift, order)) continue;
    const lookup = lookupFor(kitchen, shift, recipes, order);
    if (lookup) return { order, lookup };
  }
  return undefined;
}

/**
 * E at the archive with empty hands: the chef reads until he finds it. The answer (the customer's
 * last order, or the recipe) and the pages read for nothing all go onto the table.
 */
export function useArchive(kitchen: KitchenState, shift: ShiftState, recipes: Record<string, Recipe>): ArchiveResult {
  const none: ArchiveResult = { kitchen, shift, event: { type: 'none' } };
  if (kitchen.hand) return none;
  const found = orderToLookUp(kitchen, shift, recipes);
  if (!found) return none;
  const free = kitchen.cells.flatMap((c, i) => (c === null ? [i] : []));
  if (free.length < archiveCells()) return { ...none, event: { type: 'full' } };

  const answer: Item = found.lookup.kind === 'recall' ? { kind: 'clarification', ref: found.order.id } : { kind: 'recipe', ref: found.lookup.dish };
  const put = [answer, ...Array.from({ length: WASTED_PAGES }, () => PAGE)];
  const cells = [...kitchen.cells];
  put.forEach((item, i) => (cells[free[i]!] = item));
  return {
    kitchen: { ...kitchen, cells },
    shift: found.lookup.kind === 'recall' ? clarify(shift, found.order) : shift,
    event: { type: 'found', order: found.order, lookup: found.lookup },
  };
}
