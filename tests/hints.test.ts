import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LevelSchema } from '@/content/schema';
import { toOrderDefs } from '@/content/orders';
import { nextStep, type Hint } from '@/rules/hints';
import {
  createKitchen,
  finishChop,
  finishWash,
  plateCount,
  tableOf,
  takeFromSill,
  tickKitchen,
  useBroom,
  useNote,
  usePantry,
  useSink,
  useStove,
  useTable,
  useTrash,
  type KitchenConfig,
  type KitchenState,
} from '@/rules/kitchen';
import { arrive, currentOrder, expireOrder, isShiftOver, openOrders, remembers, startShift, unhappyCount, useOrderWindow, type ShiftState } from '@/rules/orders';
import { used } from '@/rules/table';

const level = LevelSchema.parse(JSON.parse(readFileSync('content/levels/level-1.json', 'utf8')));
const cfg: KitchenConfig = {
  table: level.table,
  burners: 2,
  recipes: level.recipes,
  defaultChopSec: 2,
  defaultCookSec: 10,
  plates: level.plates.count,
  washSec: level.plates.washSec,
};

interface Game {
  k: KitchenState;
  s: ShiftState;
}
const start = (shift = 1): Game => ({ k: createKitchen(cfg), s: startShift(toOrderDefs(level, shift)) });
const hint = (g: Game, tools: string[] = []) => nextStep(g.k, g.s, cfg, { customerWaiting: true, tools });
const step = (h: Hint) => `${h.station}:${h.action}`;

/** Press E where the hint points. */
function follow(g: Game, h: Hint): Game {
  switch (h.station) {
    case 'window': {
      if (h.spot === 'plates') return { ...g, k: takeFromSill(g.k).state };
      const r = useOrderWindow(g.k, g.s, 0);
      return { k: r.kitchen, s: r.shift };
    }
    case 'pantry':
      return { ...g, k: usePantry(g.k, h.item!).state };
    case 'table': {
      const slot = h.slot ?? 0;
      const r = useTable(g.k, cfg, slot);
      return { ...g, k: r.event.type === 'chop-start' ? finishChop(r.state, slot) : r.state };
    }
    case 'stove':
      return { ...g, k: useStove(g.k, cfg, h.burner ?? 0).state };
    case 'sink': {
      const r = useSink(g.k, cfg, h.spot === 'basin' ? 'basin' : 'rack');
      return { ...g, k: r.event.type === 'wash-start' ? finishWash(r.state) : r.state };
    }
    case 'trash':
      return { ...g, k: useTrash(g.k).state };
    case 'tool':
      return { ...g, k: h.tool === 'broom' ? useBroom(g.k).state : useNote(g.k, openOrders(g.s).map((o) => o.id)).state };
  }
}

/** One hint, or (when there is none) ten seconds of waiting for the pot. */
function advance(g: Game, tools: string[] = [], trail?: Hint[]): Game {
  const h = hint(g, tools);
  if (!h) {
    // the only time there is nothing to do is while the pot is on
    expect(g.k.burners.some((b) => b && b.remainingSec > 0)).toBe(true);
    return { ...g, k: tickKitchen(g.k, 10) };
  }
  const next = follow(g, h);
  expect(next, `hint ${JSON.stringify(h)} changed nothing`).not.toEqual(g);
  expect(plateCount(next.k), `a plate got lost at ${JSON.stringify(h)}`).toBe(level.plates.count);
  trail?.push(h);
  return next;
}

/** Play the whole shift doing only what the hints say. Returns every hint followed. */
function playByHints(tools: string[] = [], queued = false, shift = 1): { g: Game; trail: Hint[] } {
  let g = start(shift);
  const trail: Hint[] = [];
  for (let i = 0; i < 900 && !isShiftOver(g.s); i++) {
    // a slow kitchen: the second customer is always already there
    if (queued && openOrders(g.s).length < level.queue.max) g = { ...g, s: arrive(g.s) };
    g = advance(g, tools, trail);
  }
  return { g, trail };
}

