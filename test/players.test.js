// The player view: what the players may see. The tests that matter most are the canary (a marker in every string and
// number of a generated world, none of which may come out unless the rules say so), the indistinguishability test
// (change what the players do not know: the view must not change by one byte) and the growing test.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { playerView, readWorld, DMShape } from "../src/index.js";
import { genWorld, rng, clone, markersIn, example, specExample, SCHEMA_URL, SPEC_SCHEMA_URL } from "./players-gen.js";
import { opaque, deepFreeze, randomState, oracle, decide, mutate, MUTATIONS, contained, replaceIds, diffPath, idDiff } from "./players-util.js";

const schema = JSON.parse(readFileSync(SCHEMA_URL));
const view = (g, s, rename = opaque) => playerView(g.doc, s.state, { here: s.here, rename });
/** the rounds of random states of each leak test; OWF_ROUNDS=20 npm test runs twenty times as many */
const MORE = Math.max(1, Number(process.env.OWF_ROUNDS) || 1);
const WORLDS = [[1, false], [2, true], [3, false], [4, true], [5, false], [6, true]];

// ---------- the schema: a new attribute fails here until somebody decides ----------

/** what each type does with each attribute of the schema: "out" (sent, when the thing is), "never", "cond" (sent under a
 *  condition the rules state), "shape" (structure, sent for places the party knows) */
const DECISIONS = {
  base: { id: "out", type: "out", name: "cond", parent: "out", description: "cond", notes: "never", tags: "never", visibility: "never", discovery: "never", presence: "never", where: "never", template: "never", from: "never", ext: "never" },
  location: { access: "shape", bounded: "shape", conditions: "out", entry: "never", footprint: "shape", grid: "shape", ground: "shape", group: "shape", legend: "shape", level: "shape", levels: "shape", light: "shape", on: "never", orientation: "shape", origin: "shape", shape: "shape", site: "shape", surface: "shape", terrain: "shape", variants: "never" },
  passage: { a: "out", b: "out", closure: "cond", flow: "never", key: "never", length: "never", lock: "never", nature: "cond", side_a: "cond", side_b: "cond" },
  mob: { alive: "never", attitude: "never", behavior: "never", captured: "never", conscious: "never", creatures: "never" },
  loot: { coins: "cond", container: "out", items: "cond", light: "out", taken: "never" },
  clue: { content: "out", targets: "cond" },
  npc: { alive: "never", attitude: "never", captured: "never", conscious: "never", catalog: "never", goals: "never", knows: "never", may: "never", personality: "never", role: "never" },
  trap: { armed: "never", detect: "never", disarm: "never", effect: "never", fail: "never", if: "never", resets: "never", save: "never", then: "never", trigger: "never", when: "never" },
  fixture: { actions: "never", interactions: "never", light: "out" },
  event: { check: "never", effect: "never", fail: "never", happened: "never", if: "never", repeat: "never", then: "never", trigger: "never", when: "never" },
  "encounter-table": { die: "never", entries: "never", mode: "never", travel: "never", used: "never", when: "never" },
  service: { hours: "out", offers: "cond" },
  document: { form: "out", text: "out" },
};
const NESTED = {
  "world-info": { title: "out", system: "never", description: "never", grid: "out", orientation: "out", kinds: "cond", day: "never", game: "never" },
  kind: { name: "out", moves: "out", color: "out", description: "out", notes: "never" },
  side: { direction: "cond", label: "never", description: "never", variants: "never", visibility: "never", discovery: "never", revealed_by: "never" },
  creature: { name: "never", count: "never", catalog: "never", ext: "never" },
  item: { name: "cond", quantity: "cond", catalog: "never", rarity: "never", value: "never", notes: "never", ext: "never" },
  "light-source": { source: "out", bright: "out", dim: "out", unit: "out", lit: "out", fixed: "out" },
  offer: { name: "out", price: "out", catalog: "never", ext: "never" },
  "encounter-entry": { range: "never", text: "never", mob: "never" },
  "encounter-travel": { hours: "never", chance: "never" },
};
const keysOf = (def) => Object.keys(schema.$defs[def].properties || {}).sort();

