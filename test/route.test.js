// Measuring a route on a hex map (SPEC §13.10): small worlds, with the answers worked out by hand.
import test from "node:test";
import assert from "node:assert/strict";
import { readWorld, surface, DMShape } from "../src/index.js";

const world = (objects, { grid = { size: 6, unit: "mi" }, kinds, version = "0.14", map = {} } = {}) => readWorld({
  format: "openworld", version, world: { title: "t", ...(grid ? { grid } : {}), ...(kinds ? { kinds } : {}) },
  objects: [{ id: "m", type: "location", bounded: false, ...map }, ...objects.map((o) => ({ type: "location", parent: "m", ...o }))],
});
const site = (id, x, y, extra = {}) => ({ id, site: "village", origin: { x, y }, ...extra });
const xy = (r) => r.cells.map((c) => [c.x, c.y]);
// a hex shape that holds no map's cells but says the map is hex, for worlds of sites alone
const pad = { id: "pad", origin: { x: 20, y: 0 }, shape: ".\n>" };
const TRAVELLER = { pace: { size: 24, unit: "mi" } };

// SPEC §13.10's example: Ash and Birch, a forest between them, grassland below
const valley = (extra = []) => [
  site("ash", 0, 0), site("birch", 3, 0),
  { id: "forest", origin: { x: 1, y: 0 }, shape: "..\n>", ground: "forest" },
  { id: "grass", origin: { x: 0, y: 1 }, shape: ">...", ground: "grassland" },
  ...extra,
];

test("the example of §13.10: round the forest, or through it", () => {
  const w = world(valley());
  const round = w.route("ash", "birch", { ...TRAVELLER, slow: 2 });
  assert.deepEqual(xy(round), [[0, 0], [0, 1], [1, 1], [2, 1], [3, 0]]);
  assert.deepEqual(round.cells.map((c) => c.id), ["ash", "grass", "grass", "grass", "birch"]);
  assert.equal(round.steps, 4);
  assert.equal(round.cost, 4);
  assert.deepEqual(round.distance, { size: 24, unit: "mi" });
  assert.equal(round.days, 1);
  assert.deepEqual([round.map, round.level, round.from, round.to], ["m", null, "ash", "birch"]);

  // 1.5: through the forest costs 1.5 + 1.5 + 1 = 4, as long as round, with fewer steps
  const through = w.route("ash", "birch", { ...TRAVELLER, slow: 1.5 });
  assert.deepEqual(xy(through), [[0, 0], [1, 0], [2, 0], [3, 0]]);
  assert.deepEqual([through.steps, through.cost, through.distance.size, through.days], [3, 4, 18, 1]);
  // and the other way
  assert.deepEqual(xy(w.route("birch", "ash", { ...TRAVELLER, slow: 1.5 })), [[3, 0], [2, 0], [1, 0], [0, 0]]);
  // the slow factor is 2 when not given: through the forest would cost 5
  assert.equal(w.route("ash", "birch", TRAVELLER).cost, 4);
  assert.equal(w.route("ash", "birch").cost, 4);
});

test("terrain over ground, a group part's ground, a world's own kind", () => {
  // Ash at (0,0), Birch at (4,0), three cells between them in one location: cost is the sum of what is entered
  const line = (mid, opts, t = { slow: 3 }) => world([site("ash", 0, 0), site("birch", 4, 0), { id: "mid", origin: { x: 1, y: 0 }, shape: "...\n>", ...mid }], opts).route("ash", "birch", t)?.cost ?? null;
  assert.equal(line({ ground: "forest" }), 10, "3 + 3 + 3, then Birch for 1");
  assert.equal(line({ ground: "forest", shape: ".r.\n>", terrain: { r: "paved" } }), 8, "a cell of paved ground in the forest: 3 + 1 + 3 + 1");
  assert.equal(line({ ground: "grassland", shape: ".r.\n>", terrain: { r: "shallow-water" } }), 6, "1 + 3 + 1, then Birch");
  assert.equal(line({ ground: "forest", shape: "._.\n>" }), 10, "a road changes nothing");
  assert.equal(line({}), 4, "no ground is open");
  assert.equal(line({ ground: "marsh", shape: ".h.\n>", terrain: { h: "hills" } }), 8, "a built-in open kind over difficult ground");
  // an unknown kind is not a kind: the ground says
  assert.equal(line({ ground: "forest", shape: ".?.\n>", terrain: { "?": "nonsense" } }), 10);
  // a world's own kinds
  const kinds = { ice: { moves: "difficult" }, brine: { moves: "swim" }, rock: { moves: "impassable" }, forest: { moves: "open" } };
  assert.equal(line({ ground: "ice" }, { kinds }), 10);
  assert.equal(line({ ground: "forest" }, { kinds }), 4, "the world makes forests open");
  assert.equal(line({ ground: "brine" }, { kinds }), null, "swim ground, a traveller who cannot swim");
  assert.equal(line({ ground: "brine" }, { kinds }, { slow: 3, swim: true }), 4, "and one who can: 1 each");
  assert.equal(line({ ground: "rock" }, { kinds }, { slow: 3, swim: true }), null);
  assert.equal(line({ ground: "forest", shape: ".r.\n>", terrain: { r: "ice" } }, { kinds }, { slow: 3 }), 6, "terrain: a world's kind over ground, 1 + 3 + 1 + 1");
  // a group's parts have its ground, unless their own says
  const wood = (own) => world([site("ash", 0, 0), site("birch", 4, 0),
    { id: "wood", group: true, ground: "forest" },
    { id: "w1", parent: "wood", origin: { x: 1, y: 0 }, shape: "..\n>" },
    { id: "w2", parent: "wood", origin: { x: 3, y: 0 }, shape: ".\n>", ...own }]);
  assert.equal(wood({}).route("ash", "birch").cost, 2 + 2 + 2 + 1, "the part has the group's forest");
  assert.equal(wood({ ground: "grassland" }).route("ash", "birch").cost, 2 + 2 + 1 + 1, "a part's own ground");
});

