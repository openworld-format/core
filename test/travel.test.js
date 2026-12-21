// Encounters on a journey (SPEC §10.8 `travel`, §13.11): small worlds, with the answers worked out by hand.
import test from "node:test";
import assert from "node:assert/strict";
import { readWorld, parseChance, rollTable, rollsAlong, MAX_ENCOUNTER_ROLLS } from "../src/index.js";

const world = (objects, { grid = { size: 6, unit: "mi" }, version = "0.15" } = {}) => readWorld({
  format: "openworld", version, world: { title: "t", ...(grid ? { grid } : {}) },
  objects: [{ id: "m", type: "location", bounded: false }, ...objects],
});
const loc = (id, extra = {}) => ({ id, type: "location", parent: "m", ...extra });
const table = (id, parent, travel, extra = {}) => ({ id, type: "encounter-table", parent, die: "d6", travel, entries: [{ range: "1-6", text: id }], ...extra });
// a hex shape that holds no cells of the route but says the map is hex, for worlds of sites alone
const pad = loc("pad", { origin: { x: 20, y: 0 }, shape: ".\n>" });
const TRAVELLER = { pace: { size: 24, unit: "mi" }, slow: 2 };
/** a random function that gives these results, in order, as the faces of a die of `sides` faces */
const faces = (sides, ...results) => { const q = [...results]; return () => (q.shift() - 0.5) / sides; };
/** a hand-made route of cells that each take `days` */
const walk = (n, days, id = "m") => ({ cells: Array.from({ length: n + 1 }, (_, i) => ({ id, cost: i ? 1 : 0, days: i ? days : 0 })) });

// SPEC §13.11's example: pace 24 mi a day, 8 hours of travel in a day, grid 6 mi: an open cell takes 2 hours
const trip = () => world([
  loc("ash", { site: "village", origin: { x: 0, y: 0 } }),
  loc("road", { origin: { x: 1, y: 0 }, shape: "..\n>" }),
  loc("forest", { origin: { x: 3, y: 0 }, shape: ".\n>", ground: "forest" }),
  loc("end", { site: "village", origin: { x: 4, y: 0 }, ground: "grassland" }),
  table("t-road", "road", { hours: 4, chance: "1 in 6" }),
  table("t-forest", "forest", { hours: 2 }),
]);

test("the example of §13.11, with its numbers", () => {
  const w = trip(), route = w.route("ash", "end", TRAVELLER);
  assert.deepEqual(route.cells.map((c) => [c.id, c.cost, c.days]), [["ash", 0, 0], ["road", 1, 0.25], ["road", 1, 0.25], ["forest", 2, 0.5], ["end", 1, 0.25]]);
  const r = w.encounterRolls(route, { hoursADay: 8, leftover: 0.25 });
  assert.deepEqual(r.rolls.map((x) => [x.table.id, x.step, x.location, x.hour]), [["t-road", 2, "road", 3], ["t-forest", 3, "forest", 5.5], ["t-forest", 3, "forest", 7.5]]);
  assert.equal(r.rolls[0].cell, route.cells[2]);
  assert.equal(r.leftover, 0.25);
  assert.equal(r.hours, 10);
  assert.equal(r.capped, false);
});

test("the leftover is carried from one journey to the next", () => {
  const w = world([table("t", "m", { hours: 4 })]);
  const first = w.encounterRolls(walk(3, 0.125), { hoursADay: 8 }); // 3 hours: 0.75
  assert.equal(first.rolls.length, 0);
  assert.equal(first.leftover, 0.75);
  const second = w.encounterRolls(walk(3, 0.125), { hoursADay: 8, leftover: first.leftover });
  assert.deepEqual(second.rolls.map((x) => [x.step, x.hour]), [[1, 1]]); // 0.75 + 0.25 = 1 in the first step
  assert.equal(second.leftover, 0.5);
  assert.equal(second.hours, 3);
});

