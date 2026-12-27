// holds and why (SPEC §10.12, PLAY.md §8.4) on the crypt
import test from "node:test";
import assert from "node:assert/strict";
import { holds, why, apply } from "../src/play.js";
import { crypt } from "./crypt-world.js";

const act = (g, a) => { const r = apply(g, { party: "crew", ...a }); assert.ok(!r.error, r.error?.reason); return r.game; };

test("object conditions: states, lists, defaults, and why not", () => {
  const g = crypt();
  assert.equal(holds({ object: "ogre", alive: true }, g, "crew"), true);
  assert.equal(holds({ object: "ogre", alive: true, attitude: "wary" }, g, "crew"), true);
  assert.equal(holds({ object: "vault-door", closure: ["locked", "barred"] }, g, "crew"), true);
  assert.equal(holds({ object: "brother-alder", attitude: ["friendly", "allied"] }, g, "crew"), false);
  assert.deepEqual(why({ object: "brother-alder", attitude: ["friendly", "allied"] }, g, "crew"), { object: "brother-alder", attribute: "attitude", wanted: ["friendly", "allied"], actual: "neutral" });
  assert.equal(holds({ object: "ogre", defeated: true }, act(g, { do: "knock-out", target: "ogre" }), "crew"), true);
  assert.equal(holds({ object: "lever-needle", armed: true }, g, null), true, "an object condition needs no party");
  assert.equal(holds({ object: "altars-curse", happened: false }, g, "crew"), true);
});

test("all, any, not nest their reasons", () => {
  const g = crypt();
  const c = { all: [{ object: "ogre", alive: false }, { not: { night: false } }, { any: [{ known: "ogre" }, { has: "vault-key" }] }] };
  assert.equal(holds(c, g, "crew"), false);
  assert.deepEqual(why(c, g, "crew"), { all: [
    { object: "ogre", attribute: "alive", wanted: false, actual: true },
    { not: { night: false } },
    { any: [{ known: "ogre", unknown: true }, { has: "vault-key", missing: "vault-key" }] },
  ] });
  assert.equal(why({ not: { night: true } }, g, "crew"), null);
});

test("has, known, first_visit, at follow the party's lists", () => {
  let g = crypt();
  assert.equal(holds({ first_visit: "hall" }, g, "crew"), true);
  assert.equal(holds({ at: "crypt" }, g, "crew"), true);
  assert.equal(holds({ at: "vault" }, g, "crew"), false);
  assert.deepEqual(why({ at: "vault" }, g, "crew"), { at: "vault", place: "hall" });
  g = act(g, { do: "go", to: "ossuary" });
  assert.equal(holds({ first_visit: "hall" }, g, "crew"), false, "it leaves when the party's place is outside");
  assert.equal(holds({ first_visit: "crypt" }, g, "crew"), true, "still in the crypt it first entered");
  assert.equal(holds({ known: "ossuary" }, g, "crew"), true);
  g = act(g, { do: "go", to: "hall" });
  assert.equal(holds({ first_visit: "ossuary" }, g, "crew"), false);
  assert.equal(holds({ first_visit: "hall" }, g, "crew"), false, "it does not come back: the hall is visited");
  g = act(g, { do: "take", loot: "vault-key" });
  assert.equal(holds({ has: "vault-key" }, g, "crew"), true);
  g = act(g, { do: "remove", object: "vault-key" });
  assert.equal(holds({ has: "vault-key" }, g, "crew"), false);
  assert.equal(holds({ object: "vault-key", taken: true }, g, "crew"), true, "gone keeps taken");
  assert.equal(holds({ known: "vault-door" }, act(g, { do: "find", target: "vault-door", side: "a" }), "crew"), true);
});

test("light, can_see and night: the fallback and the host", () => {
  let g = crypt();
  assert.equal(holds({ light: "dim" }, g, "crew"), true);
  assert.equal(holds({ can_see: true }, g, "crew"), true);
  g = act(g, { do: "go", to: "ossuary" });
  assert.equal(holds({ light: "dark" }, g, "crew"), true);
  assert.deepEqual(why({ can_see: true }, g, "crew"), { can_see: false });
  assert.equal(holds({ can_see: true }, g, "crew", { carried: () => [{ source: "torch" }] }), true, "a carried light counts");
  assert.equal(holds({ can_see: true }, g, "crew", { carried: () => true }), true);
  assert.equal(holds({ light: "dim" }, g, "crew", { carried: () => "dim" }), true);
  assert.equal(holds({ can_see: true }, g, "crew", { canSee: (party, place) => place === "ossuary" && party.id === "crew" }), true, "darkvision, the host's word");
  assert.equal(holds({ can_see: false }, g, "crew", { carried: () => true }), false);
  assert.equal(holds({ night: true }, g, "crew", { night: true }), true);
  assert.equal(holds({ night: false }, g, "crew"), true);
  assert.equal(holds({ night: false }, g, null), false, "no party");
  assert.deepEqual(why({ night: false }, g, null), { party: false, night: false });
  assert.deepEqual(why({ sleepy: true }, g, "crew"), { invalid: { sleepy: true } });
  assert.throws(() => holds({ night: true }, g, "nobody"), TypeError);
});
