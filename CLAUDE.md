# Token Bistro

A browser game (PC, pixel art, three-quarter view) that teaches how to work with Claude and Claude Code.
The player is the head chef — and the chef **is** Claude. Unofficial project, not affiliated with Anthropic.

Full design: `docs/kitchen-game-design.md` (v5), `docs/level-1-scenario.md`, `docs/level-2-scenario.md` and `docs/level-3-scenario.md`. Read them before changing gameplay.
Where work stopped and what is waiting on Yaro: `docs/context/session-summary.md` (index of all Claude Project notes: `docs/context/README.md`).

## The metaphor (keep it consistent everywhere)

| Kitchen | Claude |
|---|---|
| Order ticket, three fields (who / what / how to serve) | Prompt |
| Chef's work table, limited slots | Context window — everything read, said or received takes a slot |
| Broom / Note | `/clear` / `/compact` |
| Rules on the wall (always read, one slot forever) | CLAUDE.md |
| Recipe card on the shelf (title visible, body fetched when needed) | Skill |
| Sous-chef in the back room with his own table, returns one plate | Subagent |

Key lessons the game must make *felt*: a skill saves repetition, a subagent saves table space; a subagent is not free (own tokens, shared limit) and starts with a clean table: it sees only the ticket it is handed, never the chef's table, so a vague order has to be clarified before it goes to him. (A subagent in Claude Code can spawn subagents of its own, three layers deep by default; the game leaves nesting out. Do not teach that it cannot.)

## Principles

- Max two sentences of text on screen. Details go to the optional encyclopedia (Esc menu).
- Pain first, explanation after: the player hits the problem, then buys the tool, then reads the card.
- Bad decisions are felt in the legs: extra running, blocked table, slowed chef.
- Tycoon pace, not chaos. Per-order patience timers, soft penalties, timer-off mode in settings.
- **Content is data, not code.** Levels: `content/levels/*.json` (validated by Zod in `src/content/schema.ts`). Cards: `content/cards/*.md`. Balance numbers live in JSON — never hardcode them in scenes.
- Paraphrase course material, never copy it.

## Stack

Phaser 4 + TypeScript + Vite. Vitest for tests. Zod for data validation. `marked` for cards. Static deploy, no backend; progress in localStorage (`src/save/save.ts`, versioned).

## Architecture rules

