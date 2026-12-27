// OpenWorld Core: the actions of a play log (PLAY.md §5, §6) and replaying a log (§7).
// `apply(game, action)` checks that an action applies and gives the game after it; `replay(world, play)` builds a game's copy
// from the world as prepared and a play file. Pure: nothing that comes in is changed, and the same log on the same world gives
// the same game, bit for bit.
import { minutesOf, older, FORMAT_VERSION } from "./world.js";
import { rollTable, parseChance, facesOf } from "./travel.js";
import { placesPassed } from "./players.js";
import { PlayError, fail, isId, isObj, later, plan, travellerOf, isNight, partyIn } from "./play-core.js";

/** the version of PLAY.md this reads and writes */
export const PLAY_VERSION = "0.4";
/** the contained types of SPEC §6.1 */
const CONTAINED = new Set(["mob", "loot", "clue", "npc", "trap", "fixture", "event", "encounter-table", "service", "document"]);
const IN_LOCATION = ["location", "passage", "npc", "fixture", "loot", "event"];
/** what each contained type may sit in (SPEC §6.3) */
const PARENTS = {
  npc: ["location", "passage"],
  mob: IN_LOCATION, trap: IN_LOCATION, fixture: IN_LOCATION, event: IN_LOCATION, "encounter-table": IN_LOCATION, service: IN_LOCATION,
  loot: [...IN_LOCATION, "mob"], document: [...IN_LOCATION, "mob"],
  clue: [...IN_LOCATION, "mob", "document"],
};
const DOORS = new Set(["door", "gate", "trapdoor"]);
const NAMESPACE = /^[a-z][a-z0-9-]*$/;
const ATTITUDES = ["hostile", "wary", "neutral", "friendly", "allied"];

// ---------- the kinds of field ----------
const isDistance = (d) => isObj(d) && Object.keys(d).every((k) => k === "size" || k === "unit") && Number.isFinite(d.size) && d.size > 0 && typeof d.unit === "string" && d.unit !== "";
const KIND = {
  id: isId,
  ids: (v) => Array.isArray(v) && v.length >= 1 && v.every(isId) && new Set(v).size === v.length,
  name: (v) => typeof v === "string" && v !== "",
  minutes: (v) => Number.isFinite(v) && v >= 0,
  above0: (v) => Number.isFinite(v) && v > 0,
  bool: (v) => typeof v === "boolean",
  nat: (v) => Number.isInteger(v) && v >= 0,
  side: (v) => v === "a" || v === "b",
  attitude: (v) => ATTITUDES.includes(v),
  object: isObj,
  any: () => true,
  ext: (v) => isObj(v) && Object.entries(v).every(([k, x]) => NAMESPACE.test(k) && isObj(x)),
  characteristics: (v) => isObj(v) && (v.pace === undefined || isDistance(v.pace)) && (v.darkvision === undefined || isDistance(v.darkvision)),
  keys: (v) => Array.isArray(v) && v.every((k) => typeof k === "string") && new Set(v).size === v.length,
  entries: (v) => Array.isArray(v) && v.length >= 1 && v.every((e) => isObj(e) && Object.keys(e).every((k) => k === "name" || k === "n") && KIND.name(e.name) && Number.isInteger(e.n) && e.n >= 1),
  rolls: (v) => Array.isArray(v) && v.every((r) => isObj(r) && Object.keys(r).every((k) => ["table", "chance", "die"].includes(k)) && isId(r.table)
    && (r.chance === undefined || (Number.isInteger(r.chance) && r.chance >= 1)) && (r.die === undefined || (Number.isInteger(r.die) && r.die >= 1))),
  travel: (v) => isObj(v),
};
const KIND_WORDS = { id: "an id", ids: "a list of one or more different ids", name: "a string", minutes: "a number of minutes, 0 or more", above0: "a number above 0", bool: "true or false",
  nat: "an integer, 0 or more", side: "`a` or `b`", attitude: `one of ${ATTITUDES.join(", ")}`, object: "an object", ext: "an object whose keys are namespaces (lower case letters, digits, hyphens) and whose values are objects", characteristics: "a map of characteristics (`pace` and `darkvision` are distances { size, unit })",
  keys: "a list of different keys", entries: "a list of { name, n } with n an integer of 1 or more", rolls: "a list of { table, chance?, die? }", travel: "{ pace, day, slow?, swim? }" };

