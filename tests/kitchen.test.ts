import { describe, expect, it } from 'vitest';
import {
  CLEAN_PLATE,
  DIRTY_PLATE,
  createKitchen,
  finishChop,
  finishWash,
  plateCount,
  tableOf,
  takeFromSill,
  tickKitchen,
  useBroom,
  usePantry,
  useSink,
  useStove,
  useTable,
  useTrash,
  useWindow,
  type KitchenConfig,
  type KitchenState,
} from '@/rules/kitchen';
import { status, used } from '@/rules/table';

const cfg: KitchenConfig = {
  table: { capacity: 8, warnAt: 6, warnSlowdown: 0.2, fullSlowdown: 0.4 },
  burners: 2,
  recipes: {
    'tomato-salad': { chop: 'tomato', chopSec: 2 },
    'tomato-soup': { chop: 'tomato', cook: true, chopSec: 2, cookSec: 10 },
    'sausage-sandwich': { chop: 'sausage', base: 'bread', chopSec: 2 },
  },
  defaultChopSec: 2,
  defaultCookSec: 10,
  plates: 3,
  washSec: 2,
};

/** a product from the pantry -> table cell -> chopped (still in the cell) */
function chopped(start: KitchenState, slot: number, product: string): KitchenState {
  let s = useTable(usePantry(start, product).state, cfg, slot).state;
  expect(useTable(s, cfg, slot).event).toEqual({ type: 'chop-start', slot, sec: 2 });
  s = finishChop(s, slot);
  expect(s.cells[slot]).toEqual({ kind: 'chopped', ref: product });
  return s;
}
const choppedOnTable = (start: KitchenState, slot: number): KitchenState => chopped(start, slot, 'tomato');
const withPlate = (s: KitchenState): KitchenState => useSink(s, cfg, 'rack').state;

describe('kitchen interaction loop', () => {
  it('pantry gives one item; a second visit puts it back', () => {
    const s = usePantry(createKitchen(cfg), 'tomato').state;
    expect(s.hand).toEqual({ kind: 'ingredient', ref: 'tomato' });
    expect(usePantry(s, 'onion').state.hand).toBeNull();
  });

  it('an item in hand does not occupy the table; putting it down does', () => {
    let s = usePantry(createKitchen(cfg), 'tomato').state;
    expect(used(tableOf(s))).toBe(0);
    s = useTable(s, cfg, 3).state;
    expect(s.hand).toBeNull();
    expect(s.cells[3]).toEqual({ kind: 'ingredient', ref: 'tomato' });
    expect(used(tableOf(s))).toBe(1);
  });

  it('putting down onto an occupied cell falls through to the first free one', () => {
    let s = useTable(usePantry(createKitchen(cfg), 'onion').state, cfg, 0).state;
    const r = useTable(usePantry(s, 'carrot').state, cfg, 0);
    expect(r.event).toEqual({ type: 'placed', slot: 1 });
    s = r.state;
    expect(s.cells[1]).toEqual({ kind: 'ingredient', ref: 'carrot' });
  });

  it('chopping happens in the cell; taking the chopped product leaves the scraps there', () => {
    let s = useTable(choppedOnTable(createKitchen(cfg), 0), cfg, 0).state;
    expect(s.hand).toEqual({ kind: 'chopped', ref: 'tomato' });
    expect(s.cells[0]).toEqual({ kind: 'leftover', ref: 'tomato' });
    // the scraps are carried to the trash like anything else
    s = useTrash(s).state;
    s = useTrash(useTable(s, cfg, 0).state).state;
    expect(used(tableOf(s))).toBe(0);
  });

  it('full table refuses a new item; one trip to the trash frees one cell', () => {
    let s = createKitchen(cfg);
    for (let i = 0; i < 8; i++) s = useTable(usePantry(s, 'onion').state, cfg, i).state;
    expect(status(tableOf(s), cfg.table)).toBe('full');
    const refused = useTable(usePantry(s, 'tomato').state, cfg, 0);
    expect(refused.event).toEqual({ type: 'full' });
    s = finishChop(s, 0);
    s = useTrash(useTable(s, cfg, 0).state).state; // chopped onion away; its scraps still hold the cell
    expect(used(tableOf(s))).toBe(8);
    s = useTrash(useTable(s, cfg, 0).state).state;
    expect(used(tableOf(s))).toBe(7);
  });
});