test("8 hours on a table of 4 hours are exactly 2 rolls, even built of ten steps of 0.8", () => {
  const w = world([table("t", "m", { hours: 4 })]);
  assert.equal(w.encounterRolls(walk(1, 1), { hoursADay: 8 }).rolls.length, 2);
  const ten = w.encounterRolls(walk(10, 0.1), { hoursADay: 8 });
  assert.deepEqual(ten.rolls.map((x) => x.step), [5, 10]);
  assert.equal(ten.leftover, 0);
  assert.equal(ten.rolls[1].hour, 8);
  for (const n of [3, 7, 10, 30, 70]) { // other sums of 8 hours, that may fall short of the second roll by a rounding error
    const r = w.encounterRolls(walk(n, 1 / n), { hoursADay: 8 });
    assert.equal(r.rolls.length, 2, `${n} steps`);
    assert.equal(r.total, 2);
    assert.ok(r.leftover >= 0 && r.leftover < 1e-9, `${n} steps: ${r.leftover}`);
    assert.equal(r.hours, 8);
  }
});

test("a bad or missing leftover counts as 0; a bad hoursADay or an unknown time gives null", () => {
  const w = world([table("t", "m", { hours: 4 })]);
  for (const leftover of [undefined, null, -0.5, 1, 2, NaN, "0.5", Infinity]) assert.equal(w.encounterRolls(walk(1, 0.25), { hoursADay: 8, leftover }).leftover, 0.5, String(leftover));
  assert.equal(w.encounterRolls(walk(1, 0.25)), null);
  for (const hoursADay of [0, -8, NaN, "8", null, Infinity]) assert.equal(w.encounterRolls(walk(1, 0.25), { hoursADay }), null, String(hoursADay));
  assert.equal(w.encounterRolls(null, { hoursADay: 8 }), null);
  const noGrid = world([loc("a", { site: "village", origin: { x: 0, y: 0 } }), loc("b", { site: "village", origin: { x: 1, y: 0 } }), pad, table("t", "m", { hours: 4 })], { grid: null });
  assert.equal(noGrid.route("a", "b").days, null);
  assert.equal(noGrid.encounterRolls(noGrid.route("a", "b", TRAVELLER), { hoursADay: 8 }), null, "no grid");
  const unit = world([loc("a", { site: "village", origin: { x: 0, y: 0 } }), loc("b", { site: "village", origin: { x: 1, y: 0 } })], { grid: { size: 1, unit: "league" } });
  assert.equal(unit.encounterRolls(unit.route("a", "b", TRAVELLER), { hoursADay: 8 }), null, "a pace that does not convert");
  assert.equal(unit.encounterRolls(unit.route("a", "b"), { hoursADay: 8 }), null, "no pace");
});

test("a place with no table makes no rolls, and the start cell adds nothing", () => {
  const w = world([loc("a", { site: "village", origin: { x: 0, y: 0 } }), loc("b", { site: "village", origin: { x: 1, y: 0 } }), pad, table("t", "a", { hours: 0.5 }), table("plain", "b", undefined)]);
  assert.equal(w.travelTable("b"), null);
  assert.equal(w.travelTable("m"), null);
  assert.equal(w.travelTable("nowhere"), null);
  const r = w.encounterRolls(w.route("a", "b", TRAVELLER), { hoursADay: 8 });
  assert.deepEqual(r.rolls, []);
  assert.equal(r.leftover, 0);
  assert.equal(r.hours, 2);
});

test("which table: the place's own, its group's, the nearest above", () => {
  const w = world([
    loc("far", { group: true }), loc("p1", { parent: "far", site: "village", origin: { x: 0, y: 0 } }), loc("p2", { parent: "far", site: "village", origin: { x: 1, y: 0 } }),
    table("t-far", "far", { hours: 4 }),
    loc("home"), loc("hall", { parent: "home" }), loc("loft", { parent: "hall" }),
    table("t-home", "home", { hours: 2 }),
    table("t-m", "m", { hours: 8 }),
    loc("own", { parent: "home" }), table("t-own", "own", { hours: 1 }),
  ]);
  assert.equal(w.travelTable("p1").id, "t-far", "a part: through its group");
  assert.equal(w.travelTable("far").id, "t-far");
  assert.equal(w.travelTable("loft").id, "t-home", "through ancestors");
  assert.equal(w.travelTable("own").id, "t-own", "its own, before the ones above");
  assert.equal(w.travelTable("own-not-there"), null);
  assert.equal(w.travelTable("m").id, "t-m");
  assert.equal(w.travelTable("home").id, "t-home");
});

