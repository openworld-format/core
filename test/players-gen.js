// A world generator for the player-view tests: villages, groups, hubs with levels, rooms with their own maps, every
// object type with every attribute of the schema, and a unique marker in every string and every number, so that a
// leak can be found by searching the output. Not a test file (it does not end in .test.js).
import { readFileSync, existsSync } from "node:fs";
import { gunzipSync } from "node:zlib";

export const SCHEMA_URL = new URL("./fixtures/world.schema.json", import.meta.url);
export const SPEC_SCHEMA_URL = new URL("../../spec/schema/world.schema.json", import.meta.url);
export const example = (name) => JSON.parse(gunzipSync(readFileSync(new URL(`./fixtures/${name}.owf.gz`, import.meta.url))));
export const specExample = (name) => {
  const url = new URL(`../../spec/examples/${name}.owf`, import.meta.url);
  return existsSync(url) ? JSON.parse(readFileSync(url)) : null;
};

export function rng(seed) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  next.int = (n) => Math.floor(next() * n);
  next.pick = (list) => list[next.int(list.length)];
  next.chance = (p) => next() < p;
  next.shuffle = (list) => { const l = [...list]; for (let i = l.length - 1; i > 0; i--) { const j = next.int(i + 1); [l[i], l[j]] = [l[j], l[i]]; } return l; };
  return next;
}

/** every `zq<n>z` marker in a text, in order */
export const markersIn = (s) => s.match(/zq\d+z/g) || [];

/**
 * A generated world: { doc, reg, nums, rooms, ... }
 *   reg   marker -> { id, path }: where each string marker was written ("npc.name", "loot.items.notes", ...)
 *   nums  number -> { id, path }: the same for numbers (they are 6 digits, from 700000)
 */
