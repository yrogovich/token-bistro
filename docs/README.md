# Design docs

- `kitchen-game-design.md` — design document v5 (concept, metaphor, stations, levels, timer, economy, visual style, success criteria).
- `level-2-scenario.md` — level 2 "Рецепты": the bistro, bigger dishes, recipe cards (skills), shifts and balance.
- `level-3-scenario.md` — level 3 "Су-шефы": the restaurant, banquets, the sous-chef (subagent), the exam shift and balance.
- `level-1-scenario.md` — level 1 "Заказ и стол": layout, cooking rules, frame-by-frame scenario, economy.
- `context/` — chat summaries exported from the Claude Project (handoff, chef, latest session with open decisions). Start with `context/README.md`.

Source of truth is the Claude Project "Ai interactive course as Overcooked"; these are synced copies.

## Design canvas

Visual source of truth: the design canvas "Уровень 1 — Заказ и стол", https://claude.ai/artifact/S119BxKFUK8TWK2AwdXkGw

Copies of its artboards are in `assets-src/design/` (`canvas.json` holds the board layout and titles):

| File | Board | Used by `npm run sprites` |
|---|---|---|
| `Main.dc.html` | Level 1 kitchen, "pain moment" | yes (background, window layer) |
| `Chef.dc.html` | Chef states for animation | yes |
| `Customers.dc.html` | Customers and their animations | yes |
| `Items.dc.html` | Dishes, stove, table items | yes |
| `Bistro.dc.html` | Level 2 kitchen (the pixel scene alone) | yes (background, window layer) |
| `Restaurant.dc.html` | Level 3 kitchen (the pixel scene alone) | yes (background, window layer with two openings) |
| `Shop.dc.html` | After the level: shop and revelation card | not yet (step 4) |
| `SousChefs.dc.html` | Sous-chefs (subagents) and animations | yes (Мастер на все руки → `sous-chef.png`) |
| `Storyboard.dc.html` | Level 1 frame-by-frame storyboard | reference only |

The `.dc.html` files reference the canvas runtime (`./support.js`), which is not copied; the sprite script strips that wrapper and renders the markup inside `<x-dc>` directly. When a board changes on the canvas, save its new source over the copy here.
