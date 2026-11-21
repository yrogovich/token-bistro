// Design canvas -> UI art that needs no browser to export.
//
// The Shop artboard (assets-src/design/Shop.dc.html) holds the village scene behind the
// end-of-shift screen and the pixel icons of the shop. They are already SVG, so they are
// copied out as they are:
//
//   public/assets/shop-bg.svg      the village with the chef's stall (426×266 art px)
//   public/assets/ui/<name>.svg    broom, note, coin, star, lock
//
// The Items artboard holds the icons of the recipe strip (ticket, "Меню дня"):
//
//   public/assets/ui/<name>.svg    knife, pot, plate (16×16), arrow, plus (8×8)
//
// The Map artboard is the road between the levels:
//
//   public/assets/map-bg.svg       the meadow, the road and the three kitchens (426×266 art px)
//
// Run: npm run sprites (runs this first, then tools/build-sprites.mjs).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const OUT = 'public/assets';
mkdirSync(`${OUT}/ui`, { recursive: true });

const html = readFileSync('assets-src/design/Shop.dc.html', 'utf8');
const svgs = [...html.matchAll(/<svg([^>]*)>([\s\S]*?)<\/svg>/g)].map((m) => ({ attrs: m[1], inner: m[2], at: m.index }));
const viewBox = (s) => s.attrs.match(/viewBox="([^"]+)"/)?.[1];
const file = (box, inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" shape-rendering="crispEdges">${inner}</svg>\n`;

// ---------- village scene: the shared parts (<defs>) and the scene that uses them ----------
const defs = svgs.find((s) => /width="0"/.test(s.attrs));
const scene = svgs.find((s) => viewBox(s) === '0 0 426 266');
if (!defs || !scene) throw new Error('Shop board: village scene not found');
writeFileSync(`${OUT}/shop-bg.svg`, file('0 0 426 266', defs.inner + scene.inner));

// ---------- icons, found by the text they sit next to ----------
/** The first icon-sized svg after `anchor` whose viewBox is `box`. */
function iconAfter(anchor, box) {
  const from = html.indexOf(anchor);
  const hit = svgs.find((s) => s.at > from && viewBox(s) === box && !s.inner.includes('<use'));
  if (from === -1 || !hit) throw new Error(`Shop board: no ${box} icon after "${anchor}"`);
  return file(box, hit.inner);
}
// After the shop comment the 16×16 icons come in this order: lock, broom, note.
const shop = '<!-- shop -->';
const sixteen = svgs.filter((s) => s.at > html.indexOf(shop) && viewBox(s) === '0 0 16 16' && !s.inner.includes('<use'));
if (sixteen.length < 3) throw new Error('Shop board: expected lock, broom and note icons');
const ICONS = {
  star: iconAfter('Итог смены', '0 0 16 16'),
  coin: iconAfter(shop, '0 0 10 10'),
  lock: file('0 0 16 16', sixteen[0].inner),
  broom: file('0 0 16 16', sixteen[1].inner),
  note: file('0 0 16 16', sixteen[2].inner),
};

// ---------- level map: the one pixel scene of the Map board ----------
const mapBoard = readFileSync('assets-src/design/Map.dc.html', 'utf8');
const road = mapBoard.match(/<svg viewBox="0 0 426 266"[^>]*>([\s\S]*?)<\/svg>/);
if (!road) throw new Error('Map board: scene not found');
writeFileSync(`${OUT}/map-bg.svg`, file('0 0 426 266', road[1]));

// ---------- recipe strip: the Items board, in the order they stand after each marker ----------
const items = readFileSync('assets-src/design/Items.dc.html', 'utf8');
function iconsAfter(marker, box, names) {
  const from = items.indexOf(marker);
  const found = [...items.slice(from).matchAll(/<svg([^>]*)>([\s\S]*?)<\/svg>/g)].filter((m) => m[1].includes(`viewBox="${box}"`));
  if (from === -1 || found.length < names.length) throw new Error(`Items board: expected ${names.join(', ')} after "${marker}"`);
  names.forEach((name, i) => (ICONS[name] = file(box, found[i][2])));
}
iconsAfter('<!-- recipe-icons -->', '0 0 16 16', ['knife', 'pot', 'plate']);
iconsAfter('<!-- recipe-joiners -->', '0 0 8 8', ['arrow', 'plus']);
// the recipe cards in the shop (level 2)
iconsAfter('<!-- level2-icons -->', '0 0 16 16', ['recipes']);
// the helpers in the shop (level 3): the master, the scout, the planner
iconsAfter('<!-- level3-icons -->', '0 0 16 16', ['sous-chef', 'scout', 'planner']);
// the kitchen upgrades in the shop: the ones not borrowed from the recipe strip
iconsAfter('<!-- upgrade-icons -->', '0 0 16 16', ['shoes', 'dishwasher', 'auto-note']);

for (const [name, svg] of Object.entries(ICONS)) writeFileSync(`${OUT}/ui/${name}.svg`, svg);

console.log(`shop-bg.svg, map-bg.svg and ${Object.keys(ICONS).length} icons written to ${OUT}`);