describe('plates', () => {
  it('tomato salad: chop, bring a plate to the cell, deliver; the scraps stay on the table', () => {
    let s = withPlate(choppedOnTable(createKitchen(cfg), 0));
    expect(s.hand).toEqual(CLEAN_PLATE);
    expect(s.plates.clean).toBe(2);
    const plated = useTable(s, cfg, 0);
    expect(plated.event).toEqual({ type: 'plated', dish: 'tomato-salad' });
    expect(plated.state.cells[0]).toEqual({ kind: 'leftover', ref: 'tomato' });
    s = useWindow(plated.state).state;
    expect(s.delivered).toEqual(['tomato-salad']);
    expect(s.hand).toBeNull();
    expect(s.plates).toEqual({ clean: 2, dirty: 0, sill: 1 });
    expect(used(tableOf(s))).toBe(1);
  });

  it('tomato soup: the pot cooks for 10 s and is served onto a plate', () => {
    let s = useTable(choppedOnTable(createKitchen(cfg), 0), cfg, 0).state;
    const put = useStove(s, cfg, 0);
    expect(put.event).toEqual({ type: 'cooking', burner: 0 });
    s = put.state;
    expect(useStove(s, cfg, 0).event).toEqual({ type: 'not-ready' });
    s = tickKitchen(s, 10);
    // bare hands cannot carry soup
    expect(useStove(s, cfg, 0).event).toEqual({ type: 'needs-plate' });
    const served = useStove(withPlate(s), cfg, 0);
    expect(served.state.hand).toEqual({ kind: 'dish', ref: 'tomato-soup' });
    expect(served.state.burners[0]).toBeNull();
  });

  it('a whole product does not go into the pot', () => {
    const r = useStove(usePantry(createKitchen(cfg), 'tomato').state, cfg, 0);
    expect(r.event).toEqual({ type: 'needs-chop' });
  });

  it('two burners, a third pot is refused', () => {
    let s = createKitchen(cfg);
    for (const slot of [0, 1]) s = useStove(useTable(choppedOnTable(s, slot), cfg, slot).state, cfg, 0).state;
    s = useTable(choppedOnTable(s, 2), cfg, 2).state;
    expect(useStove(s, cfg, 0).event).toEqual({ type: 'burners-busy' });
  });

  it('a chopped product in hand can be plated onto a plate left on the table', () => {
    let s = useTable(withPlate(createKitchen(cfg)), cfg, 0).state; // plate in cell 0
    s = useTable(choppedOnTable(s, 1), cfg, 1).state; // chopped in hand, scraps in cell 1
    const r = useTable(s, cfg, 0);
    expect(r.state.hand).toEqual({ kind: 'dish', ref: 'tomato-salad' });
    expect(r.state.cells[0]).toBeNull();
  });

  it('sandwich: the bread goes onto the plate whole, the chopped sausage on top', () => {
    const s = chopped(createKitchen(cfg), 0, 'sausage');
    // bread is never chopped: empty hands just pick it up again
    const bread = useTable(usePantry(s, 'bread').state, cfg, 1).state;
    expect(useTable(bread, cfg, 1).event).toEqual({ type: 'picked', item: { kind: 'ingredient', ref: 'bread' } });

    const loaded = useTable(withPlate(bread), cfg, 1).state;
    expect(loaded.hand).toEqual({ kind: 'plate', ref: 'bread' });
    expect(loaded.cells[1]).toBeNull();

    const done = useTable(loaded, cfg, 0);
    expect(done.event).toEqual({ type: 'plated', dish: 'sausage-sandwich' });
    expect(done.state.cells[0]).toEqual({ kind: 'leftover', ref: 'sausage' });
    expect(plateCount(done.state)).toBe(3);
  });

  it('sandwich: sausage does not go onto an empty plate, and the bread can be carried to a plate on the table', () => {
    const s = chopped(createKitchen(cfg), 0, 'sausage');
    const early = useTable(withPlate(s), cfg, 0);
    expect(early.event).toEqual({ type: 'needs-base', base: 'bread' });
    expect(early.state.hand).toEqual({ kind: 'plate', ref: 'clean' });

    const plateDown = useTable(early.state, cfg, 2).state;
    const loaded = useTable(usePantry(plateDown, 'bread').state, cfg, 2).state;
    expect(loaded.hand).toEqual({ kind: 'plate', ref: 'bread' });
    expect(loaded.cells[2]).toBeNull();
  });

  it('a plate with bread can be thrown out: the plate stays, dirty', () => {
    const bread = useTable(usePantry(createKitchen(cfg), 'bread').state, cfg, 0).state;
    const loaded = useTable(withPlate(bread), cfg, 0).state;
    expect(useTrash(loaded).state.hand).toEqual({ kind: 'plate', ref: 'dirty' });
  });

  it('chopped product in hand is plated straight at the stack of clean plates', () => {
    const s = useTable(choppedOnTable(createKitchen(cfg), 0), cfg, 0).state; // chopped tomato in hand
    const r = useSink(s, cfg, 'rack');
    expect(r.event).toEqual({ type: 'plated', dish: 'tomato-salad' });
    expect(r.state.hand).toEqual({ kind: 'dish', ref: 'tomato-salad' });
    expect(r.state.plates.clean).toBe(2);
    expect(plateCount(r.state)).toBe(3);
    // bread takes a plate the same way; sausage still wants its bread first
    expect(useSink(usePantry(createKitchen(cfg), 'bread').state, cfg, 'rack').state.hand).toEqual({ kind: 'plate', ref: 'bread' });
    const sausage = useTable(chopped(createKitchen(cfg), 0, 'sausage'), cfg, 0).state;
    expect(useSink(sausage, cfg, 'rack').event).toEqual({ type: 'needs-base', base: 'bread' });
    // with no clean plates there is nothing to plate onto
    expect(useSink({ ...s, plates: { clean: 0, dirty: 3, sill: 0 } }, cfg, 'rack').event).toEqual({ type: 'no-plates' });
  });

  it('dirty plates are taken from the sill all at once and go into the sink as a stack', () => {
    let s: KitchenState = { ...createKitchen(cfg), plates: { clean: 0, dirty: 0, sill: 3 } };
    s = takeFromSill(s).state;
    expect(s.hand).toEqual({ kind: 'plate', ref: 'dirty', count: 3 });
    expect(s.plates.sill).toBe(0);
    expect(plateCount(s)).toBe(3);
    // the stack can wait on the table in one cell
    const parked = useTable(s, cfg, 0).state;
    expect(used(tableOf(parked))).toBe(1);
    expect(plateCount(parked)).toBe(3);
    s = useSink(s, cfg, 'basin').state;
    expect(s.hand).toBeNull();
    expect(s.plates.dirty).toBe(3);
  });

  it('there are three plates; when the rack is empty the dirty ones have to be washed', () => {
    let s = createKitchen(cfg);
    for (let i = 0; i < 3; i++) s = useWindow(useTable(withPlate(choppedOnTable(s, i)), cfg, i).state).state;
    expect(s.plates).toEqual({ clean: 0, dirty: 0, sill: 3 });
    expect(useSink(s, cfg, 'rack').event).toEqual({ type: 'no-plates' });

    s = takeFromSill(s).state;
    expect(s.hand).toEqual({ ...DIRTY_PLATE, count: 3 }); // all of them in one go
    expect(useSink(s, cfg, 'rack').event).toEqual({ type: 'none' }); // dirty ones do not go on the rack
    s = useSink(s, cfg, 'basin').state;
    expect(s.plates).toEqual({ clean: 0, dirty: 3, sill: 0 });
    expect(useSink(s, cfg, 'basin').event).toEqual({ type: 'wash-start', sec: 2 });
    s = finishWash(s); // washed one at a time
    expect(s.plates).toEqual({ clean: 1, dirty: 2, sill: 0 });
    expect(plateCount(s)).toBe(3);
  });

  it('plates are never thrown away: a dish in the trash leaves its dirty plate in hand', () => {
    let s = useTable(withPlate(choppedOnTable(createKitchen(cfg), 0)), cfg, 0).state;
    s = useTrash(s).state;
    expect(s.hand).toEqual(DIRTY_PLATE);
    expect(useTrash(s).event).toEqual({ type: 'keep-plate' });
    expect(plateCount(s)).toBe(3);
  });

  it('the broom sweeps context, not crockery', () => {
    let s = useTable(withPlate(createKitchen(cfg)), cfg, 0).state;
    s = useTable(usePantry(s, 'onion').state, cfg, 1).state;
    const swept = useBroom(s);
    expect(swept.event).toEqual({ type: 'swept', count: 1 });
    expect(swept.state.cells.filter(Boolean)).toEqual([CLEAN_PLATE]);
    expect(plateCount(swept.state)).toBe(3);
  });

  it('only dishes go through the window', () => {
    const s = usePantry(createKitchen(cfg), 'tomato').state;
    expect(useWindow(s).event).toEqual({ type: 'none' });
    expect(useTrash(s).state.hand).toBeNull();
  });
});
