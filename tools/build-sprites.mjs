// Design canvas -> game art.
//
// The art is drawn as pixel SVG on the design canvas ("Уровень 1 — Заказ и стол").
// Copies of the artboards live in assets-src/design/*.dc.html; this script renders them
// in headless Chromium and writes the PNGs the game loads from public/assets/:
//
//   kitchen-bg.png      the kitchen without anything that moves (1280×800)
//   bistro-bg.png       the same for level 2, from the Bistro board; bistro-window.png its window layer
//   resto-bg.png        level 3, from the Restaurant board; resto-window.png cuts two openings: the window
//                       and the pass to the back room, where the sous-chef stands behind his shelf
//   sous-chef.png       the helpers of the SousChefs board: the master (Мастер на все руки), and
//   scout.png           the scout (Разведчик), planner.png the planner (Планировщик); 4 states × 4
//   planner.png         frames, 120×114 each (40×38 art px at 3×)
//   slot-ghost.png      the faint broom and the lock on the empty purchase spot (shown until a tool is bought)
//   chef.png            10 states × 4 frames, 144×126 each (48×42 art px at 3×), in the toque;
//   chef-<hat>.png      the same in every other hat of content/looks.json (the board's ch-hat-<hat>)
//   items/<name>.png    products (8×8 art px at 6×) and table/stove items (24×30 at 2×)
//   window-front.png    the window frame and what stands on the sill; drawn over the customers
//   customers/<id>.png  4 states × 4 frames, 84×108 each (28×36 art px at 3×);
//                       the girl with the dog is 46 art px wide, so her frames are 138×108
//
// One-off setup:  npm i -D playwright && npx playwright install chromium
// Run:            npm run sprites
//
// When an artboard changes on the canvas, save its new source over the copy in
// assets-src/design/ and run this again.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('Playwright is not installed. Run: npm i -D playwright && npx playwright install chromium');
  process.exit(1);
}

const SRC = 'assets-src/design';
const OUT = 'public/assets';
mkdirSync(`${OUT}/items`, { recursive: true });
mkdirSync(`${OUT}/customers`, { recursive: true });
mkdirSync(`${OUT}/ui`, { recursive: true });

// The window in stage px: the opening customers are seen through (art clip 176,58 74×32 at 3×, +1)
// and the area of the front layer around it. Keep in sync with "window" in the level JSON.
const WINDOW = {
  opening: { x: 529, y: 175, width: 222, height: 96 },
  layer: { x: 430, y: 160, width: 420, height: 120 },
};

/** The artboard's markup without the canvas runtime wrapper. */
function board(name) {
  const html = readFileSync(`${SRC}/${name}.dc.html`, 'utf8');
  const body = html.match(/<x-dc>([\s\S]*)<\/x-dc>/)[1].replace(/<\/?helmet>/g, '');
  return `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0">${body}</body></html>`;
}

const browser = await chromium.launch();

