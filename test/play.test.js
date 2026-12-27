// Play (PLAY.md 0.1.0): replaying a log, the actions and their errors, journeys, parties, the player view, light, old state.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { readWorld, atLarge, dayOf, defeated } from "../src/index.js";
import { replay, apply, journey, view, lightOf, isNight, timeOfDay, convertOldState, moveLog, worldHash, PlayError, ACTION_NAMES, PLAY_VERSION, defeated as defeatedFromPlay } from "../src/play.js";
import { world, playOf, room, CHARACTERS, hall, START, gameOf, objectOf, trip, TRAVEL, clone, deepFreeze, ZERO } from "./play-world.js";

const fixture = (n) => gunzipSync(readFileSync(new URL(`./fixtures/${n}.owf.gz`, import.meta.url)));
const BF_BYTES = fixture("brackenford"), BF = JSON.parse(BF_BYTES);
const BF_PLAY = JSON.parse(readFileSync(new URL("./fixtures/brackenford.play.json", import.meta.url)));
const ok = (g, a) => { const r = apply(g, a); assert.ok(!r.error, r.error?.reason); return r; };
const bad = (g, a, code) => {
  const before = JSON.stringify(g), r = apply(g, a);
  assert.ok(r.error instanceof PlayError, `${JSON.stringify(a)} should not apply`);
  if (code) assert.equal(r.error.code, code, r.error.reason);
  assert.equal(JSON.stringify(g), before, "nothing changed");
  return r.error;
};
const P = (a) => ({ party: "company", ...a });

