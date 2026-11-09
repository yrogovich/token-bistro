# Token Bistro

A browser game (PC, pixel art, three-quarter view) that teaches how to work with Claude and Claude Code.
The player is the head chef — and the chef **is** Claude. Unofficial project, not affiliated with Anthropic.

Full design: `docs/kitchen-game-design.md` (v5) and `docs/level-1-scenario.md`. Read them before changing gameplay.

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
- `src/game/` — Phaser scenes and rendering only.
- `src/ui/` — DOM overlay above the canvas: pause menu, shop, encyclopedia, revelation cards. Text UI goes here, not into Phaser text objects.
- `src/content/` — loading and validating JSON/Markdown content.
- Grid: 32×20 cells of 40 px (1280×800). Chef carries one item at a time. WASD to move, E to act, Esc for menu/pause.

## Commands

```
npm run dev        # Vite dev server
npm test           # Vitest (rules + content schema)
npm run typecheck  # tsc --noEmit
npm run build      # typecheck + production build to dist/
npm run sprites    # SVG frames in assets-src/ -> PNG sheets in public/assets/
```

## When changing things

- New mechanic → add the pure rule in `src/rules/` with a test first, then wire it into the scene.
- New tuning value → add it to the level JSON and to `LevelSchema`; the `content.test.ts` suite guards the schema.
- New card → `content/cards/<id>.md` with front matter `title`, `icon`, `reality`. Keep body ≤ 2 short paragraphs.
- Verify Claude Code facts against the official docs (code.claude.com/docs) before writing a card; features change.
- Phaser 4 API is close to Phaser 3; if an example from a v3 tutorial fails, check the v3→v4 migration guide in `node_modules/phaser/changelog/v4/`.
