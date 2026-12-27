// upgrade(): one test per version step, the no-op, purity, and the fixtures against the schema.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import Ajv2020 from "ajv/dist/2020.js";
import { upgrade, FORMAT_VERSION } from "../src/index.js";

const world = (version, objects) => ({ format: "openworld", version, world: { title: "x" }, objects });
const codes = (r) => r.notes.map((n) => n.code);
const fixture = (name) => { const url = new URL(`./fixtures/${name}`, import.meta.url); return JSON.parse(name.endsWith(".gz") ? gunzipSync(readFileSync(url)) : readFileSync(url)); };

test("the result declares the current version, and says so first", () => {
  const r = upgrade(world("0.12", [{ id: "r", type: "location" }]));
  assert.equal(FORMAT_VERSION, "0.19");
  assert.equal(r.world.version, "0.19");
  assert.deepEqual(r.notes, [{ code: "version", args: ["0.12", "0.19"], text: "This world was written for version 0.12 of the format; it is saved in version 0.19." }]);
  assert.equal(r.story, null);
});

test("a world already current comes back unchanged, with no notes", () => {
  const doc = world("0.19", [{ id: "r", type: "location", extra: { kept: true } }, { id: "d", type: "passage", nature: "door", a: "r", b: "r" }]);
  const r = upgrade(doc);
  assert.deepEqual(r.world, doc);
  assert.notEqual(r.world, doc);
  assert.deepEqual(r.notes, []);
  assert.equal(r.story, null);
});

test("the world given is never changed", () => {
  const doc = world("0.3", [
    { id: "r", type: "location", shape: "._", legend: { _: "t" } }, { id: "t", type: "trap", parent: "r" },
    { id: "d", type: "passage", nature: "door", a: "r", b: "r2" }, { id: "r2", type: "location", parent: "r", bounded: false },
    { id: "c", type: "clue", parent: "r", node: "n1" }, { id: "q", type: "quest" }, { id: "n1", type: "node", parent: "q" }]);
  const before = JSON.stringify(doc);
  const r = upgrade(doc);
  assert.equal(JSON.stringify(doc), before);
  assert.equal(doc.version, "0.3");
  assert.notDeepEqual(r.world, doc);
});

test("0.4: a door, gate or trapdoor without closure is written open", () => {
  const r = upgrade(world("0.3", [
    { id: "a", type: "location" },
    { id: "d", type: "passage", nature: "door", a: "a", b: "a" }, { id: "g", type: "passage", nature: "gate", closure: "locked", a: "a", b: "a" },
    { id: "p", type: "passage", nature: "path", a: "a", b: "a" }]));
  const by = Object.fromEntries(r.world.objects.map((o) => [o.id, o]));
  assert.equal(by.d.closure, "open");
  assert.equal(by.g.closure, "locked");
  assert.equal(by.p.closure, undefined);
  assert.deepEqual(r.notes[1], { code: "closure-open", args: [1, "0.3"], text: "1 doors had no closure: written “open”, as version 0.3 meant." });
});

test("0.5: a key _ gets another character, in the legend and the plan", () => {
  const r = upgrade(world("0.4", [{ id: "r", name: "Crypt", type: "location", shape: "._.\n...", legend: { _: "t" } }, { id: "t", type: "trap", parent: "r" }]));
  const loc = r.world.objects[0];
  assert.ok(!("_" in loc.legend));
  assert.ok(!loc.shape.includes("_"));
  const c = Object.keys(loc.legend)[0];
  assert.equal(loc.legend[c], "t");
  assert.equal(loc.shape, `.${c}.\n...`);
  assert.deepEqual(r.notes[1], { code: "glyph-renamed", args: ["Crypt", c], text: `In Crypt, the character “_” (a road since 0.5) is now “${c}”.` });
});

