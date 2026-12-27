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
//   holds(cond, game, party, host)           whether a condition (SPEC §10.12) holds; why(...) says why not
//   worldHash(bytes)                         the SHA-256 of a world's .owf file (§3.1)
import { asParty, lightOf, isNight, timeOfDay, timeText, journey, route, routeResult, PlayError } from "./play-core.js";
import { apply, replay, PLAY_VERSION, ACTION_NAMES } from "./play-actions.js";
import { convertOldState } from "./play-convert.js";
import { moveLog } from "./play-move.js";
import { viewOf } from "./players.js";
import { worldHash } from "./sha256.js";
import { atLarge, dayOf, defeated, FORMAT_VERSION } from "./world.js";

export { holds, why, lightAt, canSee } from "./conditions.js";
export { start, next } from "./run.js";
export { worldHash, lightOf, replay, apply, journey, route, routeResult, timeOfDay, isNight, timeText, convertOldState, moveLog, PlayError, defeated, PLAY_VERSION, ACTION_NAMES, atLarge, dayOf, FORMAT_VERSION };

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
