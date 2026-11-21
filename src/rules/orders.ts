import { useWindow, type Item, type KitchenState } from './kitchen';
import { rememberedOrders, type TableState } from './table';

/**
 * Orders at the window. Customers come in the order of the level data; a slow kitchen gets a
 * second one while the first is still waiting, so two orders can be open at once.
 *
 * The ticket is the prompt: reading it puts a scroll on the table (it is now in the context),
 * and the chef can only serve an order he still "remembers" — a ticket or a note on the table.
 * A vague ticket can be served blind (a gamble) or clarified by asking again, which costs
 * one more cell for the customer's answer.
 *
 * A banquet is one ticket for several dishes. By hand they are served one at a time; the
 * sous-chef (`sous.ts`) brings them all at once on one tray. A ticket handed to the sous-chef
 * is not on the chef's table while he works: it is `delegated`, and nobody reads it again.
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
  /** a banquet: more dishes on the same ticket, after `dish` */
  more?: string[];
  /** vague as "the same as last time": asking does not help, the answer is in the order book (the archive) */
  recall?: boolean;
}

/** served: happy · rejected: got the wrong thing · expired: ran out of patience and left */
export type Outcome = 'served' | 'rejected' | 'expired';

export interface ShiftState {
  orders: OrderDef[];
  /** how many customers have come to the window so far */
  arrived: number;
  /** one entry per order; null while it is open or has not arrived */
  outcomes: (Outcome | null)[];
  /** how many orders are closed; === orders.length when the shift is over */
  current: number;
  /** ids of vague orders the chef has asked about */
  clarified: string[];
  /** banquets: the dishes of each order already handed over, by order id */
  served: Record<string, string[]>;
  /** orders whose ticket the chef has given to the sous-chef */
  delegated: string[];
}

export type OrderEvent =
  | { type: 'none' }
  | { type: 'ticket-read'; order: OrderDef; slot: number }
  | { type: 'clarified'; order: OrderDef; slot: number }
  /** asked about "the same as last time": the customer does not remember, it is in the order book */
  | { type: 'ask-book'; order: OrderDef }
  | { type: 'full' }
  | { type: 'forgot' }
  /** something ready but not on a plate: nothing is handed over without one */
  | { type: 'needs-plate' }
  | { type: 'wrong-dish'; expected: string }
  /** the order is closed; `dishes`: how many dishes this hand-over brought (a tray: all that were left) */
  | { type: 'served'; order: OrderDef; dish: string; gamble: boolean; dishes: number }
  /** one dish of a banquet; `left` more to go */
  | { type: 'served-part'; order: OrderDef; dish: string; left: number }
  | { type: 'rejected'; order: OrderDef; dish: string }
  | { type: 'expired'; order: OrderDef };

export interface OrderResult {
  kitchen: KitchenState;
  shift: ShiftState;
  event: OrderEvent;
}

export function startShift(orders: OrderDef[]): ShiftState {
  return { orders, arrived: Math.min(1, orders.length), outcomes: orders.map(() => null), current: 0, clarified: [], served: {}, delegated: [] };
}

/** Customers at the window right now, in the order they came. */
export function openOrders(shift: ShiftState): OrderDef[] {
  return shift.orders.slice(0, shift.arrived).filter((_, i) => shift.outcomes[i] === null);
}

/** The order that has waited longest. */
export function currentOrder(shift: ShiftState): OrderDef | undefined {
  return openOrders(shift)[0];
}

export function isShiftOver(shift: ShiftState): boolean {
  return shift.current >= shift.orders.length;
}

export function unhappyCount(shift: ShiftState): number {
  return shift.outcomes.filter((o) => o !== null && o !== 'served').length;
}

/** One more customer walks up while others are still waiting. No-op when everyone has come. */
export function arrive(shift: ShiftState): ShiftState {
  return shift.arrived >= shift.orders.length ? shift : { ...shift, arrived: shift.arrived + 1 };
}

export function isClarified(shift: ShiftState, order: OrderDef): boolean {
  return shift.clarified.includes(order.id);
}

/** The order is clear now: what it wants was found out (asked, or looked up). */
export function clarify(shift: ShiftState, order: OrderDef): ShiftState {
  return isClarified(shift, order) ? shift : { ...shift, clarified: [...shift.clarified, order.id] };
}