describe('idle hints: the next useful step', () => {
  it('no customer at the window, no hint', () => {
    const g = start();
    expect(nextStep(g.k, g.s, cfg, { customerWaiting: false, tools: [] })).toBeNull();
  });

  it('walks a salad from ticket to window', () => {
    let g = start();
    const steps: string[] = [];
    while (g.s.current === 0) {
      const h = hint(g)!;
      steps.push(step(h));
      g = follow(g, h);
    }
    expect(steps).toEqual(['window:read', 'pantry:take', 'table:put', 'table:chop', 'sink:take-plate', 'table:plate', 'window:serve']);
  });

  it('puts a sandwich together: sausage under the knife, bread onto the plate, sausage on top', () => {
    let g = start();
    while (g.s.current < 2) g = advance(g);
    const steps: string[] = [];
    while (g.s.current === 2) {
      const h = hint(g)!;
      steps.push(step(h));
      g = follow(g, h);
    }
    expect(steps).toEqual([
      'window:read',
      'window:ask',
      'pantry:take',
      'table:put',
      'table:chop',
      'pantry:take',
      'table:put',
      'sink:take-plate',
      'table:plate',
      'table:plate',
      'window:serve',
    ]);
  });

  it('sends soup through the stove and fetches the plate while it cooks', () => {
    let g = start();
    while (g.s.current === 0) g = advance(g);
    const steps: string[] = [];
    while (g.s.current === 1) {
      const h = hint(g);
      steps.push(h ? step(h) : 'wait');
      g = advance(g);
    }
    expect(steps).toEqual([
      'window:read',
      'pantry:take',
      'table:put',
      'table:chop',
      'table:take-chopped',
      'stove:cook',
      'sink:take-plate',
      'wait',
      'stove:take-dish',
      'window:serve',
    ]);
  });

  it('a vague ticket is pointed back to the window, not solved', () => {
    let g = start();
    while (g.s.current < 2) g = advance(g);
    g = follow(g, hint(g)!); // read
    expect(hint(g)).toEqual({ station: 'window', action: 'ask' });
  });

  it('wrong or useless things in hand go back or to the trash', () => {
    const g = follow(start(), { station: 'window', action: 'read' });
    const holding = (hand: KitchenState['hand']) => hint({ ...g, k: { ...g.k, hand } });
    expect(holding({ kind: 'ingredient', ref: 'onion' })).toEqual({ station: 'pantry', action: 'return', item: 'onion' });
    expect(holding({ kind: 'dish', ref: 'tomato-soup' })).toEqual({ station: 'trash', action: 'trash' });
    expect(holding({ kind: 'leftover', ref: 'tomato' })).toEqual({ station: 'trash', action: 'trash' });
    expect(holding({ kind: 'plate', ref: 'dirty' })).toEqual({ station: 'sink', action: 'to-sink', spot: 'basin' });
  });

  it('a dish cooked before reading the ticket is set down first', () => {
    const g = start();
    const k = { ...g.k, hand: { kind: 'dish' as const, ref: 'tomato-salad' } };
    expect(hint({ ...g, k })).toEqual({ station: 'table', action: 'put', slot: 0 });
  });

  it('when the rack is empty it walks a dirty plate from the sill through the sink', () => {
    const { trail } = playByHints();
    const steps = trail.map(step);
    const at = steps.indexOf('window:take-dirty');
    expect(at).toBeGreaterThan(-1);
    expect(steps.slice(at, at + 4)).toEqual(['window:take-dirty', 'sink:to-sink', 'sink:wash', 'sink:take-plate']);
  });

  it('with a full table it points at the stale things, one trip at a time', () => {
    const { trail } = playByHints();
    const junk = trail.filter((h) => h.action === 'clear-away').length;
    expect(junk).toBeGreaterThan(0);
    expect(trail.filter((h) => h.action === 'trash').length).toBe(junk);
  });

  it('following the hints alone finishes the shift with everyone served', () => {
    const { g } = playByHints();
    expect(isShiftOver(g.s)).toBe(true);
    expect(unhappyCount(g.s)).toBe(0);
  });

  it('also with two customers at the window all the time', () => {
    const { g } = playByHints([], true);
    expect(isShiftOver(g.s)).toBe(true);
    expect(unhappyCount(g.s)).toBe(0);
  });

  for (const tool of ['broom', 'note']) {
    it(`with the ${tool} bought it points at the tool instead of the trash`, () => {
      const { g, trail } = playByHints([tool], true);
      expect(isShiftOver(g.s)).toBe(true);
      expect(trail.some((h) => h.station === 'tool' && h.tool === tool)).toBe(true);
      expect(trail.some((h) => h.action === 'clear-away')).toBe(false);
    });
  }
});

