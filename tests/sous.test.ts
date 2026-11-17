import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LevelSchema } from '@/content/schema';
import { createKitchen, finishChop, tableOf, usePantry, useSink, useTable, useBroom, useTrash, type KitchenConfig, type KitchenState } from '@/rules/kitchen';
import { expectedDish, expireOrder, isShiftOver, openOrders, remainingDishes, remembers, startShift, useOrderWindow, wantedDishes, type OrderDef, type ShiftState } from '@/rules/orders';
import { FREE, dropLeftOrders, inBackRoom, tickSous, useBackRoom, workSec, type SousConfig, type SousState } from '@/rules/sous';
import { emptyLedger, ledgerTotal, payoutForDelivered, payoutForPart, payoutForSous, record } from '@/rules/economy';
import { used } from '@/rules/table';

// The bistro's menu is enough to try the rules on.
const level = LevelSchema.parse(JSON.parse(readFileSync('content/levels/level-2.json', 'utf8')));
const cfg: KitchenConfig = {
  table: level.table,
  burners: 2,
  recipes: level.recipes,
  defaultChopSec: 2,
  defaultCookSec: 10,
  plates: 99,
  washSec: 2,
};
const SOUS: SousConfig = { price: 25, startSec: 4, secPerDish: 8 };

const BANQUET: OrderDef = { id: 'order-1', customer: 'grandma', dish: 'green-salad', more: ['cheese-plate', 'green-salad'], vague: false };
const SALAD: OrderDef = { id: 'order-2', customer: 'kid', dish: 'green-salad', vague: false };
const VAGUE: OrderDef = { id: 'order-3', customer: 'hurry', dish: null, vague: true, clarifiedDish: 'cheese-plate' };

interface Game {
  k: KitchenState;
  s: ShiftState;
  sous: SousState;
}
const start = (...orders: OrderDef[]): Game => {
  let s = startShift(orders);
  while (s.arrived < orders.length) s = { ...s, arrived: s.arrived + 1 };
  return { k: createKitchen(cfg), s, sous: FREE };
};
const window_ = (g: Game): Game & { event: ReturnType<typeof useOrderWindow>['event'] } => {
  const r = useOrderWindow(g.k, g.s, 0);
  return { ...g, k: r.kitchen, s: r.shift, event: r.event };
};
const door = (g: Game): Game & { event: ReturnType<typeof useBackRoom>['event'] } => {
  const r = useBackRoom(g.k, g.s, g.sous, SOUS);
  return { k: r.kitchen, s: r.shift, sous: r.sous, event: r.event };
};
/** Pick the read ticket of `order` up off the table. */
const takeTicket = (g: Game, order: OrderDef): Game => {
  const slot = g.k.cells.findIndex((c) => c?.kind === 'ticket' && c.ref === order.id);
  expect(slot).not.toBe(-1);
  return { ...g, k: useTable(g.k, cfg, slot).state };
};
/** A one-product salad by hand: product, chop, plate. The scraps stay on the table. */
function cook(k: KitchenState, dish: string): KitchenState {
  const slot = k.cells.findIndex((c) => c === null);
  let s = useTable(usePantry(k, cfg.recipes[dish]!.chop).state, cfg, slot).state;
  s = finishChop(s, slot);
  return useTable(useSink(s, cfg, 'rack').state, cfg, slot).state;
}

describe('a banquet by hand', () => {
  it('is served one dish at a time, and every dish leaves its scraps on the table', () => {
    let g: Game = window_(start(BANQUET));
    expect(remainingDishes(g.s, BANQUET)).toEqual(['green-salad', 'cheese-plate', 'green-salad']);
    for (const [i, dish] of ['green-salad', 'cheese-plate', 'green-salad'].entries()) {
      expect(expectedDish(g.s, BANQUET)).toBe(dish);
      const r = window_({ ...g, k: cook(g.k, dish) });
      g = r;
      expect(r.event).toMatchObject(i < 2 ? { type: 'served-part', dish, left: 2 - i } : { type: 'served', dishes: 1 });
    }
    expect(isShiftOver(g.s)).toBe(true);
    // the old ticket and three lots of scraps
    expect(used(tableOf(g.k))).toBe(4);
  });

  it('takes its dishes in any order, but not one it did not ask for twice', () => {
    const g = window_(start(BANQUET));
    const once = window_({ ...g, k: cook(g.k, 'cheese-plate') });
    expect(once.event.type).toBe('served-part');
    expect(window_({ ...once, k: cook(once.k, 'cheese-plate') }).event).toMatchObject({ type: 'wrong-dish' });
  });
});

