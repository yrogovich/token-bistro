import type { OrderDef } from '@/rules/orders';
import type { Level, Order } from './schema';

/** Level data -> what the order rules need. */
export function toOrderDefs(level: Level): OrderDef[] {
  return [...level.orders]
    .sort((a, b) => a.tick - b.tick)
    .map((o) => ({
      id: orderId(o),
      customer: o.customer,
      dish: o.dish,
      vague: o.vague,
      acceptAnyChance: o.acceptAnyChance,
      clarifiedDish: o.clarified?.dish,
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
