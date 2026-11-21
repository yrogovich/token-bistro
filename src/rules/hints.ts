import { cardOnShelf, grownDish, partsOf, withKnown, type Item, type KitchenConfig, type KitchenState, type Recipe } from './kitchen';
import { expectedDish, isBanquet, openOrders, remainingDishes, remembers, type OrderDef, type ShiftState } from './orders';
import { archiveCells, lookupFor } from './research';
import { FREE, inBackRoom, refusal, resultCells, type Crew, type HelperConfig, type Role } from './sous';

/**
 * "What do I do now?" — the next useful press of E for the order that has waited longest.
 * The scene shows it as a marker over the station when the player has been standing still
 * or getting nowhere for a while. It explains controls and recipes; it never plays the level
 * for the player (a vague ticket is pointed back to the window, not solved).
 *
 * With helpers hired for the back room, the ticket is carried to the one whose job it is: a banquet
 * to the master, "the same as last time" to the scout, a dish off the menu to the planner. What they
 * bring back is fetched as soon as it is out. Without them, what has to be looked up is read in the
 * archive. Everything else is cooked by the chef.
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
  | 'take-card' // shelf: take the recipe card
  | 'return-card' // shelf: put the card back
  | 'by-card' // table: make the dish by the card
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
  | 'compact' // note
  | 'take-ticket' // table: pick up the read ticket to hand it over
  | 'hand-over' // the pass: give the ticket to a helper
  | 'take-back' // the pass: take what a helper has brought out
  | 'look-up'; // archive: search the order book / the cookbooks

export interface Hint {
  station: 'window' | 'pantry' | 'table' | 'stove' | 'sink' | 'trash' | 'tool' | 'shelf' | 'back-room' | 'archive';
  action: HintAction;
  /** pantry: which product; shelf: which dish's card */
  item?: string;
  /** table: which cell (absent = any cell) */
  slot?: number;
  burner?: number;
  /** sink: which end; window: 'plates' for the sill's plates end */
  spot?: 'rack' | 'basin' | 'plates';
  /** tool: which one */
  tool?: string;
  /** back room: which helper (shop id) */
  helper?: string;
}

export interface HintContext {
  /** a customer is standing at the window (not walking in or out) */
  customerWaiting: boolean;
  /** tools bought in the shop, e.g. "broom", "note", "recipes" (the recipe cards), "sous-chef" */
  tools: string[];
  /** the helpers hired for the back room (by shop id), and what each of them is doing */
  helpers?: Record<string, HelperConfig>;
  crew?: Crew;
}

const TRASH: Hint = { station: 'trash', action: 'trash' };
const SERVE: Hint = { station: 'window', action: 'serve' };
const ARCHIVE: Hint = { station: 'archive', action: 'look-up' };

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

  // Put together without a plate: it only needs one now.
  const bare = (item: Item | null): boolean => item?.kind === 'assembled' && item.ref === target;
  const bareOnTable = cellOf(k, (c) => bare(c));
  if (bare(hand)) {
    if (cleanPlate !== -1) return at(cleanPlate);
    return k.plates.clean > 0 ? { station: 'sink', action: 'plate', spot: 'rack' } : setDown();
  }
  if (bareOnTable !== -1) {
    if (!hand) return fetchPlate(k);
    return isPlate(hand, 'clean') ? at(bareOnTable) : setDown();
  }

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

/** Is `dish` a smaller dish that `target` grows out of (same plate, fewer products)? */
function isStage(cfg: KitchenConfig, dish: string, target: string): boolean {
  const a = cfg.recipes[dish];
  const b = cfg.recipes[target];
  if (!a || !b || dish === target || a.cook || b.cook || a.base !== b.base) return false;
  return partsOf(a).length < partsOf(b).length && partsOf(a).every((p) => partsOf(b).includes(p));
}

/**
 * A dish of several chopped products: chop them all first, then carry the plate along them,
 * so the dish never has to be put down half made.
 */