// ---------- the draft of a game that an action changes ----------
function draft(game) {
  const objects = game.world.objects.slice(), pos = new Map();
  objects.forEach((o, i) => { if (!pos.has(o.id)) pos.set(o.id, i); });
  const d = {
    game, objects, pos, changed: false, characters: game.characters, parties: game.parties, ended: game.ended, left: game.left ?? [],
    raw: (id) => (pos.has(id) ? objects[pos.get(id)] : undefined),
    res(id) {
      const o = d.raw(id), t = o?.from && d.raw(o.from);
      if (!t) return o;
      const { template, id: _id, ...base } = t;
      return { ...base, ...o };
    },
    /** change the attributes of an object; an undefined value removes the attribute */
    set(id, patch) {
      const next = { ...d.raw(id) };
      for (const [k, v] of Object.entries(patch)) if (v === undefined) delete next[k]; else next[k] = v;
      objects[pos.get(id)] = next;
      d.changed = true;
    },
    push(o) { pos.set(o.id, objects.length); objects.push(o); d.changed = true; },
    party: (id) => d.parties.find((p) => p.id === id),
    setParty(id, patch) { d.parties = d.parties.map((p) => (p.id === id ? { ...p, ...patch } : p)); },
    /** the ids of the characters and of the parties, ended ones too: one pool (PLAY.md §3.2) */
    taken: (id) => d.characters.some((c) => c.id === id) || d.parties.some((p) => p.id === id) || d.ended.includes(id) || d.left.includes(id),
    children: (id) => objects.filter((o) => o.parent === id),
    /** the locations from `id` up, itself first (a loop is not followed twice) */
    locations(id) {
      const out = [];
      for (let o = d.raw(id), seen = new Set(); o && !seen.has(o.id); seen.add(o.id), o = d.raw(o.parent)) if (o.type === "location") out.push(o.id);
      return out;
    },
    /** change every party (`f(party)` gives its patch, or nothing) */
    eachParty(f) { d.parties = d.parties.map((p) => { const patch = f(p); return patch ? { ...p, ...patch } : p; }); },
  };
  return d;
}

/** the object an action names, checked: it exists, is one of `types` and, unless `template`, not a template */
function need(d, id, types, what, { template = false } = {}) {
  const o = d.res(id);
  if (!o) fail("unknown-id", `${what} ${JSON.stringify(id)} is not in the game`);
  if (!types.includes(o.type)) fail("wrong-type", `${what} ${JSON.stringify(id)} is of type ${o.type}, not ${types.join(" or ")}`);
  if (o.template && !template) fail("wrong-type", `${what} ${JSON.stringify(id)} is a template`);
  return o;
}

/** a place a party can be in, on the draft (PLAY.md §6.2) */
function placeOf(d, id, what) {
  const o = need(d, id, ["location"], what);
  if (o.group === true) fail("field", `${what} ${JSON.stringify(id)} is a group: a party is in one of its parts`);
  if (o.unknown === true) fail("field", `${what} ${JSON.stringify(id)} is not a place`);
  if (o.access === "passages" && d.objects.some((c) => c.parent === id && c.type === "location" && !c.template && c.unknown !== true))
    fail("field", `${what} ${JSON.stringify(id)} is a location with \`access: passages\` that holds places: a party is in one of them`);
  return o;
}

/** a parent for an object of this type, checked (SPEC §6.3), without a cycle */
function parentFor(d, child, parentId, what) {
  const p = d.res(parentId);
  if (!p) fail("unknown-id", `${what} ${JSON.stringify(parentId)} is not in the game`);
  if (p.template) fail("field", `${what} ${JSON.stringify(parentId)} is a template`);
  if (!(PARENTS[child.type] || []).includes(p.type)) fail("field", `${what} ${JSON.stringify(parentId)} is a ${p.type}: ${child.type === "npc" ? "an npc" : `a ${child.type}`} cannot sit in it (SPEC §6.3)`);
  for (let o = p, seen = new Set(); o && !seen.has(o.id); seen.add(o.id), o = d.res(o.parent)) if (o.id === child.id) fail("precondition", `placing ${child.id} in ${parentId} would make a cycle`);
  return p;
}

// ---------- states, as they are now ----------
const closureOf = (o) => o.closure ?? (DOORS.has(o.nature) ? "closed" : "open");
const armedOf = (o) => o.armed !== false;
/** `patch` for an attribute that must now be `value`: nothing when it already is, so that "already so" changes nothing */
const became = (o, key, value, now = o[key]) => (now === value ? {} : { [key]: value });

