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
import { asParty, readerOf, isObj, lightOf, isNight, timeOfDay, timeText, journey, route, routeResult, PlayError } from "./play-core.js";
import { apply, replay, PLAY_VERSION, ACTION_NAMES } from "./play-actions.js";
import { convertOldState } from "./play-convert.js";
import { moveLog } from "./play-move.js";
import { viewOf } from "./players.js";
import { holds, canSee } from "./conditions.js";
import { worldHash } from "./sha256.js";
import { atLarge, dayOf, defeated, FORMAT_VERSION } from "./world.js";

export { holds, why, lightAt, canSee } from "./conditions.js";
export { start, next } from "./run.js";
export { worldHash, lightOf, replay, apply, journey, route, routeResult, timeOfDay, isNight, timeText, convertOldState, moveLog, PlayError, defeated, PLAY_VERSION, ACTION_NAMES, atLarge, dayOf, FORMAT_VERSION };

/** the text of a location or a side for a party (SPEC §10.18): the first variant without `append` whose `if` holds, else the description; then each `append` that holds */
function textOf(o, text, game, p, host) {
  const variants = Array.isArray(o?.variants) ? o.variants.filter((v) => isObj(v) && typeof v.text === "string") : [];
  const holding = variants.filter((v) => holds(v.if, game, p, host));
  const base = holding.find((v) => v.append !== true)?.text ?? text;
  return [base, ...holding.filter((v) => v.append === true).map((v) => v.text)].filter((t) => typeof t === "string" && t !== "").join("\n\n");
}
/** the host's inputs for `holds` from the options of `view`: `darkvision` (a function of the party, a distance or true: some character sees in the dark), `carried`, `canSee` */
function hostOf(game, options) {
  const { canSee: given, darkvision, carried } = options;
  const dark = (p) => (typeof darkvision === "function" ? !!darkvision(p) : !!darkvision);
  return { carried, night: options.night, canSee: (p, place) => (typeof given === "function" ? !!given(p, place) : dark(p) || canSee(game, p, { carried, night: options.night })) };
}

/**
 * What the players of one party may see of a game (PLAY.md §9): `{ world, here, visited, night, party }`. `world` is the game's copy cut to
 * what the party knows (by allowlist, as `playerView` does), with how things are now in what it may see: the doors, `alive: false`,
 * `taken`, `lit`. A mob, an npc or a loot with no parent is not in it, nor what sits in it. The text of a place is the one its `variants` give for
 * the party (SPEC §10.18), and a `light` of `{ day?, night? }` is the level of the party's time of day; the structure a program runs is never in it.
 * `options.rename(id)` gives the ids the players see (as for `playerView`). `visited` are the places the party has been in and `here` its place, in the
 * renamed ids. Host inputs, all optional (PLAY.md §9, §8.4): `darkvision` (a function of the party, a distance or true: a character sees in the dark),
 * `carried(party)` (the lights it carries), `canSee(party, place)` (the host's word), `night`; without them the fallback of §8.4. Pure.
 */
export function view(game, party, options = {}) {
  const p = asParty(game, party), night = typeof options.night === "boolean" ? options.night : isNight(game, p);
  const host = hostOf(game, options), reader = readerOf(game);
  const texts = {};
  for (const o of reader.all) if (o.type === "location" && Array.isArray(o.variants)) texts[o.id] = textOf(o, o.description, game, p, host);
  for (const o of reader.all) if (o.type === "passage") for (const e of ["a", "b"]) if (Array.isArray(o[`side_${e}`]?.variants)) texts[`${o.id}:${e}`] = textOf(o[`side_${e}`], o[`side_${e}`].description, game, p, host);
  const r = viewOf(game.world, { visited: p.visited, place: p.place, found: p.found, seen: p.seen, given: p.given, night, texts }, options);
  return { ...r, party: p.id };
}
