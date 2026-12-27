// OpenWorld Core: running the reactions of a world (PLAY.md §6.6, SPEC §10.13 to §10.20) as a pausable program.
// `start(game, happening, options)` and `next(state, answer, options)` are pure functions: the state they pass around is JSON, so a chain
// that waits for a check can be saved and resumed. They write nothing themselves: they say which actions to append to the log
// (`write`, with their `cause`) and which texts to show; the game inside the state already has those actions applied.
import { readerOf, partyIn, isObj, isId, fail, PlayError } from "./play-core.js";
import { apply } from "./play-actions.js";
import { holds } from "./conditions.js";
import { rollTable, parseChance, facesOf } from "./travel.js";

const NOT_ACTION_KEYS = new Set(["do", "ext", "text"]);
const CLOSED_BY_DEFAULT = new Set(["door", "gate", "trapdoor"]);

// ---------- which reactions answer a happening ----------
/** whether a `when` (SPEC §10.14) matches a happening `{ do, ...fields }`: a key left out matches any value */
function matches(when, h) {
  if (!isObj(when) || !(Array.isArray(when.do) ? when.do : [when.do]).includes(h.do)) return false;
  return Object.entries(when).every(([k, v]) => k === "do" || h[k] === v);
}
/** the events and traps whose `when` matches, in the order of the objects, as queue items */
function answering(game, h) {
  return readerOf(game).all.filter((o) => (o.type === "event" || o.type === "trap") && matches(o.when, h))
    .map((o) => ({ key: `${o.type}:${o.id}`, party: h.party, by: `${o.type}:${o.id}`, source: { object: o.id } }));
}
const locationsOf = (game, id) => { const out = []; for (let o = readerOf(game).get(id), seen = new Set(); o && !seen.has(o.id); seen.add(o.id), o = readerOf(game).get(o.parent)) if (o.type === "location") out.push(o.id); return out; };

/** `enter`, then `clock` happenings an action brings, after its own (PLAY.md §6.6); `before` is `{ place, clock }` of the party before it, or null */
function consequences(game, a, before) {
  const p = partyIn(game, a.party);
  if (!p || !["form", "go", "wait"].includes(a.do)) return [];
  const within = readerOf(game).within;
  const entered = a.do === "wait" ? [] : locationsOf(game, p.place).filter((id) => !before || !within(before.place, id)).reverse();
  const clocks = new Set();
  for (const o of readerOf(game).all) if (isObj(o.when) && o.when.do === "clock" && Number.isFinite(o.when.after)) clocks.add(o.when.after);
  const old = before ? before.clock : 0;
  return [...entered.map((place) => ({ do: "enter", place, party: p.id })),
    ...[...clocks].filter((after) => after > old && after <= p.clock).sort((x, y) => x - y).map((after) => ({ do: "clock", after, party: p.id }))];
}
/** the queue items an action answers: the forced run of an event or trap its `happen` or `trigger` names, then those whose `when` matches */
function itemsOfAction(game, a, before, own) {
  const forced = [];
  if (!own && a.do === "happen") forced.push({ key: `event:${a.event}`, party: a.party, by: `event:${a.event}`, source: { object: a.event }, forced: true });
  if (!own && a.do === "trigger") forced.push({ key: `trap:${a.trap}`, party: a.party, by: `trap:${a.trap}`, source: { object: a.trap }, forced: true });
  return [...forced, ...[a, ...consequences(game, a, before)].flatMap((h) => answering(game, h))];
}

