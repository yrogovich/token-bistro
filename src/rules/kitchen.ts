import { clear, compact, type Slot, type TableConfig, type TableState } from './table';

/**
 * The interaction loop: what happens when the chef presses E at a station.
 * Pure state machine, no Phaser. The scene decides *which* station / slot is targeted,
 * these functions decide what the action does.
 *
 * The table has fixed cells (so items keep their place on screen); `tableOf` projects
 * them onto the TableState that table.ts rules (status, speed, /clear, /compact) work with.
 *
 * Products are chopped on the table and the scraps stay in the cell; dishes are served on
 * plates from the rack by the sink. A recipe with a `base` (bread for a sandwich) is put
 * together on the plate: the base first, the chopped product on top. Or without a plate at
 * first: the chopped product straight into the base (`assembled`), and that onto a plate.
 *
 * A bigger dish (`extra`) grows out of a smaller one: one more chopped product put onto a dish
 * that is already on its plate (tomato salad + cucumber, sandwich + tomato).
 *
 * A recipe card (`cardSec`) is the same route written down once: taken from the shelf and put
 * on the table, it turns the whole route into one press with a clean plate in hand.
 *
 * A dish that is not on the menu (`hidden`) can only be made while its recipe lies on the table:
 * read in the archive, or brought by the planner. Without it the chef does not know the way.
 */

export type Item = Slot;

export interface Recipe {
  /** the product that goes under the knife */
  chop: string;
  /** a product that goes onto the plate whole, before the chopped one (bread) */
  base?: string;
  /** more products, each chopped and put onto the dish made of the ones before (never with `cook`) */
  extra?: string[];
  /** the chopped product goes through a pot on the stove */
  cook?: boolean;
  chopSec?: number;
  cookSec?: number;
  /** there is a recipe card for this dish: seconds the chef needs to make it by the card */
  cardSec?: number;
  /** not on the menu: made only while its recipe (a `recipe` item) lies on the table */
  hidden?: boolean;
}

export interface KitchenConfig {
  table: TableConfig;
  burners: number;
  recipes: Record<string, Recipe>;
  defaultChopSec: number;
  defaultCookSec: number;
  /** how many plates the kitchen owns */
  plates: number;
  washSec: number;
}

export interface Burner {
  /** what went into the pot, e.g. "tomato" */
  ref: string;
  /** what comes out, e.g. "tomato-soup" */
  dish: string;
  remainingSec: number;
  totalSec: number;
}

/** Where the plates that are not being carried (or lying on the table) are. */
export interface Plates {
  /** on the rack by the sink, ready to take */
  clean: number;
  /** in the sink, waiting to be washed */
  dirty: number;
  /** on the window sill: left by customers who have eaten */
  sill: number;
}

export interface KitchenState {
  /** The chef carries one item at a time. An item in hand does NOT occupy the table. */
  hand: Item | null;
  cells: (Item | null)[];
  burners: (Burner | null)[];
  plates: Plates;
  delivered: string[];
}

export type KitchenEvent =
  | { type: 'none' }
  | { type: 'picked'; item: Item }
  | { type: 'placed'; slot: number }
  | { type: 'returned' }
  | { type: 'full' }
  | { type: 'chop-start'; slot: number; sec: number }
  | { type: 'recipe-start'; slot: number; sec: number; dish: string }
  | { type: 'card-returned' }
  | { type: 'plated'; dish: string }
  | { type: 'cooking'; burner: number }
  | { type: 'not-ready' }
  | { type: 'burners-busy' }
  | { type: 'no-recipe' }
  | { type: 'needs-chop' }
  | { type: 'needs-plate' }
  | { type: 'needs-base'; base: string }
  | { type: 'no-plates' }
  | { type: 'plate-returned' }
  | { type: 'in-sink' }
  | { type: 'wash-start'; sec: number }
  | { type: 'keep-plate' }
  | { type: 'delivered'; dish: string }
  | { type: 'trashed'; item: Item }
  | { type: 'swept'; count: number }
  | { type: 'compacted'; count: number };

export interface Result {
  state: KitchenState;
  event: KitchenEvent;
}

const NONE: KitchenEvent = { type: 'none' };
export const CLEAN_PLATE: Item = { kind: 'plate', ref: 'clean' };
export const DIRTY_PLATE: Item = { kind: 'plate', ref: 'dirty' };

