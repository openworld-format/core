// What an independent review found: each case written first, as a failing test.
import test from "node:test";
import assert from "node:assert/strict";
import { playerView, playersSee, readAloud, readWorld } from "../src/index.js";
import { rng, clone } from "./players-gen.js";

const objectsOf = (v) => new Map(v.world.objects.map((o) => [o.id, o]));
const world = (objects, extra = {}) => ({ format: "openworld", version: "0.15", world: { title: "t", ...extra }, objects });
const view = (doc, visited, flags = {}, rename) => playerView(doc, { visited, flags }, { here: visited[0] ?? null, rename });

// ---------- 1. a door secret from one side ----------

const twoRooms = (sideB = { visibility: "hidden", discovery: "search" }) => world([
  { id: "top", type: "location", name: "Top", access: "passages" },
  { id: "a", type: "location", name: "A", parent: "top", origin: { x: 0, y: 0 }, shape: "...\n..D\n...", legend: { D: "p" } },
  { id: "b", type: "location", name: "B", parent: "top", origin: { x: 3, y: 0 }, shape: "...\nD..\n...", legend: { D: "p" } },
  { id: "p", type: "passage", a: "a", b: "b", nature: "door", closure: "open", side_a: { direction: "e" }, side_b: { direction: "w", ...sideB } },
  { id: "guard", type: "mob", parent: "p", name: "Guard" },
  { id: "plate", type: "trap", parent: "p", name: "Plate" },
]);

test("a door hidden from b is a stand-in at b, and b's plan keeps no mark of it, though both rooms are visited", () => {
  const both = view(twoRooms(), ["a", "b"]), only = view(twoRooms(), ["a"]);
  const o = objectsOf(both);
  assert.deepEqual(o.get("p"), objectsOf(only).get("p"), "as if b were not visited, as far as this passage goes");
  assert.deepEqual(o.get("p"), { id: "p", type: "passage", a: "a", b: "p-b", nature: "door", closure: "open", side_a: { direction: "e" } });
  assert.equal(o.get("b").shape, "...\n...\n...");
  assert.equal(o.get("b").legend, undefined);
  assert.equal(o.get("a").legend.D, "p");
  assert.equal(o.get("p-b").unknown, true);
  assert.ok(!JSON.stringify(both).includes('"p-b"') || o.has("p-b"));
  // found from either end: it is a door of both
  for (const flag of ["p:b:found", "p:a:found"]) {
    const f = objectsOf(view(twoRooms(), ["a", "b"], { [flag]: true }));
    assert.equal(f.get("p").b, "b");
    assert.equal(f.get("b").legend.D, "p");
    assert.equal(f.get("p").side_b.direction, "w");
  }
  // hidden from b and b alone known: not a door at all
  const bOnly = view(twoRooms(), ["b"]);
  assert.ok(!objectsOf(bOnly).has("p"));
  assert.equal(objectsOf(bOnly).get("b").shape, "...\n...\n...");
  // hidden from both: only a's side shows once found there
  const dm = twoRooms({ visibility: "hidden" });
  dm.objects.find((x) => x.id === "p").side_a.visibility = "hidden";
  assert.ok(!objectsOf(view(dm, ["a", "b"])).has("p"));
});

// ---------- 5. things on a passage ----------

test("things on a passage go out when both ends count, or when found, done or shown", () => {
  const mob = (flags, visited = ["a", "b"], doc = twoRooms({})) => objectsOf(view(doc, visited, flags));
  assert.ok(mob({}).has("guard"), "both ends known");
  assert.ok(!mob({}, ["a"]).has("guard"), "only the door is seen");
  assert.ok(!objectsOf(view(twoRooms(), ["a", "b"])).has("guard"), "one end does not count");
  assert.ok(mob({ "guard:found": true }, ["a"]).has("guard"));
  assert.ok(mob({ "guard:done": true }, ["a"]).has("plate") === false);
  assert.ok(mob({ "guard:shown": true }, ["a"]).has("guard"));
  assert.ok(mob({ "plate:found": true }, ["a"]).has("plate"));
});

// ---------- 6. summoned by an event ----------

test("what an event summons goes out only once it has happened, and then only if found, done or shown", () => {
  const doc = world([
    { id: "r", type: "location", name: "R" },
    { id: "bell", type: "event", parent: "r", trigger: "x" },
    { id: "wolf", type: "mob", parent: "bell", name: "Wolf" },
    { id: "gift", type: "loot", parent: "bell", name: "Gift" },
  ]);
  const ids = (flags) => [...objectsOf(view(doc, ["r"], flags)).keys()];
  assert.deepEqual(ids({}), ["r"]);
  assert.deepEqual(ids({ "wolf:found": true, "gift:shown": true, "gift:found": true }), ["r"], "before: never");
  assert.deepEqual(ids({ "bell:done": true }), ["r"], "after: not just so");
  assert.deepEqual(ids({ "bell:done": true, "wolf:found": true }), ["r", "wolf"]);
  assert.deepEqual(ids({ "bell:done": true, "gift:shown": true }), ["r", "gift"]);
  assert.equal(objectsOf(view(doc, ["r"], { "bell:done": true, "gift:shown": true })).get("gift").parent, "r");
  assert.ok(!JSON.stringify(view(doc, ["r"], { "bell:done": true, "gift:shown": true })).includes("bell"));
});