test("0.5: a terrain key _ is renamed too", () => {
  const r = upgrade(world("0.4", [{ id: "r", name: "Heath", type: "location", shape: "_.", terrain: { _: "difficult" } }]));
  assert.ok(!("_" in r.world.objects[0].terrain));
  assert.equal(codes(r)[1], "glyph-renamed");
});

test("0.5: a _ in both legend and terrain becomes one character, with one note", () => {
  const r = upgrade(world("0.4", [{ id: "r", name: "Fen", type: "location", shape: "._.", legend: { _: "t" }, terrain: { _: "difficult" } }, { id: "t", type: "trap", parent: "r" }]));
  const loc = r.world.objects[0], c = Object.keys(loc.legend)[0];
  assert.deepEqual(Object.keys(loc.terrain), [c]);
  assert.equal(loc.legend[c], "t");
  assert.equal(loc.terrain[c], "difficult");
  assert.equal(loc.shape, `.${c}.`);
  assert.deepEqual(codes(r), ["version", "glyph-renamed"]);
});

test("0.6: stairs against a wall are named, and nothing is moved", () => {
  const objects = [
    { id: "r", type: "location", shape: ".S.\n...", legend: { S: "s" } }, { id: "r2", type: "location", parent: "r" },
    { id: "s", type: "passage", name: "Back stairs", nature: "stairs", a: "r", b: "r2", side_a: { direction: "up" }, side_b: { direction: "down" } }];
  const r = upgrade(world("0.5", objects));
  assert.equal(r.notes[1].code, "stairs-in-floor");
  assert.deepEqual(r.notes[1].args, ["Back stairs"]);
  assert.match(r.notes[1].text, /: Back stairs\. If one was/);
  assert.deepEqual(r.world.objects, objects);
});

test("0.6: stairs in the floor need no note", () => {
  const r = upgrade(world("0.5", [
    { id: "r", type: "location", shape: "...\n.S.\n...", legend: { S: "s" } }, { id: "r2", type: "location", parent: "r" },
    { id: "s", type: "passage", nature: "stairs", a: "r", b: "r2", side_a: { direction: "up" }, side_b: { direction: "down" } }]));
  assert.deepEqual(codes(r), ["version"]);
});

test("0.7: the story is taken out and handed back", () => {
  const r = upgrade(world("0.6", [
    { id: "r", type: "location" },
    { id: "c", type: "clue", parent: "r", content: "a rumour", targets: ["r", "ev"], node: "n1", leads_to: ["n2"] },
    { id: "q", type: "quest" }, { id: "n1", type: "node", parent: "q", locations: ["r"] }, { id: "n2", type: "node", parent: "q" },
    { id: "ev", type: "event", parent: "n2", trigger: "a messenger" }]));
  assert.deepEqual(r.world.objects.map((o) => o.id), ["r", "c"]);
  assert.deepEqual(r.world.objects[1], { id: "c", type: "clue", parent: "r", content: "a rumour", targets: ["r"] });
  assert.deepEqual(r.story.objects.map((o) => o.id), ["q", "n1", "n2", "ev"]);
  assert.deepEqual(r.story.clues, [{ clue: "c", node: "n1", leads_to: ["n2"] }]);
  assert.equal(r.story.format, "openworld-scenario");
  assert.equal(r.notes[1].code, "story-out");
  assert.deepEqual(r.notes[1].args, [3]);
  assert.match(r.notes[1].text, /its quests and scenes \(3\)/);
});

test("0.7: a world with no story gives none", () => {
  assert.equal(upgrade(world("0.6", [{ id: "r", type: "location" }])).story, null);
});

