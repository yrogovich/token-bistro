import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LevelSchema } from '@/content/schema';

const level = LevelSchema.parse(JSON.parse(readFileSync('content/levels/level-1.json', 'utf8')));

describe('level data', () => {
  it('level-1.json matches the schema and the level-1 scenario', () => {
    expect(level.stage).toEqual({ width: 1280, height: 800 });
    expect(level.table.capacity).toBe(8);
    expect(level.orders).toHaveLength(5);
    expect(level.shop.map((s) => s.price)).toEqual([40, 60]);
  });

  it('stations stay inside the stage', () => {
    for (const s of level.stations) {
      expect(s.rect.x + s.rect.w).toBeLessThanOrEqual(level.stage.width);
      expect(s.rect.y + s.rect.h).toBeLessThanOrEqual(level.stage.height);
    }
  });

  it('the table has one drawn cell per unit of capacity', () => {
    const table = level.stations.find((s) => s.kind === 'table');
    expect(table?.slots).toHaveLength(level.table.capacity);
  });

  it('pantry has the six products of the scenario, the stove two burners', () => {
    const items = level.stations.filter((s) => s.kind === 'pantry').map((s) => s.item);
    expect(items).toEqual(['tomato', 'onion', 'carrot', 'cheese', 'potato', 'lettuce']);
    expect(level.stations.find((s) => s.kind === 'stove')?.burners).toHaveLength(2);
  });

  it('every order names a known customer and a known dish; vague ones say what they turn into', () => {
    for (const o of level.orders) {
      expect(['grandma', 'kid', 'hurry']).toContain(o.customer);
      if (o.vague) {
        expect(o.dish).toBeNull();
        expect(Object.keys(level.recipes)).toContain(o.clarified?.dish);
      } else {
        expect(Object.keys(level.recipes)).toContain(o.dish);
      }
    }
  });

  it('the chef starts on the floor, outside every station', () => {
    const { x, y } = level.chefStart;
    const f = level.floor;
    expect(x > f.x && x < f.x + f.w && y > f.y && y < f.y + f.h).toBe(true);
    for (const s of level.stations) {
      const inside = x > s.rect.x && x < s.rect.x + s.rect.w && y > s.rect.y && y < s.rect.y + s.rect.h;
      expect(inside, s.id).toBe(false);
    }
  });
});
