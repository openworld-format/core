// Reading a world (SPEC §11, §13) and lifting a YAML folder (§14.3).
import test from "node:test";
import assert from "node:assert/strict";
import { readWorld, liftFolder, older, DMShape } from "../src/index.js";

const doc = { format: "openworld", version: "0.7", world: { title: "t", grid: { size: 5, unit: "ft" } }, objects: [
  { id: "village", type: "location" },
  { id: "inn", type: "location", parent: "village", access: "passages" },
  { id: "hall", type: "location", parent: "inn", origin: { x: 0, y: 0 }, shape: ".D.\n...\n.S.", legend: { D: "door", S: "stairs" } },
  { id: "cellar", type: "location", parent: "inn" },
  { id: "door", type: "passage", nature: "door", a: "village", b: "hall", side_a: { direction: "s" } },
  { id: "stairs", type: "passage", nature: "stairs", a: "hall", b: "cellar", flow: "a-to-b", side_a: { direction: "down" }, side_b: { direction: "up" } },
  { id: "wolves", type: "mob", template: true, name: "Wolves", creatures: [{ name: "Wolf", count: 3 }] },
  { id: "pack", type: "mob", from: "wolves", parent: "cellar", name: "Hungry wolves" },
  { id: "rumour", type: "clue", parent: "pack", content: "c", targets: ["cellar"] },
] };

test("templates, parents and inheritance", () => {
  const w = readWorld(doc);
  assert.equal(w.root.id, "village");
  assert.equal(w.get("pack").name, "Hungry wolves");
  assert.deepEqual(w.get("pack").creatures, [{ name: "Wolf", count: 3 }]);
  assert.equal(w.get("pack").template, undefined);
  assert.deepEqual(w.ancestors("hall").map((o) => o.id), ["village", "inn"]);
  assert.ok(w.within("rumour", "inn"));
  assert.deepEqual(w.inherit("hall", "grid"), { size: 5, unit: "ft" });
  assert.equal(w.locationOf("rumour"), "cellar");
  assert.equal(w.locationOf("door"), "village");
  assert.deepEqual(w.cluesPointingTo("cellar").map((o) => o.id), ["rumour"]);
});

test("exits, directions and where a passage is drawn", () => {
  const w = readWorld(doc);
  const ex = w.exits("hall");
  assert.deepEqual(ex.map((e) => [e.passage.id, e.direction, e.crossable]), [["door", "n", true], ["stairs", "down", true]]);
  assert.deepEqual(w.exits("cellar").map((e) => e.crossable), [false]);
  assert.equal(w.wallEdge(w.get("door"), "b"), "up");
  assert.equal(w.wallEdge(w.get("stairs"), "a"), null, "stairs going down stay in the floor (0.6)");
  assert.equal(readWorld({ ...doc, version: "0.5" }).wallEdge(w.get("stairs"), "a"), "down", "before 0.6 they are in the wall");
  assert.deepEqual(w.exitsThroughDescendants("inn").map((e) => e.passage.id), ["door"]);
});

test("lifting a folder", () => {
  const { world, problems } = liftFolder([
    { path: "places/inn.yaml", data: { id: "inn", type: "location", parent: "v", contents: [{ id: "c", type: "clue", content: "x" }] } },
    { path: "world.yaml", data: { format: "openworld", version: "0.7", world: { title: "t" } } },
    { path: "places/v.yaml", data: { id: "v", type: "location" } },
  ]);
  assert.deepEqual(problems, []);
  assert.deepEqual(world.objects.map((o) => [o.id, o.parent]), [["inn", "v"], ["c", "inn"], ["v", undefined]]);
  assert.equal(liftFolder([]).world, null);
});

test("versions compare as numbers", () => {
  assert.ok(older("0.9", "0.10"));
  assert.ok(!older("0.7", "0.7"));
});

