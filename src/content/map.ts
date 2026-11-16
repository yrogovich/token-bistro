import mapData from '@content/map.json';
import { shiftKey } from '@/rules/progress';
import { listLevels } from './loadLevel';
import { MapSchema, type LevelMap } from './schema';

/** The road between the levels (content/map.json), validated like the levels are. */
const parsed = MapSchema.safeParse(mapData);
if (!parsed.success) throw new Error(`Invalid content/map.json:\n${parsed.error.message}`);

export const levelMap: LevelMap = parsed.data;

/** Every shift along the road, in order, as progress keys ("level-1/2"). */
export function roadShifts(): string[] {
  return levelMap.levels.flatMap((l) => Array.from({ length: l.shifts }, (_, i) => shiftKey(l.id, i + 1)));
}

/** The shifts that exist in the game so far. */
export function builtShifts(): string[] {
  return listLevels().flatMap((l) => l.shifts.map((_, i) => shiftKey(l.id, i + 1)));
}
