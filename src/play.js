// OpenWorld Core, play (`openworld-core/play`): what PLAY.md defines. A game is `{ world, characters, parties, ended, applied, start }`:
// the game's copy (SPEC §5.3), the characters, the parties that are going and the ids of those that joined another, how many actions of the
// log were applied, and the time of day at clock 0 (or null: the world's dawn). Nothing here changes what it is given.
//
//   replay(world, play, { sha256 })          the game a play file leads to; stops at the first action that does not apply
//   apply(game, action)                      one more action: { game, follows } or { error }
//   journey(game, { party, to, travel })     the rolls a `go` with `travel` makes, before the dice
//   route, routeResult, timeOfDay, isNight   computations of PLAY.md §8
//   lightOf(game, party, carried, options)   how lit a plan is for a party (§8.4)
//   view(game, party, options)               what the players of a party may see (§9)
//   convertOldState(world, state, options)   the play state of 0.16 and earlier as a play file (§10)
//   moveLog(play, world, options)            a log moved to another file of the world, leaving out what no longer applies (§3.1)
//   worldHash(bytes)                         the SHA-256 of a world's .owf file (§3.1)
import { readerOf, partyIn, isNight, timeOfDay, timeText, journey, route, routeResult, PlayError, isObj } from "./play-core.js";
import { apply, replay, PLAY_VERSION, ACTION_NAMES } from "./play-actions.js";
import { convertOldState } from "./play-convert.js";
import { moveLog } from "./play-move.js";
import { viewOf } from "./players.js";
import { worldHash } from "./sha256.js";
import { atLarge, dayOf, defeated, FORMAT_VERSION } from "./world.js";

export { worldHash, replay, apply, journey, route, routeResult, timeOfDay, isNight, timeText, convertOldState, moveLog, PlayError, defeated, PLAY_VERSION, ACTION_NAMES, atLarge, dayOf, FORMAT_VERSION };

const asParty = (game, party) => {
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

/**
 * What the players of one party may see of a game (PLAY.md §9): `{ world, here, visited, night, party }`. `world` is the game's copy cut to
 * what the party knows (by allowlist, as `playerView` does), with how things are now in what it may see: the doors, `alive: false`,
 * `taken`, `lit`. A mob or an npc with no parent is not in it, nor what sits in it. `options.rename(id)` gives the ids the players see
 * (as for `playerView`). `visited` are the places the party has been in and `here` its place, in the renamed ids. Pure.
 */
export function view(game, party, options = {}) {
  const p = asParty(game, party), night = isNight(game, p);
  const r = viewOf(game.world, { visited: p.visited, place: p.place, found: p.found, seen: p.seen, given: p.given, night }, options);
  return { ...r, party: p.id };
}
