// Hex maps that join up with themselves (SPEC §8.10): cylinders and spheres.
import test from "node:test";
import assert from "node:assert/strict";
import { surface, cellsOf, readWorld, DMShape } from "../src/index.js";

const SIDES = DMShape.HEX;
const dist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));

test("a cylinder joins its left side to its right one", () => {
  const c = surface({ form: "cylinder", width: 10 });
  assert.deepEqual(c.step(0, 2, "left"), [9, 2]);
  assert.deepEqual(c.step(9, 2, "right"), [0, 2]);
  assert.deepEqual(c.step(9, 3, "down-right"), [0, 4]);
  assert.deepEqual(c.step(3, 0, "up-left"), [2, -1]);
  assert.equal(surface({ form: "cylinder", width: 2 }), null);
  assert.equal(surface({ form: "torus" }), null);
});

for (const n of [1, 2, 3, 4, 5, 8, 13]) test(`a sphere of ${n} divisions is closed`, () => {
  const s = surface({ form: "sphere", divisions: n });
  const cells = cellsOf(s);
  assert.equal(cells.length, 10 * n * n + 2);
  assert.equal(cells.filter((c) => s.pentagon(...c)).length, 12);
  const spacing = [];
  for (const c of cells) {
    const around = SIDES.map((d) => s.step(...c, d)).filter(Boolean);
    assert.equal(around.length, s.pentagon(...c) ? 5 : 6, `${c} has ${around.length} sides`);
    assert.equal(new Set(around.map(String)).size, around.length, `${c} has a neighbour twice`);
    for (const a of around) {
      assert.deepEqual(s.cell(...a), a);
      assert.ok(SIDES.some((d) => String(s.step(...a, d)) === String(c)), `${a} does not lead back to ${c}`);
      spacing.push(dist(s.position(...c), s.position(...a)));
    }
    // the cells around are the nearest ones in space, in order: each one touches the next
    around.forEach((a, i) => assert.ok(SIDES.some((d) => String(s.step(...a, d)) === String(around[(i + 1) % around.length])), `${c}: ${a} and the next side do not touch`));
  }
  if (n > 1) assert.ok(Math.min(...spacing) > 0.75 && Math.max(...spacing) < 1.25, `cells are ${Math.min(...spacing)} to ${Math.max(...spacing)} apart`);
  assert.deepEqual(s.position(...cells[0]).map((v) => Math.round(v * 1e6) / 1e6 + 0), [0, Math.round(s.radius * 1e6) / 1e6, 0]);
});

test("directions on a sphere follow the way the next cell lies", () => {
  const n = 8, s = surface({ form: "sphere", divisions: n }), w = DMShape.COMPASS8;
  for (const [x, y] of cellsOf(s)) {
    if (y === 0 || y === 3 * n) continue;
    const p = s.position(x, y), r = Math.hypot(...p);
    const east = [p[2], 0, -p[0]], el = Math.hypot(...east), north = [-p[0] * p[1], r * r - p[1] * p[1], -p[2] * p[1]], nl = Math.hypot(...north);
    for (const d of SIDES) {
      const c = s.step(x, y, d);
      if (!c) continue;
      const q = s.position(...c).map((v, i) => v - p[i]), dot = (a, l) => a.reduce((t, v, i) => t + v * q[i], 0) / l;
      const bearing = (Math.atan2(dot(east, el), dot(north, nl)) * 180) / Math.PI;
      const said = w.indexOf(DMShape.toCompass(s.side(x, y, d), "n")) * 45;
      const off = Math.abs(((bearing - said + 540) % 360) - 180);
      assert.ok(off < 60, `${x},${y} ${d}: says ${said}°, lies at ${Math.round(bearing)}°`);
    }
  }
});

const loc = (id, origin, shape, more = {}) => ({ id, type: "location", name: id, parent: "world", origin, shape, ...more });
const world = (sf, ...objects) => readWorld({ version: "0.14", world: { title: "t" }, objects: [{ id: "world", type: "location", bounded: false, surface: sf }, ...objects] });

test("neighbours and passages across the join of a cylinder", () => {
  const w = world({ form: "cylinder", width: 6 },
    loc("west", { x: 0, y: 0 }, "D.\n>.."), loc("east", { x: 4, y: 0 }, ".D\n>..", { legend: { D: "ferry" } }), loc("middle", { x: 2, y: 0 }, "..\n>.."),
    { id: "ferry", type: "passage", nature: "opening", a: "west", b: "east" });
  w.get("west").legend = { D: "ferry" };
  assert.deepEqual(w.neighbours("west").map((n) => n.id).sort(), ["east", "middle"]);
  assert.deepEqual(w.neighbours("west").find((n) => n.id === "east").directions.sort(), ["sw", "w"]);
  assert.equal(w.direction(w.get("ferry"), "a"), "w");
  assert.equal(w.direction(w.get("ferry"), "b"), "e");
  // the same world, flat: nothing joins them
  const flat = world(undefined, loc("west", { x: 0, y: 0 }, "..\n>.."), loc("east", { x: 4, y: 0 }, "..\n>.."));
  assert.deepEqual(flat.neighbours("west"), []);
});

test("a place across a join of the map has no wall along it", () => {
  const w = world({ form: "cylinder", width: 6 }, loc("ring", { x: 0, y: 0 }, "......\n>"));
  const sh = w.shapeOf("ring");
  assert.deepEqual(DMShape.outward(sh, 0, 0), ["up-right", "down-right", "down-left", "up-left"]);
});

test("a pole is a place like any other, and every way from it is south", () => {
  const n = 2, s = surface({ form: "sphere", divisions: n }), cells = cellsOf(s);
  const [px, py] = cells[0];
  const rest = cells.filter(([, y]) => y === 1).map(([x, y], i) => loc(`r${i}`, { x, y }, ">."));
  const w = world({ form: "sphere", divisions: n }, loc("pole", { x: px, y: py }, ".\n>"), ...rest);
  assert.equal(w.neighbours("pole").length, 5);
  assert.deepEqual(w.neighbours("pole").flatMap((x) => x.directions), ["s", "s", "s", "s", "s"]);
  assert.equal(w.neighbours("r0").length, 3);
  assert.ok(w.neighbours("r0").find((x) => x.id === "pole").directions.every((d) => d.startsWith("n")));
});