// ---------- 7. targets ----------

test("a clue whose targets are all unknown has no targets", () => {
  const doc = world([{ id: "r", type: "location", name: "R" }, { id: "far", type: "location", name: "F", parent: "r" }, { id: "c", type: "clue", parent: "r", name: "C", content: "x", targets: ["far"] }]);
  const o = objectsOf(view(doc, ["r"], { "c:found": true }));
  assert.ok(!("targets" in o.get("c")));
  assert.deepEqual(objectsOf(view(doc, ["r", "far"], { "c:found": true })).get("c").targets, ["far"]);
});

// ---------- 2. marks on terrain ----------

const strip = (shape, legend = { T: "tr" }, terrain = { "~": "shallow-water" }, extra = []) => {
  const doc = world([{ id: "r", type: "location", name: "R", shape, legend, terrain, ground: "grassland" },
    { id: "tr", type: "trap", parent: "r", name: "T", visibility: "hidden" }, ...extra]);
  return objectsOf(view(doc, ["r"])).get("r").shape;
};

test("a removed mark takes the ground around it, from the cells that go out only", () => {
  assert.equal(strip("~~T~~"), "~~~~~");
  assert.equal(strip("__T__", { T: "tr" }, { "~": "shallow-water" }), "_____");
  assert.equal(strip("..T.."), ".....");
  assert.equal(strip("~TT~~"), "~~~~~", "several marks side by side");
  assert.equal(strip("~TTT~"), "~~~~~");
  assert.equal(strip("T"), ".");
  assert.equal(strip("~T.\n..."), "~..\n...", "a third of what is around is not enough");
  assert.equal(strip(".T~.."), ".~~..", "half of the neighbours is enough");
  assert.equal(strip("#T#"), "#.#", "in a wall: nothing around, plain floor");
  assert.equal(strip("~~~\n~T~\n~~~"), "~~~\n~~~\n~~~");
  assert.equal(strip(">~~~\n.T.\n>~~~"), ">~~~\n.~.\n>~~~", "hex: three above and three below");
});

// ---------- 3. every string loses its DM callouts ----------

test("every string that goes out loses its DM callouts", () => {
  const dm = "\n\n> [!dm]\n> SECRET";
  const doc = world([
    { id: "r", type: "location", name: `Room${dm}`, conditions: [`Fog${dm}`], levels: [{ key: "l1", name: `Ground${dm}` }] },
    { id: "u", type: "location", parent: "r", origin: { x: 0, y: 0 }, shape: ".", level: "l1", ground: "lava" },
    { id: "s", type: "service", parent: "u", name: `Shop${dm}`, hours: `Dawn${dm}`, offers: [{ name: `Ale${dm}`, price: `2 sp${dm}` }] },
    { id: "l", type: "loot", parent: "u", name: `Loot${dm}`, container: `Chest${dm}`, items: [{ name: `Gem${dm}` }], coins: { gp: 1 } },
    { id: "d", type: "document", parent: "u", name: `Doc${dm}`, form: `letter${dm}`, text: `Dear${dm}` },
  ], { kinds: { lava: { name: `Lava${dm}`, moves: "impassable", description: `Hot${dm}` } } });
  const v = view(doc, ["u"], { "l:done": true, "d:done": true });
  const text = JSON.stringify(v);
  assert.ok(!text.includes("SECRET"), text.match(/.{20}SECRET/)?.[0]);
  assert.equal(v.world.world.kinds.lava.description, "Hot");
  assert.equal(objectsOf(v).get("s").offers[0].price, "2 sp");
});

// ---------- 4. read-aloud ----------

test("read-aloud: a lazy continuation of a nested note and a note in a list item are out", () => {
  assert.equal(readAloud("> [!read]\n> You see a hall.\n> > [!note] The king is\n> an impostor."), "> [!read]\n> You see a hall.");
  assert.equal(readAloud("Hello\n- > [!note] secret\n\nWorld"), "Hello\n\nWorld");
  assert.equal(readAloud("- item\n  > [!dm] secret\n  more secret\n\nok"), "- item\n\nok");
  assert.equal(readAloud("1. > [!warning]\n   > x\n\nok"), "ok");
  assert.equal(readAloud("> [!read]\n> shown\n> - > [!note] hidden\n> still hidden: it is the same paragraph"), "> [!read]\n> shown");
});

