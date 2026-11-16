import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LevelSchema, MapSchema } from '@/content/schema';

const level = LevelSchema.parse(JSON.parse(readFileSync('content/levels/level-1.json', 'utf8')));

describe('level data', () => {
  it('level-1.json matches the schema and the level-1 scenario', () => {
    expect(level.stage).toEqual({ width: 1280, height: 800 });
    expect(level.table.capacity).toBe(8);
    expect(level.shifts.map((s) => s.orders.length)).toEqual([5, 6, 7]);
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

  it('pantry has the four products of the menu, each with a name; the stove two burners', () => {
    const items = level.stations.filter((s) => s.kind === 'pantry').map((s) => s.item);
    expect(items).toEqual(['tomato', 'cucumber', 'bread', 'sausage']);
    for (const s of level.stations.filter((s) => s.kind === 'pantry')) expect(s.name, s.id).toBeTruthy();
    expect(level.stations.find((s) => s.kind === 'stove')?.burners).toHaveLength(2);
  });

  it('every order names a known customer and a known dish; vague ones say what they turn into', () => {
    for (const o of level.shifts.flatMap((s) => s.orders)) {
      expect(['grandma', 'kid', 'hurry', 'dogwalker']).toContain(o.customer);
      if (o.vague) {
        expect(o.dish).toBeNull();
        expect(Object.keys(level.recipes)).toContain(o.clarified?.dish);
      } else {
        expect(Object.keys(level.recipes)).toContain(o.dish);
      }
    }
  });

  it('every recipe uses products of the pantry and has its pictures', () => {
    const pantry = level.stations.filter((s) => s.kind === 'pantry').map((s) => s.item);
    for (const [id, r] of Object.entries(level.recipes)) {
      expect(pantry, id).toContain(r.chop);
      if (r.base) expect(pantry, id).toContain(r.base);
      for (const sprite of [r.sprite, `${r.chop}_cut`, r.chop, ...(r.base ? [r.base, `plate_${r.base}`] : [])]) {
        expect(existsSync(`public/assets/items/${sprite}.png`), `${id}: ${sprite}.png`).toBe(true);
      }
    }
  });

  it('the map lists the levels along the road, level 1 first, and has its art', () => {
    const map = MapSchema.parse(JSON.parse(readFileSync('content/map.json', 'utf8')));
    expect(map.levels.map((l) => l.number)).toEqual([1, 2, 3]);
    expect(map.levels[0]?.id).toBe(level.id);
    expect(existsSync(`public/assets/${map.background}.svg`)).toBe(true);
  });

  it('every tool in the shop has a card and a place in the kitchen', () => {
    const slot = level.stations.find((s) => s.kind === 'upgrade-slot');
    for (const item of level.shop) {
      expect(existsSync(`content/cards/${item.card}.md`), item.card).toBe(true);
      const spot = slot?.tools?.find((t) => t.id === item.id);
      expect(spot, item.id).toBeDefined();
      expect(spot!.x > slot!.rect.x && spot!.x < slot!.rect.x + slot!.rect.w).toBe(true);
    }
  });

  it('the kitchen has a sink with a rack and a basin, and a plates end on the window sill', () => {
    const kinds = (kind: string) => level.stations.find((s) => s.kind === kind);
    expect(kinds('sink')?.slots).toHaveLength(2);
    const win = kinds('window')!;
    expect(win.slots).toHaveLength(2);
    expect(win.customer?.second).toBeDefined();
    expect(level.queue.max).toBe(2);
    expect(level.plates.count).toBeGreaterThanOrEqual(2);
  });

  it('hints wait longer for a player who is moving than for one standing still', () => {
    expect(level.hints.stuckSec).toBeGreaterThan(level.hints.idleSec);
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
