import type { KitchenConfig, KitchenState, Recipe } from './kitchen';

/**
 * What the shop sells besides the Claude tools: kitchen boosts (a sharper knife, more plates,
 * shoes, a stronger burner) and automations (a dishwasher that washes by itself = hooks, a note
 * that writes itself when the table is full = auto-compact). Effects live in content/upgrades.json;
 * these rules fold the ones bought into the numbers the kitchen runs on.
 */

export interface Boosts {
  /** chef's running speed × */
  speedMul: number;
  /** seconds of chopping × */
  chopMul: number;
  /** seconds in the pot × */
  cookMul: number;
  /** seconds of washing a plate × */
  washMul: number;
  /** plates the kitchen owns, on top of the level's */
  extraPlates: number;
  /** the dishwasher: plates left by customers come back clean by themselves */
  autoWash: boolean;
  /** the note writes itself when something does not fit on the full table (needs the note) */
  autoNote: boolean;
}

export const NO_BOOSTS: Boosts = { speedMul: 1, chopMul: 1, cookMul: 1, washMul: 1, extraPlates: 0, autoWash: false, autoNote: false };

/** Everything bought, together: multipliers multiply, plates add up, automations switch on. */
export function boostsOf(effects: Record<string, Partial<Boosts>>, owned: string[]): Boosts {
  return owned.reduce<Boosts>((b, id) => {
    const e = effects[id];
    if (!e) return b;
    return {
      speedMul: b.speedMul * (e.speedMul ?? 1),
      chopMul: b.chopMul * (e.chopMul ?? 1),
      cookMul: b.cookMul * (e.cookMul ?? 1),
      washMul: b.washMul * (e.washMul ?? 1),
      extraPlates: b.extraPlates + (e.extraPlates ?? 0),
      autoWash: b.autoWash || !!e.autoWash,
      autoNote: b.autoNote || !!e.autoNote,
    };
  }, NO_BOOSTS);
}

/** Seconds stay readable: a tenth of a second at most. */
const tenth = (sec: number): number => Math.max(0.1, Math.round(sec * 10) / 10);

/** The kitchen's numbers with the boosts applied. */
export function boostedConfig(cfg: KitchenConfig, b: Boosts): KitchenConfig {
  const recipes: Record<string, Recipe> = Object.fromEntries(
    Object.entries(cfg.recipes).map(([id, r]) => [
      id,
      {
        ...r,
        chopSec: tenth((r.chopSec ?? cfg.defaultChopSec) * b.chopMul),
        ...(r.cook ? { cookSec: tenth((r.cookSec ?? cfg.defaultCookSec) * b.cookMul) } : {}),
      },
    ]),
  );
  return {
    ...cfg,
    recipes,
    defaultChopSec: tenth(cfg.defaultChopSec * b.chopMul),
    defaultCookSec: tenth(cfg.defaultCookSec * b.cookMul),
    plates: cfg.plates + b.extraPlates,
    washSec: tenth(cfg.washSec * b.washMul),
  };
}

/**
 * The dishwasher does one plate: a dirty one from the sink first, otherwise one the customers left
 * on the sill. It comes back clean onto the rack. The scene calls this every `washSec` seconds.
 */
export function washByItself(state: KitchenState): KitchenState {
  const { plates } = state;
  if (plates.dirty > 0) return { ...state, plates: { ...plates, dirty: plates.dirty - 1, clean: plates.clean + 1 } };
  if (plates.sill > 0) return { ...state, plates: { ...plates, sill: plates.sill - 1, clean: plates.clean + 1 } };
  return state;
}
