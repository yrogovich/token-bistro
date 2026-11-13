import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LevelSchema } from '@/content/schema';
import { toOrderDefs } from '@/content/orders';
import { nextStep, type Hint } from '@/rules/hints';
import {
  createKitchen,
  finishChop,
  tableOf,
  tickKitchen,
  useBroom,
  useNote,
  usePantry,
  useStove,
  useTable,
  useTrash,
  type KitchenConfig,
  type KitchenState,
} from '@/rules/kitchen';
import { currentOrder, expireOrder, isShiftOver, remembers, startShift, unhappyCount, useOrderWindow, type ShiftState } from '@/rules/orders';
import { used } from '@/rules/table';

const level = LevelSchema.parse(JSON.parse(readFileSync('content/levels/level-1.json', 'utf8')));
const cfg: KitchenConfig = { table: level.table, burners: 2, recipes: level.recipes, defaultChopSec: 2, defaultCookSec: 10 };

interface Game {
  k: KitchenState;
  s: ShiftState;
}
const start = (): Game => ({ k: createKitchen(cfg), s: startShift(toOrderDefs(level)) });
const hint = (g: Game, tools: string[] = []) => nextStep(g.k, g.s, cfg, { customerWaiting: true, tools });

/** Press E where the hint points. */
function follow(g: Game, h: Hint): Game {
  switch (h.station) {
    case 'window': {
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
    case 'trash':
      return { ...g, k: useTrash(g.k).state };
    case 'tool':
      return { ...g, k: h.tool === 'broom' ? useBroom(g.k).state : useNote(g.k, [currentOrder(g.s)!.id]).state };
  }
}

/** Play the whole shift doing only what the hints say. Returns every hint followed. */
function playByHints(tools: string[] = []): { g: Game; trail: Hint[] } {
  let g = start();
  const trail: Hint[] = [];
  for (let i = 0; i < 400 && !isShiftOver(g.s); i++) {
    const h = hint(g, tools);
    if (!h) {
      // the only time there is nothing to do is while the pot is on
      expect(g.k.burners.some((b) => b && b.remainingSec > 0)).toBe(true);
      g = { ...g, k: tickKitchen(g.k, 1) };
      continue;
    }
    const next = follow(g, h);
    expect(next, `hint ${JSON.stringify(h)} changed nothing`).not.toEqual(g);
    trail.push(h);
    g = next;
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
      steps.push(`${h.station}:${h.action}`);
      g = follow(g, h);
    }
    expect(steps).toEqual(['window:read', 'pantry:take', 'table:put', 'table:chop', 'table:take-chopped', 'table:plate', 'window:serve']);
  });

  it('sends soup through the stove and waits while it cooks', () => {
    let g = start();
    while (g.s.current === 0) g = follow(g, hint(g)!);
    const steps: string[] = [];
    while (g.s.current === 1) {
      const h = hint(g);
      if (!h) {
        g = { ...g, k: tickKitchen(g.k, 10) };
        steps.push('wait');
        continue;
      }
      steps.push(`${h.station}:${h.action}`);
      g = follow(g, h);
    }
    expect(steps).toEqual(['window:read', 'pantry:take', 'table:put', 'table:chop', 'table:take-chopped', 'stove:cook', 'wait', 'stove:take-dish', 'window:serve']);
  });

  it('a vague ticket is pointed back to the window, not solved', () => {
    let g = start();
    while (g.s.current < 2) {
      const h = hint(g);
      g = h ? follow(g, h) : { ...g, k: tickKitchen(g.k, 10) };
    }
    g = follow(g, hint(g)!); // read
    expect(hint(g)).toEqual({ station: 'window', action: 'ask' });
  });

  it('wrong or useless things in hand go back or to the trash', () => {
    let g = follow(start(), { station: 'window', action: 'read' });
    expect(hint({ ...g, k: { ...g.k, hand: { kind: 'ingredient', ref: 'onion' } } })).toEqual({ station: 'pantry', action: 'return', item: 'onion' });
    expect(hint({ ...g, k: { ...g.k, hand: { kind: 'dish', ref: 'tomato-soup' } } })).toEqual({ station: 'trash', action: 'trash' });
    expect(hint({ ...g, k: { ...g.k, hand: { kind: 'leftover', ref: 'tomato' } } })).toEqual({ station: 'trash', action: 'trash' });
  });

  it('a dish cooked before reading the ticket is set down first', () => {
    const g = start();
    const k = { ...g.k, hand: { kind: 'dish' as const, ref: 'tomato-salad' } };
    expect(hint({ ...g, k })).toEqual({ station: 'table', action: 'put', slot: 0 });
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

  for (const tool of ['broom', 'note']) {
    it(`with the ${tool} bought it points at the tool instead of the trash`, () => {
      const { g, trail } = playByHints([tool]);
      expect(isShiftOver(g.s)).toBe(true);
      expect(trail.some((h) => h.station === 'tool' && h.tool === tool)).toBe(true);
      expect(trail.some((h) => h.action === 'clear-away')).toBe(false);
    });
  }
});

describe('broom and note', () => {
  const fullAtOrder4 = (): Game => {
    let g = start();
    while (g.s.current < 3 || !remembers(g.k, currentOrder(g.s)!)) {
      const h = hint(g);
      g = h ? follow(g, h) : { ...g, k: tickKitchen(g.k, 10) };
    }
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
    expect(r.kitchen.cells.filter(Boolean)).toEqual([{ kind: 'leftover', ref: 'scroll' }]);
  });
});
