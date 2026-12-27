// Helpers of the player-view tests: an opaque rename, random play states, an independent statement of the rules (the
// oracle), mutations of what the players do not know, and the comparison of two views of one world as it grows.
import { DMShape } from "../src/index.js";
import { clone, markersIn } from "./players-gen.js";

/** an opaque, deterministic id (the site will pass something like it) */
export const opaque = (id) => {
  let h1 = 0xdeadbeef ^ 7, h2 = 0x41c6ce57 ^ 7;
  for (let i = 0; i < id.length; i++) { const c = id.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `o${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`;
};

export const deepFreeze = (x) => { if (x && typeof x === "object") { Object.freeze(x); for (const v of Object.values(x)) deepFreeze(v); } return x; };

// ---------- random play states ----------
export function randomState(g, r, { rooms = 0.5, flags = 0.4 } = {}) {
  const visited = [];
  for (const o of g.places) if (o.shape !== undefined && !o.group && r.chance(rooms)) visited.push(o.id);
  for (const o of [...g.groups, g.inn, g.vil]) if (r.chance(0.08)) visited.push(o.id);
  const f = {};
  for (const o of g.doc.objects) {
    if (o.type === "location") continue;
    if (o.type === "passage") {
      for (const k of ["a:found", "b:found"]) if (r.chance(flags / 2)) f[`${o.id}:${k}`] = true;
      if (r.chance(0.3)) f[`${o.id}:open`] = r.chance(0.6);
      if (r.chance(flags / 4)) f[`${o.id}:found`] = true;
      continue;
    }
    if (r.chance(0.12)) f[`${o.id}:shown`] = r.chance(0.5);
    if (r.chance(flags / 2)) f[`${o.id}:found`] = true;
    if (r.chance(flags / 2)) f[`${o.id}:done`] = true;
    if (o.type === "trap" && r.chance(flags / 2)) f[`${o.id}:disarmed`] = true;
    if (o.light && r.chance(0.5)) f[`${o.id}:lit`] = r.chance(0.5);
    if (r.chance(0.05)) f[`${o.id}:seq:0`] = true;
  }
  f.leftover = 0.5;
  const here = visited.length && r.chance(0.8) ? r.pick(visited) : r.chance(0.5) ? r.pick(g.rooms).id : null;
  return { state: { visited, flags: f, night: r.chance(0.5) }, here };
}

// ---------- the rules, stated again, plainly ----------
const THINGS = new Set(["npc", "mob", "loot", "document", "clue", "trap", "fixture", "service"]);
export function oracle(doc, state, here) {
  const by = new Map();
  for (const o of doc.objects) if (!by.has(o.id)) by.set(o.id, o);
  const f = (k) => !!state.flags[k];
  const K = new Set([...state.visited, here].filter((id) => by.get(id)?.type === "location"));
  const ancestors = (id) => { const out = []; for (let o = by.get(by.get(id)?.parent), n = 0; o && n < 99; o = by.get(o.parent), n++) out.push(o.id); return out; };
  const bare = new Set();
  for (const k of K) for (const a of ancestors(k)) if (!K.has(a)) bare.add(a);
  const given = (o) => o.type === "clue" && by.get(o.parent)?.type === "document" && f(`${o.parent}:done`);
  const seen = (o) => f(`${o.id}:found`) || f(`${o.id}:done`) || (o.type === "trap" && f(`${o.id}:disarmed`)) || given(o);
  const sideVisible = (p, e) => {
    const s = p[`side_${e}`], other = e === "a" ? "b" : "a";
    if (s?.visibility !== "hidden") return true;
    return f(`${p.id}:${e}:found`) || (K.has(p[other]) && f(`${p.id}:${other}:found`)) || (!!s.revealed_by && f(`${s.revealed_by}:done`));
  };
  const end = (p, e) => K.has(p[e]) && sideVisible(p, e);
  const passage = (p) => {
    if (p.visibility === "dm-only") return false;
    if ((p.visibility === "hidden" || p.presence) && !(f(`${p.id}:found`) || f(`${p.id}:done`))) return false;
    return end(p, "a") || end(p, "b");
  };
  const shown = (o) => (typeof state.flags[`${o.id}:shown`] === "boolean" ? state.flags[`${o.id}:shown`] : undefined);
  const thing = (o, ignoreDone = false) => {
    if (!THINGS.has(o.type) || o.visibility === "dm-only" || shown(o) === false) return false;
    const s = seen(o), word = shown(o) === true;
    if (o.type === "mob" && !ignoreDone && f(`${o.id}:done`)) return false;
    if (!word) {
      if ((o.visibility === "hidden" || o.presence) && !s) return false;
      if (o.type === "document" && !f(`${o.id}:done`)) return false;
      if ((o.type === "clue" || o.type === "trap") && !s) return false;
    }
    const p = by.get(o.parent);
    if (!p || p.template) return false;
    if (p.type === "location") return K.has(p.id);
    if (p.type === "passage") return passage(p) && ((end(p, "a") && end(p, "b")) || s || word);
    if (!s && !word) return false;
    if (p.type === "event") return f(`${p.id}:done`) && parentOk(p);
    if (p.type === "mob" && f(`${p.id}:done`)) return thing(p, true);
    return thing(p);
  };
  // where an event is: as a thing's place, whatever the event itself says
  const parentOk = (x) => {
    const p = by.get(x.parent);
    if (!p || p.template) return false;
    if (p.type === "location") return K.has(p.id);
    if (p.type === "passage") return passage(p);
    if (p.type === "event") return f(`${p.id}:done`) && parentOk(p);
    if (p.type === "mob" && f(`${p.id}:done`)) return thing(p, true);
    return thing(p);
  };
  return { K, bare, by, thing, passage, sideVisible, seen };
}

/** the paths (see the generator) whose markers never go out; "out" ones go out with a thing that goes out */
const NEVER = new Set(["notes", "tags", "discovery", "where", "ext", "presence", "creatures", "behavior", "catalog", "role", "goals", "personality", "trigger",
  "detect", "disarm", "save", "effect", "interactions", "lock", "key", "when", "entries", "travel",
  "variants", "on", "actions", "knows", "may", "if", "check", "then", "fail"]);
export const decide = (path) => {
  const [type, ...rest] = path.split(".");
  if (path === "id") return "id";
  if (type === "world") return rest[0] === "title" ? "out" : "never";
  if (type === "kinds") return rest[0] === "notes" ? "never" : "cond";
  const head = rest[0];
  if (NEVER.has(head)) return "never";
  if (type === "event" || type === "table" || type === "encounter-table") return "never";
  if (type === "clue" && head === "description") return "never";
  if (type === "loot" && (head === "items" || head === "coins")) return rest[1] === "name" || head === "coins" ? "done" : "never";
  if (type === "service" && head === "offers") return ["name", "price"].includes(rest[1]) ? "out" : "never";
  if (type === "location") return ["name", "description", "conditions", "levels"].includes(head) ? "cond" : "never";
  if (type === "passage") return "never";
  if (type === "mob" && ["name", "description", "count"].includes(head)) return "never";
  if (type === "document" && head === "text") return "done";
  return "out";
};

// ---------- mutations of what the players do not know ----------
const TEXT_KEYS = new Set(["name", "description", "notes", "tags", "where", "discovery", "ext", "behavior", "creatures", "items", "coins", "container", "content",
  "trigger", "effect", "detect", "disarm", "save", "form", "text", "role", "goals", "personality", "catalog", "offers", "hours", "entries", "interactions", "lock",
  "length", "conditions", "presence", "when", "travel", "attitude", "variants", "on", "actions", "knows", "may", "if", "check", "then", "fail"]);
const scribble = (v, r) => {
  if (typeof v === "string") return `${v}~${r.int(1000)}`;
  if (typeof v === "number") return v + 1 + r.int(5);
  if (Array.isArray(v)) return v.map((x) => scribble(x, r));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "mob" || k === "range" || k === "chance" || k === "die" || k === "mode" ? x : scribble(x, r)]));
  return v;
};
/** every id in the world, replaced by f(id) as a whole string (in values, never in keys) */
export const replaceIds = (x, f) => {
  if (typeof x === "string") return f(x);
  if (Array.isArray(x)) return x.map((v) => replaceIds(v, f));
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, replaceIds(v, f)]));
  return x;
};