// ---------- 1. kitchen background ----------
let page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.setContent(board('Main'));
const produce = await page.evaluate(() => {
  const root = document.querySelector('body > div');
  const [defs, scene] = document.querySelectorAll('body > div > svg');
  // keep the pixel scene only: tickets, labels and counters are drawn by the HUD
  [...root.children].forEach((c) => c !== defs && c !== scene && c.remove());

  const SLOT_PARTS = ['slot-ghost', 'slot-lock'];
  scene.querySelectorAll('[data-part]').forEach((g) => {
    const part = g.getAttribute('data-part');
    if (SLOT_PARTS.includes(part)) g.style.visibility = 'hidden';
  });

  const A = (c, a) => c.getAttribute(a);
  const is = (c, x, y, w, h) => +A(c, 'x') === x && +A(c, 'y') === y && +A(c, 'width') === w && +A(c, 'height') === h;
  const crates = { '16 122': 'tomato', '48 122': 'cucumber', '16 156': 'bread', '48 156': 'sausage' };
  const produce = {};

  [...scene.children].forEach((c) => {
    const t = A(c, 'transform') || '';
    if (c.tagName === 'g') {
      const m = t.match(/translate\((\d+ \d+)\) scale\(1\)/);
      if (m && crates[m[1]]) produce[crates[m[1]]] = c.innerHTML; // one product from each crate
      // items lying on the table, the dropped onion, the chef
      if (/scale\(2\)/.test(t) || /rotate/.test(t) || c.querySelector(':scope > use[href^="#f-"]')) c.remove();
      // customers behind the window
      if (A(c, 'clip-path')) c.querySelectorAll('use').forEach((u) => u.remove());
      return;
    }
    if (c.tagName !== 'rect') return;
    const f = A(c, 'fill'), x = +A(c, 'x'), y = +A(c, 'y'), w = +A(c, 'width'), h = +A(c, 'height');
    // footprints on the floor: the chef leaves his own while running
    if (f === '#8b5530' && w === 4 && h === 2 && A(c, 'fill-opacity')) return c.remove();
    // shadows and dust of the table items
    if (f === '#000000' && w === 12 && h === 1 && (y === 151 || y === 171)) return c.remove();
    if (f === '#b0a089' && w === 2 && h === 1) return c.remove();
    // dropped onion: shadow and motion lines
    if (is(c, 284, 226, 14, 2) || (f === '#8b5530' && w === 3 && h === 1 && y >= 207 && y <= 210 && x >= 280 && x <= 300)) return c.remove();
    // "!" sign on the table front
    if (x >= 250 && x <= 256 && y >= 180 && y <= 189 && ((f === '#1a0f0b' && w === 10) || f === '#d9442f' || f === '#fff6e0')) return c.remove();
    // pot and flames on the left burner
    if ((f === '#ec8a2c' || f === '#f2c230') && y >= 84 && y <= 86 && x >= 318 && x <= 328) return c.remove();
    if (is(c, 315, 93, 18, 12) || is(c, 316, 94, 16, 10) || is(c, 316, 94, 16, 2) || is(c, 317, 92, 14, 2) || is(c, 318, 92, 12, 1) || is(c, 312, 97, 3, 2) || is(c, 333, 97, 3, 2)) return c.remove();
  });
  return produce;
});
await page.screenshot({ path: `${OUT}/kitchen-bg.png` });

// ---------- 1a. purchase spot ghost ----------
// Art px 96..138 × 200..230 at 3×, +1 for the scene's offset on the board.
const SLOT = { x: 289, y: 601, width: 126, height: 90 };
const ghost = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await ghost.setContent(board('Main'));
await ghost.evaluate(() => {
  const root = document.querySelector('body > div');
  const [defs, scene] = document.querySelectorAll('body > div > svg');
  [...root.children].forEach((c) => c !== defs && c !== scene && c.remove());
  root.style.background = 'transparent';
  document.documentElement.style.background = 'transparent';
  document.body.style.background = 'transparent';
  [...scene.children].forEach((c) => !['slot-ghost', 'slot-lock'].includes(c.getAttribute('data-part')) && c.remove());
});
await ghost.screenshot({ path: `${OUT}/slot-ghost.png`, clip: SLOT, omitBackground: true });
await ghost.close();

// ---------- 1b. window front layer ----------
// Customers stand behind the window. This layer is the wall and frame around the opening
// plus everything painted after the window (pots, plate on the sill); the opening itself
// stays transparent so the customer shows through.
const shot = async (clip) => (await page.screenshot({ clip, omitBackground: true })).toString('base64');
await page.evaluate(() => {
  const scene = document.querySelectorAll('body > div > svg')[1];
  scene.querySelector(':scope > g[clip-path]').style.visibility = 'hidden';
});
const around = await shot(WINDOW.layer);
await page.evaluate(() => {
  const scene = document.querySelectorAll('body > div > svg')[1];
  document.querySelector('body > div').style.background = 'transparent';
  let after = false;
  [...scene.children].forEach((c) => {
    if (c.tagName === 'g' && c.getAttribute('clip-path')) after = true;
    else if (!after) c.style.visibility = 'hidden';
  });
});
const onSill = await shot(WINDOW.layer);
const front = await page.evaluate(
  async ({ around, onSill, W }) => {
    const load = (b64) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.src = 'data:image/png;base64,' + b64; });
    const [a, b] = await Promise.all([load(around), load(onSill)]);
    const c = document.createElement('canvas');
    c.width = W.layer.width;
    c.height = W.layer.height;
    const g = c.getContext('2d');
    g.drawImage(a, 0, 0);
    g.clearRect(W.opening.x - W.layer.x, W.opening.y - W.layer.y, W.opening.width, W.opening.height);
    g.drawImage(b, 0, 0);
    return c.toDataURL('image/png').split(',')[1];
  },
  { around, onSill, W: WINDOW },
);
writeFileSync(`${OUT}/window-front.png`, Buffer.from(front, 'base64'));
await page.close();

