import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LevelSchema } from '@/content/schema';
import { toOrderDefs } from '@/content/orders';
import { createKitchen, finishChop, tableOf, tickKitchen, usePantry, useSink, useStove, useTable, type KitchenConfig, type KitchenState } from '@/rules/kitchen';
import {
  arrive,
  currentOrder,
  expectedDish,
  expireOrder,
  isShiftOver,
  openOrders,
  remembers,
  startShift,
  unhappyCount,
  useOrderWindow,
  type ShiftState,
} from '@/rules/orders';
import { clear, status, used } from '@/rules/table';

const level = LevelSchema.parse(JSON.parse(readFileSync('content/levels/level-1.json', 'utf8')));
const cfg: KitchenConfig = {
  table: level.table,
  burners: 2,
  recipes: level.recipes,
  defaultChopSec: 2,
  defaultCookSec: 10,
  plates: 99, // washing up is not what these tests are about
  washSec: 2,
};

interface Game {
  k: KitchenState;
  s: ShiftState;
}

const start = (): Game => ({ k: createKitchen(cfg), s: startShift(toOrderDefs(level)) });
const at = (g: Game, roll = 0): Game & { event: ReturnType<typeof useOrderWindow>['event'] } => {
  const r = useOrderWindow(g.k, g.s, roll);
  return { k: r.kitchen, s: r.shift, event: r.event };
};

const freeCell = (k: KitchenState) => k.cells.findIndex((c) => c === null);

type Dish = 'tomato-salad' | 'cucumber-salad' | 'tomato-soup' | 'sausage-sandwich';

/**
 * The way a player cooks: the product onto the table, chop (the scraps stay in the cell), then
 * plate it, boil it, or put it on a plate that already has the bread.
 */
function cook(k: KitchenState, dish: Dish): KitchenState {
  const recipe = cfg.recipes[dish]!;
  const slot = freeCell(k);
  let s = useTable(usePantry(k, recipe.chop).state, cfg, slot).state;
  s = finishChop(s, slot);
  if (recipe.cook) {
    s = tickKitchen(useStove(useTable(s, cfg, slot).state, cfg, 0).state, 10);
    return useStove(useSink(s, cfg, 'rack').state, cfg, 0).state;
  }
  if (recipe.base) {
    const whole = freeCell(s);
    s = useTable(usePantry(s, recipe.base).state, cfg, whole).state;
    s = useTable(useSink(s, cfg, 'rack').state, cfg, whole).state; // the bread onto the plate
  } else {
    s = useSink(s, cfg, 'rack').state;
  }
  return useTable(s, cfg, slot).state;
}

describe('orders at the window', () => {
  it('reading the ticket puts a scroll on the table', () => {
    const g = at(start());
    expect(g.event.type).toBe('ticket-read');
    expect(used(tableOf(g.k))).toBe(1);
    expect(remembers(g.k, currentOrder(g.s)!)).toBe(true);
    // nothing more to read on a clear ticket
    expect(at(g).event.type).toBe('none');
  });

  it('a dish cannot be served for a ticket the chef has not read', () => {
    const g = start();
    const r = at({ k: cook(g.k, 'tomato-salad'), s: g.s });
    expect(r.event.type).toBe('forgot');
    expect(r.k.hand).toEqual({ kind: 'dish', ref: 'tomato-salad' });
  });

  it('the wrong dish is refused and stays in hand', () => {
    const g = at(start());
    const r = at({ k: cook(g.k, 'tomato-soup'), s: g.s });
    expect(r.event).toEqual({ type: 'wrong-dish', expected: 'cucumber-salad' });
    expect(r.k.hand?.ref).toBe('tomato-soup');
    expect(r.s.current).toBe(0);
  });

  it('serving closes the order; its ticket stays on the table as stale context', () => {
    const g = at(start());
    const r = at({ k: cook(g.k, 'cucumber-salad'), s: g.s });
    expect(r.event.type).toBe('served');
    expect(r.s.current).toBe(1);
    expect(r.k.cells.filter(Boolean)).toEqual([
      { kind: 'leftover', ref: 'scroll' },
      { kind: 'leftover', ref: 'cucumber' },
    ]);
    // the plate comes back dirty
    expect(r.k.plates.sill).toBe(1);
    // the window is empty, so the next customer comes up
    expect(currentOrder(r.s)?.id).toBe('order-2');
  });

  it('a sandwich put together without a plate is not handed over', () => {
    const g = at(start());
    const r = at({ k: { ...g.k, hand: { kind: 'assembled', ref: 'sausage-sandwich' } }, s: g.s });
    expect(r.event).toEqual({ type: 'needs-plate' });
    expect(r.k.hand).toEqual({ kind: 'assembled', ref: 'sausage-sandwich' });
    expect(r.s.current).toBe(0);
  });

  it('sweeping the table makes the chef forget the order until he reads it again', () => {
    let g: Game = at(start());
    expect(clear(tableOf(g.k)).slots).toHaveLength(0);
    g = { k: { ...g.k, cells: g.k.cells.map(() => null) }, s: g.s };
    expect(remembers(g.k, currentOrder(g.s)!)).toBe(false);
    expect(at(g).event.type).toBe('ticket-read');
  });

  it('with a full table the ticket cannot be read', () => {
    let k = createKitchen(cfg);
    for (let i = 0; i < 8; i++) k = useTable(usePantry(k, 'onion').state, cfg, i).state;
    expect(useOrderWindow(k, startShift(toOrderDefs(level)), 0).event.type).toBe('full');
  });
});

