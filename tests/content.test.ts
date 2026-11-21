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
    // the scenario's two Claude tools: the broom and the note
    expect(level.shop.filter((s) => s.kind === 'tool').map((s) => s.price)).toEqual([40, 60]);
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
    for (const item of level.shop.filter((i) => i.kind === 'tool')) {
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

      it('a kitchen with a back room has a place, a sheet and a shop item for every helper, and work for each', () => {
        const pass = lv.stations.find((s) => s.kind === 'back-room' && s.helpers);
        expect(Boolean(pass)).toBe(Boolean(lv.helpers));
        if (!pass?.helpers || !lv.helpers) return;
        const orders = lv.shifts.flatMap((s) => s.orders);
        for (const place of pass.helpers) {
          const h = lv.helpers[place.id];
          expect(h, place.id).toBeDefined();
          expect(lv.shop.some((i) => i.id === place.id), `${place.id} is hired in the shop`).toBe(true);
          expect(existsSync(`public/assets/${place.id}.png`), `${place.id}.png`).toBe(true);
          // there is something for him to do in this kitchen
          if (h!.role === 'cook') expect(orders.some((o) => o.more)).toBe(true);
          if (h!.role === 'find') expect(orders.some((o) => o.recall)).toBe(true);
          if (h!.role === 'plan') expect(orders.some((o) => o.dish && lv.recipes[o.dish]?.hidden)).toBe(true);
        }
        expect(existsSync('public/assets/items/tray.png')).toBe(true);
      });

      it('what has to be looked up can be looked up: an archive, an answer for every recall, no card for a dish off the menu', () => {
        const orders = lv.shifts.flatMap((s) => s.orders);
        const lookups = orders.some((o) => o.recall || (o.dish && lv.recipes[o.dish]?.hidden));
        expect(lv.stations.some((s) => s.kind === 'archive')).toBe(lookups);
        for (const o of orders.filter((o) => o.recall)) {
          expect(o.vague, o.customer).toBe(true);
          expect(o.clarified?.dish, o.customer).toBeDefined();
        }
        for (const [id, r] of Object.entries(lv.recipes)) if (r.hidden) expect(r.cardSec, id).toBeUndefined();
      });

      it('every shop item has an icon and does something: a tool with its card and place, an upgrade, a look', () => {
        const slot = lv.stations.find((s) => s.kind === 'upgrade-slot');
        const effects = JSON.parse(readFileSync('content/upgrades.json', 'utf8')) as Record<string, unknown>;
        const looks = JSON.parse(readFileSync('content/looks.json', 'utf8')) as { colors: { id: string }[]; hats: { id: string }[] };
        for (const item of lv.shop) {
          expect(existsSync(`public/assets/ui/${item.id}.svg`), item.id).toBe(true);
          if (item.card) expect(existsSync(`content/cards/${item.card}.md`), item.card).toBe(true);
          if (item.kind === 'kitchen') {
            expect(effects[item.id], item.id).toBeDefined();
            continue;
          }
          if (item.kind === 'look') {
            const id = item.id.replace(/^look-/, '');
            expect([...looks.colors, ...looks.hats].some((l) => l.id === id), item.id).toBe(true);
            continue;
          }
          expect(item.card, `${item.id}: a Claude tool explains itself`).toBeDefined();
          const used =
            slot?.tools?.some((t) => t.id === item.id) || lv.stations.some((s) => s.unlock === item.id || s.helpers?.some((h) => h.id === item.id));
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