test("swim, wade and impassable ground", () => {
  const lake = (ground, terrain) => world([site("ash", 0, 0), site("birch", 3, 0), { id: "lake", origin: { x: 1, y: 0 }, shape: "..\n>", ground, terrain }]);
  const dry = lake("grassland");
  assert.equal(dry.route("ash", "birch").cost, 3);
  const w = lake("water");
  assert.equal(w.route("ash", "birch"), null);
  assert.equal(w.routeResult("ash", "birch").reason, "swim", "a traveller who could swim has a way");
  assert.equal(w.route("ash", "birch", { swim: true }).cost, 3, "swimming costs 1 a cell");
  assert.equal(w.route("ash", "birch", { swim: true, slow: 5 }).cost, 3);
  assert.equal(lake("shallow-water").route("ash", "birch", { slow: 4 }).cost, 4 + 4 + 1, "wading is slow, not swimming");
  const blocked = world([site("ash", 0, 0), site("birch", 3, 0), { id: "lake", origin: { x: 1, y: 0 }, shape: ".x\n>", terrain: { x: "impassable" } }]);
  assert.equal(blocked.route("ash", "birch", { swim: true }), null);
  assert.equal(blocked.routeResult("ash", "birch", { swim: true }).reason, "blocked");
  // the cell the route starts on costs nothing, whatever it is; the one it ends on counts
  const start = world([site("ash", 0, 0, { ground: "deep-water" }), site("birch", 1, 0), pad]);
  assert.equal(start.route("ash", "birch").cost, 1);
  assert.equal(start.route("birch", "ash"), null);
  assert.equal(world([site("ash", 0, 0), site("birch", 1, 0, { ground: "impassable" }), pad]).route("ash", "birch"), null);
});

// two rooms on a hex map, three cells each, side by side: the middle cells are (1,0) and (4,0)
const rooms = (passage, legend2) => world([
  { id: "r1", bounded: true, origin: { x: 0, y: 0 }, shape: "..D\n>", legend: { D: "door" } },
  { id: "r2", bounded: true, origin: { x: 3, y: 0 }, shape: legend2 ? "D..\n>" : "...\n>", legend: legend2 ? { D: "door" } : undefined },
  ...(passage ? [{ id: "door", type: "passage", parent: undefined, nature: "door", a: "r1", b: "r2", side_a: { direction: "e" }, ...passage }] : []),
]);

test("walls between bounded rooms, and the door that passes them", () => {
  const without = rooms(null);
  assert.equal(without.route("r1", "r2"), null);
  assert.equal(without.routeResult("r1", "r2").reason, "blocked");
  const w = rooms({ closure: "closed" });
  const r = w.route("r1", "r2");
  assert.deepEqual(xy(r), [[1, 0], [2, 0], [3, 0], [4, 0]], "from the middle of one room to the middle of the other");
  assert.equal(r.steps, 3);
  assert.deepEqual(r.distance, { size: 18, unit: "mi" });
  assert.deepEqual(xy(w.route("r2", "r1")), [[4, 0], [3, 0], [2, 0], [1, 0]]);
  for (const closure of ["locked", "barred", "open"]) assert.equal(rooms({ closure }).route("r1", "r2").steps, 3, `a ${closure} door is passable`);
  // within a room there is no wall
  assert.equal(w.route("r1", "r1").steps, 0);
  // a door drawn on the wrong cell is not on the edge between them
  const wrong = world([
    { id: "r1", bounded: true, origin: { x: 0, y: 0 }, shape: "D..\n>", legend: { D: "door" } },
    { id: "r2", bounded: true, origin: { x: 3, y: 0 }, shape: "...\n>" },
    { id: "door", type: "passage", parent: undefined, a: "r1", b: "r2", side_a: { direction: "e" } },
  ]);
  assert.equal(wrong.route("r1", "r2"), null);
  // a passage to a place that is not the next room does not open the wall
  const other = world([
    { id: "r1", bounded: true, origin: { x: 0, y: 0 }, shape: "..D\n>", legend: { D: "door" } },
    { id: "r2", bounded: true, origin: { x: 3, y: 0 }, shape: "...\n>" },
    { id: "r3", bounded: true, origin: { x: 0, y: 2 }, shape: "...\n>" },
    { id: "door", type: "passage", parent: undefined, a: "r1", b: "r3", side_a: { direction: "e" } },
  ]);
  assert.equal(other.route("r1", "r2"), null);
});

test("a door drawn at either end, or at both", () => {
  assert.equal(rooms({ side_a: undefined }, true).route("r1", "r2").steps, 3, "both ends drawn");
  const there = world([
    { id: "r1", bounded: true, origin: { x: 0, y: 0 }, shape: "...\n>" },
    { id: "r2", bounded: true, origin: { x: 3, y: 0 }, shape: "D..\n>", legend: { D: "door" } },
    { id: "door", type: "passage", parent: undefined, a: "r1", b: "r2", side_b: { direction: "w" } },
  ]);
  assert.equal(there.route("r1", "r2").steps, 3, "only the end in the second room is drawn");
  assert.equal(there.route("r2", "r1").steps, 3);
});

