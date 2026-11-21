import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LevelSchema, LooksSchema, UpgradesSchema } from '@/content/schema';
import { createKitchen, useWindow, type KitchenConfig } from '@/rules/kitchen';
import { boostedConfig, boostsOf, NO_BOOSTS, washByItself } from '@/rules/upgrades';
import { cleanName, DEFAULT_LOOK, lookItem, NAME_MAX, ownedLooks, recolor, wearable } from '@/rules/looks';

const effects = UpgradesSchema.parse(JSON.parse(readFileSync('content/upgrades.json', 'utf8')));
const looks = LooksSchema.parse(JSON.parse(readFileSync('content/looks.json', 'utf8')));
const level = LevelSchema.parse(JSON.parse(readFileSync('content/levels/level-1.json', 'utf8')));
const cfg: KitchenConfig = { table: level.table, burners: 2, recipes: level.recipes, defaultChopSec: 2, defaultCookSec: 10, plates: 3, washSec: 2 };

describe('kitchen upgrades', () => {
  it('nothing bought, nothing changes', () => {
    expect(boostsOf(effects, [])).toEqual(NO_BOOSTS);
    expect(boostsOf(effects, ['broom', 'note'])).toEqual(NO_BOOSTS);
  });

  it('the knife halves chopping, the pot shortens the soup, the plates add up', () => {
    const b = boostsOf(effects, ['knife', 'pot', 'plate']);
    const c = boostedConfig(cfg, b);
    expect(c.recipes['tomato-salad']!.chopSec).toBe(1);
    expect(c.recipes['tomato-soup']!.cookSec).toBe(6);
    expect(c.plates).toBe(5);
    expect(createKitchen(c).plates.clean).toBe(5);
    // a recipe that is not cooked gets no cooking time
    expect(c.recipes['tomato-salad']!.cookSec).toBeUndefined();
  });

  it('the shoes make the chef faster; automations switch on', () => {
    const b = boostsOf(effects, ['shoes', 'dishwasher', 'auto-note']);
    expect(b.speedMul).toBeGreaterThan(1);
    expect(b.autoWash).toBe(true);
    expect(b.autoNote).toBe(true);
  });

  it('the dishwasher brings plates back clean, the sink first, then the sill', () => {
    let k = createKitchen(cfg);
    k = { ...k, hand: { kind: 'dish', ref: 'tomato-salad' } };
    k = useWindow(k).state;
    k = { ...k, plates: { ...k.plates, dirty: 1 } };
    const clean = k.plates.clean;
    k = washByItself(k);
    expect(k.plates).toMatchObject({ dirty: 0, sill: 1, clean: clean + 1 });
    k = washByItself(k);
    expect(k.plates).toMatchObject({ dirty: 0, sill: 0, clean: clean + 2 });
    expect(washByItself(k)).toBe(k);
  });
});

describe('the chef’s looks', () => {
  it('starts with the free ones; a bought look is added', () => {
    const free = ownedLooks(looks, []);
    expect(free.colors).toContain('orange');
    expect(free.hats).toContain('toque');
    expect(free.colors).not.toContain('pink');
    expect(ownedLooks(looks, [lookItem('pink')]).colors).toContain('pink');
  });

  it('a look not owned falls back to a free one; the name is kept', () => {
    expect(wearable(looks, [], { name: 'Боб', color: 'pink', hat: 'tall' })).toEqual({ name: 'Боб', color: 'orange', hat: 'toque' });
    expect(wearable(looks, [lookItem('tall')], { ...DEFAULT_LOOK, hat: 'tall' }).hat).toBe('tall');
  });

  it('only the body’s oranges change colour', () => {
    expect(recolor(looks, 'orange', '#ea6f4b')).toBe('#ea6f4b');
    expect(recolor(looks, 'blue', '#ea6f4b')).not.toBe('#ea6f4b');
    // the pan stays as it is
    expect(recolor(looks, 'blue', '#222226')).toBe('#222226');
    for (const c of looks.colors) if (c.map) expect(Object.keys(c.map).sort()).toEqual([...looks.bodyPalette].sort());
  });

  it('a name is cleaned and kept short', () => {
    expect(cleanName('  <b>Шеф</b>   Боб  ')).toBe('bШеф/b Боб');
    expect(cleanName('x'.repeat(40))).toHaveLength(NAME_MAX);
  });
});