test("every attribute of the schema has been decided: what the players get of it, or that they never do", () => {
  const live = JSON.parse(readFileSync(existsSync(SPEC_SCHEMA_URL) ? SPEC_SCHEMA_URL : SCHEMA_URL));
  assert.deepEqual(live, schema, "test/fixtures/world.schema.json is a copy of ../spec/schema/world.schema.json: copy it again, then decide the new attributes");
  const base = Object.keys(DECISIONS.base).sort();
  assert.deepEqual(keysOf("base"), base, "base attributes");
  for (const type of Object.keys(DECISIONS).filter((t) => t !== "base")) {
    const own = Object.keys(schema.$defs[type].properties).filter((k) => !base.includes(k)).sort();
    assert.deepEqual(own, Object.keys(DECISIONS[type]).sort(), `attributes of ${type}`);
  }
  for (const [def, decisions] of Object.entries(NESTED)) {
    const keys = def === "world-info" ? Object.keys(schema.$defs[def].properties).sort() : keysOf(def);
    assert.deepEqual(keys, Object.keys(decisions).sort(), `keys of ${def}`);
  }
  assert.deepEqual(Object.keys(schema.$defs).filter((k) => !["object", "nestable", "contained"].includes(k) && schema.$defs[k].allOf?.[0]?.$ref === "#/$defs/base").sort(),
    Object.keys(DECISIONS).filter((t) => t !== "base").sort(), "the types of objects");
});

test("the generated worlds use every attribute of every type, so that the canary has a marker for each", () => {
  const { doc } = genWorld(1, { hex: false });
  const base = Object.keys(DECISIONS.base);
  const exempt = new Set(["location.surface", "location.entry", "passage.parent"]);
  const random = new Set(["visibility", "presence", "template", "from"]); // given to some objects, whatever their type
  for (const type of Object.keys(DECISIONS).filter((t) => t !== "base")) {
    const used = new Set(doc.objects.filter((o) => o.type === type).flatMap((o) => Object.keys(o)));
    for (const k of [...base, ...Object.keys(DECISIONS[type])]) if (!exempt.has(`${type}.${k}`) && !random.has(k)) assert.ok(used.has(k), `no ${type} carries ${k}`);
  }
  for (const k of random) assert.ok(doc.objects.some((o) => k in o), `nothing carries ${k}`);
});

// ---------- the canary ----------


test("canary: no marker of what is unknown comes out, and the expected ones do, over random states", () => {
  let sentThings = 0, hiddenThings = 0;
  for (const [seed, hex] of WORLDS) {
    const g = genWorld(seed, { hex });
    const r = rng(seed * 101);
    for (let round = 0; round < 40 * MORE; round++) {
      const s = randomState(g, r, { rooms: [0.15, 0.5, 0.9][round % 3], flags: [0.1, 0.4, 0.8][round % 3] });
      const o = oracle(g.doc, s.state, s.here);
      for (const rename of [opaque, (id) => id]) {
        const v = playerView(g.doc, s.state, { here: s.here, rename });
        const text = JSON.stringify(v);
        assert.ok(!text.includes(":shown"), "the DM's word is not the players'");
        const opaqueRun = rename === opaque;
        const inText = new Set(text.match(/zq\d+zk?/g)), numsInText = new Set((text.match(/(?<![0-9])7\d{5}(?![0-9])/g) || []).map(Number));
        // the ids: none of the authored ones when they are renamed; none of an unknown thing's otherwise
        const sentId = (id) => (id === undefined ? false : o.K.has(id) || o.bare.has(id) || (o.by.get(id)?.type === "passage" ? o.passage(o.by.get(id)) : o.thing(o.by.get(id))));
        for (const [marker, { id, path }] of g.reg) {
          const obj = o.by.get(id);
          const present = inText.has(marker);
          if (path === "id") {
            if (!obj) { if (opaqueRun) assert.ok(!present, `the level key ${marker} came out through the rename`); continue; } // a level key
            if (opaqueRun) assert.ok(!present, `the id ${marker} of ${id} came out through the rename`);
            else assert.equal(present, !!obj && sentId(id), `id ${id}, sent: ${present}`);
            continue;
          }
          if (id === "world") { if (path === "world.title") assert.ok(present); else if (path !== "kinds.key" && path !== "kinds.name" && path !== "kinds.description") assert.ok(!present, path); continue; }
          if (!obj || obj.template) { assert.ok(!present, `${path} of ${id}`); continue; }
          const d = decide(path);
          const sent = obj.type === "location" ? o.K.has(id) || o.bare.has(id) : obj.type === "passage" ? o.passage(obj) : o.thing(obj);
          if (!sent || d === "never") { assert.ok(!present, `${path} of ${id} came out (sent: ${sent})`); continue; }
          if (obj.type === "location") {
            const secret = obj.visibility === "dm-only" || (!o.K.has(id) && obj.visibility === "hidden");
            if (path === "location.name") assert.equal(present, !secret, `the name of ${id}`);
            else if (path === "location.description") assert.equal(present, o.K.has(id) && !secret, `the description of ${id}`);
            else if (path === "location.conditions") assert.equal(present, o.K.has(id), `the conditions of ${id}`);
            continue;
          }
          if (obj.type === "passage") continue;
          if (d === "done") { if (o.by.get(id) && s.state.flags[`${id}:done`]) assert.ok(present, `${path} of ${id}, taken`); else assert.ok(!present, `${path} of ${id}, not taken`); continue; }
          if (d === "out") { assert.ok(present, `${path} of ${id} should have come out`); sentThings++; }
        }
        for (const [value, { id, path }] of g.nums) {
          const obj = o.by.get(id);
          const sent = obj && !obj.template && (obj.type === "passage" ? o.passage(obj) : o.thing(obj));
          const allowed = path.startsWith("loot.coins") && sent && s.state.flags[`${id}:done`];
          assert.equal(numsInText.has(value), !!allowed, `the number of ${path} of ${id}`);
        }
        hiddenThings += g.doc.objects.length;
      }
    }
  }
  assert.ok(sentThings > 1000 && hiddenThings > 10000, "the states were varied enough to mean something");
});

