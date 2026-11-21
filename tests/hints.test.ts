import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LevelSchema } from '@/content/schema';
import { toOrderDefs } from '@/content/orders';
import { nextStep, type Hint } from '@/rules/hints';
import {
  createKitchen,
  finishChop,
  finishRecipe,
  finishWash,
  plateCount,
  returnCards,
  tableOf,
  takeFromSill,
  tickKitchen,
  useBroom,
  useNote,
  usePantry,
  useShelf,
  useSink,
  useStove,
  useTable,
  useTrash,
  type KitchenConfig,
  type KitchenState,
} from '@/rules/kitchen';
import { arrive, currentOrder, expectedDish, expireOrder, isShiftOver, openOrders, remembers, startShift, unhappyCount, useOrderWindow, wantedDishes, type ShiftState } from '@/rules/orders';
import { FREE, tickCrew, useBackRoom, type Crew, type HelperConfig } from '@/rules/sous';
import { useArchive } from '@/rules/research';
import { used } from '@/rules/table';

const read = (id: string) => LevelSchema.parse(JSON.parse(readFileSync(`content/levels/${id}.json`, 'utf8')));
const kitOf = (lv: ReturnType<typeof read>) => ({
  level: lv,
  cfg: {
    table: lv.table,
    burners: 2,
    recipes: lv.recipes,
    defaultChopSec: 2,
    defaultCookSec: 10,
    plates: lv.plates.count,
    washSec: lv.plates.washSec,
  } satisfies KitchenConfig,
});
type Kit = ReturnType<typeof kitOf>;
const KIT1 = kitOf(read('level-1'));
const KIT2 = kitOf(read('level-2'));
const KIT3 = kitOf(read('level-3'));
const { level, cfg } = KIT1;

interface Game {
  k: KitchenState;
  s: ShiftState;
  /** the helpers of the back room, in a kitchen that has them */
  crew?: Crew;
}
const start = (shift = 1, kit: Kit = KIT1): Game => ({ k: createKitchen(kit.cfg), s: startShift(toOrderDefs(kit.level, shift)), crew: {} });
/** The helpers among the tools bought, with what each does. */
const hiredOf = (tools: string[], kit: Kit): Record<string, HelperConfig> =>
  Object.fromEntries(Object.entries(kit.level.helpers ?? {}).filter(([id]) => tools.includes(id)));
const hint = (g: Game, tools: string[] = [], kit: Kit = KIT1) => {
  const helpers = hiredOf(tools, kit);
  const crew = Object.fromEntries(Object.keys(helpers).map((id) => [id, g.crew?.[id] ?? FREE]));
  return nextStep(g.k, g.s, kit.cfg, { customerWaiting: true, tools, helpers, crew });
};
/** Seconds of the sous-chef's work that pass with every press of E in the playthroughs. */
const SEC_PER_PRESS = 1.5;
const step = (h: Hint) => `${h.station}:${h.action}`;

