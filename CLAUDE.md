# Token Bistro

A browser game (PC, pixel art, three-quarter view) that teaches how to work with Claude and Claude Code.
The player is the head chef — and the chef **is** Claude. Unofficial project, not affiliated with Anthropic.

Full design: `docs/kitchen-game-design.md` (v5) and `docs/level-1-scenario.md`. Read them before changing gameplay.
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

Key lessons the game must make *felt*: a skill saves repetition, a subagent saves table space; a subagent is not free (own tokens, shared limit) and cannot hire its own subagent.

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
  - `recipes.ts` a recipe as a row of icons · `progress.ts` stars for a shift (3 minus unhappy customers, best result kept) and which levels of the map are open.
- `src/game/` — Phaser scenes and rendering only.
- `src/ui/` — DOM overlay above the canvas: pause menu, shop, encyclopedia, revelation cards. Text UI goes here, not into Phaser text objects.
- `src/content/` — loading and validating JSON/Markdown content.
- `src/ui/hud.ts` — in-game HUD (labels, table meter, coins, patience bar, unhappy counter, chef's speech bubble, hint label) in DOM above the canvas. `src/ui/overlay.ts` — pause menu, failed shift, end-of-shift shop with the revelation card, then the map of levels (`content/map.json`: the levels along the road; a level without a file in `content/levels/` shows as «скоро»).
- Idle hints: after `hints.idleSec` standing still or `hints.stuckSec` without getting anything done, a marker appears over the next station (`nextStep` in `src/rules/hints.ts`) and stays until a step is done. Hints explain controls and recipe steps, never the lesson.
- Shop tools (broom, note) stand in the `upgrade-slot` station once bought; E there uses them. Coins and purchases persist in the save; a failed shift banks nothing.
- Stage is a fixed 1280×800; `#stage` is scaled as a whole in CSS so canvas and DOM stay aligned. All level geometry is in stage pixels measured against the background art: station `rect` = footprint on the floor, a character's position = its feet point.
- Products are chopped in a table cell and the scraps stay there. Dishes go on plates (`plates.count` of them; dirty ones come back to the window sill and are washed in the sink). Up to `queue.max` customers stand at the window; the chalkboard lists the open orders (drawn in the scene, not the HUD, so the chef walks in front of it).
- Chef carries one item at a time. WASD to move, E to act, Esc for menu/pause. `?debug` in the URL draws footprints and spots over the art.

## Art

The look is defined on the design canvas "Уровень 1 — Заказ и стол" (kitchen, chef states, items, customers, sous-chefs, shop). Never substitute placeholder shapes or emoji for art that exists there.

- Canvas: https://claude.ai/artifact/S119BxKFUK8TWK2AwdXkGw — source of truth for visuals.
- Copies of all 7 artboards: `assets-src/design/*.dc.html` (pixel SVG; Main, Chef, Customers, Items feed the sprite script; Shop, SousChefs, Storyboard are reference for later steps). Board list in `docs/README.md`. `npm run sprites` first copies the SVG art that needs no browser (`tools/build-icons.mjs`: village behind the shop, broom / note / coin / star / lock icons from the Shop board, recipe-strip icons knife / pot / plate / arrow / plus from the Items board → `public/assets/shop-bg.svg`, `public/assets/ui/`), then renders the rest to `public/assets/` (background without moving parts, window frame layer, purchase-spot ghost, chef sheet 10 states × 4 frames at 144×126, customer sheets 4 states × 4 frames at 84×108 (the girl with the dog: 138×108, person in the first 84 px), item PNGs). The script header explains setup. Parts of the kitchen board that are not background are wrapped in `<g data-part="…">` (`slot-ghost`, `slot-lock`); the export script decides what to do with each.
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

- New dish → a recipe in the level JSON (`title`, `sprite`, `chop`, optional `base` put on the plate whole, optional `cook`) plus the sprites `<sprite>.png`, `<chop>_cut.png`, `plate_<base>.png`; `content.test.ts` checks they exist. The ticket's recipe strip and the pause menu's «Меню дня» are built from it (`src/rules/recipes.ts`, `src/ui/recipe.ts`).
- New mechanic → add the pure rule in `src/rules/` with a test first, then wire it into the scene.
- New tuning value → add it to the level JSON and to `LevelSchema`; the `content.test.ts` suite guards the schema.
- New card → `content/cards/<id>.md` with front matter `title`, `icon` (name of a pixel icon in `public/assets/ui/`, not an emoji), `reality`. Keep body ≤ 2 short paragraphs.
- Verify Claude Code facts against the official docs (code.claude.com/docs) before writing a card; features change.
- Phaser 4 API is close to Phaser 3; if an example from a v3 tutorial fails, check the v3→v4 migration guide in `node_modules/phaser/changelog/v4/`.