test("canary: attributes and types that do not exist today stay out", () => {
  const g = genWorld(7, { hex: true });
  const doc = clone(g.doc);
  for (const [i, x] of doc.objects.entries()) { x.futureAttribute = `fx9${i}x`; x.futureThing = { deep: [`fx8${i}x`] }; }
  doc.objects.push({ id: "a-future-thing", type: "oracle", parent: g.ids.hall.id, name: "fx777x", description: "fx778x" });
  doc.objects.push({ id: "a-future-place", type: "location", parent: g.ids.hall.id, name: "fx779x", futureShape: "fx780x" });
  doc.world.futureWorld = "fx781x";
  const r = rng(11);
  for (let i = 0; i < 20; i++) {
    const s = randomState(g, r, { rooms: 0.9, flags: 0.8 });
    const text = JSON.stringify(playerView(doc, s.state, { here: s.here }));
    assert.ok(!/fx\d+x/.test(text), "an unknown attribute, type or world key came out");
  }
});

// ---------- nothing is changed, nothing is random ----------

test("the inputs are not changed (they can be frozen), and the same input gives the same output", () => {
  const g = genWorld(8, { hex: false });
  const s = randomState(g, rng(3), { rooms: 0.7, flags: 0.5 });
  const doc = deepFreeze(clone(g.doc)), state = deepFreeze(clone(s.state));
  const options = Object.freeze({ here: s.here, rename: opaque });
  const a = playerView(doc, state, options), b = playerView(clone(doc), clone(state), { here: s.here, rename: opaque });
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  a.world.objects.push({ id: "x" }); a.state.visited.push("x"); // the output shares nothing with the input
  assert.equal(JSON.stringify(playerView(doc, state, options)), JSON.stringify(b));
});

// ---------- indistinguishability ----------

test("indistinguishability: change what the players do not know, and the view does not change by a byte", () => {
  let done = 0;
  for (const [seed, hex] of WORLDS) {
    const g = genWorld(seed + 50, { hex });
    const r = rng(seed * 7);
    for (let round = 0; round < 30 * MORE; round++) {
      const s = randomState(g, r, { rooms: [0.2, 0.5, 0.8][round % 3], flags: [0.1, 0.4, 0.8][round % 3] });
      for (const rename of [opaque, (id) => id]) {
        const before = JSON.stringify(playerView(g.doc, s.state, { here: s.here, rename }));
        const kinds = r.shuffle(MUTATIONS).slice(0, 4);
        let doc = g.doc, state = s.state;
        for (const kind of kinds) {
          const m = mutate(kind, g, doc, state, s.here, r);
          if (!m) continue;
          const after = JSON.stringify(playerView(m.doc, m.state, { here: s.here, rename }));
          if (after !== before) assert.fail(`${kind} changed the view (seed ${seed}, round ${round}): ${diffPath(JSON.parse(before), JSON.parse(after))} ${idDiff(JSON.parse(before), JSON.parse(after))}`);
          done++;
          doc = m.doc; state = m.state; // and the next one on top of it
        }
      }
    }
  }
  assert.ok(done > 400, `${done} mutations tried`);
});