// ---------- the actions ----------
// `party`: "party" (names an existing party), "new" (the id of the new party in `form`), or "none"
const ACTIONS = {
  "add-character": { party: "optional", req: { character: "id", name: "name" }, opt: { ext: "ext", characteristics: "characteristics" }, run(d, a, p) {
    if (d.taken(a.character)) fail("exists", `the id ${a.character} is already a character's or a party's, or was a character's who left`);
    // `characteristics` (deprecated, PLAY.md §3.2) is kept on the character, unread
    d.characters = [...d.characters, { id: a.character, name: a.name, ...(a.ext ? { ext: structuredClone(a.ext) } : {}), ...(a.characteristics ? { characteristics: structuredClone(a.characteristics) } : {}) }];
    if (p) d.setParty(p.id, { characters: [...p.characters, a.character] });
  } },
  "remove-character": { party: "none", req: { character: "id" }, run(d, a) {
    if (d.left.includes(a.character)) fail("unknown-id", `the character ${a.character} has already left`);
    if (!d.characters.some((c) => c.id === a.character)) fail("unknown-id", `the character ${a.character} is unknown`);
    const p = d.parties.find((x) => x.characters.includes(a.character));
    d.characters = d.characters.filter((c) => c.id !== a.character);
    d.left = [...d.left, a.character];
    if (!p) return;
    if (p.characters.length === 1) { d.parties = d.parties.filter((x) => x.id !== p.id); d.ended = [...d.ended, p.id]; } // the last one: the party ends, as in a join
    else d.setParty(p.id, { characters: p.characters.filter((c) => c !== a.character) });
  } },
  "set-characteristics": { party: "none", req: { character: "id" }, opt: { set: "characteristics", unset: "keys" }, run(d, a) {
    if (a.set === undefined && a.unset === undefined) fail("field", "`set` or `unset` is needed");
    const c = d.characters.find((x) => x.id === a.character);
    if (!c) fail("unknown-id", `the character ${a.character} is unknown`);
    const next = { ...(c.characteristics || {}), ...structuredClone(a.set || {}) };
    for (const k of a.unset || []) delete next[k];
    const { characteristics: _old, ...rest } = c;
    d.characters = d.characters.map((x) => (x === c ? { ...rest, ...(Object.keys(next).length ? { characteristics: next } : {}) } : x));
  } },
  form: { party: "new", req: { characters: "ids", place: "id" }, opt: { clock: "minutes" }, run(d, a) {
    if (d.taken(a.party)) fail("exists", `the id ${a.party} is already a character's or a party's`);
    for (const c of a.characters) {
      if (!d.characters.some((x) => x.id === c)) fail("unknown-id", `the character ${c} is unknown`);
      if (d.parties.some((p) => p.characters.includes(c))) fail("precondition", `the character ${c} is already in a party`);
    }
    placeOf(d, a.place, "`place`");
    d.parties = [...d.parties, { id: a.party, characters: [...a.characters], place: a.place, clock: a.clock ?? 0, visited: [a.place], found: [], seen: [], given: [], held: [], first: d.locations(a.place), leftover: 0 }];
  } },
  split: { party: "party", req: { new: "id", characters: "ids" }, run(d, a, p) {
    if (d.taken(a.new)) fail("exists", `the id ${a.new} is already a character's or a party's`);
    for (const c of a.characters) if (!p.characters.includes(c)) fail("precondition", `the character ${c} is not in the party ${p.id}`);
    if (a.characters.length === p.characters.length) fail("precondition", `a party keeps one character at least: all of ${p.id} would leave`);
    d.parties = [...d.parties.map((x) => (x.id === p.id ? { ...x, characters: x.characters.filter((c) => !a.characters.includes(c)) } : x)),
      { ...p, id: a.new, characters: [...a.characters], visited: [...p.visited], found: [...p.found], seen: [...p.seen], given: [...p.given], held: [], first: [...p.first] }];
  } },
  join: { party: "party", req: { with: "id" }, run(d, a, p) {
    const w = d.party(a.with);
    if (!w) fail("party", `the party ${a.with} has not been formed, or has ended`);
    if (w.id === p.id) fail("precondition", "a party cannot join itself");
    if (w.place !== p.place) fail("precondition", `the parties ${p.id} and ${w.id} are not in the same place`);
    const union = (x, y) => [...x, ...y.filter((v) => !x.includes(v))];
    const lead = w.clock > p.clock ? w : p;
    d.parties = d.parties.filter((x) => x.id !== w.id).map((x) => (x.id === p.id ? { ...x, characters: [...p.characters, ...w.characters], clock: lead.clock, leftover: lead.leftover,
      visited: union(p.visited, w.visited), found: union(p.found, w.found), seen: union(p.seen, w.seen), given: union(p.given, w.given),
      held: union(p.held, w.held), first: union(p.first, w.first) } : x));
    d.ended = [...d.ended, w.id];
  } },
  go: { party: "party", req: { to: "id" }, opt: { minutes: "minutes", travel: "travel", rolls: "rolls" }, run(d, a, p) {
    placeOf(d, a.to, "`to`");
    if (a.minutes !== undefined && a.travel !== undefined) fail("field", "`minutes` and `travel` are both given");
    if (a.rolls !== undefined && a.travel === undefined) fail("field", "`rolls` is given without `travel`");
    let minutes = a.minutes ?? 0, leftover = p.leftover, encounters = [], passed = [];
    if (a.travel !== undefined) {
      const j = plan(d.game, p.id, a.to, a.travel);
      ({ minutes, leftover } = j);
      passed = placesPassed(j.route); // every place the route goes through, in order, joins `visited` (PLAY.md §6.2)
      encounters = settle(j.rolls, a.rolls || []);
    }
    d.setParty(p.id, { place: a.to, first: firstOf(d, p, a.to), visited: [...p.visited, ...[...passed, a.to].filter((id, i, all) => !p.visited.includes(id) && all.indexOf(id) === i)], clock: p.clock + minutes, leftover });
    return { encounters };
  } },
  wait: { party: "party", req: { minutes: "above0" }, run(d, a, p) { d.setParty(p.id, { clock: p.clock + a.minutes }); } },

  open: passageAction((o) => (["locked", "barred"].includes(closureOf(o)) ? `the passage is ${closureOf(o)}` : null), () => "open"),
  close: passageAction((o) => (o.nature === "opening" ? "an opening cannot be closed" : ["locked", "barred"].includes(closureOf(o)) ? `the passage is ${closureOf(o)}` : null), () => "closed"),
  lock: passageAction((o) => (o.nature === "opening" ? "an opening cannot be locked" : ["open", "barred"].includes(closureOf(o)) ? `the passage is ${closureOf(o)}` : null), () => "locked"),
  unlock: passageAction(() => null, (o) => (["locked", "barred"].includes(closureOf(o)) ? "closed" : closureOf(o))), // a door that is not locked or barred is left as it is
  light: sourceAction(true),
  "put-out": sourceAction(false),
  take: { party: "party", req: { loot: "id" }, run(d, a, p) {
    const o = need(d, a.loot, ["loot"], "`loot`");
    d.set(a.loot, became(o, "taken", true, o.taken === true));
    // the loot is now this party's: it leaves the `held` of the party that held it (PLAY.md §4)
    d.eachParty((x) => (x.id === p.id ? { held: x.held.includes(a.loot) ? x.held : [...x.held, a.loot] } : x.held.includes(a.loot) ? { held: x.held.filter((id) => id !== a.loot) } : undefined));
  } },
  trigger: { party: "party", req: { trap: "id" }, run(d, a) {
    const o = need(d, a.trap, ["trap"], "`trap`");
    if (!armedOf(o)) fail("precondition", `the trap ${a.trap} is not armed`);
    if (o.resets !== true) d.set(a.trap, { armed: false });
  } },
  arm: { party: "party", req: { trap: "id" }, run(d, a) { const o = need(d, a.trap, ["trap"], "`trap`"); d.set(a.trap, became(o, "armed", true, armedOf(o))); } },
  disarm: { party: "party", req: { trap: "id" }, run(d, a) {
    const o = need(d, a.trap, ["trap"], "`trap`");
    if (!armedOf(o)) fail("precondition", `the trap ${a.trap} is not armed`);
    d.set(a.trap, { armed: false });
  } },
  happen: { party: "party", req: { event: "id" }, run(d, a) {
    const o = need(d, a.event, ["event"], "`event`");
    if ((o.repeat ?? "once") === "once") d.set(a.event, became(o, "happened", true, o.happened === true));
  } },
  encounter: { party: "party", req: { table: "id", entry: "nat" }, opt: { add: "id", parent: "id" }, run: encounter },

  "knock-out": creatureAction((o) => became(o, "conscious", false, o.conscious !== false)),
  wake: creatureAction((o) => became(o, "conscious", true, o.conscious !== false)),
  kill: creatureAction((o) => became(o, "alive", false, o.alive !== false)),
  revive: creatureAction((o) => became(o, "alive", true, o.alive !== false)),
  capture: creatureAction((o) => became(o, "captured", true, o.captured === true)),
  release: creatureAction((o) => became(o, "captured", false, o.captured === true)),
  "set-attitude": { party: "party", req: { target: "id", attitude: "attitude" }, run(d, a) {
    const o = need(d, a.target, ["mob", "npc"], "`target`");
    d.set(a.target, became(o, "attitude", a.attitude));
  } },
  "split-group": { party: "party", req: { group: "id", new: "id", entries: "entries" }, opt: { away: "bool" }, run: splitGroup },
  add: { party: "party", req: { object: "object" }, run(d, a, p, options) {
    const o = a.object;
    if (!isId(o.id)) fail("object", "the object has no valid `id`");
    if (d.raw(o.id)) fail("exists", `the id ${o.id} is taken`);
    if (!CONTAINED.has(o.type)) fail("object", `an added object is a contained object (SPEC §6.1), not ${JSON.stringify(o.type)}`);
    if (o.template === true) fail("object", "an added object is not a template");
    if (o.parent !== undefined) {
      if (!isId(o.parent)) fail("object", "`parent` is not an id");
      parentFor(d, o, o.parent, "`parent`");
    } else if (o.type !== "npc" && o.type !== "mob") fail("object", `only an npc or a mob can have no \`parent\` (SPEC §5.3)`);
    if (o.from !== undefined) {
      const t = d.raw(o.from);
      if (!t) fail("unknown-id", `\`from\` ${JSON.stringify(o.from)} is not in the game`);
      if (t.template !== true || t.type !== o.type) fail("object", `\`from\` ${o.from} is not a template of type ${o.type}`);
    }
    structure(o);
    const why = options?.validateObject?.(o);
    if (why) fail("object", `the object does not follow the world schema: ${typeof why === "string" ? why : "refused by validateObject"}`);
    d.push(structuredClone(o));
  } },
  place: { party: "party", req: { object: "id", parent: "id" }, run(d, a) {
    const o = need(d, a.object, [...CONTAINED], "`object`");
    parentFor(d, o, a.parent, "`parent`");
    d.set(a.object, { parent: a.parent, ...(o.type === "loot" && o.taken === true ? { taken: false } : {}) });
    if (o.type === "loot") dropHeld(d, a.object);
  } },
  remove: { party: "party", req: { object: "id" }, run(d, a) {
    const o = need(d, a.object, ["mob", "npc", "loot"], "`object`");
    d.set(a.object, { parent: undefined }); // a loot with no parent is gone; it keeps `taken` until a `place` brings it back (PLAY.md §6.4)
    if (o.type === "loot") dropHeld(d, a.object);
  } },

  find: { party: "party", req: { target: "id" }, opt: { side: "side" }, run(d, a, p) {
    const o = d.res(a.target);
    if (!o) fail("unknown-id", `\`target\` ${JSON.stringify(a.target)} is not in the game`);
    if (o.type === "location") fail("wrong-type", "a location is not found: it is visited");
    if (a.side !== undefined && o.type !== "passage") fail("wrong-type", "`side` is given and `target` is not a passage");
    if (a.side === undefined && o.type === "passage" && o.visibility !== "hidden") fail("wrong-type", "`target` is a passage: say which `side` was found (without `side` only a passage that is itself hidden is found)");
    const key = a.side ? `${a.target}:${a.side}` : a.target;
    if (!p.found.includes(key)) d.setParty(p.id, { found: [...p.found, key] });
  } },
  see: { party: "party", req: { target: "id" }, run(d, a, p) {
    const o = d.res(a.target);
    if (!o) fail("unknown-id", `\`target\` ${JSON.stringify(a.target)} is not in the game`);
    if (o.type !== "clue" && o.type !== "location") fail("wrong-type", `\`target\` ${a.target} is neither a clue nor a location`);
    if (!p.seen.includes(a.target)) d.setParty(p.id, { seen: [...p.seen, a.target] });
  } },
  forget: { party: "party", req: { target: "id" }, opt: { side: "side" }, run(d, a, p) {
    if (a.side !== undefined) {
      const o = d.res(a.target);
      if (!o) fail("unknown-id", `\`target\` ${JSON.stringify(a.target)} is not in the game`);
      if (o.type !== "passage") fail("wrong-type", "`side` is given and `target` is not a passage");
    }
    const key = a.side ? `${a.target}:${a.side}` : a.target;
    if (key === p.place) fail("precondition", `${key} is the party's current place: a party is always in a place it has visited`);
    const lists = ["visited", "found", "seen", "given"];
    if (!lists.some((l) => p[l].includes(key))) fail("precondition", `the party knows nothing of ${key}: it is in none of visited, found, seen and given`);
    d.setParty(p.id, Object.fromEntries(lists.map((l) => [l, p[l].filter((id) => id !== key)])));
  } },
  give: { party: "party", req: { document: "id" }, run(d, a, p) {
    need(d, a.document, ["document"], "`document`");
    const clues = d.objects.filter((o) => o.parent === a.document && d.res(o.id).type === "clue").map((o) => o.id);
    d.setParty(p.id, { given: p.given.includes(a.document) ? p.given : [...p.given, a.document], seen: [...p.seen, ...clues.filter((c) => !p.seen.includes(c))] });
  } },
};