// the inn of SPEC §8.6: three rooms below, a hallway and two bedrooms above, on one grid
const inn = (extra = {}) => ({ format: "openworld", version: "0.8", world: { title: "t" }, objects: [
  { id: "village", type: "location" },
  { id: "inn", type: "location", parent: "village", access: "passages", ...extra },
  { id: "entrance", type: "location", parent: "inn", origin: { x: 0, y: 0 }, shape: "...\n...", level: "ground" },
  { id: "common", type: "location", parent: "inn", origin: { x: 3, y: 0 }, shape: "...\n...", level: "ground" },
  { id: "hallway", type: "location", parent: "inn", origin: { x: 3, y: 0 }, shape: "...\n...", level: "upper" },
  { id: "room1", type: "location", parent: "inn", origin: { x: 0, y: 0 }, shape: "...\n...", level: "upper" },
  { id: "d1", type: "passage", nature: "door", a: "entrance", b: "common" },
  { id: "st", type: "passage", nature: "stairs", a: "common", b: "hallway", side_a: { direction: "up" }, side_b: { direction: "down" } },
  { id: "d2", type: "passage", nature: "door", a: "hallway", b: "room1" },
] });

test("levels (0.8)", () => {
  const w = readWorld(inn({ levels: [{ key: "ground", name: "Ground floor" }, { key: "upper", name: "Upstairs" }] }));
  assert.deepEqual(w.levels("inn").map((l) => [l.key, l.rooms.map((o) => o.id)]), [["ground", ["entrance", "common"]], ["upper", ["hallway", "room1"]]]);
  assert.equal(w.levelIndex("room1"), 1);
  assert.equal(w.levelIndex("village"), null);
  assert.equal(w.vertical(w.get("st"), "b"), "down");
  assert.equal(w.vertical({ side_b: { direction: "up" } }, "a"), "down", "the other side, turned round");
  assert.equal(w.across(w.get("st"), "a"), null, "rooms on two levels do not face each other");
  const flat = readWorld(inn());
  assert.deepEqual(flat.levels("inn").map((l) => l.rooms.length), [4]);
});

test("levels inferred from the passages", () => {
  const w = readWorld(inn());
  assert.deepEqual(w.inferLevels("inn"), [{ height: 0, rooms: ["entrance", "common"] }, { height: 1, rooms: ["hallway", "room1"] }]);
  const down = inn();
  down.objects[7] = { ...down.objects[7], side_a: { direction: "down" }, side_b: undefined };
  assert.deepEqual(readWorld(down).inferLevels("inn").map((l) => l.rooms), [["hallway", "room1"], ["entrance", "common"]]);
  const noStairs = inn();
  noStairs.objects.splice(7, 1);
  assert.equal(readWorld(noStairs).inferLevels("inn"), null);
});

test("entering a place (0.9): entry, the way in from where you are, else the first entrance", () => {
  const doc = { format: "openworld", version: "0.9", world: { title: "t" }, objects: [
    { id: "village", type: "location" },
    { id: "street", type: "location", parent: "village" },
    { id: "yard", type: "location", parent: "village" },
    { id: "inn", type: "location", parent: "village", access: "passages" },
    { id: "floor", type: "location", parent: "inn", access: "passages" },
    { id: "cellar", type: "location", parent: "floor" },
    { id: "common", type: "location", parent: "floor" },
    { id: "stable", type: "location", parent: "floor" },
    { id: "door", type: "passage", a: "street", b: "common" },
    { id: "back", type: "passage", a: "yard", b: "stable" },
    { id: "side", type: "passage", a: "yard", b: "common" },
  ] };
  const W = readWorld(doc);
  assert.equal(W.entryOf("inn"), "common");
  assert.deepEqual(W.waysInto("inn", "street").map((w) => w.passage.id), ["door"]);
  assert.deepEqual(W.waysInto("inn", "yard").map((w) => `${w.passage.id}:${w.end}`), ["back:b", "side:b"]);
  assert.deepEqual(W.waysInto("inn", "common"), []);
  doc.objects[3].entry = "stable";
  assert.equal(readWorld(doc).entryOf("inn"), "stable");
  assert.equal(readWorld(doc).entryOf("common"), "common");
});