/** the queue items of a choice (PLAY.md §6.6): the reactions of what was chosen, in order */
function itemsOfChoice(game, c) {
  const reader = readerOf(game), party = c.party;
  if (c.on) {
    const place = reader.get(c.place ?? partyIn(game, party)?.place);
    const list = Array.isArray(place?.on?.[c.on]) ? place.on[c.on] : [];
    return list.flatMap((r, index) => ((r.target ?? null) === (c.target ?? null)
      ? [{ key: `on:${place.id}:${c.on}:${index}`, party, by: `on:${c.on}:${place.id}`, source: { place: place.id, on: c.on, index } }] : []));
  }
  const key = c.action !== undefined ? "actions" : "may", name = c.action ?? c.may;
  const o = reader.get(c.object), found = (Array.isArray(o?.[key]) ? o[key] : []).findIndex((x) => x?.name === name);
  if (found < 0) fail("unknown-id", `${c.object} has no ${key === "actions" ? "action" : "may"} named ${JSON.stringify(name)}`);
  const kind = key === "actions" ? "fixture" : "npc";
  return [{ key: `${kind}:${o.id}:${name}`, party, by: `${kind}:${o.id}:${name}`, source: { object: o.id, list: key, index: found } }];
}

/** the reaction an item stands for, from the game as it is now */
function reactionOf(game, item) {
  const reader = readerOf(game), s = item.source;
  if (s.on) return reader.get(s.place)?.on?.[s.on]?.[s.index];
  const o = reader.get(s.object);
  return s.list ? o?.[s.list]?.[s.index] : o;
}

// ---------- the state of a chain ----------
/** PLAY.md §6.6, queue rule 4: a reaction that already ran in the chain, or is waiting, does not join again, a forced one included
 *  (so events that make each other happen end); the `happen` or `trigger` an effect wrote is still written, and the reaction does not run twice */
const enqueue = (state, items) => {
  for (const it of items) {
    const waiting = state.queue.find((q) => q.key === it.key);
    if (waiting) { if (it.forced) waiting.forced = true; continue; }
    if (!state.ran.includes(it.key)) state.queue.push(it);
  }
};

/**
 * Begins a chain for a happening (PLAY.md §6.6) and runs it until it needs the host. `game` is the game as it stands, with the happening in it.
 * `happening` is one of:
 *  - `{ action, before? }`: an action just written (and applied in `game`); `before` is `{ place, clock }` of its party before it (a `go`
 *    needs it for `enter` and `clock`). An action that is not the run's own `happen` or `trigger` makes the event or trap run, with no `if` test.
 *  - `{ blocked: { party, passage } }`: the party tried a passage and cannot pass it.
 *  - `{ choice: { party, on, target?, place? } }` (a search, listen, rest or look: `on`), `{ choice: { party, object, action } }` (a fixture
 *    action) or `{ choice: { party, object, may } }` (an npc's `may`); `written` holds the actions the host wrote first (the `wait` and `find`
 *    of a search): `game` is then the game BEFORE them, the runner applies them in order (so each knows its own `before`) and their reactions go first.
 * `options`: `{ chain, host }`: `chain` the id the actions' `cause` carries (unique in the log), `host` as for `holds`.
 * Gives `{ state, ask }`, `{ state, write, shows }`, `{ state, void }` or `{ state, done: true }` (see `next`); a PlayError for a bad happening.
 */
export function start(game, happening, options = {}) {
  const state = { game: structuredClone(game), chain: typeof options.chain === "string" ? options.chain : "chain", queue: [], ran: [], run: null };
  try {
    if (!isObj(happening)) fail("field", "a happening is an object");
    if (!isId(state.chain)) fail("field", "`chain` must be an id");
    if (happening.choice) writtenFirst(state, happening.choice, happening.written ?? []);
    enqueue(state, itemsOfHappening(state.game, happening));
  } catch (e) { if (e instanceof PlayError) return { state, error: e }; throw e; }
  return advance(state, undefined, options.host);
}
/** the actions the host wrote before a choice (the `wait` and `find`s of a search) are applied to the game, in order, and their reactions go first */
function writtenFirst(state, choice, written) {
  for (const w of written) {
    const a = { party: choice.party, ...w }, p = partyIn(state.game, a.party);
    const before = p ? { place: p.place, clock: p.clock } : null;
    const res = apply(state.game, a);
    if (res.error) throw res.error;
    state.game = res.game;
    enqueue(state, itemsOfAction(state.game, a, before, false));
  }
}
function itemsOfHappening(game, h) {
  if (h.action && ["go", "wait"].includes(h.action.do) && !h.before) fail("field", `a ${h.action.do} needs \`before\`: { place, clock } of its party before it`);
  if (h.action) return itemsOfAction(game, h.action, h.before ?? null, false);
  if (h.blocked) return answering(game, { do: "blocked", passage: h.blocked.passage, party: h.blocked.party });
  if (h.choice) return itemsOfChoice(game, h.choice);
  return fail("field", "a happening is `action`, `blocked` or `choice`");
}

