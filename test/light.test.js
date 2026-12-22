// Light on a plan (SPEC §7.8, §10.11, §13.12): small worlds, with the answers worked out by hand.
import test from "node:test";
import assert from "node:assert/strict";
import { readWorld, surface, DMShape, MAX_LIGHT_WORK } from "../src/index.js";

const world = (objects, { grid = { size: 5, unit: "ft" }, version = "0.15", map = {} } = {}) => readWorld({
  format: "openworld", version, world: { title: "t", ...(grid ? { grid } : {}) },
  objects: [{ id: "m", type: "location", bounded: false, ...map }, ...objects],
});
const room = (id, x, y, shape, extra = {}) => ({ id, type: "location", parent: "m", origin: { x, y }, shape, ...extra });
const levels = (r) => r.cells.map((c) => c.light);
const row = (r, y = 0) => r.cells.filter((c) => c.y === y).map((c) => c.light);

// SPEC §13.12's example: two dark rooms of one row, a door between cells 3 and 4, a brazier on cell 0
const hall = (extra = [], door = {}) => world([
  room("guard", 0, 0, "B..D", { light: "dark", legend: { B: "brazier", D: "door" }, bounded: true }),
  room("passage", 4, 0, "D.....", { light: "dark", legend: { D: "door" }, bounded: true }),
  { id: "door", type: "passage", a: "guard", b: "passage", nature: "door", ...door },
  { id: "brazier", type: "fixture", parent: "guard", light: { source: "brazier" } },
  ...extra,
]);

test("the example of §13.12: door open and closed, brazier put out", () => {
  const w = hall();
  assert.deepEqual(row(w.lightOnMap("m", null, { day: true, flags: { "door:open": true } })),
    ["bright", "bright", "bright", "bright", "bright", "dim", "dim", "dim", "dim", "dark"]);
  assert.deepEqual(row(w.lightOnMap("m", null, { flags: {} })), ["bright", "bright", "bright", "bright", ...Array(6).fill("dark")], "a door starts closed");
  assert.deepEqual(row(w.lightOnMap("m", null, { flags: { "door:open": false } })), ["bright", "bright", "bright", "bright", ...Array(6).fill("dark")]);
  assert.deepEqual(row(w.lightOnMap("m", null, { flags: { "door:open": true, "brazier:lit": false } })), Array(10).fill("dark"));
  assert.deepEqual(row(w.lightOnMap("m", null, { flags: (k) => (k === "door:open" ? true : undefined) })).slice(3, 6), ["bright", "bright", "dim"], "flags as a function");
});

// one location whose own shape is the plan: only its holes are walls
const flat = (shape, objects = [], extra = {}, opts = {}) => world(objects, { ...opts, map: { bounded: true, shape, light: "dark", ...extra } });
const lamp = (id, parent = "m", light = { bright: 100 }, more = {}) => ({ id, type: "fixture", parent, light, ...more });
const on = (r, x, y) => r.at(x, y);

test("lightOf: the nearest place above that says one, a group's part through its group", () => {
  const w = world([
    { id: "g", type: "location", parent: "m", group: true, light: "dim" },
    { id: "p", type: "location", parent: "g", origin: { x: 0, y: 0 }, shape: "." },
    { id: "q", type: "location", parent: "m", light: "daylight" }, { id: "q2", type: "location", parent: "q" },
    { id: "bad", type: "location", parent: "g", light: "blinding" },
    { id: "o", type: "location", parent: "m" },
  ]);
  assert.equal(w.lightOf("p"), "dim");
  assert.equal(w.lightOf("bad"), "dim", "a value that is not one says nothing");
  assert.equal(w.lightOf("q2"), "daylight");
  assert.equal(w.lightOf("o"), null);
  assert.equal(w.lightOf("m"), null);
  assert.equal(w.lightOf("nowhere"), null);
  assert.equal(world([{ id: "k", type: "location", parent: "m", light: "dim" }], { version: "0.14" }).lightOf("k"), null, "light belongs to format 0.15");
});

test("lightSource: usual reaches, written ones, units, and what is not a source", () => {
  const src = (light, type = "fixture") => world([{ id: "s", type, parent: "m", light }]).lightSource("s");
  assert.deepEqual(src({ source: "lamp" }), { source: "lamp", bright: 15, dim: 45, unit: "ft", lit: true, fixed: false });
  assert.deepEqual(src({ source: "candle", lit: false }, "loot"), { source: "candle", bright: 5, dim: 10, unit: "ft", lit: false, fixed: false });
  for (const [s, b, d] of [["lantern", 30, 60], ["torch", 20, 40], ["brazier", 20, 40], ["fireplace", 20, 40], ["campfire", 20, 40]]) assert.deepEqual([src({ source: s }).bright, src({ source: s }).dim], [b, d], s);
  assert.deepEqual(src({ source: "lamp", bright: 10, fixed: true }), { source: "lamp", bright: 10, dim: 45, unit: "ft", lit: true, fixed: true }, "one reach replaced, the other usual");
  assert.deepEqual(src({ source: "lamp", dim: 20 }), { source: "lamp", bright: 15, dim: 20, unit: "ft", lit: true, fixed: false });
  // the usual reaches are in feet, whatever the unit of the written one: both come back in `unit`
  assert.deepEqual(src({ source: "torch", bright: 10, unit: "m" }), { source: "torch", bright: 10, dim: 12.192, unit: "m", lit: true, fixed: false });
  assert.deepEqual(src({ source: "torch", unit: "m" }), { source: "torch", bright: 6.096, dim: 12.192, unit: "m", lit: true, fixed: false });
  assert.deepEqual(src({ bright: 12 }), { source: null, bright: 12, dim: 12, unit: "ft", lit: true, fixed: false }, "no source: dim is bright");
  assert.deepEqual(src({ dim: 12 }), { source: null, bright: 0, dim: 12, unit: "ft", lit: true, fixed: false });
  assert.equal(src({ source: "lamp", bright: 30, dim: 10 }).dim, 30, "dim below bright: bright");
  assert.equal(src({ bright: 8, dim: 2, unit: "m" }).dim, 8);
  // what is not right does not throw
  for (const bad of [null, "lamp", 5, [], {}, { source: "sun" }, { bright: -1 }, { bright: "5" }, { dim: NaN }, { source: 3 }]) assert.equal(src(bad), null, JSON.stringify(bad));
  assert.deepEqual(src({ source: "lamp", bright: -3, unit: "yd", lit: "no", fixed: 1 }), { source: "lamp", bright: 15, dim: 45, unit: "ft", lit: true, fixed: false });
  assert.equal(src({ source: "lamp" }, "npc"), null, "only a fixture or a loot");
  assert.equal(world([{ id: "s", type: "fixture", parent: "m", light: { source: "lamp" } }], { version: "0.14" }).lightSource("s"), null);
  assert.equal(world([]).lightSource("nowhere"), null);
});