test("a site with an origin and no shape stands on one cell (0.9)", () => {
  const W = readWorld({ format: "openworld", version: "0.9", world: { title: "t" }, objects: [
    { id: "vale", type: "location" },
    { id: "road", type: "location", parent: "vale", origin: { x: 0, y: 0 }, shape: "..\n>..", legend: {} },
    { id: "town", type: "location", parent: "vale", site: "village", origin: { x: 2, y: 1 } },
    { id: "hut", type: "location", parent: "vale", site: "camp", origin: { x: 3, y: 0 } },
  ] });
  assert.ok(W.isSiteMark(W.get("town")));
  assert.equal(W.shapeOf("town").hex, true);
  assert.equal(W.shapeOf("town").shifted(0), true);
  assert.equal(W.shapeOf("hut").shifted(0), false);
  assert.equal(W.shapeOf("vale"), null);
});

test("unbounded places and their neighbours (0.10)", () => {
  const w = readWorld({ format: "openworld", version: "0.10", world: { title: "t" }, objects: [
    { id: "village", type: "location", bounded: false },
    { id: "street", type: "location", parent: "village", origin: { x: 0, y: 0 }, shape: "....\n...." },
    { id: "paddock", type: "location", parent: "village", origin: { x: 0, y: 2 }, shape: ".." },
    { id: "garden", type: "location", parent: "village", origin: { x: 2, y: 2 }, shape: "..", bounded: false },
    { id: "inn", type: "location", parent: "village", origin: { x: 4, y: 0 }, shape: "..\n..", bounded: true },
    { id: "far", type: "location", parent: "village", origin: { x: 0, y: 5 }, shape: "." },
    { id: "cellar", type: "location", parent: "inn", origin: { x: 0, y: 0 }, shape: "." },
  ] });
  assert.equal(w.bounded("street"), false);
  assert.equal(w.bounded("inn"), true);
  assert.equal(w.bounded("cellar"), true); // inherits from the inn
  assert.deepEqual(w.neighbours("street").map((n) => n.id), ["paddock", "garden"]);
  assert.deepEqual(w.neighbours("street")[0].directions, ["s"]);
  assert.equal(w.neighbours("street")[0].edges.length, 2);
  assert.deepEqual(w.neighbours("paddock").map((n) => n.id), ["street", "garden"]);
  assert.deepEqual(w.neighbours("inn"), []); // bounded: none, and the street does not count it
  assert.deepEqual(w.neighbours("far"), []);
  // before 0.10 everything is bounded
  const old = readWorld({ format: "openworld", version: "0.9", world: { title: "t" }, objects: [
    { id: "v", type: "location", bounded: false },
    { id: "a", type: "location", parent: "v", origin: { x: 0, y: 0 }, shape: "." },
    { id: "b", type: "location", parent: "v", origin: { x: 1, y: 0 }, shape: "." },
  ] });
  assert.equal(old.bounded("a"), true);
  assert.deepEqual(old.neighbours("a"), []);
});

test("neighbours on a hex grid, and a site on one cell (0.10)", () => {
  const w = readWorld({ format: "openworld", version: "0.10", world: { title: "t" }, objects: [
    { id: "vale", type: "location", bounded: false },
    { id: "north", type: "location", parent: "vale", origin: { x: 0, y: 0 }, shape: "...\n>" },
    { id: "south", type: "location", parent: "vale", origin: { x: 0, y: 1 }, shape: ">..." },
    { id: "hamlet", type: "location", parent: "vale", origin: { x: 3, y: 0 }, site: "village" },
  ] });
  const n = w.neighbours("north");
  assert.deepEqual(n.map((x) => x.id), ["south", "hamlet"]);
  // three cells above three shifted ones: each touches one or two below
  assert.equal(n[0].edges.length, 5);
  assert.deepEqual(n[1].directions, ["e"]);
  assert.deepEqual(w.neighbours("hamlet").map((x) => x.id), ["north", "south"]);
});

