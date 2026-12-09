// Floor plans (SPEC §8): walls are borders, a door is on its cell's outer edge.
import test from "node:test";
import assert from "node:assert/strict";
import { DMShape as S } from "../src/index.js";

test("a door takes its cell's one outer edge, turned by orientation", () => {
  const sh = S.parse(".a..\n...b\n....\n.c..");
  for (const [g, up, want] of [["a", "n", "n"], ["b", "n", "e"], ["c", "n", "s"], ["a", "e", "e"], ["b", "e", "s"]])
    assert.equal(S.derive(sh, { a: "pa", b: "pb", c: "pc" }, `p${g}`, up).direction, want, `${g} up=${up}`);
});

test("a floor cell derives nothing", () => {
  const r = S.derive(S.parse("...\n.t.\n..."), { t: "p" }, "p", "n");
  assert.equal(r.direction, null);
  assert.equal(r.reason, "floor");
});

test("a corner is settled only by the other end's cell", () => {
  const corner = S.parse("d.\n..");
  assert.equal(S.derive(corner, { d: "p" }, "p", "n").direction, null);
  const across = S.acrossFn(corner, { x: 2, y: 0 }, S.parse(".e"), { x: 0, y: 0 }, "e");
  assert.equal(S.derive(corner, { d: "p" }, "p", "n", across).direction, "w");
});

test("hex shapes", () => {
  const hx = S.parse("a..\n>..b\n.c.");
  assert.ok(hx.hex);
  assert.equal(hx.dirs.length, 6);
  const hb = S.parse(">...\n..b\n>...");
  assert.equal(S.derive(hb, { b: "p" }, "p", "n").direction, "e");
  assert.equal(S.derive(hb, { b: "p" }, "p", "e").direction, "s");
  assert.equal(S.derive(hx, { a: "p" }, "p", "n").direction, null);
  const nb = S.parse("...\n>...\n...");
  assert.deepEqual(nb.step(1, 1, "up-left"), [1, 0]);
  assert.deepEqual(nb.step(1, 0, "down-left"), [0, 1]);
  assert.equal(S.toCompass("up-right", "n"), "ne");
  assert.equal(S.toCompass("down-left", "e"), "nw");
});

test("# is not part of the room", () => {
  assert.equal(S.derive(S.parse("..\n.d\n.#"), { d: "p" }, "p", "n").direction, null);
});