// ---------- 1c. the bistro (level 2): its board is the pixel scene alone ----------
// Same art scale; the window moved 96 art px to the left, so its opening and layer did too.
const BISTRO_WINDOW = {
  opening: { x: WINDOW.opening.x - 288, y: WINDOW.opening.y, width: WINDOW.opening.width, height: WINDOW.opening.height },
  layer: { x: WINDOW.layer.x - 288, y: WINDOW.layer.y, width: WINDOW.layer.width, height: WINDOW.layer.height },
};
page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.setContent(board('Bistro'));
await page.screenshot({ path: `${OUT}/bistro-bg.png`, clip: { x: 0, y: 0, width: 1280, height: 800 } });
await page.evaluate(() => {
  document.querySelector('svg[viewBox="0 0 426 266"] > g[clip-path]').style.visibility = 'hidden';
});
const bAround = await shot(BISTRO_WINDOW.layer);
await page.evaluate(() => {
  const scene = document.querySelector('svg[viewBox="0 0 426 266"]');
  document.querySelector('body > div').style.background = 'transparent';
  let after = false;
  [...scene.children].forEach((c) => {
    if (c.tagName === 'g' && c.getAttribute('clip-path')) after = true;
    else if (!after) c.style.visibility = 'hidden';
  });
});
const bOnSill = await shot(BISTRO_WINDOW.layer);
// only the window's own parts are painted after its view, as on the stall's board
const bFront = await page.evaluate(
  async ({ around, onSill, W }) => {
    const load = (b64) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.src = 'data:image/png;base64,' + b64; });
    const [a, b] = await Promise.all([load(around), load(onSill)]);
    const c = document.createElement('canvas');
    c.width = W.layer.width;
    c.height = W.layer.height;
    const g = c.getContext('2d');
    g.drawImage(a, 0, 0);
    g.clearRect(W.opening.x - W.layer.x, W.opening.y - W.layer.y, W.opening.width, W.opening.height);
    g.save();
    g.beginPath();
    g.rect(W.opening.x - W.layer.x, W.opening.y - W.layer.y, W.opening.width, W.opening.height);
    g.clip();
    g.drawImage(b, 0, 0);
    g.restore();
    return c.toDataURL('image/png').split(',')[1];
  },
  { around: bAround, onSill: bOnSill, W: BISTRO_WINDOW },
);
writeFileSync(`${OUT}/bistro-window.png`, Buffer.from(bFront, 'base64'));
await page.close();