test("kinds of ground (0.11)", () => {
  const doc = (version, kinds) => ({ format: "openworld", version, world: { title: "W", kinds }, objects: [
    { id: "root", type: "location", name: "Root" },
    { id: "shelf", type: "location", name: "Shelf", parent: "root", ground: "ice-shelf" },
    { id: "wood", type: "location", name: "Wood", parent: "root", ground: "forest" },
    { id: "field", type: "location", name: "Field", parent: "root", ground: "grassland" },
  ] });
  const w = readWorld(doc("0.11", { "ice-shelf": { name: "Ice shelf", moves: "difficult", color: "#dfeef5", notes: "Slippery." }, forest: { moves: "impassable" } }));
  assert.equal(w.kind("ice-shelf").name, "Ice shelf");
  assert.equal(w.kind("ice-shelf").declared, true);
  assert.equal(w.kind("ice-shelf").builtin, false);
  assert.equal(w.kind("forest").moves, "impassable");
  assert.equal(w.kind("forest").color, "#4f8a45");
  assert.equal(w.kind("forest").name, "forest");
  assert.equal(w.kind("nowhere"), null);
  assert.equal(w.movesOn("wood"), "impassable");
  assert.equal(w.movesOn("shelf"), "difficult");
  assert.equal(w.movesOn("field"), "open");
  assert.equal(w.movesOn("root"), "open");
  assert.ok(w.kinds().some((k) => k.key === "ice-shelf"));
  // before 0.11, kinds are not read and ground does not move
  const old = readWorld(doc("0.10", { forest: { moves: "impassable" } }));
  assert.equal(old.kind("forest").moves, "difficult");
  assert.equal(old.movesOn("wood"), "open");
});

test("groups, footprints and side entrances (0.12)", () => {
  const doc = (version) => ({ format: "openworld", version, world: { title: "W" }, objects: [
    { id: "vale", type: "location", name: "Vale", bounded: false, shape: "....\n>....\n....\n>....\n" },
    { id: "wood", type: "location", name: "The Wood", parent: "vale", group: true, ground: "forest" },
    { id: "w1", type: "location", parent: "wood", shape: "..\n>", origin: { x: 0, y: 0 } },
    { id: "w2", type: "location", parent: "wood", shape: ">..", origin: { x: 0, y: 1 }, ground: "marsh" },
    { id: "field", type: "location", name: "Field", parent: "vale", shape: "..\n>..", origin: { x: 2, y: 0 }, ground: "grassland" },
    { id: "town", type: "location", name: "Town", parent: "vale", site: "town", origin: { x: 0, y: 2 }, footprint: "..\n>.", bounded: true },
    { id: "hill", type: "location", name: "Hill", parent: "vale", shape: "..", origin: { x: 2, y: 2 } },
    { id: "caves", type: "location", name: "Caves", parent: "vale" },
    { id: "mouth", type: "passage", a: "hill", b: "caves", nature: "path", side_a: { direction: "w" } },
  ] });
  const w = readWorld(doc("0.12"));
  assert.equal(w.isGroup("wood"), true);
  assert.equal(w.groupOf("w1"), "wood");
  assert.equal(w.mapOf("w1"), "vale");
  assert.deepEqual(w.placedOn("vale").map((o) => o.id), ["w1", "w2", "field", "town", "hill"]);
  // a part's ground is its own, else its group's
  assert.equal(w.groundOf("w1"), "forest");
  assert.equal(w.groundOf("w2"), "marsh");
  assert.equal(w.movesOn("w1"), "difficult");
  // neighbours across groups
  assert.deepEqual(w.neighbours("w1").map((n) => n.id).sort(), ["field", "w2"]);
  assert.ok(w.neighbours("field").some((n) => n.id === "w1"));
  // a footprint covers several cells of the map
  const t = w.shapeOf("town");
  assert.equal(t.hex, true);
  assert.equal([t.inside(0, 0), t.inside(1, 0), t.inside(0, 1), t.inside(1, 1)].join(), "true,true,true,false");
  // going to the group from the field puts the party in the part beside it
  assert.equal(w.arrive("wood", "field"), "w1");
  assert.equal(w.arrive("wood", "hill"), "w2");
  assert.equal(w.arrive("field", "w1"), "field");
  // a passage on a cell with no outer edge there, on the side its compass direction names
  const w2 = readWorld({ ...doc("0.12"), objects: doc("0.12").objects.map((o) => (o.id === "hill" ? { ...o, shape: ".A.\n>", legend: { A: "mouth" } } : o)) });
  assert.equal(w2.wallEdge(w2.passages[0], "a"), "left");
  const w11 = readWorld({ ...doc("0.11"), objects: doc("0.11").objects.map((o) => (o.id === "hill" ? { ...o, shape: ".A.\n>", legend: { A: "mouth" } } : o)) });
  assert.equal(w11.wallEdge(w11.passages[0], "a"), null);
  // before 0.12, groups are ordinary places
  const old = readWorld(doc("0.11"));
  assert.equal(old.isGroup("wood"), false);
  assert.deepEqual(old.placedOn("vale").map((o) => o.id), ["field", "town", "hill"]);
});

