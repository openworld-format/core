// OpenWorld Core: the rules of SPEC.md §15.2 (26 to 29) and the warning 11 of §15.3, for the structure of 0.19
// (conditions, effects, triggers, `on`, `variants`, `actions`, `knows`, `may`). A validator calls `checkStructure`
// beside its own rules. Ported from the reference check in the spec's scripts/rules.mjs. Pure; no schema check here.
import { older, resolve } from "./world.js";

// the types an id must have, by the key that names it in a condition, an effect or a trigger
const TYPES = {
  passage: ["passage"], loot: ["loot"], has: ["loot"], trap: ["trap"], event: ["event"], document: ["document"], table: ["encounter-table"],
  place: ["location"], first_visit: ["location"], at: ["location"], to: ["location"], clue: ["clue"],
};
const CREATURE_TARGETS = new Set(["kill", "revive", "knock-out", "wake", "capture", "release", "set-attitude"]);
const CONTAINED = ["mob", "loot", "clue", "npc", "trap", "fixture", "event", "encounter-table", "service", "document"];
const ATTRS = {
  passage: ["closure"], mob: ["alive", "conscious", "captured", "attitude", "defeated"], npc: ["alive", "conscious", "captured", "attitude", "defeated"],
  trap: ["armed"], fixture: ["lit"], loot: ["taken", "lit"], event: ["happened"],
};
const PLAIN = new Set(["do", "text", "minutes", "side", "attitude", "ext"]);
const CHECKS = ["discovery", "detect", "disarm", "save", "lock"];
const isCondition = (c) => !!c && typeof c === "object" && !Array.isArray(c) && !("skill" in c);
const list = (v) => (Array.isArray(v) ? v : []);

/** whether a world of this version may not use the structure of 0.19 (rule 26): what it uses, as a list of object ids */
function usesStructure(o) {
  const own = ["on", "variants", "actions", "knows", "may"].some((k) => k in o);
  const reacts = (o.type === "event" || o.type === "trap") && ["when", "if", "check", "then", "fail"].some((k) => o[k] !== null && typeof o[k] === "object");
  const sides = [o.side_a, o.side_b].some((s) => s?.variants);
  const light = o.type === "location" && o.light !== null && typeof o.light === "object";
  return own || reacts || sides || light || CHECKS.some((f) => isCondition(o[f]));
}

/**
 * Checks a world against rules 26 to 29 of SPEC §15.2 and the warning 11 of §15.3. `error(message)` and `warn(message)` are called for each
 * finding, as the validator's `lint` does; without them the findings are returned as `{ errors, warnings }` (lists of strings), which they
 * always are. A world before 0.19 is checked for rule 26 only. Never throws on a malformed world: what it cannot read it does not check.
 */
export function checkStructure(world, error, warn) {
  const errors = [], warnings = [];
  const err = (o, m) => { errors.push(`${o.id}: ${m}`); error?.(`${o.id}: ${m}`); };
  const warning = (o, m) => { warnings.push(`${o.id}: ${m}`); warn?.(`${o.id}: ${m}`); };
  const objects = list(world?.objects).filter((o) => o && typeof o === "object");
  if (older(world?.version ?? "0.1", "0.19")) {
    for (const o of objects) if (usesStructure(o)) err(o, `uses the structure of 0.19 under version ${world.version}`);
    return { errors, warnings };
  }
  const byId = resolve(objects); // `from` resolved (rule 27)
  const ctx = { byId, err, warning };
  for (const o of byId.values()) if (!o.template) checkObject(ctx, o);
  return { errors, warnings };
}

const need = ({ byId, err }, o, id, types, what) => {
  const t = byId.get(id);
  if (!t) return err(o, `${what} names ${id}, which does not exist`);
  if (!types.includes(t.type) || (t.template && types.includes("location"))) err(o, `${what} names ${id}, a ${t.type}, where a ${types.join(" or ")} is needed`);
};
const within = (byId, id, place) => { for (let o = byId.get(id), seen = new Set(); o && !seen.has(o.id); seen.add(o.id), o = byId.get(o.parent)) if (o.id === place) return true; return false; };

function condition(ctx, o, c) {
  if (!c || typeof c !== "object") return;
  for (const [k, v] of Object.entries(c)) {
    if (k === "all" || k === "any") list(v).forEach((x) => condition(ctx, o, x));
    else if (k === "not") condition(ctx, o, v);
    else if (k === "object") objectCondition(ctx, o, c);
    else if (TYPES[k]) need(ctx, o, v, TYPES[k], `condition ${k}`);
    else if (k === "known" && !ctx.byId.has(v)) ctx.err(o, `condition names ${v}, which does not exist`);
  }
}
/** rule 28: `{ object, <attribute>... }` */
function objectCondition({ byId, err }, o, c) {
  const t = byId.get(c.object);
  if (!t) return err(o, `condition names ${c.object}, which does not exist`);
  for (const a of Object.keys(c).filter((k) => k !== "object")) {
    if (!(ATTRS[t.type] ?? []).includes(a)) err(o, `${c.object} is a ${t.type}, which has no ${a}`);
    if (a === "happened" && (t.repeat ?? "once") !== "once") err(o, `${c.object} can happen again: it is never "happened"`);
    if (a === "lit" && !t.light) err(o, `${c.object} gives no light`);
  }
}