test("a source lights where its line is clear, and never lowers", () => {
  const w = flat("a....", [lamp("a-lamp", "m", { bright: 10, dim: 20 })].map((o) => o), { legend: { a: "a-lamp" } });
  assert.deepEqual(row(w.lightOnMap("m", undefined, {})), ["bright", "bright", "bright", "dim", "dim"]);
  // a cell lit better of its own keeps it
  const dim = flat("a....", [lamp("a-lamp", "m", { dim: 10 })], { legend: { a: "a-lamp" }, light: "bright" });
  assert.deepEqual(row(dim.lightOnMap("m", undefined, {})), Array(5).fill("bright"));
  const r = w.lightOnMap("m", undefined, {});
  assert.deepEqual(r.cells.map((c) => c.own), Array(5).fill("dark"));
  assert.deepEqual(r.sources, [{ id: "a-lamp", cells: [{ x: 0, y: 0 }], bright: 10, dim: 20, unit: "ft" }]);
  assert.equal(r.spreads, true);
  assert.equal(r.truncated, false);
});

test("an unstated cell is never raised; light set on a place does not spill", () => {
  // `m` is unbounded, so the three rooms are neighbours and the line crosses the middle one
  const w = world([
    room("lit", 0, 0, "a..", { light: "dark", legend: { a: "a-lamp" } }), room("plain", 3, 0, "..."), room("dimmed", 6, 0, "...", { light: "dim" }),
    { id: "a-lamp", type: "fixture", parent: "lit", light: { bright: 10, dim: 100 } },
  ]);
  assert.deepEqual(row(w.lightOnMap("m", undefined, {})), ["bright", "bright", "bright", null, null, null, "dim", "dim", "dim"].map((v, i) => (i < 3 ? v : i < 6 ? null : "dim")));
  // the dim place keeps its own level where nothing reaches; a lit one beside it is not raised by the place's own light
  const far = world([room("lit", 0, 0, "a..", { light: "bright", legend: { a: "a-lamp" } }), room("dimmed", 3, 0, "...", { light: "dim" }), { id: "a-lamp", type: "fixture", parent: "lit", light: { bright: 0, dim: 5 } }]);
  assert.deepEqual(row(far.lightOnMap("m", undefined, {})), ["bright", "bright", "bright", "dim", "dim", "dim"], "bright light does not spill into the dim place");
});

test("a wall stops it, a passage lets it through when it is open; an opening always does", () => {
  const rooms = (door) => world([
    room("a", 0, 0, "L.D", { light: "dark", legend: { L: "l", D: "d" }, bounded: true }), room("b", 3, 0, "D..", { light: "dark", legend: { D: "d" }, bounded: true }),
    { id: "d", type: "passage", a: "a", b: "b", ...door }, lamp("l", "a", { bright: 100 }),
  ]);
  const at = (door, flags) => row(rooms(door).lightOnMap("m", undefined, { flags }));
  assert.deepEqual(at({ nature: "door" }, {}).slice(2, 4), ["bright", "dark"].map((v, i) => (i ? "dark" : "bright")));
  assert.equal(at({ nature: "door", closure: "open" }, {})[3], "bright", "a door that starts open");
  assert.equal(at({ nature: "door", closure: "locked" }, {})[3], "dark");
  assert.equal(at({ nature: "door", closure: "barred" }, { "d:open": true })[3], "bright", "the DM opened it");
  assert.equal(at({ nature: "door", closure: "open" }, { "d:open": false })[3], "dark", "the DM closed it");
  assert.equal(at({ nature: "opening" }, { "d:open": false })[3], "bright", "an opening is always open");
  assert.equal(at({ nature: "corridor" }, {})[3], "bright", "not a door: open without a closure");
  assert.equal(at({ nature: "gate" }, {})[3], "dark");
  assert.equal(at({ nature: "door", flow: "a-to-b" }, { "d:open": true })[5], "bright", "the flow does not matter");
  assert.equal(at({ nature: "door", flow: "b-to-a" }, { "d:open": true })[5], "bright");
  assert.equal(at({ nature: "door", length: "a mile" }, { "d:open": true })[3], "dark", "a passage with a length does not join the cells");
  assert.equal(at({ nature: "door", side_a: { direction: "up" } }, { "d:open": true })[3], "dark", "nor does one that goes up");
});

test("a hidden passage lets light through once found from either end, or revealed", () => {
  const rooms = (door) => world([
    room("a", 0, 0, "L.D", { light: "dark", legend: { L: "l", D: "d" }, bounded: true }), room("b", 3, 0, "D..", { light: "dark", legend: { D: "d" }, bounded: true }),
    { id: "d", type: "passage", a: "a", b: "b", nature: "opening", ...door }, lamp("l", "a", { bright: 100 }),
    { id: "ev", type: "event", parent: "b" },
  ]);
  const at = (door, flags) => rooms(door).lightOnMap("m", undefined, { flags }).at(3, 0);
  const hidden = { side_a: { visibility: "hidden" } };
  assert.equal(at(hidden, {}), "dark");
  assert.equal(at(hidden, { "d:a:found": true }), "bright", "found from the end that hides it");
  assert.equal(at(hidden, { "d:b:found": true }), "bright", "found from the other end");
  assert.equal(at(hidden, { "d:a:found": false }), "dark");
  assert.equal(at({ side_b: { visibility: "hidden" } }, {}), "dark");
  assert.equal(at({ side_b: { visibility: "hidden", revealed_by: "ev" } }, {}), "dark");
  assert.equal(at({ side_b: { visibility: "hidden", revealed_by: "ev" } }, { "ev:done": true }), "bright", "revealed by its event");
  assert.equal(at({ side_b: { visibility: "hidden", revealed_by: "other-side" } }, { "ev:done": true }), "dark");
  assert.equal(at({ side_a: { visibility: "visible" } }, {}), "bright");
});

