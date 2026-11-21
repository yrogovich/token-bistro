import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LevelSchema } from '@/content/schema';
import { createKitchen, finishChop, tableOf, usePantry, useSink, useTable, useBroom, useNote, useTrash, type KitchenConfig, type KitchenState } from '@/rules/kitchen';
import { expectedDish, expireOrder, isClarified, isShiftOver, openOrders, remainingDishes, remembers, startShift, useOrderWindow, wantedDishes, type OrderDef, type ShiftState } from '@/rules/orders';
import { FREE, dropLeftOrders, inBackRoom, tickCrew, useBackRoom, workSec, type Crew, type HelperConfig } from '@/rules/sous';
import { lookupFor, useArchive, WASTED_PAGES } from '@/rules/research';
import { emptyLedger, ledgerTotal, payoutForDelivered, payoutForPart, payoutForSous, record } from '@/rules/economy';
import { used } from '@/rules/table';

// The bistro's menu is enough to try the rules on, with one dish off it: lettuce and mushrooms.
const level = LevelSchema.parse(JSON.parse(readFileSync('content/levels/level-2.json', 'utf8')));
const cfg: KitchenConfig = {
  table: level.table,
  burners: 2,
  recipes: { ...level.recipes, 'secret-salad': { chop: 'lettuce', extra: ['mushroom'], chopSec: 2, hidden: true } },
  defaultChopSec: 2,
  defaultCookSec: 10,
  plates: 99,
  washSec: 2,
};
const HELPERS: Record<string, HelperConfig> = {
  'sous-chef': { role: 'cook', price: 25, startSec: 4, secPerDish: 8 },
  scout: { role: 'find', price: 10, startSec: 6 },
  planner: { role: 'plan', price: 15, startSec: 8 },
};
const SOUS = HELPERS['sous-chef']!;

const BANQUET: OrderDef = { id: 'order-1', customer: 'grandma', dish: 'green-salad', more: ['cheese-plate', 'green-salad'], vague: false };
const SALAD: OrderDef = { id: 'order-2', customer: 'kid', dish: 'green-salad', vague: false };
const VAGUE: OrderDef = { id: 'order-3', customer: 'hurry', dish: null, vague: true, clarifiedDish: 'cheese-plate' };
const LAST_TIME: OrderDef = { id: 'order-4', customer: 'artist', dish: null, vague: true, recall: true, clarifiedDish: 'cheese-plate' };
const SECRET: OrderDef = { id: 'order-5', customer: 'critic', dish: 'secret-salad', vague: false };

