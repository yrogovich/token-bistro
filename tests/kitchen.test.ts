import { describe, expect, it } from 'vitest';
import {
  CLEAN_PLATE,
  DIRTY_PLATE,
  createKitchen,
  cardOnShelf,
  finishChop,
  finishRecipe,
  finishWash,
  grownDish,
  returnCards,
  plateCount,
  tableOf,
  takeFromSill,
  tickKitchen,
  useBroom,
  usePantry,
  useShelf,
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
    bruschetta: { chop: 'tomato', base: 'bread', chopSec: 2 },
    solyanka: { chop: 'sausage', cook: true, chopSec: 2, cookSec: 10 },
    'cucumber-salad': { chop: 'cucumber', chopSec: 2 },
    'veg-salad': { chop: 'tomato', extra: ['cucumber'], chopSec: 2, cardSec: 5 },
    club: { chop: 'sausage', base: 'bread', extra: ['tomato'], chopSec: 2, cardSec: 6 },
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

  it('one product, two dishes: tomato on a bare plate is a salad, on bread a bruschetta', () => {
    const tomato = chopped(createKitchen(cfg), 0, 'tomato');
    expect(useTable(withPlate(tomato), cfg, 0).event).toEqual({ type: 'plated', dish: 'tomato-salad' });
    // bread onto the plate first, then the same chopped tomato
    let s = useTable(usePantry(tomato, 'bread').state, cfg, 1).state;
    s = useTable(withPlate(s), cfg, 1).state;
    expect(useTable(s, cfg, 0).event).toEqual({ type: 'plated', dish: 'bruschetta' });
    // and without a plate: tomato into the bread
    const bare = useTable(usePantry(tomato, 'bread').state, cfg, 0);
    expect(bare.state.hand).toEqual({ kind: 'assembled', ref: 'bruschetta' });
  });

  it('chopped sausage goes into the pot as solyanka, and the pot remembers what is in it', () => {
    let s = useTable(chopped(createKitchen(cfg), 0, 'sausage'), cfg, 0).state;
    expect(s.hand).toEqual({ kind: 'chopped', ref: 'sausage' });
    s = useStove(s, cfg, 1).state;
    expect(s.burners[1]).toMatchObject({ ref: 'sausage', dish: 'solyanka' });
    // a tomato soup on the other burner; the plate takes the one the chef stands at
    s = useStove(useTable(chopped(s, 1, 'tomato'), cfg, 1).state, cfg, 0).state;
    s = tickKitchen(s, 10);
    expect(useStove(withPlate(s), cfg, 1).event).toEqual({ type: 'plated', dish: 'solyanka' });
    expect(useStove(withPlate(s), cfg, 0).event).toEqual({ type: 'plated', dish: 'tomato-soup' });
  });

  it('sandwich without a plate: sausage into the bread either way round, then onto a plate', () => {
    const s = chopped(createKitchen(cfg), 0, 'sausage');
    const bare = { kind: 'assembled', ref: 'sausage-sandwich' };
    // bread carried to the sausage: the scraps stay where it was chopped
    const a = useTable(usePantry(s, 'bread').state, cfg, 0).state;
    expect(a.hand).toEqual(bare);
    expect(a.cells[0]).toEqual({ kind: 'leftover', ref: 'sausage' });
    // sausage carried to the bread
    const breadDown = useTable(usePantry(s, 'bread').state, cfg, 1).state;
    const b = useTable(useTable(breadDown, cfg, 0).state, cfg, 1).state;
    expect(b.hand).toEqual(bare);
    expect(b.cells[1]).toBeNull();
    // a product with no recipe on bread does not go into it
    const cucumber = useTable(chopped(createKitchen(cfg), 0, 'cucumber'), cfg, 0).state; // chopped cucumber in hand
    const withBread: KitchenState = { ...cucumber, cells: cucumber.cells.map((c, i) => (i === 1 ? { kind: 'ingredient', ref: 'bread' } : c)) };
    expect(useTable(withBread, cfg, 1).event.type).toBe('placed');

    // plated at the stack, or onto a plate lying on the table
    expect(useSink(a, cfg, 'rack').state.hand).toEqual({ kind: 'dish', ref: 'sausage-sandwich' });
    const down = useTable(a, cfg, 2).state;
    const plated = useTable(withPlate(down), cfg, 2);
    expect(plated.event).toEqual({ type: 'plated', dish: 'sausage-sandwich' });
    expect(plated.state.cells[2]).toBeNull();
    expect(plateCount(plated.state)).toBe(3);
    // thrown away, nothing is left in hand
    expect(useTrash(a).state.hand).toBeNull();
  });

  it('a plate with bread can be thrown out: the plate stays, dirty', () => {
    const bread = useTable(usePantry(createKitchen(cfg), 'bread').state, cfg, 0).state;
    const loaded = useTable(withPlate(bread), cfg, 0).state;
    expect(useTrash(loaded).state.hand).toEqual({ kind: 'plate', ref: 'dirty' });
  });

  it('chopped product in hand is plated straight at the stack of clean plates', () => {
    const s = useTable(choppedOnTable(createKitchen(cfg), 0), cfg, 0).state; // chopped cucumber in hand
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

describe('bigger dishes and recipe cards (level 2)', () => {
  const dish = (ref: string) => ({ kind: 'dish', ref }) as const;

  it('a dish grows by one more chopped product, in either order', () => {
    expect(grownDish(cfg, 'tomato-salad', 'cucumber')).toBe('veg-salad');
    expect(grownDish(cfg, 'cucumber-salad', 'tomato')).toBe('veg-salad');
    expect(grownDish(cfg, 'sausage-sandwich', 'tomato')).toBe('club');
    expect(grownDish(cfg, 'bruschetta', 'sausage')).toBe('club');
    // not onto soup, not twice the same product, not a salad onto bread
    expect(grownDish(cfg, 'tomato-soup', 'cucumber')).toBeUndefined();
    expect(grownDish(cfg, 'tomato-salad', 'tomato')).toBeUndefined();
    expect(grownDish(cfg, 'tomato-salad', 'sausage')).toBeUndefined();
  });

  it('a salad in hand takes the chopped cucumber from the table; chopped cucumber goes onto a salad on the table', () => {
    let s = chopped(createKitchen(cfg), 0, 'cucumber');
    s = { ...s, hand: dish('tomato-salad') };
    const a = useTable(s, cfg, 0);
    expect(a.event).toEqual({ type: 'plated', dish: 'veg-salad' });
    expect(a.state.hand).toEqual(dish('veg-salad'));
    expect(a.state.cells[0]).toEqual({ kind: 'leftover', ref: 'cucumber' });

    let t = useTable(chopped(createKitchen(cfg), 0, 'cucumber'), cfg, 0).state; // chopped cucumber in hand
    t = { ...t, cells: t.cells.map((c, i) => (i === 1 ? dish('tomato-salad') : c)) };
    const b = useTable(t, cfg, 1);
    expect(b.state.hand).toEqual(dish('veg-salad'));
    expect(b.state.cells[1]).toBeNull();
    expect(plateCount(b.state)).toBe(cfg.plates + 1); // the salad's plate was not from this kitchen's rack
  });

  it('a card comes from the shelf, lies on the table, and makes its dish on a clean plate', () => {
    let s = createKitchen(cfg);
    expect(cardOnShelf(s, cfg, 'club')).toBe(true);
    expect(useShelf(s, cfg, 'tomato-salad').event.type).toBe('none'); // no card for a plain salad
    s = useShelf(s, cfg, 'club').state;
    expect(s.hand).toEqual({ kind: 'card', ref: 'club' });
    expect(cardOnShelf(s, cfg, 'club')).toBe(false);
    s = useTable(s, cfg, 2).state;
    expect(used(tableOf(s))).toBe(1); // the card takes a cell while it is out
    // empty hands pick the card up again (to carry it back); a clean plate starts the dish
    expect(useTable(s, cfg, 2).state.hand).toEqual({ kind: 'card', ref: 'club' });
    s = withPlate(s);
    const r = useTable(s, cfg, 2);
    expect(r.event).toEqual({ type: 'recipe-start', slot: 2, sec: 6, dish: 'club' });
    s = finishRecipe(r.state, 2);
    expect(s.hand).toEqual(dish('club'));
    expect(s.cells[2]).toEqual({ kind: 'card', ref: 'club' }); // the card stays while it is needed
    expect(plateCount(s)).toBe(cfg.plates);
  });

  it('cards go back to the shelf: from the hand at the shelf or the trash, from the table once nobody needs them', () => {
    let s = useShelf(createKitchen(cfg), cfg, 'veg-salad').state;
    expect(useShelf(s, cfg, 'club').state.hand).toBeNull();
    expect(useTrash(s).event).toEqual({ type: 'card-returned' });
    expect(useTrash(s).state.hand).toBeNull();
    s = useTable(s, cfg, 0).state;
    s = useTable(useShelf(s, cfg, 'club').state, cfg, 1).state;
    expect(returnCards(s, ['club']).cells.slice(0, 2)).toEqual([null, { kind: 'card', ref: 'club' }]);
    expect(returnCards(s, ['club', 'veg-salad'])).toBe(s);
  });
});