export function createKitchen(cfg: KitchenConfig): KitchenState {
  return {
    hand: null,
    cells: Array.from({ length: cfg.table.capacity }, () => null),
    burners: Array.from({ length: cfg.burners }, () => null),
    plates: { clean: cfg.plates, dirty: 0, sill: 0 },
    delivered: [],
  };
}

/** Dishes off the menu whose recipe lies on the table right now. */
export function knownRecipes(state: KitchenState): string[] {
  return state.cells.filter((c): c is Item => c?.kind === 'recipe').map((c) => c.ref);
}

/** The recipes the chef can follow right now: the menu, and the dishes off it whose recipe is on the table. */
export function withKnown(cfg: KitchenConfig, state: KitchenState): KitchenConfig {
  if (!Object.values(cfg.recipes).some((r) => r.hidden)) return cfg;
  const known = knownRecipes(state);
  return { ...cfg, recipes: Object.fromEntries(Object.entries(cfg.recipes).filter(([id, r]) => !r.hidden || known.includes(id))) };
}

export function tableOf(state: KitchenState): TableState {
  return { slots: state.cells.filter((c): c is Item => c !== null) };
}

const isPlate = (item: Item | null, ref: 'clean' | 'dirty'): boolean => item?.kind === 'plate' && item.ref === ref;

/** A plate with a recipe's base on it (bread), waiting for the chopped product. */
const plateWith = (base: string): Item => ({ kind: 'plate', ref: base });
const isLoadedPlate = (item: Item | null): item is Item => item?.kind === 'plate' && item.ref !== 'clean' && item.ref !== 'dirty';

/** The recipe a chopped product turns into: straight onto a plate, through a pot, or on top of `base`. */
function findRecipe(cfg: KitchenConfig, ref: string, cooked: boolean, base?: string): [string, Recipe] | undefined {
  return Object.entries(cfg.recipes).find(([, r]) => r.chop === ref && !r.extra?.length && !!r.cook === cooked && r.base === base);
}

/** Every product that goes under the knife for this dish. */
export const partsOf = (recipe: Recipe): string[] => [recipe.chop, ...(recipe.extra ?? [])];

/** The dish that `dish` becomes when one more chopped product is put onto it. */
export function grownDish(cfg: KitchenConfig, dish: string, product: string): string | undefined {
  const from = cfg.recipes[dish];
  if (!from || from.cook || partsOf(from).includes(product)) return undefined;
  const want = [...partsOf(from), product].sort().join();
  return Object.entries(cfg.recipes).find(([, r]) => !r.cook && r.base === from.base && [...partsOf(r)].sort().join() === want)?.[0];
}

function chopSecFor(cfg: KitchenConfig, ref: string): number {
  const recipe = Object.values(cfg.recipes).find((r) => partsOf(r).includes(ref));
  return recipe?.chopSec ?? cfg.defaultChopSec;
}

/** May a raw product be chopped? Not one that only ever goes in whole (bread). */
export function isChoppable(cfg: KitchenConfig, ref: string): boolean {
  return !staysWhole(cfg, ref);
}

const isBase = (cfg: KitchenConfig, ref: string): boolean => Object.values(cfg.recipes).some((r) => r.base === ref);
/** A product that is only ever a base is never chopped. */
const staysWhole = (cfg: KitchenConfig, ref: string): boolean => isBase(cfg, ref) && !Object.values(cfg.recipes).some((r) => partsOf(r).includes(ref));

function withCell(state: KitchenState, slot: number, item: Item | null): (Item | null)[] {
  return state.cells.map((c, i) => (i === slot ? item : c));
}

/** Pantry crate: empty hands take a product; a raw product in hand goes back. */
export function usePantry(state: KitchenState, item: string): Result {
  if (!state.hand) {
    const picked: Item = { kind: 'ingredient', ref: item };
    return { state: { ...state, hand: picked }, event: { type: 'picked', item: picked } };
  }
  if (state.hand.kind === 'ingredient') {
    return { state: { ...state, hand: null }, event: { type: 'returned' } };
  }
  return { state, event: NONE };
}