test("fixed, lit and put out: the state of play, then the world's start", () => {
  const w = (light, extra = {}) => flat("a..", [{ id: "s", type: "fixture", parent: "m", light, ...extra }], { legend: { a: "s" } });
  const at = (light, flags) => w(light).lightOnMap("m", undefined, { flags }).at(0, 0);
  assert.equal(at({ bright: 5 }, {}), "bright", "lit by default");
  assert.equal(at({ bright: 5, lit: false }, {}), "dark");
  assert.equal(at({ bright: 5, lit: false }, { "s:lit": true }), "bright", "the party lit it");
  assert.equal(at({ bright: 5 }, { "s:lit": false }), "dark", "the party put it out");
  assert.equal(at({ bright: 5, fixed: true }, { "s:lit": false }), "bright", "a fixed source ignores `:lit`");
  assert.equal(at({ bright: 5, fixed: true, lit: false }, { "s:lit": true }), "dark");
  assert.equal(at({ bright: 5 }, { "s:done": true }), "bright", "a fixture is not taken");
});

test("a loot that has been taken gives no light", () => {
  const w = flat("a..", [lamp("s", "m", { bright: 5 }, { type: "loot" })], { legend: { a: "s" } });
  assert.equal(w.lightOnMap("m", undefined, {}).at(0, 0), "bright");
  assert.equal(w.lightOnMap("m", undefined, { flags: { "s:done": true } }).at(0, 0), "dark");
  assert.equal(w.lightOnMap("m", undefined, { flags: { "s:done": true, "s:lit": true } }).at(0, 0), "dark");
});

test("a lantern in a chest or carried by an npc is where the nearest drawn ancestor is, else at the middle cell", () => {
  const w = flat("c.....n", [
    { id: "chest", type: "fixture", parent: "m" }, lamp("in-chest", "chest", { bright: 5 }),
    { id: "guard", type: "npc", parent: "m" }, lamp("torch", "guard", { bright: 5 }),
  ], { legend: { c: "chest", n: "guard" } });
  assert.deepEqual(row(w.lightOnMap("m", undefined, {})), ["bright", "bright", "dark", "dark", "dark", "bright", "bright"]);
  const where = w.lightOnMap("m", undefined, {}).sources.map((s) => [s.id, s.cells.map((c) => c.x)]);
  assert.deepEqual(where, [["in-chest", [0]], ["torch", [6]]]);
  const deep = flat("c..", [{ id: "chest", type: "fixture", parent: "m" }, { id: "bag", type: "fixture", parent: "chest" }, lamp("in-bag", "bag", { bright: 5 })], { legend: { c: "chest" } });
  assert.deepEqual(deep.lightOnMap("m", undefined, {}).sources[0].cells, [{ x: 0, y: 0 }]);
});

test("an object that is not drawn is at the middle cell of its location, every cell counting", () => {
  const w = flat("...#...\n.......", [lamp("l", "m", { bright: 5 })]);
  // the cells of the plan are 13; their mean is (3.5 + ..); the middle is the one nearest it
  const r = w.lightOnMap("m", undefined, {});
  assert.equal(r.sources.length, 1);
  assert.equal(r.sources[0].cells.length, 1);
  const [{ x, y }] = r.sources[0].cells;
  assert.deepEqual([x, y], [3, 1], "the cell of row 1 under the pillar: the mean is at the middle of the plan, a little below");
  // water does not count differently: a lake is a cell too
  const lake = flat("..~", [lamp("l", "m", { bright: 5 })], { terrain: { "~": "lake" } }, {});
  assert.deepEqual(lake.lightOnMap("m", undefined, {}).sources[0].cells, [{ x: 1, y: 0 }]);
  // a source whose location has no cell lights nothing
  const none = world([{ id: "x", type: "location", parent: "m" }, lamp("l", "x", { bright: 50 }), room("r", 0, 0, "..", { light: "dark" })]);
  assert.deepEqual(none.lightOnMap("m", undefined, {}).sources, []);
  assert.deepEqual(row(none.lightOnMap("m", undefined, {})), ["dark", "dark"]);
});

test("a source is on its own level, and the map's own shape is on every one", () => {
  const w = world([
    room("g", 0, 0, ".a.", { level: "ground", light: "dark", legend: { a: "up-lamp" } }), room("u", 0, 0, "...", { level: "upper", light: "dark" }),
    lamp("up-lamp", "g", { bright: 100 }),
  ], { map: { levels: [{ key: "ground", name: "Ground" }, { key: "upper", name: "Upper" }] } });
  assert.deepEqual(row(w.lightOnMap("m", "ground", {})), ["bright", "bright", "bright"]);
  assert.deepEqual(row(w.lightOnMap("m", "upper", {})), ["dark", "dark", "dark"]);
  assert.deepEqual(row(w.lightOnMap("m", undefined, {})), ["bright", "bright", "bright"], "the first level by default");
  const own = world([room("g", 0, 1, "...", { level: "ground", light: "dark" }), room("u", 0, 1, "...", { level: "upper", light: "dark" }), lamp("sun-crystal", "m", { bright: 100 })],
    { map: { shape: "a..", legend: { a: "sun-crystal" }, light: "dark", levels: [{ key: "ground", name: "G" }, { key: "upper", name: "U" }] } });
  for (const lv of ["ground", "upper"]) {
    const r = own.lightOnMap("m", lv, {});
    assert.deepEqual([row(r, 0), row(r, 1)], [["bright", "bright", "bright"], ["dark", "dark", "dark"]], `${lv}: its own cells, with a wall to the rooms placed on it`);
  }
});