// ---------- 1d. the restaurant (level 3): two openings in its front layer ----------
// The window (its view in a group with clip-path) and the pass to the back room, above the pass's
// shelf (its inside is the group data-part="pass-back"). What stands in front of the people in them
// is painted back into the openings: the window's sill and pots (after its view) and the pass's
// frame, lamps and shelf (data-part="pass-front"). Keep in sync with resto_art.py's PASS and the
// back-room station in content/levels/level-3.json.
const RESTO = {
  layer: { x: 30, y: 160, width: 740, height: 140 },
  openings: [
    { x: 164 * 3 + 1, y: 58 * 3 + 1, width: 74 * 3, height: 32 * 3 },
    { x: 14 * 3 + 1, y: 56 * 3 + 1, width: 132 * 3, height: 33 * 3 },
  ],
};
page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.setContent(board('Restaurant'));
await page.screenshot({ path: `${OUT}/resto-bg.png`, clip: { x: 0, y: 0, width: 1280, height: 800 } });
const rAround = await shot(RESTO.layer);
await page.evaluate(() => {
  const scene = document.querySelector('svg[viewBox="0 0 426 266"]');
  document.querySelector('body > div').style.background = 'transparent';
  let after = false;
  [...scene.children].forEach((c) => {
    if (c.tagName === 'g' && c.getAttribute('clip-path')) {
      after = true;
      c.style.visibility = 'hidden';
    } else if (!after && c.getAttribute('data-part') !== 'pass-front') c.style.visibility = 'hidden';
  });
});
const rOnTop = await shot(RESTO.layer);
const rFront = await page.evaluate(
  async ({ around, onTop, R }) => {
    const load = (b64) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.src = 'data:image/png;base64,' + b64; });
    const [a, b] = await Promise.all([load(around), load(onTop)]);
    const c = document.createElement('canvas');
    c.width = R.layer.width;
    c.height = R.layer.height;
    const g = c.getContext('2d');
    g.drawImage(a, 0, 0);
    for (const o of R.openings) {
      g.clearRect(o.x - R.layer.x, o.y - R.layer.y, o.width, o.height);
      g.save();
      g.beginPath();
      g.rect(o.x - R.layer.x, o.y - R.layer.y, o.width, o.height);
      g.clip();
      g.drawImage(b, 0, 0);
      g.restore();
    }
    return c.toDataURL('image/png').split(',')[1];
  },
  { around: rAround, onTop: rOnTop, R: RESTO },
);
writeFileSync(`${OUT}/resto-window.png`, Buffer.from(rFront, 'base64'));
await page.close();

// ---------- 2. products: 8×8 art px -> 48×48 ----------
const svgPage = (viewBox, w, h, inner) =>
  `<body style="margin:0;background:transparent"><svg viewBox="${viewBox}" width="${w}" height="${h}" shape-rendering="crispEdges" style="display:block">${inner}</svg></body>`;

page = await browser.newPage({ viewport: { width: 48, height: 48 } });
// the bistro's products (level 2) stand on the Items board after their marker, in this order
const BISTRO_PRODUCTS = ['lettuce', 'mushroom', 'crepe', 'cheese'];
{
  const itemsBoard = readFileSync(`${SRC}/Items.dc.html`, 'utf8');
  const from = itemsBoard.indexOf('<!-- level2-products -->');
  const found = [...itemsBoard.slice(from).matchAll(/<svg([^>]*)>([\s\S]*?)<\/svg>/g)].filter((m) => m[1].includes('viewBox="0 0 8 8"'));
  if (from === -1 || found.length < BISTRO_PRODUCTS.length) throw new Error('Items board: bistro products not found');
  BISTRO_PRODUCTS.forEach((name, i) => (produce[name] = found[i][2]));
}
for (const [name, inner] of Object.entries(produce)) {
  await page.setContent(svgPage('0 0 8 8', 48, 48, inner));
  await page.screenshot({ path: `${OUT}/items/${name}.png`, omitBackground: true });
}
await page.close();

// ---------- 3. items board: 24×30 art px -> 48×60 ----------
const ITEM_NAMES = [
  'plate', 'salad', 'soup', 'pot_empty', 'pot_boil', 'pot_done', 'tomato_cut', 'rest', 'scroll', 'bubble', 'note',
  // "Мусор и тарелки"
  'scraps', 'crumpled', 'bubble_flat', 'plates_1', 'plates_2', 'plates_3', 'dirty_1', 'dirty_3',
  // "Новые продукты и блюда"
  'cucumber_cut', 'sausage_cut', 'plate_bread', 'sandwich', 'salad_cucumber', 'sandwich_bare',
  'bruschetta', 'solyanka', 'bruschetta_bare',
  // "Уровень 2: бистро"
  'card', 'lettuce_cut', 'mushroom_cut', 'cheese_cut', 'plate_crepe', 'crepe_cheese', 'crepe_cheese_bare', 'crepe_mushroom',
  'crepe_mushroom_bare', 'crepe_full', 'salad_green', 'cheese_plate', 'salad_cheese', 'soup_mushroom',
  // "Уровень 3: ресторан"
  'caprese', 'tray', 'salad_chef', 'recipe_page',
];
page = await browser.newPage({ viewport: { width: 48, height: 60 } });
await page.setContent(board('Items'));
const items = await page.evaluate(() =>
  [...document.querySelectorAll('svg[viewBox="0 -4 24 30"]')].filter((s) => s.getAttribute('width').startsWith('76.8')).map((s) => s.innerHTML),
);
if (items.length !== ITEM_NAMES.length) throw new Error(`Items board: expected ${ITEM_NAMES.length} sprites, found ${items.length}`);
for (let i = 0; i < items.length; i++) {
  await page.setContent(svgPage('0 -4 24 30', 48, 60, items[i]));
  await page.screenshot({ path: `${OUT}/items/${ITEM_NAMES[i]}.png`, omitBackground: true });
}
await page.close();