/**
 * Work table, targeting one cell.
 * - empty hands + raw product       -> start chopping (scene waits, then calls finishChop)
 * - empty hands + chopped           -> take it; the scraps stay in the cell
 * - clean plate in hand + chopped   -> plate it (a dish that needs no cooking); the scraps stay in the cell
 * - chopped in hand + a clean plate lying in the cell -> the same dish, the cell is freed
 * - a base (bread) and a clean plate, one in hand and one in the cell -> the plate with the base, in hand
 * - that plate and the chopped product, one in hand and one in the cell -> the dish, in hand
 * - the chopped product and its base with no plate, one in hand and one in the cell -> `assembled`, in hand
 * - `assembled` and a clean plate, one in hand and one in the cell -> the dish, in hand
 * - a dish and one more chopped product of a bigger dish, one in hand and one in the cell -> the bigger dish, in hand
 * - clean plate in hand + a recipe card -> the dish made by the card (scene waits, then calls finishRecipe)
 * - empty hands + anything else     -> pick it up
 * - anything else in hand           -> put it down; refused when the table is full
 */
export function useTable(state: KitchenState, all: KitchenConfig, slot: number): Result {
  if (slot < 0 || slot >= state.cells.length) return { state, event: NONE };
  const cfg = withKnown(all, state);
  const cell = state.cells[slot] ?? null;
  const hand = state.hand;

  if (!hand) {
    if (!cell || cell.kind === 'rules') return { state, event: NONE };
    if (cell.kind === 'ingredient' && !staysWhole(cfg, cell.ref)) return { state, event: { type: 'chop-start', slot, sec: chopSecFor(cfg, cell.ref) } };
    if (cell.kind === 'chopped') {
      return {
        state: { ...state, hand: cell, cells: withCell(state, slot, { kind: 'leftover', ref: cell.ref }) },
        event: { type: 'picked', item: cell },
      };
    }
    return { state: { ...state, hand: cell, cells: withCell(state, slot, null) }, event: { type: 'picked', item: cell } };
  }

  // By the card: the whole route in one go.
  if (isPlate(hand, 'clean') && cell?.kind === 'card') {
    const sec = cfg.recipes[cell.ref]?.cardSec;
    if (sec !== undefined) return { state, event: { type: 'recipe-start', slot, sec, dish: cell.ref } };
  }

  // One more product onto a dish that is already on its plate.
  if (hand.kind === 'dish' && cell?.kind === 'chopped') {
    const dish = grownDish(cfg, hand.ref, cell.ref);
    if (dish) {
      return {
        state: { ...state, hand: { kind: 'dish', ref: dish }, cells: withCell(state, slot, { kind: 'leftover', ref: cell.ref }) },
        event: { type: 'plated', dish },
      };
    }
  }
  if (hand.kind === 'chopped' && cell?.kind === 'dish') {
    const dish = grownDish(cfg, cell.ref, hand.ref);
    if (dish) return { state: { ...state, hand: { kind: 'dish', ref: dish }, cells: withCell(state, slot, null) }, event: { type: 'plated', dish } };
  }

  // Without a plate: the chopped product goes into its base, the plate comes after.
  if (hand.kind === 'chopped' && cell?.kind === 'ingredient') {
    const recipe = findRecipe(cfg, hand.ref, false, cell.ref);
    if (recipe) {
      const made: Item = { kind: 'assembled', ref: recipe[0] };
      return { state: { ...state, hand: made, cells: withCell(state, slot, null) }, event: { type: 'picked', item: made } };
    }
  }
  if (hand.kind === 'ingredient' && cell?.kind === 'chopped') {
    const recipe = findRecipe(cfg, cell.ref, false, hand.ref);
    if (recipe) {
      const made: Item = { kind: 'assembled', ref: recipe[0] };
      return { state: { ...state, hand: made, cells: withCell(state, slot, { kind: 'leftover', ref: cell.ref }) }, event: { type: 'picked', item: made } };
    }
  }
  if ((hand.kind === 'assembled' && isPlate(cell, 'clean')) || (isPlate(hand, 'clean') && cell?.kind === 'assembled')) {
    const dish = hand.kind === 'assembled' ? hand.ref : cell!.ref;
    return { state: { ...state, hand: { kind: 'dish', ref: dish }, cells: withCell(state, slot, null) }, event: { type: 'plated', dish } };
  }

  // Putting a dish together on the plate: the base first, the chopped product on top.
  if (isPlate(hand, 'clean') && cell?.kind === 'ingredient' && isBase(cfg, cell.ref)) {
    const loaded = plateWith(cell.ref);
    return { state: { ...state, hand: loaded, cells: withCell(state, slot, null) }, event: { type: 'picked', item: loaded } };
  }
  if (hand.kind === 'ingredient' && isBase(cfg, hand.ref) && isPlate(cell, 'clean')) {
    const loaded = plateWith(hand.ref);
    return { state: { ...state, hand: loaded, cells: withCell(state, slot, null) }, event: { type: 'picked', item: loaded } };
  }
  if (isLoadedPlate(hand) && cell?.kind === 'chopped') {
    const recipe = findRecipe(cfg, cell.ref, false, hand.ref);
    if (recipe) {
      return {
        state: { ...state, hand: { kind: 'dish', ref: recipe[0] }, cells: withCell(state, slot, { kind: 'leftover', ref: cell.ref }) },
        event: { type: 'plated', dish: recipe[0] },
      };
    }
  }
  if (hand.kind === 'chopped' && isLoadedPlate(cell)) {
    const recipe = findRecipe(cfg, hand.ref, false, cell.ref);
    if (recipe) {
      return { state: { ...state, hand: { kind: 'dish', ref: recipe[0] }, cells: withCell(state, slot, null) }, event: { type: 'plated', dish: recipe[0] } };
    }
  }

  if (isPlate(hand, 'clean') && cell?.kind === 'chopped') {
    const recipe = findRecipe(cfg, cell.ref, false);
    if (recipe) {
      return {
        state: { ...state, hand: { kind: 'dish', ref: recipe[0] }, cells: withCell(state, slot, { kind: 'leftover', ref: cell.ref }) },
        event: { type: 'plated', dish: recipe[0] },
      };
    }
    // it only goes onto a plate that already has its base
    const needs = Object.values(cfg.recipes).find((r) => r.chop === cell.ref && !r.cook && r.base);
    if (needs?.base) return { state, event: { type: 'needs-base', base: needs.base } };
  }
  if (hand.kind === 'chopped' && isPlate(cell, 'clean')) {
    const recipe = findRecipe(cfg, hand.ref, false);
    if (recipe) {
      return { state: { ...state, hand: { kind: 'dish', ref: recipe[0] }, cells: withCell(state, slot, null) }, event: { type: 'plated', dish: recipe[0] } };
    }
  }

  const target = cell === null ? slot : state.cells.findIndex((c) => c === null);
  if (target === -1) return { state, event: { type: 'full' } };
  return { state: { ...state, hand: null, cells: withCell(state, target, hand) }, event: { type: 'placed', slot: target } };
}

