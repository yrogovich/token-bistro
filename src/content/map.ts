import mapData from '@content/map.json';
import { MapSchema, type LevelMap } from './schema';

/** The road between the levels (content/map.json), validated like the levels are. */
const parsed = MapSchema.safeParse(mapData);
if (!parsed.success) throw new Error(`Invalid content/map.json:\n${parsed.error.message}`);

export const levelMap: LevelMap = parsed.data;
