// The player view, rule by rule, on small worlds worked out by hand; then Brackenford and Morgansfort walked at random.
import test from "node:test";
import assert from "node:assert/strict";
import { playerView, playersSee, readAloud, placesPassed, readWorld, DMShape } from "../src/index.js";
import { rng, clone, example, specExample } from "./players-gen.js";
import { farm } from "./players-fixture.js";
import { opaque, deepFreeze } from "./players-util.js";

const objectsOf = (v) => new Map(v.world.objects.map((o) => [o.id, o]));
const ids = (v) => v.world.objects.map((o) => o.id);

test("a kitchen with a locked door to an unexplored hall, a secret door and a hidden chest", () => {
  const v = playerView(deepFreeze(farm()), { visited: ["kitchen"], flags: { "kitchen-vault:open": true, leftover: 0.3 } }, { here: "kitchen" });
  assert.deepEqual(v, {
    world: {
      format: "openworld", version: "0.15",
      world: { title: "The farm", grid: { size: 5, unit: "ft" }, orientation: { up: "n" } },
      objects: [
        { id: "farm", type: "location", name: "The Farm", light: "dim" },
        { id: "house", type: "location", name: "Farmhouse", parent: "farm", access: "passages" },
        { id: "kitchen", type: "location", name: "Kitchen", parent: "house", description: "A warm kitchen.", conditions: ["smoky"],
          shape: ".....\nD.L..\n.....", legend: { D: "kitchen-hall", L: "lamp" }, origin: { x: 5, y: 0 } },
        // the locked door: closed, no lock, no key, no words of the author's; the other end is a stand-in with no name and no shape
        { id: "kitchen-hall", type: "passage", a: "kitchen", b: "kitchen-hall-b", nature: "door", closure: "closed", side_a: { direction: "w" } },
        { id: "lamp", type: "fixture", name: "Oil lamp", parent: "kitchen", description: "A lamp.", light: { source: "lamp", lit: false } },
        { id: "cook", type: "npc", name: "Mabel", parent: "kitchen", description: "The cook." },
        { id: "kitchen-hall-b", type: "location", parent: "farm", unknown: true },
      ],
    },
    state: { visited: ["kitchen"], flags: {}, night: false },
    here: "kitchen",
  });
  // the vault's secret door, its chest and the vault are nowhere; nor is a flag on them
  assert.ok(!/vault|Vault|chest|Ring|lich|Lich|secret|Secret/.test(JSON.stringify(v)));
});

test("finding the chest, the door and the key places them; taking the chest gives its contents", () => {
  const s = (flags) => playerView(farm(), { visited: ["kitchen"], flags }, { here: "kitchen" });
  let o = objectsOf(s({ "chest:found": true }));
  assert.deepEqual(o.get("chest"), { id: "chest", type: "loot", name: "Iron chest", parent: "kitchen", description: "Bound in iron.", container: "chest" });
  assert.equal(o.get("kitchen").legend.C, "chest", "and its mark is on the plan");
  assert.equal(o.get("kitchen").shape, ".....\nD.L..\n.C...");
  o = objectsOf(s({ "chest:found": true, "chest:done": true }));
  assert.deepEqual(o.get("chest").items, [{ name: "Ring of Wishes" }]);
  assert.deepEqual(o.get("chest").coins, { gp: 500 });
  // the secret door found from the kitchen: drawn, with what the side says now, the other end a stand-in
  o = objectsOf(s({ "kitchen-vault:a:found": true }));
  assert.deepEqual(o.get("kitchen-vault"), { id: "kitchen-vault", type: "passage", a: "kitchen", b: "kitchen-vault-b", nature: "door", closure: "closed", side_a: { direction: "e" } });
  assert.equal(o.get("kitchen").shape, ".....\nD.L.S\n.....");
  assert.ok(!o.get("kitchen-vault").name, "its name says too much");
  // opened and found: the DM's word about the door
  assert.equal(objectsOf(s({ "kitchen-vault:a:found": true, "kitchen-vault:open": true })).get("kitchen-vault").closure, "open");
  assert.equal(objectsOf(s({ "kitchen-hall:open": true })).get("kitchen-hall").closure, "open", "a locked door the DM opened");
});

