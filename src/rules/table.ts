/**
 * The chef's work table = the context window.
 * Everything the chef has read, said or received occupies a slot until removed.
 * Pure functions, no Phaser: these are the rules the game and the tests share.
 */

/**
 * `assembled`: a dish put together without a plate (sausage in the bread); it still has to be plated to be served
 * `card`: a recipe card taken from the shelf (ref = the dish it is for); it lies on the table only while it is needed
 * `tray`: what the sous-chef brings back, under a cloche (ref = the order it was made for)
 * `recipe`: the recipe of a dish that is not on the menu, read in the archive or brought by the planner (ref = the dish)
 */
export type SlotKind = 'ingredient' | 'chopped' | 'assembled' | 'leftover' | 'ticket' | 'clarification' | 'dish' | 'plate' | 'rules' | 'note' | 'card' | 'tray' | 'recipe';

export interface Slot {
  kind: SlotKind;
  /** e.g. "tomato", or the order id for a ticket */
  ref: string;
  /** dirty plates carried or put down as one stack: how many (absent = one) */
  count?: number;
}

export interface TableConfig {
  capacity: number;
  warnAt: number;
  warnSlowdown: number; // 0..1
  fullSlowdown: number; // 0..1
}

export interface TableState {
  slots: Slot[];
}

export type TableStatus = 'ok' | 'warn' | 'full';

export function emptyTable(): TableState {
  return { slots: [] };
}

export function used(table: TableState): number {
  return table.slots.length;
}

export function status(table: TableState, cfg: TableConfig): TableStatus {
  const n = used(table);
  if (n >= cfg.capacity) return 'full';
  if (n >= cfg.warnAt) return 'warn';
  return 'ok';
}

/** Multiplier applied to chef speed. A cluttered table slows the chef down. */
export function speedMultiplier(table: TableState, cfg: TableConfig): number {
  switch (status(table, cfg)) {
    case 'full':
      return 1 - cfg.fullSlowdown;
    case 'warn':
      return 1 - cfg.warnSlowdown;
    default:
      return 1;
  }
}

export function canPlace(table: TableState, cfg: TableConfig): boolean {
  return used(table) < cfg.capacity;
}

export type PlaceResult = { ok: true; table: TableState } | { ok: false; reason: 'full' };

export function place(table: TableState, cfg: TableConfig, slot: Slot): PlaceResult {
  if (!canPlace(table, cfg)) return { ok: false, reason: 'full' };
  return { ok: true, table: { slots: [...table.slots, slot] } };
}

/** Remove one slot by index (carrying an item to the trash). */
export function removeAt(table: TableState, index: number): TableState {
  return { slots: table.slots.filter((_, i) => i !== index) };
}

/** `/clear` — the broom. Sweeps everything, including the order ticket. */
export function clear(_table: TableState): TableState {
  return emptyTable();
}

/**
 * `/compact` — the note. Everything goes, replaced by a single "note" slot
 * that summarises the active orders, so the chef does not need to re-read tickets.
 * Permanent slots (kitchen rules on the wall) survive, and so do recipes that were looked up:
 * the note keeps what was found out, not how.
 */
export function compact(table: TableState): TableState {
  const rules = table.slots.filter((s) => s.kind === 'rules' || s.kind === 'recipe');
  // An earlier note is folded into the new one, so compacting twice does not lose the order.
  const note: Slot = { kind: 'note', ref: rememberedOrders(table).join(',') };
  return { slots: [...rules, note] };
}

/** Which order tickets does the chef currently "remember"? Via a ticket or a note. */
export function rememberedOrders(table: TableState): string[] {
  const out = new Set<string>();
  for (const s of table.slots) {
    if (s.kind === 'ticket') out.add(s.ref);
    if (s.kind === 'note') for (const id of s.ref.split(',').filter(Boolean)) out.add(id);
  }
  return [...out];
}
