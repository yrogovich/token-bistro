import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LevelSchema, MapSchema } from '@/content/schema';

const read = (id: string) => LevelSchema.parse(JSON.parse(readFileSync(`content/levels/${id}.json`, 'utf8')));
const level = read('level-1');
const levels = [level, read('level-2'), read('level-3')];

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
      expect(existsSync(`public/assets/customers/${o.customer}.png`), o.customer).toBe(true);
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
      for (const sprite of [r.sprite, `${r.chop}_cut`, r.chop, ...(r.base ? [r.base, `plate_${r.base}`, `${r.sprite}_bare`] : [])]) {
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

describe('every level', () => {
  for (const lv of levels) {
    describe(lv.id, () => {
      it('has its art: background, window layer, every dish, product and customer', () => {
        expect(existsSync(`public/assets/${lv.background}.png`)).toBe(true);
        expect(existsSync(`public/assets/${lv.windowFront.image}.png`)).toBe(true);
        const pantry = lv.stations.filter((s) => s.kind === 'pantry').map((s) => s.item);
        for (const [id, r] of Object.entries(lv.recipes)) {
          const parts = [r.chop, ...(r.extra ?? [])];
          for (const p of parts) expect(pantry, id).toContain(p);
          if (r.base) expect(pantry, id).toContain(r.base);
          const bare = r.base && !r.extra?.length ? [`${r.sprite}_bare`] : [];
          for (const sprite of [r.sprite, ...parts, ...parts.map((p) => `${p}_cut`), ...(r.base ? [r.base, `plate_${r.base}`] : []), ...bare]) {
            expect(existsSync(`public/assets/items/${sprite}.png`), `${id}: ${sprite}.png`).toBe(true);
          }
          // a bigger dish grows out of smaller ones the kitchen also knows how to make
          if (r.extra?.length) {
            expect(r.cook, id).toBeFalsy();
            for (const p of parts) {
              const rest = parts.filter((q) => q !== p);
              const smaller = Object.values(lv.recipes).some((o) => !o.cook && o.base === r.base && [o.chop, ...(o.extra ?? [])].sort().join() === rest.sort().join());
              expect(smaller, `${id} without ${p}`).toBe(true);
            }
          }
        }
        for (const o of lv.shifts.flatMap((s) => s.orders)) {
          expect(existsSync(`public/assets/customers/${o.customer}.png`), o.customer).toBe(true);
          expect(Object.keys(lv.recipes)).toContain(o.dish ?? o.clarified?.dish);
          // a banquet: every dish on it is on the menu, and it is never vague
          for (const d of o.more ?? []) expect(Object.keys(lv.recipes), `${o.customer}: ${d}`).toContain(d);
          if (o.more) expect(o.vague).toBe(false);
        }
      });

      it('a kitchen with a sous-chef has his pass, his price and his art', () => {
        const pass = lv.stations.find((s) => s.kind === 'back-room' && s.sous);
        expect(Boolean(pass)).toBe(Boolean(lv.sous));
        if (!pass || !lv.sous) return;
        expect(pass.slots?.length, 'the spot for his tray').toBeGreaterThan(0);
        expect(lv.shop.some((i) => i.id === pass.unlock), 'he is hired in the shop').toBe(true);
        expect(existsSync('public/assets/sous-chef.png')).toBe(true);
        expect(existsSync('public/assets/items/tray.png')).toBe(true);
        // somebody orders a banquet: that is what he is for
        expect(lv.shifts.some((s) => s.orders.some((o) => o.more))).toBe(true);
      });

      it('every shop item has a card and an icon, and a place in the kitchen that uses it', () => {
        const slot = lv.stations.find((s) => s.kind === 'upgrade-slot');
        for (const item of lv.shop) {
          expect(existsSync(`content/cards/${item.card}.md`), item.card).toBe(true);
          expect(existsSync(`public/assets/ui/${item.id}.svg`), item.id).toBe(true);
          const used = slot?.tools?.some((t) => t.id === item.id) || lv.stations.some((s) => s.unlock === item.id);
          expect(used, item.id).toBe(true);
        }
      });

      it('recipe cards on the shelf are for dishes that have a card', () => {
        for (const s of lv.stations.filter((s) => s.kind === 'shelf')) {
          expect(s.cards?.length).toBeGreaterThan(0);
          for (const c of s.cards ?? []) expect(lv.recipes[c.dish]?.cardSec, c.dish).toBeDefined();
        }
      });

      it('stations stay on the stage and the chef starts on the floor, outside them', () => {
        const { x, y } = lv.chefStart;
        for (const s of lv.stations) {
          expect(s.rect.x + s.rect.w).toBeLessThanOrEqual(lv.stage.width);
          expect(s.rect.y + s.rect.h).toBeLessThanOrEqual(lv.stage.height);
          expect(x > s.rect.x && x < s.rect.x + s.rect.w && y > s.rect.y && y < s.rect.y + s.rect.h, s.id).toBe(false);
        }
      });
    });
  }
});

