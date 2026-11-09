import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LevelSchema } from '@/content/schema';

describe('level data', () => {
  it('level-1.json matches the schema and the level-1 scenario', () => {
    const raw = JSON.parse(readFileSync('content/levels/level-1.json', 'utf8'));
    const level = LevelSchema.parse(raw);
    expect(level.grid).toEqual({ cols: 32, rows: 20, cell: 40 });
    expect(level.table.capacity).toBe(8);
    expect(level.orders).toHaveLength(5);
    expect(level.shop.map((s) => s.price)).toEqual([40, 60]);
  });

  it('stations stay inside the grid', () => {
    const raw = JSON.parse(readFileSync('content/levels/level-1.json', 'utf8'));
    const level = LevelSchema.parse(raw);
    for (const s of level.stations) {
      expect(s.rect.x + s.rect.w).toBeLessThanOrEqual(level.grid.cols);
      expect(s.rect.y + s.rect.h).toBeLessThanOrEqual(level.grid.rows);
    }
  });
});