/** the loot leaves every party's `held` */
function dropHeld(d, id) {
  d.eachParty((x) => (x.held.includes(id) ? { held: x.held.filter((h) => h !== id) } : undefined));
}
/**
 * The `first` of a party that goes to `to` (PLAY.md §4): the locations it is on its first visit to. One joins when the party comes to be in it,
 * or within it, and none of the party's `visited` before this action was in it or within it; it leaves when the party's place is outside it.
 */
function firstOf(d, p, to) {
  const here = d.locations(to);
  const before = new Set(p.visited.flatMap((v) => d.locations(v)));
  return [...p.first.filter((id) => here.includes(id)), ...here.filter((id) => !before.has(id) && !p.first.includes(id))];
}

function passageAction(refuses, becomes) {
  return { party: "party", req: { passage: "id" }, run(d, a) {
    const o = need(d, a.passage, ["passage"], "`passage`");
    const why = refuses(o);
    if (why) fail("precondition", why);
    const now = becomes(o);
    d.set(a.passage, closureOf(o) === now ? {} : { closure: now });
  } };
}
function sourceAction(lit) {
  return { party: "party", req: { source: "id" }, run(d, a) {
    const o = need(d, a.source, ["fixture", "loot"], "`source`");
    if (!isObj(o.light)) fail("precondition", `${a.source} has no \`light\``);
    if (o.light.fixed === true) fail("precondition", `the light of ${a.source} is fixed: it cannot be lit or put out`);
    if ((o.light.lit !== false) !== lit) d.set(a.source, { light: { ...o.light, lit } });
  } };
}
function creatureAction(patch) {
  return { party: "party", req: { target: "id" }, run(d, a) { const o = need(d, a.target, ["mob", "npc"], "`target`"); d.set(a.target, patch(o)); } };
}

