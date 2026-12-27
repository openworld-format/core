// PLAY 0.4.0: cause, ext, characteristics kept and unread, remove on a loot, first and held; old files replay as before
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { replay, apply, lightOf, PLAY_VERSION, FORMAT_VERSION } from "../src/play.js";
import { gameOf, objectOf, hall, START, playOf, CHARACTERS, clone } from "./play-world.js";

const BF = JSON.parse(gunzipSync(readFileSync(new URL("./fixtures/brackenford.owf.gz", import.meta.url))));
const BF18 = JSON.parse(gunzipSync(readFileSync(new URL("./fixtures/brackenford-0.18.owf.gz", import.meta.url))));
const OLD = JSON.parse(readFileSync(new URL("./fixtures/brackenford-0.3.play.json", import.meta.url)));
const NEW = JSON.parse(readFileSync(new URL("./fixtures/brackenford.play.json", import.meta.url)));
const P = (a) => ({ party: "company", ...a });
const ok = (g, a) => { const r = apply(g, a); assert.ok(!r.error, r.error?.reason); return r.game; };

test("versions", () => { assert.equal(PLAY_VERSION, "0.4"); assert.equal(FORMAT_VERSION, "0.19"); });

test("an old 0.18 world and a play file of 0.3 replay as before; characteristics are kept and never read", () => {
  const old = replay(BF18, OLD), fresh = replay(BF, NEW);
  assert.equal(old.error, undefined);
  assert.equal(old.applied, 14);
  assert.deepEqual(old.world.version, "0.19");
  assert.deepEqual(old.characters[0].characteristics, { pace: { size: 24, unit: "mi" }, darkvision: { size: 60, unit: "ft" } }, "kept on the character");
  // the same game, apart from the characteristics the new file no longer writes
  // (and the world each was played on, which is the 0.18 file for the old play)
  const bare = (g) => { const w = clone(g.world); delete w.world.game.of; return { ...g, world: w, characters: [] }; };
  assert.deepEqual(bare(old), bare(fresh));
  assert.deepEqual(old.characters.map(({ characteristics, ...c }) => c), fresh.characters);
  // no computation reads them: the light is the same with or without darkvision
  assert.equal(JSON.stringify(lightOf(old, "company")), JSON.stringify(lightOf(fresh, "company")));
});

test("cause is accepted on every action and never read; a bad one does not apply", () => {
  const cause = { chain: "c1", by: "event:alarm" };
  const log = [...START, { do: "open", party: "company", passage: "door", cause }, { do: "wait", party: "company", minutes: 5, cause: { chain: "c1", by: "x" } }];
  const w = hall(), a = replay(w, playOf(w, log, { characters: CHARACTERS, play: "0.4" })), b = replay(w, playOf(w, log.map(({ cause: _c, ...x }) => x), { characters: CHARACTERS }));
  assert.equal(a.error, undefined);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  const g = gameOf();
  for (const c of [{ chain: "c1" }, { chain: "Bad Id", by: "x" }, { chain: "c1", by: "" }, { chain: "c1", by: "x", more: 1 }]) assert.equal(apply(g, { do: "wait", party: "company", minutes: 1, cause: c }).error.code, "field");
});

test("add-character takes ext; set-characteristics keeps it", () => {
  let g = gameOf();
  g = ok(g, { do: "add-character", character: "dara", name: "Dara", ext: { "my-host": { sheet: "c-17" } } });
  assert.deepEqual(g.characters.find((c) => c.id === "dara"), { id: "dara", name: "Dara", ext: { "my-host": { sheet: "c-17" } } });
  g = ok(g, { do: "set-characteristics", character: "dara", set: { pace: { size: 30, unit: "mi" } } });
  assert.deepEqual(g.characters.find((c) => c.id === "dara"), { id: "dara", name: "Dara", ext: { "my-host": { sheet: "c-17" } }, characteristics: { pace: { size: 30, unit: "mi" } } });
  for (const ext of [{ "My Host": {} }, { x: 1 }, []]) assert.equal(apply(g, { do: "add-character", character: "eli", name: "E", ext }).error.code, "field");
  // from a play file's characters too
  const w = hall(), r = replay(w, playOf(w, START, { characters: [{ id: "aria", name: "Aria", ext: { h: { a: 1 } } }, { id: "bram", name: "B" }, { id: "cole", name: "C" }] }));
  assert.deepEqual(r.characters[0].ext, { h: { a: 1 } });
});