test("once the hall is visited the stand-in gives way to the place, and both ends are told", () => {
  const v = playerView(farm(), { visited: ["kitchen", "hall"], flags: {} }, { here: "hall" });
  const o = objectsOf(v);
  assert.equal(o.get("kitchen-hall").b, "hall");
  assert.equal(o.get("kitchen-hall").name, undefined, "a passage has no words of its own");
  assert.equal(o.get("kitchen-hall").description, undefined);
  assert.ok(!o.has("kitchen-hall-b"));
  assert.equal(o.get("hall").name, "The Great Hall");
  assert.equal(o.get("hall").legend.D, "kitchen-hall");
  assert.ok(!JSON.stringify(v).includes("vault"));
  assert.deepEqual(v.state.visited, ["kitchen", "hall"]);
});

test("two doors into one unvisited room have two unrelated stand-ins, and the stand-in is not the room's id", () => {
  const doc = farm();
  doc.objects.push({ id: "kitchen-hall-2", type: "passage", a: "kitchen", b: "hall", nature: "opening", side_a: { direction: "n" } });
  doc.objects.find((o) => o.id === "kitchen").shape = ".....\nD.L.S\n.C..X";
  doc.objects.find((o) => o.id === "kitchen").legend.X = "kitchen-hall-2";
  for (const rename of [(id) => id, opaque]) {
    const v = playerView(doc, { visited: ["kitchen"], flags: {} }, { here: "kitchen", rename });
    const p1 = v.world.objects.find((o) => o.id === rename("kitchen-hall")), p2 = v.world.objects.find((o) => o.id === rename("kitchen-hall-2"));
    assert.notEqual(p1.b, p2.b);
    const stubs = v.world.objects.filter((o) => o.unknown);
    assert.equal(stubs.length, 2);
    for (const st of stubs) { assert.deepEqual(Object.keys(st).sort(), ["id", "parent", "type", "unknown"]); if (rename === opaque) assert.ok(!st.id.includes(rename("hall"))); }
    // and a door to another place instead gives the same bytes
    const other = clone(doc);
    other.objects.find((o) => o.id === "kitchen-hall-2").b = "vault";
    assert.equal(JSON.stringify(playerView(other, { visited: ["kitchen"], flags: {} }, { here: "kitchen", rename })), JSON.stringify(v));
  }
});

test("the direction of a door at a corner, worked out from the full map, is written for the side when the neighbour is gone", () => {
  // two rooms side by side on one grid, a door at the corner of each: only the neighbour says on which edge it is
  const doc = { format: "openworld", version: "0.15", world: { title: "t" }, objects: [
    { id: "top", type: "location", name: "T", access: "passages" },
    { id: "a", type: "location", name: "A", parent: "top", origin: { x: 0, y: 0 }, shape: "...\n..D", legend: { D: "p" } },
    { id: "b", type: "location", name: "B", parent: "top", origin: { x: 3, y: 1 }, shape: "D..\n...", legend: { D: "p" } },
    { id: "p", type: "passage", a: "a", b: "b", nature: "door", closure: "open" },
  ] };
  const full = readWorld(doc);
  const dir = full.direction(full.get("p"), "a");
  assert.equal(dir, "e", "the shape alone leaves it open: the corner has two outer edges, the neighbour settles it");
  assert.equal(full.derive(full.get("p"), "a").direction, "e");
  const alone = readWorld({ ...doc, objects: doc.objects.filter((o) => o.id !== "b") });
  assert.equal(alone.derive(alone.get("p"), "a").direction, null, "without the neighbour it cannot be told");
  const v = playerView(doc, { visited: ["a"], flags: {} }, { here: "a" });
  const o = objectsOf(v);
  assert.equal(o.get("p").side_a.direction, "e");
  const out = readWorld(v.world);
  assert.equal(out.direction(out.get("p"), "a"), "e");
  assert.equal(out.wallEdge(out.get("p"), "a"), "right");
  assert.equal(out.get("p").side_b, undefined, "nothing of the other side");
});

