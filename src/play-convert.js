// OpenWorld Core: converting the play state of 0.16 and earlier (SPEC Appendix A, as it was) into a play file (PLAY.md §10).
import { readWorld, dayOf } from "./world.js";
import { worldHash } from "./sha256.js";
import { isObj, isId, placeReason } from "./play-core.js";
import { apply, replay, PLAY_VERSION } from "./play-actions.js";

const DOORS = new Set(["door", "gate", "trapdoor"]);
const PARTY = "party", CHARACTER = "the-party"; // PLAY.md §10 gives both the id `party`, but §3.2 wants characters and parties to share no id

/**
 * Convert an old play state into a play file, once (PLAY.md §10).
 * `convertOldState(world, state, { sha256, bytes, here })`: `world` is the world the state was kept for; `state` is
 * `{ visited: [ids], flags: {}, night }` (`here` may be in `state` or in the options: the place the party is in now); the SHA-256 of the
 * bytes of the world's `.owf` file is `options.sha256`, or computed from `options.bytes`; without either the play has no `world.sha256`
 * and the host adds it before saving.
 * Gives `{ play, left, game }`: the play file (one character, `the-party`, and one party, `party`), what the converter left out and why
 * (`[{ key, reason }]`: a key naming an id the world does not have, one of a type the table does not cover, an action that did not apply, what play
 * does not keep), and the game the log replays to. Every action written was applied as it was written: the log replays.
 */