test("grid geometry without a shape", async () => {
  const { DMShape } = await import("../src/index.js");
  const sq = DMShape.grid(false);
  assert.deepEqual(sq.centre(2, 3), [2.5, 3.5]);
  assert.deepEqual(sq.cellAt(2.9, 3.1), [2, 3]);
  const hx = DMShape.grid(true);
  for (const [x, y] of [[0, 0], [3, 1], [4, 2], [7, 5]]) assert.deepEqual(hx.cellAt(...hx.centre(x, y)), [x, y]);
  assert.equal(hx.corners(1, 1).length, 6);
  assert.deepEqual(hx.step(2, 1, "up-right"), [3, 0]); // a shifted row
  // a shape's geometry is the grid's, with its own shifted rows
  const s = DMShape.parse(".A.\n>...");
  assert.deepEqual(s.centre(1, 1), DMShape.grid(true).centre(1, 1));
  assert.deepEqual(s.cellAt(...s.centre(2, 1)), [2, 1]);
});

// shared cells (0.16): a legend value may be a list of ids
const shared = (objects, version = "0.16") => readWorld({ format: "openworld", version, world: { title: "t" }, objects: [
  { id: "g", type: "location" },
  ...objects,
] });
const room = (id, origin, shape, legend) => ({ id, type: "location", parent: "g", origin, shape, legend });
const door = (id, a, b, extra = {}) => ({ id, type: "passage", nature: "door", a, b, ...extra });

test("a corner cell with two doors to two neighbours on the grid: each finds its own side (0.16)", () => {
  const w = shared([
    room("c", { x: 0, y: 0 }, "..\n.X", { X: ["east-door", "south-door"] }),
    room("e", { x: 2, y: 1 }, "E.", { E: "east-door" }),
    room("s", { x: 1, y: 2 }, "S", { S: "south-door" }),
    door("east-door", "c", "e"), door("south-door", "c", "s"),
  ]);
  assert.equal(w.direction(w.get("east-door"), "a"), "e");
  assert.equal(w.direction(w.get("south-door"), "a"), "s");
  assert.equal(w.wallEdge(w.get("east-door"), "a"), "right");
  assert.equal(w.wallEdge(w.get("south-door"), "a"), "down");
});