describe('two customers at the window', () => {
  it('a second customer can come while the first still waits; each ticket is read in turn', () => {
    let g: Game = start();
    g = { ...g, s: arrive(g.s) };
    expect(openOrders(g.s).map((o) => o.id)).toEqual(['order-1', 'order-2']);
    const first = at(g);
    const second = at(first);
    expect([first.event, second.event].map((e) => (e.type === 'ticket-read' ? e.order.id : e.type))).toEqual(['order-1', 'order-2']);
    expect(used(tableOf(second.k))).toBe(2);
  });

  it('a dish goes to whoever ordered it, not to the first in line', () => {
    let g: Game = start();
    g = at(at({ ...g, s: arrive(g.s) })); // both tickets read: salad first, soup second
    const r = at({ k: cook(g.k, 'tomato-soup'), s: g.s });
    expect(r.event.type === 'served' && r.event.order.id).toBe('order-2');
    expect(openOrders(r.s).map((o) => o.id)).toEqual(['order-1']);
    // one customer is still there, so nobody new walks up on their own
    expect(r.s.arrived).toBe(2);
  });

  it('either of them can run out of patience', () => {
    let g: Game = start();
    g = { ...g, s: arrive(g.s) };
    const r = expireOrder(g.k, g.s, openOrders(g.s)[1]);
    expect(r.event.type === 'expired' && r.event.order.id).toBe('order-2');
    expect(openOrders(r.shift).map((o) => o.id)).toEqual(['order-1']);
    expect(unhappyCount(r.shift)).toBe(1);
  });

  it('nobody comes after the last order', () => {
    let s = startShift(toOrderDefs(level));
    for (let i = 0; i < 10; i++) s = arrive(s);
    expect(s.arrived).toBe(level.shifts[0]!.orders.length);
  });
});

describe('vague ticket', () => {
  const toVague = (): Game => {
    let g: Game = start();
    for (const dish of ['cucumber-salad', 'tomato-soup'] as const) {
      g = at(g);
      g = at({ k: cook(g.k, dish), s: g.s });
    }
    expect(currentOrder(g.s)?.vague).toBe(true);
    return at(g); // read it
  };

  it('asking again clarifies it and costs one cell', () => {
    const g = toVague();
    expect(expectedDish(g.s)).toBeNull();
    const before = used(tableOf(g.k));
    const asked = at(g);
    expect(asked.event.type).toBe('clarified');
    expect(used(tableOf(asked.k))).toBe(before + 1);
    expect(expectedDish(asked.s)).toBe('sausage-sandwich');
  });

  it('served blind it is a coin toss, and the customer leaves a remark on the table either way', () => {
    const g = toVague();
    const dish = cook(g.k, 'tomato-soup');
    const lucky = at({ k: dish, s: g.s }, 0.2);
    const unlucky = at({ k: dish, s: g.s }, 0.8);
    expect(lucky.event.type).toBe('served');
    expect(unlucky.event.type).toBe('rejected');
    expect(unhappyCount(lucky.s)).toBe(0);
    expect(unhappyCount(unlucky.s)).toBe(1);
    expect(used(tableOf(lucky.k))).toBe(used(tableOf(unlucky.k)));
  });
});

describe('level 1 scenario: the table fills up by the fourth order', () => {
  for (const path of ['asks to clarify', 'serves blind'] as const) {
    it(`when the player ${path}`, () => {
      let g: Game = start();
      const counts: number[] = [];

      // order 1: salad, order 2: soup. Each leaves its ticket and the scraps.
      for (const dish of ['cucumber-salad', 'tomato-soup'] as const) {
        g = at(g);
        g = at({ k: cook(g.k, dish), s: g.s });
        counts.push(used(tableOf(g.k)));
      }
      expect(counts).toEqual([2, 4]);

      // order 3: the vague one. Asking costs a cell for the answer, gambling one for the remark.
      g = at(g);
      if (path === 'asks to clarify') g = at(g);
      g = at({ k: cook(g.k, 'sausage-sandwich'), s: g.s }, 0);
      expect(used(tableOf(g.k))).toBe(7);

      // order 4: reading the ticket takes the last cell...
      g = at(g);
      expect(used(tableOf(g.k))).toBe(8);
      expect(status(tableOf(g.k), cfg.table)).toBe('full');
      // ...and the tomato for it has nowhere to go
      const tomato = usePantry(g.k, 'tomato').state;
      expect(useTable(tomato, cfg, 0).event).toEqual({ type: 'full' });
      expect(isShiftOver(g.s)).toBe(false);
    });
  }
});