test("daylight is bright by day and dark by night; with no word of the time it is unstated", () => {
  const w = flat("a..", [lamp("l", "m", { dim: 5 })], { light: "daylight", legend: { a: "l" } });
  assert.deepEqual(row(w.lightOnMap("m", undefined, { day: true })), ["bright", "bright", "bright"]);
  assert.deepEqual(row(w.lightOnMap("m", undefined, { day: false })), ["dim", "dim", "dark"].map((v, i) => (i === 2 ? "dark" : v)), "by night, the lamp lights what it reaches");
  assert.deepEqual(row(w.lightOnMap("m", undefined, {})), [null, null, null]);
  assert.deepEqual(row(w.lightOnMap("m", undefined)), [null, null, null]);
  assert.deepEqual(w.lightOnMap("m", undefined, { day: false }).cells.map((c) => c.own), ["dark", "dark", "dark"]);
});

test("reaches in feet and in metres, and the half cell", () => {
  const at = (light, grid) => row(flat("a......", [lamp("l", "m", light)], { legend: { a: "l" } }, { grid }).lightOnMap("m", undefined, {}), 0);
  // a cell of 5 ft: distances 0, 5, 10 …
  assert.deepEqual(at({ bright: 10, dim: 15 }, { size: 5, unit: "ft" }), ["bright", "bright", "bright", "dim", "dark", "dark", "dark"]);
  assert.deepEqual(at({ bright: 4.99, dim: 5 }, { size: 5, unit: "ft" }), ["bright", "dim", "dark", "dark", "dark", "dark", "dark"], "within a reach: at most");
  // a grid in metres: 1.524 m = 5 ft; the reach of the source in feet is converted
  assert.deepEqual(at({ bright: 10, dim: 15 }, { size: 1.524, unit: "m" }), ["bright", "bright", "bright", "dim", "dark", "dark", "dark"]);
  assert.deepEqual(at({ bright: 3.048, dim: 4.572, unit: "m" }, { size: 5, unit: "ft" }), ["bright", "bright", "bright", "dim", "dark", "dark", "dark"], "reaches in metres on a grid in feet");
  assert.deepEqual(at({ bright: 2, dim: 5, unit: "m" }, { size: 2, unit: "m" }), ["bright", "bright", "dim", "dark", "dark", "dark", "dark"]);
  assert.deepEqual(at({ source: "torch" }, { size: 5, unit: "m" }).slice(0, 4), ["bright", "bright", "dim", "dark"], "20 ft is 6.096 m, 40 ft 12.192 m: on cells of 5 m, bright to the second, dim to the third");
  // a dim reach under half a cell lights nothing, not even the cell it is on; exactly half does
  assert.deepEqual(at({ bright: 2, dim: 2.49 }, { size: 5, unit: "ft" }), Array(7).fill("dark"));
  assert.deepEqual(at({ bright: 2, dim: 2.5 }, { size: 5, unit: "ft" }), ["bright", "dark", "dark", "dark", "dark", "dark", "dark"]);
  assert.deepEqual(at({ source: "campfire" }, { size: 6, unit: "mi" }), Array(7).fill("dark"), "a campfire does not light a hex of 6 miles");
  assert.deepEqual(at({ bright: 0, dim: 10 }, { size: 5, unit: "ft" }).slice(0, 4), ["dim", "dim", "dim", "dark"], "bright needs a reach above 0");
});

test("no grid, a unit that does not convert: the cells show their own light", () => {
  for (const grid of [null, { size: 5, unit: "paces" }, { size: 0, unit: "ft" }, { size: -5, unit: "ft" }]) {
    const r = flat("a..", [lamp("l", "m", { bright: 100 })], { legend: { a: "l" } }, { grid }).lightOnMap("m", undefined, {});
    assert.deepEqual([r.spreads, row(r), r.sources], [false, ["dark", "dark", "dark"], []], JSON.stringify(grid));
  }
  const r = flat("a..", [lamp("l", "m", { bright: 100 })], { legend: { a: "l" }, light: "bright" }, { grid: null }).lightOnMap("m", undefined, {});
  assert.deepEqual(row(r), ["bright", "bright", "bright"]);
  // a grid in a unit that converts, miles: a reach in feet is tiny
  assert.equal(flat("a..", [lamp("l", "m", { bright: 100 })], { legend: { a: "l" } }, { grid: { size: 1, unit: "mi" } }).lightOnMap("m", undefined, {}).spreads, true);
});

test("a cylinder and a sphere: the levels of the places alone", () => {
  const tube = world([room("ring", 0, 0, "a.....\n>", { light: "dim", legend: { a: "l" } }), lamp("l", "ring", { bright: 100 })], { map: { surface: { form: "cylinder", width: 6 } } });
  const r = tube.lightOnMap("m", undefined, {});
  assert.deepEqual([r.spreads, row(r), r.sources], [false, Array(6).fill("dim"), []]);
  const sf = surface({ form: "sphere", divisions: 2 }), rows = [];
  for (let y = 0; y < sf.height; y++) rows.push((y % 2 ? ">" : "") + Array.from({ length: sf.width }, (_, x) => (sf.cell(x, y) ? "." : " ")).join(""));
  const globe = world([{ id: "all", type: "location", parent: "m", origin: { x: 0, y: 0 }, shape: rows.join("\n"), light: "bright", legend: {} }], { map: { surface: { form: "sphere", divisions: 2 } } });
  const g = globe.lightOnMap("m", undefined, {});
  assert.equal(g.spreads, false);
  assert.equal(g.cells.length, 42);
  assert.ok(g.cells.every((c) => c.light === "bright"));
});

test("corners: lit when one way round is open, dark when both are closed", () => {
  const lit = (shape) => flat(shape, [lamp("l", "m", { bright: 100 })], { legend: { a: "l" } }).lightOnMap("m", undefined, {});
  assert.equal(lit("a#\n#.").at(1, 1), "dark", "both ways round the corner closed");
  assert.equal(lit("a#\n..").at(1, 1), "bright", "one way open");
  assert.equal(lit("a.\n#.").at(1, 1), "bright");
  assert.equal(lit("a.\n..").at(1, 1), "bright");
  // from the other end: symmetrical
  assert.equal(lit(".#\n#a").at(0, 0), "dark");
  assert.equal(lit(".#\n.a").at(0, 0), "bright");
  // hex: the line from a cell to the cell beyond two others, with a wall on one side
  const hex = (shape) => flat(shape, [lamp("l", "m", { bright: 100 })], { legend: { a: "l" } }).lightOnMap("m", undefined, {});
  assert.equal(hex("a..\n>...").at(0, 0), "bright");
});

