// OpenWorld Core: conditions (SPEC.md §10.12) asked of a game and a party. `holds` says whether one is true, `why` why it is not.
// What the format leaves to the host (what the characters can see, the lights they carry, the time) comes in as `host`.
import { readerOf, partyIn, isObj, isNight, asParty, lightOf } from "./play-core.js";

const RANK = { dark: 0, dim: 1, bright: 2 };
const DOORS = new Set(["door", "gate", "trapdoor"]);
const KEYS = new Set(["all", "any", "not", "object", "has", "known", "first_visit", "at", "light", "can_see", "night"]);

/** an object's attributes as they are now, with their defaults (SPEC §10.12, PLAY.md §6.4) */
function attribute(o, a) {
  switch (a) {
    case "alive": return o.alive !== false;
    case "conscious": return o.conscious !== false;
    case "captured": return o.captured === true;
    case "defeated": return o.alive === false || o.conscious === false || o.captured === true;
    case "attitude": return o.attitude ?? (o.type === "npc" ? "neutral" : undefined);
    case "armed": return o.armed !== false;
    case "lit": return isObj(o.light) ? o.light.lit !== false : undefined;
    case "taken": return o.taken === true;
    case "happened": return o.happened === true;
    case "closure": return o.closure ?? (DOORS.has(o.nature) ? "closed" : "open");
    default: return undefined;
  }
}

/** the party of a call: a party that is going, or null */
const partyOf = (game, party) => (party === null || party === undefined ? null : typeof party === "string" ? partyIn(game, party) : isObj(party) ? partyIn(game, party.id) : null);

/** the lights the host says its party carries, as a list for `lightOf` and a level to raise the place to */
function carriedOf(host, party) {
  const c = typeof host?.carried === "function" ? host.carried(party) : [];
  if (Array.isArray(c)) return { list: c, level: null };
  if (c === true) return { list: [], level: "bright" };
  return { list: [], level: typeof c === "string" && Object.hasOwn(RANK, c) ? c : null };
}

/**
 * The literal light at a party's place (PLAY.md §8.4): `dark`, `dim`, `bright`, or null when it is unstated. At the middle cell of the place when it
 * has cells, with the sources that burn and the lights the host says the party carries (`host.carried(party)`: a list of `{ source?, bright?, dim?, unit? }`,
 * a level, or true for a light that lights the place bright); a place with no cells has its own light for the party's time, raised by the carried lights.
 * An unstated light is at least the level of what is carried; with nothing carried it stays unstated (null).
 */
export function lightAt(game, party, host = {}) {
  const p = asParty(game, party), reader = readerOf(game), { list, level } = carriedOf(host, p);
  const res = lightOf(game, p, list);
  let at = res?.atPlace ? res.atPlace(p.place) : null;
  if (!at) {
    const night = typeof host.night === "boolean" ? host.night : isNight(game, p);
    at = raise(reader.lightHalves(p.place)[night ? "night" : "day"], list.map((c) => reader.lightReach(c)).filter(Boolean));
  }
  return level && (at === null || RANK[level] > RANK[at]) ? level : at;
}
/** a level (or null, unstated) raised by lights with reaches: bright for one that reaches as bright, dim for one that reaches as dim; an unstated place with a light is at least that */
function raise(level, reaches) {
  let best = level ? RANK[level] : -1;
  for (const r of reaches) best = Math.max(best, r.bright > 0 ? 2 : r.dim > 0 ? 1 : 0);
  return best < 0 ? null : Object.keys(RANK)[best];
}

/** whether at least one character of the party can see at its place (SPEC §10.12): the host's word, else the fallback on the light (PLAY.md §8.4) */
export function canSee(game, party, host = {}) {
  const p = asParty(game, party);
  if (typeof host?.canSee === "function") return !!host.canSee(p, p.place);
  const level = lightAt(game, p, host);
  return level === "dim" || level === "bright";
}

const isNightFor = (game, p, host) => (typeof host?.night === "boolean" ? host.night : isNight(game, p));

