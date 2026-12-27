// Bringing a world of an older version up to FORMAT_VERSION: only what the format changed, never new content.
import "./shape.js";
import { older, resolve, readWorld, FORMAT_VERSION, FLOOR_NATURES, BUILTIN_KINDS } from "./world.js";

const S = globalThis.DMShape;
const RESERVED = new Set([".", "#", "_", ">", " ", "\t", "\r", "\n"]);
const GLYPHS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!$%&*+=?@^~:;"];
const CLOSABLE = new Set(["door", "gate", "trapdoor"]);

/** a note: `code` and `args` for a tool that translates, `text` the English sentence with {0}, {1}... filled */
const note = (code, template, ...args) => ({ code, args, text: template.replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)])) });

/** the objects of the document with their templates resolved, by id */
const view = (doc) => resolve(doc.objects);

/** what a person calls an object, for the notes */
function nameOf(by, o, depth = 0) {
  if (!o) return "";
  if (o.name) return o.name;
  if (depth > 20) return o.id;
  if (o.type === "passage") return `${nameOf(by, by.get(o.a), depth + 1)} ↔ ${nameOf(by, by.get(o.b), depth + 1)}`;
  const parent = by.get(o.parent);
  if (o.type === "location" && parent?.type === "location" && parent.group === true) return `${nameOf(by, parent, depth + 1)} · ${o.id}`;
  return o.creatures?.[0]?.name || o.items?.[0]?.name || o.form || o.id;
}

/** a character free in this location's plan, for a thing or a terrain */
function freeGlyph(loc, prefer = "") {
  const used = new Set([...Object.keys(loc.legend || {}), ...Object.keys(loc.terrain || {}), ...(loc.shape || "")]);
  const name = String(prefer).normalize("NFD").replace(/[^A-Za-z0-9]/g, "");
  for (const c of [...name.slice(0, 1).toUpperCase(), ...name.slice(0, 1).toLowerCase(), ...String(prefer).slice(0, 1), ...GLYPHS]) {
    if (c && !RESERVED.has(c) && !used.has(c)) return c;
  }
  for (let code = 0x3b1; ; code++) { const c = String.fromCodePoint(code); if (!used.has(c)) return c; }
}

/** the way the plan of a location faces ("n" without an orientation), from it or the nearest place above */
function upOf(doc, by, loc) {
  for (let o = loc, n = 0; o && n < 100; o = by.get(o.parent), n++) if (o.orientation) return o.orientation.up || "n";
  return doc.world?.orientation?.up || "n";
}

/** takes the story out of an older world (SPEC §12): quests, nodes and what sits in them, a clue's node and
 * leads_to, and targets pointing into the story; null when there is none */
function takeStory(doc) {
  const by = new Map(doc.objects.map((o) => [o.id, o]));
  const inStory = (o) => { for (const seen = new Set(); o && !seen.has(o.id); seen.add(o.id), o = by.get(o.parent)) if (o.type === "quest" || o.type === "node") return true; return false; };
  const objects = doc.objects.filter(inStory), ids = new Set(objects.map((o) => o.id)), clues = [];
  for (const o of doc.objects) {
    if (ids.has(o.id)) continue;
    if (o.type === "clue" && (o.node || o.leads_to)) {
      clues.push({ clue: o.id, ...(o.node && { node: o.node }), ...(o.leads_to && { leads_to: o.leads_to }) });
      delete o.node; delete o.leads_to;
    }
    if (o.targets?.some((t) => ids.has(t))) { o.targets = o.targets.filter((t) => !ids.has(t)); if (!o.targets.length) delete o.targets; }
  }
  if (!objects.length && !clues.length) return null;
  doc.objects = doc.objects.filter((o) => !ids.has(o.id));
  return { format: "openworld-scenario", draft: "Taken out of the world when it moved to OWF 0.7, which no longer holds the scenario. The format of this file is not specified yet.", world: doc.world?.title || "", objects, clues };
}

// ---------- the steps: each takes the working copy and the version it started from ----------

/** 0.4: doors without closure were open before */
function closure(ctx) {
  let n = 0;
  for (const p of ctx.doc.objects) if (p.type === "passage" && CLOSABLE.has(p.nature) && !p.closure) { p.closure = "open"; n++; }
  if (n) ctx.notes.push(note("closure-open", "{0} doors had no closure: written “open”, as version {1} meant.", n, ctx.from));
}