test("a line that runs along a side is stopped when the side is closed and passes when it is open", () => {
  // hex, rows 1 and 3 shifted: the vertical line from (1,1) to (1,3) runs along the side between cells (1,2) and (2,2)
  const run = (mid) => flat(`....\n>.a..\n${mid}\n>.b..`, [lamp("l", "m", { bright: 100 }), lamp("l2", "m", { bright: 100 })], { legend: { a: "l", b: "l2" } })
    .lightOnMap("m", undefined, { flags: { "l2:lit": false } });
  assert.equal(run("....").at(1, 3), "bright", "both cells of the side are floor of one place: open");
  assert.equal(run("..#.").at(1, 3), "dark", "the side is the edge of a pillar: closed, and the line runs along it");
  assert.equal(run(".#..").at(1, 3), "dark", "the same side, with the pillar on its other side");
  assert.equal(run("#...").at(1, 3), "bright", "a pillar elsewhere in the row");
});

// ---- the line of light, against a brute force written straight from §13.12 ----
const prng = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** whether light goes from the centre of cell A to the centre of cell B on a plan of one place: the walls are the sides whose
 *  neighbour is not part of the plan. Two copies of the segment, shifted 1e-6 to either side, as the text says. */
function brute(shape, A, B) {
  const sh = DMShape.parse(shape), grid = DMShape.grid(sh.hex, sh.shifted);
  const walls = [];
  for (let y = 0; y < sh.h; y++) for (let x = 0; x < sh.rows[y].length; x++) {
    if (!sh.inside(x, y)) continue;
    for (const d of sh.dirs) { const [nx, ny] = grid.step(x, y, d); if (!sh.inside(nx, ny)) walls.push(grid.edge(x, y, d)); }
  }
  return lineClear(grid, walls, A, B);
}

/** the same, for any list of closed sides (as the four numbers of their ends) */
function lineClear(grid, walls, [ax, ay], [bx, by]) {
  const [px, py] = grid.centre(ax, ay), [qx, qy] = grid.centre(bx, by);
  const rx = qx - px, ry = qy - py, len = Math.hypot(rx, ry);
  // the common points of two segments: null, a point, or a stretch (its length)
  const common = (p, r, q, s) => {
    const den = r[0] * s[1] - r[1] * s[0], qp = [q[0] - p[0], q[1] - p[1]];
    if (Math.abs(den) < 1e-12) {
      if (Math.abs(qp[0] * r[1] - qp[1] * r[0]) > 1e-9 * Math.hypot(...r)) return null; // parallel, apart
      const rr = r[0] * r[0] + r[1] * r[1], t0 = (qp[0] * r[0] + qp[1] * r[1]) / rr, t1 = t0 + (s[0] * r[0] + s[1] * r[1]) / rr;
      const lo = Math.max(0, Math.min(t0, t1)), hi = Math.min(1, Math.max(t0, t1));
      return hi < lo ? null : (hi - lo) * Math.sqrt(rr);
    }
    const t = (qp[0] * s[1] - qp[1] * s[0]) / den, u = (qp[0] * r[1] - qp[1] * r[0]) / den;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? 0 : null;
  };
  const along = walls.some(([x1, y1, x2, y2]) => (common([px, py], [rx, ry], [x1, y1], [x2 - x1, y2 - y1]) ?? 0) > 1e-9);
  if (along) return false;
  const copy = (sign) => { const ox = (-ry / len) * 1e-6 * sign, oy = (rx / len) * 1e-6 * sign; return !walls.some(([x1, y1, x2, y2]) => common([px + ox, py + oy], [rx, ry], [x1, y1], [x2 - x1, y2 - y1]) !== null); };
  return copy(1) || copy(-1);
}

test("the line of light against a brute force, and symmetrical, on random square and hex plans", () => {
  for (const hex of [false, true]) {
    const random = prng(hex ? 7 : 3);
    let lit = 0, dark = 0;
    for (let plan = 0; plan < 60; plan++) {
      const W = 8, H = 8, grid = Array.from({ length: H }, () => Array.from({ length: W }, () => (random() < 0.3 ? "#" : ".")));
      const free = [];
      grid.forEach((r, y) => r.forEach((c, x) => { if (c === ".") free.push([x, y]); }));
      if (free.length < 2) continue;
      const A = free[Math.floor(random() * free.length)];
      let B = A;
      while (B === A) B = free[Math.floor(random() * free.length)];
      const shapeWith = (marks) => grid.map((r, y) => (hex && y % 2 ? ">" : "") + r.map((c, x) => marks.find(([[mx, my]]) => mx === x && my === y)?.[1] ?? c).join("")).join("\n");
      const shape = shapeWith([[A, "a"], [B, "b"]]);
      const w = flat(hex && !shape.startsWith(">") && !shape.includes("\n>") ? shape + "\n>" : shape, [lamp("la", "m", { bright: 1000 }), lamp("lb", "m", { bright: 1000 })], { legend: { a: "la", b: "lb" } });
      const only = (id, other) => w.lightOnMap("m", undefined, { flags: { [`${other}:lit`]: false } });
      const fromA = only("la", "lb"), fromB = only("lb", "la");
      for (const [x, y] of free) {
        assert.equal(fromA.at(x, y) === "bright", [x, y].join() === A.join() || brute(shape.replace(/[ab]/g, "."), A, [x, y]), `plan ${plan}: from ${A} to ${[x, y]}`);
        assert.equal(fromB.at(x, y) === "bright", [x, y].join() === B.join() || brute(shape.replace(/[ab]/g, "."), B, [x, y]), `plan ${plan}: from ${B} to ${[x, y]}`);
        fromA.at(x, y) === "bright" ? lit++ : dark++;
      }
      assert.equal(fromA.at(...B) === "bright", fromB.at(...A) === "bright", `plan ${plan}: ${A} and ${B}`);
    }
    assert.ok(lit > 500 && dark > 100, `a mix of lit and dark cells: ${lit} ${dark}`);
  }
});