/**
 * Goes on with a chain (PLAY.md §6.6). `answer` is what the last `ask` wanted: `true` or `false` for a check (passed or failed), `{ chance?, die? }`
 * for a roll (the results of the dice). `options.host` is as for `holds`. The state is not changed; the new one comes with the result, one of:
 *  - `{ ask: { check, party, by } }`: a check that needs a result from the host or the DM (a text, or `{ skill, dc }`); or
 *    `{ ask: { roll: { table, chance, die }, party, by } }`: dice for a `roll` effect (`chance: { on, of }` or null, `die` the sides or null);
 *  - `{ write, shows, rolled }`: the actions to append to the log, each with `cause: { chain, by }`, and the texts to show, in order
 *    (`rolled` lists the entries a `roll` brought: `{ table, index, text }`); call `next` again;
 *  - `{ void: { by, reaction, reason } }`: a branch had an impossible effect: nothing is written or shown (the host SHOULD tell the DM or the author);
 *  - `{ done: true }`: the queue is empty.
 */
export function next(state, answer, options = {}) {
  return advance(structuredClone(state), answer, options.host);
}

function advance(state, answer, host) {
  try {
    for (;;) {
      if (!state.run) {
        if (!state.queue.length) return { state, done: true };
        beginRun(state, host);
        continue;
      }
      const r = stepRun(state, answer, host);
      answer = undefined;
      if (r) return { state, ...r };
    }
  } catch (e) { if (e instanceof PlayError) return { state, error: e }; throw e; }
}

// ---------- running one reaction ----------
/** step 1 and 2: test the `if`, begin the run */
function beginRun(state, host) {
  const item = state.queue.shift(), game = state.game;
  state.ran.push(item.key);
  const r = reactionOf(game, item), p = partyIn(game, item.party);
  if (!r || !p) return;
  const o = readerOf(game).get(item.source.object);
  if (!item.forced) {
    if (r.if && !holds(r.if, game, p, host)) return;
    if ((o?.type === "event" && (o.repeat ?? "once") === "once" && o.happened === true) || (o?.type === "trap" && o.armed === false)) return;
  }
  const own = !item.forced && o?.type === "event" ? [{ do: "happen", event: o.id }] : !item.forced && o?.type === "trap" ? [{ do: "trigger", trap: o.id }] : [];
  const check = o?.type === "trap" ? r.save : r.check;
  state.run = { item, own, check, branch: null, effects: [], i: 0, sim: game, actions: [], shows: [], rolled: [], pending: null };
  if (check === undefined) state.run.branch = "then";
  else if (isObj(check) && !("skill" in check)) state.run.branch = holds(check, game, p, host) ? "then" : "fail";
}

/** goes one step in the run: gives a result for the host, or nothing to go on */
function stepRun(state, answer, host) {
  const run = state.run, r = reactionOf(state.game, run.item);
  if (run.branch === null) {
    if (answer === undefined) return { ask: { check: run.check, party: run.item.party, by: run.item.by } };
    run.branch = answer === true || answer?.passed === true ? "then" : "fail";
    answer = undefined;
  }
  if (run.pending) {
    if (answer === undefined) return { ask: { roll: run.pending, party: run.item.party, by: run.item.by } };
    return resolveRoll(state, run, answer);
  }
  if (!run.effects.length && run.i === 0) run.effects = [...run.own, ...(Array.isArray(r?.[run.branch]) ? r[run.branch] : [])];
  while (run.i < run.effects.length) {
    const e = run.effects[run.i];
    const out = effectStep(state, run, e);
    if (out === "wait") return { ask: { roll: run.pending, party: run.item.party, by: run.item.by } };
    if (out) return finishVoid(state, out);
    run.i++;
  }
  return finish(state);
}