/** 0.5: "_" is a road, so a key "_" gets another character */
function underscore(ctx) {
  const by = view(ctx.doc);
  for (const loc of ctx.doc.objects) {
    const keys = loc.type === "location" ? ["legend", "terrain"].filter((k) => loc[k] && "_" in loc[k]) : [];
    if (!keys.length) continue;
    // one character for the place, whichever of its keys said "_", so that the plan stays joined to both
    const c = freeGlyph(loc, "");
    for (const k of keys) { loc[k][c] = loc[k]._; delete loc[k]._; }
    if (typeof loc.shape === "string") loc.shape = loc.shape.split("_").join(c);
    ctx.notes.push(note("glyph-renamed", "In {0}, the character “_” (a road since 0.5) is now “{1}”.", nameOf(by, by.get(loc.id)), c));
  }
}

/** whether an end of a floor passage drew its stairs against a wall */
function inWall(doc, by, p) {
  return ["a", "b"].some((end) => {
    const L = by.get(p[end]), dir = p[`side_${end}`]?.direction;
    return !!(L?.shape && (dir === "up" || dir === "down") && S.glyphFor(L.legend, p.id) && S.derive(S.parse(L.shape), L.legend, p.id, upOf(doc, by, L)).gridDir);
  });
}

/** 0.6: stairs and the like going up or down are in the floor even against a wall */
function floorStairs(ctx) {
  const by = view(ctx.doc);
  const moved = ctx.doc.objects.filter((p) => p.type === "passage" && FLOOR_NATURES.has(p.nature) && inWall(ctx.doc, by, p)).map((p) => nameOf(by, by.get(p.id)));
  if (moved.length) ctx.notes.push(note("stairs-in-floor", "Stairs, ladders and trapdoors against a wall are now in the floor, not in the wall (version 0.6): {0}. If one was a doorway onto stairs, make it a door going down.", moved.join(", ")));
}

/** 0.7: the scenario left the format: quests, nodes, what sits in them and where clues lead */
function storyOut(ctx) {
  const story = takeStory(ctx.doc);
  if (!story) return;
  ctx.story = story;
  ctx.notes.push(note("story-out", "The story is no longer part of a world (version 0.7): its quests and scenes ({0}) and where its clues lead were taken out.", story.objects.filter((o) => o.type === "quest" || o.type === "node").length));
}

/** 0.8: rooms joined by stairs under one place are on levels of it (SPEC §8.6), from the bottom up */
function levels(ctx) {
  const rw = readWorld({ ...ctx.doc, version: "0.8" }), by = view(ctx.doc), split = [], own = new Map(ctx.doc.objects.map((o) => [o.id, o]));
  for (const P of ctx.doc.objects) {
    if (P.type !== "location" || P.template || P.levels) continue;
    const inferred = rw.inferLevels(P.id);
    if (!inferred || inferred.length < 2) continue;
    P.levels = inferred.map((l, i) => ({ key: `level-${i + 1}`, name: ctx.levelName(i) }));
    inferred.forEach((l, i) => { for (const id of l.rooms) { const r = own.get(id); if (r) r.level = `level-${i + 1}`; } });
    split.push(nameOf(by, by.get(P.id)));
  }
  if (split.length) ctx.notes.push(note("levels-inferred", "Rooms joined by stairs in one place are now on levels of it (version 0.8): {0}. Their levels are named “{1}”, “{2}”…", split.join(", "), ctx.levelName(0), ctx.levelName(1)));
}

/** 0.10: `bounded: false` was ignored before (every place was bounded): written true */
function bounded(ctx) {
  let n = 0;
  for (const p of ctx.doc.objects) if (p.type === "location" && p.bounded === false) { p.bounded = true; n++; }
  if (n) ctx.notes.push(note("bounded-written", "{0} places said “not bounded”, which version {1} ignored: written as bounded, as it meant.", n, ctx.from));
}

/** 0.11: a place's ground also says how the party moves there (§7.6); nothing is rewritten */
const GROUND_NOTES = {
  difficult: ["ground-moves", "From version 0.11 a place's ground also says how the party moves there: {0} places of forest, heath, scrub, marsh, mountains or snow are now difficult ground."],
  swim: ["ground-swim", "From version 0.11 a place's ground also says how the party moves there: {0} places of water now need swimming."],
  wade: ["ground-wade", "From version 0.11 a place's ground also says how the party moves there: {0} places of shallow water now need wading."],
  impassable: ["ground-impassable", "From version 0.11 a place's ground also says how the party moves there: {0} places of impassable ground can no longer be crossed."],
};
function ground(ctx) {
  const count = {};
  for (const o of ctx.doc.objects) {
    const moves = o.type === "location" && Object.hasOwn(BUILTIN_KINDS, o.ground) ? BUILTIN_KINDS[o.ground].moves : "open";
    if (moves !== "open") count[moves] = (count[moves] || 0) + 1;
  }
  for (const [moves, n] of Object.entries(count)) if (GROUND_NOTES[moves]) ctx.notes.push(note(GROUND_NOTES[moves][0], GROUND_NOTES[moves][1], n));
}