/**
 * Change things the players do not know, in the ways the issue lists. Gives a new { doc, state }, or null when there is
 * nothing to change this way. `o` is the oracle of the original.
 */
export function mutate(kind, g, doc0, state0, here, r) {
  const doc = clone(doc0), state = clone(state0);
  const o = oracle(doc, state, here);
  const objs = doc.objects;
  const secretPlaces = objs.filter((x) => x.type === "location" && !o.K.has(x.id) && !o.bare.has(x.id));
  const secretThings = objs.filter((x) => THINGS.has(x.type) && !o.thing(x));
  const secretPassages = objs.filter((x) => x.type === "passage" && !o.passage(x));
  const hidden = [...secretPlaces, ...secretThings, ...secretPassages, ...objs.filter((x) => x.type === "event" || x.type === "encounter-table")];
  const descendants = (id) => { const out = new Set([id]); let grown = true; while (grown) { grown = false; for (const x of objs) if (x.parent && out.has(x.parent) && !out.has(x.id)) { out.add(x.id); grown = true; } } return out; };
  const insert = (x) => objs.splice(r.int(objs.length + 1), 0, x);
  switch (kind) {
    case "scribble": {
      for (const x of r.shuffle(hidden).slice(0, 12)) for (const k of Object.keys(x)) if (TEXT_KEYS.has(k)) x[k] = scribble(x[k], r);
      for (const x of r.shuffle(secretPlaces).slice(0, 3)) if (x.shape) { x.shape = "....\n...."; x.legend && delete x.legend; x.origin = { x: x.origin.x + 40, y: x.origin.y + 40 }; }
      for (const x of secretPassages.slice(0, 3)) { x.nature = "portal"; x.closure = "locked"; x.flow = "a-to-b"; x.length = "far"; }
      for (const x of objs) if (!o.K.has(x.id)) x.notes = `${x.notes ?? ""}#`; // notes anywhere, known or not
      for (const x of objs) if (x.type !== "location" || o.K.has(x.id)) { x.tags = ["t"]; x.ext = { z: { q: 1 } }; }
      return { doc, state };
    }
    case "delete": {
      // (not a defeated mob that carried what was taken: that is known)
      const free = (v) => [...descendants(v.id)].every((id) => { const x = objs.find((y) => y.id === id); return x.type === "location" ? !o.K.has(id) && !o.bare.has(id) : x.type === "passage" ? !o.passage(x) : !o.thing(x) || id === v.id && false; });
      const victims = r.shuffle([...secretPlaces, ...secretThings, ...secretPassages]).filter(free).slice(0, 4);
      if (!victims.length) return null;
      const gone = new Set();
      for (const v of victims) for (const id of descendants(v.id)) gone.add(id);
      doc.objects = objs.filter((x) => !gone.has(x.id));
      return { doc, state };
    }
    case "insert": {
      const stray = secretPlaces[0];
      const parents = objs.filter((x) => x.type === "location" && (o.bare.has(x.id) || o.K.has(x.id)) && x.shape === undefined);
      const parent = parents.length ? r.pick(parents) : objs.find((x) => x.type === "location");
      const a = { id: "new-room-a", type: "location", parent: parent.id, name: "N", description: "N", shape: "..\n..", origin: { x: 60, y: 60 }, notes: "n" };
      const b = { id: "new-room-b", type: "location", parent: parent.id, name: "M", shape: "...", origin: { x: 70, y: 60 } };
      insert(a); insert(b);
      insert({ id: "new-door", type: "passage", a: a.id, b: b.id, nature: "door" });
      insert({ id: "new-npc", type: "npc", parent: a.id, name: "who" });
      insert({ id: "new-event", type: "event", parent: r.pick(objs.filter((x) => x.type === "location")).id, trigger: "x" });
      insert({ id: "new-table", type: "encounter-table", parent: r.pick(objs.filter((x) => x.type === "location")).id, die: "d4", entries: [{ range: 1, text: "t" }] });
      insert({ id: "new-dm", type: "fixture", parent: r.pick([...o.K]) ?? parent.id, name: "dm", visibility: "dm-only" });
      insert({ id: "new-hidden", type: "loot", parent: r.pick([...o.K]) ?? parent.id, name: "hidden", visibility: "hidden" });
      if (stray) insert({ id: "new-door-2", type: "passage", a: a.id, b: stray.id, nature: "gate" });
      // a place of no parent at all, and a thing in nothing
      insert({ id: "new-orphan", type: "npc", parent: "nowhere", name: "orphan" });
      insert({ id: "new-unknown-type", type: "quest", parent: parent.id, name: "q" });
      return { doc, state };
    }
    case "secret-door": case "secret-run": {
      // a secret door drawn in a known room, on cells of any kind (floor, road, a terrain) whose neighbours are all of that
      // kind, so that the cells around it say what it was: the view must not change
      const rooms = objs.filter((x) => o.K.has(x.id) && x.shape && !x.group);
      const target = secretPlaces.find((p) => p.shape);
      if (!target) return null;
      for (const room of r.shuffle(rooms)) {
        const sh = DMShape.parse(room.shape), kinds = new Set([".", "_", ...Object.keys(room.terrain ?? {})]);
        const cells = [];
        for (let y = 0; y < sh.h; y++) for (let x = 0; x < sh.w; x++) cells.push([x, y]);
        for (const [x, y] of r.shuffle(cells)) {
          const c = sh.at(x, y);
          if (!kinds.has(c)) continue;
          // a run of one to three cells in a row, all that kind, with the cells around the run that way too
          const run = [[x, y]];
          if (kind === "secret-run") for (let k = 1; k < 3 && sh.at(x + k, y) === c; k++) run.push([x + k, y]);
          const inRun = (a, b) => run.some(([u, v]) => u === a && v === b);
          const ok = run.every(([u, v]) => sh.dirs.every((d) => { const [a, b] = sh.step(u, v, d); return !sh.inside(a, b) || inRun(a, b) || sh.at(a, b) === c; }));
          if (!ok || (kind === "secret-run" && run.length < 2)) continue;
          const rows = room.shape.split("\n").map((row) => { const m = row.startsWith(">"); return [m, [...(m ? row.slice(1) : row)]]; });
          let glyphs = "";
          for (const [i, [u, v]] of run.entries()) { rows[v][1][u] = "WXYZ"[i]; glyphs += "WXYZ"[i]; }
          room.shape = rows.map(([m, cs]) => (m ? ">" : "") + cs.join("")).join("\n");
          room.legend = { ...(room.legend ?? {}) };
          const doors = [];
          for (const [i, g] of [...glyphs].entries()) {
            const door = { id: `secret-door-${i}`, type: "passage", a: room.id, b: target.id, nature: "door", side_a: { direction: "n", visibility: "hidden", discovery: "search" }, name: "Secret door" };
            room.legend[g] = door.id;
            doors.push(door);
          }
          for (const d of doors) insert(d);
          return { doc, state };
        }
      }
      return null;
    }
    case "rewire": {
      // a door of a known room into one unvisited room now leads to another
      let changed = 0;
      for (const p of objs) if (p.type === "passage" && o.passage(p)) {
        for (const [e, other] of [["a", "b"], ["b", "a"]]) if (o.K.has(p[e]) && !o.K.has(p[other]) && secretPlaces.length) {
          const to = r.pick(secretPlaces.filter((x) => x.id !== p[other]));
          if (to) { p[other] = to.id; p[`side_${other}`] = { direction: "up", description: "other" }; changed++; }
        }
      }
      return changed ? { doc, state } : null;
    }
    case "rename": {
      const victims = new Set([...secretPlaces, ...secretThings, ...secretPassages].map((x) => x.id));
      if (!victims.size) return null;
      const f = (s) => (victims.has(s) ? `${s}-moved` : s);
      doc.objects = replaceIds(objs, f);
      for (const k of Object.keys(state.flags)) { const i = k.indexOf(":"); if (i > 0 && victims.has(k.slice(0, i))) { state.flags[`${k.slice(0, i)}-moved${k.slice(i)}`] = state.flags[k]; delete state.flags[k]; } }
      return { doc, state };
    }
    case "junk-state": {
      for (const x of hidden) { state.flags[`${x.id}:found`] = false; state.flags[`${x.id}:lit`] = true; }
      for (const x of secretThings) if (x.type === "clue" || x.type === "loot") state.flags[`${x.id}:disarmed`] = true;
      // (not a defeated mob that carried what was taken: that is known)
      const loose = (v) => [...descendants(v.id)].every((id) => !o.thing(objs.find((y) => y.id === id)));
      for (const x of secretThings) if (loose(x)) state.flags[`${x.id}:shown`] = false;
      state.flags["nothing:found"] = true; state.flags["nothing:shown"] = true; state.flags["__proto__:done"] = true; state.flags["x:seq:3"] = true; state.flags.leftover = 0.9;
      state.visited = [...state.visited, "nowhere", "new", ...(secretThings[0] ? [secretThings[0].id] : [])]; // not places
      return { doc, state };
    }
    case "levels": {
      let changed = 0;
      for (const x of objs) if (Array.isArray(x.levels)) { x.levels = [{ key: "sub-sub", name: "Deep" }, ...x.levels, { key: "attic-secret", name: "Attic" }]; changed++; }
      return changed ? { doc, state } : null;
    }
    case "reorder": {
      const moved = r.shuffle(hidden).slice(0, 8);
      doc.objects = objs.filter((x) => !moved.includes(x));
      for (const m of moved) doc.objects.splice(r.int(doc.objects.length + 1), 0, m);
      return { doc, state };
    }
    default: throw new Error(kind);
  }
}
export const MUTATIONS = ["scribble", "delete", "insert", "secret-door", "secret-run", "rewire", "rename", "junk-state", "levels", "reorder"];