const voided = (run, why) => ({ by: run.item.by, reaction: run.item.key, effect: run.i, reason: why });
function finishVoid(state, v) { state.run = null; return { void: v }; }

/** one effect, against the state the ones before it leave: returns null (done), "wait" (a roll needs dice) or a void reason */
function effectStep(state, run, e) {
  if (e.do === "show") { run.shows.push(e.text); return null; }
  if (e.do === "roll") return rollStep(state, run, e);
  const a = { ...Object.fromEntries(Object.entries(e).filter(([k]) => !NOT_ACTION_KEYS.has(k) || k === "do")), party: run.item.party };
  const why = verdict(run.sim, a);
  if (why === "skip") return null;
  if (why) return voided(run, why);
  const res = apply(run.sim, a);
  if (res.error) return voided(run, res.error.reason);
  run.sim = res.game;
  run.actions.push(a);
  return null;
}

// ---------- skipped, or impossible (the table of PLAY.md §6.6) ----------
const closureOf = (o) => o.closure ?? (CLOSED_BY_DEFAULT.has(o.nature) ? "closed" : "open");
/** "skip" when the effect changes nothing, a reason when it is impossible, else null (it applies, or `apply` will say) */
function verdict(game, a) {
  const p = partyIn(game, a.party), reader = readerOf(game);
  const fn = Object.hasOwn(VERDICTS, a.do) ? VERDICTS[a.do] : null;
  return fn ? fn({ game, p, a, get: reader.get }) : creatureVerdict(a, reader.get(a.target));
}
const skip = (cond) => (cond ? "skip" : null);
const lightVerdict = ({ a, get }) => {
  const l = get(a.source)?.light;
  return isObj(l) && l.fixed !== true ? skip((l.lit !== false) === (a.do === "light")) : null;
};
const trapVerdict = (isSet) => ({ a, get }) => (get(a.trap)?.type === "trap" ? skip((get(a.trap).armed !== false) === isSet) : null);
/** whether a loot is taken or held by a party: a `place` of it is then a change, even to where it lies */
const heldOrTaken = (game, o) => o.taken === true || game.parties.some((x) => x.held.includes(o.id));
const placeVerdict = ({ game, a, get }) => {
  const o = get(a.object);
  const movable = !!o && !["location", "passage"].includes(o.type) && !o.template;
  return skip(movable && o.parent === a.parent && !(o.type === "loot" && heldOrTaken(game, o)));
};
const VERDICTS = {
  open: ({ a, get }) => passageVerdict(a, get(a.passage)), close: ({ a, get }) => passageVerdict(a, get(a.passage)),
  lock: ({ a, get }) => passageVerdict(a, get(a.passage)), unlock: ({ a, get }) => passageVerdict(a, get(a.passage)),
  light: lightVerdict, "put-out": lightVerdict,
  take: ({ game, p, a }) => takeVerdict(game, p, a),
  trigger: trapVerdict(false), disarm: trapVerdict(false), arm: trapVerdict(true),
  happen: ({ a, get }) => (get(a.event)?.type === "event" ? skip((get(a.event).repeat ?? "once") === "once" && get(a.event).happened === true) : null),
  find: ({ p, a, get }) => skip(p.found.includes(a.side ? `${a.target}:${a.side}` : a.target) && get(a.target)?.type !== "location"),
  see: ({ p, a, get }) => skip(p.seen.includes(a.target) && ["clue", "location"].includes(get(a.target)?.type)),
  give: ({ p, a, get }) => skip(p.given.includes(a.document) && get(a.document)?.type === "document"),
  go: ({ p, a }) => skip(a.to === p.place && !(a.minutes > 0)),
  remove: ({ a, get }) => (["mob", "npc", "loot"].includes(get(a.object)?.type) ? skip(!get(a.object).parent) : null),
  place: placeVerdict,
};
function passageVerdict(a, o) {
  if (o?.type !== "passage") return null;
  const now = closureOf(o);
  const same = { open: "open", close: "closed", lock: "locked" }[a.do];
  if (a.do === "unlock") return now === "locked" || now === "barred" ? null : "skip";
  return now === same ? "skip" : null;
}
function takeVerdict(game, p, a) {
  if (p.held.includes(a.loot)) return "skip";
  const other = game.parties.find((x) => x.id !== p.id && x.held.includes(a.loot));
  return other ? `the party ${other.id} holds ${a.loot}` : null;
}
function creatureVerdict(a, o) {
  if (!o || !["mob", "npc"].includes(o.type)) return null;
  const same = {
    kill: o.alive === false, revive: o.alive !== false, "knock-out": o.conscious === false, wake: o.conscious !== false,
    capture: o.captured === true, release: o.captured !== true, "set-attitude": o.attitude === a.attitude,
  }[a.do];
  return same ? "skip" : null;
}

