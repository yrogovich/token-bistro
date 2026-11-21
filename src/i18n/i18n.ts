import pl from '@content/i18n/pl.json';
import en from '@content/i18n/en.json';
import type { Lang } from '@/save/save';

/**
 * Three languages: Russian is the source, Polish and English are dictionaries keyed by the Russian
 * text (content/i18n/<lang>.json). Everything shown goes through t(), from the UI to the tickets and
 * the level data. A missing translation shows the Russian; tests/i18n.test.ts finds every one.
 * Placeholders are {name}: t('{name} взял заказ.', { name }).
 */

export const LANGS: { id: Lang; name: string }[] = [
  { id: 'ru', name: 'Русский' },
  { id: 'pl', name: 'Polski' },
  { id: 'en', name: 'English' },
];

const DICTS: Record<Exclude<Lang, 'ru'>, Record<string, string>> = { pl, en };

let current: Lang = 'ru';

export function setLang(lang: Lang): void {
  current = lang;
  document.documentElement.lang = lang;
}

export function getLang(): Lang {
  return current;
}

export function t(ru: string, vars?: Record<string, string | number>): string {
  const text = current === 'ru' ? ru : (DICTS[current][ru] ?? ru);
  return vars ? text.replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? String(vars[k]) : all)) : text;
}

/** The language the browser prefers, if it is one of ours. */
export function browserLang(): Lang {
  const want = (navigator.languages ?? [navigator.language]).map((l) => l.slice(0, 2).toLowerCase());
  return (want.find((l) => l === 'ru' || l === 'pl' || l === 'en') as Lang | undefined) ?? 'en';
}

/** Marks a text as one to translate where it is shown later (tests/i18n.test.ts collects these too). */
export const key = (ru: string): string => ru;
