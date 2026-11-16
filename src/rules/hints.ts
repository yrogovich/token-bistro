import type { Item, KitchenConfig, KitchenState, Recipe } from './kitchen';
import { currentOrder, expectedDish, openOrders, remembers, type ShiftState } from './orders';

/**
 * "What do I do now?" — the next useful press of E for the order that has waited longest.
 * The scene shows it as a marker over the station when the player has been standing still
 * or getting nowhere for a while. It explains controls and recipes; it never plays the level
 * for the player (a vague ticket is pointed back to the window, not solved).
 */

export type HintAction =
  | 'read' // window: read the ticket
  | 'ask' // window: ask a vague customer again
  | 'serve' // window: hand over the dish
  | 'take-dirty' // window sill: pick up a dirty plate
  | 'take' // pantry: take the product
  | 'return' // pantry: put the product back
  | 'put' // table: put down what is in hand
  | 'chop' // table: chop the product
  | 'take-chopped' // table: pick up the chopped product
  | 'plate' // table: put it on the plate (the chopped product, or the base under it)
  | 'pick-up' // table: pick up something needed that was left there
  | 'clear-away' // table: pick up something stale to carry to the trash
  | 'cook' // stove: into the pot
  | 'take-dish' // stove: serve the pot onto the plate
  | 'take-plate' // rack: take a clean plate
  | 'return-plate' // rack: put the clean plate back
  | 'to-sink' // basin: put the dirty plate in
  | 'wash' // basin: wash a plate
  | 'trash' // trash: throw away what is in hand
  | 'sweep' // broom
  | 'compact'; // note

export interface Hint {
  station: 'window' | 'pantry' | 'table' | 'stove' | 'sink' | 'trash' | 'tool';
  action: HintAction;
  /** pantry: which product */
  item?: string;
  /** table: which cell (absent = any cell) */
  slot?: number;
  burner?: number;
  /** sink: which end; window: 'plates' for the sill's plates end */
  spot?: 'rack' | 'basin' | 'plates';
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
const SERVE: Hint = { station: 'window', action: 'serve' };

function cellOf(k: KitchenState, match: (item: Item) => boolean): number {
  return k.cells.findIndex((c) => c !== null && match(c));
}

const isPlate = (item: Item | null, ref: string): boolean => item?.kind === 'plate' && item.ref === ref;

/** The table is full and something has to go. */
function tidy(k: KitchenState, ctx: HintContext): Hint | null {
  if (ctx.tools.includes('note')) return { station: 'tool', action: 'compact', tool: 'note' };
  if (ctx.tools.includes('broom')) return { station: 'tool', action: 'sweep', tool: 'broom' };
  const slot = cellOf(k, (c) => c.kind === 'leftover');
  return slot === -1 ? null : { station: 'table', action: 'clear-away', slot };
}

/** A clean plate is needed and the hands are free: the nearest way to one. */
function fetchPlate(k: KitchenState): Hint | null {
  const ready = cellOf(k, (c) => isPlate(c, 'clean'));
  if (ready !== -1) return { station: 'table', action: 'pick-up', slot: ready };
  if (k.plates.clean > 0) return { station: 'sink', action: 'take-plate', spot: 'rack' };
  if (k.plates.dirty > 0) return { station: 'sink', action: 'wash', spot: 'basin' };
  if (k.plates.sill > 0) return { station: 'window', action: 'take-dirty', spot: 'plates' };
  const onTable = cellOf(k, (c) => c.kind === 'plate');
  return onTable === -1 ? null : { station: 'table', action: 'pick-up', slot: onTable };
}

/**
 * A dish put together on the plate (a sandwich): chop the product, bring the base, put the
 * base on a plate, then the chopped product on top. Called once it is known what to cook.
 */
function assemble(k: KitchenState, recipe: Recipe, target: string, ctx: HintContext, setDown: () => Hint): Hint | null {
  const base = recipe.base!;
  const hand = k.hand;
  const free = k.cells.findIndex((c) => c === null);
  const full = free === -1;
  const loaded = (item: Item | null): boolean => item?.kind === 'plate' && item.ref === base;
  const at = (slot: number): Hint => ({ station: 'table', action: 'plate', slot });

  const dishOnTable = cellOf(k, (c) => c.kind === 'dish' && c.ref === target);
  const chopped = cellOf(k, (c) => c.kind === 'chopped' && c.ref === recipe.chop);
  const raw = cellOf(k, (c) => c.kind === 'ingredient' && c.ref === recipe.chop);
  const whole = cellOf(k, (c) => c.kind === 'ingredient' && c.ref === base);
  const loadedPlate = cellOf(k, loaded);
  const cleanPlate = cellOf(k, (c) => isPlate(c, 'clean'));

  if (hand) {
    if (loaded(hand)) return chopped !== -1 ? at(chopped) : setDown();
    if (isPlate(hand, 'clean')) return whole !== -1 && loadedPlate === -1 ? at(whole) : setDown();
    if (hand.kind === 'chopped') {
      if (hand.ref !== recipe.chop) return TRASH;
      return loadedPlate !== -1 ? at(loadedPlate) : setDown();
    }
    if (hand.kind === 'ingredient') {
      if (hand.ref === recipe.chop && chopped === -1 && raw === -1 && !full) return { station: 'table', action: 'put', slot: free };
      if (hand.ref === base && whole === -1 && loadedPlate === -1) {
        if (cleanPlate !== -1) return at(cleanPlate);
        if (!full) return { station: 'table', action: 'put', slot: free };
      }
      return { station: 'pantry', action: 'return', item: hand.ref };
    }
    return setDown();
  }

  if (dishOnTable !== -1) return { station: 'table', action: 'pick-up', slot: dishOnTable };
  if (chopped === -1) {
    if (raw !== -1) return { station: 'table', action: 'chop', slot: raw };
    return full ? tidy(k, ctx) : { station: 'pantry', action: 'take', item: recipe.chop };
  }
  if (loadedPlate !== -1) return { station: 'table', action: 'pick-up', slot: loadedPlate };
  if (whole === -1) return full ? tidy(k, ctx) : { station: 'pantry', action: 'take', item: base };
  return fetchPlate(k);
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
    if (hand?.kind === 'ingredient') return { station: 'pantry', action: 'return', item: hand.ref };
    if (isPlate(hand, 'clean')) return { station: 'sink', action: 'return-plate', spot: 'rack' };
    return TRASH;
  };

