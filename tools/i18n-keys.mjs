// Every Russian text the game shows: the t('…') / key('…') literals in src/ and the texts of the
// content files. tests/i18n.test.ts checks that content/i18n/pl.json and en.json have each of them;
// `node tools/i18n-keys.mjs` prints the ones still missing.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const walk = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));

export function i18nKeys() {
  const keys = new Set();
  for (const file of walk('src').filter((f) => f.endsWith('.ts'))) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\b(?:t|key)\('((?:[^'\\]|\\.)*)'/g)) keys.add(m[1].replace(/\\'/g, "'"));
  }
  const add = (v) => typeof v === 'string' && v.trim() && keys.add(v);
  for (const file of walk('content/levels').filter((f) => f.endsWith('.json'))) {
    const l = JSON.parse(readFileSync(file, 'utf8'));
    [l.title, l.subtitle].forEach(add);
    for (const s of l.stations) {
      add(s.label?.text);
      add(s.name);
    }
    for (const r of Object.values(l.recipes)) add(r.title);
    for (const sh of l.shifts) {
      add(sh.title);
      for (const o of sh.orders) {
        [o.who, o.what, o.how].forEach(add);
        if (o.clarified) [o.clarified.who, o.clarified.what, o.clarified.how].forEach(add);
      }
    }
    for (const i of l.shop) [i.title, i.blurb].forEach(add);
    for (const h of Object.values(l.helpers ?? {})) add(h.name);
  }
  for (const n of JSON.parse(readFileSync('content/map.json', 'utf8')).levels) add(n.title);
  const looks = JSON.parse(readFileSync('content/looks.json', 'utf8'));
  for (const x of [...looks.colors, ...looks.hats]) add(x.name);
  for (const p of JSON.parse(readFileSync('content/intro.json', 'utf8'))) add(p.text);
  // only what has Russian in it needs translating (not "Claude", not "/clear")
  return [...keys].filter((k) => /[А-Яа-яЁё]/.test(k)).sort();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const keys = i18nKeys();
  for (const lang of ['pl', 'en']) {
    const dict = JSON.parse(readFileSync(`content/i18n/${lang}.json`, 'utf8'));
    const missing = keys.filter((k) => !(k in dict));
    console.log(`${lang}: ${keys.length - missing.length}/${keys.length}${missing.length ? ', missing:' : ''}`);
    for (const k of missing) console.log('  ' + JSON.stringify(k));
  }
}