test("indistinguishability: every mutation is tried on its own, in every world", () => {
  const tried = new Map();
  for (const [seed, hex] of WORLDS) {
    const g = genWorld(seed + 80, { hex });
    const r = rng(seed);
    for (let round = 0; round < 12 * MORE; round++) {
      const s = randomState(g, r, { rooms: 0.4, flags: 0.3 });
      const before = JSON.stringify(view(g, s));
      for (const kind of MUTATIONS) {
        const m = mutate(kind, g, g.doc, s.state, s.here, r);
        if (!m) continue;
        tried.set(kind, (tried.get(kind) ?? 0) + 1);
        const after = JSON.stringify(playerView(m.doc, m.state, { here: s.here, rename: opaque }));
        if (after !== before) assert.fail(`${kind} changed the view (seed ${seed}): ${diffPath(JSON.parse(before), JSON.parse(after))}`);
      }
    }
  }
  for (const kind of MUTATIONS) assert.ok(tried.get(kind) > 5, `${kind} was tried ${tried.get(kind) ?? 0} times`);
});

// ---------- growing ----------

test("growing: finding more never changes or removes what was sent, but for a defeated mob and a stand-in", () => {
  let steps = 0;
  for (const [seed, hex] of WORLDS) {
    const g = genWorld(seed + 20, { hex });
    const r = rng(seed * 13);
    for (let round = 0; round < 15 * MORE; round++) {
      let s = randomState(g, r, { rooms: 0.15, flags: 0.05 });
      delete s.state.flags.leftover;
      for (const k of Object.keys(s.state.flags)) if (k.endsWith(":open") || k.endsWith(":lit") || k.endsWith(":shown")) delete s.state.flags[k];
      let old = playerView(g.doc, s.state, { here: s.here, rename: opaque });
      for (let step = 0; step < 6; step++) {
        const next = clone(s);
        const more = g.rooms.filter((x) => !next.state.visited.includes(x.id));
        if (more.length && r.chance(0.8)) next.state.visited.push(r.pick(more).id);
        for (const x of r.shuffle(g.doc.objects).slice(0, 8)) {
          if (x.type === "location") continue;
          next.state.flags[`${x.id}:${x.type === "passage" ? r.pick(["a", "b"]) + ":found" : r.pick(["found", "done"])}`] = true;
        }
        const now = playerView(g.doc, next.state, { here: next.here, rename: opaque });
        const problems = contained(old, now);
        assert.deepEqual(problems, [], `seed ${seed}, step ${step}`);
        old = now; s = next; steps++;
      }
    }
  }
  assert.ok(steps > 400);
});

test("identity and opaque renames give the same view, up to ids; an object keeps its new id as more is found", () => {
  const g = genWorld(9, { hex: true });
  const r = rng(5);
  const ids = new Set(g.doc.objects.map((o) => o.id));
  for (const o of g.doc.objects) for (const l of o.levels ?? []) ids.add(l.key);
  for (let round = 0; round < 25 * MORE; round++) {
    const s = randomState(g, r, { rooms: 0.5, flags: 0.5 });
    const a = playerView(g.doc, s.state, { here: s.here }), b = playerView(g.doc, s.state, { here: s.here, rename: opaque });
    const back = (str) => {
      if (ids.has(str)) return opaque(str);
      const m = /^(.+)-([ab])(-\d+)?$/.exec(str);
      if (m && ids.has(m[1])) return `${opaque(m[1])}-${m[2]}${m[3] ?? ""}`;
      const c = str.indexOf(":");
      if (c > 0 && ids.has(str.slice(0, c))) return `${opaque(str.slice(0, c))}${str.slice(c)}`;
      return str;
    };
    const mapKeys = (x) => (Array.isArray(x) ? x.map(mapKeys) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k === "flags" ? k : k, k === "flags" ? Object.fromEntries(Object.entries(v).map(([f, w]) => [back(f), w])) : mapKeys(v)])) : x);
    assert.deepEqual(replaceIds(mapKeys(a), back), b);
    // the ids of the places and things are the rename of their own, whatever else is found
    const s2 = clone(s);
    s2.state.visited.push(r.pick(g.rooms).id);
    const c = playerView(g.doc, s2.state, { here: s.here, rename: opaque });
    const known = new Map(b.world.objects.filter((o) => !o.unknown).map((o) => [o.id, o.type]));
    for (const o of c.world.objects) if (known.has(o.id)) assert.equal(o.type, known.get(o.id));
  }
});