// ---------- growing ----------
/** whether `old` is contained in `next`: what was said is still said, as the rules allow it to grow */
export function contained(oldView, newView, doneNow) {
  const problems = [];
  const byId = new Map(newView.world.objects.map((x) => [x.id, x]));
  const gone = new Set(), stubIds = new Set(oldView.world.objects.filter((x) => x.unknown).map((x) => x.id));
  const sub = (a, b, path) => {
    if (a === b) return;
    if (Array.isArray(a)) {
      if (!Array.isArray(b)) return problems.push(`${path} is no longer a list`);
      if (path.endsWith(".shape") ) return;
      // a list may grow, in order (targets, levels, legend values), never lose an entry
      let j = 0;
      for (const x of a) {
        if (typeof x === "string" && gone.has(x)) continue; // a defeated mob is no longer pointed to
        const matches = (y) => JSON.stringify(y) === JSON.stringify(x) || (typeof x === "object" && x && subOk(x, y));
        const at = b.findIndex((y, i) => i >= j && matches(y));
        if (at < 0) return problems.push(`${path}: ${JSON.stringify(x)} lost`);
        j = at + 1;
      }
      return;
    }
    if (a && typeof a === "object") {
      if (!b || typeof b !== "object") return problems.push(`${path} lost`);
      for (const [k, v] of Object.entries(a)) {
        if (!(k in b)) { problems.push(`${path}.${k} lost`); continue; }
        sub(v, b[k], `${path}.${k}`);
      }
      return;
    }
    problems.push(`${path}: ${JSON.stringify(a)} became ${JSON.stringify(b)}`);
  };
  const subOk = (a, b) => { const before = problems.length; sub(a, b, "?"); const ok = problems.length === before; problems.length = before; return ok; };
  // a cell that was a removed mark is ground drawn from its neighbours: it may turn into a mark that is now shown, or into
  // other ground when the cells around it changed; a wall, an outside cell or a mark that was sent never changes
  const shapeOk = (a, b, goneGlyphs, oldLegend, newLegend) => {
    const A = a.split("\n"), B = b.split("\n");
    if (A.length !== B.length) return false;
    const fixed = (c) => c === "#" || c === " " || c === ">" || Object.hasOwn(oldLegend, c);
    return A.every((row, y) => { const x = [...row], z = [...B[y]]; return x.length === z.length && x.every((c, i) => c === z[i] || goneGlyphs.has(c) || (!fixed(c) && (Object.hasOwn(newLegend, z[i]) || !fixed(z[i])))); });
  };
  for (const old of oldView.world.objects) if (!byId.has(old.id) && (old.unknown || old.type === "mob")) gone.add(old.id);
  for (const old of oldView.world.objects) {
    const now = byId.get(old.id);
    if (!now) {
      if (!gone.has(old.id)) problems.push(`${old.id} (${old.type}) disappeared`);
      continue;
    }
    for (const [k, v] of Object.entries(old)) {
      const goneGlyphs = new Set(Object.entries(old.legend ?? {}).filter(([, id]) => gone.has(id)).map(([c]) => c));
      if (k === "shape") { if (!shapeOk(v, now.shape ?? "", goneGlyphs, old.legend ?? {}, now.legend ?? {})) problems.push(`${old.id}.shape changed`); continue; }
      if (k === "parent" && gone.has(v)) continue; // what a defeated mob carried is in its place
      if ((k === "a" || k === "b") && stubIds.has(v)) continue; // a stand-in is replaced by the place
      if (k === "legend") { for (const [c, id] of Object.entries(v)) if (now.legend?.[c] !== id && !gone.has(id)) problems.push(`${old.id}.legend.${c}`); continue; }
      if (k === "closure") continue;
      if (!(k in now)) { problems.push(`${old.id}.${k} lost`); continue; }
      sub(v, now[k], `${old.id}.${k}`);
    }
  }
  // flags and visits only grow
  for (const [k, v] of Object.entries(oldView.state.flags)) if (newView.state.flags[k] !== v && !gone.has(k.split(":")[0]) && !k.endsWith(":open")) problems.push(`flag ${k}`);
  for (const v of oldView.state.visited) if (!newView.state.visited.includes(v)) problems.push(`visited ${v}`);
  return problems;
}