function effect(ctx, o, e) {
  if (!e || typeof e !== "object") return;
  const { byId } = ctx;
  for (const [k, v] of Object.entries(e)) {
    if (PLAIN.has(k)) continue;
    if (k === "source") {
      need(ctx, o, v, ["fixture", "loot"], "effect source");
      if (byId.get(v) && !byId.get(v).light) ctx.err(o, `effect source ${v} gives no light`);
    } else if (k === "target") effectTarget(ctx, o, e);
    else if (k === "object") need(ctx, o, v, e.do === "remove" ? ["mob", "npc", "loot"] : CONTAINED, `effect ${e.do}`);
    else if (k === "parent") need(ctx, o, v, ["location", "passage", "npc", "fixture", "loot", "event", "mob"], "effect place");
    else if (TYPES[k]) need(ctx, o, v, TYPES[k], `effect ${k}`);
  }
  // warning 11: an effect that can never apply
  const t = byId.get(e.passage ?? e.source);
  if ((e.do === "lock" || e.do === "close") && t?.nature === "opening") ctx.warning(o, `${e.do} of ${t.id}, an opening, can never apply`);
  if ((e.do === "light" || e.do === "put-out") && t?.light?.fixed) ctx.warning(o, `${e.do} of ${t.id}, a fixed source, can never apply`);
}
function effectTarget(ctx, o, e) {
  const types = CREATURE_TARGETS.has(e.do) ? ["mob", "npc"] : e.do === "see" ? ["clue", "location"] : ["loot", "clue", "document", "fixture", "trap", "passage", "mob", "npc", "service", "event"];
  need(ctx, o, e.target, types, `effect ${e.do}`);
  const t = ctx.byId.get(e.target);
  if (e.do === "find" && t && t.type !== "passage" && t.type !== "trap" && t.visibility !== "hidden") ctx.err(o, `effect find names ${t.id}, which is not hidden`);
}

function reaction(ctx, o, r, where) {
  if (!r || typeof r !== "object") return;
  if (r.if) condition(ctx, o, r.if);
  for (const e of [...list(r.then), ...list(r.fail)]) effect(ctx, o, e);
  if (isCondition(r.check)) condition(ctx, o, r.check);
  if (r.fail && !r.check && !(o.type === "trap" && o.save)) ctx.err(o, `${where}: a fail without a check`);
}

function onTargets(ctx, o) {
  const { byId, err } = ctx;
  for (const [key, reactions] of Object.entries(o.on ?? {})) for (const r of list(reactions)) {
    reaction(ctx, o, r, `on.${key}`);
    if (!r?.target) continue;
    const t = byId.get(r.target);
    if (key === "rest") err(o, "on.rest has no target");
    else if (!t) err(o, `target ${r.target} does not exist`);
    else if (!(within(byId, r.target, o.id) || (t.type === "passage" && (t.a === o.id || t.b === o.id)))) err(o, `target ${r.target} is not in the place`);
  }
}
function trigger(ctx, o) {
  if (!o.when || typeof o.when !== "object") return; // the `when` of an encounter table is a text
  for (const [k, v] of Object.entries(o.when)) {
    if (TYPES[k]) need(ctx, o, v, TYPES[k], `trigger ${k}`);
    else if (!["do", "after", "attitude", "side"].includes(k) && !ctx.byId.has(v)) ctx.err(o, `trigger names ${v}, which does not exist`);
  }
}
function uniqueNames(ctx, o, items, what) {
  const seen = new Set();
  for (const a of list(items)) { if (seen.has(a?.name)) ctx.err(o, `two ${what} named ${a.name}`); seen.add(a?.name); }
}
function checkObject(ctx, o) {
  for (const f of CHECKS) if (isCondition(o[f])) condition(ctx, o, o[f]);
  for (const v of list(o.variants)) condition(ctx, o, v?.if);
  for (const s of [o.side_a, o.side_b]) for (const v of list(s?.variants)) condition(ctx, o, v?.if);
  trigger(ctx, o);
  if (o.type === "event" || o.type === "trap") reaction(ctx, o, o, "reaction");
  onTargets(ctx, o);
  for (const a of [...list(o.actions), ...list(o.may)]) reaction(ctx, o, a, `action ${a?.name}`);
  uniqueNames(ctx, o, o.actions, "actions");
  uniqueNames(ctx, o, o.may, "may actions");
  for (const k of list(o.knows)) { if (k?.clue) need(ctx, o, k.clue, ["clue"], "knows"); if (k?.if) condition(ctx, o, k.if); }
}
