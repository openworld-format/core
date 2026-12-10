# Changelog

## 0.2.0 — 2026-12-10

- **OpenWorld Format 0.8: levels.** `levels(P)` gives the levels of a place from the bottom up, with their rooms; a place without `levels` has one. `levelIndex(id)` says which level a room is on, and `vertical(passage, end)` whether a passage goes up or down from an end.
- `inferLevels(P)` groups the placed rooms of an older world into the levels its stairs imply, for editors that upgrade it.
- A corner door is settled by the room across only when both rooms are on the same level.

## 0.1.1 — 2026-12-09

- **The repository moved** to the [openworld-format](https://github.com/openworld-format) organisation on GitHub. The old address redirects. Nothing else changes.

## 0.1.0 — 2026-12-09

- First version, taken out of the reference viewer and linter: floor plans (`shape.js`, formerly `openworld-viewer/shape`), reading a world (`readWorld`: templates, ancestors, inheritance, exits, where a passage is drawn), and lifting a YAML folder (`liftFolder`). Follows OpenWorld Format 0.7.