test("rename is called with the ids that go out and the level keys, nothing else, once each; a rename that is not one to one is refused", () => {
  const g = genWorld(10, { hex: false });
  const s = randomState(g, rng(1), { rooms: 0.3, flags: 0.3 });
  const calls = [];
  const v = playerView(g.doc, s.state, { here: s.here, rename: (id) => { calls.push(id); return opaque(id); } });
  assert.equal(new Set(calls).size, calls.length, "once each");
  const out = new Set(v.world.objects.map((o) => o.id));
  const levelKeys = new Set(g.doc.objects.flatMap((o) => (o.levels ?? []).map((l) => l.key)));
  const o = oracle(g.doc, s.state, s.here);
  for (const id of calls) assert.ok(out.has(opaque(id)) || levelKeys.has(id), `${id} was renamed but does not go out`);
  for (const x of g.doc.objects) if (!o.K.has(x.id) && !o.bare.has(x.id) && !(x.type === "passage" ? o.passage(x) : o.thing(x))) assert.ok(!calls.includes(x.id), `${x.id} is unknown but was given to rename`);
  assert.throws(() => playerView(g.doc, s.state, { here: s.here, rename: () => "same" }), /one id to two/);
  assert.throws(() => playerView(g.doc, s.state, { here: s.here, rename: () => "" }), /did not give an id/);
});

// ---------- the DM's word: <id>:shown ----------

const SHOWABLE = new Set(["npc", "mob", "loot", "document", "clue", "trap", "fixture", "service"]);
const descendantsOf = (doc, id) => { const out = new Set([id]); let grown = true; while (grown) { grown = false; for (const x of doc.objects) if (x.parent && out.has(x.parent) && !out.has(x.id)) { out.add(x.id); grown = true; } } return out; };

test("shown: false keeps a thing out, with what is in it, byte for byte as if it did not exist", () => {
  let tried = 0;
  for (const [seed, hex] of WORLDS) {
    const g = genWorld(seed + 120, { hex });
    const r = rng(seed * 31);
    for (let round = 0; round < 20 * MORE; round++) {
      const s = randomState(g, r, { rooms: 0.6, flags: 0.6 });
      for (const k of Object.keys(s.state.flags)) if (k.endsWith(":shown")) delete s.state.flags[k];
      const o = oracle(g.doc, s.state, s.here);
      const sent = g.doc.objects.filter((x) => SHOWABLE.has(x.type) && o.thing(x));
      for (const t of r.shuffle(sent).slice(0, 4)) {
        const gone = descendantsOf(g.doc, t.id);
        const without = { ...g.doc, objects: g.doc.objects.filter((x) => !gone.has(x.id)) };
        const flagged = clone(s.state);
        flagged.flags[`${t.id}:shown`] = false;
        for (const rename of [opaque, (id) => id]) {
          const a = JSON.stringify(playerView(g.doc, flagged, { here: s.here, rename })), b = JSON.stringify(playerView(without, s.state, { here: s.here, rename }));
          if (a !== b) assert.fail(`${t.type} ${t.id}: ${diffPath(JSON.parse(b), JSON.parse(a))}`);
        }
        tried++;
      }
    }
  }
  assert.ok(tried > 200, `${tried} things`);
});