test("0.8: rooms joined by stairs are put on levels, named by levelName", () => {
  const r = upgrade(world("0.7", [
    { id: "inn", name: "Inn", type: "location" },
    { id: "common", type: "location", parent: "inn", shape: "...", origin: { x: 0, y: 0 } },
    { id: "kitchen", type: "location", parent: "inn", shape: "..", origin: { x: 3, y: 0 } },
    { id: "hall", type: "location", parent: "inn", shape: "...", origin: { x: 0, y: 0 } },
    { id: "d", type: "passage", nature: "door", a: "common", b: "kitchen", side_a: { direction: "e" }, side_b: { direction: "w" } },
    { id: "s", type: "passage", nature: "stairs", a: "common", b: "hall", side_a: { direction: "up" }, side_b: { direction: "down" } }]), { levelName: (i) => `Floor ${i}` });
  const by = Object.fromEntries(r.world.objects.map((o) => [o.id, o]));
  assert.deepEqual(by.inn.levels, [{ key: "level-1", name: "Floor 0" }, { key: "level-2", name: "Floor 1" }]);
  assert.deepEqual(["common", "kitchen", "hall"].map((id) => by[id].level), ["level-1", "level-1", "level-2"]);
  assert.deepEqual(r.notes[1], { code: "levels-inferred", args: ["Inn", "Floor 0", "Floor 1"], text: "Rooms joined by stairs in one place are now on levels of it (version 0.8): Inn. Their levels are named “Floor 0”, “Floor 1”…" });
});

test("0.8: levels are named Level 1, Level 2 by default", () => {
  const r = upgrade(world("0.7", [
    { id: "inn", type: "location" }, { id: "a", type: "location", parent: "inn", shape: ".", origin: { x: 0, y: 0 } }, { id: "b", type: "location", parent: "inn", shape: ".", origin: { x: 0, y: 0 } },
    { id: "s", type: "passage", nature: "stairs", a: "a", b: "b", side_a: { direction: "up" }, side_b: { direction: "down" } }]));
  assert.deepEqual(r.world.objects[0].levels.map((l) => l.name), ["Level 1", "Level 2"]);
});

test("0.10: bounded false is written true, as it was read", () => {
  const r = upgrade(world("0.9", [{ id: "a", type: "location", bounded: false }, { id: "b", type: "location", bounded: true }, { id: "c", type: "location" }]));
  assert.deepEqual(r.world.objects.map((o) => o.bounded), [true, true, undefined]);
  assert.deepEqual(r.notes[1], { code: "bounded-written", args: [1, "0.9"], text: "1 places said “not bounded”, which version 0.9 ignored: written as bounded, as it meant." });
});

test("0.11: places of difficult ground and of water are counted apart, and nothing is rewritten", () => {
  const objects = [{ id: "a", type: "location", ground: "forest" }, { id: "b", type: "location", ground: "grass" }, { id: "c", type: "location", ground: "marsh" }, { id: "w", type: "location", ground: "water" }];
  const r = upgrade(world("0.10", objects));
  assert.deepEqual(r.world.objects, objects);
  assert.deepEqual(codes(r), ["version", "ground-moves", "ground-swim"]);
  assert.deepEqual(r.notes[1].args, [2]);
  assert.deepEqual(r.notes[2].args, [1]);
  assert.match(r.notes[2].text, /1 places of water now need swimming/);
});

test("0.12: a passage that a written direction now puts on a side is named, and nothing is rewritten", () => {
  const objects = [
    { id: "r", type: "location", shape: "...\n.D.\n...", legend: { D: "d" } }, { id: "r2", type: "location", parent: "r" },
    { id: "d", type: "passage", name: "Mouth", nature: "door", closure: "open", a: "r", b: "r2", side_a: { direction: "e" } }];
  const r = upgrade(world("0.11", objects));
  assert.deepEqual(r.world.objects, objects);
  assert.deepEqual(r.notes[1].code, "direction-picks-side");
  assert.deepEqual(r.notes[1].args, ["Mouth"]);
  assert.deepEqual(codes(upgrade(world("0.12", objects))), ["version"]);
});