export { markersIn };

/** where two values first differ, as a short text (for the message of a failed comparison) */
export function diffPath(a, b, path = "") {
  if (a === b) return null;
  if (typeof a !== typeof b || !a || !b || typeof a !== "object") return `${path}: ${JSON.stringify(a)?.slice(0, 80)} / ${JSON.stringify(b)?.slice(0, 80)}`;
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  for (const k of keys) {
    if (!(k in a)) return `${path}.${k}: missing / ${JSON.stringify(b[k])?.slice(0, 80)}`;
    if (!(k in b)) return `${path}.${k}: ${JSON.stringify(a[k])?.slice(0, 80)} / missing`;
    const d = diffPath(a[k], b[k], Array.isArray(a) && a[k]?.id ? `${path}[${a[k].id}]` : `${path}.${k}`);
    if (d) return d;
  }
  return null;
}

/** the ids that are in one view and not the other, and in what order they are */
export function idDiff(a, b) {
  const ids = (v) => v.world.objects.map((o) => o.id);
  const A = new Set(ids(a)), B = new Set(ids(b));
  const only = (v, S) => v.world.objects.filter((o) => !S.has(o.id)).map((o) => `${o.type}:${o.id}${o.unknown ? "(stand-in)" : ""}`);
  return `only before: ${only(a, B).join(",")}; only after: ${only(b, A).join(",")}`;
}