test("hidden, one-way and long passages", () => {
  assert.equal(rooms({ side_b: { visibility: "hidden" } }).route("r1", "r2"), null);
  assert.equal(rooms({ side_a: { direction: "e", visibility: "hidden" } }).route("r1", "r2"), null);
  assert.equal(rooms({ side_b: { visibility: "visible" } }).route("r1", "r2").steps, 3);
  assert.equal(rooms({ length: "a mile" }).route("r1", "r2"), null, "its ends are not side by side");
  for (const [flow, ok12, ok21] of [["a-to-b", true, false], ["b-to-a", false, true], ["both", true, true]]) {
    const w = rooms({ flow });
    assert.equal(!!w.route("r1", "r2"), ok12, `${flow} from r1`);
    assert.equal(!!w.route("r2", "r1"), ok21, `${flow} from r2`);
  }
  // one way, drawn at the other end too
  const w = rooms({ flow: "a-to-b" }, true);
  assert.ok(w.route("r1", "r2"));
  assert.equal(w.route("r2", "r1"), null);
  // a passage that goes up or down is not used
  const stairs = world([
    { id: "r1", bounded: true, origin: { x: 0, y: 0 }, shape: "..D\n>", legend: { D: "door" } },
    { id: "r2", bounded: true, origin: { x: 3, y: 0 }, shape: "...\n>" },
    { id: "door", type: "passage", parent: undefined, nature: "stairs", a: "r1", b: "r2", side_a: { direction: "down" } },
  ]);
  assert.equal(stairs.route("r1", "r2"), null);
});

test("a passage that goes up or down is never used, whatever the wall says", () => {
  // stairs that go down from one end and leave west at the other, drawn in the wall of the second room
  const stairs = world([
    { id: "r1", bounded: true, origin: { x: 0, y: 0 }, shape: "...\n>" },
    { id: "r2", bounded: true, origin: { x: 3, y: 0 }, shape: "D..\n>", legend: { D: "st" } },
    { id: "st", type: "passage", parent: undefined, nature: "stairs", a: "r1", b: "r2", side_a: { direction: "down" }, side_b: { direction: "w" } },
  ]);
  assert.equal(stairs.route("r1", "r2"), null);
  assert.equal(stairs.route("r2", "r1"), null);
  // the same with a passage whose own side is up
  const up = world([
    { id: "r1", bounded: true, origin: { x: 0, y: 0 }, shape: "...\n>" },
    { id: "r2", bounded: true, origin: { x: 3, y: 0 }, shape: "D..\n>", legend: { D: "st" } },
    { id: "st", type: "passage", parent: undefined, nature: "stairs", a: "r1", b: "r2", side_a: { direction: "w" }, side_b: { direction: "up" } },
  ]);
  assert.equal(up.route("r1", "r2"), null);
  // a door whose side says down, drawn in the wall at both ends
  const door = (direction) => world([
    { id: "r1", bounded: true, origin: { x: 0, y: 0 }, shape: "..D\n>", legend: { D: "d" } },
    { id: "r2", bounded: true, origin: { x: 3, y: 0 }, shape: "D..\n>", legend: { D: "d" } },
    { id: "d", type: "passage", parent: undefined, nature: "door", a: "r1", b: "r2", side_b: direction ? { direction } : {} },
  ]);
  assert.equal(door(null).route("r1", "r2").steps, 3);
  assert.equal(door("down").route("r1", "r2"), null);
  assert.equal(door("up").route("r2", "r1"), null);
});

test("unbounded neighbours need no passage; a bounded place is a wall", () => {
  const open = world([{ id: "a", origin: { x: 0, y: 0 }, shape: "..\n>" }, { id: "b", origin: { x: 2, y: 0 }, shape: "..\n>" }]);
  assert.equal(open.route("a", "b").steps, 2, "from the middle of a (0 or 1, the first) to that of b");
  const wall = world([{ id: "a", origin: { x: 0, y: 0 }, shape: "..\n>" }, { id: "b", origin: { x: 2, y: 0 }, shape: "..\n>", bounded: true }]);
  assert.equal(wall.route("a", "b"), null);
  assert.equal(world([{ id: "a", origin: { x: 0, y: 0 }, shape: "..\n>" }, { id: "b", origin: { x: 2, y: 0 }, shape: "..\n>", bounded: true }], { map: { bounded: true } }).route("a", "b"), null);
  // before 0.10 everything is bounded
  assert.equal(world([{ id: "a", origin: { x: 0, y: 0 }, shape: "..\n>" }, { id: "b", origin: { x: 2, y: 0 }, shape: "..\n>" }], { version: "0.9" }).route("a", "b"), null);
});

test("the map's own shape: a child's cells are the child's, and a wall to it", () => {
  // m is ".....", the child camp stands on its fourth cell, and a passage is drawn on the third
  const w = (passage) => world([site("camp", 3, 0), ...(passage ? [{ id: "p", type: "passage", parent: undefined, a: "m", b: "camp", side_a: { direction: "e" } }] : [])],
    { map: { shape: "..D..\n>", legend: { D: "p" } } });
  const closed = w(false);
  assert.equal(closed.route("m", "camp"), null, "the map's location is not a neighbour of its children");
  assert.equal(closed.routeResult("m", "camp").reason, "blocked");
  const r = w(true).route("m", "camp");
  assert.deepEqual(xy(r), [[2, 0], [3, 0]], "m's cells are 0, 1, 2 and 4: their mean is at 1.75, nearest the cell 2");
  assert.deepEqual(r.cells.map((c) => c.id), ["m", "camp"]);
  assert.deepEqual([r.from, r.to], ["m", "camp"]);
  assert.deepEqual(closed.routePlaces("m").map((p) => [p.id, p.self, p.cells, p.x, p.y]), [["m", true, 4, 2, 0], ["camp", false, 1, 3, 0]]);
  // a cell on no child is walkable on the map's own ground
  const own = world([site("a", 0, 0), site("b", 4, 0)], { map: { shape: ".....\n>", ground: "forest" } });
  assert.equal(own.route("a", "b"), null, "m's cells are in m, not in the neighbours' places");
});

