// SPEC §15.2 rules 26 to 29 and the warning 11 of §15.3, as the spec's scripts/rules.mjs checks them
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkStructure } from "../src/index.js";

const crypt = JSON.parse(readFileSync(new URL("./fixtures/crypt.owf", import.meta.url)));
const show = { do: "show", text: "x" };
const good = [
  { id: "r", type: "location" }, { id: "s", type: "location", parent: "r" },
  { id: "door", type: "passage", a: "r", b: "s", nature: "door" }, { id: "arch", type: "passage", a: "r", b: "s", nature: "opening" },
  { id: "ogre", type: "mob", parent: "s", creatures: [{ name: "Ogre" }], visibility: "hidden" }, { id: "key", type: "loot", parent: "r" },
  { id: "lamp", type: "fixture", parent: "r", light: { source: "lamp", fixed: true } }, { id: "tick", type: "event", parent: "r", repeat: "each", trigger: "t" },
  { id: "snare", type: "trap", parent: "r", save: { skill: "Dexterity", dc: 10 } },
];
const world = (objects = good, version = "0.19") => ({ format: "openworld", version, world: { title: "t" }, objects });
const loc = (o) => good.map((g) => (g.id === "r" ? { ...g, ...o } : g));
const withOn = (on) => world(loc({ on }));

test("the crypt and a good world have no error and no warning", () => {
  assert.deepEqual(checkStructure(crypt), { errors: [], warnings: [] });
  assert.deepEqual(checkStructure(world()), { errors: [], warnings: [] });
});

test("rules 26 to 29: each is reported", () => {
  const wrongs = {
    "26 light by day and night under 0.18": world(loc({ light: { night: "dim" } }), "0.18"),
    "26 variants under 0.18": world(loc({ variants: [{ if: { night: true }, text: "t" }] }), "0.18"),
    "26 a condition as a check under 0.18": world(good.map((g) => (g.id === "door" ? { ...g, lock: { has: "key" } } : g)), "0.18"),
    "28 lit of something with no light": world(loc({ variants: [{ if: { object: "key", lit: true }, text: "t" }] })),
    "27 an id that does not exist": withOn({ rest: [{ then: [{ do: "unlock", passage: "nowhere" }] }] }),
    "27 an id of the wrong type": withOn({ rest: [{ then: [{ do: "unlock", passage: "key" }] }] }),
    "27 has names something that is not loot": world(loc({ variants: [{ if: { has: "ogre" }, text: "t" }] })),
    "27 find of something not hidden": withOn({ search: [{ then: [{ do: "find", target: "key" }] }] }),
    "27 remove of a fixture": withOn({ rest: [{ then: [{ do: "remove", object: "lamp" }] }] }),
    "28 a state that does not fit": world(loc({ variants: [{ if: { object: "door", alive: true }, text: "t" }] })),
    "28 happened of an event that repeats": world(loc({ variants: [{ if: { object: "tick", happened: true }, text: "t" }] })),
    "29 a target outside the place": world(good.map((g) => (g.id === "s" ? { ...g, on: { search: [{ target: "key", then: [show] }] } } : g))),
    "29 a target of rest": withOn({ rest: [{ target: "key", then: [show] }] }),
    "29 a fail with no save on a trap": world(good.map((g) => (g.id === "snare" ? { id: "snare", type: "trap", fail: [show] } : g))),
    "29 two actions of one name": world(good.map((g) => (g.id === "lamp" ? { ...g, actions: [{ name: "a", then: [show] }, { name: "a", then: [show] }] } : g))),
  };
  for (const [what, w] of Object.entries(wrongs)) assert.ok(checkStructure(w).errors.length > 0, what);
});

test("warning 11: an effect that can never apply; the callbacks are called", () => {
  const found = { e: [], w: [] };
  const r = checkStructure(withOn({ rest: [{ then: [{ do: "lock", passage: "arch" }, { do: "put-out", source: "lamp" }] }] }), (m) => found.e.push(m), (m) => found.w.push(m));
  assert.equal(r.warnings.length, 2);
  assert.deepEqual(found.w, r.warnings);
  assert.deepEqual(found.e, []);
});