test("a mob, defeated, is gone, and what it carried and was taken is where it was; a trap needs to be found", () => {
  const doc = { format: "openworld", version: "0.15", world: { title: "t" }, objects: [
    { id: "r", type: "location", name: "R" },
    { id: "band", type: "mob", parent: "r", name: "Bandits", creatures: [{ name: "Bandit", count: 4 }] },
    { id: "purse", type: "loot", parent: "band", name: "A purse", coins: { gp: 9 } },
    { id: "letter", type: "document", parent: "band", name: "A letter", form: "letter", text: "To the baron", visibility: "hidden" },
    { id: "plate", type: "trap", parent: "r", name: "Pressure plate", description: "A stone plate.", trigger: "step", effect: "boom", save: { skill: "Dex", dc: 15 } },
    { id: "pit", type: "trap", parent: "r", name: "Pit", visibility: "hidden", detect: "search" },
  ] };
  const view = (flags) => objectsOf(playerView(doc, { visited: ["r"], flags }, { here: "r" }));
  let o = view({});
  assert.deepEqual([...o.keys()], ["r", "band"], "the band is there; what it carries, a trap nobody found: not");
  assert.deepEqual(o.get("band"), { id: "band", type: "mob", parent: "r" }, "a mob has no name and no description");
  o = view({ "band:done": true });
  assert.deepEqual([...o.keys()], ["r"], "defeated, nothing is said of it, nor of what it carried that nobody took");
  o = view({ "band:done": true, "purse:done": true, "letter:found": true });
  assert.deepEqual(o.get("purse"), { id: "purse", type: "loot", name: "A purse", parent: "r", coins: { gp: 9 } });
  assert.ok(!o.has("letter"), "a document counts once given");
  o = view({ "band:done": true, "letter:done": true });
  assert.deepEqual(o.get("letter"), { id: "letter", type: "document", name: "A letter", parent: "r", form: "letter", text: "To the baron" });
  o = view({ "plate:found": true, "pit:found": true, "pit:disarmed": true });
  assert.deepEqual(o.get("plate"), { id: "plate", type: "trap", name: "Pressure plate", parent: "r", description: "A stone plate." });
  assert.ok(o.has("pit"));
  assert.ok(!JSON.stringify(o.get("plate")).includes("boom"));
  const f = playerView(doc, { visited: ["r"], flags: { "plate:found": true, "pit:disarmed": true, "band:done": true, "purse:done": true, "ghost:done": true } }, { here: "r" }).state.flags;
  assert.deepEqual(f, { "plate:found": true, "pit:disarmed": true, "purse:done": true });
});

test("visibility: dm-only never goes out, hidden needs finding, things inside things need to be found themselves", () => {
  const doc = { format: "openworld", version: "0.15", world: { title: "t" }, objects: [
    { id: "r", type: "location", name: "R" },
    { id: "shrine", type: "fixture", parent: "r", name: "Shrine" },
    { id: "offering", type: "loot", parent: "shrine", name: "Offering" },
    { id: "idol", type: "fixture", parent: "r", name: "Idol", visibility: "dm-only" },
    { id: "gem", type: "loot", parent: "r", name: "Gem", visibility: "dm-only" },
    { id: "note", type: "clue", parent: "shrine", name: "A note", content: "Look east", targets: ["r", "gem", "idol", "shrine", "elsewhere"] },
    { id: "ghost", type: "npc", parent: "r", name: "Ghost", presence: "only at night" },
    { id: "bell", type: "event", parent: "r", name: "Bell", trigger: "x" },
    { id: "table", type: "encounter-table", parent: "r", die: "d6", entries: [{ range: 1, text: "t" }] },
    { id: "elsewhere", type: "location", parent: "r", name: "Elsewhere" },
  ] };
  const all = { "shrine:found": true, "offering:found": true, "idol:found": true, "idol:done": true, "gem:done": true, "gem:found": true, "ghost:done": true, "bell:done": true, "table:found": true, "note:done": true };
  const v = playerView(doc, { visited: ["r"], flags: all }, { here: "r" });
  assert.deepEqual(ids(v), ["r", "shrine", "offering", "note", "ghost"], "the ghost: only at night is for the DM to say, by finding it");
  assert.deepEqual(objectsOf(v).get("note").targets, ["r", "shrine"], "only the targets they know");
  assert.deepEqual(ids(playerView(doc, { visited: ["r"], flags: { "shrine:found": true } }, { here: "r" })), ["r", "shrine", "elsewhere"].slice(0, 2));
  assert.deepEqual(ids(playerView(doc, { visited: ["r"], flags: {} }, { here: "r" })), ["r", "shrine"], "the offering is in the shrine: it has to be found");
});

