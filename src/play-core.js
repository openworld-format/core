// OpenWorld Core: what the play modules share (PLAY.md): errors, a game's objects, the places a party can be in,
// the journey a `go` makes, the time of day. No DOM, no file system.
import { readWorld, resolve, older, dayOf, minutesOf, timeText } from "./world.js";
import { parseChance, facesOf } from "./travel.js";

export const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const isId = (v) => typeof v === "string" && ID.test(v);
export const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const tidy = (v) => Math.round(v * 1e9) / 1e9;

/** An action that does not apply, or a play file that cannot be used (PLAY.md §5.2). `code` is one of `format`, `world`,
 *  `action` (not one this version defines), `field`, `unknown-id`, `wrong-type`, `party`, `exists`, `precondition`,
 *  `no-route`, `rolls`, `object`; `reason` says it in words. `index` is the place of the action in the log, when a replay knows it. */
export class PlayError extends Error {
  constructor(code, reason, extra = {}) {
    super(reason);
    this.name = "PlayError";
    this.code = code;
    this.reason = reason;
    Object.assign(this, extra);
  }
}
export const fail = (code, reason, extra) => { throw new PlayError(code, reason, extra); };

// ---------- the world of a game ----------
const readers = new WeakMap();
/** the reader (`readWorld`) of a game, a game's copy or a world: cached for as long as the same `objects` list is used */
export function readerOf(x) {
  if (Array.isArray(x?.all) && typeof x.get === "function") return x;
  const doc = x && isObj(x.world) && Array.isArray(x.world.objects) ? x.world : x;
  if (!isObj(doc) || !Array.isArray(doc.objects)) throw new TypeError("openworld-core/play: expected a game or a world");
  let hit = readers.get(doc.objects);
  if (!hit || hit.doc.version !== doc.version || hit.doc.world?.grid !== doc.world?.grid || hit.doc.world?.kinds !== doc.world?.kinds) {
    hit = { doc, reader: readWorld(doc) };
    readers.set(doc.objects, hit);
  }
  return hit.reader;
}

/** the later of two format versions */
export const later = (a, b) => (older(a, b) ? b : a);

/** the party with this id in a game, or null (a party that ended in a `join` is not in `game.parties`) */
export const partyIn = (game, id) => game.parties.find((p) => p.id === id) || null;
const partyOf = (game, party) => (typeof party === "string" ? partyIn(game, party) : isObj(party) && typeof party.id === "string" ? partyIn(game, party.id) ?? party : null);

/** whether a location is a place a party can be in (PLAY.md §6.2): not a template, not a group, and not a shell of places
 *  (`access: passages` with places inside; a leaf with that access is a room, SPEC §7.2) */
export function placeReason(reader, id) {
  const o = reader.get(id);
  if (!o) return "is not in the game";
  if (o.type !== "location") return "is not a location";
  if (o.template) return "is a template";
  if (reader.isGroup(o)) return "is a group: a party is in one of its parts";
  if (reader.isUnknown(o)) return "is not a place (a stand-in)";
  if (o.access === "passages" && reader.placesIn(id).length) return "is a location with `access: passages` that holds places: a party is in one of them";
  return null;
}

// ---------- time (PLAY.md §8.3) ----------
/** the time of day of a party, in minutes since midnight: `(start + clock) mod 1440`, `start` being the play's own, else the world's dawn */
export function timeOfDay(game, party) {
  const p = partyOf(game, party);
  if (!p) throw new TypeError("timeOfDay: no such party");
  const start = minutesOf(game.start) ?? dayOf(game.world).dawnMinutes;
  return (((start + p.clock) % 1440) + 1440) % 1440;
}
/** whether it is night for a party: its time of day is before the dawn of the world, or at or after its dusk */
export function isNight(game, party) {
  const t = timeOfDay(game, party), d = dayOf(game.world);
  return t < d.dawnMinutes || t >= d.duskMinutes;
}
export { timeText };

// ---------- routes and journeys (PLAY.md §8.1, §8.2) ----------
const isDistance = (d) => isObj(d) && Number.isFinite(d.size) && d.size > 0 && typeof d.unit === "string" && d.unit !== "";

/** the traveller of a `travel`, checked: { pace, day, slow, swim }; throws a PlayError of code `field` */
export function travellerOf(travel) {
  if (!isObj(travel)) fail("field", "`travel` must be { pace, day, slow?, swim? }");
  for (const k of Object.keys(travel)) if (!["pace", "day", "slow", "swim"].includes(k)) fail("field", `\`travel\` has no \`${k}\``);
  if (!isDistance(travel.pace)) fail("field", "`travel.pace` must be { size, unit }, a distance above 0");
  if (!(Number.isFinite(travel.day) && travel.day > 0 && travel.day <= 24)) fail("field", "`travel.day` must be a number above 0, up to 24");
  if (travel.slow !== undefined && !(Number.isFinite(travel.slow) && travel.slow >= 1)) fail("field", "`travel.slow` must be a number of 1 or more");
  if (travel.swim !== undefined && typeof travel.swim !== "boolean") fail("field", "`travel.swim` must be true or false");
  return { pace: travel.pace, day: travel.day, slow: travel.slow ?? 1, swim: travel.swim === true };
}

/** The quickest route of the map between two places for a traveller (PLAY.md §8.1): `{ route, reason }` of `routeResult`.
 *  `world` is a game, a game's copy or a world; `traveller` is { pace, slow, swim } (the slow factor is 1 when not given). */
