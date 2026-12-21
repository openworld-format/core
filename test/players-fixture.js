// A small farm for the hand-written tests of the player view: a kitchen with a locked door to an unexplored hall, a secret door
// to a vault and a hidden chest. Not a test file.
export const farm = () => ({
  format: "openworld", version: "0.15",
  world: { title: "The farm", system: "dnd5e", description: "DM only", grid: { size: 5, unit: "ft" }, orientation: { up: "n" } },
  objects: [
    { id: "farm", type: "location", name: "The Farm", notes: "the farmer is a lich", light: "dim" },
    { id: "house", type: "location", parent: "farm", name: "Farmhouse", access: "passages", shape: "...............\n...............\n...............", origin: { x: 0, y: 0 } },
    { id: "kitchen", type: "location", parent: "house", name: "Kitchen", description: "A warm kitchen.", origin: { x: 5, y: 0 }, notes: "trapdoor under the rug",
      shape: ".....\nD.L.S\n.C...", legend: { D: "kitchen-hall", L: "lamp", S: "kitchen-vault", C: "chest" }, conditions: ["smoky"] },
    { id: "hall", type: "location", parent: "house", name: "The Great Hall", description: "Banners hang here.", origin: { x: 0, y: 0 }, shape: ".....\n....D\n.....", legend: { D: "kitchen-hall" } },
    { id: "vault", type: "location", parent: "house", name: "The Lich's Vault", origin: { x: 10, y: 0 }, shape: ".....\nS....\n.....", legend: { S: "kitchen-vault" } },
    { id: "kitchen-hall", type: "passage", a: "kitchen", b: "hall", name: "Door to the Great Hall", nature: "door", closure: "locked", lock: { skill: "Thieves' tools", dc: 15 }, key: ["chest"],
      description: "A heavy oak door.", side_a: { label: "west wall" } },
    { id: "kitchen-vault", type: "passage", a: "kitchen", b: "vault", name: "Secret door to the vault", nature: "door", closure: "closed", description: "A door behind the dresser.",
      side_a: { visibility: "hidden", discovery: { skill: "Investigation", dc: 17 }, description: "The dresser swings aside." } },
    { id: "chest", type: "loot", parent: "kitchen", name: "Iron chest", description: "Bound in iron.", visibility: "hidden", discovery: { skill: "Perception", dc: 12 }, container: "chest", items: [{ name: "Ring of Wishes", catalog: "x:ring" }], coins: { gp: 500 } },
    { id: "lamp", type: "fixture", parent: "kitchen", name: "Oil lamp", description: "A lamp.", light: { source: "lamp", lit: false }, interactions: "pull the lever" },
    { id: "cook", type: "npc", parent: "kitchen", name: "Mabel", description: "The cook.", role: "secret agent", goals: "kill the king" },
    { id: "fiend", type: "mob", parent: "vault", name: "Pit fiend", creatures: [{ name: "Pit Fiend" }] },
  ],
});