test("shown: true sends a thing that the rules would keep out, as an ordinary one, and never a dm-only one", () => {
  let tried = 0;
  for (const [seed, hex] of WORLDS) {
    const g = genWorld(seed + 140, { hex });
    const r = rng(seed * 37);
    for (let round = 0; round < 20 * MORE; round++) {
      const s = randomState(g, r, { rooms: 0.7, flags: 0.1 });
      for (const k of Object.keys(s.state.flags)) if (k.endsWith(":shown")) delete s.state.flags[k];
      const o = oracle(g.doc, s.state, s.here);
      const keptOut = g.doc.objects.filter((x) => ["npc", "fixture", "loot", "service", "mob"].includes(x.type) && o.K.has(x.parent) && !o.thing(x) && x.visibility !== "dm-only"
        && !s.state.flags[`${x.id}:done`] && !s.state.flags[`${x.id}:found`]);
      for (const t of r.shuffle(keptOut).slice(0, 4)) {
        const shown = clone(s.state);
        shown.flags[`${t.id}:shown`] = true;
        const ordinary = clone(g.doc);
        const copy = ordinary.objects.find((x) => x.id === t.id);
        delete copy.visibility; delete copy.presence;
        for (const rename of [opaque, (id) => id]) {
          const a = JSON.stringify(playerView(g.doc, shown, { here: s.here, rename })), b = JSON.stringify(playerView(ordinary, s.state, { here: s.here, rename }));
          if (a !== b) assert.fail(`${t.type} ${t.id}: ${diffPath(JSON.parse(b), JSON.parse(a))}`);
        }
        assert.ok(JSON.stringify(playerView(g.doc, shown, { here: s.here })).includes(`"${t.id}"`), `${t.id} shown`);
        tried++;
      }
      // dm-only: never, and an event or a table is not for the DM's word
      const everything = clone(s.state);
      for (const x of g.doc.objects) everything.flags[`${x.id}:shown`] = true;
      const text = JSON.stringify(playerView(g.doc, everything, { here: s.here }));
      for (const t of g.doc.objects.filter((x) => (x.visibility === "dm-only" && x.type !== "location") || x.type === "event" || x.type === "encounter-table")) assert.ok(!text.includes(`"id":"${t.id}"`), `${t.id} shown`);
    }
  }
  assert.ok(tried > 150, `${tried} things`);
});

test("a legend list keeps the ids the players may see (0.16)", () => {
  const objects = () => [
    { id: "r", type: "location", shape: "...\n.D.", legend: { D: ["door", "post"] } },
    { id: "out", type: "location" },
    { id: "door", type: "passage", nature: "door", a: "r", b: "out", side_a: { direction: "s" } },
    { id: "post", type: "fixture", parent: "r" },
  ];
  const legendOf = (state) => playerView({ format: "openworld", version: "0.16", world: { title: "t" }, objects: objects() }, state, { here: "r", rename: (id) => id })
    .world.objects.find((o) => o.id === "r").legend;
  assert.deepEqual(legendOf({}), { D: ["door", "post"] });
  assert.deepEqual(legendOf({ flags: { "post:shown": false } }), { D: "door" });
});

test("a hidden id under two legend keys leaves both (0.16)", () => {
  const doc = { format: "openworld", version: "0.16", world: { title: "t" }, objects: [
    { id: "r", type: "location", shape: "P.\nX.", legend: { P: "post", X: ["post", "pit"] } },
    { id: "post", type: "fixture", parent: "r" },
    { id: "pit", type: "fixture", parent: "r" },
  ] };
  const legend = (flags) => playerView(doc, { flags }, { here: "r", rename: (id) => id }).world.objects.find((o) => o.id === "r").legend;
  assert.deepEqual(legend({}), { P: "post", X: ["post", "pit"] });
  assert.deepEqual(legend({ "post:shown": false }), { X: "pit" });
});

test("a list cut down to an id another key names leaves one plain key for it (0.16)", () => {
  const view = (legend, shape, flags) => playerView({ format: "openworld", version: "0.16", world: { title: "t" }, objects: [
    { id: "r", type: "location", shape, legend },
    { id: "post", type: "fixture", parent: "r" }, { id: "pit", type: "fixture", parent: "r" }, { id: "trap", type: "fixture", parent: "r" },
  ] }, { flags }, { here: "r", rename: (id) => id }).world.objects.find((o) => o.id === "r");
  const plainTwice = (legend) => {
    const ids = Object.values(legend).filter((v) => typeof v === "string");
    return ids.length !== new Set(ids).size;
  };
  const one = view({ P: "post", X: ["post", "pit"] }, "P.X\n.X.", { "pit:shown": false });
  assert.deepEqual(one.legend, { P: "post" });
  assert.equal(one.shape, "P.P\n.P.");
  assert.equal(plainTwice(one.legend), false);
  const two = view({ X: ["post", "pit"], Y: ["post", "trap"] }, "X.Y\n.XY", { "pit:shown": false, "trap:shown": false });
  assert.deepEqual(two.legend, { X: "post" });
  assert.equal(two.shape, "X.X\n.XX");
  assert.equal(plainTwice(two.legend), false);
});