/** Press E where the hint points. */
function follow(g: Game, h: Hint, kit: Kit = KIT1): Game {
  const { cfg } = kit;
  switch (h.station) {
    case 'window': {
      if (h.spot === 'plates') return { ...g, k: takeFromSill(g.k).state };
      const r = useOrderWindow(g.k, g.s, 0);
      return { ...g, k: r.kitchen, s: r.shift };
    }
    case 'pantry':
      return { ...g, k: usePantry(g.k, h.item!).state };
    case 'table': {
      const slot = h.slot ?? 0;
      const r = useTable(g.k, cfg, slot);
      if (r.event.type === 'recipe-start') return { ...g, k: finishRecipe(r.state, slot) };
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
    case 'shelf':
      return { ...g, k: useShelf(g.k, cfg, h.item!).state };
    case 'tool':
      return { ...g, k: h.tool === 'broom' ? useBroom(g.k).state : useNote(g.k, openOrders(g.s).map((o) => o.id)).state };
    case 'back-room': {
      const r = useBackRoom(g.k, g.s, g.crew ?? {}, h.helper!, kit.level.helpers ?? {}, cfg.recipes);
      return { k: r.kitchen, s: r.shift, crew: r.crew };
    }
    case 'archive': {
      const r = useArchive(g.k, g.s, cfg.recipes);
      return { ...g, k: r.kitchen, s: r.shift };
    }
  }
}

/** One hint, or (when there is none) ten seconds of waiting for the pot. */
function advance(g: Game, tools: string[] = [], trail?: Hint[], kit: Kit = KIT1): Game {
  const h = hint(g, tools, kit);
  if (!h) {
    // the only time there is nothing to do is while the pot is on, or the sous-chef is busy
    const working = Object.values(g.crew ?? {}).some((x) => x.status === 'working');
    expect(working || g.k.burners.some((b) => b && b.remainingSec > 0)).toBe(true);
    return { ...g, k: tickKitchen(g.k, 10), crew: tickCrew(g.crew ?? {}, 10) };
  }
  const next = follow(g, h, kit);
  next.crew = tickCrew(next.crew ?? {}, SEC_PER_PRESS);
  expect(next, `hint ${JSON.stringify(h)} changed nothing`).not.toEqual(g);
  expect(plateCount(next.k), `a plate got lost at ${JSON.stringify(h)}`).toBe(kit.level.plates.count);
  trail?.push(h);
  return next;
}

/** Play the whole shift doing only what the hints say. Returns every hint followed. */
function playByHints(tools: string[] = [], queued = false, shift = 1, kit: Kit = KIT1): { g: Game; trail: Hint[] } {
  let g = start(shift, kit);
  const trail: Hint[] = [];
  for (let i = 0; i < 1500 && !isShiftOver(g.s); i++) {
    // a slow kitchen: the second customer is always already there
    if (queued && openOrders(g.s).length < kit.level.queue.max) g = { ...g, s: arrive(g.s) };
    g = advance(g, tools, trail, kit);
    // the scene puts back the cards nobody at the window wants any more
    const wanted = wantedDishes(g.s);
    if (wanted) g = { ...g, k: returnCards(g.k, wanted) };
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

  it('a sandwich made without a plate is sent to the plates, in hand or left on the table', () => {
    let g = start();
    while (g.s.current < 2 || expectedDish(g.s) === null) g = advance(g);
    const bare = { kind: 'assembled' as const, ref: 'sausage-sandwich' };
    expect(hint({ ...g, k: { ...g.k, hand: bare } })).toEqual({ station: 'sink', action: 'plate', spot: 'rack' });
    const free = g.k.cells.findIndex((c) => c === null);
    const onTable = { ...g.k, hand: null, cells: g.k.cells.map((c, i) => (i === free ? bare : c)) };
    expect(hint({ ...g, k: onTable })).toEqual({ station: 'sink', action: 'take-plate', spot: 'rack' });
    expect(hint({ ...g, k: { ...onTable, hand: { kind: 'plate', ref: 'clean' }, plates: { ...onTable.plates, clean: 2 } } })).toEqual({ station: 'table', action: 'plate', slot: free });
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

describe('level 2, the bistro: bigger dishes and recipe cards', () => {
  const presses = (trail: Hint[]) => trail.length;
  for (const shift of [1, 2, 3]) {
    for (const queued of [false, true]) {
      const two = queued ? ', two at the window' : '';
      it(`shift ${shift} by hand can be finished by the hints alone${two}`, () => {
        const { g, trail } = playByHints([], queued, shift, KIT2);
        expect(isShiftOver(g.s)).toBe(true);
        expect(unhappyCount(g.s)).toBe(0);
        expect(trail.some((h) => h.station === 'shelf')).toBe(false);
      });
      it(`shift ${shift} with the recipe cards (and broom, note) goes by the cards${two}`, () => {
        const { g, trail } = playByHints(['broom', 'note', 'recipes'], queued, shift, KIT2);
        expect(isShiftOver(g.s)).toBe(true);
        expect(unhappyCount(g.s)).toBe(0);
        expect(trail.some((h) => h.action === 'by-card')).toBe(true);
      });
    }
  }

  it('the cards save most of the presses of a shift of long dishes', () => {
    const byHand = presses(playByHints([], false, 1, KIT2).trail);
    const byCard = presses(playByHints(['recipes'], false, 1, KIT2).trail);
    expect(byCard).toBeLessThan(byHand * 0.7);
  });

  it('the signature crêpe by hand: both fillings chopped, the crêpe put down, then the plate goes along them', () => {
    let g = start(1, KIT2);
    const trail: Hint[] = [];
    while (!g.k.delivered.length) g = advance(g, [], trail, KIT2);
    expect(trail.map(step)).toEqual([
      'window:read',
      'pantry:take', 'table:put', 'table:chop',
      'pantry:take', 'table:put', 'table:chop',
      'pantry:take', 'table:put',
      'sink:take-plate', 'table:plate', 'table:plate', 'table:plate',
      'window:serve',
    ]);
  });

  it('the same crêpe by the card: six presses instead of fourteen', () => {
    let g = start(1, KIT2);
    const trail: Hint[] = [];
    while (!g.k.delivered.length) g = advance(g, ['recipes'], trail, KIT2);
    expect(trail.map(step)).toEqual(['window:read', 'shelf:take-card', 'table:put', 'sink:take-plate', 'table:by-card', 'window:serve']);
  });
});


describe('level 3, the restaurant: banquets and the sous-chef', () => {
  const SETS: [string, string[]][] = [
    ['by hand', []],
    ['with the cards', ['broom', 'note', 'recipes']],
    ['with the master', ['note', 'recipes', 'sous-chef']],
    ['with all three helpers', ['note', 'recipes', 'sous-chef', 'scout', 'planner']],
  ];
  for (const shift of [1, 2, 3]) {
    for (const [name, tools] of SETS) {
      for (const queued of [false, true]) {
        it(`shift ${shift} ${name} can be finished by the hints alone${queued ? ', two at the window' : ''}`, () => {
          const { g, trail } = playByHints(tools, queued, shift, KIT3);
          expect(isShiftOver(g.s)).toBe(true);
          expect(unhappyCount(g.s)).toBe(0);
          const banquets = KIT3.level.shifts[shift - 1]!.orders.some((o) => o.more);
          expect(trail.some((h) => h.station === 'back-room')).toBe(tools.includes('sous-chef') && banquets);
        });
      }
    }
  }

  it('the banquet goes to the sous-chef: the ticket is carried to the door, the tray brought back', () => {
    let g = start(1, KIT3);
    const trail: Hint[] = [];
    const tools = ['sous-chef'];
    g = { ...g, s: arrive(g.s) };
    while (!trail.some((h) => h.action === 'take-back')) g = advance(g, tools, trail, KIT3);
    const steps = trail.map(step);
    const read = steps.indexOf('window:read', steps.indexOf('window:read') + 1);
    expect(steps.slice(read, read + 3)).toEqual(['window:read', 'table:take-ticket', 'back-room:hand-over']);
  });

  it('a banquet by hand piles up on the table; given to the sous-chef it takes one cell', () => {
    // the grandma's jubilee alone: four dishes
    const banquetOnly = (tools: string[]): number => {
      let g = start(1, KIT3);
      g = { ...g, s: { ...g.s, outcomes: g.s.outcomes.map((o, i) => (i === 0 ? 'served' : o)), current: 1, arrived: 2 } };
      let most = 0;
      while (g.s.current < 2) {
        g = advance(g, tools, undefined, KIT3);
        most = Math.max(most, used(tableOf(g.k)));
      }
      return most;
    };
    const byHand = banquetOnly([]);
    const bySous = banquetOnly(['sous-chef']);
    expect(byHand).toBeGreaterThanOrEqual(5);
    expect(bySous).toBe(1);
  });

  it('the master is not worth it for one dish: the hints only send him banquets', () => {
    const { trail } = playByHints(['sous-chef'], true, 3, KIT3);
    const handed = trail.filter((h) => h.action === 'hand-over').length;
    const banquets = KIT3.level.shifts[2]!.orders.filter((o) => o.more).length;
    expect(handed).toBe(banquets);
  });

  it('each job goes to its helper: banquets to the master, "the same as last time" to the scout, the dish off the menu to the planner', () => {
    const { trail } = playByHints(['sous-chef', 'scout', 'planner'], true, 3, KIT3);
    const to = (id: string) => trail.filter((h) => h.action === 'hand-over' && h.helper === id).length;
    const orders = KIT3.level.shifts[2]!.orders;
    expect(to('sous-chef')).toBe(orders.filter((o) => o.more).length);
    expect(to('scout')).toBe(orders.filter((o) => o.recall).length);
    expect(to('planner')).toBe(orders.filter((o) => o.dish && KIT3.level.recipes[o.dish]?.hidden).length);
    // nothing is read by hand
    expect(trail.some((h) => h.station === 'archive')).toBe(false);
  });

  it('without the scout and the planner the chef reads the archive himself', () => {
    const { trail } = playByHints(['sous-chef'], true, 3, KIT3);
    const orders = KIT3.level.shifts[2]!.orders;
    const lookups = orders.filter((o) => o.recall || (o.dish && KIT3.level.recipes[o.dish]?.hidden)).length;
    expect(trail.filter((h) => h.station === 'archive').length).toBe(lookups);
  });
});