function ofObject(game, c) {
  const o = readerOf(game).get(c.object);
  const wrong = [];
  if (!o) return { wrong: [{ object: c.object, attribute: null, wanted: null, actual: null }] };
  for (const [a, wanted] of Object.entries(c)) {
    if (a === "object") continue;
    const actual = attribute(o, a), wants = Array.isArray(wanted) ? wanted : [wanted];
    if (!wants.includes(actual)) wrong.push({ object: c.object, attribute: a, wanted, actual });
  }
  return { wrong };
}

/** why a party-less call fails what needs a party */
const needsParty = (c) => ({ party: false, ...c });

function reasonOf(c, game, party, host) {
  if (!isObj(c)) return { invalid: c };
  const keys = Object.keys(c);
  if (!keys.length || !(keys.includes("object") ? true : keys.length === 1 && KEYS.has(keys[0]))) return { invalid: c };
  if (keys.includes("object")) return ofObject(game, c).wrong[0] ?? null;
  const [k] = keys, v = c[k], p = party;
  switch (k) {
    case "all": return everyReason(v, game, p, host);
    case "any": return anyReason(v, game, p, host);
    case "not": return reasonOf(v, game, p, host) === null ? { not: v } : null;
    default: return p ? ofParty(k, v, game, p, host) : needsParty({ [k]: v });
  }
}
function everyReason(list, game, p, host) {
  const failed = (Array.isArray(list) ? list : []).map((x) => reasonOf(x, game, p, host)).filter((r) => r !== null);
  return failed.length ? { all: failed } : null;
}
function anyReason(list, game, p, host) {
  const reasons = (Array.isArray(list) ? list : []).map((x) => reasonOf(x, game, p, host));
  return reasons.length && reasons.every((r) => r !== null) ? { any: reasons } : null;
}
const known = (p, id) => [p.visited, p.found, p.seen, p.given].some((l) => l.includes(id)) || p.found.includes(`${id}:a`) || p.found.includes(`${id}:b`);
/** the conditions that ask the party */
function ofParty(k, v, game, p, host) {
  switch (k) {
    case "has": return p.held.includes(v) ? null : { has: v, missing: v };
    case "known": return known(p, v) ? null : { known: v, unknown: true };
    case "first_visit": return p.first.includes(v) ? null : { first_visit: v, first: false };
    case "at": return readerOf(game).within(p.place, v) ? null : { at: v, place: p.place };
    case "light": {
      const actual = lightAt(game, p, host), wants = Array.isArray(v) ? v : [v];
      return actual && wants.includes(actual) ? null : { light: v, actual };
    }
    case "can_see": { const actual = canSee(game, p, host); return actual === v ? null : { can_see: actual }; }
    default: { const actual = isNightFor(game, p, host); return actual === v ? null : { night: actual }; } // night
  }
}

/**
 * Whether a condition (SPEC §10.12) holds for a game and a party. `party` is a party id or party of `game`, or null (then what needs a party is false);
 * `host` is what the format leaves to the host: `{ canSee?(party, place), carried?(party), night? }`:
 * `canSee` answers `can_see` (without it, the fallback of PLAY.md §8.4: the light at the place is dim or bright); `carried` gives the lights the party
 * carries, as a list of `{ source?, bright?, dim?, unit? }`, a level, or true; `night` overrides the time of day. A malformed condition does not hold.
 */
export const holds = (cond, game, party, host = {}) => why(cond, game, party, host) === null;

/**
 * Why a condition does not hold: null when it does, else a structured reason the host can put in its own words:
 * `{ object, attribute, wanted, actual }`, `{ has, missing }`, `{ known, unknown: true }`, `{ first_visit, first: false }`, `{ at, place }`,
 * `{ light, actual }`, `{ can_see: actual }`, `{ night: actual }`, `{ all: [reasons of those that failed] }`, `{ any: [reason of each] }`,
 * `{ not: condition }` (it held), `{ party: false, <key>: value }` (a condition that needs a party, none given), `{ invalid: condition }`.
 */
export function why(cond, game, party, host = {}) {
  const p = partyOf(game, party);
  if (party !== null && party !== undefined && !p) throw new TypeError(`no such party: ${JSON.stringify(party)}`);
  return reasonOf(cond, game, p, host);
}
