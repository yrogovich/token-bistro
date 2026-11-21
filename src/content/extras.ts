import upgradesData from '@content/upgrades.json';
import looksData from '@content/looks.json';
import type { Boosts } from '@/rules/upgrades';
import type { LookDefs } from '@/rules/looks';
import { LooksSchema, UpgradesSchema } from './schema';

/** What kitchen purchases do (content/upgrades.json) and how the chef can look (content/looks.json). */
const upgrades = UpgradesSchema.safeParse(upgradesData);
if (!upgrades.success) throw new Error(`Invalid content/upgrades.json:\n${upgrades.error.message}`);
const looks = LooksSchema.safeParse(looksData);
if (!looks.success) throw new Error(`Invalid content/looks.json:\n${looks.error.message}`);

export const upgradeEffects: Record<string, Partial<Boosts>> = upgrades.data;
export const lookDefs: LookDefs = looks.data;