test("a place of several cells ends on its middle cell: a crescent", () => {
  // six hexes round (3, 2): the bay has five of them, not the middle one. From (3,1), clockwise: (4,2), (3,3), (2,3), (2,2)
  const bay = site("bay", 2, 1, { footprint: "> .\n. .\n>.." });
  const w = world([bay, site("port", 6, 2)], {});
  const places = w.routePlaces("m");
  assert.deepEqual(places.find((p) => p.id === "bay"), { id: "bay", group: false, self: false, cells: 5, x: 3, y: 3 },
    "the centres' mean is at x 3.6, row 2.2: squared, (3,3) is 0.64 away, (4,2) and (2,3) 0.84, (3,1) and (2,2) 1.24");
  assert.ok(!places.some((p) => p.x === 3 && p.y === 2), "the cell in its curve is no one's");
  // (4,2) is two cells from Port at (6,2): (5,2) is free ground, so one cell is needed
  const r = world([bay, site("port", 6, 2), { id: "open", origin: { x: 5, y: 2 }, shape: ".\n>" }]).route("port", "bay");
  assert.deepEqual(xy(r), [[6, 2], [5, 2], [4, 2], [3, 3]]);
  assert.equal(r.to, "bay");
});

test("a place on one cell, and a group of several parts", () => {
  const w = world([site("ash", 0, 0), site("birch", 4, 0),
    { id: "wood", group: true, ground: "forest" },
    { id: "w1", parent: "wood", origin: { x: 1, y: 0 }, shape: "..\n>" },
    { id: "w2", parent: "wood", origin: { x: 3, y: 0 }, shape: ".\n>" }]);
  const r = w.route("ash", "wood");
  assert.deepEqual(xy(r), [[0, 0], [1, 0], [2, 0]], "the group's cells are 1, 2 and 3: the middle is 2");
  assert.deepEqual(r.cells.map((c) => c.id), ["ash", "w1", "w1"]);
  assert.equal(r.to, "wood");
  assert.equal(r.cost, 4);
  assert.deepEqual(xy(w.route("ash", "w2")), [[0, 0], [1, 0], [2, 0], [3, 0]]);
  assert.equal(w.route("ash", "w2").to, "w2");
  assert.deepEqual(w.routePlaces("m").map((p) => [p.id, p.group, p.cells, p.x]), [["ash", false, 1, 0], ["w1", false, 2, 1], ["w2", false, 1, 3], ["birch", false, 1, 4], ["wood", true, 3, 2]]);
  // a room within a building is the building's place; so is something in the room
  const inn = world([site("ash", 0, 0), { id: "inn", origin: { x: 1, y: 0 }, shape: "..\n>" },
    { id: "hall", parent: "inn" }, { id: "wolf", type: "mob", parent: "hall" },
    ]);
  assert.equal(inn.route("ash", "hall").to, "inn");
  assert.equal(inn.route("ash", "wolf").to, "inn", "a place's contents are in its place");
  assert.equal(inn.route("hall", "ash").from, "inn");
});

test("a place's middle cell is among the cells the traveller can enter", () => {
  // a group of three cells whose middle one is impassable: it ends on the nearer of the other two
  const wood = world([site("ash", 0, 0),
    { id: "wood", group: true },
    { id: "w1", parent: "wood", origin: { x: 1, y: 0 }, shape: ".x\n>", terrain: { x: "impassable" } },
    { id: "w2", parent: "wood", origin: { x: 3, y: 0 }, shape: ".\n>" }]);
  const r = wood.route("ash", "wood");
  assert.deepEqual(xy(r), [[0, 0], [1, 0]], "(1,0) and (3,0) total 2 each: the lower column");
  assert.deepEqual(xy(wood.route("wood", "ash")), [[1, 0], [0, 0]]);
  // a place that is all water: the middle of all its cells, for both; a walker has no way, a swimmer has
  const lake = world([site("ash", 0, 0), { id: "lake", origin: { x: 1, y: 0 }, shape: "...\n>", ground: "water" }]);
  assert.equal(lake.route("ash", "lake"), null);
  assert.equal(lake.routeResult("ash", "lake").reason, "swim");
  const swum = lake.route("ash", "lake", { swim: true });
  assert.deepEqual([xy(swum).at(-1), swum.cost], [[2, 0], 2]);
  assert.deepEqual(lake.routePlaces("m").find((p) => p.id === "lake"), { id: "lake", group: false, self: false, cells: 3, x: 2, y: 0 });
  // a place part water: a walker ends on a cell of dry land, a swimmer on the middle of all of it
  const bay = world([site("ash", 5, 0), { id: "bay", origin: { x: 1, y: 0 }, shape: "s...\n>", terrain: { s: "deep-water" } }]);
  for (const [traveller, end] of [[{}, [3, 0]], [{ swim: true }, [2, 0]]]) {
    assert.deepEqual(xy(bay.route("ash", "bay", traveller)).at(-1), end, JSON.stringify(traveller));
    const p = bay.routePlaces("m", undefined, traveller).find((q) => q.id === "bay");
    assert.deepEqual([p.x, p.y], end, "routePlaces says where the route ends");
  }
  assert.deepEqual(bay.routePlaces("m").find((q) => q.id === "bay").x, 3, "no traveller: one who cannot swim");
  // the second kind of traveller does not get the first one's answer from a cache
  assert.deepEqual(xy(bay.route("ash", "bay")).at(-1), [3, 0]);
});

