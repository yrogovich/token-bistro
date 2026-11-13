import { useWindow, type Item, type KitchenState } from './kitchen';
import { rememberedOrders, type TableState } from './table';

/**
 * Orders at the window. One customer at a time, in the order of the level data.
 *
 * The ticket is the prompt: reading it puts a scroll on the table (it is now in the context),
 * and the chef can only serve an order he still "remembers" — a ticket or a note on the table.
 * A vague ticket can be served blind (a gamble) or clarified by asking again, which costs
 * one more cell for the customer's answer.
 */

export interface OrderDef {
  id: string;
  customer: string;
  /** what the customer wants; null for a vague ticket */
  dish: string | null;
  vague: boolean;
  /** vague ticket served without asking: chance that any dish is accepted */
  acceptAnyChance?: number;
  /** vague ticket: what it turns into once the chef asks again */
  clarifiedDish?: string;
}

/** served: happy · rejected: got the wrong thing · expired: ran out of patience and left */
export type Outcome = 'served' | 'rejected' | 'expired';

export interface ShiftState {
  orders: OrderDef[];
  /** index of the order at the window; === orders.length when the shift is over */
  current: number;
  /** current vague order has been clarified */
  clarified: boolean;
  outcomes: Outcome[];
}

export type OrderEvent =
  | { type: 'none' }
  | { type: 'ticket-read'; order: OrderDef; slot: number }
  | { type: 'clarified'; order: OrderDef; slot: number }
  | { type: 'full' }
  | { type: 'forgot' }
  | { type: 'wrong-dish'; expected: string }
  | { type: 'served'; order: OrderDef; dish: string; gamble: boolean }
  | { type: 'rejected'; order: OrderDef; dish: string }
  | { type: 'expired'; order: OrderDef };

export interface OrderResult {
  kitchen: KitchenState;
  shift: ShiftState;
  event: OrderEvent;
}

export function startShift(orders: OrderDef[]): ShiftState {
  return { orders, current: 0, clarified: false, outcomes: [] };
}

export function currentOrder(shift: ShiftState): OrderDef | undefined {
  return shift.orders[shift.current];
}

export function isShiftOver(shift: ShiftState): boolean {
  return shift.current >= shift.orders.length;
}

export function unhappyCount(shift: ShiftState): number {
  return shift.outcomes.filter((o) => o !== 'served').length;
}

function tableOfCells(cells: (Item | null)[]): TableState {
  return { slots: cells.filter((c): c is Item => c !== null) };
}

/** Does the chef still have this order in his context? */
export function remembers(kitchen: KitchenState, order: OrderDef): boolean {
  return rememberedOrders(tableOfCells(kitchen.cells)).includes(order.id);
}

/** What the current order requires right now; null while a vague ticket is still vague. */
export function expectedDish(shift: ShiftState): string | null {
  const order = currentOrder(shift);
  if (!order) return null;
  if (!order.vague) return order.dish;
  return shift.clarified ? (order.clarifiedDish ?? null) : null;
}

function putOnTable(kitchen: KitchenState, item: Item): { kitchen: KitchenState; slot: number } | null {
  const slot = kitchen.cells.findIndex((c) => c === null);
  if (slot === -1) return null;
  return { kitchen: { ...kitchen, cells: kitchen.cells.map((c, i) => (i === slot ? item : c)) }, slot };
}

/**
 * The order is closed: its ticket and the customer's remarks stay on the table as stale
 * context. They no longer help, but they still take cells until someone clears them away.
 */
function closeOrder(kitchen: KitchenState, shift: ShiftState, order: OrderDef, outcome: Outcome): { kitchen: KitchenState; shift: ShiftState } {
  const cells = kitchen.cells.map((c): Item | null => {
    if (!c || c.ref !== order.id) return c;
    if (c.kind === 'ticket') return { kind: 'leftover', ref: 'scroll' };
    if (c.kind === 'clarification') return { kind: 'leftover', ref: 'bubble' };
    return c;
  });
  return {
    kitchen: { ...kitchen, cells },
    shift: { ...shift, current: shift.current + 1, clarified: false, outcomes: [...shift.outcomes, outcome] },
  };
}

/** The customer ran out of patience and leaves. Whatever was read for the order stays on the table. */
export function expireOrder(kitchen: KitchenState, shift: ShiftState): OrderResult {
  const order = currentOrder(shift);
  if (!order) return { kitchen, shift, event: { type: 'none' } };
  return { ...closeOrder(kitchen, shift, order, 'expired'), event: { type: 'expired', order } };
}

/**
 * E at the window while a customer is standing there.
 * `roll` is a random number in [0, 1), passed in so the rule stays deterministic in tests.
 */
export function useOrderWindow(kitchen: KitchenState, shift: ShiftState, roll: number): OrderResult {
  const order = currentOrder(shift);
  const none: OrderResult = { kitchen, shift, event: { type: 'none' } };
  if (!order) return none;
  const hand = kitchen.hand;

  if (!hand) {
    // Read the ticket (again, if it was swept off the table).
    if (!remembers(kitchen, order)) {
      const placed = putOnTable(kitchen, { kind: 'ticket', ref: order.id });
      if (!placed) return { kitchen, shift, event: { type: 'full' } };
      return { kitchen: placed.kitchen, shift, event: { type: 'ticket-read', order, slot: placed.slot } };
    }
    // Second visit to a vague ticket: ask, and the answer lands on the table.
    if (order.vague && !shift.clarified) {
      const placed = putOnTable(kitchen, { kind: 'clarification', ref: order.id });
      if (!placed) return { kitchen, shift, event: { type: 'full' } };
      return { kitchen: placed.kitchen, shift: { ...shift, clarified: true }, event: { type: 'clarified', order, slot: placed.slot } };
    }
    return none;
  }

  if (hand.kind !== 'dish') return none;
  if (!remembers(kitchen, order)) return { kitchen, shift, event: { type: 'forgot' } };

  const dish = hand.ref;
  const expected = expectedDish(shift);

  if (expected === null) {
    // Serving a vague ticket blind. Whatever the customer says back is received by the chef,
    // so it takes a cell too (if there is one).
    const accepted = roll < (order.acceptAnyChance ?? 0);
    const handed = useWindow(kitchen).state;
    const remark = putOnTable(handed, { kind: 'clarification', ref: order.id });
    const closed = closeOrder(remark?.kitchen ?? handed, shift, order, accepted ? 'served' : 'rejected');
    return { ...closed, event: accepted ? { type: 'served', order, dish, gamble: true } : { type: 'rejected', order, dish } };
  }

  if (dish !== expected) return { kitchen, shift, event: { type: 'wrong-dish', expected } };

  const closed = closeOrder(useWindow(kitchen).state, shift, order, 'served');
  return { ...closed, event: { type: 'served', order, dish, gamble: false } };
}