// ---------- the rolls of a journey (PLAY.md §6.2, §8.2) ----------
/** what the rolls of a `go` say matched against what the journey rolls: the encounters that happen, or a PlayError */
function settle(planned, given) {
  if (given.length !== planned.length) fail("rolls", `the journey makes ${planned.length} roll${planned.length === 1 ? "" : "s"}, \`rolls\` has ${given.length}`);
  const used = new Map(), out = [];
  planned.forEach((q, i) => {
    const r = given[i], t = q.resolved, at = `rolls[${i}]`;
    if (r.table !== t.id) fail("rolls", `${at} is for ${r.table}, the journey rolls on ${t.id} there`);
    const written = isObj(t.travel) ? t.travel.chance : undefined, c = written === undefined || written === null ? null : parseChance(written);
    if (c) { if (r.chance === undefined || r.chance > c.of) fail("rolls", `${at}.chance is missing or outside the die of ${c.of} sides`); } else if (r.chance !== undefined) fail("rolls", `${at}.chance is given where ${t.id} has no chance`);
    const brings = !c || r.chance <= c.on, faces = q.die;
    if (faces && brings) { if (r.die === undefined || r.die > faces) fail("rolls", `${at}.die is missing or outside the die of ${faces} sides`); } else if (r.die !== undefined) fail("rolls", `${at}.die is given where it is not needed`);
    if (!used.has(t.id)) used.set(t.id, new Set(Array.isArray(t.used) ? t.used : []));
    const values = [c ? r.chance : null, faces && brings ? r.die : null], dice = [c ? c.of : null, faces && brings ? faces : null];
    const queue = values.map((v, k) => (v === null ? null : [v, dice[k]])).filter(Boolean);
    // the results of the dice, as the fractions a die of that many sides turns back into the same result
    const result = rollTable(t, { random: () => { const [v, sides] = queue.shift(); return (v - 0.5) / sides; }, used: used.get(t.id) });
    if (result.happens) {
      if (result.entry && tableMode(t) === "sequence") used.get(t.id).add(result.index);
      out.push({ table: t.id, location: q.location, step: q.step, hour: q.hour, index: result.index, entry: result.entry, text: result.entry.text, mob: result.entry.mob, chance: result.chance, roll: result.roll });
    }
  });
  return out;
}
const tableMode = (t) => t?.mode ?? "roll";

