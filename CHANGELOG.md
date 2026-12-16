# Changelog

## 0.5.0 — 2026-12-16

For OWF 0.11.

- `kind(name)`: a kind of ground (SPEC §7.6), built in or declared in `world.kinds`, with its display name, how it moves (`open`, `difficult`, `wade`, `swim`, `impassable`), its colour, description and DM notes. A world's declaration changes a built-in kind key by key. Null for an unknown name.
- `kinds()`: every kind of the world, built-in ones first.
- `movesOn(id)`: how the party moves on a location's ground; `"open"` with no ground, or in a world older than 0.11.
- `MOVES` and `BUILTIN_KINDS` are exported.

## 0.4.0 — 2026-12-15

For OWF 0.10.

- `bounded(id)`: whether leaving a place takes a passage (SPEC §7.5). It is the place's own `bounded`, else its nearest ancestor's, else true, and always true in a world older than 0.10.
- `neighbours(id)`: the unbounded places placed beside an unbounded place on the same grid and level, which the party can walk into with no passage (SPEC §13.2). Each comes with the edges they share and their compass directions. A site on one cell counts as its cell.

## 0.3.1 — 2026-12-15

- **Reading a plan stays quick whatever its text.** A row with a very long run of spaces before its last cell made `parse` slow enough to freeze a page. It now takes time in proportion to the text. Plans read exactly as before.
- Releases install a fixed version of npm and run no package's install scripts.

## 0.3.0 — 2026-12-11

For OWF 0.9.

- A site on one cell (SPEC §7.4): `shapeOf` gives a location with a `site`, an `origin` and no `shape` a one-cell shape of its parent's grid kind; `isSiteMark` tells it. `across` settles a passage into a place within such a site by the edge it shares with the room.
- `entryOf(id)`: the room a party going to a place without a passage is put in (SPEC §7.2): its `entry`, else the inner end of its first entrance, else its first child, down to a place with no places inside.
- `waysInto(id, from)`: the passages joining `from` to a place or a place within it (SPEC §13.4).
- `DMShape.siteText(hex, y)`: the text of a one-cell shape.

## 0.2.0 — 2026-12-10

- **OpenWorld Format 0.8: levels.** `levels(P)` gives the levels of a place from the bottom up, with their rooms; a place without `levels` has one. `levelIndex(id)` says which level a room is on, and `vertical(passage, end)` whether a passage goes up or down from an end.
- `inferLevels(P)` groups the placed rooms of an older world into the levels its stairs imply, for editors that upgrade it.
- A corner door is settled by the room across only when both rooms are on the same level.

## 0.1.1 — 2026-12-09

- **The repository moved** to the [openworld-format](https://github.com/openworld-format) organisation on GitHub. The old address redirects. Nothing else changes.

## 0.1.0 — 2026-12-09

- First version, taken out of the reference viewer and linter: floor plans (`shape.js`, formerly `openworld-viewer/shape`), reading a world (`readWorld`: templates, ancestors, inheritance, exits, where a passage is drawn), and lifting a YAML folder (`liftFolder`). Follows OpenWorld Format 0.7.
