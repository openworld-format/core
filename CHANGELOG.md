# Changelog

## 0.17.0 — 2026-12-27

- `upgrade(world, { levelName? })`, a new export of `openworld-core`: brings a world of an older version to `FORMAT_VERSION` ("0.19") and gives `{ world, notes, story }`. It is the editor's migration, moved here so that the editor, the converter and hosts share one. Pure (the input is not changed); the steps are 0.4 (a door, gate or trapdoor without `closure` is written `open`), 0.5 (a `_` key of `legend` or `terrain` gets another character), 0.6 (stairs against a wall are named in a note), 0.7 (the story is taken out and returned as `story`), 0.8 (levels inferred from stairs, named by `levelName`), 0.10 (`bounded: false` written `true`) and 0.11 (notes on places that are now difficult ground, or need swimming or wading), 0.12 (a note naming passages that a written compass direction now puts on a side), 0.18 (a note naming captured mobs that carry loot) and, from before 0.8, a note naming places no passage reaches (an error since 0.8). 0.13 to 0.19 need no other rewrite. Each note is `{ code, args, text }`, with `text` the English sentence; codes `version`, `closure-open`, `glyph-renamed`, `stairs-in-floor`, `story-out`, `levels-inferred`, `bounded-written`, `ground-moves`, `ground-swim`, `ground-wade`, `ground-impassable`, `direction-picks-side`, `captured-loot` and `unreachable`. A world already current comes back as a copy with no notes. Ids never change and unknown fields are kept.
- Tests: the fixtures (schemas, Brackenford, Morgan's Fort, the play example) are those of the spec's 0.19; the 0.18 Brackenford is kept as `brackenford-0.18.owf.gz` for the 0.3 play. `ajv` is a dev dependency, to check upgraded worlds against the 0.19 schema.

## 0.16.0 — 2026-12-27

For OWF 0.19 and PLAY 0.4.0.

- `FORMAT_VERSION` is "0.19" and `PLAY_VERSION` "0.4"; the copy's version is the later of the world's and 0.19. Plays of 0.1 to 0.3 are still read exactly as before.
- Light by day and by night (SPEC §7.8): `readWorld(...).lightHalves(id)` gives `{ day, night }`, each half inherited on its own from the nearest location that gives it (`daylight` is `{ day: bright, night: dark }`). `lightOf(id)` is as before for plain values and `daylight`, and `{ day, night }` when the nearest place that says anything uses the object form. `lightOnMap` and `lightOf` of `openworld-core/play` use the half of the party's time of day; the result of `lightOnMap` has `atPlace(id)`. A reader also has `lightOwn(id, day)` and `lightReach(light)`.
- `checkStructure(world, error?, warn?)`, a new export of `openworld-core`: rules 26 to 29 of §15.2 and warning 11 of §15.3 (the structure of 0.19 under an older version, ids and types of conditions, effects, triggers and targets, attributes that fit, `fail` next to a `check`, targets in the place, unique action names; an effect that can never apply). Gives `{ errors, warnings }` and calls `error(message)` and `warn(message)` when given, as the validator's `lint` does.
- `holds(cond, game, party, host)`, `why(...)`, `lightAt(game, party, host)` and `canSee(game, party, host)`, new exports of `openworld-core/play`: conditions (§10.12) with what the format leaves to the host (`canSee`, `carried`, `night`) and the fallback of PLAY §8.4. `why` gives a structured reason.
- `start(game, happening, { chain, host })` and `next(state, answer, { host })`, new exports of `openworld-core/play`: a pausable runner for PLAY §6.6, pure, with a JSON state. It gives `{ ask }`, `{ write, shows, rolled }`, `{ void }` or `{ done }`, a FIFO queue per chain, all-or-nothing branches, effects that change nothing skipped and impossible ones voiding the branch, `when` triggers on written actions, `enter`, `blocked` and `clock`, and `cause` on the actions it writes. A replay runs no reaction.
- `view(game, party, { rename, darkvision, carried, canSee, night })`: new optional host inputs; the text of a place is the one its `variants` give for the party; a light `{ day?, night? }` is shown as the level of the party's time; the structure a program runs (`on`, `variants`, `actions`, `knows`, `may`, `when`, `if`, `check`, `then`, `fail`) is never sent. A loot with no parent is not shown. The text of a side with `variants` is resolved and sent as its `description`.
- PLAY 0.4.0 actions: `cause` on any action (checked, never read); `add-character` takes `ext`; `remove` takes a loot (it loses its `parent`, leaves every `held`, keeps `taken` until a `place`; a gone loot gives no light); parties have `held` and `first` (`split` copies `first`, `held` stays with the party that keeps the id; `join` merges both); `split-group` of a taken loot gives the part `taken` and the held of whoever holds the group; `take` moves a loot from the `held` of the party that held it. `characteristics` and `set-characteristics` are still read and kept on the character, and nothing reads them (the pace comes with `travel`, darkvision and lights from the host). `set-characteristics` now keeps `ext`.
- An unstated light is at least the carried level in `light`, `can_see` and `lightAt` (never raised only when drawn). A `place` effect of a taken or held loot is never skipped. The `written` actions of a choice are applied by the runner (`game` is the game before them), each with its own `before`. `replay` refuses a play newer than `PLAY_VERSION`, as `moveLog` does.
- The player-view tests decide the new attributes of the 0.19 schema (all are never sent) and the generated worlds carry a marker in each.

## 0.15.0 — 2026-12-25

For OWF 0.18 and PLAY 0.3.0.

- `PLAY_VERSION` is "0.3"; plays of 0.1 and 0.2 are still read.
- New action `forget` (PLAY §6.5; 35 actions in `ACTION_NAMES`): `{ do: "forget", party, target, side? }` takes the id (or `<passage>:<side>`) out of the party's `visited`, `found`, `seen` and `given`. It removes only that id, never changes the game's copy and does not touch another party. It does not apply (`precondition`) when the party knows none of it or when `target` is its current place; `side` on something that is not a passage is `wrong-type`. `view` follows: a forgotten place or clue no longer shows.
- `moveLog(play, world, { sha256 | bytes, allowTitleChange, validateObject })`, a new export of `openworld-core/play` (PLAY §3.1): moves a play to another file of the world, replaying without stopping; leaves out the actions that do not apply (and those that depended on them) and reports them as `dropped`, `[{ index, action, code, message }]` (`index` in the old log). Gives `{ play, dropped }`, with the new `world` header, `characters` and `start`; `{ play: null, dropped: [], error }` when the move is refused (a different title without `allowTitleChange`, no hash, not a play file or a version it does not read). The input is not changed.
- `convertOldState`: `<id>:shown` = `true` on a clue or a location becomes `see` (PLAY §10); every other `shown` key (another type, or `false`) is not converted and is reported in `left` with its reason.
- A character who left (`remove-character`) comes back under a new id (PLAY §3.2): the old id stays taken (`exists`). No code change; covered by a test.

## 0.14.0 — 2026-12-25

For OWF 0.18 and PLAY 0.2.0.

- `FORMAT_VERSION` is "0.18" and `PLAY_VERSION` "0.2"; a copy's version is raised to 0.18. A play of 0.1 is still read.
- `defeated(o)`, exported from `openworld-core` and `openworld-core/play`: a mob or npc is defeated when `alive` is `false`, `conscious` is `false` or `captured` is `true` (SPEC §10.1; derived, never written). `view` uses it where it used `alive: false`: what a defeated mob carries is reachable once the party has found it or when it is not hidden, and never while the creature is only living and awake.
- `view`: a defeated creature stays where it is, with its state: `alive: false`, `conscious: false`, `captured: true`, and its `attitude`. The old `playerView` is unchanged; `conscious` is decided "never" for it.
- `add-character` takes `party`: the character joins that party at once (error code `party` when it is not formed or has ended).
- `remove-character`: the character leaves its party and the game; when it was the party's last, the party ends, as in a `join`. The game has a new list `left` (ids of characters that left); such an id can no longer be named or reused, nor can that of a party that ended (`ended`).
- `knock-out` and `wake` set `conscious`, with the preconditions of `kill` and `revive`. 34 actions in all (`ACTION_NAMES`).

## 0.13.0 — 2026-12-25

For OWF 0.17 and PLAY 0.1.0.

- Format 0.17 in `readWorld`: `day` (`{ dawn, dusk, dawnMinutes, duskMinutes }`, defaults 06:00 and 18:00, also `dayOf(doc)`), `game` (the `game` of a game's copy or null), and `atLarge`, the mobs and npcs with no `parent` (only in a game's copy: not a root, not drawn, listed for the GM); `atLarge(world)` takes a parsed world or a reader. New exports `FORMAT_VERSION`, `dayOf`, `atLarge`, `minutesOf`, `timeText`. `readWorld(...).placesIn(id)` is now returned too. Older worlds read as before.
- **`openworld-core/play`** (a new entry in `exports`; the main entry is unchanged): PLAY.md 0.1.0. `replay(world, play, { sha256, validateObject })`, `apply(game, action)` (`{ game, follows }` or `{ error }`, a `PlayError` with `code`, `reason`; nothing is ever changed), all 31 actions with the errors PLAY.md lists and templates resolved in `split-group`, `add` and `encounter`; `journey(game, { party, to, travel })` (the rolls before the dice); `route`, `routeResult`, `timeOfDay`, `isNight`; `lightOf(game, party, carried, { map, level })`; `view(game, party, { rename })` (the player view of a party, PLAY §9); `convertOldState(world, state, { sha256 | bytes, here })` (PLAY §10); `worldHash(bytes)` (SHA-256 in plain JavaScript, synchronous, the same in browsers and Node); `atLarge`, `dayOf`, `PLAY_VERSION`, `ACTION_NAMES`, `PlayError`. See the README.
- `lightOnMap(map, level, state)` accepts `state.carried`, a list of `{ place, source?, bright?, dim?, unit? }`: lights a party carries, each a source at the middle cell of `place`. The old state of Appendix A (`flags`, `day`) works as before.
- Review fixes: in `view`, that another party took a hidden loot reveals nothing to a party that has not found it (a hidden clue in `seen` is shown); `split-group` with `away` on a loot, and `close` or `lock` on an `opening`, do not apply; `find` without `side` is allowed for a passage that is itself `hidden` (the converter writes it for `<passage>:found`); `add` checks the structure of the object (type, id, parent, the lists and attributes each type needs) even without `validateObject`, which remains the full schema check; `convertOldState` works without the world's hash (the play then has no `world.sha256` until the host adds it).
- `go` with `travel` adds to `visited` every place the route passes through, in order, then `to`.
- A game's copy of a world older than 0.17 writes the defaults that differ from 0.17's, so nothing changes meaning: a door's `closure: open` before 0.4, `bounded: true` for a `bounded: false` before 0.10. `unlock` on a passage that is not locked or barred changes nothing.
- The player view (`playerView`, `playersSee`) is unchanged for the old state. The attributes of 0.17 are decided for it: none goes out (`alive`, `attitude`, `captured`, `taken`, `happened`, `used`, `day`, `game`); `view` sends `alive: false` and `taken: true`.

## 0.12.0 — 2026-12-22

For OWF 0.16.

- Several things in one cell (SPEC §8.2, §8.7): a `legend` value may be a list of ids. `DMShape.legendIds(value)` gives the ids of a legend value (a string gives one, a list its ids), `DMShape.idsAt(legend, glyph)` the ids in the cells of a character, and `DMShape.cellsOfId(shape, legend, id)` the cells of an id. `DMShape.glyphFor(legend, id)` now also finds the character whose list holds `id`; for single ids nothing changes. An id may also be named under several keys when one of them is a list (a pit `P: pit` across three cells and `X: [pit, door]` in the cell it shares with a door): `DMShape.glyphsFor(legend, id)` gives all its characters (`[]` for none), `cellsOfId` the cells of all of them, and `glyphFor` the first one, for existing callers. Sides of passages (`direction`, `derive`, `wallEdge`, exits), routes, light sources and `playerView` use them, so each passage of a shared cell finds its side on its own. `playerView` keeps the ids of a list that go out (one id is written as an id, none drops the mark); when a list is left with one id that another key already names as an id, its cells are drawn with that key and the list's key goes, so no two keys name one id (rule 7).

## 0.11.0 — 2026-12-21

No change to the format.

- `playerView(doc, state, { here, rename })`: what the players may see of a world, and the play state cut the same way, `{ world, state, here }`. Built by allowlist, pure and deterministic; places the party has not visited, secrets not yet found, creatures' statistics, notes, checks and everything unknown leave no trace. Passages to unknown places end in one opaque stand-in per side, `{ id, type: "location", parent, unknown: true }`, which `readWorld` accepts: `isUnknown(id)` tells it, and `placesIn`, so entry rooms and `arrive`, skip it. See the README.
- `playerView` sends no word of a passage's author (name, description, side label and description, `length`; `nature` only from the spec's list), and no name or description of a mob. Of a description it sends only the `[!read]` callouts, or the text without callouts when there are none: `readAloud(text)`.
- Play state `<id>:shown` (the DM's own word on a thing): `false` keeps it out with what is in it, `true` sends it as an ordinary one though `hidden`, `presence`, its container or its type would keep it out. Not in the players' state.
- `playersSee(doc, state, options)`: the authored ids that go out, for the DM's screen, from the same code as `playerView`.
- Review fixes: an end of a passage counts as known only when its place is known and its side there is visible or found (a secret door seen from one room is a stand-in at the other, with no mark on that plan); things on a passage and what an event summons are sent only as the README says; removed marks take the ground around them instead of `.`; every string loses its DM callouts (also `kinds[].description`); `readAloud` takes out lazy continuations and callouts in list items; a clue with no known target has no `targets`; the Markdown processing is linear; `playersSee` takes `assume` and gives `blocked`.
- Loops of parents (groups, places, events, things, passages that contain each other) no longer hang `mapOf`, `groundOf`, `placedOn`, routes, light or `playerView`; a removed `_` mark in a world before 0.5 is replaced; clue content, document text and kind descriptions keep `[!read]` callouts; the ground under many removed marks is worked out in linear time; `rename` is called only for what goes out.
- `placesPassed(routeResult)`: the location ids a journey's route went through.
- Both are exported by `openworld-core`.

## 0.10.0 — 2026-12-21

For OWF 0.15.

- Encounters on a journey (SPEC §10.8 `travel`, §13.11, informative). `readWorld(…).travelTable(id)` gives the table with `travel` that counts in a place (its own, else its group's, else the nearest above; the first in the order of `objects` when a place has several), or null. Worlds that declare a version before 0.15 have none.
- `encounterRolls(route, { hoursADay, leftover })` lists the rolls a journey makes, with no dice: `{ rolls, leftover, hours, capped, total }`. Each roll is `{ table, step, cell, location, hour }`: `step` is the index in `route.cells` of the cell entered, `hour` the time since the start at which the progress reaches the whole number inside that step. `leftover` is the progress left at the end (0 ≤ leftover < 1; a bad one passed in counts as 0), `hours` the length of the journey. It gives null where the time is unknown (no `grid`, no pace, a pace that does not convert) or `hoursADay` is not above 0. At most 1,000 rolls are listed (`MAX_ENCOUNTER_ROLLS`): `capped` says some were left out and `total` how many there are (counted, not walked, and at most `Number.MAX_SAFE_INTEGER`); the leftover is right all the same.
- `rollTable(table, { random, used })` makes one roll: the chance, then the table, `{ chance: { roll, on, of } | null, happens, roll, entry, index, reason }`. `random` is a function like `Math.random`, required (no default). `used` holds the indexes of the entries already used, for `sequence` mode, and is not changed. `reason` says why nothing happens: `chance`, `none` (no range holds the result), `used` or `table` (malformed). A malformed table does not throw.
- `parseChance("1 in 6")` gives `{ on: 1, of: 6 }`, null for a chance that is malformed or has n above m. `rollsAlong(route, options, tableOf)` is `encounterRolls` with the tables given by a function. All are also exported by `openworld-core`, with `MAX_ENCOUNTER_ROLLS`.
- Routes: each of `route.cells` now has `cost` (what entering it costs, in cells; 0 for the start) and `days` (the time it takes, not rounded; null when the time is unknown). Additive.
- Light (SPEC §7.8, §10.11, §13.12, informative). `lightOf(id)` gives the `light` a place says, `bright`, `dim`, `dark` or `daylight`, from the nearest place above that says one (a group's part through its group), or null when it is unstated.
- `lightSource(id)` gives `{ source, bright, dim, unit, lit, fixed }` for a fixture or loot with a `light`, or null. The usual reaches of the `source` are applied, and both reaches come back in `unit` (the unit written, `ft` without one: the usual reaches are in feet and are converted, so `{ source: torch, bright: 10, unit: m }` is 10 m bright and 12.192 m dim). A `dim` below `bright` is taken as `bright`; what is malformed does not throw.
- `lightOnMap(map, level, { day, flags })` gives how lit each cell of an assembled level is (`dark`, `dim`, `bright`, or null where the world says nothing), from the burning sources and the state of play: `flags` is the play state of Appendix A (`<passage>:open`, `<passage>:<a|b>:found`, `<id>:lit`, `<id>:done`), as a plain object or a function; `day` makes `daylight` bright (true) or dark (false). The line of light is the one of §13.12, shifted copies included, on square and hex plans, through passages as §13.10 finds them. The result is `{ map, level, spreads, cells: [{ x, y, id, own, light }], sources, truncated, skipped, work, at(x, y) }`. The work is counted (`work`: buckets looked at, cells tried, sides tried) and bounded at `MAX_LIGHT_WORK` (3,000,000, under 100 ms). Every drawn cell of a source is a source of its own (§13.12) and counts whole or not at all: a cell may spend what is left of the bound, but not more than three quarters of it, and one that would is given up while the next ones go on. The drawn cells with the smallest reach are spread first (ties in the order of the objects), so that large sources too dear to spread do not starve the small ones; `sources` keeps the order of the objects, and the result is the same in any order when nothing is left out. `sources[].cells` lists only the cells that were spread, `truncated` is true when any cell was left out, and `skipped` counts the drawn cells left out (not objects). An undrawn source of a group is at the middle cell of its parts' cells, on the first level (in the order `levels` declares) that has a part; a source drawn on the map's own shape lights from its cell even where a child placed on the map covers it; a hidden passage lets light through once found from either end or once a hidden side is revealed. What does not depend on the state of play is cached, so redrawing after a door or a lamp changes takes a millisecond or so.
- Routes: the assembled level of §13.6 is now built for square plans as well as hex ones (route functions still answer only for hex maps), and shares its passage logic with light.

## 0.9.0 — 2026-12-21

For OWF 0.14.

- Routes (SPEC §13.10, informative): `readWorld(…).route(from, to, traveller)` gives the quickest way between two places of a hex map, `{ map, level, from, to, cells, steps, cost, distance, days }`, or `null`. `traveller` is `{ pace: { size, unit }, slow, swim }`: the pace is optional (without it `days` is null), `slow` is 2 and `swim` false when not given. `cells` run from start to end with `x`, `y` as the map writes them, the `id` of the location holding each, and `shifted`, whether the cell's row is drawn shifted half a cell right (a shape whose first row is marked `>` draws its even rows shifted). A slow factor below 1 or not a number gives no route; a pace that is not above 0 is ignored. A passage with `up` or `down` as the direction of either side is never used.
- The map is the nearest one both ends have a cell on (going up from each through the places that hold it), on the first level, in the order `levels` declares, where both have a cell. The grid of that map measures the route.
- A place of several cells ends on its middle cell: of its cells the traveller can enter (`swim` ground only for one who swims), or of all of them when there is none, the one whose centre is nearest the mean of the centres, in one pass over the cells.
- `routeResult(from, to, traveller)` gives `{ route, reason }`, and `reason` says why there is none: `unknown`, `no-map`, `level` (both have cells on a map, never on one level; it wins over `no-cell`), `not-hex`, `no-cell`, `traveller`, `swim` (a swimmer would have a way) or `blocked`.
- `routePlaces(map, level, traveller)` lists the places of a map level that can be an end, with the cell a route by that traveller ends on: `[{ id, group, self, cells, x, y }]`.
- `routeMaps(place)` lists the maps the party can travel on from a place, nearest first: `[{ map, level, place }]`, for each level of a hex map on which the place has a cell and some other place has one.

## 0.8.0 — 2026-12-20

For OWF 0.14.

- Hex maps that join up with themselves (SPEC §8.10). `surface(spec)` reads a location's `surface`, a cylinder or a sphere of hexagons and 12 pentagons: which cells exist (`cell`), which one is across a side (`step`), where each is in space (`position`). `cellsOf(surface)` lists a sphere's cells, and `layOn(shape, origin, surface)` lays a shape on such a map.
- `readWorld(…).surfaceOf(id)`: the surface of a location's map, or null. Shapes, `neighbours`, `derive`, `direction`, `wallEdge` and `arrive` read across the joins; `compassOf(id, x, y, dir)` gives the compass direction of a side of a cell.

## 0.7.0 — 2026-12-16

- `DMShape.grid(hex, shifted)`: the geometry of a square or hex grid without a shape (cell centres and corners, the ends of a side, a cell's neighbour, and `cellAt(x, y)`, the cell a point is in). A parsed shape's geometry is this grid's, with its own shifted rows, and it has `cellAt` too. The editor and viewer share it.

## 0.6.0 — 2026-12-16

For OWF 0.12.

- Groups (SPEC §7.7): `isGroup(id)`, `groupOf(id)` (the group a part is in), `mapOf(id)` (the place whose map a location is drawn on: its parent, through groups) and `placedOn(id)` (the locations placed on a map, through its groups).
- `arrive(id, from)`: where the party is on arriving at a place. For a group, the part beside the place it comes from, else the part nearest it, else its entry.
- `groundOf(id)`: a location's ground, else its group's. `movesOn` uses it.
- `neighbours`, `levelIndex`, the placed rooms of a level and the check for passages across a shared edge go through groups: the parts of a map's groups are on that map.
- A site's `footprint` (SPEC §7.4) gives its cells on its parent's map.
- From 0.12 a passage with a written compass direction is drawn on that side of its cell, even when the side is not on the outside of the room (SPEC §8.7).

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