test("the nearest common map, and the grid of that map", () => {
  const w = world([
    { id: "town", origin: { x: 1, y: 1 }, shape: ">...", grid: { size: 5, unit: "ft" }, bounded: false },
    site("mkt", 0, 0, { parent: "town" }), site("mid", 1, 0, { parent: "town" }), site("gate", 2, 0, { parent: "town" }),
    site("farm", 4, 1),
  ]);
  const inside = w.route("mkt", "gate");
  assert.equal(inside.map, "town");
  assert.deepEqual(xy(inside), [[0, 0], [1, 0], [2, 0]]);
  assert.deepEqual(inside.distance, { size: 10, unit: "ft" }, "the grid of the map the route is on");
  const out = w.route("mkt", "farm");
  assert.equal(out.map, "m", "the town's cell, in the region: its middle (2,1)");
  assert.deepEqual(xy(out), [[2, 1], [3, 1], [4, 1]]);
  assert.deepEqual([out.from, out.to, out.distance], ["town", "farm", { size: 12, unit: "mi" }]);
  assert.equal(w.route("town", "farm").map, "m");
  // the town's own map is the nearest one they share, but the town has no cell of its own on it: on up, to the region's
  const same = w.route("town", "mkt");
  assert.deepEqual([same.map, same.steps, same.from, same.to], ["m", 0, "town", "town"]);
  assert.deepEqual(w.routeMaps("mkt"), [{ map: "town", level: null, place: "mkt" }, { map: "m", level: null, place: "town" }]);
  assert.deepEqual(w.routeMaps("town"), [{ map: "m", level: null, place: "town" }], "no cell of its own on the town's map");
  assert.deepEqual(w.routeMaps("farm"), [{ map: "m", level: null, place: "farm" }]);
  assert.deepEqual(w.routeMaps("nowhere"), []);
});

test("levels: one at a time", () => {
  const w = world([site("a", 0, 0, { level: "ground" }), site("b", 1, 0, { level: "ground" }), site("c", 1, 0, { level: "upper" }),
    { id: "land", origin: { x: 5, y: 0 }, shape: ".\n>", level: "ground" },
    { id: "p", type: "passage", parent: undefined, nature: "stairs", a: "b", b: "c", side_a: { direction: "up" } }],
  { map: { levels: [{ key: "ground", name: "Ground" }, { key: "upper", name: "Upper" }] } });
  const r = w.route("a", "b");
  assert.deepEqual([r.level, r.steps], ["ground", 1]);
  assert.equal(w.route("a", "c"), null);
  assert.equal(w.routeResult("a", "c").reason, "level");
  assert.equal(w.routeResult("b", "c").reason, "level", "stairs are not used");
  assert.deepEqual(w.routePlaces("m").map((p) => p.id), ["a", "b", "land"], "the first level");
  assert.deepEqual(w.routePlaces("m", "upper").map((p) => p.id), ["c"]);
  assert.deepEqual(w.routePlaces("m", "nope"), []);
});

test("levels: a group on two levels, and the map's own shape, take the other end's level", () => {
  const levels = [{ key: "ground", name: "Ground" }, { key: "upper", name: "Upper" }];
  const w = world([site("a", 0, 0, { level: "ground" }), site("c", 0, 0, { level: "upper" }),
    { id: "g", group: true },
    { id: "p1", parent: "g", origin: { x: 1, y: 0 }, shape: "..\n>", level: "ground" },
    { id: "p2", parent: "g", origin: { x: 1, y: 0 }, shape: "...\n>", level: "upper" }], { map: { levels } });
  const down = w.route("a", "g"), up = w.route("c", "g");
  assert.deepEqual([down.level, xy(down)], ["ground", [[0, 0], [1, 0]]], "the middle of the group's cells on the ground: (1,0) and (2,0), mean 1.5, the first");
  assert.deepEqual([up.level, xy(up)], ["upper", [[0, 0], [1, 0], [2, 0]]], "and on the upper level: (1,0), (2,0), (3,0)");
  assert.deepEqual(w.routePlaces("m", "upper").find((p) => p.id === "g"), { id: "g", group: true, self: false, cells: 3, x: 2, y: 0 });
  assert.deepEqual(w.routePlaces("m", "ground").find((p) => p.id === "g").cells, 2);
  assert.equal(w.routeResult("a", "c").reason, "level");
  // the map's own shape is part of every level: a child above is reached on the upper one (a wall, no passage: blocked, not "level")
  const own = world([site("s", 3, 0, { level: "upper" })], { map: { levels, shape: "....\n>" } });
  assert.equal(own.routeResult("m", "s").reason, "blocked");
  assert.equal(own.routeMaps("s")[0].level, "upper");
  assert.deepEqual(own.routeMaps("m").map((r) => [r.map, r.level]), [["m", "upper"]], "on the ground, nothing but its own cells");
});

test("the neighbours of a shape drawn with its first row shifted follow the drawing", () => {
  // `>.` at an even row: the row is drawn shifted half a cell right, so its down-right is (1,1), not (0,1)
  const w = world([{ id: "a", origin: { x: 0, y: 0 }, shape: ">." }, { id: "b", origin: { x: 1, y: 1 }, shape: ".\n>" }]);
  const r = w.route("a", "b");
  assert.deepEqual(xy(r), [[0, 0], [1, 1]]);
  assert.deepEqual(r.cells.map((c) => c.shifted), [true, false], "how each cell's row is drawn");
  assert.equal(w.route("b", "a").steps, 1);
  const plain = world([{ id: "a", origin: { x: 0, y: 0 }, shape: ".\n>" }, { id: "b", origin: { x: 1, y: 1 }, shape: ".\n>" }]);
  assert.equal(plain.route("a", "b"), null, "a plain row's down-right is (0,1)");
});