test("a corner cell with two doors and written directions (0.16)", () => {
  const w = shared([
    room("c", { x: 0, y: 0 }, "..\n.X", { X: ["east-door", "south-door"] }),
    { id: "n1", type: "location" }, { id: "n2", type: "location" },
    door("east-door", "c", "n1", { side_a: { direction: "e" } }), door("south-door", "c", "n2", { side_a: { direction: "s" } }),
  ]);
  assert.equal(w.derive(w.get("east-door"), "a").reason, "ambiguous");
  assert.equal(w.wallEdge(w.get("east-door"), "a"), "right");
  assert.equal(w.wallEdge(w.get("south-door"), "a"), "down");
});

test("a door and a trap in one cell are both found in it (0.16)", () => {
  const w = shared([
    room("r", { x: 0, y: 0 }, "...\n.D.", { D: ["door", "trap"] }),
    { id: "trap", type: "trap", parent: "r" },
    { id: "out", type: "location", parent: "g" },
    door("door", "r", "out", { side_a: { direction: "s" } }),
  ]);
  const sh = w.shapeOf("r"), legend = w.get("r").legend;
  assert.deepEqual(DMShape.idsAt(legend, "D"), ["door", "trap"]);
  assert.deepEqual(DMShape.cellsOfId(sh, legend, "door"), [[1, 1]]);
  assert.deepEqual(DMShape.cellsOfId(sh, legend, "trap"), [[1, 1]]);
  assert.equal(DMShape.glyphFor(legend, "trap"), "D");
  assert.equal(w.direction(w.get("door"), "a"), "s");
});

test("single ids behave as before", () => {
  const legend = { A: "a", B: ["b", "c"] };
  assert.deepEqual(DMShape.legendIds("a"), ["a"]);
  assert.deepEqual(DMShape.legendIds(["b", "c"]), ["b", "c"]);
  assert.deepEqual(DMShape.legendIds(undefined), []);
  assert.deepEqual(DMShape.idsAt(legend, "A"), ["a"]);
  assert.deepEqual(DMShape.idsAt(legend, "Z"), []);
  assert.equal(DMShape.glyphFor(legend, "a"), "A");
  assert.equal(DMShape.glyphFor(legend, "c"), "B");
  assert.equal(DMShape.glyphFor(legend, "z"), null);
  const w = readWorld(doc);
  assert.equal(w.direction(w.get("door"), "b"), "n");
});

test("an id under several keys: a pit across three cells sharing one cell with a door (0.16)", () => {
  const w = shared([
    room("r", { x: 0, y: 0 }, "P..\nPX.\nP..", { P: "pit", X: ["pit", "door"] }),
    { id: "pit", type: "trap", parent: "r" },
    { id: "out", type: "location", parent: "g" },
    door("door", "r", "out"),
  ]);
  const sh = w.shapeOf("r"), legend = w.get("r").legend;
  assert.deepEqual(DMShape.glyphsFor(legend, "pit"), ["P", "X"]);
  assert.equal(DMShape.glyphFor(legend, "pit"), "P");
  assert.deepEqual(DMShape.glyphsFor(legend, "door"), ["X"]);
  assert.deepEqual(DMShape.glyphsFor(legend, "none"), []);
  assert.equal(DMShape.cellsOfId(sh, legend, "pit").length, 4);
  assert.deepEqual(DMShape.cellsOfId(sh, legend, "door"), [[1, 1]]);
  assert.equal(w.derive(w.get("door"), "a").reason, "floor", "one cell, no outer edge");
});

test("a passage under two keys takes the edge both its cells share, and faces the other end's cells under two keys (0.16)", () => {
  const w = shared([
    room("c", { x: 0, y: 0 }, "A.\nB.", { A: "dr", B: ["dr", "post"] }),
    { id: "post", type: "fixture", parent: "c" },
    room("e", { x: -1, y: 0 }, "E\nF", { E: "dr", F: ["dr", "other"] }),
    { id: "other", type: "fixture", parent: "e" },
    door("dr", "c", "e"),
  ]);
  assert.equal(w.wallEdge(w.get("dr"), "a"), "left");
  assert.equal(w.direction(w.get("dr"), "a"), "w");
});