export function isDelegated(shift: ShiftState, order: OrderDef): boolean {
  return shift.delegated.includes(order.id);
}

/** Every dish on the ticket (one, or a banquet's several); empty while a vague ticket is still vague. */
export function dishesOf(shift: ShiftState, order: OrderDef): string[] {
  if (order.vague) return isClarified(shift, order) && order.clarifiedDish ? [order.clarifiedDish] : [];
  return order.dish ? [order.dish, ...(order.more ?? [])] : [];
}

/** The dishes of the order still to hand over. */
export function remainingDishes(shift: ShiftState, order: OrderDef): string[] {
  const left = [...dishesOf(shift, order)];
  for (const dish of shift.served[order.id] ?? []) {
    const i = left.indexOf(dish);
    if (i !== -1) left.splice(i, 1);
  }
  return left;
}

export const isBanquet = (order: OrderDef): boolean => (order.more?.length ?? 0) > 0;

/**
 * Every dish somebody at the window is still waiting for (a recipe card for any other can go
 * back to the shelf). null while a ticket is vague: it may turn out to want anything.
 */
export function wantedDishes(shift: ShiftState): string[] | null {
  const wanted: string[] = [];
  for (const o of openOrders(shift)) {
    if (!o.vague || isClarified(shift, o)) wanted.push(...remainingDishes(shift, o));
    // what the vague customer will turn out to want, if anything is known about it
    else if (o.clarifiedDish) wanted.push(o.clarifiedDish);
    else return null;
  }
  return wanted;
}

function tableOfCells(cells: (Item | null)[]): TableState {
  return { slots: cells.filter((c): c is Item => c !== null) };
}

/** Does the chef still have this order in his context? */
export function remembers(kitchen: KitchenState, order: OrderDef): boolean {
  return rememberedOrders(tableOfCells(kitchen.cells)).includes(order.id);
}

/**
 * What an order requires right now (the longest-waiting one by default): for a banquet the next
 * dish still to serve. null while a vague ticket is still vague.
 */
export function expectedDish(shift: ShiftState, order: OrderDef | undefined = currentOrder(shift)): string | null {
  if (!order) return null;
  return remainingDishes(shift, order)[0] ?? null;
}

function putOnTable(kitchen: KitchenState, item: Item): { kitchen: KitchenState; slot: number } | null {
  const slot = kitchen.cells.findIndex((c) => c === null);
  if (slot === -1) return null;
  return { kitchen: { ...kitchen, cells: kitchen.cells.map((c, i) => (i === slot ? item : c)) }, slot };
}

/**
 * The order is closed: its ticket and the customer's remarks stay on the table as stale
 * context. They no longer help, but they still take cells until someone clears them away.
 * `remark`: the customer said something on the way out, and that is one more cell (if there is one).
 * When the window is left empty, the next customer comes up.
 */
function closeOrder(kitchen: KitchenState, shift: ShiftState, order: OrderDef, outcome: Outcome, remark: boolean): { kitchen: KitchenState; shift: ShiftState } {
  const cells = kitchen.cells.map((c): Item | null => {
    if (!c || c.ref !== order.id) return c;
    if (c.kind === 'ticket') return { kind: 'leftover', ref: 'scroll' };
    if (c.kind === 'clarification') return { kind: 'leftover', ref: 'bubble' };
    return c;
  });
  const stale = { ...kitchen, cells };
  const index = shift.orders.indexOf(order);
  const closed: ShiftState = {
    ...shift,
    outcomes: shift.outcomes.map((o, i) => (i === index ? outcome : o)),
    current: shift.current + 1,
    delegated: shift.delegated.filter((id) => id !== order.id),
  };
  return {
    kitchen: (remark ? putOnTable(stale, { kind: 'leftover', ref: 'bubble' })?.kitchen : undefined) ?? stale,
    shift: openOrders(closed).length === 0 ? arrive(closed) : closed,
  };
}

/** The customer ran out of patience and leaves. Whatever was read for the order stays on the table. */
export function expireOrder(kitchen: KitchenState, shift: ShiftState, order: OrderDef | undefined = currentOrder(shift)): OrderResult {
  if (!order || !openOrders(shift).includes(order)) return { kitchen, shift, event: { type: 'none' } };
  return { ...closeOrder(kitchen, shift, order, 'expired', false), event: { type: 'expired', order } };
}