test("the middle cell: ties, a ring round a cylinder, a whole globe", () => {
  // two cells: both as far from the middle; the first, by row and column
  const two = world([{ id: "p", origin: { x: 2, y: 0 }, shape: "..\n>" }, { id: "q", origin: { x: 1, y: 2 }, shape: ">..\n" }]);
  assert.deepEqual(two.routePlaces("m").map((p) => [p.id, p.x, p.y]), [["p", 2, 0], ["q", 1, 2]]);
  // a ring right round a cylinder: the mean is on the axis, every cell as far; no NaN, the first cell
  const tube = world([{ id: "ring", origin: { x: 0, y: 0 }, shape: "......\n>" }], { map: { surface: { form: "cylinder", width: 6 } } });
  assert.deepEqual(tube.routePlaces("m").map((p) => [p.id, p.cells, p.x, p.y]), [["ring", 6, 0, 0]]);
  // the same, shifted row: the first of the row
  const tube1 = world([{ id: "ring", origin: { x: 0, y: 1 }, shape: ">......" }], { map: { surface: { form: "cylinder", width: 6 } } });
  assert.deepEqual(tube1.routePlaces("m").map((p) => [p.x, p.y]), [[0, 1]]);
  // a whole sphere: the mean is its centre; the first cell is the north pole
  const sf = surface({ form: "sphere", divisions: 2 });
  const rows = [];
  for (let y = 0; y < sf.height; y++) rows.push((y % 2 ? ">" : "") + Array.from({ length: sf.width }, (_, x) => (sf.cell(x, y) ? "." : " ")).join(""));
  const globe = world([{ id: "all", origin: { x: 0, y: 0 }, shape: rows.join("\n") }], { map: { surface: { form: "sphere", divisions: 2 } } });
  assert.deepEqual(globe.routePlaces("m").map((p) => [p.cells, p.x, p.y]), [[42, 1, 0]]);
  assert.equal(globe.route("all", "all").steps, 0);
  // over a pole: the cap of the pole and the five cells round it ended on the pole already; a cap of two teeth, on the cells of row 1
  const arc = world([site("t", 0, 1), site("u", 2, 1), site("v", 4, 1)], { map: { surface: { form: "sphere", divisions: 2 } } });
  assert.equal(arc.route("t", "v").steps, 2);
});

test("a map that is a cylinder: across the join", () => {
  const w = world([site("e1", 4, 0), site("e2", 2, 0), { id: "span", origin: { x: 5, y: 0 }, shape: "...\n>", ground: "grassland" }],
    { map: { surface: { form: "cylinder", width: 6 } } });
  const r = w.route("e1", "e2");
  assert.deepEqual(xy(r), [[4, 0], [5, 0], [0, 0], [1, 0], [2, 0]], "columns as the map has them, 0 to 5");
  assert.deepEqual(r.cells.map((c) => c.id), ["e1", "span", "span", "span", "e2"]);
  assert.equal(r.steps, 4);
  // the place written across the join: its cells are 5, 0 and 1; the middle is 0, 1 from both
  assert.deepEqual(w.routePlaces("m").find((p) => p.id === "span"), { id: "span", group: false, self: false, cells: 3, x: 0, y: 0 });
  assert.deepEqual(xy(w.route("e1", "span")), [[4, 0], [5, 0], [0, 0]]);
  // going the other way round would be longer and has no cells
  assert.equal(world([site("e1", 4, 0), site("e2", 2, 0)], { map: { surface: { form: "cylinder", width: 6 } } }).route("e1", "e2"), null);
  // rows: the join is the same on a shifted row
  const rows = world([site("a", 5, 1), site("b", 0, 1)], { map: { surface: { form: "cylinder", width: 6 } } });
  assert.equal(rows.route("a", "b").steps, 1);
});

test("a map that is a sphere: over a pole and across a cap's gap", () => {
  // 2 divisions: 42 cells. The north pole is (1,0); the five cells of row 1 are at columns 0, 2, 4, 6 and 8
  const w = world([site("p", 1, 0), site("t0", 0, 1), site("t2", 4, 1)], { map: { surface: { form: "sphere", divisions: 2 }, orientation: { up: "n" } } });
  const r = w.route("t0", "t2");
  assert.deepEqual(xy(r), [[0, 1], [1, 0], [4, 1]], "the only way: by the pole");
  assert.equal(r.steps, 2);
  assert.deepEqual(r.distance, { size: 12, unit: "mi" });
  const gap = world([site("a", 0, 1), site("b", 2, 1)], { map: { surface: { form: "sphere", divisions: 2 } } });
  assert.deepEqual(xy(gap.route("a", "b")), [[0, 1], [2, 1]], "the cell to the right of (0,1) is (2,1), across the gap");
  assert.equal(gap.route("b", "a").steps, 1);
  // a cap: the pole and the five cells round it, 7 sides in all for a ring cell; the pole is 5
  const cap = world([{ id: "cap", origin: { x: 0, y: 0 }, footprint: " .\n>. . . . .", site: "town" }, site("far", 0, 3)], { map: { surface: { form: "sphere", divisions: 2 } } });
  assert.deepEqual(cap.routePlaces("m").find((p) => p.id === "cap"), { id: "cap", group: false, self: false, cells: 6, x: 1, y: 0 });
});