export function finishChop(state: KitchenState, slot: number): KitchenState {
  const cell = state.cells[slot];
  if (!cell || cell.kind !== 'ingredient') return state;
  return { ...state, cells: withCell(state, slot, { kind: 'chopped', ref: cell.ref }) };
}

/** The dish made by the card: the clean plate in hand comes back with the dish on it. The card stays on the table. */
export function finishRecipe(state: KitchenState, slot: number): KitchenState {
  const cell = state.cells[slot];
  if (!cell || cell.kind !== 'card' || !isPlate(state.hand, 'clean')) return state;
  return { ...state, hand: { kind: 'dish', ref: cell.ref } };
}

/** Is the recipe card for this dish standing on the shelf (not carried, not on the table)? */
export function cardOnShelf(state: KitchenState, cfg: KitchenConfig, dish: string): boolean {
  const here = (item: Item | null): boolean => item?.kind === 'card' && item.ref === dish;
  return cfg.recipes[dish]?.cardSec !== undefined && !here(state.hand) && !state.cells.some(here);
}

/** Shelf of recipe cards: empty hands take the card for `dish`; a card in hand goes back. */
export function useShelf(state: KitchenState, cfg: KitchenConfig, dish: string): Result {
  if (state.hand?.kind === 'card') return { state: { ...state, hand: null }, event: { type: 'card-returned' } };
  if (state.hand || !cardOnShelf(state, cfg, dish)) return { state, event: NONE };
  const card: Item = { kind: 'card', ref: dish };
  return { state: { ...state, hand: card }, event: { type: 'picked', item: card } };
}

/** A card lies on the table only while it is needed: the ones for dishes nobody is waiting for go back to the shelf. */
export function returnCards(state: KitchenState, needed: string[]): KitchenState {
  if (!state.cells.some((c) => c?.kind === 'card' && !needed.includes(c.ref))) return state;
  return { ...state, cells: state.cells.map((c) => (c?.kind === 'card' && !needed.includes(c.ref) ? null : c)) };
}

/**
 * Stove. Chopped product goes into a pot; a finished pot is served onto a clean plate.
 * Pots do not occupy the table.
 */
