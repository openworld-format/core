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

const { world, problems } = liftFolder([{ path: "world.yaml", data }, …]); // parsed YAML files
```

`import "openworld-core/shape"` alone defines `globalThis.DMShape`; the same file also works as a classic `<script>`.

## Format versions

This package follows OpenWorld Format 0.15. Rules that changed between format versions (stairs against a wall, from 0.6; levels, from 0.8; sites on one cell, from 0.9; unbounded places, from 0.10; kinds of ground, from 0.11; groups, footprints and passages on an inner side, from 0.12; maps that are cylinders or spheres, from 0.14; encounters on a journey and light, from 0.15) follow the version the world declares.

## License

MIT
