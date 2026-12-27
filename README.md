# openworld-core

Shared logic for the [OpenWorld Format](https://openworld.observer) (`.owf`): what every tool must compute the same way, so that a viewer, an editor and a validator read a world alike.

- **Floor plans** (SPEC §8): parsing text plans on square and hex grids, walls as borders, which edge a door is drawn in and the compass direction it gives.
- **Reading a world** (SPEC §11, §13): templates resolved, parents and ancestors, inherited attributes, exits of a place, passages leaving a place through its children, clues pointing to something.
- **Routes** (SPEC §13.10): the quickest way between two places of a hex map, for a traveller with a pace, a slow factor and a way to swim; its cells, distance and time.
- **YAML folders** (SPEC §14.3): lifting the files of a folder into one `.owf` world.

No dependencies, no DOM, no file system. It is used by the reference [viewer](https://github.com/openworld-format/viewer), [editor](https://github.com/openworld-format/editor) and [validator](https://github.com/openworld-format/validator).

## Install

```sh
npm install openworld-core
```

## Use

```js
import { readWorld, DMShape, liftFolder } from "openworld-core";

const w = readWorld(JSON.parse(text));          // an .owf document
w.get("common-room");                           // the object, its template resolved
w.ancestors("common-room");                     // [village, inn]
w.inherit("common-room", "grid");               // from the room, a parent, or the world
w.exits("common-room");                         // [{ passage, here, there, to, side, otherSide, crossable, direction }]
w.wallEdge(passage, "a");                       // the grid edge a passage is drawn in, or null in the floor
w.levels("inn");                                // [{ key, name, rooms }], from the bottom up (format 0.8)
w.entryOf("inn");                               // the room a party arriving without a passage is in (format 0.9)
w.waysInto("inn", "street");                    // [{ passage, end }]: the passages from the street into the inn
w.neighbours("street");                         // [{ id, edges, directions }]: open ground beside it, entered freely (format 0.10)
w.kind("forest");                               // { key, name, moves, color, description, notes, builtin, declared } (format 0.11)
w.movesOn("greywood");                          // "open" | "difficult" | "wade" | "swim" | "impassable": by its ground
w.mapOf("greywood-3");                          // the place whose map it is drawn on, through groups (format 0.12)
w.arrive("greywood", "road-8");                 // the part of a group the party is in, coming from a place
w.route("ash", "birch", { pace: { size: 24, unit: "mi" }, slow: 2, swim: false }); // the quickest way on a hex map: { map, level, from, to, cells, steps, cost, distance, days }, or null (SPEC §13.10)
w.routeResult("ash", "birch");                  // { route, reason }: why there is none, "swim", "blocked", "level", "no-map", …
w.routeMaps("ash");                             // [{ map, level, place }]: the maps the party can travel on from a place, nearest first
w.routePlaces("region", null, { swim });                      // the places of a map that can be an end: [{ id, group, self, cells, x, y }]
w.travelTable("road");                          // the encounter table with `travel` that counts in a place, or null (format 0.15, SPEC §13.11)
w.encounterRolls(route, { hoursADay: 8, leftover: 0 });  // { rolls: [{ table, step, cell, location, hour }], leftover, hours, capped, total }, or null if the time is unknown
w.rollTable(table, { random: Math.random, used: [] });   // one roll: { chance, happens, roll, entry, index, reason }; `random` is yours to choose
parseChance("1 in 6");                          // { on: 1, of: 6 }, or null
w.lightOf("hall");                              // "bright" | "dim" | "dark" | "daylight", or null when unstated (format 0.15, SPEC §7.8)
w.lightSource("brazier");                       // { source, bright, dim, unit, lit, fixed }, or null (SPEC §10.11)
w.lightOnMap("inn", "ground", { day: true, flags: { "door:open": true, "hearth:lit": false } }); // { cells: [{ x, y, id, own, light }], sources, spreads, truncated, skipped, work, at(x, y) } (SPEC §13.12); work is bounded at MAX_LIGHT_WORK, and the drawn cells of a source left out are counted in `skipped`
w.inferLevels("inn");                           // the levels an older world's up and down passages imply

w.surfaceOf("world")?.step(0, 4, "left");       // on a cylinder or a sphere, the cell across a side (format 0.14)
const plan = DMShape.parse("..D..\n.....");     // a text floor plan
DMShape.derive(plan, { D: "front-door" }, "front-door", "n"); // { gridDir: "up", direction: "n", reason: null }
DMShape.legendIds(["door", "trap"]);            // ["door", "trap"]: the ids of a legend value (a string gives one id; a list, format 0.16)
DMShape.idsAt({ X: ["door", "trap"] }, "X");    // ["door", "trap"]: the ids in the cells of a character
DMShape.glyphsFor({ P: "pit", X: ["pit", "door"] }, "pit"); // ["P", "X"]: every character that names an id (glyphFor gives the first)
DMShape.cellsOfId(plan, { D: "front-door" }, "front-door"); // [[2, 0]]: the cells of an id, of all its characters

const { world, problems } = liftFolder([{ path: "world.yaml", data }, …]); // parsed YAML files
```

`import "openworld-core/shape"` alone defines `globalThis.DMShape`; the same file also works as a classic `<script>`.

## Upgrading a world (`upgrade`)

```js
import { upgrade } from "openworld-core";

const { world, notes, story } = upgrade(oldWorld, { levelName: (i) => `Level ${i + 1}` });
// notes: [{ code: "closure-open", args: [3, "0.3"], text: "3 doors had no closure: ..." }, ...]
```

`upgrade(world, { levelName? })` brings a world of an older version up to `FORMAT_VERSION` ("0.19") by rewriting what the format changed, one step per version: 0.4 doors without `closure` are written `open`; 0.5 a legend or terrain key `_` (a road since 0.5) gets another character; 0.6 stairs against a wall are reported (they are only named: the plan is not redrawn); 0.7 the story (quests, nodes, what sits in them, where clues lead) is taken out and returned as `story`, or `null`; 0.8 rooms joined by stairs are put on `levels`, named with `levelName`; 0.10 `bounded: false` is written `true`, as it was read; 0.11 the places that are now difficult ground, or water to swim, are counted; 0.12 the passages that a written compass direction now puts on a side are named; 0.18 the captured mobs that carry loot are named. From before 0.8 the places no passage reaches are named too (an error since 0.8, a warning before). Versions 0.13 to 0.19 changed nothing else an older world has to be rewritten for.

It is pure: the world given is never changed, a new one is returned. The first note (`code: "version"`) says from which version it was written. A world already current comes back as a copy with no notes. Each note is `{ code, args, text }`: `text` is the English sentence with `args` filled in, and `code` with `args` let a tool say it in its own language. The codes are `version`, `closure-open`, `glyph-renamed`, `stairs-in-floor`, `story-out`, `levels-inferred`, `bounded-written`, `ground-moves`, `ground-swim`, `ground-wade`, `ground-impassable`, `direction-picks-side`, `captured-loot` and `unreachable`.

What it never does: it does not invent content (no description, name, shape or object is added), never changes an id, and keeps every field it does not know. It only rewrites what the format changed, so a tool can run it each time the format moves instead of converting an adventure again.

## What the players may see

`playerView(doc, state, { here, rename })` gives a new world holding only what the party knows, and the play state cut the same way: `{ world, state: { visited, flags, night }, here }`. `doc` is the world as `readWorld` takes it, `state` the play state of SPEC Appendix A, `here` the id of the party's place. It is the boundary a relay sends across, so it is built by allowlist (each type names the attributes that go out; anything else, today's or tomorrow's, stays out), is pure, and gives the same bytes for the same input. The inputs are not changed.

- `rename(id)` gives the id the players see (default: the same). It is called once for each id that goes out, and for the keys of the levels that go out, never for anything else, and must give one id per input. Use opaque ids when authored ones are descriptive.
- **Places**: the visited ones and `here` go out whole (name, description, conditions, light, ground, terrain, site, plan cleaned of what they do not know, legend, origin (so it tells how far the map reaches), level, footprint); their ancestors as bare containers (no description, no plan; a `dm-only` or `hidden` ancestor without its name). A place never visited leaves no trace.
- **Things** in a known place (what an event summons only after the event is `:done`, and then only if found, done or `:shown`, in the event's place) go out when visible, or found (`<id>:found`); `dm-only` never; an object with `presence` only once found; a thing inside another thing only once found or taken itself; npc: name and description; mob: no name and no description, only that it is there (a defeated mob, `:done`, is gone, and what it carried and was taken is in its place); loot: name, description, container, and `items` and `coins` once taken; document: once given; clue: once found or seen, with the targets they know (none left: no `targets`); trap: once found, triggered or disarmed, without effect or checks; fixture, service as the spec says. Events and encounter tables never.
- **Passages**: an **end counts as known** when its place is known and its side there is not hidden (or was found from either end, or revealed). A passage goes out when an end counts; an end that does not count is a stand-in exactly as if its place were unvisited, with no direction, and its mark on that place's plan goes. Things whose parent is a passage go out when both ends count, or when they are found, done or `:shown`. A removed mark on a plan becomes the ground around it (the kind most of the surrounding cells that go out are, if that is half of them or more, else `.`), never a bare `.` in water or on a road. A passage carries none of its author's words: no name, description, side label or description, `length`; `nature` only when it is one the spec lists (§9.4). An end that is not known is a **stand-in**, one for each side of each passage: `{ id, type: "location", parent: <the root>, unknown: true }`, with no name and no shape, an id made from the passage's new id and nothing of the place. `readWorld` reads it (`isUnknown(id)`; `placesIn` skips it, so entry rooms are never stand-ins); a viewer should not list it as a place. The known side's `direction` is written from the full map. `closure` is `open` or `closed` (locked and barred are closed; `<passage>:open` applies); no lock, key or flow.
- **Read-aloud** (§4.2): of a description, only the `[!read]` callouts (first level of quoting, any case, in order) when it has some; otherwise the whole text; callouts of any other kind are always taken out, and when in doubt (a lazy continuation line, a callout inside another quote) more is taken out. `readAloud(text)` does it.
- **`<id>:shown`**, the DM's own word on a npc, mob, loot, document, clue, trap, fixture or service (a boolean): `false` keeps it out, and with it everything inside it, whatever else is true; `true` sends it though `presence`, `hidden`, being inside another thing or its type (a document not given, a clue not found, a trap not found) would keep it out, as an ordinary one would be sent. Its holder must be known, `dm-only` is never overridden, a defeated mob stays gone, and what `:done` unlocks (a loot's items, a document's text) stays locked. Never for events, tables or passages. The players' state does not carry it, and what it keeps out cannot be told from what does not exist.
- **State**: `visited` (known places, `here` included), `night`, and of the sent things only `:found`, `:done`, `:disarmed`, `:lit` and, for passages, `:open`.
- **Markdown**: a link or `[[wiki link]]` whose target is an id (`#id`, `id`, `owf:id`, `#place/thing`) becomes its plain words when the id is not sent, and is renamed when it is. A link with nested brackets, or one broken over lines, is not recognised and keeps its raw id.

`playersSee(doc, state, { here, assume })` gives the authored ids that go out, by the same code, for the DM's screen: `{ places, visited, passages, things, ids, blocked }`, each a Set (no renaming; stand-ins have no authored id). `assume` is a list of place ids treated as visited, so that the DM can prepare a room before the party enters (only here: `playerView` ignores it). `blocked` holds the things no box of the DM's can show whatever it says: `dm-only`, a defeated mob, and what is inside something the players do not know (its holder is not known, or sits in a passage or event they cannot place). Markdown is processed in linear time.

`placesPassed(routeResult)` lists the location ids a journey's route went through, once each, in order, for a viewer to mark as visited.

Every string that goes out (names, conditions, hours, offers, form, container, level names, kinds' descriptions) loses its DM callouts; only a clue's content, a document's text and a kind's description keep their `[!read]` callouts. What players can infer: `origin` goes out unchanged, so it tells how far the map reaches; the number and direction of the visible doors, that something was hidden (it turns up as found), that a mob was defeated (it is gone).

What no function can know: names and descriptions say what their authors wrote. A name such as "Secret vault" on something that goes out, or a description that tells where a door leads, goes out as written.

## Format versions

This package follows OpenWorld Format 0.19. Rules that changed between format versions (stairs against a wall, from 0.6; levels, from 0.8; sites on one cell, from 0.9; unbounded places, from 0.10; kinds of ground, from 0.11; groups, footprints and passages on an inner side, from 0.12; maps that are cylinders or spheres, from 0.14; encounters on a journey and light, from 0.15) follow the version the world declares.

## License

MIT

## Play (`openworld-core/play`)

PLAY.md 0.4.0 for OWF 0.19: a game is `{ world, characters, parties, ended, applied, start }`, the game's copy (SPEC §5.3) with the characters and parties that derive from a log.

```js
import { replay, apply, journey, view, lightOf, convertOldState, moveLog, worldHash } from "openworld-core/play";

const game = replay(world, play, { sha256: worldHash(bytes) }); // game.error: { index, code, reason } at the first action that does not apply
const r = apply(game, { do: "open", party: "company", passage: "door" }); // { game, follows } or { error }
const plan = journey(game, { party: "company", to: "end", travel: { pace: { size: 24, unit: "mi" }, day: 8, slow: 2 } });
// plan.rolls: [{ table, mode, location, step, hour, chance: { on, of } | null, die: sides | null }]; roll them, write `go` with `rolls`
const seen = view(game, "company", { rename }); // { world, here, visited, night, party }: what that party's players may see
const lit = lightOf(game, "company", [{ source: "torch" }]); // lightOnMap for that party
const moved = moveLog(play, newWorld, { bytes: newBytes, allowTitleChange: false }); // { play, dropped } (PLAY §3.1), or { play: null, error }
```

`apply` and `replay` never change what they are given. `view` is built by the same allowlist as `playerView`; a defeated mob stays (with `alive: false`), a mob or npc with no parent and what sits in it do not. `lightOnMap` also takes `state.carried`.

A game also has `left`, the ids of characters that left (`remove-character`). `defeated(o)` tells whether a mob or npc is dead, unconscious or captured.

`forget` (PLAY §6.5) takes an id (or `<passage>:<side>`) out of the party's `visited`, `found`, `seen` and `given`, only that id and only for that party, and never changes the game's copy. It does not apply (`precondition`) when the party knows none of it or when `target` is its current place; with `side`, `target` must be a passage. The view of the party follows.

`moveLog(play, world, { sha256 | bytes, allowTitleChange, validateObject })` moves a play to another file of the world (PLAY §3.1, for a host, when the GM asks). It replays the log on the new world without stopping: an action that does not apply is left out, and so are those that depended on it. It gives `{ play, dropped }`: the new play (the header of the new world, its `characters`, `start` and the actions that applied) and `dropped`, `[{ index, action, code, message }]` with `index` from 0 in the old log (`null` for a character of `characters` that cannot be added). A different title is refused unless `allowTitleChange` is true, and so is a file with no hash (`play` is then null and `error` says why). The host shows `dropped` to the GM. The input is never changed.

`convertOldState` converts `<id>:shown: true` of a clue or a location into `see`; any other `shown` key is reported in `left`.

### Running a world with no DM (OWF 0.19, PLAY 0.4.0)

```js
import { holds, why, start, next, view } from "openworld-core/play";
import { checkStructure } from "openworld-core";

const host = { canSee: (party, place) => true, carried: (party) => [{ source: "torch" }], night: false }; // all optional
holds({ object: "ogre", alive: false }, game, "company", host); // SPEC §10.12; false without a party for what needs one
why({ all: [{ has: "iron-key" }, { can_see: true }] }, game, "company", host); // null, or why not: { all: [{ has, missing }, { can_see: false }] }

let r = start(game, { choice: { party: "company", object: "lever", action: "Pull the lever" } }, { chain: "c1", host });
// r is { state, ask } | { state, write, shows, rolled } | { state, void } | { state, done: true } | { state, error }
while (!r.done) {
  if (r.ask?.check) r = next(r.state, await asked(r.ask), { host }); // true or false: the check was passed or failed
  else if (r.ask?.roll) r = next(r.state, { chance: 3, die: 5 }, { host }); // the dice of a `roll` effect
  else { log.push(...r.write); show(r.shows); r = next(r.state, undefined, { host }); } // r.void: tell the DM or the author
}
const players = view(game, "company", { darkvision: () => true, carried: () => [], canSee: undefined }); // variants resolved for the party
const { errors, warnings } = checkStructure(world); // SPEC §15.2 rules 26 to 29, §15.3 warning 11 (or checkStructure(world, error, warn))
```

- `holds(cond, game, party, host)` and `why(...)` (conditions, SPEC §10.12). `host` is what the format leaves to the host: `canSee(party, place)` (the host's word), `carried(party)` (a list of `{ source?, bright?, dim?, unit? }`, a level `dim` or `bright`, or `true`), `night`. Without them: the fallback of PLAY §8.4 (the light at the place is `dim` or `bright`, the lights carried counted). A place whose light is unstated matches no `light` and does not pass the `can_see` fallback, unless the party carries a light: then it is at least the carried level (it is never raised only when drawn on a plan). `why` gives `{ object, attribute, wanted, actual }`, `{ has, missing }`, `{ known, unknown }`, `{ first_visit, first: false }`, `{ at, place }`, `{ light, actual }`, `{ can_see: actual }`, `{ night: actual }`, `{ all: [...] }`, `{ any: [...] }`, `{ not: cond }`, `{ party: false, ... }`, `{ invalid }`. `lightAt` and `canSee` are exported too.
- `start(game, happening, { chain, host })` and `next(state, answer, { host })` run the reactions of PLAY §6.6, pure, the state JSON (a chain paused on a check resumes from `JSON.parse`). The game must already hold the happening. A happening is `{ action, before? }` (an action just written; `before` is `{ place, clock }` of its party, needed for `go` and `wait`), `{ blocked: { party, passage } }`, or `{ choice: { party, on, target?, place? } }` for `search`, `listen`, `rest`, `look`, `{ choice: { party, object, action } }` for a fixture action, `{ choice: { party, object, may } }` for an npc, with `written` the actions the host wrote first (the `wait` and `find`s of a search): then `game` is the game before them, the runner applies them in order and takes each one's `before` itself. They are not in `write`: the host appends them to the log itself, before the actions of `write`, with no `cause` (no reaction wrote them). It keeps one FIFO queue per chain, runs no reaction twice, skips effects that change nothing and voids a branch with an impossible one (the table of §6.6). It does not try a locked passage, search or disarm (the host does, then raises `blocked` or writes the actions). The actions in `write` carry `cause: { chain, by }`; the game in `state.game` has them applied.
- `view(game, party, { rename, darkvision, carried, canSee, night })`: the text of a place is the one its `variants` give for the party, `light` as `{ day?, night? }` is the level for the party's time, the text of a side of a passage that has `variants` is resolved too (as its `description`; a side with no `variants` still sends none); the structure a program runs is never in it. `darkvision` is a function of the party, a distance or `true`: a character sees in the dark (distances are not measured).
- `readWorld(...).lightHalves(id)` is `{ day, night }` (each `bright`, `dim`, `dark` or null); `lightOf(id)` still gives `bright`, `dim`, `dark`, `daylight` or null, and `{ day, night }` when the nearest place that says anything uses the object form. `lightOnMap` takes the half of `state.day`; its result has `atPlace(id)`.
- Characters are `{ id, name, ext? }`; `characteristics` and `set-characteristics` are still read and kept on the character, and no computation reads them. `cause` is accepted on every action and never read. A party has `held` and `first` (`split` copies `first`; `held` stays with the party that keeps the id). A play newer than `PLAY_VERSION` is refused by `replay`, as by `moveLog`. `remove` takes a loot: it has no `parent` in the copy, is in no `held` and gives no light.

