import type { Item, KitchenState, Recipe } from './kitchen';
import { clarify, isClarified, isDelegated, openOrders, remainingDishes, type OrderDef, type ShiftState } from './orders';
import { lookupFor } from './research';

/**
 * The back room = subagents. Up to three helpers stand behind the pass, each hired in the shop:
 *
 * - the master (`cook`, general-purpose): takes any clear order and cooks all of it on his own
 *   table; one tray comes back. A "same as last time" order he looks up himself.
 * - the scout (`find`, Explore): only reads. For "the same as last time" he searches the order book
 *   and brings the ticket back with the answer.
 * - the planner (`plan`, Plan): only reads. For a dish off the menu he works out the recipe and
 *   brings it back with the ticket; the cooking is still the chef's.
 *
 * The chef picks a read ticket up off his table and hands it to one of them at the pass. Whatever
 * they read and chop stays in the back room; only the result comes back onto the chef's table.
 * Every order taken is paid for at once (`price`). Each takes one order at a time, and none of them
 * can guess a vague order: only the chef talks to customers. A helper starts with a clean table:
 * he sees the ticket he is handed, nothing else.
 */

export type Role = 'cook' | 'find' | 'plan';

export interface HelperConfig {
  role: Role;
  /** coins paid for every order he takes */
  price: number;
  /** seconds before anything comes out (reading the ticket, searching) */
  startSec: number;
  /** cook: seconds per dish of the order */
  secPerDish?: number;
}

export type HelperState =
  | { status: 'free' }
  /** `dishes`: what the master cooks · `dish`: the recipe the planner works out */
  | { status: 'working'; order: string; dishes: number; dish?: string; remainingSec: number; totalSec: number }
  | { status: 'ready'; order: string; dishes: number; dish?: string };

/** The helpers in the back room, by their shop id. */
export type Crew = Record<string, HelperState>;

export type SousEvent =
  | { type: 'none' }
  /** he took the order: the fee is due now */
  | { type: 'handed'; order: OrderDef; helper: string; sec: number; fee: number }
  /** he is still on the last one */
  | { type: 'busy' }
  /** a vague ticket: nobody in the back room can guess it */
  | { type: 'vague' }
  /** not his kind of job: the scout and the planner only read, they do not cook */
  | { type: 'not-mine'; role: Role }
  /** nothing ready yet */
  | { type: 'not-ready' }
  /** what he brings back has no room on the chef's table */
  | { type: 'full' }
  | { type: 'taken'; order: string; helper: string; role: Role };

export interface SousResult {
  kitchen: KitchenState;
  shift: ShiftState;
  crew: Crew;
  event: SousEvent;
}

export const FREE: HelperState = { status: 'free' };

/** How long a helper needs for an order of `dishes` dishes. */
export const workSec = (cfg: HelperConfig, dishes: number): number => cfg.startSec + (cfg.role === 'cook' ? (cfg.secPerDish ?? 0) * dishes : 0);

/** How many cells of the chef's table what he brings back takes: the ticket, and the planner's recipe. */
export const resultCells = (role: Role): number => (role === 'plan' ? 2 : 1);

/** The open order a ticket in hand is for. */
function ticketOrder(kitchen: KitchenState, shift: ShiftState): OrderDef | undefined {
  const hand = kitchen.hand;
  if (hand?.kind !== 'ticket') return undefined;
  return openOrders(shift).find((o) => o.id === hand.ref);
}

/**
 * Would this helper take the order? `null` = yes; otherwise why not.
 * The master takes any clear order; the scout and the planner only what they can look up.
 */
export function refusal(kitchen: KitchenState, shift: ShiftState, recipes: Record<string, Recipe>, cfg: HelperConfig, order: OrderDef): SousEvent | null {
  const lookup = lookupFor(kitchen, shift, recipes, order);
  switch (cfg.role) {
    case 'cook':
      return order.vague && !order.recall && !isClarified(shift, order) ? { type: 'vague' } : null;
    case 'find':
      return lookup?.kind === 'recall' ? null : order.vague && !order.recall && !isClarified(shift, order) ? { type: 'vague' } : { type: 'not-mine', role: 'find' };
    case 'plan':
      return lookup?.kind === 'recipe' ? null : order.vague && !order.recall && !isClarified(shift, order) ? { type: 'vague' } : { type: 'not-mine', role: 'plan' };
  }
}

/** The dishes the master will cook: what is left of the order (a "same as last time" one as he finds it). */
function dishesToCook(shift: ShiftState, order: OrderDef): number {
  if (order.recall && !isClarified(shift, order)) return order.clarifiedDish ? 1 : 0;
  return remainingDishes(shift, order).length;
}