// ---------- the dice of a roll effect ----------
function rollStep(state, run, e) {
  const t = readerOf(run.sim).get(e.table);
  if (t?.type !== "encounter-table") return voided(run, `${e.table} is not an encounter table`);
  const written = isObj(t.travel) ? t.travel.chance : undefined, c = written === undefined || written === null ? null : parseChance(written);
  const mode = t.mode ?? "roll";
  run.pending = { table: t.id, chance: c ? { on: c.on, of: c.of } : null, die: mode === "roll" ? facesOf(t.die) : null };
  return "wait";
}
/** the answer to a roll: `{ chance?, die? }`, as the dice said; the entry that came up is checked as an action like the others */
function resolveRoll(state, run, answer) {
  const ask = run.pending, t = readerOf(run.sim).get(ask.table);
  const queue = [ask.chance ? [answer.chance, ask.chance.of] : null, ask.die ? [answer.die, ask.die] : null];
  const asked = queue.filter(Boolean);
  const bad = asked.find(([v, sides]) => !Number.isInteger(v) || v < 1 || v > sides);
  if (bad) fail("rolls", `a result of ${bad[0]} is outside its die of ${bad[1]} sides`);
  const result = rollTable(t, { random: () => { const [v, sides] = asked.shift(); return (v - 0.5) / sides; }, used: new Set(Array.isArray(t.used) ? t.used : []) });
  run.pending = null;
  if (!result.happens) { run.i++; return null; }
  run.rolled.push({ table: t.id, index: result.index, text: result.entry.text });
  const a = encounterAction(run, t, result);
  const res = apply(run.sim, a);
  if (res.error) return finishVoid(state, voided(run, `the encounter cannot be placed: ${res.error.reason}`));
  run.sim = res.game;
  run.actions.push(a);
  run.i++;
  return null;
}
function encounterAction(run, t, result) {
  const a = { do: "encounter", party: run.item.party, table: t.id, entry: result.index };
  const mob = typeof result.entry.mob === "string" ? readerOf(run.sim).byId.get(result.entry.mob) : null;
  if (mob?.template !== true) return a;
  const taken = new Set(run.sim.world.objects.map((o) => o.id));
  let n = 1;
  while (taken.has(`${mob.id}-${n}`)) n++;
  return { ...a, add: `${mob.id}-${n}` };
}

// ---------- writing ----------
/** the run is over: the actions that apply and the shows, and the reactions they set off join the queue */
function finish(state) {
  const run = state.run, cause = { chain: state.chain, by: run.item.by };
  state.run = null;
  const write = run.actions.map((a) => ({ ...a, cause }));
  for (const [k, a] of write.entries()) {
    const before = partyIn(state.game, a.party), prior = before ? { place: before.place, clock: before.clock } : null;
    const res = apply(state.game, a);
    state.game = res.game;
    enqueue(state, itemsOfAction(state.game, a, prior, k === 0 && run.own.length > 0 && !run.item.forced));
  }
  if (!write.length && !run.shows.length) return null;
  return { write, shows: run.shows, rolled: run.rolled };
}