test("the work is bounded: a reach of a million feet, thousands of lamps on a huge plan", () => {
  // a reach far beyond the plan lights what the plan holds, no more
  const small = flat("a.......\n........", [lamp("l", "m", { bright: 1000000 })], { legend: { a: "l" } }).lightOnMap("m", undefined, {});
  assert.ok(small.cells.every((c) => c.light === "bright"));
  assert.equal(small.truncated, false);
  // one fixture drawn on 360 cells of a plan of 8,100: every drawn cell is a source of its own, and more of them than the bound allows
  const N = 90, glyph = "\u0100", rows = Array.from({ length: N }, (_, y) => ".".repeat(N).replace(/./g, (c, x) => (y < 4 ? glyph : c)));
  const big = flat(rows.join("\n"), [lamp("many", "m", { bright: 1000000 })], { legend: { [glyph]: "many" } });
  const started = Date.now();
  const r = big.lightOnMap("m", undefined, {});
  assert.ok(Date.now() - started < 5000, "it does not freeze");
  assert.equal(r.truncated, true);
  assert.equal(r.sources.length, 1);
  assert.ok(r.skipped > 0 && r.sources[0].cells.length > 0, `${r.sources[0].cells.length} cells spread, ${r.skipped} left out`);
  assert.equal(r.sources[0].cells.length + r.skipped, 360, "each drawn cell is spread whole or left out");
  assert.ok(r.cells.every((c) => c.light === "bright"), "the cells that fit lit the plan");
  assert.ok(r.work <= MAX_LIGHT_WORK + 5000, `the work counted, one line over at most: ${r.work}`);
  assert.equal(MAX_LIGHT_WORK, 3000000);
  // an enormous lamp that is too dear is given up, and the small one after it still lights its corner
  const M = 170, floor = Array.from({ length: M }, (_, y) => (y === M - 1 ? "a" + ".".repeat(M - 2) + "b" : ".".repeat(M))).join("\n");
  const two = flat(floor, [lamp("huge", "m", { bright: 1e6 }), lamp("tiny", "m", { bright: 10 })], { legend: { a: "huge", b: "tiny" } }).lightOnMap("m", undefined, {});
  assert.equal(two.truncated, true);
  assert.deepEqual(two.sources.map((x) => x.id), ["tiny"]);
  assert.equal(two.skipped, 1);
  assert.equal(two.at(M - 1, M - 1), "bright");
  assert.equal(two.at(M - 3, M - 1), "bright");
  assert.equal(two.at(0, 0), "dark");
  // with dozens of lamps the same plan is whole
  const some = flat(rows.slice(0, 40).map((row) => row.slice(0, 40)).join("\n").replace(new RegExp(glyph, "g"), "."), [lamp("one", "m", { bright: 20 })], {});
  assert.equal(some.lightOnMap("m", undefined, {}).truncated, false);
});

test("the work counted bounds a sparse plan and a dense one, not the clock", () => {
  // one cell at x = 0, 900 cells at x = 500,000, a reach of 10 million feet: the lines cost the sides there are, not the columns
  const sparse = world([room("a", 0, 0, ".", { light: "dark" }), room("b", 500000, 0, ".".repeat(900), { light: "dark" }), lamp("l", "a", { bright: 1e7 })]).lightOnMap("m", undefined, {});
  assert.equal(sparse.cells.length, 901);
  assert.equal(sparse.truncated, false);
  assert.ok(sparse.work < MAX_LIGHT_WORK, `work ${sparse.work}`); // 901 lines, each trying the 1,802 sides: not 500,000 columns each
  assert.equal(sparse.at(0, 0), "bright");
  assert.equal(sparse.at(500000, 0), "dark", "between the two there is nothing: the edge of the plan");
  // a plan of 90,000 cells with walls, and 20 lamps of 1e6 ft: more than the bound, counted
  const rows = Array.from({ length: 300 }, (_, y) => Array.from({ length: 300 }, (_, x) => (x % 3 === 2 && y % 2 ? "#" : ".")).join("")).join("\n");
  const dense = flat(rows, Array.from({ length: 20 }, (_, i) => lamp(`l${i}`, "m", { bright: 1e6 }))).lightOnMap("m", undefined, {});
  assert.equal(dense.cells.length, 75000);
  assert.equal(dense.truncated, true);
  assert.equal(dense.skipped, 20);
  assert.deepEqual(dense.sources, []);
  assert.ok(dense.cells.every((c) => c.light === c.own), "no half-lit source");
  assert.ok(dense.work > 100000 && dense.work <= MAX_LIGHT_WORK + 5000, `work ${dense.work}`);
});

test("an undrawn source of a group is at the middle cell of its parts, on the first level that has any", () => {
  const parts = (l1, l2) => [
    { id: "g", type: "location", parent: "m", group: true, light: "dark" },
    { id: "p1", type: "location", parent: "g", origin: { x: 0, y: 0 }, shape: "...", ...(l1 ? { level: l1 } : {}) },
    { id: "p2", type: "location", parent: "g", origin: { x: 3, y: 0 }, shape: "...", ...(l2 ? { level: l2 } : {}) },
    lamp("fire", "g", { source: "campfire" }), { id: "guard", type: "npc", parent: "g" }, lamp("torch", "guard", { source: "torch" }),
  ];
  const r = world(parts()).lightOnMap("m", undefined, {});
  assert.deepEqual(r.sources.map((x) => [x.id, x.cells]), [["fire", [{ x: 2, y: 0 }]], ["torch", [{ x: 2, y: 0 }]]], "the first of two cells as far from the mean, in a group, for an npc's torch too");
  assert.deepEqual(row(r), ["bright", "bright", "bright", "bright", "bright", "bright"], "m is unbounded: the parts are neighbours");
  const levelled = (l1, l2) => world(parts(l1, l2), { map: { levels: [{ key: "ground", name: "G" }, { key: "upper", name: "U" }] } });
  assert.deepEqual(levelled("upper", "ground").lightOnMap("m", "ground", {}).sources.map((x) => x.id), ["fire", "torch"], "the first level in the order `levels` declares that has a part");
  assert.deepEqual(levelled("upper", "ground").lightOnMap("m", "upper", {}).sources, [], "not on the other");
  assert.deepEqual(levelled("upper", "upper").lightOnMap("m", "upper", {}).sources.map((x) => x.id), ["fire", "torch"]);
  assert.deepEqual(levelled("upper", "upper").lightOnMap("m", "ground", {}).sources, []);
});