function compose(k: KitchenState, cfg: KitchenConfig, recipe: Recipe, target: string, ctx: HintContext, setDown: () => Hint): Hint | null {
  const hand = k.hand;
  const free = k.cells.findIndex((c) => c === null);
  const full = free === -1;
  const parts = partsOf(recipe);
  const base = recipe.base;
  const at = (slot: number): Hint => ({ station: 'table', action: 'plate', slot });
  const choppedAt = (p: string): number => cellOf(k, (c) => c.kind === 'chopped' && c.ref === p);
  const rawAt = (p: string): number => cellOf(k, (c) => c.kind === 'ingredient' && c.ref === p);
  const stage = (item: Item | null): boolean => item?.kind === 'dish' && isStage(cfg, item.ref, target);
  /** the next chopped product on the table that may go onto this dish */
  const nextOnto = (dish: string): number =>
    cellOf(k, (c) => {
      if (c.kind !== 'chopped') return false;
      const grown = grownDish(cfg, dish, c.ref);
      return grown === target || (grown !== undefined && isStage(cfg, grown, target));
    });
  /** the dish one chopped product makes on a bare plate (or on the base), if the target grows out of it */
  const seed = (p: string): string | undefined =>
    Object.entries(cfg.recipes).find(([id, r]) => !r.cook && r.base === base && !r.extra?.length && r.chop === p && isStage(cfg, id, target))?.[0];

  const dishOnTable = cellOf(k, (c) => c.kind === 'dish' && c.ref === target);
  if (!hand && dishOnTable !== -1) return { station: 'table', action: 'pick-up', slot: dishOnTable };

  if (hand && stage(hand)) {
    const next = nextOnto(hand.ref);
    return next !== -1 ? at(next) : setDown();
  }
  const stageCell = cellOf(k, stage);
  const made = stageCell === -1 ? [] : partsOf(cfg.recipes[k.cells[stageCell]!.ref]!);
  const missing = parts.filter((p) => !made.includes(p) && choppedAt(p) === -1);
  const loaded = (item: Item | null): boolean => base !== undefined && item?.kind === 'plate' && item.ref === base;
  const loadedCell = cellOf(k, loaded);
  const wholeCell = base === undefined ? -1 : rawAt(base);
  const baseReady = base === undefined || stageCell !== -1 || loadedCell !== -1 || wholeCell !== -1;

  if (hand) {
    if (hand.kind === 'ingredient') {
      if (missing.includes(hand.ref) && rawAt(hand.ref) === -1 && !full) return { station: 'table', action: 'put', slot: free };
      if (hand.ref === base && !baseReady && !full) return { station: 'table', action: 'put', slot: free };
      return { station: 'pantry', action: 'return', item: hand.ref };
    }
    if (hand.kind === 'chopped') {
      if (stageCell !== -1 && nextOntoHand(cfg, k.cells[stageCell]!.ref, hand.ref, target)) return at(stageCell);
      return parts.includes(hand.ref) ? setDown() : TRASH;
    }
    if (loaded(hand)) {
      const first = parts.find((p) => choppedAt(p) !== -1 && seed(p));
      return first ? at(choppedAt(first)) : setDown();
    }
    if (isPlate(hand, 'clean') && stageCell === -1 && missing.length === 0) {
      if (base !== undefined) return wholeCell !== -1 ? at(wholeCell) : setDown();
      const first = parts.find((p) => choppedAt(p) !== -1 && seed(p));
      return first ? at(choppedAt(first)) : setDown();
    }
    return setDown();
  }

  for (const p of missing) {
    const raw = rawAt(p);
    if (raw !== -1) return { station: 'table', action: 'chop', slot: raw };
  }
  if (missing.length) return full ? tidy(k, ctx) : { station: 'pantry', action: 'take', item: missing[0] };
  if (stageCell !== -1) return { station: 'table', action: 'pick-up', slot: stageCell };
  if (!baseReady) return full ? tidy(k, ctx) : { station: 'pantry', action: 'take', item: base };
  if (loadedCell !== -1) return { station: 'table', action: 'pick-up', slot: loadedCell };
  return fetchPlate(k);
}

function nextOntoHand(cfg: KitchenConfig, dish: string, product: string, target: string): boolean {
  const grown = grownDish(cfg, dish, product);
  return grown === target || (grown !== undefined && isStage(cfg, grown, target));
}

/**
 * The dish has a recipe card and the cards are bought: card onto the table, a clean plate, one press.
 * `undefined`: no way to use the card right now (the table is full and nothing can be cleared), cook by hand.
 */
function byCard(k: KitchenState, cfg: KitchenConfig, target: string, ctx: HintContext, setDown: () => Hint): Hint | null | undefined {
  const hand = k.hand;
  const free = k.cells.findIndex((c) => c === null);
  const full = free === -1;
  const cardCell = cellOf(k, (c) => c.kind === 'card' && c.ref === target);

  if (hand?.kind === 'card') {
    if (hand.ref === target && cardCell === -1 && !full) return { station: 'table', action: 'put', slot: free };
    return { station: 'shelf', action: 'return-card', item: hand.ref };
  }
  if (cardCell !== -1) {
    if (!hand) return fetchPlate(k);
    return isPlate(hand, 'clean') ? { station: 'table', action: 'by-card', slot: cardCell } : setDown();
  }
  if (!cardOnShelf(k, cfg, target)) return undefined;
  if (hand) return setDown();
  if (full) return tidy(k, ctx) ?? undefined;
  return { station: 'shelf', action: 'take-card', item: target };
}

/**
 * The helper whose job this order is, if he is hired and free: something to look up goes to the one
 * who reads (the scout, the planner), a banquet to the master. A single dish is never worth his fee.
 */