  if (hand?.kind === 'leftover') return TRASH;
  if (isPlate(hand, 'dirty')) return { station: 'sink', action: 'to-sink', spot: 'basin' };

  // A finished dish goes to whoever is waiting for it, not only to the first in line.
  if (hand?.kind === 'dish') {
    const known = openOrders(shift).filter((o) => remembers(k, o));
    if (known.some((o) => expectedDish(shift, o) === hand.ref || expectedDish(shift, o) === null)) return SERVE;
    return remembers(k, order) ? TRASH : setDown();
  }

  if (!remembers(k, order)) {
    if (hand) return setDown();
    return full ? tidy(k, ctx) : { station: 'window', action: 'read' };
  }

  let target = expectedDish(shift, order);
  if (target === null) {
    // A vague ticket: what to cook is the player's call, the hint only offers to ask.
    if (!hand) return full ? tidy(k, ctx) : { station: 'window', action: 'ask' };
    target = order.clarifiedDish ?? null;
  }
  const recipe = target ? cfg.recipes[target] : undefined;
  if (!target || !recipe) return null;
  if (recipe.base) return assemble(k, recipe, target, ctx, setDown);
  const base = recipe.chop;
  const cooked = !!recipe.cook;

  const dishOnTable = cellOf(k, (c) => c.kind === 'dish' && c.ref === target);
  const pot = k.burners.findIndex((b) => b !== null && b.dish === target);
  const potReady = pot !== -1 && k.burners[pot]!.remainingSec <= 0;
  const chopped = cellOf(k, (c) => c.kind === 'chopped' && c.ref === base);
  const raw = cellOf(k, (c) => c.kind === 'ingredient' && c.ref === base);
  const started = dishOnTable !== -1 || pot !== -1 || chopped !== -1 || raw !== -1;

  if (hand) {
    if (isPlate(hand, 'clean')) {
      if (cooked) {
        if (potReady) return { station: 'stove', action: 'take-dish', burner: pot };
        // the pot is on: wait next to it with the plate
        return pot !== -1 ? null : setDown();
      }
      return chopped !== -1 ? { station: 'table', action: 'plate', slot: chopped } : setDown();
    }
    switch (hand.kind) {
      case 'chopped': {
        if (hand.ref !== base) return TRASH;
        if (cooked) {
          const burner = k.burners.findIndex((b) => b === null);
          return burner === -1 ? null : { station: 'stove', action: 'cook', burner };
        }
        const plate = cellOf(k, (c) => isPlate(c, 'clean'));
        return plate !== -1 ? { station: 'table', action: 'plate', slot: plate } : setDown();
      }
      case 'ingredient':
        // with a full table the product goes back and something has to be cleared away first
        return hand.ref === base && !started && !full ? { station: 'table', action: 'put', slot: free } : { station: 'pantry', action: 'return', item: hand.ref };
      default:
        return setDown();
    }
  }

  if (dishOnTable !== -1) return { station: 'table', action: 'pick-up', slot: dishOnTable };
  // while the pot is on there is time to fetch the plate
  if (pot !== -1) return fetchPlate(k);
  if (chopped !== -1) return cooked ? { station: 'table', action: 'take-chopped', slot: chopped } : fetchPlate(k);
  if (raw !== -1) return { station: 'table', action: 'chop', slot: raw };
  if (full) return tidy(k, ctx);
  return { station: 'pantry', action: 'take', item: base };
}