export function routeResult(world, from, to, traveller = {}) {
  return readerOf(world).routeResult(from, to, { ...traveller, slow: traveller.slow ?? 1 });
}
/** the quickest route between two places, or null (PLAY.md §8.1) */
export const route = (world, from, to, traveller) => routeResult(world, from, to, traveller).route;

const tableMode = (t) => t?.mode ?? "roll";
/** what one roll of a journey asks of the dice: { table, mode, location, step, hour, chance: { on, of } | null, die: sides | null } */
function askOf(roll) {
  const t = roll.table, written = isObj(t.travel) ? t.travel.chance : undefined;
  const hasChance = written !== undefined && written !== null, c = hasChance ? parseChance(written) : null;
  const entries = Array.isArray(t.entries) ? t.entries : [];
  const mode = tableMode(t);
  const faces = mode === "roll" && entries.length ? facesOf(t.die) : null;
  const valid = (mode === "roll" || mode === "sequence") && entries.length > 0;
  return { table: t.id, mode, location: roll.location, step: roll.step, hour: roll.hour,
    chance: c ? { on: c.on, of: c.of } : null, die: valid && !(hasChance && !c) ? faces : null };
}

/**
 * The journey a `go` with `travel` would make, before any dice (PLAY.md §6.2, §7 "Journey"): the party's route to `to`, its hours,
 * and each roll it makes in order, so that the host can roll them and write the action.
 * `journey(game, { party, to, travel })` gives `{ route, hours, minutes, rolls, leftover }`, or `{ error }` (a PlayError) when the
 * action would not apply. `rolls[i]` is `{ table, mode, location, step, hour, chance, die }`: roll a die of `chance.of` sides if
 * `chance` is not null (an encounter on `chance.on` or less), then, if it brought one and `die` is not null, a die of `die` sides.
 * `minutes` is how far the party's clock moves; `leftover` the party's leftover when the journey ends.
 */
export function journey(game, { party, to, travel } = {}) {
  try { const j = plan(game, party, to, travel); return { ...j, rolls: j.rolls.map(({ resolved, ...r }) => r) }; } catch (e) { if (e instanceof PlayError) return { error: e }; throw e; }
}

/** the journey as `plan` for the actions: throws a PlayError; the rolls also carry the resolved `table` object */
export function plan(game, party, to, travel) {
  const p = partyOf(game, party);
  if (!p) fail("party", `the party ${JSON.stringify(party)} has not been formed, or has ended`);
  const reader = readerOf(game);
  const why = isId(to) ? placeReason(reader, to) : "is not an id";
  if (why) fail("field", `\`to\` ${why}`);
  const t = travellerOf(travel);
  const found = reader.routeResult(p.place, to, { pace: t.pace, slow: t.slow, swim: t.swim });
  if (!found.route) fail("no-route", `there is no route from ${p.place} to ${to} (${found.reason})`);
  const r = found.route;
  if (!r.cells.every((c) => Number.isFinite(c.days))) fail("no-route", "the time of the route is unknown: the map has no grid, or the pace does not convert to its unit");
  const er = reader.encounterRolls(r, { hoursADay: t.day, leftover: p.leftover });
  if (!er) fail("no-route", "the time of the route is unknown");
  if (er.capped) fail("no-route", `the journey makes more than the ${er.rolls.length} rolls a consumer lists`);
  return { route: r, hours: er.hours, minutes: er.hours * 60, leftover: er.leftover, rolls: er.rolls.map((x) => ({ ...askOf(x), resolved: x.table })) };
}

export const asParty = (game, party) => {
  const p = typeof party === "string" ? partyIn(game, party) : isObj(party) ? partyIn(game, party.id) : null; // only a party that is going: not one that ended
  if (!p) throw new TypeError(`no such party: ${JSON.stringify(party)}`);
  return p;
};

/**
 * How lit the cells of a plan are, for a party (PLAY.md §8.4): `lightOnMap` of the game's copy, with the party's day or night, what it has
 * found, and the lights it carries. `carried` is a list of `{ source?, bright?, dim?, unit? }` (SPEC §10.11), each a source at the middle
 * cell of the party's place. `options` is `{ map, level }`, the plan: by default the map the party's place is on (the place itself when it
 * has a shape of its own) and its level, or the root location without a party. With `party` null, a world as prepared or a copy without a party: `daylight` is unstated and
 * nothing is found. Gives what `lightOnMap` gives (`{ map, level, spreads, cells, sources, truncated, skipped, work, at }`), or null
 * when the map is not known.
 */
export function lightOf(game, party, carried = [], options = {}) {
  const reader = readerOf(game), p = party ? asParty(game, party) : null;
  const place = p ? reader.get(p.place) : null;
  const own = place?.shape && !place.origin;
  const map = options.map ?? (own ? place.id : place ? reader.mapOf(place.id) : reader.root?.id ?? null);
  if (!map) return null;
  const level = "level" in options ? options.level : own ? undefined : place?.level ?? null;
  const flags = (key) => {
    const parts = key.split(":");
    if (parts.length === 2 && parts[1] === "done") { const o = reader.get(parts[0]); return o?.type === "loot" ? o.taken === true : o?.type === "event" ? o.happened === true : undefined; }
    if (parts.length === 3 && parts[2] === "found") return p ? p.found.includes(`${parts[0]}:${parts[1]}`) : false;
    return undefined;
  };
  return reader.lightOnMap(map, level, { flags, day: p ? !isNight(game, p) : undefined, carried: p ? (carried || []).map((c) => ({ ...c, place: p.place })) : [] });
}


export { tidy };