test("distance, time and units", () => {
  const w = world(valley());
  const t = (pace, slow = 2) => w.route("ash", "birch", { pace, slow });
  assert.equal(t({ size: 24, unit: "km" }).days, 1.609344, "24 km a day is 14.9 mi a day: 24 mi take 1.609344 days");
  assert.equal(t({ size: 126720, unit: "ft" }).days, 1, "126,720 ft is 24 mi");
  assert.equal(t({ size: 12, unit: "mi" }).days, 2);
  assert.equal(t({ size: 24, unit: "leagues" }).days, null, "a pace in a unit the grid does not have");
  assert.equal(t({ size: 24, unit: "leagues" }).distance.size, 24);
  assert.equal(t(undefined).days, null);
  assert.equal(t({ size: 24, unit: "leagues" }).cost, 4);
  const miles = world(valley(), { grid: { size: 1, unit: "leagues" } });
  assert.equal(miles.route("ash", "birch", { pace: { size: 2, unit: "leagues" } }).days, 2, "the same unit, whatever it is");
  assert.equal(miles.route("ash", "birch", { pace: { size: 2, unit: "mi" } }).days, null);
  // 1.5 slow: cost 4 over 3 steps: the time follows the cost, the distance the steps
  const x = w.route("ash", "birch", { pace: { size: 8, unit: "mi" }, slow: 1.5 });
  assert.deepEqual([x.distance.size, x.days], [18, 3]);
  // no grid: steps and cost, in cells
  const bare = world(valley(), { grid: null }).route("ash", "birch", TRAVELLER);
  assert.deepEqual([bare.steps, bare.cost, bare.distance, bare.days], [4, 4, null, null]);
  assert.equal(world(valley(), { grid: { size: 0, unit: "mi" } }).route("ash", "birch", TRAVELLER).distance, null);
  // the same start and end: one cell, nothing to cross
  const same = w.route("ash", "ash", TRAVELLER);
  assert.deepEqual([xy(same), same.steps, same.cost, same.distance, same.days], [[[0, 0]], 0, 0, { size: 0, unit: "mi" }, 0]);
});

test("a traveller that cannot be: no hang, no nonsense", () => {
  const w = world(valley());
  const no = (t) => w.routeResult("ash", "birch", t);
  for (const slow of [0, 0.5, -1, NaN, Infinity, "2", {}, true]) {
    assert.deepEqual(no({ slow }), { route: null, reason: "traveller" }, `slow ${String(slow)}`);
    assert.equal(w.route("ash", "birch", { slow }), null);
  }
  assert.equal(no({ slow: 1 }).route.cost, 3, "1 is the least: the forest costs what grass does");
  assert.equal(no({ slow: null }).route.cost, 4, "no slow: 2");
  // a pace that is not above 0 is no pace: the route is still there, the time is not
  for (const pace of [{ size: 0, unit: "mi" }, { size: -3, unit: "mi" }, { size: NaN, unit: "mi" }, { size: Infinity, unit: "mi" }, { size: 5 }, { size: "5", unit: "mi" }, 7, "fast"]) {
    const r = no({ pace }).route;
    assert.deepEqual([r.steps, r.days], [4, null], JSON.stringify(pace));
  }
  assert.equal(w.route("ash", "birch", null).steps, 4);
});

test("when there is no route, and why", () => {
  const w = world(valley(), {});
  assert.deepEqual(w.routeResult("ash", "nowhere"), { route: null, reason: "unknown" });
  assert.deepEqual(w.routeResult("nowhere", "ash"), { route: null, reason: "unknown" });
  assert.equal(w.routeResult("m", "ash").reason, "no-map", "m has no shape of its own: it holds no cells");
  assert.deepEqual(w.routeResult("ash", "birch").reason, null);
  // not on one map
  const apart = readWorld({ format: "openworld", version: "0.14", world: { title: "t" }, objects: [
    { id: "x", type: "location" }, { id: "y", type: "location" },
  ] });
  assert.equal(apart.route("x", "y"), null);
  assert.equal(apart.routeResult("x", "y").reason, "no-map");
  // not hex
  const square = readWorld({ format: "openworld", version: "0.14", world: { title: "t" }, objects: [
    { id: "inn", type: "location" },
    { id: "a", type: "location", parent: "inn", origin: { x: 0, y: 0 }, shape: "..." },
    { id: "b", type: "location", parent: "inn", origin: { x: 3, y: 0 }, shape: "..." },
  ] });
  assert.equal(square.routeResult("a", "b").reason, "not-hex");
  assert.deepEqual(square.routePlaces("inn"), []);
  // a map whose own cells are all covered by its children
  const covered = world([site("s1", 0, 0), site("s2", 1, 0)], { map: { shape: "..\n>" } });
  assert.equal(covered.routeResult("m", "s1").reason, "no-cell");
  assert.equal(covered.route("s1", "s2").steps, 1);
});

test("the answer is the same every time", () => {
  const a = world(valley()).route("ash", "birch", { slow: 1.5 }), b = world(valley()).route("ash", "birch", { slow: 1.5 });
  assert.deepEqual(a, b);
  const w = world(valley());
  assert.deepEqual(w.route("ash", "birch"), w.route("ash", "birch"));
  assert.notEqual(w.route("ash", "birch"), null);
});

// ---------- the same answers as a plain Bellman-Ford, on random small maps ----------
const random = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const GLYPHS = { ".": null, f: "forest", w: "shallow-water", s: "deep-water", x: "impassable" };
const MOVE = { ".": 1, f: "slow", w: "slow", s: "swim", x: null };

/** a map of cells given by `cell(x, y)` (a glyph, or null where there is none), with a start and an end on cells of it;
 *  the answer by relaxing every edge until nothing improves */