function helperFor(k: KitchenState, shift: ShiftState, recipes: Record<string, Recipe>, order: OrderDef, ctx: HintContext): string | undefined {
  const lookup = lookupFor(k, shift, recipes, order);
  const want: Role | null = lookup?.kind === 'recall' ? 'find' : lookup?.kind === 'recipe' ? 'plan' : isBanquet(order) ? 'cook' : null;
  if (!want) return undefined;
  const crew = ctx.crew ?? {};
  return Object.entries(ctx.helpers ?? {}).find(
    ([id, h]) => h.role === want && (crew[id] ?? FREE).status === 'free' && !refusal(k, shift, recipes, h, order),
  )?.[0];
}

export function nextStep(k: KitchenState, shift: ShiftState, all: KitchenConfig, ctx: HintContext): Hint | null {
  const open = openOrders(shift);
  if (open.length === 0 || !ctx.customerWaiting) return null;
  const crew = ctx.crew ?? {};
  // the dishes off the menu are cooked only once their recipe is on the table
  const cfg = withKnown(all, k);
  const freeCells = k.cells.filter((c) => c === null).length;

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

  // The back room's work: what is out is fetched first, a job for a helper goes to him.
  if (hand?.kind === 'tray') {
    const mine = open.find((o) => o.id === hand.ref);
    if (!mine) return TRASH;
    return remembers(k, mine) ? SERVE : setDown();
  }
  if (!hand) {
    for (const [id, h] of Object.entries(crew)) {
      const role = ctx.helpers?.[id]?.role;
      if (!role || h.status !== 'ready') continue;
      if (freeCells >= resultCells(role)) return { station: 'back-room', action: 'take-back', helper: id };
      const room = tidy(k, ctx);
      if (room) return room;
    }
  }
  const ticketOf = (o: OrderDef): number => cellOf(k, (c) => c.kind === 'ticket' && c.ref === o.id);
  const job = open.find((o) => helperFor(k, shift, all.recipes, o, ctx) && (hand?.kind === 'ticket' ? hand.ref === o.id : !hand && ticketOf(o) !== -1));
  if (job) return hand ? { station: 'back-room', action: 'hand-over', helper: helperFor(k, shift, all.recipes, job, ctx) } : { station: 'table', action: 'take-ticket', slot: ticketOf(job) };
  // a ticket picked up for nothing goes back where it lay
  if (hand?.kind === 'ticket') return setDown();

  // The orders in the back room are the helpers'; the chef cooks the first of the others.
  const order = open.find((o) => !inBackRoom(crew, shift, o));
  if (!order) return null;

  // A finished dish goes to whoever is waiting for it, not only to the first in line.
  if (hand?.kind === 'dish') {
    const known = open.filter((o) => remembers(k, o));
    if (known.some((o) => remainingDishes(shift, o).includes(hand.ref) || expectedDish(shift, o) === null)) return SERVE;
    const goal = remembers(k, order) ? (expectedDish(shift, order) ?? order.clarifiedDish ?? null) : null;
    // a smaller dish on its way to a bigger one is not a mistake
    if (!goal || !isStage(cfg, hand.ref, goal)) return remembers(k, order) ? TRASH : setDown();
  }
  if (hand?.kind === 'card' && !remembers(k, order)) return { station: 'shelf', action: 'return-card', item: hand.ref };

  if (!remembers(k, order)) {
    if (hand) return setDown();
    return full ? tidy(k, ctx) : { station: 'window', action: 'read' };
  }

  // Something to find out first, and nobody to send: the chef reads the archive himself.
  if (lookupFor(k, shift, all.recipes, order)) {
    if (hand) return setDown();
    return freeCells >= archiveCells() ? ARCHIVE : tidy(k, ctx);
  }

  let target = expectedDish(shift, order);
  if (target === null) {
    // A vague ticket: what to cook is the player's call, the hint only offers to ask.
    if (!hand) return full ? tidy(k, ctx) : { station: 'window', action: 'ask' };
    target = order.clarifiedDish ?? null;
  }
  const recipe = target ? cfg.recipes[target] : undefined;
  if (!target || !recipe) return null;
  if (ctx.tools.includes('recipes') && recipe.cardSec !== undefined) {
    const viaCard = byCard(k, cfg, target, ctx, setDown);
    if (viaCard !== undefined) return viaCard;
  }
  if (recipe.extra?.length) return compose(k, cfg, recipe, target, ctx, setDown);
  if (recipe.base) return assemble(k, recipe, target, ctx, setDown);
  return single(k, recipe, target, ctx, setDown);
}

/** One product: chopped and plated, or chopped, cooked in a pot and plated. */
function single(k: KitchenState, recipe: Recipe, target: string, ctx: HintContext, setDown: () => Hint): Hint | null {
  const hand = k.hand;
  const free = k.cells.findIndex((c) => c === null);
  const full = free === -1;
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
