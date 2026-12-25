// Small worlds for the play tests (not a test file). Version 0.18, the answers worked out by hand.
import { replay } from "../src/play.js";

export const ZERO = "0".repeat(64);
export const clone = (v) => structuredClone(v);
export const deepFreeze = (v) => { if (v && typeof v === "object" && !Object.isFrozen(v)) { Object.freeze(v); for (const k of Object.values(v)) deepFreeze(k); } return v; };

/** a world of `objects` under a root `m` (bounded, so rooms with shapes stand side by side) */
export const world = (objects, { grid = { size: 5, unit: "ft" }, version = "0.18", info = {} } = {}) => ({
  format: "openworld", version, world: { title: "Test", ...(grid ? { grid } : {}), ...info },
  objects: [{ id: "m", type: "location", bounded: false }, ...objects],
});
/** a play file for a world, with the characters and the log */
export const playOf = (w, log, extra = {}) => ({
  format: "openworld-play", play: "0.3", world: { title: w.world.title, version: w.version, sha256: ZERO }, ...extra, log,
});
export const room = (id, x, y, shape, extra = {}) => ({ id, type: "location", parent: "m", origin: { x, y }, shape, ...extra });

export const CHARACTERS = [
  { id: "aria", name: "Aria", characteristics: { pace: { size: 24, unit: "mi" }, darkvision: { size: 60, unit: "ft" } } },
  { id: "bram", name: "Bram", characteristics: { pace: { size: 18, unit: "mi" } } },
  { id: "cole", name: "Cole" },
];

/**
 * The guard room and the passage beyond it, as PLAY.md §8.4 has them (a brazier on cell 0, a door between cells 3 and 4), with one of
 * every kind of object for the actions: loot, traps, events, a table in sequence mode with a template, a group of goblins, an npc,
 * a clue, a document with a clue, a locked door, a hidden chest.
 */
export const hall = () => world([
  room("guard", 0, 0, "B..D", { light: "dark", legend: { B: "brazier", D: "door" }, bounded: true }),
  room("beyond", 4, 0, "D.....", { light: "dark", legend: { D: "door" }, bounded: true }),
  { id: "cellar", type: "location", parent: "m" },
  { id: "group", type: "location", parent: "m", group: true },
  { id: "shell", type: "location", parent: "m", access: "passages" },
  { id: "shell-room", type: "location", parent: "shell" },
  { id: "door", type: "passage", a: "guard", b: "beyond", nature: "door" },
  { id: "locked-door", type: "passage", a: "guard", b: "cellar", nature: "door", closure: "locked" },
  { id: "barred-door", type: "passage", a: "beyond", b: "cellar", nature: "door", closure: "barred" },
  { id: "secret", type: "passage", a: "cellar", b: "shell-room", nature: "door", side_a: { visibility: "hidden", revealed_by: "alarm" }, side_b: { visibility: "hidden" } },
  { id: "brazier", type: "fixture", parent: "guard", light: { source: "brazier" } },
  { id: "torch", type: "loot", parent: "guard", light: { source: "torch", lit: false }, items: [{ name: "Torch" }] },
  { id: "lamp", type: "fixture", parent: "guard", light: { source: "lamp", fixed: true, lit: false } },
  { id: "rock", type: "fixture", parent: "guard" },
  { id: "coffer", type: "loot", parent: "guard", items: [{ name: "Gem", quantity: 3 }, { name: "Rope" }], coins: { gp: 5 }, light: { source: "candle", lit: false } },
  { id: "hidden-chest", type: "loot", parent: "beyond", visibility: "hidden", items: [{ name: "Ruby" }] },
  { id: "pit", type: "trap", parent: "beyond", detect: { skill: "Perception", dc: 12 }, effect: "A pit." },
  { id: "dart", type: "trap", parent: "beyond", resets: true },
  { id: "alarm", type: "event", parent: "guard" },
  { id: "market", type: "event", parent: "guard", repeat: "each" },
  { id: "wolf-t", type: "mob", template: true, creatures: [{ name: "Wolf", count: 3 }] },
  { id: "omens", type: "encounter-table", parent: "guard", mode: "sequence", entries: [{ text: "wolves", mob: "wolf-t" }, { text: "nothing" }, { text: "an ogre", mob: "ogre" }] },
  { id: "omens-roll", type: "encounter-table", parent: "guard", die: "d6", entries: [{ range: "1-6", text: "nothing" }] },
  { id: "goblins", type: "mob", parent: "guard", name: "Goblins", creatures: [{ name: "Goblin", count: 4 }, { name: "Chief" }] },
  { id: "ogre", type: "mob", parent: "guard", creatures: [{ name: "Ogre" }] },
  { id: "ogre-purse", type: "loot", parent: "ogre", items: [{ name: "Purse" }] },
  { id: "ann", type: "npc", parent: "guard", name: "Ann" },
  { id: "note", type: "clue", parent: "guard", content: "A note." },
  { id: "letter", type: "document", parent: "guard", text: "Dear Ann" },
  { id: "letter-clue", type: "clue", parent: "letter", content: "The vault is under the mill." },
  { id: "hoard", type: "loot", parent: "beyond", items: [{ name: "Cup", quantity: 2 }, { name: "Plate", quantity: 2 }], coins: { gp: 9 } },
]);

/** the start of most tests: two parties, in the guard room and beyond */
export const START = [
  { do: "form", party: "company", characters: ["aria", "bram"], place: "guard" },
  { do: "form", party: "scouts", characters: ["cole"], place: "beyond" },
];
export const gameOf = (log = START, w = hall()) => {
  const g = replay(w, playOf(w, log, { characters: CHARACTERS }));
  if (g.error) throw new Error(`${g.error.where}: ${g.error.reason}`);
  return g;
};
export const objectOf = (g, id) => g.world.objects.find((o) => o.id === id);

/** SPEC §13.11 / PLAY.md §8.2: ash, a road of two cells, a forest cell and a village on grassland, on a hex map of 6 mi cells */
export const trip = () => world([
  { id: "ash", type: "location", parent: "m", site: "village", origin: { x: 0, y: 0 } },
  { id: "road", type: "location", parent: "m", origin: { x: 1, y: 0 }, shape: "..\n>" },
  { id: "forest", type: "location", parent: "m", origin: { x: 3, y: 0 }, shape: ".\n>", ground: "forest" },
  { id: "end", type: "location", parent: "m", site: "village", origin: { x: 4, y: 0 }, ground: "grassland" },
  { id: "wolf-t", type: "mob", template: true, creatures: [{ name: "Wolf", count: 3 }] },
  { id: "t-road", type: "encounter-table", parent: "road", die: "d6", travel: { hours: 4, chance: "1 in 6" }, entries: [{ range: "1-6", text: "a cart" }] },
  { id: "t-forest", type: "encounter-table", parent: "forest", die: "d6", travel: { hours: 2 }, entries: [{ range: "1-3", text: "wolves", mob: "wolf-t" }, { range: "4-6", text: "birdsong" }] },
], { grid: { size: 6, unit: "mi" }, info: { day: { dawn: "06:00", dusk: "18:00" } } });
export const TRAVEL = { pace: { size: 24, unit: "mi" }, day: 8, slow: 2 };