/**
 * E at the window while customers are standing there.
 * Empty hands: read the first unread ticket, then ask about the first vague one. A ticket that
 * is with the sous-chef is not read again.
 * A dish in hand goes to whoever ordered it; a banquet takes its dishes one by one. The
 * sous-chef's tray goes to the order it was made for, all of it at once.
 * `roll` is a random number in [0, 1), passed in so the rule stays deterministic in tests.
 */
export function useOrderWindow(kitchen: KitchenState, shift: ShiftState, roll: number): OrderResult {
  const open = openOrders(shift);
  const none: OrderResult = { kitchen, shift, event: { type: 'none' } };
  if (open.length === 0) return none;
  const hand = kitchen.hand;

  if (!hand) {
    // Read a ticket (again, if it was swept off the table).
    const unread = open.find((o) => !remembers(kitchen, o) && !isDelegated(shift, o));
    if (unread) {
      const placed = putOnTable(kitchen, { kind: 'ticket', ref: unread.id });
      if (!placed) return { kitchen, shift, event: { type: 'full' } };
      return { kitchen: placed.kitchen, shift, event: { type: 'ticket-read', order: unread, slot: placed.slot } };
    }
    // Everything is read: ask about a vague ticket, and the answer lands on the table.
    const vague = open.find((o) => o.vague && !o.recall && !isClarified(shift, o));
    const recall = open.find((o) => o.recall && !isClarified(shift, o) && !isDelegated(shift, o));
    if (!vague && recall) return { kitchen, shift, event: { type: 'ask-book', order: recall } };
    if (vague) {
      const placed = putOnTable(kitchen, { kind: 'clarification', ref: vague.id });
      if (!placed) return { kitchen, shift, event: { type: 'full' } };
      return {
        kitchen: placed.kitchen,
        shift: { ...shift, clarified: [...shift.clarified, vague.id] },
        event: { type: 'clarified', order: vague, slot: placed.slot },
      };
    }
    return none;
  }

  if (hand.kind === 'assembled') return { kitchen, shift, event: { type: 'needs-plate' } };
  if (hand.kind === 'tray') {
    const order = open.find((o) => o.id === hand.ref);
    if (!order) return none;
    if (!remembers(kitchen, order)) return { kitchen, shift, event: { type: 'forgot' } };
    // the tray is the back room's crockery: it goes back there, no plate is left on the sill
    const dishes = remainingDishes(shift, order).length;
    const closed = closeOrder({ ...kitchen, hand: null }, shift, order, 'served', false);
    return { ...closed, event: { type: 'served', order, dish: 'tray', gamble: false, dishes } };
  }
  if (hand.kind !== 'dish') return none;
  const known = open.filter((o) => remembers(kitchen, o));
  if (known.length === 0) return { kitchen, shift, event: { type: 'forgot' } };

  const dish = hand.ref;
  const wanted = known.find((o) => remainingDishes(shift, o).includes(dish));
  if (wanted) {
    const left = remainingDishes(shift, wanted).length - 1;
    if (left > 0) {
      const served = { ...shift.served, [wanted.id]: [...(shift.served[wanted.id] ?? []), dish] };
      return { kitchen: useWindow(kitchen).state, shift: { ...shift, served }, event: { type: 'served-part', order: wanted, dish, left } };
    }
    const closed = closeOrder(useWindow(kitchen).state, shift, wanted, 'served', false);
    return { ...closed, event: { type: 'served', order: wanted, dish, gamble: false, dishes: 1 } };
  }

  // Nobody asked for exactly this. A customer with a vague ticket may take it anyway; whatever
  // they say back is received by the chef, so it takes a cell too (if there is one).
  const blind = known.find((o) => expectedDish(shift, o) === null);
  if (blind) {
    const accepted = roll < (blind.acceptAnyChance ?? 0);
    const closed = closeOrder(useWindow(kitchen).state, shift, blind, accepted ? 'served' : 'rejected', true);
    return { ...closed, event: accepted ? { type: 'served', order: blind, dish, gamble: true, dishes: 1 } : { type: 'rejected', order: blind, dish } };
  }

  return { kitchen, shift, event: { type: 'wrong-dish', expected: expectedDish(shift, known[0])! } };
}
