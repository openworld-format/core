// Reading a world (SPEC §11, §13) and lifting a YAML folder (§14.3).
import test from "node:test";
import assert from "node:assert/strict";
import { readWorld, liftFolder, older } from "../src/index.js";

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