function cross(seed, { width, height, cell, neighbours, surface: sf, runs }) {
  const rnd = random(seed), seen = { found: 0, none: 0, long: 0 };
  for (let run = 0; run < runs; run++) {
    const cells = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (cell(x, y)) cells.push([x, y]);
    const pick = () => cells[Math.floor(rnd() * cells.length)];
    const grid = new Map(cells.map(([x, y]) => [`${x},${y}`, rnd() < 0.15 ? "x" : Object.keys(GLYPHS)[Math.floor(rnd() * 4)]]));
    const [sx, sy] = pick(), [ex, ey] = rnd() < 0.1 ? [sx, sy] : pick();
    const slow = [1, 1.5, 2, 3][Math.floor(rnd() * 4)], swim = rnd() < 0.5;
    const rows = [];
    for (let y = 0; y < height; y++) {
      let row = y % 2 ? ">" : "";
      for (let x = 0; x < width; x++) row += cell(x, y) && !(x === sx && y === sy) && !(x === ex && y === ey) ? grid.get(`${x},${y}`) : " ";
      rows.push(row);
    }
    const terrain = { f: "forest", w: "shallow-water", s: "deep-water", x: "impassable" };
    const objects = [site("start", sx, sy), site("end", ex, ey)];
    objects.push({ id: "land", origin: { x: 0, y: 0 }, shape: rows.join("\n"), terrain });
    const same = sx === ex && sy === ey;
    const w = world(objects.filter((o) => o.id !== "end" || !same), { map: sf ? { surface: sf } : {} });
    const r = w.route("start", same ? "start" : "end", { slow, swim });
    // the brute force: cost and steps, the lowest cost first
    const key = (x, y) => `${x},${y}`, INF = Infinity, best = new Map([[key(sx, sy), [0, 0]]]);
    const enter = (x, y) => { const g = x === sx && y === sy ? "." : x === ex && y === ey ? "." : grid.get(key(x, y)); const m = MOVE[g]; return m === "slow" ? slow : m === "swim" ? (swim ? 1 : null) : m; };
    for (let again = true; again;) {
      again = false;
      for (const [x, y] of cells) {
        const here = best.get(key(x, y));
        if (!here) continue;
        for (const [nx, ny] of neighbours(x, y)) {
          const c = enter(nx, ny);
          if (c === null || c === INF) continue;
          const cand = [here[0] + c, here[1] + 1], cur = best.get(key(nx, ny));
          if (!cur || cand[0] < cur[0] - 1e-9 || (Math.abs(cand[0] - cur[0]) <= 1e-9 && cand[1] < cur[1])) { best.set(key(nx, ny), cand); again = true; }
        }
      }
    }
    const want = best.get(key(ex, ey));
    if (!want) { assert.equal(r, null, `run ${run}: no route`); seen.none++; }
    else {
      seen.found++; if (want[1] >= 3) seen.long++;
      assert.ok(r, `run ${run}: a route`);
      assert.ok(Math.abs(r.cost - want[0]) < 1e-6, `run ${run}: cost ${r.cost} against ${want[0]}`);
      assert.equal(r.steps, want[1], `run ${run}: steps`);
      // the cells are a walk of adjacent cells that costs what it says
      let sum = 0;
      for (let i = 1; i < r.cells.length; i++) {
        const a = r.cells[i - 1], b = r.cells[i];
        assert.ok(neighbours(a.x, a.y).some(([nx, ny]) => nx === b.x && ny === b.y), `run ${run}: step ${i} is to a neighbour`);
        sum += enter(b.x, b.y);
      }
      assert.ok(Math.abs(sum - r.cost) < 1e-6, `run ${run}: the cells add up`);
    }
  }
  return seen;
}

const HEX_ODD = (x, y) => (y % 2 ? [[x + 1, y], [x - 1, y], [x + 1, y - 1], [x, y - 1], [x + 1, y + 1], [x, y + 1]] : [[x + 1, y], [x - 1, y], [x, y - 1], [x - 1, y - 1], [x, y + 1], [x - 1, y + 1]]);

test("a flat map: the same cost and steps as Bellman-Ford, on random maps", () => {
  const W = 6, H = 5, rnd = random(11);
  const holes = new Set();
  for (let i = 0; i < 4; i++) holes.add(`${Math.floor(rnd() * W)},${Math.floor(rnd() * H)}`);
  const seen = cross(1, { width: W, height: H, runs: 120, cell: (x, y) => !holes.has(`${x},${y}`) && ".", neighbours: (x, y) => HEX_ODD(x, y).filter(([a, b]) => a >= 0 && a < W && b >= 0 && b < H && !holes.has(`${a},${b}`)) });
  assert.ok(seen.found > 30 && seen.none > 3 && seen.long > 15, JSON.stringify(seen));
});

test("a cylinder: the same, round the join", () => {
  const W = 5, H = 4;
  const seen = cross(2, { width: W, height: H, runs: 120, surface: { form: "cylinder", width: W }, cell: () => ".", neighbours: (x, y) => HEX_ODD(x, y).filter(([, b]) => b >= 0 && b < H).map(([a, b]) => [((a % W) + W) % W, b]) });
  assert.ok(seen.found > 30 && seen.long > 15, JSON.stringify(seen));
});

test("a sphere: the same, through the poles and the gaps", () => {
  const sf = surface({ form: "sphere", divisions: 2 });
  const seen = cross(3, { width: sf.width, height: sf.height, runs: 120, surface: { form: "sphere", divisions: 2 }, cell: (x, y) => !!sf.cell(x, y), neighbours: (x, y) => DMShape.HEX.map((d) => sf.step(x, y, d)).filter(Boolean) });
  assert.ok(seen.found > 30 && seen.long > 15, JSON.stringify(seen));
});
