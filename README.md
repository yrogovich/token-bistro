# Token Bistro

Kitchen game that teaches how to work with Claude: prompts, context window, `/clear` & `/compact`, CLAUDE.md, skills, subagents.
Overcooked-style running around, tycoon-style upgrades, pixel art.

Unofficial fan project, not affiliated with Anthropic.

## Run

```bash
npm install
npm run dev
```

Open the URL Vite prints. WASD to move, E to act, Esc for the menu.

## Project layout

```
content/        levels (JSON) and revelation cards (Markdown) — the course content
src/rules/      pure game rules, unit tested
src/game/       Phaser 4 scenes
src/ui/         DOM overlay (menu, shop, encyclopedia, cards)
src/content/    loaders + Zod schemas
src/save/       localStorage progress
tests/          Vitest
tools/          sprite sheet builder
docs/           design documents
```

See `CLAUDE.md` for the metaphor, principles and architecture rules.