interface Game {
  k: KitchenState;
  s: ShiftState;
  crew: Crew;
}
const start = (...orders: OrderDef[]): Game => {
  let s = startShift(orders);
  while (s.arrived < orders.length) s = { ...s, arrived: s.arrived + 1 };
  return { k: createKitchen(cfg), s, crew: { 'sous-chef': FREE, scout: FREE, planner: FREE } };
};
const window_ = (g: Game): Game & { event: ReturnType<typeof useOrderWindow>['event'] } => {
  const r = useOrderWindow(g.k, g.s, 0);
  return { ...g, k: r.kitchen, s: r.shift, event: r.event };
};
const door = (g: Game, helper = 'sous-chef'): Game & { event: ReturnType<typeof useBackRoom>['event'] } => {
  const r = useBackRoom(g.k, g.s, g.crew, helper, HELPERS, cfg.recipes);
  return { k: r.kitchen, s: r.shift, crew: r.crew, event: r.event };
};
const wait = (g: Game, sec = 99): Game => ({ ...g, crew: tickCrew(g.crew, sec) });
const master = (g: Game) => g.crew['sous-chef']!;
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
    expect(master(r)).toMatchObject({ status: 'working', order: BANQUET.id, dishes: 3 });
    expect(inBackRoom(r.crew, r.s, BANQUET)).toBe(true);
    // the chef does not read a ticket that is in the back room
    expect(window_(r).event.type).toBe('none');
  });

  it('comes back with one tray; the summary takes one cell, the whole banquet is served at once', () => {
    let g: Game = door(takeTicket(window_(start(BANQUET)), BANQUET));
    expect(door(g).event.type).toBe('not-ready');
    g = wait(g, workSec(SOUS, 3));
    expect(master(g).status).toBe('ready');
    const taken = door(g);
    expect(taken.event).toEqual({ type: 'taken', order: BANQUET.id, helper: 'sous-chef', role: 'cook' });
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
    expect(master(g)).toMatchObject({ dishes: 2 });
    g = door(wait(g));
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
    g = { ...wait(g), k: { ...g.k, cells: g.k.cells.map(() => ({ kind: 'leftover' as const, ref: 'tomato' })) } };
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
    expect(dropLeftOrders(g.crew, gone.shift)['sous-chef']).toEqual(FREE);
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

describe('the archive by hand', () => {
  it('"the same as last time": asking does not help, the order book does, and its pages pile up', () => {
    let g: Game = window_(start(LAST_TIME));
    expect(window_(g).event).toMatchObject({ type: 'ask-book' });
    expect(lookupFor(g.k, g.s, cfg.recipes, LAST_TIME)).toEqual({ kind: 'recall' });
    const r = useArchive(g.k, g.s, cfg.recipes);
    expect(r.event).toMatchObject({ type: 'found', lookup: { kind: 'recall' } });
    expect(isClarified(r.shift, LAST_TIME)).toBe(true);
    expect(expectedDish(r.shift, LAST_TIME)).toBe('cheese-plate');
    // the ticket, the answer and the pages read for nothing
    expect(used(tableOf(r.kitchen))).toBe(2 + WASTED_PAGES);
    g = { ...g, k: r.kitchen, s: r.shift };
    expect(useArchive(g.k, g.s, cfg.recipes).event.type).toBe('none');
  });

  it('a dish off the menu cannot be put together until its recipe is on the table', () => {
    let g: Game = window_(start(SECRET));
    // the green salad, and chopped mushrooms next to it
    g = { ...g, k: cook(g.k, 'green-salad') };
    const slot = g.k.cells.findIndex((c) => c === null);
    let k = finishChop(useTable(usePantry(g.k, 'mushroom').state, cfg, slot).state, slot);
    expect(useTable(k, cfg, slot).event.type).not.toBe('plated');
    const read = useArchive({ ...k, hand: null, cells: k.cells.map((c, i) => (i === slot ? null : c)) }, g.s, cfg.recipes);
    expect(read.event).toMatchObject({ type: 'found', lookup: { kind: 'recipe', dish: 'secret-salad' } });
    // with the recipe on the table, the same move makes the dish
    k = { ...read.kitchen, hand: k.hand };
    const free = k.cells.findIndex((c) => c === null);
    k = finishChop(useTable(usePantry({ ...k, hand: null }, 'mushroom').state, cfg, free).state, free);
    k = { ...k, hand: g.k.hand };
    expect(useTable(k, cfg, free).event).toEqual({ type: 'plated', dish: 'secret-salad' });
  });

  it('needs room on the table for all it reads', () => {
    const g = window_(start(SECRET));
    const k = { ...g.k, cells: g.k.cells.map((c, i) => c ?? (i < 6 ? { kind: 'leftover' as const, ref: 'tomato' } : null)) };
    expect(useArchive(k, g.s, cfg.recipes).event.type).toBe('full');
  });

  it('the note keeps a recipe that was looked up; the broom does not', () => {
    const g = window_(start(SECRET));
    const r = useArchive(g.k, g.s, cfg.recipes);
    expect(useNote(r.kitchen, [SECRET.id]).state.cells.filter(Boolean).map((c) => c!.kind).sort()).toEqual(['note', 'recipe']);
    expect(useBroom(r.kitchen).state.cells.filter(Boolean)).toEqual([]);
  });
});

describe('the scout and the planner', () => {
  it('the scout reads the order book in the back room and brings back only the answer', () => {
    let g: Game & { event: ReturnType<typeof useBackRoom>['event'] } = door(takeTicket(window_(start(LAST_TIME)), LAST_TIME), 'scout');
    expect(g.event).toMatchObject({ type: 'handed', helper: 'scout', fee: 10, sec: 6 });
    g = door(wait(g), 'scout');
    expect(g.event).toMatchObject({ type: 'taken', role: 'find' });
    expect(isClarified(g.s, LAST_TIME)).toBe(true);
    expect(g.k.hand).toBeNull();
    // the ticket only: no pages
    expect(g.k.cells.filter(Boolean)).toEqual([{ kind: 'ticket', ref: LAST_TIME.id }]);
  });

  it('the planner works out the recipe; the dish is still the chef’s to cook', () => {
    let g: Game & { event: ReturnType<typeof useBackRoom>['event'] } = door(takeTicket(window_(start(SECRET)), SECRET), 'planner');
    expect(g.event).toMatchObject({ type: 'handed', helper: 'planner', fee: 15 });
    g = door(wait(g), 'planner');
    expect(g.event).toMatchObject({ type: 'taken', role: 'plan' });
    expect(g.k.hand).toBeNull();
    expect(g.k.cells.filter(Boolean)).toEqual([
      { kind: 'ticket', ref: SECRET.id },
      { kind: 'recipe', ref: 'secret-salad' },
    ]);
    expect(lookupFor(g.k, g.s, cfg.recipes, SECRET)).toBeNull();
  });

  it('they only read: a dish to cook is not their job, and each keeps to his own', () => {
    const salad = takeTicket(window_(start(SALAD)), SALAD);
    expect(door(salad, 'scout').event).toEqual({ type: 'not-mine', role: 'find' });
    expect(door(salad, 'planner').event).toEqual({ type: 'not-mine', role: 'plan' });
    const secret = takeTicket(window_(start(SECRET)), SECRET);
    expect(door(secret, 'scout').event).toEqual({ type: 'not-mine', role: 'find' });
    const lastTime = takeTicket(window_(start(LAST_TIME)), LAST_TIME);
    expect(door(lastTime, 'planner').event).toEqual({ type: 'not-mine', role: 'plan' });
    const vague = takeTicket(window_(start(VAGUE)), VAGUE);
    expect(door(vague, 'scout').event).toEqual({ type: 'vague' });
  });

  it('the master does all of it: he looks "the same as last time" up himself and cooks it', () => {
    let g: Game & { event: ReturnType<typeof useBackRoom>['event'] } = door(takeTicket(window_(start(LAST_TIME)), LAST_TIME));
    expect(g.event).toMatchObject({ type: 'handed', fee: 25 });
    expect(master(g)).toMatchObject({ dishes: 1 });
    g = door(wait(g));
    expect(g.k.hand).toEqual({ kind: 'tray', ref: LAST_TIME.id });
    expect(window_(g).event).toMatchObject({ type: 'served', dishes: 1 });
  });

  it('three helpers work at once, each on his own order', () => {
    let g: Game = window_(window_(window_(start(BANQUET, LAST_TIME, SECRET))));
    g = door(takeTicket(g, BANQUET));
    g = door(takeTicket(g, LAST_TIME), 'scout');
    g = door(takeTicket(g, SECRET), 'planner');
    expect(Object.values(g.crew).map((h) => h.status)).toEqual(['working', 'working', 'working']);
    expect(g.s.delegated).toHaveLength(3);
    expect(g.k.cells.filter(Boolean)).toEqual([]);
  });
});
