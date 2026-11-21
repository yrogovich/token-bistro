import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS tool, no types
import { i18nKeys } from '../tools/i18n-keys.mjs';

const keys = (i18nKeys as () => string[])();
const marks = (s: string): string[] => [...(s.match(/\{\w+\}/g) ?? []), ...(s.match(/<\/?b>/g) ?? [])].sort();
const cardMeta = (raw: string): Record<string, string> =>
  Object.fromEntries(
    (raw.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '').split('\n').map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]),
  );

describe('three languages', () => {
  it('finds the texts to translate', () => {
    expect(keys.length).toBeGreaterThan(250);
    expect(keys).toContain('Дальше ▶');
    expect(keys).toContain('салат с сыром');
  });

  for (const lang of ['pl', 'en']) {
    const dict = JSON.parse(readFileSync(`content/i18n/${lang}.json`, 'utf8')) as Record<string, string>;

    it(`${lang}: every text the game shows is translated`, () => {
      expect(keys.filter((k) => !(k in dict))).toEqual([]);
    });

    it(`${lang}: placeholders and bold marks are kept, nothing is left in Russian`, () => {
      for (const [ru, tr] of Object.entries(dict)) {
        expect(marks(tr), ru).toEqual(marks(ru));
        expect(/[А-Яа-яЁё]/.test(tr), `${ru} -> ${tr}`).toBe(false);
      }
    });

    it(`${lang}: every revelation card is translated, with the same icon`, () => {
      for (const file of readdirSync('content/cards').filter((f) => f.endsWith('.md'))) {
        const path = `content/cards/${lang}/${file}`;
        expect(existsSync(path), path).toBe(true);
        const ru = cardMeta(readFileSync(`content/cards/${file}`, 'utf8'));
        const tr = cardMeta(readFileSync(path, 'utf8'));
        expect(tr.icon, path).toBe(ru.icon);
        expect(tr.title && tr.reality, path).toBeTruthy();
      }
    });
  }
});
