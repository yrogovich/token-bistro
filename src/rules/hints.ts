import type { Item, KitchenConfig, KitchenState } from './kitchen';
import { currentOrder, expectedDish, remembers, type ShiftState } from './orders';

/**
 * "What do I do now?" — the next useful press of E for the order at the window.
 * The scene shows it as a marker over the station when the player has been standing still
 * or getting nowhere for a while. It explains controls and recipes; it never plays the level
 * for the player (a vague ticket is pointed back to the window, not solved).
 */

export type HintAction =
  | 'read' // window: read the ticket
  | 'ask' // window: ask a vague customer again
  | 'serve' // window: hand over the dish
  | 'take' // pantry: take the product
  | 'return' // pantry: put the product back
  | 'put' // table: put down what is in hand
  | 'chop' // table: chop the product
  | 'take-chopped' // table: pick up the chopped product
  | 'plate' // table: plate what is in hand
  | 'pick-up' // table: pick up a finished dish left there
  | 'clear-away' // table: pick up something stale to carry to the trash
  | 'cook' // stove: into the pot
  | 'take-dish' // stove: take the finished dish
  | 'trash' // trash: throw away what is in hand
  | 'sweep' // broom
  | 'compact'; // note

export interface Hint {
  station: 'window' | 'pantry' | 'table' | 'stove' | 'trash' | 'tool';
  action: HintAction;
  /** pantry: which product */
  item?: string;
  /** table: which cell (absent = any cell) */
  slot?: number;
  burner?: number;
  /** tool: which one */
  tool?: string;
}

export interface HintContext {
  /** a customer is standing at the window (not walking in or out) */
  customerWaiting: boolean;
  /** tools bought in the shop, e.g. "broom", "note" */
  tools: string[];
}

const TRASH: Hint = { station: 'trash', action: 'trash' };

function cellOf(k: KitchenState, match: (item: Item) => boolean): number {
  return k.cells.findIndex((c) => c !== null && match(c));
}

/** The table is full and something has to go. */
function tidy(k: KitchenState, ctx: HintContext): Hint | null {
  if (ctx.tools.includes('note')) return { station: 'tool', action: 'compact', tool: 'note' };
  if (ctx.tools.includes('broom')) return { station: 'tool', action: 'sweep', tool: 'broom' };
  const slot = cellOf(k, (c) => c.kind === 'leftover');
  return slot === -1 ? null : { station: 'table', action: 'clear-away', slot };
}

export function nextStep(k: KitchenState, shift: ShiftState, cfg: KitchenConfig, ctx: HintContext): Hint | null {
  const order = currentOrder(shift);
  if (!order || !ctx.customerWaiting) return null;

  const hand = k.hand;
  const free = k.cells.findIndex((c) => c === null);
  const full = free === -1;
  /** Hands have to be emptied: onto the table if there is room, otherwise away. */
  const setDown = (): Hint => {
    if (!full) return { station: 'table', action: 'put', slot: free };
    return hand?.kind === 'ingredient' ? { station: 'pantry', action: 'return', item: hand.ref } : TRASH;
  };

  if (hand?.kind === 'leftover') return TRASH;

  if (!remembers(k, order)) {
    if (hand) return setDown();
    return full ? tidy(k, ctx) : { station: 'window', action: 'read' };
  }

  let target = expectedDish(shift);
  if (target === null) {
    // A vague ticket: what to cook is the player's call, the hint only offers to ask.
    if (hand?.kind === 'dish') return { station: 'window', action: 'serve' };
    if (!hand) return full ? tidy(k, ctx) : { station: 'window', action: 'ask' };
    target = order.clarifiedDish ?? null;
  }
  const recipe = target ? cfg.recipes[target] : undefined;
  const base = recipe?.steps[0];
  if (!target || !recipe || !base) return null;
  const cooked = recipe.steps.includes('cook');

  const dishOnTable = cellOf(k, (c) => c.kind === 'dish' && c.ref === target);
  const pot = k.burners.findIndex((b) => b !== null && b.dish === target);
  const chopped = cellOf(k, (c) => c.kind === 'chopped' && c.ref === base);
  const raw = cellOf(k, (c) => c.kind === 'ingredient' && c.ref === base);

  if (hand) {
    switch (hand.kind) {
      case 'dish':
        return hand.ref === target ? { station: 'window', action: 'serve' } : TRASH;
      case 'chopped': {
        if (hand.ref !== base) return TRASH;
        if (!cooked) return { station: 'table', action: 'plate' };
        const burner = k.burners.findIndex((b) => b === null);
        return burner === -1 ? null : { station: 'stove', action: 'cook', burner };
      }
      case 'ingredient': {
        const needed = hand.ref === base && dishOnTable === -1 && pot === -1 && chopped === -1 && raw === -1;
        return needed && !full ? { station: 'table', action: 'put', slot: free } : { station: 'pantry', action: 'return', item: hand.ref };
      }
      default:
        return setDown();
    }
  }

  if (dishOnTable !== -1) return { station: 'table', action: 'pick-up', slot: dishOnTable };
  if (pot !== -1) return k.burners[pot]!.remainingSec <= 0 ? { station: 'stove', action: 'take-dish', burner: pot } : null;
  if (chopped !== -1) return { station: 'table', action: 'take-chopped', slot: chopped };
  if (raw !== -1) return { station: 'table', action: 'chop', slot: raw };
  if (full) return tidy(k, ctx);
  return { station: 'pantry', action: 'take', item: base };
}