// ---------- encounter ----------
function encounter(d, a, p) {
  const t = need(d, a.table, ["encounter-table"], "`table`");
  const entries = Array.isArray(t.entries) ? t.entries : [];
  if (!(a.entry < entries.length)) fail("field", `\`entry\` ${a.entry} is not an index of the ${entries.length} entries of ${a.table}`);
  const entry = entries[a.entry], bring = isObj(entry) && typeof entry.mob === "string" ? entry.mob : null;
  let made = null;
  if (bring) {
    const m = need(d, bring, ["mob"], "the entry's `mob`", { template: true });
    const parent = a.parent ?? p.place;
    if (m.template === true) {
      if (a.add === undefined) fail("field", `the entry brings the template ${bring}: \`add\` names the instance`);
      if (d.raw(a.add)) fail("exists", `the id ${a.add} is taken`);
      parentFor(d, { type: "mob", id: a.add }, parent, "`parent`");
      made = { id: a.add, type: "mob", from: bring, parent };
    } else {
      if (a.add !== undefined) fail("field", `the entry brings ${bring}, which is not a template: \`add\` is not given`);
      parentFor(d, m, parent, "`parent`");
    }
  } else if (a.add !== undefined) fail("field", "`add` is given where the entry brings no template");
  if (tableMode(t) === "sequence") { const used = Array.isArray(t.used) ? t.used : []; if (!used.includes(a.entry)) d.set(a.table, { used: [...used, a.entry] }); }
  if (made) d.push(made);
  else if (bring) d.set(bring, { parent: a.parent ?? p.place });
}

/**
 * The minimal structural check of an added object, for what core knows without the JSON schema: strings where strings are meant, the lists
 * and attributes each type needs (unless it has `from`). The full check against the world schema (SPEC §15.2) is `options.validateObject`.
 */
function structure(o) {
  for (const k of ["name", "description", "notes", "presence", "where"]) if (o[k] !== undefined && typeof o[k] !== "string") fail("object", `\`${k}\` must be a string`);
  if (o.visibility !== undefined && !["visible", "hidden", "dm-only"].includes(o.visibility)) fail("object", "`visibility` must be visible, hidden or dm-only");
  if (o.tags !== undefined && !(Array.isArray(o.tags) && o.tags.every((t) => typeof t === "string"))) fail("object", "`tags` must be a list of strings");
  if (o.ext !== undefined && !isObj(o.ext)) fail("object", "`ext` must be an object");
  const list = (k) => { if (!Array.isArray(o[k]) || o[k].length === 0 || !o[k].every((e) => isObj(e) && typeof e.name === "string" && e.name !== "")) fail("object", `\`${k}\` must be a list of entries with a name`); };
  if (o.type === "mob" && (o.from === undefined || o.creatures !== undefined)) list("creatures");
  if (o.type === "loot" && o.items !== undefined) list("items");
  if (o.type === "clue" && o.from === undefined && typeof o.content !== "string") fail("object", "a clue needs `content`");
  if (o.type === "encounter-table" && (o.from === undefined || o.entries !== undefined)) {
    if (!Array.isArray(o.entries) || o.entries.length === 0 || !o.entries.every(isObj)) fail("object", "an encounter table needs `entries`");
    if ((o.mode ?? "roll") === "roll" && o.from === undefined && !facesOf(o.die)) fail("object", "a table in roll mode needs a `die` like d6");
  }
  for (const k of ["alive", "captured", "taken", "armed", "happened"]) if (o[k] !== undefined && typeof o[k] !== "boolean") fail("object", `\`${k}\` must be true or false`);
  if (o.attitude !== undefined && !ATTITUDES.includes(o.attitude)) fail("object", `\`attitude\` must be one of ${ATTITUDES.join(", ")}`);
}

