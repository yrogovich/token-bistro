import { clear, compact, type Slot, type TableConfig, type TableState } from './table';

/**
 * The interaction loop: what happens when the chef presses E at a station.
 * Pure state machine, no Phaser. The scene decides *which* station / slot is targeted,
 * these functions decide what the action does.
 *
 * The table has fixed cells (so items keep their place on screen); `tableOf` projects
 * them onto the TableState that table.ts rules (status, speed, /clear, /compact) work with.
 */

export type Item = Slot;

export interface Recipe {
  steps: string[];
  chopSec?: number;
  cookSec?: number;
}

export interface KitchenConfig {
  table: TableConfig;
  burners: number;
  recipes: Record<string, Recipe>;
  defaultChopSec: number;
  defaultCookSec: number;
}

export interface Burner {
  /** what went into the pot, e.g. "tomato" */
  ref: string;
  /** what comes out, e.g. "tomato-soup" */
  dish: string;
  remainingSec: number;
  totalSec: number;
}

export interface KitchenState {
  /** The chef carries one item at a time. An item in hand does NOT occupy the table. */
  hand: Item | null;
  cells: (Item | null)[];
  burners: (Burner | null)[];
  delivered: string[];
}

export type KitchenEvent =
  | { type: 'none' }
  | { type: 'picked'; item: Item }
  | { type: 'placed'; slot: number }
  | { type: 'returned' }
  | { type: 'full' }
  | { type: 'chop-start'; slot: number; sec: number }
  | { type: 'plated'; dish: string }
  | { type: 'cooking'; burner: number }
  | { type: 'not-ready' }
  | { type: 'burners-busy' }
  | { type: 'no-recipe' }
  | { type: 'needs-chop' }
  | { type: 'delivered'; dish: string }
  | { type: 'trashed'; item: Item }
  | { type: 'swept'; count: number }
  | { type: 'compacted'; count: number };

export interface Result {
  state: KitchenState;
  event: KitchenEvent;
}

const NONE: KitchenEvent = { type: 'none' };

export function createKitchen(cfg: KitchenConfig): KitchenState {
  return {
    hand: null,
    cells: Array.from({ length: cfg.table.capacity }, () => null),
    burners: Array.from({ length: cfg.burners }, () => null),
    delivered: [],
  };
}

export function tableOf(state: KitchenState): TableState {
  return { slots: state.cells.filter((c): c is Item => c !== null) };
}

function findRecipe(cfg: KitchenConfig, ref: string, cooked: boolean): [string, Recipe] | undefined {
  return Object.entries(cfg.recipes).find(([, r]) => r.steps[0] === ref && r.steps.includes('cook') === cooked);
}

function chopSecFor(cfg: KitchenConfig, ref: string): number {
  const recipe = Object.values(cfg.recipes).find((r) => r.steps[0] === ref);
  return recipe?.chopSec ?? cfg.defaultChopSec;
}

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
 * - empty hands + raw product   -> start chopping (scene waits, then calls finishChop)
 * - empty hands + chopped       -> take it; a pale leftover stays in the cell
 * - empty hands + anything else -> pick it up (to carry it to the trash)
 * - chopped in hand             -> plate it into a dish (stays in hand)
 * - anything else in hand       -> put it down; refused when the table is full
 */
export function useTable(state: KitchenState, cfg: KitchenConfig, slot: number): Result {
  if (slot < 0 || slot >= state.cells.length) return { state, event: NONE };
  const cell = state.cells[slot] ?? null;
  const hand = state.hand;

  if (!hand) {
    if (!cell || cell.kind === 'rules') return { state, event: NONE };
    if (cell.kind === 'ingredient') {
      return { state, event: { type: 'chop-start', slot, sec: chopSecFor(cfg, cell.ref) } };
    }
    if (cell.kind === 'chopped') {
      return {
        state: { ...state, hand: cell, cells: withCell(state, slot, { kind: 'leftover', ref: cell.ref }) },
        event: { type: 'picked', item: cell },
      };
    }
    return { state: { ...state, hand: cell, cells: withCell(state, slot, null) }, event: { type: 'picked', item: cell } };
  }

  if (hand.kind === 'chopped') {
    const recipe = findRecipe(cfg, hand.ref, false);
    if (recipe) {
      const dish: Item = { kind: 'dish', ref: recipe[0] };
      return { state: { ...state, hand: dish }, event: { type: 'plated', dish: recipe[0] } };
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

/** Stove: chopped product goes into a pot; empty hands take a finished dish. Pots do not occupy the table. */
export function useStove(state: KitchenState, cfg: KitchenConfig, burner: number): Result {
  const hand = state.hand;

  if (!hand) {
    const order = [burner, ...state.burners.map((_, i) => i).filter((i) => i !== burner)];
    const ready = order.find((i) => {
      const b = state.burners[i];
      return b != null && b.remainingSec <= 0;
    });
    if (ready === undefined) {
      return { state, event: state.burners.some((b) => b !== null) ? { type: 'not-ready' } : NONE };
    }
    const dish: Item = { kind: 'dish', ref: state.burners[ready]!.dish };
    return {
      state: { ...state, hand: dish, burners: state.burners.map((b, i) => (i === ready ? null : b)) },
      event: { type: 'picked', item: dish },
    };
  }

  // A whole product does not go into the pot: it has to be chopped on the table first.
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

export function useTrash(state: KitchenState): Result {
  if (!state.hand) return { state, event: NONE };
  return { state: { ...state, hand: null }, event: { type: 'trashed', item: state.hand } };
}

function fromTable(state: KitchenState, table: TableState): (Item | null)[] {
  return state.cells.map((_, i) => table.slots[i] ?? null);
}

/** The broom (`/clear`): everything leaves the table at once, the order ticket included. */
export function useBroom(state: KitchenState): Result {
  const before = tableOf(state);
  const after = clear(before);
  const count = before.slots.length - after.slots.length;
  if (count === 0) return { state, event: NONE };
  return { state: { ...state, cells: fromTable(state, after) }, event: { type: 'swept', count } };
}

/**
 * The note (`/compact`): everything leaves the table except one note about the orders still
 * open (`activeOrders`), so the chef does not have to read their tickets again.
 */
export function useNote(state: KitchenState, activeOrders: string[]): Result {
  const before = tableOf(state);
  if (!before.slots.some((s) => s.kind !== 'rules' && s.kind !== 'note')) return { state, event: NONE };
  const after = compact(before);
  const slots = after.slots.map((s) =>
    s.kind === 'note' ? { ...s, ref: s.ref.split(',').filter((id) => activeOrders.includes(id)).join(',') } : s,
  );
  return {
    state: { ...state, cells: fromTable(state, { slots }) },
    event: { type: 'compacted', count: before.slots.length - slots.length },
  };
}

/** Window sill: hand over a finished dish. Matching it against an order comes with tickets (step 2). */
export function useWindow(state: KitchenState): Result {
  if (!state.hand || state.hand.kind !== 'dish') return { state, event: NONE };
  const dish = state.hand.ref;
  return { state: { ...state, hand: null, delivered: [...state.delivered, dish] }, event: { type: 'delivered', dish } };
}

/** Advance pots on the stove. */
export function tickKitchen(state: KitchenState, dtSec: number): KitchenState {
  if (!state.burners.some((b) => b !== null && b.remainingSec > 0)) return state;
  return {
    ...state,
    burners: state.burners.map((b) => (b ? { ...b, remainingSec: Math.max(0, b.remainingSec - dtSec) } : b)),
  };
}
