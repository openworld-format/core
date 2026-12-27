// Running the reactions of the crypt (PLAY.md §6.6): chains, checks, branches, the npc's `may`
import test from "node:test";
import assert from "node:assert/strict";
import { apply, start, next, replay } from "../src/play.js";
import { crypt, stateOf, CRYPT, CREW } from "./crypt-world.js";

const act = (g, a) => { const r = apply(g, { party: "crew", ...a }); assert.ok(!r.error, r.error?.reason); return r.game; };
/** runs a chain to its end, answering each ask from `answers` in order; collects what it writes */
function run(first, answers = []) {
  const out = { writes: [], shows: [], voids: [], asks: [] };
  let r = first;
  for (let guard = 0; guard < 50; guard++) {
    assert.ok(!r.error, r.error?.reason);
    if (r.done) return { ...out, game: r.state.game };
    if (r.ask) { out.asks.push(r.ask); r = next(JSON.parse(JSON.stringify(r.state)), answers.shift()); continue; }
    if (r.void) out.voids.push(r.void); else { out.writes.push(...r.write); out.shows.push(...r.shows); }
    r = next(r.state);
  }
  throw new Error("a chain that does not end");
}
const writes = (o) => o.writes.map((a) => `${a.do}:${a.event ?? a.trap ?? a.passage ?? a.target ?? a.loot ?? a.to}`);

test("entering the hall for the first time: the event happens once", () => {
  const form = { do: "form", party: "crew", characters: ["ada", "bo"], place: "hall" };
  const g = crypt([form]);
  const o = run(start(g, { action: form }, { chain: "c1" }));
  assert.deepEqual(writes(o), ["happen:crypt-groan"]);
  assert.deepEqual(o.writes[0].cause, { chain: "c1", by: "event:crypt-groan" });
  assert.deepEqual(o.shows, ["*Somewhere below, stone grinds against stone, once, and stops.*"]);
  // the log with what it wrote replays: a replay runs no reaction and reads no cause
  const played = replay(CRYPT, { format: "openworld-play", play: "0.4", world: { title: CRYPT.world.title, version: "0.19", sha256: "0".repeat(64) }, characters: CREW, log: [form, ...o.writes] });
  assert.equal(played.error, undefined);
  assert.equal(stateOf(played, "crypt-groan").happened, true);
  // when it has happened already (repeat once), it does not run again
  assert.deepEqual(run(start(o.game, { action: form })).writes, []);
});

test("pulling the lever with the needle armed: unlocks, triggers the trap, which asks its save; a chain paused on a check resumes from JSON", () => {
  let g = crypt();
  g = act(g, { do: "find", target: "lever-needle" }); // a search of the hall found it
  const first = start(g, { choice: { party: "crew", object: "lever", action: "Pull the lever" } }, { chain: "pull" });
  assert.deepEqual(first.ask, { check: { skill: "Strength", dc: 12 }, party: "crew", by: "fixture:lever:Pull the lever" });
  const saved = JSON.stringify(first.state); // the host keeps it and comes back later
  const r1 = next(JSON.parse(saved), true);
  assert.deepEqual(r1.write.map((a) => `${a.do}:${a.passage ?? a.trap}`), ["unlock:vault-door", "trigger:lever-needle"]);
  assert.ok(r1.write.every((a) => a.cause.chain === "pull" && a.cause.by === "fixture:lever:Pull the lever"));
  assert.deepEqual(r1.shows, ["The lever gives with a shriek. Behind the iron door a bolt draws back."]);
  const r2 = next(r1.state);
  assert.deepEqual(r2.ask, { check: { skill: "Constitution", dc: 10 }, party: "crew", by: "trap:lever-needle" }, "the trap runs with no `if` test, its save is the check");
  const r3 = next(r2.state, false);
  assert.deepEqual(r3.shows, ["A needle in the grip pricks your palm, and the palm goes numb."]);
  assert.deepEqual(r3.write, []);
  assert.equal(next(r3.state).done, true);
  assert.equal(stateOf(r3.state.game, "vault-door").closure, "closed");
  assert.equal(stateOf(r3.state.game, "lever-needle").armed, false);
  assert.equal(stateOf(g, "vault-door").closure, "locked", "the game that came in is not changed");
});

test("a failed check runs `fail`", () => {
  const g = crypt();
  const o = run(start(g, { choice: { party: "crew", object: "lever", action: "Pull the lever" } }), [false]);
  assert.deepEqual(o.shows, ["The lever will not move. Rust holds it fast."]);
  assert.deepEqual(o.writes, []);
});