test("a source drawn on the map's own shape lights from its cell, even where a child placed on the map covers it", () => {
  const w = world([room("c", 0, 0, ".", { light: "dark" }), lamp("l", "m", { bright: 10 })], { map: { shape: "a....", legend: { a: "l" }, light: "dark", bounded: true } });
  const r = w.lightOnMap("m", undefined, {});
  assert.deepEqual(r.sources.map((x) => [x.id, x.cells]), [["l", [{ x: 0, y: 0 }]]]);
  assert.equal(r.at(0, 0), "bright", "the cell of the child");
  assert.equal(r.cells.find((c) => c.x === 0).id, "c");
});

test("a hidden passage with two hidden sides lets light through once either is revealed", () => {
  const rooms = (door) => world([
    room("a", 0, 0, "L.D", { light: "dark", legend: { L: "l", D: "d" }, bounded: true }), room("b", 3, 0, "D..", { light: "dark", legend: { D: "d" }, bounded: true }),
    { id: "d", type: "passage", a: "a", b: "b", nature: "opening", ...door }, lamp("l", "a", { bright: 100 }), { id: "ev", type: "event", parent: "b" },
  ]);
  const both = { side_a: { visibility: "hidden" }, side_b: { visibility: "hidden", revealed_by: "ev" } };
  assert.equal(rooms(both).lightOnMap("m", undefined, {}).at(3, 0), "dark");
  assert.equal(rooms(both).lightOnMap("m", undefined, { flags: { "ev:done": true } }).at(3, 0), "bright", "one hidden side revealed is enough");
});

test("the line of light against a brute force on plans of several rooms: doors open and closed, walls, unbounded neighbours", () => {
  for (const hex of [false, true]) {
    const random = prng(hex ? 41 : 17), pick = (list) => list[Math.floor(random() * list.length)];
    let lit = 0, dark = 0, doorsOpen = 0, doorsShut = 0, unboundedPairs = 0;
    for (let plan = 0; plan < 40; plan++) {
      const grid = DMShape.grid(hex), BX = 3, BY = 2, SZ = 3;
      // the rooms: blocks of 3 × 3 cells, some missing, some with a pillar; the cells of the plan by global coordinates
      const rooms = [], at = new Map();
      for (let by = 0; by < BY; by++) for (let bx = 0; bx < BX; bx++) {
        if (random() < 0.15) continue;
        const room = { id: `r${bx}${by}`, bx, by, bounded: random() < 0.55, glyphs: new Map(), cells: [] };
        for (let y = 0; y < SZ; y++) for (let x = 0; x < SZ; x++) room.cells.push([bx * SZ + x, by * SZ + y]);
        if (random() < 0.3) room.cells.splice(Math.floor(random() * room.cells.length), 1); // a pillar
        room.cells.forEach(([x, y]) => at.set(`${x},${y}`, room));
        rooms.push(room);
      }
      if (rooms.length < 2) continue;
      const objects = [], doors = [], flags = {};
      const roomAt = (x, y) => at.get(`${x},${y}`);
      const tryDoor = (A, B) => { // a door between two cells that face each other, drawn in both rooms
        const ra = roomAt(...A), rb = roomAt(...B);
        if (!ra || !rb || ra === rb || ra.glyphs.has(A.join()) || rb.glyphs.has(B.join())) return;
        const k = doors.length, g = String.fromCharCode(0x300 + k);
        ra.glyphs.set(A.join(), [g, `d${k}`]); rb.glyphs.set(B.join(), [g, `d${k}`]);
        doors.push({ k, A, B });
        objects.push({ id: `d${k}`, type: "passage", a: ra.id, b: rb.id, nature: "door" });
        flags[`d${k}:open`] = random() < 0.5;
        flags[`d${k}:open`] ? doorsOpen++ : doorsShut++;
      };
      for (let by = 0; by < BY; by++) for (let bx = 0; bx < BX; bx++) {
        if (bx + 1 < BX && random() < 0.7) { const y = by * SZ + Math.floor(random() * SZ); tryDoor([bx * SZ + SZ - 1, y], [(bx + 1) * SZ, y]); }
        if (by + 1 < BY && random() < 0.7) {
          const x = bx * SZ + Math.floor(random() * SZ), y = by * SZ + SZ - 1, d = pick(grid.dirs.filter((n) => n.startsWith("down") || n === "down"));
          tryDoor([x, y], grid.step(x, y, d));
        }
      }
      // two lamps, each on a cell that holds nothing else
      const lampCells = [];
      for (const name of ["a", "b"]) {
        const free = rooms.flatMap((r) => r.cells.filter((c) => !r.glyphs.has(c.join())).map((c) => [r, c]));
        const [r, c] = pick(free);
        r.glyphs.set(c.join(), [name, `lamp-${name}`]);
        lampCells.push(c);
        objects.push(lamp(`lamp-${name}`, r.id, { bright: 1000 }));
      }
      for (const r of rooms) {
        const ox = r.bx * SZ, oy = r.by * SZ, rows = [];
        for (let y = 0; y < SZ; y++) {
          const text = Array.from({ length: SZ }, (_, x) => (!at.has(`${ox + x},${oy + y}`) || roomAt(ox + x, oy + y) !== r ? "#" : r.glyphs.get(`${ox + x},${oy + y}`)?.[0] ?? ".")).join("");
          rows.push((hex && (oy + y) % 2 === 1 ? ">" : "") + text);
        }
        objects.push({ id: r.id, type: "location", parent: "m", origin: { x: ox, y: oy }, shape: rows.join("\n"), light: "dark", bounded: r.bounded, legend: Object.fromEntries([...r.glyphs.values()]) });
      }
      const w = world(objects);
      // the closed sides, from the rules of §13.12 alone
      const open = new Set();
      for (const { A, B } of doors) if (flags[`d${doors.find((d) => d.A === A).k}:open`]) { open.add(`${A}>${B}`); open.add(`${B}>${A}`); }
      const walls = [];
      for (const r of rooms) for (const c of r.cells) for (const d of grid.dirs) {
        const n = grid.step(...c, d), o = roomAt(...n);
        if (o === r) continue;
        if (o && !r.bounded && !o.bounded) { unboundedPairs++; continue; }
        if (o && open.has(`${c}>${n}`)) continue;
        walls.push(grid.edge(...c, d));
      }
      const [A, B] = lampCells;
      const fromA = w.lightOnMap("m", undefined, { flags: { ...flags, "lamp-b:lit": false } }), fromB = w.lightOnMap("m", undefined, { flags: { ...flags, "lamp-a:lit": false } });
      for (const r of rooms) for (const c of r.cells) {
        const here = c.join();
        assert.equal(fromA.at(...c) === "bright", here === A.join() || lineClear(grid, walls, A, c), `${hex ? "hex" : "square"} plan ${plan}: from ${A} to ${c}`);
        assert.equal(fromB.at(...c) === "bright", here === B.join() || lineClear(grid, walls, B, c), `${hex ? "hex" : "square"} plan ${plan}: from ${B} to ${c}`);
        fromA.at(...c) === "bright" ? lit++ : dark++;
      }
      assert.equal(fromA.at(...B) === "bright", fromB.at(...A) === "bright", `plan ${plan}: symmetrical`);
    }
    assert.ok(lit > 100 && dark > 100 && doorsOpen > 10 && doorsShut > 10 && unboundedPairs > 10, `a mix: ${lit} ${dark} ${doorsOpen} ${doorsShut} ${unboundedPairs}`);
  }
});