export function genWorld(seed, { hex = false, version = "0.15" } = {}) {
  const r = rng(seed);
  let n = 0;
  const reg = new Map(), nums = new Map();
  const mk = (id, path, suffix = "") => { const m = `zq${++n}z`; reg.set(m, { id, path }); return m + suffix; };
  const mkNum = (id, path) => { const v = 700000 + ++n; nums.set(v, { id, path }); return v; };
  const objects = [];
  const byType = new Map();
  const add = (o) => { objects.push(o); if (!byType.has(o.type)) byType.set(o.type, []); byType.get(o.type).push(o); return o; };
  const idOf = (slug) => { const m = `zq${++n}z`; reg.set(m, { id: `${m}-${slug}`, path: "id" }); return `${m}-${slug}`; };
  const check = (id, path) => ({ skill: mk(id, `${path}.skill`), dc: mkNum(id, `${path}.dc`), note: mk(id, `${path}.note`) });
  const ext = (id, path) => ({ [`ns-${n % 7}`]: { key: mk(id, `${path}.ext`) } });
  const light = (id, path) => ({ source: "lantern", bright: 10, dim: 20, unit: "ft", lit: r.chance(0.7), fixed: r.chance(0.2) });

  // ---------- shapes ----------
  /** a w x h plan with glyphs `put` ([[x, y, ch]]) on a map whose origin row is oy */
  const plan = (w, h, oy, put = []) => {
    const rows = Array.from({ length: h }, () => Array(w).fill("."));
    for (const [x, y, ch] of put) rows[y][x] = ch;
    return rows.map((row, y) => (hex && (oy + y) % 2 === 1 ? ">" : "") + row.join("")).join("\n");
  };

  const base = (type, slug, extra = {}) => {
    const id = idOf(slug);
    return { id, type, name: mk(id, `${type}.name`), description: mk(id, `${type}.description`), notes: mk(id, `${type}.notes`), tags: [mk(id, `${type}.tags`)],
      discovery: check(id, `${type}.discovery`), where: mk(id, `${type}.where`), ext: ext(id, `${type}.ext`), ...extra };
  };

  // ---------- world info ----------
  const kindKey = `zq${++n}zk`;
  reg.set(kindKey, { id: "world", path: "kinds.key" });
  const kinds = { [kindKey]: { name: mk("world", "kinds.name"), moves: "difficult", color: "#336699", description: mk("world", "kinds.description"), notes: mk("world", "kinds.notes") } };
  const world = { title: mk("world", "world.title"), system: mk("world", "world.system"), description: mk("world", "world.description"),
    grid: { size: 1, unit: "mi" }, orientation: { up: "n" }, kinds };

  // ---------- places ----------
  const places = [];
  // `then` is a field of the format, and a format file arrives as text: the objects that have it are parsed from JSON text
  const withThen = (o, list) => ({ ...o, ...JSON.parse(`{"then":${JSON.stringify(list)}}`) });
  const shown = (id, path) => [{ do: "show", text: mk(id, path) }];
  const loc = (slug, extra) => {
    const o = add({ ...base("location", slug), ...extra });
    // the structure of 0.19, which no player sees (SPEC §10.16, §10.18)
    o.variants = [{ if: { night: true }, text: mk(o.id, "location.variants.text") }];
    o.on = { rest: [withThen({}, shown(o.id, "location.on.text"))] };
    places.push(o);
    return o;
  };
  const region = loc("region", { bounded: false, grid: { size: 1, unit: "mi" }, orientation: { up: "n" }, light: "dim" });
  region.conditions = [mk(region.id, "location.conditions")];
  const rooms = []; // places with a plan of their own
  const taken = new Map(); // room id -> cells in use
  const GL = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  /** a place with a plan, put on its parent's grid */
  const room = (parent, slug, ox, oy, w, h, extra = {}) => {
    const o = loc(slug, { parent: parent.id, origin: { x: ox, y: oy }, ...extra });
    Object.defineProperty(o, "_", { value: { w, h, oy, put: [], terrainAt: extra.terrainAt }, enumerable: false });
    delete o.terrainAt;
    rooms.push(o);
    taken.set(o.id, new Set());
    return o;
  };
  /** write the plan of a room: its glyphs and what they stand for */
  const finish = (o) => {
    const { w, h, oy, put, terrainAt } = o._;
    const cells = put.map(([x, y, ch]) => [x, y, ch]);
    if (terrainAt) cells.push([...terrainAt, "~"]);
    o.shape = plan(w, h, oy, cells);
    o.legend = Object.fromEntries(put.map(([, , ch, id]) => [ch, id]));
    if (!put.length) delete o.legend;
  };
  const draw = (room_, id, at) => {
    const ch = GL[room_._.put.length];
    room_._.put.push([...at, ch, id]);
    taken.get(room_.id).add(at.join());
    return ch;
  };
  const freeCell = (room_) => {
    const { w, h } = room_._, t = taken.get(room_.id);
    const order = [[1, 0], [2, 0], [1, h - 1], [2, h - 1], [0, 0], [3, 0], [0, h - 1], [3, h - 1], [1, 1], [2, 1]];
    return order.find((c) => !t.has(c.join()) && c[0] < w && c[1] < h);
  };

  // the region: groups of parts, a village site
  const groundKinds = [kindKey, "forest", "hills"];
  const groups = [];
  for (let g = 0; g < 2; g++) {
    const grp = loc(`group-${g}`, { parent: region.id, group: true, ground: groundKinds[g] });
    groups.push(grp);
    for (let k = 0; k < 3 - g; k++) {
      const part = room(grp, `part-${g}${k}`, k * 3, g * 2, 2, 2, { bounded: false, ...(k === 0 ? { terrain: { "~": "deep-water" }, terrainAt: [0, 1] } : {}) });
      if (k === 1) part.ground = r.pick(groundKinds);
    }
  }
  const vil = loc("village", { parent: region.id, site: "village", origin: { x: 8, y: 0 }, footprint: "..", bounded: false, light: "bright" });
  const street = room(vil, "street", 0, 0, 4, 3, { ground: "paved", bounded: false });
  const inn = loc("inn", { parent: vil.id, access: "passages", origin: { x: 4, y: 0 }, shape: plan(12, 3, 0) });
  const manor = loc("manor", { parent: vil.id, access: "passages", origin: { x: 0, y: 4 }, shape: plan(8, 3, 4) });
  const market = room(vil, "market", 8, 4, 8, 3, { bounded: true });
  const lv = { cellar: idOf("cellar-level"), ground: idOf("ground-level"), upper: idOf("upper-level") };
  inn.levels = Object.values(lv).map((key) => ({ key, name: mk(inn.id, "location.levels.name") }));
  const hall = room(inn, "hall", 0, 0, 4, 3, { level: lv.ground });
  const kitchen = room(inn, "kitchen", 4, 0, 4, 3, { level: lv.ground });
  const pantry = room(inn, "pantry", 8, 0, 4, 3, { level: lv.ground });
  const room1 = room(inn, "room-1", 0, 0, 4, 3, { level: lv.upper });
  const room2 = room(inn, "room-2", 4, 0, 4, 3, { level: lv.upper });
  const cellar = room(inn, "cellar", 0, 0, 4, 3, { level: lv.cellar });
  const vault = room(inn, "vault", 4, 0, 4, 3, { level: lv.cellar });
  const hall2 = room(manor, "manor-hall", 0, 0, 4, 3);
  const study = room(manor, "study", 4, 0, 4, 3);
  const stall1 = room(market, "stall-1", 0, 0, 4, 3);
  const stall2 = room(market, "stall-2", 4, 0, 4, 3);
  vil.entry = hall.id;
  for (const o of [vault, inn, region]) if (r.chance(0.4)) o.visibility = r.pick(["hidden", "dm-only"]);

  // ---------- passages ----------
  const passages = [];
  const eventMarker = "EVENT";
  const pass = (slug, a, b, ah, bh, opts = {}) => {
    const p = add({ ...base("passage", slug), a: a.id, b: b.id, nature: opts.nature ?? r.pick(["door", "door", "gate", "opening", "tunnel"]),
      flow: "both", closure: opts.closure ?? r.pick(["open", "closed", "locked", "barred"]), key: [] });
    p.length = mk(p.id, "passage.length");
    p.lock = check(p.id, "passage.lock");
    for (const [end, h, room_] of [["a", ah, a], ["b", bh, b]]) {
      const side = { direction: h.dir, label: mk(p.id, "passage.side.label"), description: mk(p.id, "passage.side.description"), variants: [{ if: { night: true }, text: mk(p.id, "passage.side.variants.text") }] };
      if (r.chance(0.35)) {
        side.visibility = "hidden";
        side.discovery = check(p.id, "passage.side.discovery");
        if (r.chance(0.4)) side.revealed_by = eventMarker;
      }
      p[`side_${end}`] = side;
      draw(room_, p.id, h.at);
    }
    if (r.chance(0.12)) p.visibility = r.pick(["hidden", "dm-only"]);
    passages.push(p);
    return p;
  };
  const E = { dir: "e", at: [3, 1] }, W = { dir: "w", at: [0, 1] };
  pass("street-hall", street, hall, E, W);
  pass("hall-kitchen", hall, kitchen, E, W);
  pass("kitchen-pantry", kitchen, pantry, E, W);
  pass("room1-room2", room1, room2, E, W);
  pass("cellar-vault", cellar, vault, E, W);
  pass("hall2-study", hall2, study, E, W);
  pass("stall1-stall2", stall1, stall2, E, W);
  pass("street-hall2", street, hall2, { dir: "s", at: [1, 2] }, { dir: "n", at: [1, 0] });
  pass("stairs-up", hall, room1, { dir: "up", at: [1, 1] }, { dir: "down", at: [1, 1] }, { nature: "stairs", closure: "open" });
  pass("stairs-down", hall, cellar, { dir: "down", at: [2, 1] }, { dir: "up", at: [2, 1] }, { nature: "stairs", closure: "open" });
  pass("pantry-vault", pantry, vault, { dir: "down", at: [1, 1] }, { dir: "up", at: [1, 1] }, { nature: "trapdoor" });
  pass("study-stall", study, stall1, { dir: "e", at: [3, 0] }, { dir: "w", at: [0, 0] });
  // a second door of the street into the same room as the first
  pass("street-hall-bis", street, hall, { dir: "e", at: [3, 0] }, { dir: "w", at: [0, 0] });

  // ---------- objects ----------
  const tpl = add({ id: idOf("wolves"), type: "mob", template: true });
  Object.assign(tpl, { creatures: [{ name: mk(tpl.id, "mob.creatures.name"), count: 3 }], behavior: mk(tpl.id, "mob.behavior"), notes: mk(tpl.id, "mob.notes") });
  const dress = (o, drawIn) => {
    const v = r.pick(["visible", "visible", "hidden", "dm-only"]);
    if (v !== "visible") o.visibility = v;
    if (r.chance(0.12)) o.presence = mk(o.id, `${o.type}.presence`);
    if (drawIn && r.chance(0.6)) { const c = freeCell(drawIn); if (c) draw(drawIn, o.id, c); }
    return o;
  };
  const makers = {
    npc: (o) => Object.assign(o, { catalog: `cat:${mk(o.id, "npc.catalog")}`, role: mk(o.id, "npc.role"), goals: mk(o.id, "npc.goals"), personality: mk(o.id, "npc.personality"), attitude: "hostile", alive: true, captured: false, conscious: true,
      knows: [{ fact: mk(o.id, "npc.knows.fact") }], may: [withThen({ name: mk(o.id, "npc.may.name"), about: mk(o.id, "npc.may.about") }, shown(o.id, "npc.may.then"))] }),
    mob: (o) => Object.assign(o, { creatures: [{ name: mk(o.id, "mob.creatures.name"), count: mkNum(o.id, "mob.creatures.count"), catalog: `cat:${mk(o.id, "mob.creatures.catalog")}`, ext: ext(o.id, "mob.creatures.ext") }], behavior: mk(o.id, "mob.behavior"), alive: true, attitude: "wary", captured: false, conscious: true }),
    loot: (o) => Object.assign(o, { items: [{ name: mk(o.id, "loot.items.name"), quantity: 2 + (n % 3), catalog: `cat:${mk(o.id, "loot.items.catalog")}`, rarity: "rare", value: mk(o.id, "loot.items.value"), notes: mk(o.id, "loot.items.notes"), ext: ext(o.id, "loot.items.ext") }],
      coins: { gp: mkNum(o.id, "loot.coins.gp"), cp: mkNum(o.id, "loot.coins.cp") }, container: mk(o.id, "loot.container"), taken: false, ...(r.chance(0.4) ? { light: light() } : {}) }),
    document: (o) => Object.assign(o, { form: mk(o.id, "document.form"), text: mk(o.id, "document.text") }),
    clue: (o) => Object.assign(o, { content: mk(o.id, "clue.content"), targets: [] }),
    trap: (o) => Object.assign(o, { trigger: mk(o.id, "trap.trigger"), detect: check(o.id, "trap.detect"), disarm: check(o.id, "trap.disarm"), save: check(o.id, "trap.save"), effect: mk(o.id, "trap.effect"), armed: true, resets: false,
      when: { do: "wait" }, if: { night: true }, fail: shown(o.id, "trap.fail"), ...withThen({}, shown(o.id, "trap.then")) }),
    fixture: (o) => Object.assign(o, { interactions: mk(o.id, "fixture.interactions"), actions: [withThen({ name: mk(o.id, "fixture.actions.name"), about: mk(o.id, "fixture.actions.about") }, shown(o.id, "fixture.actions.then"))], ...(r.chance(0.4) ? { light: light() } : {}) }),
    service: (o) => Object.assign(o, { offers: [{ name: mk(o.id, "service.offers.name"), price: mk(o.id, "service.offers.price"), catalog: `cat:${mk(o.id, "service.offers.catalog")}`, ext: ext(o.id, "service.offers.ext") }], hours: mk(o.id, "service.hours") }),
    event: (o) => Object.assign(o, { trigger: mk(o.id, "event.trigger"), effect: mk(o.id, "event.effect"), repeat: "once", happened: false,
      when: { do: "wait" }, if: { night: true }, check: check(o.id, "event.check"), fail: shown(o.id, "event.fail"), ...withThen({}, shown(o.id, "event.then")) }),
    "encounter-table": (o) => Object.assign(o, { mode: "roll", die: "d6", when: mk(o.id, "table.when"), travel: { hours: 4, chance: "1 in 6" },
      entries: [{ range: "1-3", text: mk(o.id, "table.entries.text"), mob: tpl.id }, { range: "4-6", text: mk(o.id, "table.entries.text") }] }),
  };
  const made = [];
  const put = (type, parent, drawIn) => {
    const o = makers[type](base(type, type));
    o.parent = parent.id;
    dress(o, drawIn);
    made.push(add(o));
    return o;
  };
  const MIX = ["npc", "mob", "loot", "loot", "document", "clue", "trap", "fixture", "fixture", "service", "event", "encounter-table"];
  for (const room_ of rooms) {
    if (room_ === market) continue;
    for (const type of r.shuffle(MIX).slice(0, 7 + r.int(4))) put(type, room_, room_);
  }
  for (const type of ["npc", "fixture", "loot", "event", "encounter-table"]) put(type, market, market);
  for (const g of groups) { put("encounter-table", g, null); put("npc", g, null); }
  { const seq = made.find((o) => o.type === "encounter-table" && o.parent === market.id); Object.assign(seq, { mode: "sequence", used: [0] }); delete seq.die; } // a table in sequence mode, one entry used
  for (const p of passages.slice(0, 4)) { put("trap", p, null); put("mob", p, null); }
  // things inside things
  const nest = (parentType, childType, count) => {
    for (const parent of made.filter((x) => x.type === parentType).slice(0, count)) {
      const child = makers[childType](base(childType, childType));
      child.parent = parent.id;
      if (r.chance(0.3)) child.visibility = r.pick(["hidden", "dm-only"]);
      made.push(add(child));
    }
  };
  nest("mob", "loot", 4); nest("mob", "document", 2); nest("mob", "clue", 2); nest("npc", "loot", 3); nest("fixture", "clue", 3); nest("fixture", "loot", 3);
  nest("document", "clue", 3); nest("loot", "clue", 2); nest("trap", "clue", 1);
  // instances of a template
  for (const room_ of rooms.slice(0, 5)) {
    const id = idOf("pack");
    made.push(add(dress({ id, type: "mob", from: tpl.id, parent: room_.id, name: mk(id, "mob.name"), description: mk(id, "mob.description") }, null)));
  }
  const events = made.filter((x) => x.type === "event");
  for (const o of objects) {
    if (o.type === "clue") o.targets = r.shuffle(objects.filter((x) => x.type !== "clue" && !x.template)).slice(0, 3).map((x) => x.id);
    for (const side of ["side_a", "side_b"]) if (o[side]?.revealed_by === eventMarker) o[side].revealed_by = r.pick(events).id;
  }
  const loots = made.filter((x) => x.type === "loot");
  for (const p of passages) p.key = [r.pick(loots).id];

  for (const o of rooms) finish(o);
  return { doc: { format: "openworld", version, world, objects }, reg, nums, rooms, places, passages, made, events, groups, region, vil, inn, manor, market, lv, kindKey, tpl,
    ids: { hall, kitchen, pantry, room1, room2, cellar, vault, street, hall2, study, stall1, stall2 } };
}

/** a deep copy */
export const clone = (x) => JSON.parse(JSON.stringify(x));