test("remove on a loot: gone, no light, leaves held, keeps taken until a place brings it back", () => {
  let g = gameOf();
  g = ok(g, P({ do: "take", loot: "torch" }));
  assert.deepEqual(g.parties[0].held, ["torch"]);
  g = ok(g, P({ do: "light", source: "torch" }));
  const lit = lightOf(g, "company").cells.find((c) => c.x === 0).light;
  g = ok(g, P({ do: "remove", object: "torch" }));
  const t = objectOf(g, "torch");
  assert.deepEqual([t.parent, t.taken], [undefined, true]);
  assert.ok("id" in t);
  assert.deepEqual(g.parties[0].held, []);
  // taken loot gave no light already; a loot that was never taken and is lit gives none once gone
  let h = ok(gameOf(), P({ do: "light", source: "coffer" }));
  const before = lightOf(h, "company").sources.map((s) => s.id);
  h = ok(h, P({ do: "remove", object: "coffer" }));
  assert.ok(before.includes("coffer") && !lightOf(h, "company").sources.map((s) => s.id).includes("coffer"));
  assert.ok(lit);
  g = ok(g, P({ do: "place", object: "torch", parent: "beyond" }));
  assert.deepEqual([objectOf(g, "torch").parent, objectOf(g, "torch").taken], ["beyond", false]);
  // a door is not removable
  assert.equal(apply(g, P({ do: "remove", object: "door" })).error.code, "wrong-type");
});

test("held: take moves between parties, place leaves it, split leaves it, join merges", () => {
  let g = gameOf();
  g = ok(g, P({ do: "go", to: "beyond", minutes: 0 }));
  g = ok(g, P({ do: "take", loot: "hoard" }));
  g = ok(g, { do: "take", party: "scouts", loot: "hidden-chest" });
  g = ok(g, { do: "take", party: "scouts", loot: "hoard" });
  assert.deepEqual([g.parties[0].held, g.parties[1].held], [[], ["hidden-chest", "hoard"]], "another party took it");
  g = ok(g, { do: "place", party: "scouts", object: "hoard", parent: "guard" });
  assert.deepEqual(g.parties[1].held, ["hidden-chest"]);
  g = ok(g, P({ do: "take", loot: "hoard" }));
  const s = ok(g, P({ do: "split", new: "half", characters: ["bram"] }));
  assert.deepEqual(s.parties.find((p) => p.id === "half").held, [], "held stays with the party that keeps the id");
  assert.deepEqual(s.parties.find((p) => p.id === "company").held, ["hoard"]);
  const j = ok(ok(s, { do: "take", party: "half", loot: "coffer" }), P({ do: "join", with: "half" }));
  assert.deepEqual(j.parties.find((p) => p.id === "company").held.sort(), ["coffer", "hoard"], "merged");
  assert.deepEqual(s.parties.find((p) => p.id === "half").first, s.parties.find((p) => p.id === "company").first, "first is copied");
});

test("first: the locations a party is on its first visit to", () => {
  const w = hall();
  let g = gameOf();
  // the guard room is held by the root m
  assert.deepEqual(g.parties[0].first, ["guard", "m"]);
  g = ok(g, P({ do: "go", to: "beyond", minutes: 0 }));
  assert.deepEqual(g.parties[0].first, ["m", "beyond"], "the guard room is left, m still holds the party");
  g = ok(g, P({ do: "go", to: "guard", minutes: 0 }));
  assert.deepEqual(g.parties[0].first, ["m"], "guard was visited");
  g = ok(g, P({ do: "go", to: "cellar", minutes: 0 }));
  assert.deepEqual(g.parties[0].first, ["m", "cellar"]);
  assert.ok(w);
  const j = ok(ok(gameOf(), { do: "go", party: "scouts", to: "guard", minutes: 0 }), P({ do: "join", with: "scouts" }));
  assert.deepEqual(j.parties[0].first, ["guard", "m"]);
});

test("split-group of a taken loot: the part is taken and held by whoever holds the group", () => {
  let g = ok(gameOf(), P({ do: "go", to: "beyond", minutes: 0 }));
  g = ok(g, P({ do: "take", loot: "hoard" }));
  g = ok(g, P({ do: "split-group", group: "hoard", new: "hoard-2", entries: [{ name: "Cup", n: 1 }] }));
  assert.equal(objectOf(g, "hoard-2").taken, true);
  assert.deepEqual(g.parties[0].held, ["hoard", "hoard-2"]);
  assert.deepEqual(g.parties[1].held, []);
});