test("a cell exactly at a reach is lit, from either end", () => {
  // hex cells of 49 m, a bright reach of 343 m: seven cells along a row, a distance that is not exact in floating point
  const at = (shape) => flat(shape, [lamp("l", "m", { bright: 343, unit: "m" })], { legend: { a: "l" } }, { grid: { size: 49, unit: "m" } }).lightOnMap("m", undefined, {});
  assert.equal(at(">a.......").at(7, 0), "bright");
  assert.equal(at(">.......a").at(0, 0), "bright");
  for (const size of [0.1, 0.3, 7, 49, 1 / 3]) for (const shape of ["a.......", ".......a"]) {
    const r = flat(shape, [lamp("l", "m", { bright: size * 7, unit: "m" })], { legend: { a: "l" } }, { grid: { size, unit: "m" } }).lightOnMap("m", undefined, {});
    assert.ok(r.cells.every((c) => c.light === "bright"), `size ${size}: ${shape}`);
  }
});

test("the line of light on plans of 40 × 40 cells with a few pillars, against a brute force", () => {
  const N = 40;
  for (const hex of [false, true]) {
    const random = prng(hex ? 5 : 9);
    for (let plan = 0; plan < 5; plan++) {
      const rows = Array.from({ length: N }, (_, y) => Array.from({ length: N }, (_, x) => (x === 20 && y === 20 ? "a" : random() < 0.01 ? "#" : ".")));
      const text = (marks) => rows.map((r, y) => (hex && y % 2 ? ">" : "") + r.join("")).join("\n");
      const w = flat(text(), [lamp("l", "m", { bright: 1000 })], { legend: { a: "l" } }).lightOnMap("m", undefined, {});
      const sh = DMShape.parse(text().replace("a", ".")), grid = DMShape.grid(sh.hex, sh.shifted), walls = [];
      for (let y = 0; y < sh.h; y++) for (let x = 0; x < sh.rows[y].length; x++) {
        if (sh.inside(x, y)) for (const d of sh.dirs) { const [nx, ny] = grid.step(x, y, d); if (!sh.inside(nx, ny)) walls.push(grid.edge(x, y, d)); }
      }
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        if (!sh.inside(x, y)) continue;
        const expected = (x === 20 && y === 20) || lineClear(grid, walls, [20, 20], [x, y]);
        assert.equal(w.at(x, y) === "bright", expected, `${hex ? "hex" : "square"} plan ${plan}: ${x},${y}`);
      }
    }
  }
});

test("large sources too dear to spread do not starve the small ones after them", () => {
  const M = 170, floor = Array.from({ length: M }, (_, y) => (y === M - 1 ? "abc" + ".".repeat(M - 5) + "dd" : ".".repeat(M))).join("\n");
  const lamps = [lamp("h1", "m", { bright: 1e6 }), lamp("h2", "m", { bright: 1e6 }), lamp("h3", "m", { bright: 1e6 }), lamp("mid", "m", { bright: 20 }), lamp("tiny", "m", { bright: 10 })];
  const r = flat(floor, lamps, { legend: { a: "h1", b: "h2", c: "h3", d: "mid" } }).lightOnMap("m", undefined, {});
  // mid is drawn on two cells; tiny is not drawn and is at the middle of the plan
  assert.deepEqual(r.sources.map((x) => [x.id, x.cells.length]), [["mid", 2], ["tiny", 1]], "in the order of the objects");
  assert.equal(r.truncated, true);
  assert.equal(r.skipped, 3);
  assert.equal(r.at(M - 1, M - 1), "bright");
  assert.equal(r.at(M - 3, M - 1), "bright");
  assert.ok(r.work <= MAX_LIGHT_WORK + 5000);
});

test("a source named under two keys lights from the cells of both (0.16)", () => {
  const w = flat("L........P", [lamp("lamp", "m", { bright: 5, dim: 5 }), { id: "post", type: "fixture", parent: "m" }], { legend: { L: "lamp", P: ["lamp", "post"] } }, { version: "0.16" });
  assert.deepEqual(row(w.lightOnMap("m", null, { flags: {} })), ["bright", "bright", ...Array(6).fill("dark"), "bright", "bright"]);
});
