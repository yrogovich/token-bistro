import type { OrderDef } from '@/rules/orders';
import type { Level, Order, Shift } from './schema';

/** Shift `n` of the level, counted from 1; out of range falls back to the first. */
export function shiftOf(level: Level, n = 1): Shift {
  return level.shifts[n - 1] ?? level.shifts[0]!;
}

/** Level data -> what the order rules need, for shift `n` (from 1). */
export function toOrderDefs(level: Level, n = 1): OrderDef[] {
  return [...shiftOf(level, n).orders]
    .sort((a, b) => a.tick - b.tick)
    .map((o) => ({
      id: orderId(o),
      customer: o.customer,
      dish: o.dish,
      vague: o.vague,
      acceptAnyChance: o.acceptAnyChance,
      clarifiedDish: o.clarified?.dish,
      ...(o.more ? { more: o.more } : {}),
      ...(o.recall ? { recall: true } : {}),
    }));
}

export function orderId(order: Order): string {
  return `order-${order.tick}`;
}

/** The three fields of the ticket as shown to the player. null = left blank by the customer. */
export function ticketFields(order: Order, clarified: boolean): { who: string | null; what: string; how: string | null } {
  if (order.vague && clarified && order.clarified) return order.clarified;
  return { who: order.who ?? null, what: order.what, how: order.how ?? null };
}
