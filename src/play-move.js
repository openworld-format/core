// OpenWorld Core: moving a log to another file of the world (PLAY.md §3.1).
import { worldHash } from "./sha256.js";
import { isObj, PlayError } from "./play-core.js";
import { apply, replay, PLAY_VERSION } from "./play-actions.js";

/**
 * Move a play file to another file of the world, when the GM asks for it (PLAY.md §3.1): `moveLog(play, world, { sha256, bytes, allowTitleChange, validateObject })`.
 * `world` is the parsed new file; its SHA-256 is `options.sha256`, or computed from `options.bytes` (one of them is needed: the new header names it).
 * The log is replayed on the new world without stopping: an action that does not apply is left out, and so are the actions that depended on it
 * (they fail in turn). A different `world.title` is refused unless `options.allowTitleChange` is true (the GM asked for it).
 * Gives `{ play, dropped }`: the new play file (the header of the new world, the characters that could be added, `start`, and the log of the
 * actions that applied, in order) and what was left out (`[{ index, action, code, message }]`, `index` from 0 in the old log; a character of
 * `characters` that cannot be added has `index` null and `action` the character). When the move is refused (not a play file, a different
 * title, no hash, a bad `start`), `play` is null, `dropped` is empty and `error` is a PlayError. Nothing that comes in is changed.
 * The host shows `dropped` to the GM before or as it writes the new play.
 */
export function moveLog(play, world, options = {}) {
  const refuse = (error) => ({ play: null, dropped: [], error });
  const sha = typeof options.sha256 === "string" ? options.sha256 : options.bytes !== undefined ? worldHash(options.bytes) : null;
  if (!sha) return refuse(new PlayError("world", "the SHA-256 of the new world is needed (`sha256` or `bytes`): the new play names it", { index: null }));
  const info = isObj(world) ? world.world : null;
  if (!isObj(info) || !Array.isArray(world.objects)) return refuse(new PlayError("world", "not a world", { index: null }));
  if (!isObj(play) || play.format !== "openworld-play" || !Array.isArray(play.log) || !isObj(play.world))
    return refuse(new PlayError("format", "not a play file: `format`, `world` and `log` are needed", { index: null }));
  const major = /^(\d+)\.(\d+)$/.exec(String(play.play ?? ""));
  const [mine0, mine1] = PLAY_VERSION.split(".");
  if (!major || major[1] !== mine0 || Number(major[2]) > Number(mine1)) return refuse(new PlayError("format", `play ${JSON.stringify(play.play)} is not a version a log can be moved from (${PLAY_VERSION} and earlier): its actions would be dropped`, { index: null }));
  if (play.world.title !== info.title && options.allowTitleChange !== true)
    return refuse(new PlayError("world", `the log is for ${play.world.title}, this is ${info.title}: a different title is moved only when the GM asks for it`, { index: null }));
  const header = { ...play, play: PLAY_VERSION, world: { title: info.title, version: world.version, sha256: sha } };
  // the version of the play, the header and `start` are checked by a replay of an empty log
  let game = replay(world, { ...header, characters: [], log: [] }, options);
  if (game.error) return refuse(game.error);
  const characters = [], dropped = [];
  for (const [i, c] of (Array.isArray(play.characters) ? play.characters : []).entries()) {
    const r = apply(game, { do: "add-character", character: c?.id, name: c?.name, ...(c?.characteristics !== undefined ? { characteristics: c.characteristics } : {}) }, options);
    if (r.error) dropped.push({ index: null, action: structuredClone(c), code: r.error.code, message: `characters[${i}]: ${r.error.reason}` });
    else { game = r.game; characters.push(structuredClone(c)); }
  }
  const log = [];
  for (const [index, action] of play.log.entries()) {
    const r = apply(game, action, options);
    if (r.error) dropped.push({ index, action: structuredClone(action), code: r.error.code, message: r.error.reason });
    else { game = r.game; log.push(structuredClone(action)); }
  }
  return { play: { ...structuredClone(header), ...(play.characters !== undefined ? { characters } : {}), log }, dropped };
}