test("read-aloud, fuzzed: no line of a note ever comes out, whatever the nesting", () => {
  const r = rng(77);
  const prefixes = ["", "> ", ">", "> > ", ">> ", "- ", "- > ", "* > ", "1. > ", "  - > ", "> - ", "> - > ", "   > ", "    > ", "\t> "];
  const kinds = ["read", "READ", "note", "warning", "dm", "Note", "tip"];
  let n = 0, checked = 0;
  for (let round = 0; round < 3000; round++) {
    const paras = [], notes = [];
    for (let p = 0; p < 1 + r.int(4); p++) {
      const lines = [];
      let inNote = false;
      for (let l = 0; l < 1 + r.int(5); l++) {
        const prefix = r.pick(prefixes);
        let content;
        const note = () => { const m = `NOTE${n++}`; notes.push(m); return m; };
        if (r.chance(0.35)) {
          const kind = r.pick(kinds);
          // a read-aloud of the first level of quoting opens a new callout that may be shown; any other marker opens a note
          const real = kind.toLowerCase() === "read" && /^ {0,3}> ?$/.test(prefix);
          if (prefix !== "") inNote = !real; // (a marker with nothing before it is not a callout: it is text)
          content = `[!${kind}]${r.chance(0.5) ? " text" : ""}`;
          if (inNote) content += ` ${note()}`;
        } else {
          content = `line ${l}`;
          if (inNote) content += ` ${note()}`;
        }
        lines.push(prefix + content);
      }
      paras.push(lines.join("\n"));
    }
    const out = readAloud(paras.join("\n\n"));
    for (const m of notes) { assert.ok(!out.includes(m), `${m} in:\n${paras.join("\n\n")}\n---\n${out}`); checked++; }
  }
  assert.ok(checked > 3000);
});

// ---------- 8. linear ----------

test("Markdown expressions are linear: 200,000 characters of brackets take under 100 ms each", () => {
  const long = (unit) => unit.repeat(Math.ceil(200000 / unit.length)).slice(0, 200000);
  const doc = (text) => world([{ id: "r", type: "location", name: "R", description: text }]);
  for (const unit of ["[", "](", "[[", ">", "[](", "![", "> [", "[!", "> > [!", "- > [!x", "[[a|", "[a](", "[x][", "[](#", "[[a]](", "1. ", "> - > ", "\n[a]: #", "[[[[a]]]](b"]) {
    const text = long(unit);
    for (const [name, f] of [["readAloud", () => readAloud(text)], ["playerView", () => view(doc(text), ["r"])], ["lines", () => readAloud(text.replace(/(.{40})/g, "$1\n"))]]) {
      // the best of three: a quadratic expression takes seconds on this input, whatever else the machine is doing
      let ms = Infinity;
      for (let k = 0; k < 3; k++) { const t = performance.now(); f(); ms = Math.min(ms, performance.now() - t); }
      assert.ok(ms < 100, `${name} of ${JSON.stringify(unit)} took ${ms.toFixed(0)} ms`);
    }
  }
});

// ---------- 10. what the DM's screen needs ----------

test("playersSee: `assume` treats places as visited, `blocked` says what no box can show", () => {
  const doc = world([
    { id: "r", type: "location", name: "R" },
    { id: "next", type: "location", parent: "r", name: "Next" },
    { id: "idol", type: "fixture", parent: "r", name: "Idol", visibility: "dm-only" },
    { id: "chest", type: "fixture", parent: "r", name: "Chest", visibility: "hidden" },
    { id: "gem", type: "loot", parent: "chest", name: "Gem" },
    { id: "ghoul", type: "mob", parent: "next", name: "Ghoul" },
    { id: "wolf", type: "mob", parent: "r", name: "Wolf" },
    { id: "pt", type: "event", parent: "r", trigger: "x" },
    { id: "late", type: "npc", parent: "far", name: "Late" },
    { id: "far", type: "location", parent: "r", name: "Far" },
  ]);
  const s = playersSee(doc, { visited: ["r"], flags: { "wolf:done": true } }, { here: "r" });
  assert.deepEqual([...s.blocked].sort(), ["gem", "ghoul", "idol", "late", "wolf"], "dm-only, a holder that is not known, a defeated mob");
  assert.ok(!s.places.has("next"));
  const a = playersSee(doc, { visited: ["r"], flags: {} }, { here: "r", assume: ["next"] });
  assert.ok(a.places.has("next") && a.visited.has("next") && a.things.has("ghoul"));
  assert.ok(!a.blocked.has("ghoul") && a.blocked.has("idol") && a.blocked.has("gem"));
  assert.ok(!playersSee(doc, { visited: ["r"], flags: { "chest:shown": true } }, { here: "r" }).blocked.has("gem"), "once its holder is shown");
  // assume is for the DM's screen: a view for the players does not take it
  assert.ok(!objectsOf(playerView(doc, { visited: ["r"], flags: {} }, { here: "r", assume: ["next"] })).has("next"));
  assert.deepEqual([...playersSee(doc, { visited: [], flags: {} }, { assume: ["nowhere", "idol", "next"] }).visited], ["next"], "only places");
});