// ---------- split-group ----------
function splitGroup(d, a) {
  const g = need(d, a.group, ["mob", "loot"], "`group`");
  if (d.raw(a.new)) fail("exists", `the id ${a.new} is taken`);
  const key = g.type === "mob" ? "creatures" : "items", count = g.type === "mob" ? "count" : "quantity";
  const list = Array.isArray(g[key]) ? g[key] : [];
  const seen = new Set();
  let parting = 0, total = 0;
  const leaving = [];
  for (const e of a.entries) {
    if (seen.has(e.name)) fail("field", `the entry ${JSON.stringify(e.name)} is named twice`);
    seen.add(e.name);
    const at = list.findIndex((x) => x?.name === e.name);
    if (at < 0) fail("field", `${a.group} has no ${key} entry named ${JSON.stringify(e.name)}`);
    const have = list[at][count] ?? 1;
    if (e.n > have) fail("field", `${e.n} of ${JSON.stringify(e.name)} leave, ${a.group} has ${have}`);
    leaving.push([at, e.n]);
    parting += e.n;
  }
  for (const x of list) total += x?.[count] ?? 1;
  if (parting >= total) fail("precondition", `the split would leave ${a.group} empty: someone must stay`);
  const left = new Map(leaving);
  const keep = [], go = [];
  list.forEach((x, i) => {
    const n = left.get(i);
    if (n === undefined) { keep.push(x); return; }
    const have = x[count] ?? 1;
    go.push({ ...structuredClone(x), [count]: n });
    if (have > n) keep.push({ ...x, [count]: have - n });
  });
  // the new object: the group as it is (templates resolved), its own id, no `from`, and only what left
  if (a.away === true && g.type === "loot") fail("precondition", "a loot is not sent away: `away` is for a mob");
  const { id: _id, from: _from, parent, ...rest } = structuredClone(g);
  if (g.type === "loot") { delete rest.coins; delete rest.light; } // money and a lamp are not parted by entries: they stay with the group
  d.set(a.group, { [key]: keep });
  if (g.type === "loot") d.eachParty((x) => (x.held.includes(a.group) ? { held: [...x.held, a.new] } : undefined)); // the part is held by whoever holds the group
  d.push({ id: a.new, ...rest, ...(a.away === true || parent === undefined ? {} : { parent }), [key]: go });
}

// ---------- apply ----------
const BASE_KEYS = new Set(["do", "note", "cause"]);

/** the checks every action goes through: its fields, then its party */
function check(game, a) {
  if (!isObj(a)) fail("field", "an action is an object");
  const spec = Object.hasOwn(ACTIONS, a.do) ? ACTIONS[a.do] : null;
  if (!spec) fail("action", `\`do\` ${JSON.stringify(a.do)} is not an action of play ${PLAY_VERSION}`);
  const known = new Set([...BASE_KEYS, ...(spec.party === "none" ? [] : ["party"]), ...Object.keys(spec.req), ...Object.keys(spec.opt || {})]);
  for (const k of Object.keys(a)) if (!known.has(k)) fail("field", `${a.do} has no field \`${k}\``);
  if (a.note !== undefined && typeof a.note !== "string") fail("field", "`note` must be a string");
  if (a.cause !== undefined && !(isObj(a.cause) && Object.keys(a.cause).every((k) => k === "chain" || k === "by") && isId(a.cause.chain) && typeof a.cause.by === "string" && a.cause.by !== "")) fail("field", "`cause` must be { chain, by }: an id and a string (PLAY.md §5.1)");
  if (spec.party === "optional" && a.party !== undefined && !isId(a.party)) fail("field", "`party` must be an id");
  if (spec.party !== "none" && spec.party !== "optional" && !isId(a.party)) fail("field", `${a.do} needs \`party\`, an id`);
  for (const [k, kind] of Object.entries(spec.req)) {
    if (a[k] === undefined) fail("field", `${a.do} needs \`${k}\``);
    if (!KIND[kind](a[k])) fail("field", `\`${k}\` must be ${KIND_WORDS[kind]}`);
  }
  for (const [k, kind] of Object.entries(spec.opt || {})) if (a[k] !== undefined && !KIND[kind](a[k])) fail("field", `\`${k}\` must be ${KIND_WORDS[kind]}`);
  if (a.do === "go" && a.travel !== undefined) travellerOf(a.travel);
  if (spec.party === "optional" && a.party !== undefined) {
    const p = partyIn(game, a.party);
    if (!p) fail("party", game.ended.includes(a.party) ? `the party ${a.party} has ended` : `the party ${a.party} has not been formed`);
    return { spec, party: p };
  }
  if (spec.party === "party") {
    const p = partyIn(game, a.party);
    if (!p) fail("party", game.ended.includes(a.party) ? `the party ${a.party} ended` : `the party ${a.party} has not been formed`);
    return { spec, party: p };
  }
  return { spec, party: null };
}

/**
 * Apply one action to a game that is up to date (PLAY.md §7). Gives `{ game, follows }`, or `{ error }` (a PlayError, with `code`
 * and `reason`) when the action does not apply: then nothing has changed, and `game` is as it was (it is never changed in any case).
 * `follows` is what the host is told: `{ party, clock, night, nightChanged, encounters }`, the party's clock after the action, whether
 * it is night for it, whether that changed, and the encounters a journey brought (each `{ table, index, entry, text, mob, location,
 * hour, chance, roll }`), for the host to write as `encounter` actions. `options.validateObject(object)` may refuse an `add`:
 * it gives a string (why) or nothing.
 */
export function apply(game, action, options = {}) {
  try {
    const { spec, party } = check(game, action);
    const before = party ? isNight(game, party) : null;
    const d = draft(game);
    const extra = spec.run(d, action, party, options) || {};
    const id = spec.party === "new" ? action.party : party?.id;
    const now = id ? d.party(id) : null;
    const next = { ...game, characters: d.characters, parties: d.parties, ended: d.ended, left: d.left, applied: game.applied + 1 };
    const info = game.world.world?.game;
    next.world = { ...game.world, ...(d.changed ? { objects: d.objects } : {}), world: info ? { ...game.world.world, game: { ...info, applied: next.applied } } : game.world.world };
    const night = now ? isNight(next, now) : null;
    return { game: next, follows: { party: id, clock: now ? now.clock : undefined, night, nightChanged: before !== null && before !== night, encounters: [], ...extra } };
  } catch (e) {
    if (e instanceof PlayError) return { error: e };
    throw e;
  }
}