- `src/rules/` — **pure game rules**, no Phaser imports, fully unit-tested (`tests/`). Table capacity, speed penalties, patience, economy, `/clear` vs `/compact` behavior all live here. Scenes call these functions; they never reimplement them.
  - `table.ts` the context window · `kitchen.ts` what E does at each station (table with chopping, stove, plates: rack / basin / window sill) · `orders.ts` tickets at the window, up to two customers at once (read → scroll on the table, vague → clarify or gamble, serve only what the chef still remembers; the customer's remark on serving takes a cell too) · `patience.ts`, `economy.ts` per-order timer, tips, the shift's ledger · `hints.ts` the next useful press of E (drives the idle markers; its test plays the whole level by hints alone).
  - `sous.ts` the sous-chef in the back room: a read ticket handed over at the door (`price` paid at once), his own table, one tray back and the summary (one cell) onto the chef's table; one order at a time, never a vague one. `orders.ts` also knows banquets (`more` dishes on one ticket, served one by one or all at once on his tray) and `delegated` tickets.
  - `recipes.ts` a recipe as a row of icons · `progress.ts` stars for a shift (3 minus unhappy customers, best result kept) and which shifts along the map's road are open (a shift is named `level-1/2`).
- `src/game/` — Phaser scenes and rendering only.
- `src/ui/` — DOM overlay above the canvas: pause menu, shop, encyclopedia, revelation cards. Text UI goes here, not into Phaser text objects.
- `src/content/` — loading and validating JSON/Markdown content.
- `src/ui/hud.ts` — in-game HUD (labels, table meter, coins, patience bar, unhappy counter, chef's speech bubble, hint label) in DOM above the canvas. `src/ui/overlay.ts` — pause menu, failed shift, end-of-shift shop with the revelation card, then the map of levels (`content/map.json`: the levels along the road, three shifts each; a level without a file in `content/levels/` shows as «скоро»). A level's JSON holds its `shifts` (title, orders, optional busier `queue`); kitchen, recipes and shop are shared by them. A later shift brings in a new dish made of the same pantry products and a new customer (level 1: bruschetta and the student in shift 2, solyanka and the builder in shift 3).
- Idle hints: after `hints.idleSec` standing still (shuffling within `hints.idleRadius` px counts as still) or `hints.stuckSec` without getting anything done, a marker appears over the next station (`nextStep` in `src/rules/hints.ts`) and stays until a step is done. Hints explain controls and recipe steps, never the lesson.
- Shop tools (broom, note) stand in the `upgrade-slot` station once bought; E there uses them. Coins and purchases persist in the save; a failed shift banks nothing.
- Level 2 (the bistro): a dish can grow out of a smaller one (`extra` products in the recipe: green salad + cheese = salad with cheese). The bistro has its own pantry (lettuce, mushrooms, crêpes as the base, cheese). The recipe cards (shop item `recipes`, the skill) unlock the `shelf` station: a card taken from it lies on the table while somebody waits for its dish and makes the dish in one press with a clean plate (`cardSec`); `returnCards` puts back the ones nobody needs. Each level has its own `background` and `windowFront` layer.
- Level 3 (the restaurant): pantry tomatoes, lettuce, cheese, mushrooms; caprese is its signature card dish. A banquet order (`more` in the order) pays `orderReward` per dish. The sous-chef (shop item `sous-chef`, level `sous` config) unlocks the `back-room` station, the pass in the top left corner: he stands behind it (`sous.x/y`), his mess piles up on his own table (`sous.desk`), the tray stands at `slots[0]`; the scene draws him in the customer layer, so the window layer cuts the pass open too. His fee shows on the end-of-shift screen («Су-шефу»). A shift with `hints: false` (the exam) shows no idle markers.
- Stage is a fixed 1280×800; `#stage` is scaled as a whole in CSS so canvas and DOM stay aligned. All level geometry is in stage pixels measured against the background art: station `rect` = footprint on the floor, a character's position = its feet point.
- Products are chopped in a table cell and the scraps stay there. Dishes go on plates (`plates.count` of them; dirty ones come back to the window sill and are washed in the sink). Up to `queue.max` customers stand at the window; the chalkboard lists the open orders (drawn in the scene, not the HUD, so the chef walks in front of it).
- Chef carries one item at a time. WASD to move, E to act, Esc for menu/pause. `?debug` in the URL draws footprints and spots over the art.

## Art

The look is defined on the design canvas "Уровень 1 — Заказ и стол" (kitchen, chef states, items, customers, sous-chefs, shop). Never substitute placeholder shapes or emoji for art that exists there.

- Canvas: https://claude.ai/artifact/S119BxKFUK8TWK2AwdXkGw — source of truth for visuals.
- Copies of all 10 artboards: `assets-src/design/*.dc.html` (pixel SVG; Main, Bistro, Restaurant, Chef, Customers, Items, SousChefs feed the sprite script; Map and Shop feed `build-icons`; Storyboard is reference). Board list in `docs/README.md`. `npm run sprites` first copies the SVG art that needs no browser (`tools/build-icons.mjs`: village behind the shop, broom / note / coin / star / lock icons from the Shop board, recipe-strip icons knife / pot / plate / arrow / plus and the recipe-cards and sous-chef icons from the Items board → `public/assets/shop-bg.svg`, `public/assets/ui/`), then renders the rest to `public/assets/` (background without moving parts, window frame layer, purchase-spot ghost, chef sheet 10 states × 4 frames at 144×126, customer sheets 4 states × 4 frames at 84×108 (the girl with the dog: 138×108, person in the first 84 px), the sous-chef sheet 4 states × 4 frames at 120×114, item PNGs). Chromium does not start inside the Bash sandbox (mach port denied): run the sprite script outside it. The script header explains setup. Parts of the kitchen board that are not background are wrapped in `<g data-part="…">` (`slot-ghost`, `slot-lock`); the export script decides what to do with each.
- Palette, fonts (Pixelify Sans for text, Press Start 2P for numbers and keys) and panel styles are in `src/ui/stage.css`, taken from the canvas.
- Art scale: scene art is 3× (1 art px = 3 screen px), table items 2× of 24×30, products 6× of 8×8. Keep integer scales.

## Commands

```
npm run dev        # Vite dev server
npm test           # Vitest (rules + content schema)
npm run typecheck  # tsc --noEmit
npm run build      # typecheck + production build to dist/
npm run sprites    # design artboards in assets-src/design/ -> PNGs in public/assets/
```

## When changing things

- New customer → frames `<prefix>-w1…a4` on the Customers board (shared body parts `h-*` plus own hair, clothes and prop), an entry in `CUSTOMERS` in `tools/build-sprites.mjs` and in `BootScene.ts`; `content.test.ts` checks every order's customer has a sheet.
- New dish → a recipe in the level JSON (`title`, `sprite`, `chop`, optional `base` put on the plate whole, optional `cook`) plus the sprites `<sprite>.png`, `<chop>_cut.png`, `plate_<base>.png`; `content.test.ts` checks they exist. The ticket's recipe strip and the pause menu's «Меню дня» are built from it (`src/rules/recipes.ts`, `src/ui/recipe.ts`).
- New mechanic → add the pure rule in `src/rules/` with a test first, then wire it into the scene.
- New tuning value → add it to the level JSON and to `LevelSchema`; the `content.test.ts` suite guards the schema.
- New card → `content/cards/<id>.md` with front matter `title`, `icon` (name of a pixel icon in `public/assets/ui/`, not an emoji), `reality`. Keep body ≤ 2 short paragraphs.
- Verify Claude Code facts against the official docs (code.claude.com/docs) before writing a card; features change.
- Phaser 4 API is close to Phaser 3; if an example from a v3 tutorial fails, check the v3→v4 migration guide in `node_modules/phaser/changelog/v4/`.
