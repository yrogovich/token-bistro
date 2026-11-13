# Context from the Claude Project

Notes exported from the Claude Project chats ("Ai interactive course as Overcooked") so work can continue in Claude Code. Copied as written (Russian). They are snapshots: where one disagrees with `CLAUDE.md`, `docs/kitchen-game-design.md` or `docs/level-1-scenario.md`, those win.

| File | What it is | Oldest → newest |
|---|---|---|
| `project-summary.md` | Concept summary: idea, decisions, metaphor table, stations, success criteria for the prototype, sources | 1 |
| `chef-summary.md` | The main character: approved chef reference, three-quarter view, animations to make | 2 |
| `handoff.md` | Level 1 design-session handoff: layout, customers, economy, sprite sizes, artboard list, tech plan | 3 |
| `session-summary.md` | **Latest.** Steps 1–2 built in code; Yaro's "readability" feedback; proposed fixes and open decisions | 4 |

## Current state (2026-11-13, after the Claude Code session)

Level 1 is playable end to end: patience and tips, failed shift, shop with broom and note, revelation cards, the tools usable in the kitchen, idle hint markers. Details: `docs/level-1-scenario.md` §8. The three questions below are still open; they concern the "readability" redesign (cutting board, plates, trash states), which was not started.

## State before that (from `session-summary.md`)

Waiting on Yaro's answers before the next step:

1. Cutting board on the table (scraps go into a free cell) — or a separate station with another source of clutter?
2. Plates as an extra trip per dish (plate rack replaces the sink) — yes/no?
3. Canvas review first, then code — ok?

## Already superseded

- `handoff.md` says Phaser 3 — the project uses **Phaser 4** (see `CLAUDE.md`).
- `handoff.md` mentions `level-1.xlsx` and the generator scripts `gen_*.py`; neither is in the repo. Balance numbers live in `content/levels/level-1.json`.
- `chef-summary.md` points out that open question 12.5 in `kitchen-game-design.md` still says "16 or 32 px" cells; level 1 uses 40 px. Not yet fixed in the design doc.
