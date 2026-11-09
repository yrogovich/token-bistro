import { describe, expect, it } from 'vitest';
import {
  canPlace,
  clear,
  compact,
  emptyTable,
  place,
  rememberedOrders,
  removeAt,
  speedMultiplier,
  status,
  type TableConfig,
  type TableState,
} from '@/rules/table';

const cfg: TableConfig = { capacity: 8, warnAt: 6, warnSlowdown: 0.2, fullSlowdown: 0.4 };

function fill(n: number): TableState {
  let t = emptyTable();
  for (let i = 0; i < n; i++) {
    const r = place(t, cfg, { kind: 'ingredient', ref: `item-${i}` });
    if (!r.ok) throw new Error('unexpected full');
    t = r.table;
  }
  return t;
}

describe('table (context window)', () => {
  it('starts empty and ok', () => {
    expect(status(emptyTable(), cfg)).toBe('ok');
    expect(speedMultiplier(emptyTable(), cfg)).toBe(1);
  });

  it('turns yellow at warnAt and slows the chef by 20%', () => {
    const t = fill(6);
    expect(status(t, cfg)).toBe('warn');
    expect(speedMultiplier(t, cfg)).toBeCloseTo(0.8);
  });

  it('turns red when full, slows by 40% and refuses new items', () => {
    const t = fill(8);
    expect(status(t, cfg)).toBe('full');
    expect(speedMultiplier(t, cfg)).toBeCloseTo(0.6);
    expect(canPlace(t, cfg)).toBe(false);
    expect(place(t, cfg, { kind: 'ingredient', ref: 'tomato' })).toEqual({ ok: false, reason: 'full' });
  });

  it('frees one slot per trip to the trash', () => {
    const t = removeAt(fill(8), 0);
    expect(canPlace(t, cfg)).toBe(true);
    expect(t.slots).toHaveLength(7);
  });

  it('/clear sweeps everything, including the ticket (chef forgets the order)', () => {
    let t = fill(5);
    t = (place(t, cfg, { kind: 'ticket', ref: 'order-4' }) as { ok: true; table: TableState }).table;
    const cleared = clear(t);
    expect(cleared.slots).toHaveLength(0);
    expect(rememberedOrders(cleared)).toEqual([]);
  });

  it('/compact leaves one note that still remembers the order', () => {
    let t = fill(5);
    t = (place(t, cfg, { kind: 'ticket', ref: 'order-4' }) as { ok: true; table: TableState }).table;
    const compacted = compact(t);
    expect(compacted.slots).toHaveLength(1);
    expect(compacted.slots[0]?.kind).toBe('note');
    expect(rememberedOrders(compacted)).toEqual(['order-4']);
  });

  it('/compact keeps the kitchen rules on the wall (CLAUDE.md)', () => {
    let t = emptyTable();
    t = (place(t, cfg, { kind: 'rules', ref: 'kitchen' }) as { ok: true; table: TableState }).table;
    t = (place(t, cfg, { kind: 'ingredient', ref: 'tomato' }) as { ok: true; table: TableState }).table;
    const compacted = compact(t);
    expect(compacted.slots.map((s) => s.kind)).toEqual(['rules', 'note']);
  });
});