test("a part's own table comes before its group's", () => {
  const w = world([loc("g", { group: true }), loc("p", { parent: "g" }), table("t-g", "g", { hours: 4 }), table("t-p", "p", { hours: 2 })]);
  assert.equal(w.travelTable("p").id, "t-p");
});

test("a table that comes through `from`", () => {
  const w = world([
    { id: "tpl", type: "encounter-table", template: true, die: "d6", travel: { hours: 4, chance: "1 in 6" }, entries: [{ range: "1-6", text: "x" }] },
    loc("a"), { id: "t1", from: "tpl", parent: "a" },
    loc("b"), { id: "t2", from: "tpl", parent: "b", travel: { hours: 1 } },
  ]);
  assert.deepEqual(w.travelTable("a").travel, { hours: 4, chance: "1 in 6" });
  assert.equal(w.travelTable("a").type, "encounter-table");
  assert.deepEqual(w.travelTable("b").travel, { hours: 1 });
  assert.equal(w.travelTable("tpl"), null, "a template is no table of a place");
});

test("several tables in one place: the first with travel counts", () => {
  const w = world([loc("a"), table("when-camping", "a", undefined), table("first", "a", { hours: 4 }), table("second", "a", { hours: 1 })]);
  assert.equal(w.travelTable("a").id, "first");
});

test("travel belongs to format 0.15", () => {
  const w = world([loc("a"), table("t", "a", { hours: 4 })], { version: "0.14" });
  assert.equal(w.travelTable("a"), null);
});

test("a table with a bad `hours` adds nothing, and it is still the one that counts: the table above stays hidden", () => {
  const w = world([loc("a"), table("bad", "a", { hours: 0 }), table("up", "m", { hours: 4 })]);
  assert.equal(w.travelTable("a").id, "bad", "it is the first with travel");
  assert.deepEqual(w.encounterRolls(walk(4, 0.25, "a"), { hoursADay: 8 }).rolls, []);
  for (const hours of ["4", -1, NaN, null, undefined]) assert.deepEqual(world([loc("a"), table("bad", "a", { hours })]).encounterRolls(walk(2, 1, "a"), { hoursADay: 8 }).rolls, [], String(hours));
});

test("several rolls fall in one step, each at its own time", () => {
  const w = world([table("t", "m", { hours: 1 })]);
  const r = w.encounterRolls(walk(1, 0.5), { hoursADay: 8, leftover: 0.5 }); // 4 hours: 0.5 + 4 = 4.5
  assert.deepEqual(r.rolls.map((x) => x.hour), [0.5, 1.5, 2.5, 3.5]);
  assert.equal(r.leftover, 0.5);
});

test("the number of rolls is capped, and the result says so", () => {
  const w = world([table("t", "m", { hours: 0.0001 })]);
  const r = w.encounterRolls(walk(1, 1), { hoursADay: 8 }); // 80 000 rolls
  assert.equal(MAX_ENCOUNTER_ROLLS, 1000);
  assert.equal(r.rolls.length, 1000);
  assert.equal(r.capped, true);
  assert.equal(r.total, 80000);
  assert.ok(r.leftover >= 0 && r.leftover < 1);
  assert.equal(r.hours, 8);
  const under = w.encounterRolls(walk(1, 0.001), { hoursADay: 8 });
  assert.equal(under.rolls.length, 80);
  assert.equal(under.capped, false);
  assert.equal(under.total, 80);
  assert.equal(w.encounterRolls(walk(1e6, 1e-9), { hoursADay: 8 }).capped, false);
});

test("rollsAlong takes any function for the tables", () => {
  const t = { id: "x", travel: { hours: 2 } };
  const r = rollsAlong(walk(2, 0.125), { hoursADay: 8 }, (id) => (id === "m" ? t : null));
  assert.deepEqual(r.rolls.map((x) => [x.table, x.step, x.hour]), [[t, 2, 2]]);
});