/** 0.12: a written compass direction picks the side of a passage the shape leaves undecided (§8.7): which ones are drawn elsewhere now */
function directionPicksSide(ctx) {
  const before = readWorld({ ...ctx.doc, version: "0.11" }), after = readWorld({ ...ctx.doc, version: "0.12" }), by = view(ctx.doc);
  const moved = after.passages.filter((p) => ["a", "b"].some((end) => !!p[`side_${end}`]?.direction && after.get(p[end])?.shape && after.wallEdge(p, end) !== before.wallEdge(before.get(p.id), end)));
  if (moved.length) ctx.notes.push(note("direction-picks-side", "From version 0.12 a written compass direction picks the side of a passage the plan leaves undecided, so these passages are now drawn on that side: {0}.", moved.map((p) => nameOf(by, by.get(p.id))).join(", ")));
}

/** 0.18: what a mob carries is reachable once it is defeated, and a captured mob is defeated (§10.1) */
function capturedLoot(ctx) {
  const by = view(ctx.doc), held = new Set(ctx.doc.objects.filter((o) => o.parent && by.get(o.parent)?.type === "mob" && by.get(o.parent).captured === true).map((o) => o.parent));
  if (held.size) ctx.notes.push(note("captured-loot", "From version 0.18 what a mob carries is reachable once it is defeated, and a captured mob is defeated, so what these carry is now reachable: {0}.", [...held].map((id) => nameOf(by, by.get(id))).join(", ")));
}

/** 0.8: a place entered only through passages that no passage reaches is an error (rule 15), it was a warning; nothing is rewritten */
function unreachable(ctx) {
  const rw = readWorld({ ...ctx.doc, version: FORMAT_VERSION }), reached = new Set(), by = view(ctx.doc);
  const reach = (id) => {
    const queue = [id];
    while (queue.length) {
      const x = queue.pop();
      if (reached.has(x)) continue;
      reached.add(x);
      for (const n of rw.neighbours(x)) queue.push(n.id);
    }
  };
  for (const loc of rw.all) if (loc.type === "location" && rw.passages.some((p) => p.a === loc.id || p.b === loc.id || rw.within(p.a, loc.id) || rw.within(p.b, loc.id))) reach(loc.id);
  const lost = rw.all.filter((o) => o.type === "location" && o.parent && rw.get(o.parent)?.access === "passages" && !reached.has(o.id));
  if (lost.length) ctx.notes.push(note("unreachable", "From version 0.8 a place that no passage reaches, in a place entered only through passages, is an error, not a warning: {0}.", lost.map((o) => nameOf(by, by.get(o.id))).join(", ")));
}

// 0.13 to 0.19 (but 0.18) need no step: every change is optional and leaves older worlds meaning what they meant.
const STEPS = [["0.4", closure], ["0.5", underscore], ["0.6", floorStairs], ["0.7", storyOut], ["0.8", levels], ["0.10", bounded], ["0.11", ground], ["0.12", directionPicksSide], ["0.18", capturedLoot]];
// checks that look at the world as it ends up, run after every step
const LAST = [["0.8", unreachable]];

/**
 * Brings a world of an older version up to FORMAT_VERSION. Pure: the world given is not changed; a new one is returned.
 * Only what the format changed is rewritten (a door without closure, a "_" key, ...): no content is invented, ids never
 * change and fields it does not know are kept. A world already current comes back as a copy with no notes.
 * Returns `{ world, notes, story }`: `notes` are `{ code, args, text }` for what the user should know (`text` is English,
 * `code` and `args` let a tool translate), `story` is what version 0.7 took out of the world, or null.
 * `levelName(i)` names the levels made at 0.8 (default "Level 1", "Level 2"...).
 */
export function upgrade(world, { levelName = (i) => `Level ${i + 1}` } = {}) {
  const doc = structuredClone(world), from = String(doc.version || "0.1");
  if (!older(from, FORMAT_VERSION)) return { world: doc, notes: [], story: null };
  const ctx = { doc, from, notes: [], story: null, levelName };
  for (const [version, step] of STEPS) if (older(from, version)) step(ctx);
  doc.version = FORMAT_VERSION;
  for (const [version, check] of LAST) if (older(from, version)) check(ctx);
  ctx.notes.unshift(note("version", "This world was written for version {0} of the format; it is saved in version {1}.", from, FORMAT_VERSION));
  return { world: doc, notes: ctx.notes, story: ctx.story };
}