test("places: ancestors as bare containers, a group's known parts only, levels that hold a known place, no gaps", () => {
  const doc = { format: "openworld", version: "0.15", world: { title: "t", grid: { size: 1, unit: "mi" }, kinds: { lava: { name: "Lava", moves: "impassable", description: "Hot", notes: "n" }, ash: { moves: "open" } } }, objects: [
    { id: "world", type: "location", name: "World", bounded: false, light: "dim", notes: "n", description: "All of it" },
    { id: "wood", type: "location", parent: "world", name: "The Wood", group: true, ground: "forest", description: "Spooky" },
    { id: "wood-1", type: "location", parent: "wood", shape: "..\n>..", origin: { x: 0, y: 0 }, ground: "lava" },
    { id: "wood-2", type: "location", parent: "wood", name: "The Hollow", shape: "..\n>..", origin: { x: 2, y: 0 }, legend: { H: "hollow-door" } },
    { id: "wood-3", type: "location", parent: "wood", name: "The Lair", shape: "..\n>..", origin: { x: 4, y: 0 }, ground: "ash" },
    { id: "tower", type: "location", parent: "world", name: "Tower", access: "passages", visibility: "dm-only", description: "d", levels: [{ key: "l0", name: "Cellar" }, { key: "l1", name: "Ground" }, { key: "l2", name: "Roof" }], grid: { size: 5, unit: "ft" }, shape: "....", origin: { x: 8, y: 0 } },
    { id: "t-cellar", type: "location", parent: "tower", name: "Cellar", shape: "..", origin: { x: 0, y: 0 }, level: "l0" },
    { id: "t-ground", type: "location", parent: "tower", name: "Ground", shape: "..", origin: { x: 0, y: 0 }, level: "l1" },
    { id: "t-roof", type: "location", parent: "tower", name: "Roof", shape: "..", origin: { x: 0, y: 0 }, level: "l2" },
  ] };
  const v = playerView(doc, { visited: ["wood-2", "t-roof"], flags: {} }, { here: "wood-2" });
  const o = objectsOf(v);
  assert.deepEqual(ids(v), ["world", "wood", "wood-2", "tower", "t-roof"]);
  assert.deepEqual(o.get("world"), { id: "world", type: "location", name: "World", light: "dim", bounded: false });
  assert.deepEqual(o.get("wood"), { id: "wood", type: "location", name: "The Wood", parent: "world", ground: "forest", group: true });
  assert.deepEqual(o.get("tower"), { id: "tower", type: "location", parent: "world", access: "passages", grid: { size: 5, unit: "ft" }, levels: [{ key: "l2", name: "Roof" }] }, "dm-only: no name; the levels that hold a known place");
  assert.equal(o.get("wood-2").legend, undefined, "a legend of what is not there");
  assert.equal(o.get("wood-2").shape, "..\n>..");
  assert.deepEqual(v.world.world, { title: "t", grid: { size: 1, unit: "mi" } }, "no kind is used by what is sent");
  const w2 = playerView(doc, { visited: ["wood-1", "wood-3"], flags: {} }, { here: null });
  assert.deepEqual(w2.world.world.kinds, { lava: { name: "Lava", moves: "impassable", description: "Hot" }, ash: { moves: "open" } }, "the kinds that are used, without notes");
  assert.equal(w2.here, null);
  const r = readWorld(v.world);
  assert.deepEqual(r.levels("tower").map((l) => [l.key, l.rooms.map((x) => x.id)]), [["l2", ["t-roof"]]]);
  assert.deepEqual(r.groundOf("wood-2"), "forest");
});