export function useStove(state: KitchenState, all: KitchenConfig, burner: number): Result {
  const cfg = withKnown(all, state);
  const hand = state.hand;
  const order = [burner, ...state.burners.map((_, i) => i).filter((i) => i !== burner)];
  const ready = order.find((i) => {
    const b = state.burners[i];
    return b != null && b.remainingSec <= 0;
  });
  const anyPot = state.burners.some((b) => b !== null);

  if (!hand) {
    if (ready !== undefined) return { state, event: { type: 'needs-plate' } };
    return { state, event: anyPot ? { type: 'not-ready' } : NONE };
  }

  if (isPlate(hand, 'clean')) {
    if (ready === undefined) return { state, event: anyPot ? { type: 'not-ready' } : NONE };
    const dish: Item = { kind: 'dish', ref: state.burners[ready]!.dish };
    return {
      state: { ...state, hand: dish, burners: state.burners.map((b, i) => (i === ready ? null : b)) },
      event: { type: 'plated', dish: dish.ref },
    };
  }

  // A whole product does not go into the pot: it has to be chopped first.
  if (hand.kind === 'ingredient') return { state, event: { type: 'needs-chop' } };
  if (hand.kind !== 'chopped') return { state, event: NONE };
  const recipe = findRecipe(cfg, hand.ref, true);
  if (!recipe) return { state, event: { type: 'no-recipe' } };
  const free = state.burners[burner] === null ? burner : state.burners.findIndex((b) => b === null);
  if (free === -1) return { state, event: { type: 'burners-busy' } };
  const sec = recipe[1].cookSec ?? cfg.defaultCookSec;
  const pot: Burner = { ref: hand.ref, dish: recipe[0], remainingSec: sec, totalSec: sec };
  return {
    state: { ...state, hand: null, burners: state.burners.map((b, i) => (i === free ? pot : b)) },
    event: { type: 'cooking', burner: free },
  };
}

/**
 * The sink has two places.
 * - rack:  empty hands take a clean plate; a clean plate in hand goes back;
 *          what goes onto a plate can be plated right there (chopped product -> dish, bread -> plate with bread)
 * - basin: a dirty plate in hand goes in; empty hands wash one (scene waits, then calls finishWash)
 */
export function useSink(state: KitchenState, all: KitchenConfig, spot: 'rack' | 'basin'): Result {
  const cfg = withKnown(all, state);
  const { hand, plates } = state;

  if (spot === 'rack') {
    if (!hand) {
      if (plates.clean === 0) return { state, event: { type: 'no-plates' } };
      return { state: { ...state, hand: CLEAN_PLATE, plates: { ...plates, clean: plates.clean - 1 } }, event: { type: 'picked', item: CLEAN_PLATE } };
    }
    if (isPlate(hand, 'clean')) {
      return { state: { ...state, hand: null, plates: { ...plates, clean: plates.clean + 1 } }, event: { type: 'plate-returned' } };
    }
    // Carried straight to the stack: the top plate is taken with it.
    const base = hand.kind === 'ingredient' && isBase(cfg, hand.ref);
    const dish = hand.kind === 'assembled' ? hand.ref : hand.kind === 'chopped' ? findRecipe(cfg, hand.ref, false)?.[0] : undefined;
    if (base || dish) {
      if (plates.clean === 0) return { state, event: { type: 'no-plates' } };
      const onPlate: Item = dish ? { kind: 'dish', ref: dish } : plateWith(hand.ref);
      return {
        state: { ...state, hand: onPlate, plates: { ...plates, clean: plates.clean - 1 } },
        event: dish ? { type: 'plated', dish } : { type: 'picked', item: onPlate },
      };
    }
    if (hand.kind === 'chopped') {
      const needs = Object.values(cfg.recipes).find((r) => r.chop === hand.ref && !r.cook && r.base);
      if (needs?.base) return { state, event: { type: 'needs-base', base: needs.base } };
    }
    return { state, event: NONE };
  }

  if (isPlate(hand, 'dirty')) {
    return { state: { ...state, hand: null, plates: { ...plates, dirty: plates.dirty + (hand?.count ?? 1) } }, event: { type: 'in-sink' } };
  }
  if (!hand && plates.dirty > 0) return { state, event: { type: 'wash-start', sec: cfg.washSec } };
  return { state, event: NONE };
}

export function finishWash(state: KitchenState): KitchenState {
  if (state.plates.dirty === 0) return state;
  return { ...state, plates: { ...state.plates, dirty: state.plates.dirty - 1, clean: state.plates.clean + 1 } };
}