// ---------- 4. chef sheets: one per hat (content/looks.json), the hat swapped into every frame ----------
// rows: idle, run_down, run_right, run_left, run_up, carry, tips, overloaded, chop, wash
// chef.png wears the toque as drawn; chef-<hat>.png the board's ch-hat-<hat> instead
const HATS = JSON.parse(readFileSync('content/looks.json', 'utf8')).hats.map((h) => h.id);
let frames = 0;
page = await browser.newPage({ viewport: { width: 576, height: 1260 } });
for (const hat of HATS) {
  await page.setContent(board('Chef'));
  frames = await page.evaluate((hat) => {
    const defs = document.querySelector('svg[width="0"]');
    const carried = defs.querySelector('#ch-item');
    if (carried) carried.innerHTML = ''; // the game draws whatever is actually carried
    if (hat !== 'toque') defs.querySelector('#ch-hat').innerHTML = defs.querySelector(`#ch-hat-${hat}`).innerHTML;
    const frames = [...document.querySelectorAll('svg[width="96"]')].map((s) => s.innerHTML);
    document.documentElement.style.background = 'transparent';
    document.body.style.cssText = 'margin:0;background:transparent';
    document.body.innerHTML = '';
    document.body.appendChild(defs);
    const sheet = document.createElement('div');
    sheet.style.cssText = 'display:grid;grid-template-columns:repeat(4,144px);width:576px';
    sheet.innerHTML = frames
      .map((f) => `<svg viewBox="0 -10 48 42" width="144" height="126" shape-rendering="crispEdges" style="display:block">${f}</svg>`)
      .join('');
    document.body.appendChild(sheet);
    return frames.length;
  }, hat);
  if (frames !== 40) throw new Error(`Chef board: expected 40 frames, found ${frames}`);
  await page.screenshot({ path: `${OUT}/${hat === 'toque' ? 'chef' : `chef-${hat}`}.png`, omitBackground: true });
}
await page.close();

// ---------- 4b. look icons: the chef's first idle frame in every colour and in every hat ----------
// ui/look-<colour>.svg (the toque, recoloured) and ui/look-<hat>.svg (orange), pixel SVG for the
// shop and the wardrobe. The crop leaves the pan out: art x 0..31, y 2..41 of the 48×42 frame.
{
  const LOOKS = JSON.parse(readFileSync('content/looks.json', 'utf8'));
  const sheet = (hat) => readFileSync(`${OUT}/${hat === 'toque' ? 'chef' : `chef-${hat}`}.png`).toString('base64');
  const jobs = [
    ...LOOKS.colors.map((c) => ({ id: c.id, png: sheet('toque'), map: c.map ?? {} })),
    ...LOOKS.hats.map((h) => ({ id: h.id, png: sheet(h.id), map: {} })),
  ];
  page = await browser.newPage();
  const svgs = await page.evaluate(async (jobs) => {
    const hex = (r, g, b) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
    const out = {};
    for (const job of jobs) {
      const img = new Image();
      await new Promise((ok) => { img.onload = ok; img.src = 'data:image/png;base64,' + job.png; });
      const c = document.createElement('canvas');
      c.width = 144;
      c.height = 126;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      const data = g.getImageData(0, 0, 144, 126).data;
      const rects = [];
      for (let y = 2; y < 42; y++) {
        let run = null;
        const flush = () => { if (run) rects.push(`<rect x="${run.x}" y="${y}" width="${run.w}" height="1" fill="${run.c}"/>`); run = null; };
        for (let x = 0; x < 32; x++) {
          const i = ((y * 3 + 1) * 144 + (x * 3 + 1)) * 4;
          if (data[i + 3] < 128) { flush(); continue; }
          let col = hex(data[i], data[i + 1], data[i + 2]);
          col = job.map[col] ?? col;
          if (run && run.c === col) run.w++;
          else { flush(); run = { x, w: 1, c: col }; }
        }
        flush();
      }
      out[job.id] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 2 32 40" shape-rendering="crispEdges">${rects.join('')}</svg>\n`;
    }
    return out;
  }, jobs);
  for (const [id, svg] of Object.entries(svgs)) writeFileSync(`${OUT}/ui/look-${id}.svg`, svg);
  await page.close();
}

