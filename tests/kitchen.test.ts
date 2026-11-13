import { describe, expect, it } from 'vitest';
import {
  createKitchen,
  finishChop,
  tableOf,
  tickKitchen,
  usePantry,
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
    'tomato-salad': { steps: ['tomato', 'chop', 'plate'], chopSec: 2 },
    'tomato-soup': { steps: ['tomato', 'chop', 'cook', 'plate'], chopSec: 2, cookSec: 10 },
  },
  defaultChopSec: 2,
  defaultCookSec: 10,
};

/** tomato from the pantry -> table cell -> chopped -> in hand (leftover stays) */
function choppedTomatoInHand(start: KitchenState, slot: number): KitchenState {
  let s = usePantry(start, 'tomato').state;
  s = useTable(s, cfg, slot).state;
  const chop = useTable(s, cfg, slot);
  expect(chop.event).toEqual({ type: 'chop-start', slot, sec: 2 });
  s = finishChop(chop.state, slot);
  return useTable(s, cfg, slot).state;
}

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

  it('tomato salad: place, chop, take, plate, deliver — and a leftover stays on the table', () => {
    let s = choppedTomatoInHand(createKitchen(cfg), 0);
    expect(s.hand).toEqual({ kind: 'chopped', ref: 'tomato' });
    expect(s.cells[0]).toEqual({ kind: 'leftover', ref: 'tomato' });

    const plated = useTable(s, cfg, 0);
    expect(plated.event).toEqual({ type: 'plated', dish: 'tomato-salad' });
    s = useWindow(plated.state).state;
    expect(s.delivered).toEqual(['tomato-salad']);
    expect(s.hand).toBeNull();
    expect(used(tableOf(s))).toBe(1);
  });

  it('tomato soup: chopped tomato cooks for 10 s on the stove, pot does not occupy the table', () => {
    let s = choppedTomatoInHand(createKitchen(cfg), 0);
    const put = useStove(s, cfg, 0);
    expect(put.event).toEqual({ type: 'cooking', burner: 0 });
    s = put.state;
    expect(s.hand).toBeNull();
    expect(used(tableOf(s))).toBe(1);

    expect(useStove(s, cfg, 0).event).toEqual({ type: 'not-ready' });
    s = tickKitchen(s, 9.9);
    expect(useStove(s, cfg, 0).event).toEqual({ type: 'not-ready' });
    s = tickKitchen(s, 0.2);

    const take = useStove(s, cfg, 0);
    expect(take.state.hand).toEqual({ kind: 'dish', ref: 'tomato-soup' });
    expect(take.state.burners[0]).toBeNull();
    expect(useWindow(take.state).state.delivered).toEqual(['tomato-soup']);
  });

  it('two burners, a third pot is refused', () => {
    let s = createKitchen(cfg);
    for (const slot of [0, 1]) s = useStove(choppedTomatoInHand(s, slot), cfg, 0).state;
    expect(s.burners.every((b) => b !== null)).toBe(true);
    s = choppedTomatoInHand(s, 2);
    expect(useStove(s, cfg, 0).event).toEqual({ type: 'burners-busy' });
  });

  it('full table refuses a new item; one trip to the trash frees one cell', () => {
    let s = createKitchen(cfg);
    for (let i = 0; i < 8; i++) s = useTable(usePantry(s, 'onion').state, cfg, i).state;
    expect(status(tableOf(s), cfg.table)).toBe('full');

    s = usePantry(s, 'tomato').state;
    const refused = useTable(s, cfg, 0);
    expect(refused.event).toEqual({ type: 'full' });
    expect(refused.state.hand).toEqual({ kind: 'ingredient', ref: 'tomato' });

    // hands are busy, so: tomato back to the pantry, carry one leftover-to-be to the trash
    s = usePantry(s, 'tomato').state;
    s = finishChop(s, 0);
    s = useTable(s, cfg, 0).state; // takes chopped onion, leaves a leftover: still 8/8
    expect(used(tableOf(s))).toBe(8);
    s = useTrash(s).state;
    s = useTable(s, cfg, 0).state; // pick the leftover up
    s = useTrash(s).state;
    expect(used(tableOf(s))).toBe(7);
  });

  it('putting down onto an occupied cell falls through to the first free one', () => {
    let s = useTable(usePantry(createKitchen(cfg), 'onion').state, cfg, 0).state;
    const r = useTable(usePantry(s, 'carrot').state, cfg, 0);
    expect(r.event).toEqual({ type: 'placed', slot: 1 });
    s = r.state;
    expect(s.cells[1]).toEqual({ kind: 'ingredient', ref: 'carrot' });
  });

  it('only dishes go through the window; trash takes anything', () => {
    const s = usePantry(createKitchen(cfg), 'tomato').state;
    expect(useWindow(s).event).toEqual({ type: 'none' });
    expect(useTrash(s).state.hand).toBeNull();
  });
});

describe('stove with a whole product in hand', () => {
  it('refuses it and says it has to be chopped first', () => {
    const r = useStove(usePantry(createKitchen(cfg), 'tomato').state, cfg, 0);
    expect(r.event).toEqual({ type: 'needs-chop' });
    expect(r.state.hand).toEqual({ kind: 'ingredient', ref: 'tomato' });
  });
});