test("Markdown: references to what is unknown are plain text, those to what is known are renamed", () => {
  const doc = { format: "openworld", version: "0.15", world: { title: "t" }, objects: [
    { id: "hub", type: "location", name: "Hub", description: "See the [well](#well), the [crypt](#crypt) and [[crypt|the tomb]], then [[crypt]] or [[well]] ![x](crypt) [site](https://example.org/crypt) [ref][c] [ref2][w].\n\n[c]: #crypt \"t\"\n[w]: well\n[crypt/the-rune](#crypt/rune) [both](#well/hub) [anchor](#overview)" },
    { id: "well", type: "fixture", parent: "hub", name: "Well" },
    { id: "crypt", type: "location", parent: "hub", name: "Crypt" },
    { id: "rune", type: "fixture", parent: "crypt", name: "Rune" },
  ] };
  const text = (rename) => objectsOf(playerView(doc, { visited: ["hub"], flags: { "well:found": true, "well:done": true } }, { here: "hub", rename })).get(rename("hub")).description;
  assert.equal(text((id) => id), "See the [well](#well), the crypt and the tomb, then … or [[well]] x [site](https://example.org/crypt) ref [ref2][w].\n\n[w]: well\ncrypt/the-rune [both](#well/hub) anchor");
  assert.equal(text((id) => `x-${id}`), "See the [well](#x-well), the crypt and the tomb, then … or [[x-well]] x [site](https://example.org/crypt) ref [ref2][w].\n\n[w]: x-well\ncrypt/the-rune [both](#x-well/x-hub) anchor");
  // and in a world where there is no crypt the text is the same
  const without = clone(doc);
  without.objects = without.objects.filter((o) => o.id !== "crypt" && o.id !== "rune");
  assert.equal(objectsOf(playerView(without, { visited: ["hub"], flags: { "well:found": true } }, { here: "hub" })).get("hub").description, text((id) => id));
});

test("the output is read by readWorld, a stand-in is not a place to go to, and `here` and the visits are only known places", () => {
  const v = playerView(farm(), { visited: ["kitchen", "nowhere", "kitchen-hall", "chest"], flags: {} }, { here: "kitchen" });
  assert.deepEqual(v.state.visited, ["kitchen"], "no place that does not exist, no thing");
  const o = readWorld(v.world);
  assert.equal(o.root.id, "farm");
  assert.equal(o.isUnknown("kitchen-hall-b"), true);
  assert.equal(o.isUnknown("kitchen"), false);
  assert.equal(o.isUnknown("nowhere"), false);
  assert.deepEqual(o.exits("kitchen").map((x) => [x.passage.id, x.to, x.direction]), [["kitchen-hall", "kitchen-hall-b", "w"]]);
  assert.deepEqual(o.get("kitchen-hall-b"), { id: "kitchen-hall-b", type: "location", parent: "farm", unknown: true });
  assert.equal(o.entryOf("farm"), "kitchen", "the entry of the farm is a place, never a stand-in");
  assert.equal(playerView(farm(), { visited: ["ghost"] }, {}).here, null);
  assert.deepEqual(playerView(farm(), {}, {}).world.objects, [], "nothing known, nothing sent");
  assert.deepEqual(playerView({ format: "openworld", version: "0.15", world: { title: "t" }, objects: [] }, undefined, undefined).state, { visited: [], flags: {}, night: false });
});

test("light: the lamps that are sent light the plan; night is told", () => {
  const v = playerView(farm(), { visited: ["kitchen"], flags: { "lamp:lit": true }, night: true }, { here: "kitchen" });
  assert.equal(v.state.night, true);
  assert.deepEqual(v.state.flags, { "lamp:lit": true });
  const r = readWorld(v.world);
  const lit = r.lightOnMap("house", null, { flags: v.state.flags });
  assert.ok(lit.cells.length > 0 && lit.sources.length === 1);
});

test("placesPassed lists the places a route went through, once each, in order", () => {
  assert.deepEqual(placesPassed(null), []);
  assert.deepEqual(placesPassed({ route: null, reason: "blocked" }), []);
  assert.deepEqual(placesPassed({ route: { cells: [{ id: "a" }, { id: "a" }, { id: "b" }, { id: null }, { id: "a" }, { id: "c" }] }, reason: null }), ["a", "b", "c"]);
  assert.deepEqual(placesPassed({ cells: [{ id: "x" }] }), ["x"], "a route itself");
  const hexes = { format: "openworld", version: "0.15", world: { title: "t", grid: { size: 6, unit: "mi" } }, objects: [
    { id: "map", type: "location", bounded: false },
    { id: "h1", type: "location", parent: "map", shape: "..", origin: { x: 0, y: 0 } },
    { id: "h2", type: "location", parent: "map", shape: "..", origin: { x: 2, y: 0 } },
  ] };
  const r = readWorld(hexes);
  assert.deepEqual(placesPassed(r.routeResult("h1", "h2", { pace: { size: 12, unit: "mi" } })), []);
});

// ---------- the examples, walked at random ----------

const cellsOf = (shape) => { const sh = DMShape.parse(shape), out = []; for (let y = 0; y < sh.h; y++) for (let x = 0; x < sh.w; x++) if (sh.inside(x, y)) out.push(`${x},${y}`); return { hex: sh.hex, shifted: sh.rows.map((_, y) => sh.shifted(y)), cells: out.join(" ") }; };