test("pulling the lever with the needle disarmed: the trigger is skipped and the door still opens", () => {
  let g = act(crypt(), { do: "find", target: "lever-needle" });
  g = act(g, { do: "disarm", trap: "lever-needle" });
  const o = run(start(g, { choice: { party: "crew", object: "lever", action: "Pull the lever" } }), [true]);
  assert.deepEqual(writes(o), ["unlock:vault-door"]);
  assert.deepEqual(o.asks.map((a) => a.check.skill), ["Strength"], "the trap never ran");
});

test("a branch with an impossible effect is voided whole: nothing written, nothing shown", () => {
  const w = structuredClone(CRYPT);
  w.objects.find((o) => o.id === "lever").actions[0].then.push({ do: "lock", passage: "ossuary-arch" }); // an opening cannot be locked
  const g = crypt(undefined, w);
  const o = run(start(g, { choice: { party: "crew", object: "lever", action: "Pull the lever" } }), [true]);
  assert.deepEqual([o.writes, o.shows], [[], []]);
  assert.equal(o.voids.length, 1);
  assert.equal(o.voids[0].by, "fixture:lever:Pull the lever");
});

test("the bone snare: entering the ossuary runs the ogre's event, then the trap, in the order of the world", () => {
  const g0 = crypt();
  const before = { place: "hall", clock: 0 };
  const go = { do: "go", party: "crew", to: "ossuary" };
  const g = act(g0, go);
  const first = start(g, { action: go, before });
  const o = run(first, [true]);
  assert.deepEqual(writes(o), ["happen:ogre-wakes", "find:ogre", "set-attitude:ogre", "trigger:bone-snare"]);
  assert.deepEqual(o.shows, ["*The heap of rags sits up. It is an ogre, and it is not pleased.*", "Your foot comes down on a loop of sinew, and you step out of it in time."]);
  assert.equal(stateOf(o.game, "ogre").attitude, "hostile");
  // the snare, once found, does not go off: its `if` is not known
  const found = act(g0, { do: "find", target: "bone-snare" });
  const g2 = act(found, go);
  assert.deepEqual(writes(run(start(g2, { action: go, before }), [])), ["happen:ogre-wakes", "find:ogre", "set-attitude:ogre"]);
});

test("a failed save writes the same trigger and shows the fail text", () => {
  const go = { do: "go", party: "crew", to: "ossuary" };
  const g = act(crypt(), go);
  const o = run(start(g, { action: go, before: { place: "hall", clock: 0 } }), [false]);
  assert.ok(o.shows.includes("A loop of bone and sinew snaps tight around your ankle."));
});

test("the npc's `may`: only when its `if` holds", () => {
  let g = crypt();
  const give = { choice: { party: "crew", object: "brother-alder", may: "Give the iron key" } };
  assert.deepEqual(run(start(g, give)).writes, [], "he is neutral");
  g = act(g, { do: "set-attitude", target: "brother-alder", attitude: "friendly" });
  const o = run(start(g, give, { chain: "key" }));
  assert.deepEqual(writes(o), ["take:vault-key"]);
  assert.equal(o.writes[0].cause.by, "npc:brother-alder:Give the iron key");
  assert.equal(o.game.parties[0].held.includes("vault-key"), true);
  // a second take changes nothing: skipped
  assert.deepEqual(run(start(o.game, give)).writes, []);
  // a loot another party holds is impossible
  let other = apply(o.game, { do: "add-character", character: "cy", name: "Cy" }).game;
  other = apply(other, { do: "form", party: "scouts", characters: ["cy"], place: "hall" }).game;
  const bar = run(start(other, { choice: { party: "scouts", object: "brother-alder", may: "Give the iron key" } }));
  assert.equal(bar.voids.length, 1);
  // bar the vault: the door must stand closed
  const closed = act(g, { do: "unlock", passage: "vault-door" });
  assert.deepEqual(writes(run(start(closed, { choice: { party: "crew", object: "brother-alder", may: "Bar the vault" } }))), ["lock:vault-door"]);
});

test("searching the altar: an `on.search` reaction makes an event happen, which runs with no `if`", () => {
  const g = crypt();
  const o = run(start(g, { choice: { party: "crew", on: "search", target: "altar" } }));
  assert.deepEqual(writes(o), ["happen:altars-curse", "set-attitude:brother-alder"]);
  assert.equal(o.writes[1].cause.by, "event:altars-curse");
  assert.equal(o.shows.length, 2);
});