/**
 * E at a helper's place at the pass.
 * - a read ticket in hand: he takes the order, if he is free and it is his kind of job
 * - empty hands, his work is out: take it; the ticket (and the planner's recipe) go onto the table,
 *   the master's tray into the chef's hands
 */
export function useBackRoom(
  kitchen: KitchenState,
  shift: ShiftState,
  crew: Crew,
  helper: string,
  cfgs: Record<string, HelperConfig>,
  recipes: Record<string, Recipe>,
): SousResult {
  const cfg = cfgs[helper];
  const me = crew[helper] ?? FREE;
  const none: SousResult = { kitchen, shift, crew, event: { type: 'none' } };
  if (!cfg) return none;
  const order = ticketOrder(kitchen, shift);

  if (order) {
    if (me.status !== 'free') return { ...none, event: { type: 'busy' } };
    const no = refusal(kitchen, shift, recipes, cfg, order);
    if (no) return { ...none, event: no };
    const lookup = lookupFor(kitchen, shift, recipes, order);
    const dishes = cfg.role === 'cook' ? dishesToCook(shift, order) : 0;
    const sec = workSec(cfg, dishes);
    const dish = cfg.role === 'plan' && lookup?.kind === 'recipe' ? lookup.dish : undefined;
    return {
      kitchen: { ...kitchen, hand: null },
      shift: { ...shift, delegated: [...shift.delegated, order.id] },
      crew: { ...crew, [helper]: { status: 'working', order: order.id, dishes, ...(dish ? { dish } : {}), remainingSec: sec, totalSec: sec } },
      event: { type: 'handed', order, helper, sec, fee: cfg.price },
    };
  }

  if (kitchen.hand) return none;
  if (me.status === 'working') return { ...none, event: { type: 'not-ready' } };
  if (me.status !== 'ready') return none;

  const free = kitchen.cells.flatMap((c, i) => (c === null ? [i] : []));
  if (free.length < resultCells(cfg.role)) return { ...none, event: { type: 'full' } };
  const put: Item[] = [{ kind: 'ticket', ref: me.order }];
  if (cfg.role === 'plan' && me.dish) put.push({ kind: 'recipe', ref: me.dish });
  const cells = [...kitchen.cells];
  put.forEach((item, i) => (cells[free[i]!] = item));

  const theirs = openOrders(shift).find((o) => o.id === me.order);
  let next: ShiftState = { ...shift, delegated: shift.delegated.filter((id) => id !== me.order) };
  // the scout found what the customer had last time; the master did too, on his way to cooking it
  if (theirs?.recall && cfg.role !== 'plan') next = clarify(next, theirs);
  return {
    kitchen: { ...kitchen, cells, hand: cfg.role === 'cook' ? { kind: 'tray', ref: me.order } : null },
    shift: next,
    crew: { ...crew, [helper]: FREE },
    event: { type: 'taken', order: me.order, helper, role: cfg.role },
  };
}

/** They work on while the chef runs about. */
export function tickCrew(crew: Crew, dtSec: number): Crew {
  if (!Object.values(crew).some((h) => h.status === 'working')) return crew;
  return Object.fromEntries(
    Object.entries(crew).map(([id, h]) => {
      if (h.status !== 'working') return [id, h];
      const remainingSec = Math.max(0, h.remainingSec - dtSec);
      if (remainingSec > 0) return [id, { ...h, remainingSec }];
      const { order, dishes, dish } = h;
      return [id, { status: 'ready', order, dishes, ...(dish ? { dish } : {}) }];
    }),
  );
}

/** A customer left before his order came back: that work is thrown out (the fee is not given back). */
export function dropLeftOrders(crew: Crew, shift: ShiftState): Crew {
  const open = new Set(openOrders(shift).map((o) => o.id));
  if (Object.values(crew).every((h) => h.status === 'free' || open.has(h.order))) return crew;
  return Object.fromEntries(Object.entries(crew).map(([id, h]) => [id, h.status === 'free' || open.has(h.order) ? h : FREE]));
}

/** Is this order in the back room right now (being worked on, or its result waiting at the pass)? */
export function inBackRoom(crew: Crew, shift: ShiftState, order: OrderDef): boolean {
  return isDelegated(shift, order) || Object.values(crew).some((h) => h.status !== 'free' && h.order === order.id);
}

/** Which helper has this order, if any. */
export function helperOf(crew: Crew, order: OrderDef): string | undefined {
  return Object.entries(crew).find(([, h]) => h.status !== 'free' && h.order === order.id)?.[0];
}
