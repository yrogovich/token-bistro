import type { Item, KitchenState } from './kitchen';
import { isClarified, isDelegated, openOrders, remainingDishes, type OrderDef, type ShiftState } from './orders';

/**
 * The sous-chef in the back room = a subagent.
 *
 * The chef picks a read ticket up off his table and hands it over at the back-room door. The
 * sous-chef cooks the whole order on his own table, so none of the chopping, scraps and pots
 * lands on the chef's. He comes back with one tray under a cloche; taking it puts one note about
 * the order (the summary) back on the chef's table, and the tray is served like a dish.
 *
 * He is not free: every order he takes is paid for at once (`price`), so it pays off on a big
 * order and not on a single salad. He cannot guess a vague order, and he takes one order at a time.
 */

export interface SousConfig {
  /** coins paid for every order he takes */
  price: number;
  /** seconds before the first dish: reading the ticket, getting his table ready */
  startSec: number;
  /** seconds per dish of the order */
  secPerDish: number;
}

export type SousState =
  | { status: 'free' }
  | { status: 'working'; order: string; dishes: number; remainingSec: number; totalSec: number }
  | { status: 'ready'; order: string; dishes: number };

export type SousEvent =
  | { type: 'none' }
  /** he took the order: the fee is due now */
  | { type: 'handed'; order: OrderDef; sec: number; fee: number }
  /** he is still on the last one */
  | { type: 'busy' }
  /** a vague ticket: he cannot guess what to cook */
  | { type: 'vague' }
  /** the tray is not ready yet */
  | { type: 'not-ready' }
  /** the summary has no free cell on the chef's table */
  | { type: 'full' }
  | { type: 'tray-taken'; order: string };

export interface SousResult {
  kitchen: KitchenState;
  shift: ShiftState;
  sous: SousState;
  event: SousEvent;
}

export const FREE: SousState = { status: 'free' };

/** How long he needs for an order of `dishes` dishes. */
export const workSec = (cfg: SousConfig, dishes: number): number => cfg.startSec + cfg.secPerDish * dishes;

/** The open order a ticket in hand is for. */
function ticketOrder(kitchen: KitchenState, shift: ShiftState): OrderDef | undefined {
  const hand = kitchen.hand;
  if (hand?.kind !== 'ticket') return undefined;
  return openOrders(shift).find((o) => o.id === hand.ref);
}

/**
 * E at the back-room door.
 * - a read ticket in hand: he takes the order (if he is free and it is clear what to cook)
 * - empty hands, the tray is out: take it; the summary of the order goes onto the table
 */
export function useBackRoom(kitchen: KitchenState, shift: ShiftState, sous: SousState, cfg: SousConfig): SousResult {
  const none: SousResult = { kitchen, shift, sous, event: { type: 'none' } };
  const order = ticketOrder(kitchen, shift);

  if (order) {
    if (sous.status !== 'free') return { ...none, event: { type: 'busy' } };
    if (order.vague && !isClarified(shift, order)) return { ...none, event: { type: 'vague' } };
    const dishes = remainingDishes(shift, order).length;
    const sec = workSec(cfg, dishes);
    return {
      kitchen: { ...kitchen, hand: null },
      shift: { ...shift, delegated: [...shift.delegated, order.id] },
      sous: { status: 'working', order: order.id, dishes, remainingSec: sec, totalSec: sec },
      event: { type: 'handed', order, sec, fee: cfg.price },
    };
  }

  if (kitchen.hand) return none;
  if (sous.status === 'working') return { ...none, event: { type: 'not-ready' } };
  if (sous.status !== 'ready') return none;

  const slot = kitchen.cells.findIndex((c) => c === null);
  if (slot === -1) return { ...none, event: { type: 'full' } };
  const summary: Item = { kind: 'ticket', ref: sous.order };
  const tray: Item = { kind: 'tray', ref: sous.order };
  return {
    kitchen: { ...kitchen, hand: tray, cells: kitchen.cells.map((c, i) => (i === slot ? summary : c)) },
    shift: { ...shift, delegated: shift.delegated.filter((id) => id !== sous.order) },
    sous: FREE,
    event: { type: 'tray-taken', order: sous.order },
  };
}

/** He works on while the chef runs about. */
export function tickSous(sous: SousState, dtSec: number): SousState {
  if (sous.status !== 'working') return sous;
  const remainingSec = Math.max(0, sous.remainingSec - dtSec);
  if (remainingSec > 0) return { ...sous, remainingSec };
  return { status: 'ready', order: sous.order, dishes: sous.dishes };
}

/** The customer left before the tray came: his work is thrown out (the fee is not given back). */
export function dropLeftOrders(sous: SousState, shift: ShiftState): SousState {
  if (sous.status === 'free') return sous;
  return openOrders(shift).some((o) => o.id === sous.order) ? sous : FREE;
}

/** Is this order in the back room right now (being cooked, or its tray waiting at the door)? */
export function inBackRoom(sous: SousState, shift: ShiftState, order: OrderDef): boolean {
  return isDelegated(shift, order) || (sous.status !== 'free' && sous.order === order.id);
}