/** Window sill, the plates end: empty hands pick up every plate the customers have left, as one stack. */
export function takeFromSill(state: KitchenState): Result {
  const n = state.plates.sill;
  if (state.hand || n === 0) return { state, event: NONE };
  const stack: Item = n === 1 ? DIRTY_PLATE : { ...DIRTY_PLATE, count: n };
  return { state: { ...state, hand: stack, plates: { ...state.plates, sill: 0 } }, event: { type: 'picked', item: stack } };
}

/** Trash takes anything but plates: a dish (or what was already put on a plate) leaves its dirty plate in hand. */
export function useTrash(state: KitchenState): Result {
  if (!state.hand) return { state, event: NONE };
  // a recipe card is not thrown away: it goes back to its shelf
  if (state.hand.kind === 'card') return { state: { ...state, hand: null }, event: { type: 'card-returned' } };
  if (state.hand.kind === 'plate' && !isLoadedPlate(state.hand)) return { state, event: { type: 'keep-plate' } };
  const hand = state.hand.kind === 'dish' || state.hand.kind === 'plate' ? DIRTY_PLATE : null;
  return { state: { ...state, hand }, event: { type: 'trashed', item: state.hand } };
}

function fromTable(state: KitchenState, table: TableState): (Item | null)[] {
  return state.cells.map((_, i) => table.slots[i] ?? null);
}

/** Plates and dishes are not context: the broom and the note leave them where they stand. */
const staysOnTable = (item: Item): boolean => item.kind === 'plate' || item.kind === 'dish' || item.kind === 'tray';

function tidy(state: KitchenState, tidyUp: (table: TableState) => TableState): { cells: (Item | null)[]; count: number } {
  const crockery = state.cells.filter((c): c is Item => c !== null && staysOnTable(c));
  const before = { slots: state.cells.filter((c): c is Item => c !== null && !staysOnTable(c)) };
  const after = tidyUp(before);
  return { cells: fromTable(state, { slots: [...after.slots, ...crockery] }), count: before.slots.length - after.slots.length };
}

/** The broom (`/clear`): everything leaves the table at once, the order ticket included. */
export function useBroom(state: KitchenState): Result {
  const { cells, count } = tidy(state, clear);
  if (count === 0) return { state, event: NONE };
  return { state: { ...state, cells }, event: { type: 'swept', count } };
}

/**
 * The note (`/compact`): everything leaves the table except one note about the orders still
 * open (`activeOrders`), so the chef does not have to read their tickets again.
 */
export function useNote(state: KitchenState, activeOrders: string[]): Result {
  if (!state.cells.some((c) => c !== null && c.kind !== 'rules' && c.kind !== 'note' && c.kind !== 'recipe' && !staysOnTable(c))) return { state, event: NONE };
  const { cells, count } = tidy(state, (table) => ({
    slots: compact(table).slots.map((s) =>
      s.kind === 'note' ? { ...s, ref: s.ref.split(',').filter((id) => activeOrders.includes(id)).join(',') } : s,
    ),
  }));
  return { state: { ...state, cells }, event: { type: 'compacted', count } };
}

/** Window sill: hand over a finished dish. The plate comes back dirty once it is eaten. */
export function useWindow(state: KitchenState): Result {
  if (!state.hand || state.hand.kind !== 'dish') return { state, event: NONE };
  const dish = state.hand.ref;
  return {
    state: { ...state, hand: null, delivered: [...state.delivered, dish], plates: { ...state.plates, sill: state.plates.sill + 1 } },
    event: { type: 'delivered', dish },
  };
}

/** Every plate the kitchen owns, wherever it is: for checking that none gets lost. */
export function plateCount(state: KitchenState): number {
  const held = (item: Item | null): number => (item && (item.kind === 'plate' || item.kind === 'dish') ? (item.count ?? 1) : 0);
  return state.plates.clean + state.plates.dirty + state.plates.sill + held(state.hand) + state.cells.reduce((n, c) => n + held(c), 0);
}

/** Advance pots on the stove. */
export function tickKitchen(state: KitchenState, dtSec: number): KitchenState {
  if (!state.burners.some((b) => b !== null && b.remainingSec > 0)) return state;
  return {
    ...state,
    burners: state.burners.map((b) => (b ? { ...b, remainingSec: Math.max(0, b.remainingSec - dtSec) } : b)),
  };
}