test("blocked, and a choice with a roll that needs dice", () => {
  const g = crypt();
  const b = run(start(g, { blocked: { party: "crew", passage: "vault-door" } }));
  assert.deepEqual(writes(b), ["happen:door-stuck"]);
  const r = start(g, { choice: { party: "crew", on: "rest" } });
  assert.deepEqual(r.ask.roll, { table: "crypt-wanderers", chance: null, die: 6 });
  const done = run(r, [{ die: 2 }]);
  assert.deepEqual(done.writes.map((a) => [a.do, a.entry]), [["encounter", 0]]);
  assert.deepEqual(done.shows, ["You settle by the brazier. The old man watches the arch."]);
  assert.equal(next(r.state, { die: 9 }).error.code, "rolls", "a result outside the die");
});

test("an unknown choice or happening is a PlayError value", () => {
  assert.equal(start(crypt(), { choice: { party: "crew", object: "lever", action: "Dance" } }).error.code, "unknown-id");
  assert.equal(start(crypt(), { nonsense: 1 }).error.code, "field");
  assert.equal(start(crypt(), { action: { do: "go", party: "crew", to: "ossuary" } }).error.code, "field");
});

test("place of a loot that is taken or held is a change, even to where it lies", () => {
  const w = structuredClone(CRYPT);
  w.objects.find((o) => o.id === "lever").actions[1].then.push({ do: "place", object: "lost-purse", parent: "hall" });
  w.objects.find((o) => o.id === "vault-door").closure = "closed";
  const only = (g) => run(start(g, { choice: { party: "crew", object: "lever", action: "Push the lever back" } })).writes.map((a) => a.do);
  assert.deepEqual(only(crypt(undefined, w)), ["lock"], "an untaken loot that lies there already: nothing to do");
  const taken = act(crypt(undefined, w), { do: "take", loot: "lost-purse" });
  assert.deepEqual(only(taken), ["lock", "place"], "a taken one is put back");
});

test("actions written before a choice are applied in order, each with its own before", () => {
  const w = structuredClone(CRYPT);
  w.objects.find((o) => o.id === "ogre-wakes").when = { do: "enter", place: "hall" };
  const wait = structuredClone(w);
  wait.objects.push({ id: "bell", type: "event", parent: "hall", repeat: "each", when: { do: "clock", after: 10 }, then: [{ do: "show", text: "ding" }] });
  // the party has been waiting 15 minutes already: a further wait must not fire the clock trigger again
  let g = act(crypt(undefined, wait), { do: "wait", minutes: 15 });
  const first = start(g, { choice: { party: "crew", on: "rest" }, written: [{ do: "wait", minutes: 5 }] });
  assert.ok(!first.error, first.error?.reason);
  assert.equal(first.state.game.parties[0].clock, 20);
  const o = run(first, [{ die: 6 }]);
  assert.ok(!o.shows.includes("ding"), "the clock was past 10 before the wait");
  // from a clock before the trigger it does fire
  const fresh = run(start(crypt(undefined, wait), { choice: { party: "crew", on: "rest" }, written: [{ do: "wait", minutes: 12 }] }), [{ die: 6 }]);
  assert.ok(fresh.shows.includes("ding"));
  // a go to a place the party already occupies raises no enter
  const g2 = crypt(undefined, w);
  const inHall = start(g2, { choice: { party: "crew", on: "listen" }, written: [{ do: "go", to: "hall" }] });
  assert.ok(!inHall.error);
  assert.equal(inHall.state.queue.concat(inHall.state.ran.map((key) => ({ key }))).some((i) => i.key === "event:crypt-groan"), false, "no enter of the hall");
});

test("a happen of an event that already ran in the chain is written but does not run it again (PLAY §6.6, queue rule 4)", () => {
  // A happens B and B happens A: the chain ends; each ran once, and the second `happen` is a written fact with no second run
  const w = structuredClone(CRYPT);
  const hall = (id, then) => ({ id, type: "event", parent: "hall", repeat: "each", then });
  w.objects.push(hall("ping", [{ do: "show", text: "ping" }, { do: "happen", event: "pong" }]), hall("pong", [{ do: "show", text: "pong" }, { do: "happen", event: "ping" }]));
  const o = run(start(crypt(undefined, w), { action: { do: "happen", party: "crew", event: "ping" } }));
  assert.deepEqual(o.shows, ["ping", "pong"]);
  assert.deepEqual(writes(o), ["happen:pong", "happen:ping"]);
});