test("parseChance", () => {
  assert.deepEqual(parseChance("1 in 6"), { on: 1, of: 6 });
  assert.deepEqual(parseChance("6 in 6"), { on: 6, of: 6 });
  assert.deepEqual(parseChance(" 2 in 10 "), { on: 2, of: 10 });
  for (const bad of ["7 in 6", "0 in 6", "1 in 0", "1in6", "1 in 6.5", "-1 in 6", "one in six", "1 in", "", "1 in 6 in 7", null, undefined, 16, {}]) assert.equal(parseChance(bad), null, String(bad));
});

test("a roll on a table: the chance first, then the die", () => {
  const t = { die: "d6", travel: { hours: 4, chance: "2 in 6" }, entries: [{ range: "1-3", text: "a" }, { range: 4, text: "b" }, { range: "5-6", text: "c" }] };
  const hit = rollTable(t, { random: faces(6, 2, 4) });
  assert.deepEqual(hit, { chance: { roll: 2, on: 2, of: 6 }, happens: true, roll: 4, entry: t.entries[1], index: 1, reason: null });
  const miss = rollTable(t, { random: faces(6, 3, 4) });
  assert.deepEqual(miss, { chance: { roll: 3, on: 2, of: 6 }, happens: false, roll: null, entry: null, index: null, reason: "chance" });
  assert.equal(rollTable(t, { random: faces(6, 1, 6) }).index, 2);
  assert.equal(rollTable(t, { random: faces(6, 1, 1) }).index, 0);
  const calls = [];
  rollTable(t, { random: () => { calls.push(1); return 0; } });
  assert.equal(calls.length, 2, "the chance, then the table");
  rollTable({ ...t, travel: { hours: 4 } }, { random: () => { calls.push(1); return 0; } });
  assert.equal(calls.length, 3, "no chance: one roll");
  assert.equal(rollTable({ ...t, travel: { hours: 4 } }, { random: faces(6, 5) }).chance, null);
});

test("the sides of the chance: n or less happens, above does not", () => {
  const t = { die: "d4", travel: { hours: 1, chance: "1 in 6" }, entries: [{ range: "1-4", text: "x" }] };
  assert.equal(rollTable(t, { random: faces(6, 1, 1) }).happens, true);
  assert.equal(rollTable(t, { random: faces(6, 2, 1) }).happens, false);
  assert.equal(rollTable(t, { random: faces(6, 6, 1) }).happens, false);
  const sure = { ...t, travel: { hours: 1, chance: "6 in 6" } };
  assert.equal(rollTable(sure, { random: faces(6, 6, 1) }).happens, true);
});

test("ranges with gaps and ranges that are not understood", () => {
  const t = { die: "d10", entries: [{ range: 1, text: "one" }, { range: "3-4", text: "three or four" }, { range: "x-y" }, { range: 0 }, { range: "5-3" }, { range: "8-9", text: "eight" }, null, { text: "no range" }] };
  const at = (n) => rollTable(t, { random: faces(10, n) });
  assert.equal(at(1).index, 0);
  assert.equal(at(3).index, 1);
  assert.equal(at(4).index, 1);
  assert.equal(at(9).index, 5);
  for (const n of [2, 5, 7, 10]) assert.deepEqual([at(n).happens, at(n).roll, at(n).entry, at(n).reason], [false, n, null, "none"], `a ${n}`);
  const overlap = { die: "d6", entries: [{ range: "1-3", text: "first" }, { range: "2-4", text: "second" }] };
  assert.equal(rollTable(overlap, { random: faces(6, 3) }).index, 0, "the first that holds");
});