test("0.12: a door on the edge of the plan is drawn as before and needs no note", () => {
  const r = upgrade(world("0.11", [
    { id: "r", type: "location", shape: ".D.", legend: { D: "d" } }, { id: "r2", type: "location", parent: "r" },
    { id: "d", type: "passage", nature: "door", closure: "open", a: "r", b: "r2", side_a: { direction: "n" } }]));
  assert.deepEqual(codes(r), ["version"]);
});

test("0.8: a place no passage reaches, under a place entered only by passages, is named", () => {
  const objects = [{ id: "v", type: "location", access: "passages" }, { id: "a", type: "location", parent: "v" }, { id: "b", name: "Lost room", type: "location", parent: "v" },
    { id: "p", type: "passage", nature: "path", a: "a", b: "a" }];
  const r = upgrade(world("0.7", objects));
  assert.deepEqual(r.world.objects, objects);
  const n = r.notes.find((x) => x.code === "unreachable");
  assert.deepEqual(n.args, ["Lost room"]);
  assert.deepEqual(codes(upgrade(world("0.8", objects))), ["version"]);
});

test("0.18: a captured mob that carries loot is named", () => {
  const objects = [{ id: "a", type: "location" }, { id: "m", type: "mob", parent: "a", captured: true, name: "Bandits" }, { id: "l", type: "loot", parent: "m" },
    { id: "m2", type: "mob", parent: "a", captured: true }, { id: "m3", type: "mob", parent: "a", name: "Free", alive: true }, { id: "l3", type: "loot", parent: "m3" }];
  const r = upgrade(world("0.17", objects));
  assert.deepEqual(r.world.objects, objects);
  assert.deepEqual(codes(r), ["version", "captured-loot"]);
  assert.deepEqual(r.notes[1].args, ["Bandits"]);
  assert.deepEqual(codes(upgrade(world("0.18", objects))), ["version"]);
});

test("0.13 to 0.19 need no rewrite: only the version changes", () => {
  const objects = [{ id: "r", type: "location", group: true }, { id: "p", type: "location", parent: "r", light: "dim", future: 1 }];
  for (const v of ["0.12", "0.13", "0.14", "0.16", "0.18"]) {
    const r = upgrade(world(v, objects));
    assert.deepEqual(r.world.objects, objects);
    assert.deepEqual(codes(r), ["version"]);
  }
});

test("a world with no version is taken for 0.1, and ids and unknown fields are kept", () => {
  const doc = { format: "openworld", world: { title: "x", mine: 1 }, objects: [{ id: "d", type: "passage", nature: "door", a: "d", b: "d", mine: [1] }], extra: true };
  const r = upgrade(doc);
  assert.equal(r.world.extra, true);
  assert.equal(r.world.world.mine, 1);
  assert.deepEqual(r.world.objects[0], { id: "d", type: "passage", nature: "door", a: "d", b: "d", mine: [1], closure: "open" });
  assert.deepEqual(r.notes[0].args, ["0.1", "0.19"]);
});

// ---------- the fixtures, brought up from older versions, against the 0.19 schema ----------

const schema = fixture("world.schema.json");
const ajv = new Ajv2020({ strict: false, allErrors: true });
const valid = ajv.compile(schema);
const FIXTURES = ["brackenford-0.18.owf.gz", "brackenford.owf.gz", "morgansfort.owf.gz", "crypt.owf"];

for (const name of FIXTURES) {
  for (const from of [null, "0.3", "0.7", "0.11", "0.17"]) {
    test(`${name}${from ? ` written as ${from}` : ""} is accepted by the 0.19 schema once upgraded`, () => {
      const doc = fixture(name);
      if (from) doc.version = from;
      const r = upgrade(doc);
      assert.equal(r.world.version, "0.19");
      assert.ok(valid(r.world), JSON.stringify(valid.errors?.slice(0, 3)));
      assert.equal(r.world.objects.length + (r.story?.objects.length ?? 0), doc.objects.length);
      assert.deepEqual(new Set(r.world.objects.map((o) => o.id)).size, r.world.objects.length);
    });
  }
}
