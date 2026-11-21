/**
 * Progress lives in localStorage (design doc §2): coins, purchases, completed levels, settings.
 * Versioned so the shape can change during testing without wiping testers' progress.
 */

import { DEFAULT_LOOK, type Look } from '@/rules/looks';

export const SAVE_KEY = 'token-bistro.save';
export const SAVE_VERSION = 2;

export interface SaveData {
  version: number;
  coins: number;
  purchases: string[];
  /** levels with every shift finished */
  completedLevels: string[];
  /** finished shifts, as "level-1/2" */
  completedShifts: string[];
  /** best result per shift key, 0..3 */
  stars: Record<string, number>;
  /** sound: the effects · music: the tunes */
  settings: { timerEnabled: boolean; sound: boolean; music: boolean; lang: Lang };
  /** how the chef looks: colour, hat, name */
  look: Look;
  /** the start screens (language, chef, intro) have been gone through once */
  started: boolean;
}

export type Lang = 'ru' | 'pl' | 'en';

export function defaultSave(): SaveData {
  return {
    version: SAVE_VERSION,
    coins: 0,
    purchases: [],
    completedLevels: [],
    completedShifts: [],
    stars: {},
    settings: { timerEnabled: true, sound: true, music: true, lang: 'ru' },
    look: { ...DEFAULT_LOOK },
    started: false,
  };
}

export function loadSave(storage: Storage = localStorage): SaveData {
  try {
    const raw = storage.getItem(SAVE_KEY);
    if (!raw) return defaultSave();
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    return migrate(parsed);
  } catch {
    return defaultSave();
  }
}

export function writeSave(data: SaveData, storage: Storage = localStorage): void {
  try {
    storage.setItem(SAVE_KEY, JSON.stringify(data));
  } catch {
    // Private mode / quota: play on without persistence.
  }
}

export function migrate(partial: Partial<SaveData>): SaveData {
  const base = defaultSave();
  let data = partial;
  // v1 -> v2: a level became three shifts. What was known about the level is its first shift.
  if ((data.version ?? 1) < 2) {
    const first = (id: string): string => (id.includes('/') ? id : `${id}/1`);
    data = {
      ...data,
      completedShifts: (data.completedLevels ?? []).map(first),
      completedLevels: [],
      stars: Object.fromEntries(Object.entries(data.stars ?? {}).map(([id, n]) => [first(id), n])),
    };
  }
  return {
    ...base,
    ...data,
    version: SAVE_VERSION,
    settings: { ...base.settings, ...(partial.settings ?? {}) },
    look: { ...base.look, ...(partial.look ?? {}) },
  };
}
