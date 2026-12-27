// The player view of a party with host inputs and variants (PLAY.md §9), light by day and by night, and a loot that is gone
import test from "node:test";
import assert from "node:assert/strict";
import { view, apply, lightOf, replay } from "../src/play.js";
import { readWorld } from "../src/index.js";
import { crypt, CRYPT } from "./crypt-world.js";

const act = (g, a) => { const r = apply(g, { party: "crew", ...a }); assert.ok(!r.error, r.error?.reason); return r.game; };
const place = (v, id) => v.world.objects.find((o) => o.id === id);

test("the text of the hall: the first visit's variant, then the ogre's line once it is dead", () => {
  let g = crypt();
  assert.match(place(view(g, "crew"), "hall").description, /stair ends in a low hall/);
  g = act(act(g, { do: "go", to: "ossuary" }), { do: "go", to: "hall" });
  const text = place(view(g, "crew"), "hall").description;
  assert.match(text, /A low hall/, "the description once the first visit is over");
  assert.ok(!/silence/.test(text));
  // an appended text is read aloud when it has its own callout
  const w = structuredClone(CRYPT);
  w.objects.find((o) => o.id === "hall").variants[1].text = "> [!read]\n> The silence is a different silence now.";
  const dead = act(crypt(undefined, w), { do: "kill", target: "ogre" });
  assert.match(place(view(dead, "crew"), "hall").description, /different silence/);
});

test("the ossuary: dark text without sight, the description with a light, darkvision or the host's word", () => {
  const g = act(crypt(), { do: "go", to: "ossuary" });
  const dark = place(view(g, "crew"), "ossuary").description;
  assert.match(dark, /Darkness/);
  for (const opts of [{ carried: () => [{ source: "torch" }] }, { darkvision: true }, { darkvision: () => true }, { canSee: () => true }]) {
    assert.match(place(view(g, "crew", opts), "ossuary").description, /Shelves of bones/);
  }
  assert.match(place(view(g, "crew", { canSee: () => false, darkvision: true }), "ossuary").description, /Darkness/, "the host's word counts first");
});

test("the view leaves out the structure a program runs, and a loot that is gone", () => {
  let g = crypt();
  g = act(g, { do: "find", target: "lost-purse" });
  assert.ok(place(view(g, "crew"), "lost-purse"));
  g = act(g, { do: "remove", object: "lost-purse" });
  const v = view(g, "crew");
  assert.equal(place(v, "lost-purse"), undefined);
  const text = JSON.stringify(v);
  for (const k of ['"variants"', '"on"', '"actions"', '"knows"', '"may"', '"when"', '"then"', '"fail"', "Pull the lever"]) assert.ok(!text.includes(k), k);
  assert.equal(JSON.stringify(view(crypt(), "crew")), JSON.stringify(view(crypt(), "crew")), "pure");
});

test("light by day and by night: each half inherited on its own", () => {
  const w = { format: "openworld", version: "0.19", world: { title: "T", day: { dawn: "06:00", dusk: "18:00" } }, objects: [
    { id: "vale", type: "location", light: "daylight" },
    { id: "tavern", type: "location", parent: "vale", light: { night: "dim" } },
    { id: "cave", type: "location", parent: "vale", light: "dark" },
    { id: "cellar", type: "location", parent: "tavern", light: { day: "dim" } },
    { id: "hut", type: "location", parent: "vale", light: { day: "bright" } },
    { id: "plain", type: "location" },
  ] };
  const r = readWorld(w);
  assert.deepEqual(r.lightHalves("vale"), { day: "bright", night: "dark" });
  assert.deepEqual(r.lightHalves("tavern"), { day: "bright", night: "dim" });
  assert.deepEqual(r.lightHalves("cave"), { day: "dark", night: "dark" });
  assert.deepEqual(r.lightHalves("cellar"), { day: "dim", night: "dim" });
  assert.deepEqual(r.lightHalves("hut"), { day: "bright", night: "dark" });
  assert.deepEqual(r.lightHalves("plain"), { day: null, night: null });
  assert.equal(r.lightOf("vale"), "daylight", "plain values read as before");
  assert.equal(r.lightOf("cave"), "dark");
  assert.deepEqual(r.lightOf("tavern"), { day: "bright", night: "dim" });
  assert.equal(r.lightOf("plain"), null);
  assert.equal(r.lightOwn("tavern", true), 2);
  assert.equal(r.lightOwn("tavern", false), 1);
  assert.equal(r.lightOwn("tavern", undefined), -1, "no party: unstated when the halves differ");
  assert.equal(r.lightOwn("cave", undefined), 0);
});

test("a party's light on a plan uses its own half", () => {
  const w = { format: "openworld", version: "0.19", world: { title: "T", grid: { size: 5, unit: "ft" } }, objects: [
    { id: "m", type: "location", bounded: false },
    { id: "inn", type: "location", parent: "m", origin: { x: 0, y: 0 }, shape: "..", light: { day: "bright", night: "dim" } },
  ] };
  const g = (clock) => replay(w, { format: "openworld-play", play: "0.4", world: { title: "T", version: "0.19", sha256: "0".repeat(64) },
    characters: [{ id: "a", name: "A" }], log: [{ do: "form", party: "p", characters: ["a"], place: "inn", clock }] });
  assert.equal(lightOf(g(0), "p").cells[0].light, "bright", "06:00");
  assert.equal(lightOf(g(13 * 60), "p").cells[0].light, "dim", "19:00");
});

test("the text of a side of a passage is resolved for the party too", () => {
  let g = crypt();
  const side = (v) => v.world.objects.find((o) => o.id === "vault-door").side_a;
  assert.equal(side(view(g, "crew")).description, "The iron door is bolted from the other side.");
  g = act(g, { do: "unlock", passage: "vault-door" });
  assert.equal(side(view(g, "crew")).description, "The iron door stands free of its bolt.");
  assert.ok(!JSON.stringify(view(g, "crew")).includes("A door of iron bars"), "the author's description is not sent");
});

test("an unstated place with a carried light is at least that light (the crypt's vault with a torch)", async () => {
  const { holds, why } = await import("../src/play.js");
  const g = act(crypt(), { do: "go", to: "vault" });
  assert.equal(holds({ can_see: true }, g, "crew"), false, "unstated, nothing carried");
  assert.equal(holds({ light: ["dim", "bright"] }, g, "crew"), false);
  const torch = { carried: () => [{ source: "torch" }] };
  assert.equal(holds({ light: "bright" }, g, "crew", torch), true);
  assert.equal(holds({ can_see: true }, g, "crew", torch), true);
  assert.equal(why({ can_see: true }, g, "crew", { carried: () => "dim" }), null);
  assert.match(place(view(g, "crew", torch), "vault").description, /small vault/);
});