describe('the sous-chef', () => {
  it('takes a read ticket at the door, and the order is no longer on the chef’s table', () => {
    let g: Game = window_(start(BANQUET));
    g = takeTicket(g, BANQUET);
    const r = door(g);
    expect(r.event).toMatchObject({ type: 'handed', fee: 25, sec: workSec(SOUS, 3) });
    expect(r.k.hand).toBeNull();
    expect(used(tableOf(r.k))).toBe(0);
    expect(r.sous).toMatchObject({ status: 'working', order: BANQUET.id, dishes: 3 });
    expect(inBackRoom(r.sous, r.s, BANQUET)).toBe(true);
    // the chef does not read a ticket that is in the back room
    expect(window_(r).event.type).toBe('none');
  });

  it('comes back with one tray; the summary takes one cell, the whole banquet is served at once', () => {
    let g: Game = door(takeTicket(window_(start(BANQUET)), BANQUET));
    expect(door(g).event.type).toBe('not-ready');
    g = { ...g, sous: tickSous(g.sous, workSec(SOUS, 3)) };
    expect(g.sous.status).toBe('ready');
    const taken = door(g);
    expect(taken.event).toEqual({ type: 'tray-taken', order: BANQUET.id });
    g = taken;
    expect(g.k.hand).toEqual({ kind: 'tray', ref: BANQUET.id });
    expect(remembers(g.k, BANQUET)).toBe(true);
    expect(used(tableOf(g.k))).toBe(1);
    const served = window_(g);
    expect(served.event).toMatchObject({ type: 'served', dishes: 3 });
    expect(isShiftOver(served.s)).toBe(true);
    // the tray goes back to the back room: no plate is left on the sill
    expect(served.k.plates.sill).toBe(0);
    // and the chef's table holds one stale scroll: no scraps
    expect(used(tableOf(served.k))).toBe(1);
  });

  it('brings what is left of a banquet already half served', () => {
    let g: Game = window_(start(BANQUET));
    g = window_({ ...g, k: cook(g.k, 'green-salad') });
    g = door(takeTicket(g, BANQUET));
    expect(g.sous).toMatchObject({ dishes: 2 });
    g = door({ ...g, sous: tickSous(g.sous, 99) });
    expect(window_(g).event).toMatchObject({ type: 'served', dishes: 2 });
  });

  it('takes one order at a time', () => {
    let g: Game = window_(window_(start(BANQUET, SALAD)));
    g = door(takeTicket(g, BANQUET));
    g = takeTicket(g, SALAD);
    expect(door(g).event.type).toBe('busy');
  });

  it('does not guess a vague order, but takes it once it is clear', () => {
    let g: Game = window_(start(VAGUE));
    g = takeTicket(g, VAGUE);
    expect(door(g).event.type).toBe('vague');
    g = { ...g, k: useTable(g.k, cfg, g.k.cells.findIndex((c) => c === null)).state };
    g = window_(g); // ask again
    g = takeTicket(g, VAGUE);
    expect(door(g).event.type).toBe('handed');
  });

  it('needs a free cell for his summary', () => {
    let g: Game = door(takeTicket(window_(start(BANQUET)), BANQUET));
    g = { ...g, sous: tickSous(g.sous, 99), k: { ...g.k, cells: g.k.cells.map(() => ({ kind: 'leftover' as const, ref: 'tomato' })) } };
    expect(door(g).event.type).toBe('full');
    // the broom leaves room, and the tray is not swept along with the rest later
    g = { ...g, k: useBroom(g.k).state };
    g = door(g);
    expect(g.k.hand?.kind).toBe('tray');
    const put = useTable(g.k, cfg, 1).state;
    expect(useBroom(put).state.cells.some((c) => c?.kind === 'tray')).toBe(true);
  });

  it('throws his work out when the customer leaves first', () => {
    let g: Game = door(takeTicket(window_(start(BANQUET, SALAD)), BANQUET));
    const gone = expireOrder(g.k, g.s, BANQUET);
    expect(gone.shift.delegated).toEqual([]);
    expect(dropLeftOrders(g.sous, gone.shift)).toEqual(FREE);
    // a tray nobody wants anymore goes in the trash
    g = { ...g, k: { ...g.k, hand: { kind: 'tray', ref: BANQUET.id } } };
    expect(useTrash(g.k).state.hand).toBeNull();
  });

  it('a ticket in hand that is not for him goes back on the table', () => {
    const g = takeTicket(window_(start(SALAD)), SALAD);
    expect(g.k.hand?.kind).toBe('ticket');
    const back = useTable(g.k, cfg, 0).state;
    expect(remembers(back, SALAD)).toBe(true);
  });
});

describe('what he costs', () => {
  const eco = { orderReward: 15, maxTip: 10, latePenalty: 5 };
  const full = { totalSec: 100, remainingSec: 100 };

  it('a banquet pays for every dish on it', () => {
    expect(payoutForDelivered(full, eco, 3).total).toBe(55);
    expect(payoutForPart(eco)).toMatchObject({ reward: 15, tip: 0 });
  });

  it('pays off on a banquet, not on one salad', () => {
    const banquet = record(record(emptyLedger(), payoutForSous(25)), payoutForDelivered(full, eco, 3));
    expect(ledgerTotal(banquet)).toBe(30);
    const salad = record(record(emptyLedger(), payoutForSous(25)), payoutForDelivered(full, eco, 1));
    expect(ledgerTotal(salad)).toBe(0);
    expect(salad.fees).toBe(25);
  });
});

describe('cards nobody needs', () => {
  it('a banquet still wants all of its dishes', () => {
    const g = window_(start(BANQUET, SALAD));
    expect(wantedDishes(g.s)).toEqual(['green-salad', 'cheese-plate', 'green-salad', 'green-salad']);
    expect(openOrders(g.s)).toHaveLength(2);
  });
});