function walk(name, doc, seed, steps) {
  const full = readWorld(doc);
  const r = rng(seed);
  const places = full.all.filter((o) => o.type === "location" && !full.isGroup(o));
  let here = r.pick(places.filter((o) => o.shape || o.origin)).id;
  const state = { visited: [], flags: {}, night: false };
  const times = [];
  let known = 0;
  for (let i = 0; i < steps; i++) {
    if (!state.visited.includes(here)) state.visited.push(here);
    for (const o of full.all) if (o.type !== "location" && r.chance(0.01)) state.flags[`${o.id}:${o.type === "passage" ? r.pick(["a", "b"]) + ":found" : r.pick(["found", "done", "found"])}`] = true;
    const t = performance.now();
    const v = playerView(doc, state, { here, rename: opaque });
    times.push(performance.now() - t);
    const out = readWorld(v.world); // reads
    assert.equal(out.root?.id, opaque(full.root.id));
    // the cells of the known places are where they are in the full world
    for (const id of state.visited) {
      const p = full.get(id), q = out.get(opaque(id));
      assert.ok(q, `${id} is there`);
      assert.deepEqual(q.origin, p.origin);
      if (p.shape) { assert.deepEqual(cellsOf(q.shape), cellsOf(p.shape), `the cells of ${id}`); known++; }
      else assert.equal(q.shape, undefined);
      assert.equal(out.mapOf(opaque(id)), full.mapOf(id) ? opaque(full.mapOf(id)) : null);
      assert.equal(out.lightOf(opaque(id)), full.lightOf(id));
      assert.equal(out.movesOn(opaque(id)), full.movesOn(id));
    }
    // nothing of what was never visited
    const text = JSON.stringify(v);
    const visitedOrAncestor = new Set(state.visited.flatMap((id) => [id, ...full.ancestors(id).map((a) => a.id)]));
    for (const o of full.all) if (o.type === "location" && !visitedOrAncestor.has(o.id)) assert.ok(!text.includes(opaque(o.id)), `${o.id} leaked`);
    for (const x of out.all) { out.exits(x.id); if (x.type === "location") { out.levels(x.id); out.placesIn?.(x.id); } }
    // on: through a passage the party can see, a neighbour, or a jump
    const exits = full.exits(here).filter((e) => e.crossable && (e.side.visibility !== "hidden" || state.flags[`${e.passage.id}:${e.here}:found`]));
    const to = exits.length && r.chance(0.8) ? r.pick(exits).to : r.chance(0.5) ? r.pick(places).id : null;
    if (to) { const t2 = full.get(to); here = t2 && !full.isGroup(t2) ? (full.entryOf(to) ?? to) : here; }
  }
  return { times, known, final: state };
}

for (const name of ["brackenford", "morgansfort"]) {
  test(`${name}: random walks give valid views, the cells of known places stay where they are, and a call is quick`, () => {
    const doc = example(name);
    const spec = specExample(name);
    if (spec) assert.deepEqual(spec, doc, `test/fixtures/${name}.owf.gz is a copy of ../spec/examples/${name}.owf: copy it again`);
    let all = [];
    for (const seed of [1, 2, 3]) { const { times } = walk(name, doc, seed, name === "brackenford" ? 60 : 40); all = all.concat(times); }
    all.sort((a, b) => a - b);
    const median = all[all.length >> 1], worst = all.at(-1);
    console.log(`  ${name}: ${all.length} calls, median ${median.toFixed(1)} ms, worst ${worst.toFixed(1)} ms`);
    assert.ok(median < 50, `a call took ${median} ms`);
  });
}

