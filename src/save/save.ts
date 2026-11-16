/**
 * Progress lives in localStorage (design doc §2): coins, purchases, completed levels, settings.
 * Versioned so the shape can change during testing without wiping testers' progress.
 */

export const SAVE_KEY = 'token-bistro.save';
export const SAVE_VERSION = 1;

export interface SaveData {
  version: number;
  coins: number;
  purchases: string[];
  completedLevels: string[];
  /** best result per level id, 0..3 */
  stars: Record<string, number>;
  settings: { timerEnabled: boolean; sound: boolean };
}

export function defaultSave(): SaveData {
  return {
    version: SAVE_VERSION,
    coins: 0,
    purchases: [],
    completedLevels: [],
    stars: {},
    settings: { timerEnabled: true, sound: true },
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
  // Add per-version steps here as the shape evolves.
  return {
    ...base,
    ...partial,
    version: SAVE_VERSION,
    settings: { ...base.settings, ...(partial.settings ?? {}) },
  };
}
