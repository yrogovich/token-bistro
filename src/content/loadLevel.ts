import { LevelSchema, type Level } from './schema';

/**
 * Levels are plain JSON under /content/levels. Vite inlines them at build time.
 * Zod validates on load so a typo in the data fails loudly, not silently mid-game.
 */
const levelFiles = import.meta.glob('@content/levels/*.json', { eager: true, import: 'default' }) as Record<
  string,
  unknown
>;

const levels = new Map<string, Level>();
for (const [path, raw] of Object.entries(levelFiles)) {
  const parsed = LevelSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Invalid level file ${path}:\n${parsed.error.message}`);
  }
  levels.set(parsed.data.id, parsed.data);
}

export function getLevel(id: string): Level {
  const level = levels.get(id);
  if (!level) throw new Error(`Unknown level: ${id}`);
  return level;
}

export function listLevels(): Level[] {
  return [...levels.values()];
}