describe('the later shifts of the level', () => {
  for (const shift of [2, 3]) {
    for (const tools of [[], ['broom'], ['note'], ['broom', 'note']]) {
      for (const queued of [false, true]) {
        it(`shift ${shift} can be finished by the hints alone (${tools.join(' + ') || 'no tools'}${queued ? ', two at the window' : ''})`, () => {
          const { g } = playByHints(tools, queued, shift);
          expect(isShiftOver(g.s)).toBe(true);
          expect(unhappyCount(g.s)).toBe(0);
        });
      }
    }
  }
});

describe('broom and note', () => {
  /** Orders 1–3 done by the hints, the fourth ticket read: the table is full. */
  const fullAtOrder4 = (): Game => {
    let g = start();
    while (g.s.current < 3 || !remembers(g.k, currentOrder(g.s)!)) g = advance(g);
    expect(used(tableOf(g.k))).toBe(8);
    return g;
  };

  it('the broom empties the table and the chef forgets the order: one more trip to the window', () => {
    const g = fullAtOrder4();
    const r = useBroom(g.k);
    expect(r.event).toEqual({ type: 'swept', count: 8 });
    expect(used(tableOf(r.state))).toBe(0);
    expect(remembers(r.state, currentOrder(g.s)!)).toBe(false);
    expect(hint({ ...g, k: r.state })).toEqual({ station: 'window', action: 'read' });
    expect(useBroom(r.state).event.type).toBe('none');
  });

  it('the note leaves one cell and the chef still remembers: straight to the pantry', () => {
    const g = fullAtOrder4();
    const order = currentOrder(g.s)!;
    const r = useNote(g.k, [order.id]);
    expect(r.event).toEqual({ type: 'compacted', count: 7 });
    expect(r.state.cells.filter(Boolean)).toEqual([{ kind: 'note', ref: order.id }]);
    expect(remembers(r.state, order)).toBe(true);
    expect(hint({ ...g, k: r.state })).toEqual({ station: 'pantry', action: 'take', item: 'tomato' });
    // nothing but the note left: nothing to compact
    expect(useNote(r.state, [order.id]).event.type).toBe('none');
  });

  it('a second note keeps the order and drops the ones already closed', () => {
    const g = fullAtOrder4();
    const order = currentOrder(g.s)!;
    let k = useNote(g.k, [order.id]).state;
    k = { ...k, hand: null };
    k = useTable(usePantry(k, 'onion').state, cfg, 3).state;
    k = useNote(k, [order.id]).state;
    expect(k.cells.filter(Boolean)).toEqual([{ kind: 'note', ref: order.id }]);
    expect(useNote(useTable(usePantry(k, 'onion').state, cfg, 3).state, []).state.cells.filter(Boolean)).toEqual([{ kind: 'note', ref: '' }]);
  });
});

describe('patience runs out', () => {
  it('the customer leaves unhappy, the next one comes, the ticket stays as stale context', () => {
    const g = follow(start(), { station: 'window', action: 'read' });
    const r = expireOrder(g.k, g.s);
    expect(r.event.type).toBe('expired');
    expect(r.shift.current).toBe(1);
    expect(unhappyCount(r.shift)).toBe(1);
    expect(currentOrder(r.shift)?.id).toBe('order-2');
    expect(r.kitchen.cells.filter(Boolean)).toEqual([{ kind: 'leftover', ref: 'scroll' }]);
  });
});