/** the `add-character` that a character of a play file stands for (PLAY.md §3.2, §7) */
export const characterAction = (c) => ({ do: "add-character", character: c?.id, name: c?.name, ...(c?.ext !== undefined ? { ext: c.ext } : {}), ...(c?.characteristics !== undefined ? { characteristics: c.characteristics } : {}) });

/** whether the actions of a play file are all ones this version defines, and what they are (for tools that list them) */
export const ACTION_NAMES = Object.freeze(Object.keys(ACTIONS));

// ---------- replay (PLAY.md §3.1, §7) ----------
/**
 * The objects of a world, for a copy whose version is raised to 0.17: every attribute whose default differs between the version the world
 * declares and 0.17 is written, so that nothing changes meaning. Covered: a door's `closure` before 0.4 (the default was `open`, it is `closed`
 * now), and a `bounded: false` before 0.10 (it was ignored, every place was bounded). The other version-dependent readings in core are of
 * shapes and derivations (`_` before 0.5, stairs in the floor before 0.6, wall edges before 0.12) or of attributes that cannot be in a world
 * of that version (`group`, `ground` kinds, `surface`, `light`, `travel`), so they need nothing written. The list is returned as is when none applies.
 */
function pinDefaults(world) {
  const v = world.version, doors = !older(v, "0.4") ? false : true, bounded = older(v, "0.10");
  if (!doors && !bounded) return world.objects;
  return world.objects.map((o) => {
    if (doors && o.type === "passage" && o.closure === undefined && DOORS.has(o.nature)) return { ...o, closure: "open" };
    if (bounded && o.type === "location" && o.bounded === false) return { ...o, bounded: true };
    return o;
  });
}

/**
 * Replay a play file on the world as prepared: `replay(world, play, { sha256?, validateObject? })`.
 * `world` is the parsed `.owf`, `play` the parsed play file; `options.sha256` the SHA-256 of the bytes of the `.owf` that was read
 * (`worldHash(bytes)`): when given it is compared with the one the play names; when not, the hash is not checked (`hashChecked` is false).
 * Gives the game: `{ world: copy, characters, parties, ended, applied, start, hashChecked, error? }`. The copy is the world with
 * `game: { of, applied }` in its world info and the version raised to 0.18; `parties` are the ones still going, `ended` the ids of the
 * ones that joined another. It stops at the first action that does not apply, never skips it: `error` is a PlayError with `index`
 * (from 0, in `play.log`) and `reason`, and the game is as it stood before. When the play is not for this world, or not one this
 * version reads, `world` is null and `error` says why (`index` is null).
 * Nothing that comes in is changed.
 */
export function replay(world, play, options = {}) {
  const none = (error) => ({ world: null, characters: [], parties: [], ended: [], left: [], applied: 0, start: null, hashChecked: false, error });
  if (!isObj(play) || play.format !== "openworld-play" || !Array.isArray(play.log) || !isObj(play.world)) return none(new PlayError("format", "not a play file: `format`, `world` and `log` are needed", { index: null }));
  const major = /^(\d+)\.(\d+)$/.exec(String(play.play ?? ""));
  const [mine0, mine1] = PLAY_VERSION.split(".");
  if (!major || major[1] !== mine0 || Number(major[2]) > Number(mine1)) return none(new PlayError("format", `play ${JSON.stringify(play.play)} is not a version this reads (${PLAY_VERSION} and earlier)`, { index: null }));
  const info = isObj(world) ? world.world : null;
  if (!isObj(info) || !Array.isArray(world.objects)) return none(new PlayError("world", "not a world", { index: null }));
  if (play.world.title !== info.title || play.world.version !== world.version)
    return none(new PlayError("world", `the log is for ${play.world.title} ${play.world.version}, this is ${info.title} ${world.version}`, { index: null }));
  const hashChecked = typeof options.sha256 === "string";
  if (hashChecked && options.sha256 !== play.world.sha256) return none(new PlayError("world", "the SHA-256 of the world is not the one the log names", { index: null }));
  if (play.start !== undefined && minutesOf(play.start) === null) return none(new PlayError("format", "`start` is not a time of day HH:MM", { index: null }));
  let game = {
    world: { ...world, objects: pinDefaults(world), version: later(world.version, FORMAT_VERSION), world: { ...info, game: { of: { title: play.world.title, version: play.world.version, sha256: play.world.sha256 }, applied: 0 } } },
    characters: [], parties: [], ended: [], left: [], applied: 0, start: play.start ?? null, hashChecked,
  };
  for (const [i, c] of (Array.isArray(play.characters) ? play.characters : []).entries()) {
    const r = apply(game, characterAction(c), options);
    if (r.error) { r.error.index = null; r.error.where = `characters[${i}]`; return { ...game, error: r.error }; }
    game = r.game;
  }
  game = { ...game, applied: 0, world: { ...game.world, world: { ...game.world.world, game: { ...game.world.world.game, applied: 0 } } } }; // the characters are not actions of the log
  for (const [i, action] of play.log.entries()) {
    const r = apply(game, action, options);
    if (r.error) { r.error.index = i; r.error.where = `log[${i}]`; return { ...game, error: r.error }; }
    game = r.game;
  }
  return game;
}