test("brackenford: the output holds nothing in any attribute that the schema does not know, and no id outside the pattern", () => {
  const schema = JSON.parse(readFileSync0());
  const doc = example("brackenford");
  const r = rng(42);
  const full = readWorld(doc);
  const state = { visited: r.shuffle(full.all.filter((o) => o.type === "location" && o.shape).map((o) => o.id)).slice(0, 40), flags: {}, night: true };
  for (const o of full.all) if (r.chance(0.3)) state.flags[`${o.id}:found`] = state.flags[`${o.id}:done`] = true;
  const v = playerView(doc, state, { here: state.visited[0], rename: opaque });
  const base = Object.keys(schema.$defs.base.properties);
  for (const o of v.world.objects) {
    const allowed = new Set([...base, ...Object.keys(schema.$defs[o.type].properties), ...(o.unknown ? ["unknown"] : [])]);
    for (const k of Object.keys(o)) assert.ok(allowed.has(k), `${o.type}.${k}`);
    assert.match(o.id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    for (const k of ["notes", "tags", "ext", "discovery", "presence", "where", "from", "template", "visibility"]) assert.ok(!(k in o), k);
  }
  for (const k of Object.keys(v.state.flags)) assert.match(k, /^[a-z0-9-]+:(found|done|disarmed|lit|open)$/);
});

import { readFileSync } from "node:fs";
function readFileSync0() { return readFileSync(new URL("./fixtures/world.schema.json", import.meta.url)); }

test("passages: nature only from the spec's list; no words of the author's", () => {
  const doc = { format: "openworld", version: "0.15", world: { title: "t" }, objects: [
    { id: "a", type: "location", name: "A", shape: ".D.", legend: { D: "p" } },
    { id: "b", type: "location", name: "B" },
    { id: "p", type: "passage", a: "a", b: "b", name: "Secret way", description: "It opens to the right knock", length: "an hour", nature: "gate", closure: "barred", side_a: { direction: "n", label: "behind the tapestry", description: "d" } },
    { id: "q", type: "passage", a: "a", b: "b", nature: "the tunnel to the left, where the females flee", side_a: { direction: "s" } },
  ] };
  const o = objectsOf(playerView(doc, { visited: ["a"], flags: {} }, { here: "a" }));
  assert.deepEqual(o.get("p"), { id: "p", type: "passage", a: "a", b: "p-b", nature: "gate", closure: "closed", side_a: { direction: "n" } });
  assert.deepEqual(o.get("q"), { id: "q", type: "passage", a: "a", b: "q-b", closure: "open", side_a: { direction: "s" } });
});

test("read-aloud: only the [!read] callouts when there are some, else the text without callouts", () => {
  const ra = (t, o) => readAloud(t, o);
  assert.equal(ra("Plain text."), "Plain text.");
  assert.equal(ra("Intro\n\n> [!read]\n> You see a hall.\n> Cold.\n\nDM: trap!"), "> [!read]\n> You see a hall.\n> Cold.");
  assert.equal(ra("x\n>[!READ]\n>no space\n\ny\n\n> [!Read] Title\n> second"), ">[!read]".replace(">", "> ") + "\n> no space\n\n> [!read] Title\n> second");
  assert.equal(ra("> [!note]\n> secret\n> [!read]\n> shown\n> [!warning]\n> no"), "> [!read]\n> shown", "several callouts in a row of one quote");
  assert.equal(ra("> [!read]\n> a\n> > [!dm]\n> > nested secret\n> b"), "> [!read]\n> a", "a nested callout of another kind goes, with the rest of its paragraph");
  assert.equal(ra("> [!read]\n> a\n> > plain nested\nlazy line\n\nafter"), "> [!read]\n> a\n> > plain nested", "a lazy line is not part of it");
  assert.equal(ra("Before\n> [!note]\n> secret\nlazy secret\n\nAfter"), "Before\n\nAfter");
  assert.equal(ra("A\n> plain quote\n> [!warning]\n> w\n\n> [!dm]\n> d\n\nZ"), "A\n> plain quote\n\nZ");
  assert.equal(ra("> [!read]\n> shown\n\n> [!read]\n> also"), "> [!read]\n> shown\n\n> [!read]\n> also");
  assert.equal(ra("text\n> > [!read]\n> > nested read\nmore"), "text", "a read-aloud inside another quote is not one: less is sent");
  assert.equal(ra("    > [!read]\n    > code"), "", "(four spaces make code, not a callout; but when unsure, less)");
  // through playerView, for every object that sends a description
  const doc = { format: "openworld", version: "0.15", world: { title: "t" }, objects: [
    { id: "r", type: "location", name: "R", description: "DM: a lich lives here.\n\n> [!read]\n> A dusty room." },
    { id: "n", type: "npc", parent: "r", name: "N", description: "Secret agent.\n> [!note]\n> n" },
    { id: "c", type: "clue", parent: "r", name: "C", content: "Look.\n\n> [!dm]\n> hidden", visibility: "visible" },
  ] };
  const o = objectsOf(playerView(doc, { visited: ["r"], flags: { "c:found": true } }, { here: "r" }));
  assert.equal(o.get("r").description, "> [!read]\n> A dusty room.");
  assert.equal(o.get("n").description, "Secret agent.");
  assert.equal(o.get("c").content, "Look.");
});

test("shown: the DM's word, hand-worked", () => {
  const doc = { format: "openworld", version: "0.15", world: { title: "t" }, objects: [
    { id: "r", type: "location", name: "R" },
    { id: "far", type: "location", name: "Far" },
    { id: "ghost", type: "npc", parent: "r", name: "Ghost", presence: "at night", visibility: "hidden" },
    { id: "ring", type: "loot", parent: "ghost", name: "Ring", items: [{ name: "Ring of X" }] },
    { id: "chest", type: "fixture", parent: "r", name: "Chest", visibility: "hidden" },
    { id: "coin", type: "loot", parent: "chest", name: "Coin", items: [{ name: "Coin" }] },
    { id: "letter", type: "document", parent: "r", name: "Letter", form: "letter", text: "Dear" },
    { id: "rune", type: "clue", parent: "r", name: "Rune", content: "It reads east" },
    { id: "plate", type: "trap", parent: "r", name: "Plate", trigger: "step" },
    { id: "idol", type: "fixture", parent: "r", name: "Idol", visibility: "dm-only" },
    { id: "bell", type: "event", parent: "r", trigger: "x" },
    { id: "lurker", type: "npc", parent: "far", name: "Lurker" },
    { id: "gate", type: "passage", a: "r", b: "far", nature: "door", visibility: "hidden" },
  ] };
  const go = (flags) => playerView(doc, { visited: ["r"], flags }, { here: "r" });
  const yes = { "ghost:shown": true, "chest:shown": true, "letter:shown": true, "rune:shown": true, "plate:shown": true, "idol:shown": true, "bell:shown": true, "lurker:shown": true, "gate:shown": true, "ring:shown": true };
  const v = go(yes);
  assert.deepEqual(ids(v), ["r", "ghost", "ring", "chest", "letter", "rune", "plate"], "dm-only, events, a passage and a place elsewhere stay out");
  const o = objectsOf(v);
  assert.equal(o.get("letter").text, undefined, "what :done unlocks stays locked");
  assert.equal(o.get("ring").items, undefined);
  assert.equal(o.get("rune").content, "It reads east");
  assert.equal(o.get("ring").parent, "ghost");
  assert.ok(!JSON.stringify(v).includes("shown"));
  assert.equal(objectsOf(go({ ...yes, "letter:done": true })).get("letter").text, "Dear");
  // false: out, and so what is inside; a child shown inside a thing that is out stays out
  const no = go({ ...yes, "ghost:shown": false });
  assert.deepEqual(ids(no), ["r", "chest", "letter", "rune", "plate"]);
  assert.deepEqual(ids(go({ "coin:shown": true })), ["r"], "its holder must be known");
  assert.deepEqual(ids(go({ "coin:shown": true, "chest:shown": true })), ["r", "chest", "coin"]);
  assert.deepEqual(ids(go({ "ghost:shown": false, "ghost:found": true, "ring:found": true, "ring:done": true })), ["r"], "false wins over found, and takes what is inside");
  assert.deepEqual(ids(go({ "gate:shown": "yes", "ghost:shown": 1 })), ["r"], "only true and false are a word");
});

test("playersSee gives the authored ids that go out, as playerView does", () => {
  const state = { visited: ["kitchen"], flags: { "chest:found": true, "kitchen-vault:a:found": true } };
  const see = playersSee(farm(), state, { here: "kitchen" });
  assert.deepEqual([...see.places], ["farm", "house", "kitchen"]);
  assert.deepEqual([...see.visited], ["kitchen"]);
  assert.deepEqual([...see.passages], ["kitchen-hall", "kitchen-vault"]);
  assert.deepEqual([...see.things], ["chest", "lamp", "cook"]);
  assert.equal(see.ids.size, 8);
  const v = playerView(farm(), state, { here: "kitchen", rename: opaque });
  assert.deepEqual(new Set(v.world.objects.filter((o) => !o.unknown).map((o) => o.id)), new Set([...see.ids].map(opaque)));
  assert.equal(playersSee(farm(), {}, {}).ids.size, 0);
});
