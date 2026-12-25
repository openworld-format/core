// OpenWorld Core: encounters on a journey (SPEC.md §10.8 `travel`, §13.11, informative).
// Which table counts where, when along a route a roll falls, and what a roll gives. Nothing here
// rolls dice by itself or keeps state: the caller brings the random function, the leftover and the
// entries used up. No DOM, no dependencies.

/** the most rolls `encounterRolls` lists for one journey: a world with `hours: 0.0001` on a long route would make millions */
export const MAX_ENCOUNTER_ROLLS = 1000;
const EPS = 1e-9; // a progress this close below a whole number has reached it (§13.11)
const tidy = (v) => Math.round(v * 1e9) / 1e9;
const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/** a chance, "<n> in <m>" (§10.8), as { on: n, of: m }; null when it is not that, or n < 1 or n > m */
export function parseChance(text) {
  const m = typeof text === "string" ? /^(\d{1,15}) in (\d{1,15})$/.exec(text.trim()) : null;
  if (!m) return null;
  const on = Number(m[1]), of = Number(m[2]);
  return on >= 1 && on <= of ? { on, of } : null;
}

/** the hours of a table's `travel`: a finite number above 0, else null */
const travelHours = (t) => (isObject(t?.travel) && Number.isFinite(t.travel.hours) && t.travel.hours > 0 ? t.travel.hours : null);

/** a die of `sides` faces from `random`, a function like Math.random; its answer is kept in [0, 1) */
const die = (random, sides) => {
  const r = Number(random());
  return 1 + Math.min(sides - 1, Math.floor((Number.isFinite(r) ? Math.min(Math.max(r, 0), 1) : 0) * sides));
};

/** the faces of a die written "d<N>", or null */
export const facesOf = (text) => { const m = typeof text === "string" ? /^d([1-9]\d{0,8})$/.exec(text) : null; return m ? Number(m[1]) : null; };

/** whether an entry's `range` (an integer ≥ 1, or "<from>-<to>") holds a result */
function inRange(range, roll) {
  if (Number.isInteger(range)) return range >= 1 && range === roll;
  const m = typeof range === "string" ? /^(\d{1,15})(?:-(\d{1,15}))?$/.exec(range.trim()) : null;
  if (!m) return false;
  const a = Number(m[1]), b = m[2] === undefined ? a : Number(m[2]);
  return a >= 1 && a <= b && roll >= a && roll <= b;
}

/** One roll on a table (§13.11 "A roll"): the chance of its `travel`, if it has one, then the table.
 *  `random` is a function like Math.random, REQUIRED (no default: the caller chooses). `used` holds the indexes of
 *  the entries already used, for `sequence` mode; it is not changed.
 *  Gives { chance: { roll, on, of } | null, happens, roll, entry, index, reason }: `roll` is the die result (null in
 *  `sequence` mode), `entry` the entry that happens and `index` its place in `entries`. When `happens` is false,
 *  `reason` says why: "chance" (the chance failed, or was written wrongly), "none" (no range holds the result),
 *  "used" (the sequence is used up) or "table" (no die, no entries, or a mode that is neither); else it is null.
 *  A malformed table gives "table"; it never throws. */
export function rollTable(table, { random, used } = {}) {
  if (typeof random !== "function") throw new TypeError("rollTable needs `random`, a function like Math.random");
  const out = (happens, extra) => ({ chance: null, happens, roll: null, entry: null, index: null, reason: null, ...extra });
  const none = (reason, chance = null) => out(false, { reason, chance });
  let chance = null;
  const written = isObject(table?.travel) ? table.travel.chance : undefined;
  if (written !== undefined && written !== null) {
    const c = parseChance(written);
    if (!c) return none("chance");
    chance = { roll: die(random, c.of), on: c.on, of: c.of };
    if (chance.roll > c.on) return none("chance", chance);
  }
  const entries = Array.isArray(table?.entries) ? table.entries : [];
  const mode = table?.mode ?? "roll";
  if (!entries.length || (mode !== "roll" && mode !== "sequence")) return none("table", chance);
  if (mode === "sequence") {
    const isUsed = (i) => (used instanceof Set ? used.has(i) : Array.isArray(used) && used.includes(i));
    const index = entries.findIndex((e, i) => !isUsed(i));
    return index < 0 ? none("used", chance) : out(true, { chance, entry: entries[index], index });
  }
  const faces = facesOf(table.die);
  if (!faces) return none("table", chance);
  const roll = die(random, faces);
  const index = entries.findIndex((e) => isObject(e) && inRange(e.range, roll));
  return index < 0 ? out(false, { chance, roll, reason: "none" }) : out(true, { chance, roll, entry: entries[index], index });
}

/** the pure part of `encounterRolls`: `tableOf(id)` gives the table that counts in a location (or null) */
export function rollsAlong(route, { hoursADay, leftover } = {}, tableOf) {
  const cells = route && Array.isArray(route.cells) ? route.cells : null;
  if (!cells || !Number.isFinite(hoursADay) || hoursADay <= 0) return null;
  if (!cells.every((c) => Number.isFinite(c?.days) && c.days >= 0)) return null;
  let progress = Number.isFinite(leftover) && leftover >= 0 && leftover < 1 ? leftover : 0;
  let elapsed = 0, total = 0;
  const rolls = [];
  for (let step = 1; step < cells.length; step++) { // the cell the route starts on costs nothing and adds nothing
    const spent = cells[step].days * hoursADay;
    const table = tableOf(cells[step].id), hours = travelHours(table);
    let add = hours ? spent / hours : 0;
    if (add > 0) {
      if (!Number.isFinite(add) || add > Number.MAX_SAFE_INTEGER) add = Number.MAX_SAFE_INTEGER; // beyond this a fraction of a roll is lost anyway
      const before = progress;
      progress += add;
      // the rolls that fall in this step, counted, not walked: the first when the progress reaches 1, then each time one more.
      // Only the room left in the list is looped over; `progress - n` is exact (a whole number taken from a float).
      const n = Math.floor(progress + EPS);
      total = Math.min(Number.MAX_SAFE_INTEGER, total + n);
      for (let k = 0; k < n && rolls.length < MAX_ENCOUNTER_ROLLS; k++) {
        const at = Math.min(1, Math.max(0, (1 - before + k) / add));
        rolls.push({ table, step, cell: cells[step], location: cells[step].id, hour: tidy(elapsed + at * spent) });
      }
      progress -= n;
    }
    elapsed += spent;
  }
  return { rolls, leftover: Number.isFinite(progress) && progress > 0 && progress < 1 ? progress : 0, hours: tidy(elapsed), capped: total > rolls.length, total };
}

/** the travel functions of a world. `w` is what readWorld knows: all, up, version. */
export function makeTravel(w, from015) {
  let byParent = null;
  /** the tables with `travel`, by parent, in the order of the objects */
  const tables = () => {
    if (!byParent) {
      byParent = new Map();
      if (from015) for (const o of w.all) if (o.type === "encounter-table" && isObject(o.travel) && o.parent && !byParent.has(o.parent)) byParent.set(o.parent, o);
    }
    return byParent;
  };
  /** the table with `travel` that counts in a location or place (§13.11 "Which table"): the first of those whose
   *  `parent` is the location, else of its group, else of the nearest location above that has one; or null */
  const travelTable = (id) => {
    for (const o of w.up(id)) { const t = tables().get(o.id); if (t) return t; }
    return null;
  };
  const encounterRolls = (route, options) => rollsAlong(route, options, travelTable);
  return { travelTable, encounterRolls, rollTable };
}