test("fixtures are the spec's files", () => {
  const spec = new URL("../../spec/examples/brackenford.play.json", import.meta.url);
  if (existsSync(spec)) assert.deepEqual(JSON.parse(readFileSync(spec)), BF_PLAY);
  assert.equal(worldHash(BF_BYTES), createHash("sha256").update(BF_BYTES).digest("hex"));
  assert.equal(worldHash(BF_BYTES), BF_PLAY.world.sha256);
  assert.equal(worldHash("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("replay of the brackenford play: the copy, the party, determinism", () => {
  const w = deepFreeze(clone(BF)), p = deepFreeze(clone(BF_PLAY));
  const g = replay(w, p, { sha256: worldHash(BF_BYTES) });
  assert.equal(g.error, undefined);
  assert.equal(g.hashChecked, true);
  assert.equal(g.applied, 14);
  assert.deepEqual(g.world.world.game, { of: BF_PLAY.world, applied: 14 });
  const [co] = g.parties;
  assert.deepEqual([co.id, co.place, co.clock, co.visited, co.found], ["company", "bf-cave-dig", 45, ["bf-cave-mouth", "bf-cave-pool", "bf-cave-dig"], ["bf-pool-trap"]]);
  const o = (id) => objectOf(g, id);
  assert.equal(o("bf-pool-trap").armed, false);
  assert.equal(o("bf-goblin-pay").taken, true);
  assert.deepEqual([o("bf-dig-goblins").alive, o("bf-dig-goblins").creatures[0].count, o("bf-dig-goblins").attitude], [false, 2, "hostile"]);
  assert.deepEqual([o("bf-dig-goblins-2").creatures[0].count, o("bf-dig-goblins-2").parent, o("bf-dig-goblins-2").attitude], [1, "bf-cave-grotto", "hostile"]);
  assert.equal(o("bf-ansel").parent, "bf-cave-dig");
  assert.deepEqual(co.characters, ["tamsin", "corwin", "ned"], "a character joined the party");
  assert.equal(o("bf-pool-ooze").conscious, false);
  // the world as prepared is untouched, and replaying again gives the same game, byte for byte
  assert.equal(w.objects.find((x) => x.id === "bf-pool-trap").armed, undefined);
  assert.equal(JSON.stringify(replay(clone(BF), clone(BF_PLAY))), JSON.stringify({ ...g, hashChecked: false }));
});

test("a play for another world, a wrong hash, or an unknown version is not replayed", () => {
  const w = clone(BF), p = clone(BF_PLAY);
  assert.equal(replay(w, p, { sha256: ZERO }).error.code, "world");
  assert.equal(replay({ ...w, version: "0.16" }, p).error.code, "world");
  assert.equal(replay({ ...w, world: { ...w.world, title: "Other" } }, p).error.code, "world");
  assert.equal(replay(w, { ...p, play: "1.0" }).error.code, "format");
  assert.equal(replay(w, { ...p, play: "0.5" }).error.code, "format", "a play newer than PLAY_VERSION is refused, as moveLog does");
  assert.equal(replay(w, { ...p, play: "0.4" }).error, undefined);
  assert.equal(replay(w, p, { sha256: ZERO }).world, null);
  assert.equal(replay(w, { ...p, log: [...p.log, { do: "dance", party: "company" }] }).error.index, 14, "an action of a later version stops the replay");
});

test("an error at action N leaves the state of N-1, and nothing after it is applied", () => {
  const log = [...BF_PLAY.log.slice(0, 5), { do: "open", party: "company", passage: "bf-p-inn-bryn" }, ...BF_PLAY.log.slice(5)];
  log[5] = { do: "lock", party: "company", passage: "bf-p-cave-mouth" };
  const bad5 = { ...BF_PLAY, log: [...BF_PLAY.log.slice(0, 5), { do: "unlock", party: "ghosts", passage: "x" }, ...BF_PLAY.log.slice(5)] };
  const g = replay(BF, bad5), before = replay(BF, { ...BF_PLAY, log: BF_PLAY.log.slice(0, 5) });
  assert.equal(g.error.index, 5);
  assert.equal(g.error.code, "party");
  assert.equal(g.error.where, "log[5]");
  assert.equal(g.applied, 5);
  const { error, ...rest } = g;
  assert.deepEqual(rest, before);
  assert.equal(log.length, 15);
});

test("all 35 actions of the schema are known", () => {
  const schema = JSON.parse(readFileSync(new URL("./fixtures/play.schema.json", import.meta.url)));
  const named = new Set();
  const walk = (d) => { if (d.properties?.do?.const) named.add(d.properties.do.const); for (const x of d.properties?.do?.enum || []) named.add(x); };
  for (const [k, d] of Object.entries(schema.$defs)) if (d.properties?.do) walk(d);
  assert.equal(named.size, 35);
  assert.deepEqual([...named].sort(), [...ACTION_NAMES].sort());
});

test("characters and parties: add, set characteristics, form, split, join", () => {
  let g = gameOf();
  assert.deepEqual(g.parties.map((p) => p.id), ["company", "scouts"]);
  g = ok(g, { do: "add-character", character: "dara", name: "Dara" }).game;
  bad(g, { do: "add-character", character: "company", name: "x" }, "exists");
  bad(g, { do: "add-character", character: "aria", name: "x" }, "exists");
  g = ok(g, { do: "set-characteristics", character: "dara", set: { pace: { size: 30, unit: "mi" } } }).game;
  g = ok(g, { do: "set-characteristics", character: "dara", unset: ["pace"] }).game;
  assert.deepEqual(g.characters.find((c) => c.id === "dara"), { id: "dara", name: "Dara" });
  bad(g, { do: "set-characteristics", character: "dara" }, "field");
  bad(g, { do: "set-characteristics", character: "nobody", set: {} }, "unknown-id");
  bad(g, { do: "form", party: "late", characters: ["aria"], place: "guard" }, "precondition");
  bad(g, { do: "form", party: "scouts", characters: ["dara"], place: "guard" }, "exists");
  bad(g, { do: "form", party: "late", characters: ["dara"], place: "group" }, "field");
  bad(g, { do: "form", party: "late", characters: ["dara"], place: "shell" }, "field");
  g = ok(g, { do: "form", party: "late", characters: ["dara"], place: "shell-room", clock: 5 }).game;
  // split keeps knowledge and clock; join merges
  g = ok(g, P({ do: "find", target: "pit" })).game;
  g = ok(g, P({ do: "wait", minutes: 30 })).game;
  bad(g, P({ do: "split", new: "all", characters: ["aria", "bram"] }), "precondition");
  bad(g, P({ do: "split", new: "x", characters: ["cole"] }), "precondition");
  g = ok(g, P({ do: "split", new: "half", characters: ["bram"] })).game;
  const half = g.parties.find((p) => p.id === "half"), co = g.parties.find((p) => p.id === "company");
  assert.deepEqual([half.characters, co.characters, half.clock, half.found, half.place], [["bram"], ["aria"], 30, ["pit"], "guard"]);
  g = ok(g, { do: "go", party: "half", to: "beyond", minutes: 10 }).game;
  g = ok(g, { do: "find", party: "half", target: "door", side: "a" }).game;
  bad(g, P({ do: "join", with: "half" }), "precondition");
  g = ok(g, { do: "go", party: "company", to: "beyond", minutes: 0 }).game;
  g = ok(g, P({ do: "join", with: "half" })).game;
  const joined = g.parties.find((p) => p.id === "company");
  assert.deepEqual([joined.characters, joined.clock, joined.found, joined.visited], [["aria", "bram"], 40, ["pit", "door:a"], ["guard", "beyond"]]);
  assert.deepEqual(g.ended, ["half"]);
  bad(g, { do: "wait", party: "half", minutes: 1 }, "party");
  bad(g, { do: "form", party: "half", characters: ["bram"], place: "guard" }, "exists");
  bad(g, { do: "split", party: "company", new: "half", characters: ["bram"] }, "exists");
});

test("doors, light, traps, loot, events: states, and the errors PLAY.md lists", () => {
  let g = gameOf();
  assert.equal(objectOf(g, "door").closure, undefined);
  g = ok(g, P({ do: "open", passage: "door" })).game;
  assert.equal(objectOf(g, "door").closure, "open");
  g = ok(g, P({ do: "open", passage: "door" })).game; // already so
  g = ok(g, P({ do: "close", passage: "door" })).game;
  g = ok(g, P({ do: "lock", passage: "door" })).game;
  assert.equal(objectOf(g, "door").closure, "locked");
  bad(g, P({ do: "open", passage: "door" }), "precondition");
  bad(g, P({ do: "close", passage: "door" }), "precondition");
  g = ok(g, P({ do: "unlock", passage: "door" })).game;
  assert.equal(objectOf(g, "door").closure, "closed");
  assert.equal(ok(gameOf(START), P({ do: "unlock", passage: "door" })).game.world.objects.find((o) => o.id === "door").closure, undefined, "unlock leaves a closed door as it is");
  const opened = ok(gameOf(START), P({ do: "open", passage: "door" })).game;
  assert.equal(objectOf(ok(opened, P({ do: "unlock", passage: "door" })).game, "door").closure, "open", "and never closes an open one");
  bad(g, P({ do: "lock", passage: "barred-door" }), "precondition");
  assert.equal(ok(g, P({ do: "unlock", passage: "barred-door" })).game.world.objects.find((o) => o.id === "barred-door").closure, "closed");
  bad(g, P({ do: "open", passage: "guard" }), "wrong-type");
  bad(g, P({ do: "open", passage: "nowhere" }), "unknown-id");
  // lights
  g = ok(g, P({ do: "light", source: "torch" })).game;
  assert.equal(objectOf(g, "torch").light.lit, true);
  g = ok(g, P({ do: "put-out", source: "brazier" })).game;
  assert.equal(objectOf(g, "brazier").light.lit, false);
  bad(g, P({ do: "light", source: "lamp" }), "precondition");
  bad(g, P({ do: "put-out", source: "rock" }), "precondition");
  // loot
  g = ok(g, P({ do: "take", loot: "coffer" })).game;
  assert.equal(objectOf(g, "coffer").taken, true);
  ok(g, P({ do: "take", loot: "coffer" }));
  bad(g, P({ do: "take", loot: "ann" }), "wrong-type");
  // traps
  g = ok(g, P({ do: "trigger", trap: "pit" })).game;
  assert.equal(objectOf(g, "pit").armed, false);
  bad(g, P({ do: "trigger", trap: "pit" }), "precondition");
  bad(g, P({ do: "disarm", trap: "pit" }), "precondition");
  g = ok(g, P({ do: "arm", trap: "pit" })).game;
  g = ok(g, P({ do: "trigger", trap: "dart" })).game;
  assert.notEqual(objectOf(g, "dart").armed, false, "a trap that resets stays set");
  // events
  g = ok(g, P({ do: "happen", event: "alarm" })).game;
  g = ok(g, P({ do: "happen", event: "market" })).game;
  assert.deepEqual([objectOf(g, "alarm").happened, objectOf(g, "market").happened], [true, undefined]);
  bad(g, P({ do: "happen", event: "ann" }), "wrong-type");
});

test("creatures: kill, revive, attitude, capture, release, place, remove, add", () => {
  let g = gameOf();
  g = ok(g, P({ do: "kill", target: "ogre" })).game;
  assert.equal(objectOf(g, "ogre").alive, false);
  g = ok(g, P({ do: "kill", target: "ogre" })).game;
  g = ok(g, P({ do: "revive", target: "ogre" })).game;
  assert.equal(objectOf(g, "ogre").alive, true);
  g = ok(g, P({ do: "set-attitude", target: "ann", attitude: "allied" })).game;
  bad(g, P({ do: "set-attitude", target: "ann", attitude: "cross" }), "field");
  g = ok(g, P({ do: "capture", target: "ann" })).game;
  g = ok(g, P({ do: "release", target: "ann" })).game;
  assert.deepEqual([objectOf(g, "ann").attitude, objectOf(g, "ann").captured], ["allied", false]);
  bad(g, P({ do: "kill", target: "rock" }), "wrong-type");
  // remove and place
  g = ok(g, P({ do: "remove", object: "ann" })).game;
  assert.equal("parent" in objectOf(g, "ann"), false);
  assert.deepEqual(atLarge(g.world).map((o) => o.id), ["ann"]);
  assert.deepEqual(atLarge(readWorld(g.world)).map((o) => o.id), ["ann"]);
  assert.equal(readWorld(g.world).root.id, "m", "an npc without a parent is not a root");
  bad(g, P({ do: "remove", object: "door" }), "wrong-type");
  bad(g, P({ do: "place", object: "ann", parent: "ann" }), "field");
  bad(g, P({ do: "place", object: "guard", parent: "beyond" }), "wrong-type");
  bad(g, P({ do: "place", object: "wolf-t", parent: "guard" }), "wrong-type");
  bad(g, P({ do: "place", object: "ogre", parent: "goblins" }), "field");
  bad(g, P({ do: "place", object: "ogre", parent: "ogre-purse" }), "precondition");
  bad(g, P({ do: "place", object: "ann", parent: "wolf-t" }), "field");
  g = ok(g, P({ do: "place", object: "ann", parent: "beyond" })).game;
  assert.equal(objectOf(g, "ann").parent, "beyond");
  g = ok(g, P({ do: "take", loot: "coffer" })).game;
  g = ok(g, P({ do: "place", object: "coffer", parent: "beyond" })).game;
  assert.equal(objectOf(g, "coffer").taken, false, "a loot placed again is no longer taken");
  // add
  const peddler = { id: "ansel", type: "npc", name: "Ansel", attitude: "friendly", parent: "guard" };
  g = ok(g, P({ do: "add", object: peddler })).game;
  assert.deepEqual(objectOf(g, "ansel"), peddler);
  bad(g, P({ do: "add", object: peddler }), "exists");
  bad(g, P({ do: "add", object: { id: "x1", type: "location", parent: "m" } }), "object");
  bad(g, P({ do: "add", object: { id: "x1", type: "passage" } }), "object");
  bad(g, P({ do: "add", object: { id: "x1", type: "mob", template: true } }), "object");
  bad(g, P({ do: "add", object: { id: "x1", type: "loot" } }), "object");
  bad(g, P({ do: "add", object: { id: "x1", type: "mob", parent: "nowhere" } }), "unknown-id");
  bad(g, P({ do: "add", object: { id: "x1", type: "mob", from: "ogre", parent: "guard" } }), "object");
  assert.ok(ok(g, P({ do: "add", object: { id: "x1", type: "mob", from: "wolf-t" } })).game.world.objects.some((o) => o.id === "x1" && !("parent" in o)));
  assert.ok(apply(g, P({ do: "add", object: { id: "x2", type: "mob", parent: "guard" } }), { validateObject: () => "no" }).error);
  assert.ok(apply(g, P({ do: "add", object: { ...peddler, id: "x3" } }), { validateObject: () => undefined }).game);
});

test("split-group: Appendix A, the goblins", () => {
  let g = gameOf();
  g = ok(g, P({ do: "split-group", group: "goblins", new: "goblins-2", entries: [{ name: "Goblin", n: 2 }], away: true })).game;
  g = ok(g, P({ do: "kill", target: "goblins" })).game;
  const dead = objectOf(g, "goblins"), fled = objectOf(g, "goblins-2");
  assert.deepEqual([dead.alive, dead.parent, dead.creatures], [false, "guard", [{ name: "Goblin", count: 2 }, { name: "Chief" }]]);
  assert.deepEqual([fled.alive, "parent" in fled, fled.creatures, fled.name, "from" in fled], [undefined, false, [{ name: "Goblin", count: 2 }], "Goblins", false]);
  assert.deepEqual(atLarge(g.world).map((o) => o.id), ["goblins-2"]);
  g = ok(g, P({ do: "place", object: "goblins-2", parent: "beyond" })).game;
  assert.equal(objectOf(g, "goblins-2").parent, "beyond");
  // errors
  const split = (entries, extra = {}) => P({ do: "split-group", group: "goblins", new: "g3", entries, ...extra });
  const h = gameOf();
  bad(h, split([{ name: "Goblin", n: 5 }]), "field");
  bad(h, split([{ name: "Orc", n: 1 }]), "field");
  bad(h, split([{ name: "Goblin", n: 1 }, { name: "Goblin", n: 1 }]), "field");
  bad(h, split([{ name: "Goblin", n: 4 }, { name: "Chief", n: 1 }]), "precondition");
  bad(h, split([{ name: "Goblin", n: 1 }], { new: "ogre" }), "exists");
  bad(h, P({ do: "split-group", group: "ann", new: "g3", entries: [{ name: "x", n: 1 }] }), "wrong-type");
  bad(h, split([{ name: "Goblin", n: 0 }]), "field");
  // a whole entry leaves: the group keeps the rest, the entry goes
  const r = ok(h, split([{ name: "Chief", n: 1 }])).game;
  assert.deepEqual(objectOf(r, "goblins").creatures, [{ name: "Goblin", count: 4 }]);
  assert.deepEqual(objectOf(r, "g3").parent, "guard");
  // a loot is split likewise, and what sits in a group stays
  const l = ok(h, P({ do: "split-group", group: "hoard", new: "hoard-2", entries: [{ name: "Cup", n: 1 }, { name: "Plate", n: 2 }] })).game;
  assert.deepEqual(objectOf(l, "hoard").items, [{ name: "Cup", quantity: 1 }]);
  assert.deepEqual(objectOf(l, "hoard-2").items, [{ name: "Cup", quantity: 1 }, { name: "Plate", quantity: 2 }]);
  assert.equal(objectOf(l, "hoard-2").coins, undefined, "the coins stay with the group");
  // an instance of a template: both then say their creatures themselves
  let t = ok(h, P({ do: "encounter", table: "omens", entry: 0, add: "wolves-1" })).game;
  t = ok(t, P({ do: "split-group", group: "wolves-1", new: "wolves-2", entries: [{ name: "Wolf", n: 1 }] })).game;
  assert.deepEqual([objectOf(t, "wolves-1").from, objectOf(t, "wolves-1").creatures[0].count, objectOf(t, "wolves-2").creatures[0].count, "from" in objectOf(t, "wolves-2")], ["wolf-t", 2, 1, false]);
});

test("encounter: sequence tables, templates, mobs that are not templates", () => {
  let g = gameOf();
  bad(g, P({ do: "encounter", table: "omens", entry: 0 }), "field");
  bad(g, P({ do: "encounter", table: "omens", entry: 1, add: "w" }), "field");
  bad(g, P({ do: "encounter", table: "omens", entry: 9, add: "w" }), "field");
  bad(g, P({ do: "encounter", table: "omens", entry: 0, add: "ogre" }), "exists");
  bad(g, P({ do: "encounter", table: "ann", entry: 0 }), "wrong-type");
  g = ok(g, P({ do: "encounter", table: "omens", entry: 0, add: "wolves-1" })).game;
  assert.deepEqual(objectOf(g, "omens").used, [0]);
  assert.deepEqual(objectOf(g, "wolves-1"), { id: "wolves-1", type: "mob", from: "wolf-t", parent: "guard" });
  g = ok(g, { do: "encounter", party: "scouts", table: "omens", entry: 1 }).game;
  g = ok(g, { do: "encounter", party: "scouts", table: "omens", entry: 2, parent: "beyond" }).game;
  assert.deepEqual(objectOf(g, "omens").used, [0, 1, 2]);
  assert.equal(objectOf(g, "ogre").parent, "beyond", "a mob that is not a template is placed");
  g = ok(g, P({ do: "encounter", table: "omens-roll", entry: 0 })).game;
  assert.equal(objectOf(g, "omens-roll").used, undefined, "in roll mode nothing changes in the table");
});

test("knowledge: find, see, give", () => {
  let g = gameOf();
  g = ok(g, P({ do: "find", target: "hidden-chest" })).game;
  g = ok(g, P({ do: "find", target: "secret", side: "b" })).game;
  g = ok(g, P({ do: "see", target: "note" })).game;
  g = ok(g, P({ do: "see", target: "guard" })).game;
  g = ok(g, P({ do: "give", document: "letter" })).game;
  const p = g.parties[0];
  assert.deepEqual([p.found, p.seen, p.given], [["hidden-chest", "secret:b"], ["note", "guard", "letter-clue"], ["letter"]]);
  assert.deepEqual(g.parties[1].found, [], "what one party found, the other has not");
  bad(g, P({ do: "find", target: "guard" }), "wrong-type");
  bad(g, P({ do: "find", target: "secret" }), "wrong-type");
  bad(g, P({ do: "find", target: "pit", side: "a" }), "wrong-type");
  bad(g, P({ do: "see", target: "ann" }), "wrong-type");
  bad(g, P({ do: "give", document: "note" }), "wrong-type");
  bad(g, P({ do: "wait", minutes: 0 }), "field");
  bad(g, P({ do: "wait", minutes: 1, extra: 1 }), "field");
  bad(g, { do: "wait", minutes: 1 }, "field");
  bad(g, { do: "teleport", party: "company" }, "action");
  assert.equal(gameOf().applied, 2);
});

test("go without travel, the time of day and night", () => {
  let g = gameOf(START, world(hall().objects.slice(1), { info: { day: { dawn: "05:00", dusk: "20:00" } } }));
  assert.deepEqual(dayOf(g.world), { dawn: "05:00", dusk: "20:00", dawnMinutes: 300, duskMinutes: 1200 });
  g = ok(g, P({ do: "go", to: "beyond", minutes: 90.5 })).game;
  const p = g.parties[0];
  assert.deepEqual([p.place, p.clock, p.visited], ["beyond", 90.5, ["guard", "beyond"]]);
  bad(g, P({ do: "go", to: "group" }), "field");
  bad(g, P({ do: "go", to: "shell" }), "field");
  bad(g, P({ do: "go", to: "door" }), "wrong-type");
  bad(g, P({ do: "go", to: "beyond", minutes: 1, travel: TRAVEL }), "field");
  bad(g, P({ do: "go", to: "beyond", rolls: [] }), "field");
  assert.equal(timeOfDay(g, "company"), 300 + 90.5);
  // 15 hours after dawn it is dusk
  const r = ok(g, P({ do: "wait", minutes: 15 * 60 - 90.5 }));
  assert.equal(r.follows.night, true);
  assert.equal(r.follows.nightChanged, true);
  assert.equal(isNight(g, "company"), false);
  assert.equal(isNight(r.game, "scouts"), false, "each party has its own clock");
  assert.equal(replay(hall(), playOf(hall(), [], { start: "21:00" })).start, "21:00");
});

test("journey and go with travel: the example of PLAY.md §8.2", () => {
  const w = trip(), log = [{ do: "form", party: "p", characters: ["aria"], place: "ash" }];
  const g0 = replay(w, playOf(w, log, { characters: CHARACTERS }));
  assert.equal(g0.error, undefined);
  // ash to the middle of the road: one open cell, 2 hours, half a roll's worth
  const j1 = journey(g0, { party: "p", to: "road", travel: TRAVEL });
  assert.deepEqual([j1.hours, j1.minutes, j1.leftover, j1.rolls], [2, 120, 0.5, []]);
  const g1 = ok(g0, { do: "go", party: "p", to: "road", travel: TRAVEL }).game;
  assert.deepEqual([g1.parties[0].clock, g1.parties[0].leftover], [120, 0.5]);
  assert.deepEqual(g1.parties[0].visited, ["ash", "road"]);
  // road to the end: a road cell (+0.5: one roll), the forest cell (4 hours: two rolls), the grass
  const j2 = journey(g1, { party: "p", to: "end", travel: TRAVEL });
  assert.deepEqual(j2.rolls.map((r) => [r.table, r.chance, r.die]), [["t-road", { on: 1, of: 6 }, 6], ["t-forest", null, 6], ["t-forest", null, 6]]);
  assert.deepEqual([j2.hours, j2.leftover], [8, 0]);
  assert.equal(j2.route.cells.length, 4);
  const go = (rolls, extra = {}) => ({ do: "go", party: "p", to: "end", travel: TRAVEL, rolls, ...extra });
  const rolls = [{ table: "t-road", chance: 1, die: 4 }, { table: "t-forest", die: 2 }, { table: "t-forest", die: 5 }];
  const r = ok(g1, go(rolls));
  assert.deepEqual([r.game.parties[0].clock, r.game.parties[0].place, r.follows.clock], [120 + 480, "end", 600]);
  assert.deepEqual(r.follows.encounters.map((e) => [e.table, e.index, e.text, e.mob]), [["t-road", 0, "a cart", undefined], ["t-forest", 0, "wolves", "wolf-t"], ["t-forest", 1, "birdsong", undefined]]);
  assert.deepEqual(r.game.parties[0].visited, ["ash", "road", "forest", "end"], "the places the route passes through, in order");
  // the host then writes the encounter that came
  const e = ok(r.game, { do: "encounter", party: "p", table: "t-forest", entry: 0, add: "wolves-1" }).game;
  assert.equal(objectOf(e, "wolves-1").parent, "end");
  // the chance fails: no die
  assert.equal(ok(g1, go([{ table: "t-road", chance: 2 }, rolls[1], rolls[2]])).follows.encounters.length, 2, "only the forest rolls brought anything");
  // determinism, and every mismatch is an error
  assert.equal(JSON.stringify(r.game), JSON.stringify(ok(g1, go(rolls)).game));
  const rb = (list) => bad(g1, go(list), "rolls");
  rb([]);
  rb([...rolls, rolls[2]]);
  rb([rolls[0], rolls[1]]);
  rb([{ table: "t-forest", chance: 1, die: 1 }, rolls[1], rolls[2]]);
  rb([{ table: "t-road", die: 4 }, rolls[1], rolls[2]]);
  rb([{ table: "t-road", chance: 7, die: 4 }, rolls[1], rolls[2]]);
  rb([{ table: "t-road", chance: 1 }, rolls[1], rolls[2]]);
  rb([{ table: "t-road", chance: 2, die: 4 }, rolls[1], rolls[2]]);
  rb([rolls[0], { table: "t-forest", die: 7 }, rolls[2]]);
  rb([rolls[0], { table: "t-forest", chance: 1, die: 1 }, rolls[2]]);
  bad(g1, go(undefined, { travel: { ...TRAVEL, day: 25 } }), "field");
  bad(g1, go(undefined, { travel: { pace: { size: 24, unit: "mi" } } }), "field");
  bad(g0, { do: "go", party: "p", to: "end", travel: { ...TRAVEL, pace: { size: 24, unit: "parsec" } } }, "no-route");
  assert.equal(journey(g1, { party: "nobody", to: "end", travel: TRAVEL }).error.code, "party");
  assert.equal(journey(g1, { party: "p", to: "group", travel: TRAVEL }).error.code, "field");
});

test("sequence-mode tables on a journey: the next entry not used, by this journey too", () => {
  const w = trip();
  w.objects.find((o) => o.id === "t-forest").mode = "sequence";
  delete w.objects.find((o) => o.id === "t-forest").die;
  w.objects.find((o) => o.id === "t-forest").entries = [{ text: "one" }, { text: "two" }, { text: "three" }];
  w.objects.find((o) => o.id === "t-forest").used = [0];
  const g = replay(w, playOf(w, [{ do: "form", party: "p", characters: ["aria"], place: "road" }], { characters: CHARACTERS }));
  const j = journey(g, { party: "p", to: "end", travel: TRAVEL });
  assert.deepEqual(j.rolls.filter((r) => r.table === "t-forest").map((r) => r.die), [null, null]);
  const rolls = j.rolls.map((r) => ({ table: r.table, ...(r.chance ? { chance: 1 } : {}) }));
  const r = ok(g, { do: "go", party: "p", to: "end", travel: TRAVEL, rolls });
  assert.deepEqual(r.follows.encounters.filter((e) => e.table === "t-forest").map((e) => e.index), [1, 2]);
});

test("old state converted into a log, replayed, gives the same game (SPEC Appendix A as it was)", () => {
  const state = {
    visited: ["bf-cave-mouth", "bf-cave-pool"], night: true,
    flags: { "bf-pool-trap:found": true, "bf-pool-trap:done": true, "bf-pool-trap:disarmed": true, "bf-dig-goblins:done": true, "bf-goblin-pay:done": true,
      "bf-p-inn-bryn:open": true, "bf-p-inn-door:open": false, "bf-shrine-niche:lit": true, "bf-w-hall-lamps:lit": false, "bf-p-cave-mouth:a:found": true,
      "bf-husk-token:done": true, "bf-market-day:done": true, "gone:found": true, "bf-w-brazier:shown": true, leftover: 0.3, "bf-bats:seq:2": true },
  };
  const { play, left, game } = convertOldState(BF, state, { bytes: BF_BYTES, here: "bf-cave-dig" });
  assert.equal(play.start, "18:00");
  assert.equal(play.world.sha256, BF_PLAY.world.sha256);
  assert.deepEqual(play.log[0], { do: "form", party: "party", characters: ["the-party"], place: "bf-cave-mouth" });
  assert.deepEqual(play.log.slice(1, 3).map((a) => [a.do, a.to, a.minutes]), [["go", "bf-cave-pool", 0], ["go", "bf-cave-dig", 0]]);
  const names = play.log.map((a) => a.do);
  for (const n of ["find", "disarm", "kill", "take", "give", "unlock", "open", "close", "light", "happen"]) assert.ok(names.includes(n), n);
  assert.equal(names.includes("trigger"), false, "done and disarmed is a disarm");
  assert.deepEqual(left.map((l) => l.key).sort(), ["bf-bats:seq:2", "bf-w-brazier:shown", "bf-w-hall-lamps:lit", "gone:found", "leftover"].sort());
  const again = replay(BF, play, { sha256: worldHash(BF_BYTES) });
  assert.equal(again.error, undefined);
  assert.equal(JSON.stringify(again), JSON.stringify({ ...game }).replace('"hashChecked":false', '"hashChecked":true'));
  const o = (id) => objectOf(again, id);
  assert.deepEqual([o("bf-pool-trap").armed, o("bf-dig-goblins").alive, o("bf-goblin-pay").taken, o("bf-p-inn-bryn").closure, o("bf-p-inn-door").closure], [false, false, true, "open", "closed"]);
  assert.deepEqual(again.parties[0].found, ["bf-pool-trap", "bf-p-cave-mouth:a"]);
  assert.deepEqual(again.parties[0].given, ["bf-husk-token"]);
  assert.equal(again.parties[0].place, "bf-cave-dig");
  assert.equal(isNight(again, "party"), true);
  const bare = convertOldState(BF, state, { here: "bf-cave-dig" });
  assert.equal("sha256" in bare.play.world, false, "no bytes, no hash: the host adds it");
  assert.deepEqual(bare.play.log, play.log);
});

test("the player view: nothing PLAY.md §9 forbids, one view per party", () => {
  let g = gameOf();
  const sees = (party, id) => view(g, party).world.objects.some((o) => o.id === id);
  const text = (party) => JSON.stringify(view(g, party));
  g = ok(g, P({ do: "add", object: { id: "dm-thing", type: "fixture", parent: "guard", visibility: "dm-only", name: "Zq dm secret" } })).game;
  g = ok(g, P({ do: "add", object: { id: "hid-npc", type: "fixture", parent: "hidden-chest", name: "Zq hidden npc" } })).game;
  // the guard room only: what is in it, and what is not
  assert.ok(sees("company", "ann") && sees("company", "ogre") && sees("company", "note"));
  assert.ok(!sees("company", "pit") && !sees("company", "hidden-chest") && !sees("company", "dm-thing"), "no hidden, no dm-only, no trap not found");
  assert.ok(!sees("company", "goblins-nowhere"));
  assert.ok(!text("company").includes("Zq"), "neither a dm-only object's name nor what sits in a hidden thing");
  assert.ok(!sees("company", "secret"), "a passage with no side it can see");
  assert.ok(!sees("company", "wolf-t") && !sees("company", "omens"), "templates and tables never");
  assert.ok(!text("company").includes("notes") && !text("company").includes("Perception"));
  // a party that has not been in the room does not see its things
  assert.ok(!sees("scouts", "ann") && sees("scouts", "hoard"));
  // finding is per party
  g = ok(g, { do: "find", party: "scouts", target: "pit" }).game;
  g = ok(g, { do: "find", party: "scouts", target: "hidden-chest" }).game;
  assert.ok(sees("scouts", "pit") && sees("scouts", "hidden-chest"));
  assert.ok(!sees("company", "pit"));
  const pit = view(g, "scouts").world.objects.find((o) => o.id === "pit");
  assert.deepEqual(Object.keys(pit).sort(), ["id", "parent", "type"], "a trap's detect, effect, save and the rest do not go out");
  // a document's text only when given, a clue under it only when seen or in plain view
  assert.equal(view(g, "company").world.objects.find((o) => o.id === "letter").text, undefined);
  g = ok(g, P({ do: "give", document: "letter" })).game;
  assert.equal(view(g, "company").world.objects.find((o) => o.id === "letter").text, "Dear Ann");
  // a mob or an npc with no parent, and what sits in it, are not shown
  g = ok(g, P({ do: "remove", object: "ogre" })).game;
  g = ok(g, P({ do: "remove", object: "ann" })).game;
  assert.ok(!sees("company", "ogre") && !sees("company", "ann") && !sees("company", "ogre-purse"));
  // how things are now
  g = ok(g, P({ do: "kill", target: "goblins" })).game;
  g = ok(g, P({ do: "take", loot: "coffer" })).game;
  g = ok(g, P({ do: "open", passage: "door" })).game;
  g = ok(g, P({ do: "lock", passage: "locked-door" === "x" ? "door" : "locked-door" })).game;
  const v = view(g, "company");
  assert.equal(v.world.objects.find((o) => o.id === "goblins").alive, false);
  assert.equal(v.world.objects.find((o) => o.id === "coffer").taken, true);
  assert.deepEqual(v.world.objects.find((o) => o.id === "coffer").items.map((i) => i.name), ["Gem", "Rope"]);
  assert.equal(v.world.objects.find((o) => o.id === "door").closure, "open");
  assert.equal(v.world.objects.find((o) => o.id === "locked-door").b, "locked-door-b", "a place not visited is a stand-in");
  assert.deepEqual([v.here, v.visited, v.party], ["guard", ["guard"], "company"]);
  // the same bytes for the same game, whatever the renaming, and the game is not changed
  assert.equal(JSON.stringify(view(deepFreeze(clone(g)), "company")), JSON.stringify(v));
  const opaque = view(g, "company", { rename: (id) => `x-${id}` });
  assert.ok(opaque.world.objects.every((o) => o.type === "location" && o.unknown ? true : o.id.startsWith("x-") || /-[ab](-\d+)?$/.test(o.id)));
});

test("the player view: a hidden side is shown once found from that end, or revealed by an event that happened", () => {
  let g = gameOf([...START, { do: "go", party: "company", to: "cellar" }]);
  const ends = (party) => view(g, party).world.objects.find((o) => o.id === "secret");
  assert.equal(ends("company"), undefined);
  g = ok(g, P({ do: "find", target: "secret", side: "a" })).game;
  assert.equal(ends("company").a, "cellar");
  const h = ok(gameOf([...START, { do: "go", party: "company", to: "cellar" }]), P({ do: "happen", event: "alarm" })).game;
  assert.ok(view(h, "company").world.objects.some((o) => o.id === "secret"), "revealed by the event for everyone");
});

test("lightOf: the example of PLAY.md §8.4, per party, with the lights a party carries", () => {
  const row = (r) => r.cells.filter((c) => c.y === 0).map((c) => c.light);
  const closed = ["bright", "bright", "bright", "bright", ...Array(6).fill("dark")];
  let g = gameOf();
  assert.deepEqual(row(lightOf(g, "company")), closed);
  g = ok(g, P({ do: "open", passage: "door" })).game;
  assert.deepEqual(row(lightOf(g, "company")), ["bright", "bright", "bright", "bright", "bright", "dim", "dim", "dim", "dim", "dark"]);
  assert.deepEqual(row(lightOf(g, "scouts")), row(lightOf(g, "company")), "one plan, the same map");
  g = ok(g, P({ do: "put-out", source: "brazier" })).game;
  assert.deepEqual(row(lightOf(g, "company")), Array(10).fill("dark"));
  // a torch carried by the party in the passage lights it, at its middle cell
  const lit = lightOf(g, "scouts", [{ source: "torch" }]);
  assert.ok(row(lit).some((l) => l === "bright") && lit.sources.length === 1);
  assert.deepEqual(row(lightOf(g, "scouts", [])), Array(10).fill("dark"));
  // taken loot does not burn; a loot torch that is lit does
  g = ok(g, P({ do: "light", source: "torch" })).game;
  assert.ok(row(lightOf(g, "company")).includes("bright"));
  g = ok(g, P({ do: "take", loot: "torch" })).game;
  assert.deepEqual(row(lightOf(g, "company")), Array(10).fill("dark"));
  // the world as prepared, with no party
  assert.deepEqual(row(lightOf(hall(), null)), closed);
});

test("daylight follows each party's own clock", () => {
  const w = world([room("out", 0, 0, "..", { light: "daylight", bounded: true }), room("other", 2, 0, "..", { bounded: true })]);
  let g = replay(w, playOf(w, [{ do: "form", party: "a", characters: ["aria"], place: "out" }, { do: "form", party: "b", characters: ["bram"], place: "out" }], { characters: CHARACTERS }));
  g = ok(g, { do: "wait", party: "b", minutes: 13 * 60 }).game;
  const l = (p) => lightOf(g, p).cells.find((c) => c.x === 0).light;
  assert.deepEqual([l("a"), l("b")], ["bright", "dark"]);
  assert.equal(lightOf(g, null).cells.find((c) => c.x === 0).light, null, "without a party it is unstated");
});

test("a world before 0.4 keeps its doors open and its places bounded in the copy", () => {
  const w = hall();
  w.version = "0.3";
  w.objects.find((o) => o.id === "door").nature = "door";
  w.objects.find((o) => o.id === "m").bounded = false;
  const g = gameOf(START, w);
  assert.equal(g.world.version, "0.19");
  assert.equal(objectOf(g, "door").closure, "open");
  assert.equal(objectOf(g, "locked-door").closure, "locked");
  assert.equal(objectOf(g, "m").bounded, true);
  assert.equal(w.objects.find((o) => o.id === "door").closure, undefined, "the world as prepared is untouched");
  assert.equal(readWorld(g.world).exits("guard").find((e) => e.passage.id === "door").passage.closure, "open");
});

test("review: a taken hidden loot does not reveal itself to another party; away on a loot; hidden passages; openings; add checks; seen clues", () => {
  let g = gameOf();
  g = ok(g, { do: "go", party: "scouts", to: "beyond", minutes: 0 }).game;
  g = ok(g, { do: "take", party: "scouts", loot: "hidden-chest" }).game;
  const has = (p, id) => view(g, p).world.objects.some((o) => o.id === id);
  g = ok(g, { do: "find", party: "company", target: "pit" }).game;
  g = ok(g, P({ do: "go", to: "beyond", minutes: 0 })).game;
  assert.equal(has("company", "hidden-chest"), false, "taken by scouts, not found by company");
  assert.equal(JSON.stringify(view(g, "company")).includes("Ruby"), false);
  g = ok(g, P({ do: "find", target: "hidden-chest" })).game;
  assert.equal(has("company", "hidden-chest"), true);
  // loot carried by a defeated mob shows when it is not hidden
  assert.equal(has("company", "ogre-purse"), false, "what a living mob carries is not sent");
  g = ok(g, P({ do: "kill", target: "ogre" })).game;
  assert.equal(has("company", "ogre-purse"), true, "what a defeated mob carried shows when it is not hidden");
  // away on a loot
  bad(gameOf(), P({ do: "split-group", group: "hoard", new: "h2", entries: [{ name: "Cup", n: 1 }], away: true }), "precondition");
  // a passage that is itself hidden is found without a side
  const w = hall();
  w.objects.find((o) => o.id === "door").visibility = "hidden";
  let h = gameOf(START, w);
  assert.equal(view(h, "company").world.objects.some((o) => o.id === "door"), false);
  h = ok(h, P({ do: "find", target: "door" })).game;
  assert.equal(h.parties[0].found.includes("door"), true);
  assert.equal(view(h, "company").world.objects.some((o) => o.id === "door"), true);
  bad(gameOf(), P({ do: "find", target: "door" }), "wrong-type");
  // an opening is neither closed nor locked
  const o = hall();
  o.objects.find((x) => x.id === "door").nature = "opening";
  bad(gameOf(START, o), P({ do: "close", passage: "door" }), "precondition");
  bad(gameOf(START, o), P({ do: "lock", passage: "door" }), "precondition");
  // add: structure checked without validateObject
  const base = gameOf();
  for (const object of [{ id: "m1", type: "mob", parent: "guard" }, { id: "m2", type: "mob", parent: "guard", creatures: [] }, { id: "c1", type: "clue", parent: "guard" },
    { id: "t1", type: "encounter-table", parent: "guard", entries: [{ text: "x" }] }, { id: "n1", type: "npc", parent: "guard", name: 5 }, { id: "n2", type: "npc", parent: "guard", attitude: "cross" }, { id: "Bad Id", type: "npc" }])
    bad(base, P({ do: "add", object }), "object");
  ok(base, P({ do: "add", object: { id: "m3", type: "mob", parent: "guard", creatures: [{ name: "Rat" }] } }));
  // a hidden clue in `seen` is shown
  const c = hall();
  c.objects.find((x) => x.id === "note").visibility = "hidden";
  let k = gameOf(START, c);
  assert.equal(view(k, "company").world.objects.some((x) => x.id === "note"), false);
  k = ok(k, P({ do: "see", target: "note" })).game;
  assert.equal(view(k, "company").world.objects.some((x) => x.id === "note"), true);
});

test("party changes: add-character with a party, remove-character, knock-out, wake, defeated", () => {
  let g = gameOf();
  // add-character with party
  g = ok(g, P({ do: "find", target: "pit" })).game;
  g = ok(g, { do: "add-character", party: "company", character: "dara", name: "Dara" }).game;
  g = ok(g, { do: "add-character", party: "scouts", character: "eli", name: "Eli" }).game;
  assert.deepEqual(g.parties.map((p) => p.characters), [["aria", "bram", "dara"], ["cole", "eli"]]);
  assert.deepEqual(g.parties[0].found, ["pit"], "it has what the party knows");
  bad(g, { do: "add-character", party: "nobody", character: "fay", name: "Fay" }, "party");
  bad(g, { do: "add-character", party: "company", character: "dara", name: "Dara" }, "exists");
  bad(g, { do: "set-characteristics", party: "company", character: "dara", set: {} }, "field");
  bad(g, { do: "add-character", party: 5, character: "fay", name: "Fay" }, "field");
  // remove-character
  bad(g, { do: "remove-character", party: "company", character: "dara" }, "field");
  bad(g, { do: "remove-character", character: "nobody" }, "unknown-id");
  g = ok(g, { do: "remove-character", character: "dara" }).game;
  assert.deepEqual([g.parties[0].characters, g.left, g.characters.some((c) => c.id === "dara")], [["aria", "bram"], ["dara"], false]);
  bad(g, { do: "remove-character", character: "dara" }, "unknown-id");
  bad(g, { do: "add-character", character: "dara", name: "Dara" }, "exists");
  bad(g, { do: "add-character", party: "company", character: "dara", name: "Dara" }, "exists");
  bad(g, { do: "set-characteristics", character: "dara", set: { pace: { size: 1, unit: "mi" } } }, "unknown-id");
  bad(g, { do: "form", party: "late", characters: ["dara"], place: "guard" }, "unknown-id");
  bad(g, P({ do: "split", new: "half", characters: ["dara"] }), "precondition");
  bad(g, { do: "form", party: "dara", characters: ["cole"], place: "guard" }, "exists");
  // the last character: the party ends, its id is never reused
  g = ok(g, { do: "remove-character", character: "cole" }).game;
  g = ok(g, { do: "remove-character", character: "eli" }).game;
  assert.deepEqual([g.parties.map((p) => p.id), g.ended, g.left], [["company"], ["scouts"], ["dara", "cole", "eli"]]);
  bad(g, { do: "wait", party: "scouts", minutes: 1 }, "party");
  bad(g, { do: "add-character", party: "scouts", character: "fay", name: "Fay" }, "party");
  bad(g, { do: "form", party: "scouts", characters: ["aria"], place: "guard" }, "exists");
  assert.throws(() => view(g, "scouts"), TypeError, "a party that ended has no view");
  // the order replays the same
  const w = hall(), log = [...START, { do: "add-character", party: "company", character: "dara", name: "Dara" }, { do: "remove-character", character: "dara" }];
  assert.equal(JSON.stringify(replay(w, playOf(w, log, { characters: CHARACTERS }))), JSON.stringify(replay(clone(w), playOf(w, log, { characters: CHARACTERS }))));
  // knock-out and wake: like kill and revive
  let k = gameOf();
  k = ok(k, P({ do: "knock-out", target: "ogre" })).game;
  assert.equal(objectOf(k, "ogre").conscious, false);
  k = ok(k, P({ do: "knock-out", target: "ogre" })).game;
  assert.equal(objectOf(ok(k, P({ do: "wake", target: "ogre" })).game, "ogre").conscious, true);
  assert.equal(objectOf(ok(gameOf(), P({ do: "wake", target: "ogre" })).game, "ogre").conscious, undefined, "already so changes nothing");
  bad(k, P({ do: "knock-out", target: "rock" }), "wrong-type");
  bad(k, P({ do: "wake", target: "nowhere" }), "unknown-id");
  bad(k, P({ do: "knock-out", target: "wolf-t" }), "wrong-type");
  bad(k, { do: "knock-out", target: "ogre" }, "field");
});

test("defeated: dead, unconscious or captured; its loot is reachable, and its state shown", () => {
  assert.deepEqual([{}, { alive: false }, { conscious: false }, { captured: true }, { alive: true, conscious: true, captured: false }].map(defeated), [false, true, true, true, false]);
  assert.equal(defeatedFromPlay, defeated);
  const purse = (g) => view(g, "company").world.objects.find((o) => o.id === "ogre-purse");
  for (const [action, state] of [["knock-out", { conscious: false }], ["capture", { captured: true }], ["kill", { alive: false }]]) {
    let g = gameOf();
    assert.equal(purse(g), undefined, "not before");
    g = ok(g, P({ do: action, target: "ogre" })).game;
    assert.ok(purse(g), `after ${action}`);
    const ogre = view(g, "company").world.objects.find((o) => o.id === "ogre");
    assert.deepEqual(Object.entries(state).every(([k, v]) => ogre[k] === v), true, "its state is shown");
    g = ok(g, P({ do: "revive", target: "ogre" })).game;
    if (action === "kill") assert.equal(purse(g), undefined, "alive again: the purse is out of reach");
  }
  // attitude is shown for a defeated creature only
  let g = ok(gameOf(), P({ do: "set-attitude", target: "ann", attitude: "wary" })).game;
  assert.equal(view(g, "company").world.objects.find((o) => o.id === "ann").attitude, undefined);
  g = ok(g, P({ do: "knock-out", target: "ann" })).game;
  const ann = view(g, "company").world.objects.find((o) => o.id === "ann");
  assert.deepEqual([ann.conscious, ann.attitude], [false, "wary"]);
  // a hidden loot of a knocked-out mob stays hidden until found
  const w = hall();
  w.objects.find((o) => o.id === "ogre-purse").visibility = "hidden";
  let h = ok(gameOf(START, w), P({ do: "knock-out", target: "ogre" })).game;
  assert.equal(view(h, "company").world.objects.some((o) => o.id === "ogre-purse"), false);
  h = ok(h, P({ do: "find", target: "ogre-purse" })).game;
  assert.equal(view(h, "company").world.objects.some((o) => o.id === "ogre-purse"), true);
});

test("a party that ended has no view, given as an id or as an object; a knocked-out npc's clue is not made reachable", () => {
  let g = gameOf();
  const ended = g.parties[1];
  g = ok(g, { do: "remove-character", character: "cole" }).game;
  assert.throws(() => view(g, "scouts"), TypeError);
  assert.throws(() => view(g, ended), TypeError);
  assert.throws(() => lightOf(g, ended), TypeError);
  assert.doesNotThrow(() => view(g, g.parties[0]));
  // only a mob's carried things become reachable by defeat
  const w = hall();
  w.objects.push({ id: "ann-clue", type: "clue", parent: "ann", content: "Ann knows." });
  let h = gameOf(START, w);
  const sees = () => view(h, "company").world.objects.some((o) => o.id === "ann-clue");
  for (const a of ["knock-out", "capture", "kill"]) h = ok(h, P({ do: a, target: "ann" })).game;
  assert.equal(sees(), false, "defeated, but an npc is not a mob");
  h = ok(h, P({ do: "see", target: "ann-clue" })).game;
  assert.equal(sees(), true);
});

test("forget: a party takes back what it knows, only that id, only for itself", () => {
  let g = gameOf([...START, P({ do: "find", target: "hidden-chest" }), P({ do: "find", target: "secret", side: "b" }), P({ do: "find", target: "secret", side: "a" }),
    P({ do: "see", target: "note" }), P({ do: "go", to: "beyond", minutes: 5 }), P({ do: "give", document: "letter" }), P({ do: "take", loot: "hidden-chest" }),
    { do: "find", party: "scouts", target: "hidden-chest" }]);
  assert.deepEqual(g.parties[0].visited, ["guard", "beyond"]);
  // each list
  const f = (a) => ok(g, P({ do: "forget", ...a })).game.parties[0];
  assert.deepEqual(f({ target: "guard" }).visited, ["beyond"]);
  assert.deepEqual(f({ target: "note" }).seen, ["letter-clue"]);
  assert.deepEqual(f({ target: "letter" }).given, []);
  assert.deepEqual(f({ target: "hidden-chest" }).found, ["secret:b", "secret:a"]);
  // a side takes only that side
  assert.deepEqual(f({ target: "secret", side: "b" }).found, ["hidden-chest", "secret:a"]);
  // only that id: a forgotten document keeps its clue, a forgotten place keeps what was found there
  assert.deepEqual(f({ target: "letter" }).seen, ["note", "letter-clue"]);
  assert.deepEqual(f({ target: "guard" }).found, ["hidden-chest", "secret:b", "secret:a"]);
  // never the game's copy, nor another party
  const r = ok(g, P({ do: "forget", target: "hidden-chest" }));
  assert.equal(objectOf(r.game, "hidden-chest").taken, true, "a loot taken stays taken");
  assert.deepEqual(r.game.world.objects, g.world.objects);
  assert.deepEqual(r.game.parties[1].found, ["hidden-chest"]);
  assert.equal(r.game.applied, g.applied + 1);
  // does not apply
  bad(g, P({ do: "forget", target: "beyond" }), "precondition");
  bad(g, P({ do: "forget", target: "rock" }), "precondition");
  bad(g, P({ do: "forget", target: "secret" }), "precondition");
  bad(g, P({ do: "forget", target: "secret", side: "b", note: 1 }), "field");
  bad(g, P({ do: "forget", target: "note", side: "a" }), "wrong-type");
  bad(g, P({ do: "forget", target: "nowhere", side: "a" }), "unknown-id");
  bad(g, P({ do: "forget", target: "hidden-chest", side: "a" }), "wrong-type");
  bad(g, P({ do: "forget", side: "a" }), "field");
  bad(g, P({ do: "forget", target: "secret", side: "c" }), "field");
  bad(g, { do: "forget", target: "note" }, "field");
  // the current place, after a journey: only the other place can go
  g = ok(g, P({ do: "forget", target: "guard" })).game;
  bad(g, P({ do: "forget", target: "beyond" }), "precondition");
  bad(g, P({ do: "forget", target: "guard" }), "precondition");
  assert.ok(ACTION_NAMES.includes("forget"));
});

test("forget: the player view no longer shows a forgotten place or clue", () => {
  let g = gameOf([...START, P({ do: "go", to: "beyond", minutes: 5 }), P({ do: "see", target: "note" }), P({ do: "find", target: "hidden-chest" })]);
  const ids = () => view(g, "company").world.objects.map((o) => o.id);
  assert.ok(ids().includes("note") && ids().includes("guard") && ids().includes("hidden-chest"));
  g = ok(g, P({ do: "forget", target: "note" })).game;
  g = ok(g, P({ do: "forget", target: "hidden-chest" })).game;
  g = ok(g, P({ do: "forget", target: "guard" })).game;
  const v = view(g, "company");
  assert.ok(!ids().includes("note") && !ids().includes("hidden-chest"), "a forgotten clue and a forgotten find do not show");
  assert.deepEqual(v.visited, ["beyond"]);
  assert.equal(v.world.objects.find((o) => o.id === "guard")?.shape, undefined, "a place not visited is a stand-in");
  assert.equal(objectOf(g, "hidden-chest").taken, undefined);
  assert.deepEqual(view(g, "scouts").visited, ["beyond"], "the other party's view is its own");
});

test("a play of 0.1, 0.2 and 0.3 is read", () => {
  const w = clone(BF);
  for (const v of ["0.1", "0.2", "0.3"]) assert.equal(replay(w, { ...clone(BF_PLAY), play: v }).error, undefined, v);
});

test("convertOldState: `shown` of a clue or a location is seen, every other one is left", () => {
  const w = hall();
  const state = { visited: ["guard"], flags: { "note:shown": true, "beyond:shown": true, "letter-clue:shown": false, "rock:shown": true, "ann:shown": false, "nowhere:shown": true } };
  const { play, left, game } = convertOldState(w, state, { sha256: ZERO, here: "guard" });
  assert.deepEqual(play.log.filter((a) => a.do === "see").map((a) => a.target).sort(), ["beyond", "note"]);
  assert.deepEqual(game.parties[0].seen.slice().sort(), ["beyond", "note"]);
  const by = Object.fromEntries(left.map((l) => [l.key, l.reason]));
  assert.deepEqual(Object.keys(by).sort(), ["ann:shown", "letter-clue:shown", "nowhere:shown", "rock:shown"]);
  assert.match(by["rock:shown"], /only a clue or a location.*type fixture/);
  assert.match(by["letter-clue:shown"], /only `true` is converted/);
  assert.match(by["ann:shown"], /only `true` is converted/);
  assert.match(by["nowhere:shown"], /not in the world/);
  assert.equal(replay(w, play).error, undefined);
});

test("moveLog: a log moved to an edited copy of Brackenford leaves out what no longer applies", () => {
  const edited = clone(BF);
  edited.objects = edited.objects.filter((o) => o.id !== "bf-dig-goblins");
  edited.world.title = BF.world.title;
  const bytes = JSON.stringify(edited);
  const play = deepFreeze(clone(BF_PLAY)), w = deepFreeze(edited);
  const r = moveLog(play, w, { bytes });
  assert.equal(r.error, undefined);
  assert.deepEqual(r.dropped.map((d) => d.index), [5, 6, 7, 13], "the goblins' actions, and the placing of the one that split from them");
  assert.deepEqual(r.dropped.map((d) => d.code), ["unknown-id", "unknown-id", "unknown-id", "unknown-id"]);
  assert.deepEqual(r.dropped.map((d) => d.action.do), ["set-attitude", "split-group", "kill", "place"]);
  assert.ok(r.dropped.every((d) => typeof d.message === "string" && d.message !== ""));
  assert.deepEqual(r.play.world, { title: BF.world.title, version: edited.version, sha256: worldHash(bytes) });
  assert.equal(r.play.play, PLAY_VERSION);
  assert.deepEqual(r.play.characters, BF_PLAY.characters);
  assert.equal(r.play.log.length, BF_PLAY.log.length - 4);
  assert.deepEqual(r.play.log, BF_PLAY.log.filter((_, i) => ![5, 6, 7, 13].includes(i)));
  const g = replay(edited, r.play, { sha256: worldHash(bytes) });
  assert.equal(g.error, undefined, "the moved play replays");
  assert.equal(g.applied, r.play.log.length);
  assert.notEqual(r.play, play);
  assert.deepEqual(play, BF_PLAY, "the input is never changed");
});

test("moveLog: the title is refused unless the GM asks, a hash is needed, start and characters are carried", () => {
  const renamed = clone(BF);
  renamed.world.title = "Brackenford, revised";
  const sha256 = worldHash(JSON.stringify(renamed));
  const refused = moveLog(BF_PLAY, renamed, { sha256 });
  assert.equal(refused.play, null);
  assert.equal(refused.error.code, "world");
  assert.deepEqual(refused.dropped, []);
  const allowed = moveLog(BF_PLAY, renamed, { sha256, allowTitleChange: true });
  assert.equal(allowed.error, undefined);
  assert.deepEqual(allowed.dropped, []);
  assert.equal(allowed.play.world.title, "Brackenford, revised");
  assert.deepEqual(allowed.play.log, BF_PLAY.log);
  assert.equal(moveLog(BF_PLAY, renamed, { allowTitleChange: true }).error.code, "world", "the new header names a hash");
  assert.equal(moveLog({ ...BF_PLAY, play: "1.0" }, BF, { sha256 }).error.code, "format");
  assert.equal(moveLog({ ...BF_PLAY, play: "0.5" }, BF, { sha256 }).error.code, "format", "a higher minor is not moved: its unknown actions would be dropped");
  assert.equal(moveLog({ ...BF_PLAY, play: "0.1" }, BF, { sha256 }).error, undefined);
  assert.equal(moveLog({ ...BF_PLAY, start: "late" }, BF, { sha256 }).error.code, "format");
  assert.equal(moveLog({}, BF, { sha256 }).error.code, "format");
  // `start` and `characters` come along; a character that cannot be added is reported, with no index
  const w = hall(), p = playOf(w, [...START, { do: "wait", party: "company", minutes: 10 }], { start: "20:00", characters: [...CHARACTERS, { id: "aria", name: "clash" }, { id: "dup", name: "Dup" }, { id: "dup", name: "Dup" }] });
  const m = moveLog(p, w, { sha256: ZERO });
  assert.equal(m.play.start, "20:00");
  assert.deepEqual(m.play.characters.map((c) => c.id), ["aria", "bram", "cole", "dup"]);
  assert.deepEqual(m.dropped.map((d) => [d.index, d.action.id, d.code]), [[null, "aria", "exists"], [null, "dup", "exists"]]);
  assert.deepEqual(m.play.log, p.log);
  const { characters: _gone, ...noChars } = p;
  const none = moveLog(noChars, w, { sha256: ZERO });
  assert.equal("characters" in none.play, false);
});

test("a character who left comes back under a new id, never the old one", () => {
  let g = gameOf();
  g = ok(g, { do: "remove-character", character: "cole" }).game;
  bad(g, { do: "add-character", character: "cole", name: "Cole" }, "exists");
  g = ok(g, { do: "add-character", character: "cole-2", name: "Cole", party: "company" }).game;
  assert.deepEqual(g.parties[0].characters, ["aria", "bram", "cole-2"]);
});