test("sequence mode: the next entry not used, none when they are used up", () => {
  const t = { mode: "sequence", travel: { hours: 4 }, entries: [{ text: "a" }, { text: "b" }, { text: "c" }] };
  const random = () => { throw new Error("no die in a sequence"); };
  assert.deepEqual(rollTable(t, { random }), { chance: null, happens: true, roll: null, entry: t.entries[0], index: 0, reason: null });
  assert.equal(rollTable(t, { random, used: [0] }).index, 1);
  assert.equal(rollTable(t, { random, used: new Set([0, 2]) }).index, 1);
  assert.equal(rollTable(t, { random, used: [1] }).index, 0);
  const done = rollTable(t, { random, used: [0, 1, 2] });
  assert.deepEqual([done.happens, done.entry, done.index, done.reason], [false, null, null, "used"]);
  const used = [0];
  rollTable(t, { random, used });
  assert.deepEqual(used, [0], "used is not changed");
  const chancy = { ...t, travel: { hours: 4, chance: "1 in 6" } };
  const failed = rollTable(chancy, { random: faces(6, 4), used: [] });
  assert.deepEqual([failed.happens, failed.reason, failed.chance.roll], [false, "chance", 4]);
  assert.equal(rollTable(chancy, { random: faces(6, 1), used: [] }).index, 0);
});

test("a table that is not right does not throw", () => {
  const random = faces(6, 1, 1, 1, 1, 1, 1, 1, 1);
  for (const t of [null, undefined, 5, "t", [], {}, { entries: [] }, { die: "d6" }, { die: "d6", entries: "x" }, { die: "six", entries: [{ range: 1 }] }, { die: "d0", entries: [{ range: 1 }] },
    { mode: "random", die: "d6", entries: [{ range: 1 }] }, { mode: "sequence", entries: [null] }]) {
    const r = rollTable(t, { random });
    assert.equal(r.happens, t?.mode === "sequence" ? r.happens : false, JSON.stringify(t));
  }
  const bad = rollTable({ die: "d6", travel: { hours: 1, chance: "9 in 6" }, entries: [{ range: "1-6" }] }, { random });
  assert.deepEqual([bad.happens, bad.reason, bad.chance], [false, "chance", null]);
  assert.equal(rollTable({}, { random }).reason, "table");
});

test("random is required, and what it gives is kept inside the die", () => {
  assert.throws(() => rollTable({ die: "d6", entries: [{ range: "1-6" }] }), TypeError);
  assert.throws(() => rollTable({ die: "d6", entries: [{ range: "1-6" }] }, { random: 4 }), TypeError);
  const t = { die: "d6", entries: [{ range: "1-6" }] };
  for (const r of [-1, 1, 7, NaN, "x"]) { const roll = rollTable(t, { random: () => r }).roll; assert.ok(roll >= 1 && roll <= 6, String(r)); }
});

test("the rolls of a real journey, played with a die", () => {
  const w = trip(), route = w.route("ash", "end", TRAVELLER);
  const { rolls } = w.encounterRolls(route, { hoursADay: 8, leftover: 0.25 });
  const r = rolls.map((x) => w.rollTable(x.table, { random: faces(6, 1, 3, 3, 4) }));
  assert.deepEqual(r.map((x) => x.happens), [true, true, true]);
  assert.equal(r[0].chance.roll, 1);
  assert.equal(r[1].chance, null);
});

test("a tiny `hours` makes no loop of the size of the count", () => {
  for (const hours of [1e-12, 1e-300, Number.MIN_VALUE]) {
    const w = world([table("t", "m", { hours })]);
    const r = w.encounterRolls(walk(3, 1), { hoursADay: 8 });
    assert.equal(r.rolls.length, MAX_ENCOUNTER_ROLLS, String(hours));
    assert.equal(r.capped, true);
    assert.ok(Number.isSafeInteger(r.total) && r.total > 1000, `total ${r.total}`);
    assert.ok(r.leftover >= 0 && r.leftover < 1, `leftover ${r.leftover}`);
    assert.equal(r.hours, 24);
    assert.ok(r.rolls.every((x, i) => i === 0 || x.hour >= r.rolls[i - 1].hour));
  }
  const some = world([table("t", "m", { hours: 1e-12 })]).encounterRolls(walk(1, 1e-13), { hoursADay: 8 }); // 8e-13 hours: no whole roll
  assert.deepEqual([some.rolls.length, some.total, some.capped], [0, 0, false]);
});