export function convertOldState(world, state, options = {}) {
  const sha = typeof options.sha256 === "string" ? options.sha256 : options.bytes !== undefined ? worldHash(options.bytes) : null;
  const reader = readWorld(world), day = dayOf(world), st = isObj(state) ? state : {}, flags = isObj(st.flags) ? st.flags : {};
  const night = st.night === true || flags.night === true;
  const play = { format: "openworld-play", play: PLAY_VERSION, world: { title: world.world.title, version: world.version, ...(sha ? { sha256: sha } : {}) }, // without the hash the play is not schema-valid until the host adds it
    ...(night ? { start: day.dusk } : {}), characters: [{ id: CHARACTER, name: "The party" }], log: [] };
  const left = [];
  let game = replay(world, { ...play, log: [] }, {});
  if (game.error) throw new TypeError(`convertOldState: ${game.error.reason}`);
  const write = (key, action) => {
    const r = apply(game, { ...action, party: PARTY });
    if (r.error) { left.push({ key, reason: `${action.do}: ${r.error.reason}` }); return false; }
    game = r.game;
    play.log.push({ do: action.do, party: PARTY, ...Object.fromEntries(Object.entries(action).filter(([k]) => k !== "do")) });
    return true;
  };
  const obj = (id) => game.world.objects.find((o) => o.id === id);
  const isTrue = (k) => Object.hasOwn(flags, k) && !!flags[k];
  /** a place the party can be in for an id: itself, or where the party ends in going there (SPEC §13.4) */
  const placeFor = (id, from) => {
    if (!reader.get(id)) return null;
    if (!placeReason(reader, id)) return id;
    const to = reader.arrive(id, from);
    return to && !placeReason(reader, to) ? to : null;
  };

  // the places, in order
  const visited = (Array.isArray(st.visited) ? st.visited : []).filter((id) => {
    if (typeof id === "string" && reader.get(id)?.type === "location") return true;
    left.push({ key: String(id), reason: "visited: not a location of the world" });
    return false;
  });
  let at = placeFor(visited[0] ?? reader.root?.id, null);
  if (at && write("visited", { do: "form", characters: [CHARACTER], place: at })) {
    for (const id of visited.slice(1)) {
      const to = placeFor(id, at);
      if (to && write(id, { do: "go", to, minutes: 0 })) at = to;
      else if (!to) left.push({ key: id, reason: "visited: no place a party can be in" });
    }
    const here = typeof (options.here ?? st.here) === "string" ? placeFor(options.here ?? st.here, at) : null;
    if (here && here !== at && write("here", { do: "go", to: here, minutes: 0 })) at = here;
  } else if (!at) left.push({ key: "visited", reason: "no place to form the party in" });

  const keys = Object.keys(flags);
  const parts = keys.map((k) => [k, k.split(":")]);
  const named = (k, id, what) => { if (!reader.get(id)) { left.push({ key: k, reason: `${what}: ${id} is not in the world` }); return null; } return reader.get(id); };
  const disarmedWith = new Set(); // traps whose `done` already wrote the disarm

  // found
  for (const [k, p] of parts) {
    if (p.length === 2 && p[1] === "found" && isTrue(k)) {
      const o = named(k, p[0], "found"); if (!o) continue;
      if (o.type === "clue") write(k, { do: "see", target: o.id });
      else if (o.type === "location") left.push({ key: k, reason: "found: a location is visited, not found" });
      else write(k, { do: "find", target: o.id }); // a passage that is itself hidden is found without a side
    } else if (p.length === 3 && p[2] === "found" && (p[1] === "a" || p[1] === "b") && isTrue(k)) {
      if (named(k, p[0], "found")) write(k, { do: "find", target: p[0], side: p[1] });
    }
  }
  // done
  for (const [k, p] of parts) {
    if (!(p.length === 2 && p[1] === "done" && isTrue(k))) continue;
    const o = named(k, p[0], "done"); if (!o) continue;
    const id = o.id;
    switch (o.type) {
      case "trap":
        if (isTrue(`${id}:disarmed`)) { disarmedWith.add(id); write(k, { do: "disarm", trap: id }); } else write(k, { do: "trigger", trap: id });
        break;
      case "clue": write(k, { do: "see", target: id }); break;
      case "loot": write(k, { do: "take", loot: id }); break;
      case "document": write(k, { do: "give", document: id }); break;
      case "mob": case "npc": write(k, { do: "kill", target: id }); break;
      case "event": write(k, { do: "happen", event: id }); break;
      default: left.push({ key: k, reason: `done: nothing of type ${o.type} is done` });
    }
  }
  // shown: `true` on a clue or a location is seen; every other `shown` is left to the host (PLAY.md §10)
  for (const [k, p] of parts) {
    if (!(p.length === 2 && p[1] === "shown")) continue;
    const o = named(k, p[0], "shown"); if (!o) continue;
    if (!isTrue(k)) left.push({ key: k, reason: "shown: only `true` is converted (play has no `show` action: a shown thing that is hidden again is for the host to decide)" });
    else if (o.type === "clue" || o.type === "location") write(k, { do: "see", target: o.id });
    else left.push({ key: k, reason: `shown: only a clue or a location is seen, and ${o.id} is of type ${o.type} (play has no \`show\` action: the host decides)` });
  }
  // disarmed, open, lit, sequences
  for (const [k, p] of parts) if (p.length === 2 && p[1] === "disarmed" && isTrue(k) && !disarmedWith.has(p[0]) && named(k, p[0], "disarmed")) write(k, { do: "disarm", trap: p[0] });
  for (const [k, p] of parts) {
    if (!(p.length === 2 && p[1] === "open")) continue;
    const o = named(k, p[0], "open"); if (!o) continue;
    const closure = obj(o.id)?.closure ?? (DOORS.has(o.nature) ? "closed" : "open");
    if (flags[k]) { if (closure === "locked" || closure === "barred") write(k, { do: "unlock", passage: o.id }); write(k, { do: "open", passage: o.id }); }
    else if (closure === "open") write(k, { do: "close", passage: o.id });
  }
  for (const [k, p] of parts) {
    if (!(p.length === 2 && p[1] === "lit")) continue;
    const o = named(k, p[0], "lit"); if (!o) continue;
    if (o.light?.fixed === true) left.push({ key: k, reason: "lit: the source is fixed; the old state ignored it" });
    else write(k, { do: flags[k] ? "light" : "put-out", source: o.id });
  }
  for (const [k, p] of parts) {
    if (!(p.length === 3 && p[1] === "seq" && isTrue(k))) continue;
    const entry = Number(p[2]);
    if (named(k, p[0], "sequence") && Number.isInteger(entry) && entry >= 0) write(k, { do: "encounter", table: p[0], entry });
  }
  for (const [k, p] of parts) {
    const known = (p.length === 2 && ["found", "done", "disarmed", "open", "lit", "shown"].includes(p[1])) || (p.length === 3 && ((p[2] === "found" && (p[1] === "a" || p[1] === "b")) || p[1] === "seq"));
    if (k === "night") continue;
    if (k === "leftover") left.push({ key: k, reason: "the leftover of a journey is derived from the journeys of the log now; what the old state kept of one is lost" });
    else if (!known || !isId(p[0])) left.push({ key: k, reason: "not a key of the old play state" });
  }
  return { play, left, game };
}