// ---------- 5. customers ----------
// rows: walk, wait, happy, angry (frame ids as on the Customers board)
// prefix of the frame ids on the board; `w`: frame width in art px when it is not the usual 28
const CUSTOMERS = { hurry: { prefix: 'o' }, grandma: { prefix: 'g' }, kid: { prefix: 'k' }, dogwalker: { prefix: 'd', w: 46 }, student: { prefix: 's' }, builder: { prefix: 'b' },
  tourist: { prefix: 'tr' }, artist: { prefix: 'ar' }, critic: { prefix: 'cr' } };
const ROWS = [['w1', 'w2', 'w3', 'w2'], ['t1', 't2', 't3', 't4'], ['h1', 'h2', 'h3', 'h1'], ['a1', 'a2', 'a3', 'a4']];
page = await browser.newPage({ viewport: { width: 336, height: 432 } });
for (const [name, { prefix, w = 28 }] of Object.entries(CUSTOMERS)) {
  await page.setViewportSize({ width: w * 3 * 4, height: 432 });
  await page.setContent(board('Customers'));
  await page.evaluate(
    ({ prefix, w, ROWS }) => {
      const defs = document.querySelector('svg[width="0"]');
      document.documentElement.style.background = 'transparent';
      document.body.style.cssText = 'margin:0;background:transparent';
      document.body.innerHTML = '';
      document.body.appendChild(defs);
      const sheet = document.createElement('div');
      sheet.style.cssText = `display:grid;grid-template-columns:repeat(4,${w * 3}px);width:${w * 12}px`;
      sheet.innerHTML = ROWS.flat()
        .map((f) => `<svg viewBox="0 -4 ${w} 36" width="${w * 3}" height="108" shape-rendering="crispEdges" style="display:block"><use href="#${prefix}-${f}"/></svg>`)
        .join('');
      document.body.appendChild(sheet);
    },
    { prefix, w, ROWS },
  );
  await page.screenshot({ path: `${OUT}/customers/${name}.png`, omitBackground: true });
}

// ---------- 6. the helpers of the back room (the SousChefs board): frame ids u-… e-… p-… ----------
// rows: idle, run, work, coming back with the plate
const SOUS_ROWS = [['i1', 'i2', 'i1', 'i4'], ['r1', 'r2', 'r3', 'r2'], ['w1', 'w2', 'w3', 'w4'], ['c1', 'c2', 'c3', 'c2']];
const HELPERS = { 'sous-chef': 'u', scout: 'e', planner: 'p' };
page = await browser.newPage({ viewport: { width: 480, height: 456 } });
for (const [name, who] of Object.entries(HELPERS)) {
await page.setContent(board('SousChefs'));
await page.evaluate(({ ROWS, who }) => {
  const defs = document.querySelector('svg[width="0"]');
  document.documentElement.style.background = 'transparent';
  document.body.style.cssText = 'margin:0;background:transparent';
  document.body.innerHTML = '';
  document.body.appendChild(defs);
  const sheet = document.createElement('div');
  sheet.style.cssText = 'display:grid;grid-template-columns:repeat(4,120px);width:480px';
  sheet.innerHTML = ROWS.flat()
    .map((f) => `<svg viewBox="0 -9 40 38" width="120" height="114" shape-rendering="crispEdges" style="display:block"><use href="#${who}-${f}"/></svg>`)
    .join('');
  document.body.appendChild(sheet);
}, { ROWS: SOUS_ROWS, who });
await page.screenshot({ path: `${OUT}/${name}.png`, omitBackground: true });
}
await page.close();

await browser.close();
console.log(`kitchen-bg.png, chef.png (${frames} frames), ${Object.keys(produce).length + items.length} items -> ${OUT}`);
