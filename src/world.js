// OpenWorld Core: reading a world as the spec defines it (SPEC.md §6, §7.5, §8.6, §8.7, §11, §13).
// No DOM and no file system: give it the parsed .owf document.
import "./shape.js";
import { surface, layOn } from "./surface.js";
import { makeRoutes } from "./route.js";
import { makeTravel } from "./travel.js";
import { makeLight } from "./light.js";

const S = globalThis.DMShape;

/** natures that are in the floor or ceiling when their side goes up or down (§8.7, from 0.6) */
export const FLOOR_NATURES = new Set(["stairs", "ladder", "trapdoor", "dumbwaiter", "lift", "shaft"]);

/** the five ways a kind of ground moves (§7.6, from 0.11) */
export const MOVES = ["open", "difficult", "wade", "swim", "impassable"];
/** the built-in kinds of ground (§7.6): how each moves, and its suggested colour (none for the
 *  terrain kinds drawn over their location's ground) */
export const BUILTIN_KINDS = Object.freeze({
  grassland: { moves: "open", color: "#9cc96f" },
  farmland: { moves: "open", color: "#d3cf7a" },
  heath: { moves: "difficult", color: "#a8935e" },
  scrub: { moves: "difficult", color: "#8a9c5c" },
  forest: { moves: "difficult", color: "#4f8a45" },
  hills: { moves: "open", color: "#c9b083" },
  mountains: { moves: "difficult", color: "#9a8b7e" },
  marsh: { moves: "difficult", color: "#86a596" },
  desert: { moves: "open", color: "#e3cf96" },
  snow: { moves: "difficult", color: "#f2f4f5" },
  water: { moves: "swim", color: "#6fa8d6" },
  paved: { moves: "open", color: "#a7a39c" },
  difficult: { moves: "difficult" },
  "shallow-water": { moves: "wade", color: "#8cc3e8" },
  "deep-water": { moves: "swim", color: "#3f74b5" },
  impassable: { moves: "impassable" },
});

/** whether format version a is older than b ("0.5" < "0.10") */
export function older(a, b) {
  const [x, y] = String(a).split(".").map(Number), [u, v] = String(b).split(".").map(Number);
  return x < u || (x === u && y < v);
}

/** the newest version of the format this core reads (SPEC 0.19); older ones are read as they always were */
export const FORMAT_VERSION = "0.19";

/** whether a mob or an npc is defeated (SPEC §10.1, from 0.18): not alive, not conscious, or captured. Derived, never written. */
export const defeated = (o) => !!o && (o.alive === false || o.conscious === false || o.captured === true);

const TIME = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;
/** a time of day "HH:MM" as minutes since midnight, or null when it is not one */
export function minutesOf(text) {
  const m = typeof text === "string" ? TIME.exec(text) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
/** minutes since midnight (0 to 1439) as "HH:MM" */
export function timeText(minutes) {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
/** the day of a world (SPEC §5.2, from 0.17): { dawn, dusk, dawnMinutes, duskMinutes }, "06:00" and "18:00" for what is not
 *  written, and for a `day` that is not valid (a `dawn` that is not before the `dusk`) */
export function dayOf(doc) {
  const d = doc?.world?.day, use = !!d && typeof d === "object" && !Array.isArray(d);
  let dawn = minutesOf(use ? d.dawn ?? "06:00" : "06:00"), dusk = minutesOf(use ? d.dusk ?? "18:00" : "18:00");
  if (dawn === null || dusk === null || dawn >= dusk) { dawn = 360; dusk = 1080; }
  return { dawn: timeText(dawn), dusk: timeText(dusk), dawnMinutes: dawn, duskMinutes: dusk };
}
/** whether an object is a creature that may be at large in a game's copy: a mob or an npc without a parent (SPEC §5.3) */
const isAtLarge = (o) => (o.type === "mob" || o.type === "npc") && !o.parent && !o.template;
/** the mobs and npcs of a game's copy that have no `parent` (SPEC §5.3): their whereabouts are unknown, they are not drawn,
 *  not a root, not a template, and listed for the GM. Takes the parsed world or what `readWorld` gives; in the order of the objects. */
export function atLarge(world) {
  const list = Array.isArray(world?.all) ? world.all : Array.isArray(world?.objects) ? [...resolve(world.objects).values()] : [];
  return list.filter(isAtLarge);
}

/** the objects by id, template instances resolved (§11): the template's attributes without
 *  `template` and `id`, then the instance's own, key by key. The first object wins a duplicate id. */
export function resolve(objects) {
  const raw = new Map();
  for (const o of objects) if (!raw.has(o.id)) raw.set(o.id, o);
  const byId = new Map();
  for (const o of raw.values()) {
    const t = o.from && raw.get(o.from);
    if (t) { const { template, id, ...base } = t; byId.set(o.id, { ...base, ...o }); } else byId.set(o.id, o);
  }
  return byId;
}

/** a world, indexed: what consumers compute from it (§13) */
export function readWorld(doc) {
  const version = String(doc.version || "0.1");
  const byId = resolve(doc.objects || []);
  const get = (id) => byId.get(id);
  const all = [...byId.values()].filter((o) => !o.template);
  const children = new Map();
  for (const o of all) if (o.parent) { if (!children.has(o.parent)) children.set(o.parent, []); children.get(o.parent).push(o); }
  const passages = all.filter((o) => o.type === "passage");
  const root = all.find((o) => o.type === "location" && !o.parent) || null;

  // up the parent chain, nearest first; stops on a loop
  function* up(id) { for (let o = get(id), seen = new Set(); o && !seen.has(o.id); seen.add(o.id), o = get(o.parent)) yield o; }
  const ancestors = (id) => [...up(id)].slice(1).reverse();
  const breadcrumb = (id) => [...up(id)].reverse();
  const within = (id, anc) => { for (const o of up(id)) if (o.id === anc) return true; return false; };
  const inherit = (id, key) => { for (const o of up(id)) if (o[key] !== undefined) return o[key]; return doc.world?.[key]; };
  /** §13.1: the first location following parent from the object itself; a passage's a end */
  const locationOf = (id) => { for (const o of up(id)) { if (o.type === "location") return o.id; if (o.type === "passage") return o.a; } return null; };

  // ---------- groups (§7.7, from 0.12) ----------
  /** whether a location is a group: its places are parts of it, laid on its parent's map */
  const isGroup = (o) => { o = typeof o === "string" ? get(o) : o; return !!o && o.type === "location" && o.group === true && !older(version, "0.12"); };
  /** the group a location is a part of, or null */
  const groupOf = (id) => { const p = get(get(id)?.parent); return isGroup(p) ? p.id : null; };
  /** the map a placed location is on: its parent, or, through groups, the nearest ancestor that is
   *  not a group (§8.6). Its `origin` is on that map's grid. */
  const mapOf = (id) => { const seen = new Set([id]); let p = get(get(id)?.parent); while (isGroup(p) && !seen.has(p.id)) { seen.add(p.id); p = get(p.parent); } return p && !isGroup(p) ? p.id : null; };
  /** the locations placed on P's map: its children with an origin, and the parts of its groups */
  const placedOn = (P, seen = new Set([P])) => (children.get(P) || []).flatMap((o) => o.type !== "location" ? [] : isGroup(o) ? (seen.has(o.id) ? [] : placedOn(o.id, seen.add(o.id))) : o.origin ? [o] : []);
  /** a location's ground: its own; a part without one has its group's (§7.7) */
  const groundOf = (id) => { const seen = new Set(); for (let o = get(id); o && !seen.has(o.id); o = isGroup(o.parent) ? get(o.parent) : null) { seen.add(o.id); if (o.ground) return o.ground; } return null; };

  // ---------- maps that join up with themselves (§8.10, from 0.14) ----------
  const surfaces = new Map();
  /** the surface of location id's map (a cylinder, a sphere), or null when the map is flat */
  const surfaceOf = (id) => {
    if (!surfaces.has(id)) surfaces.set(id, older(version, "0.14") ? null : surface(get(id)?.surface));
    return surfaces.get(id);
  };

  const shapes = new Map();
  // a location's shape; a site with an origin and no shape stands on one cell (§7.4, from 0.9), or
  // on the cells of its footprint (from 0.12)
  const isSiteMark = (o) => !!o && o.type === "location" && !o.shape && !!o.site && !!o.origin;
  const gridHex = (pid) => {
    const P = get(pid);
    if (P?.shape) return S.parse(P.shape).hex;
    const sib = placedOn(pid).find((c) => c.shape || (c.footprint && !older(version, "0.12")));
    return sib ? S.parse(sib.shape ?? sib.footprint).hex : false;
  };
  const shapeOf = (id) => {
    const o = get(id);
    if (!o?.shape && !isSiteMark(o)) return null;
    if (!shapes.has(id)) {
      const sf = o.origin ? surfaceOf(mapOf(id)) : o.shape ? surfaceOf(id) : null;
      const sh = S.parse(o.shape ?? (o.footprint && !older(version, "0.12") ? o.footprint : S.siteText(!!sf || gridHex(mapOf(id)), o.origin.y)));
      shapes.set(id, sf && sh.hex ? layOn(sh, o.origin ?? { x: 0, y: 0 }, sf) : sh);
    }
    return shapes.get(id);
  };
  // ---------- entering a place without a passage (§7.2, from 0.9) ----------
  /** whether a location is a stand-in for a place the party does not know (`unknown: true`, see players.js): not a place to enter or list */
  const isUnknown = (id) => { const o = typeof id === "string" ? get(id) : id; return !!o && o.type === "location" && o.unknown === true; };
  const placesIn = (id) => (children.get(id) || []).filter((c) => c.type === "location" && !c.template && c.unknown !== true);
  /** the passages joining `from` to `id` or a place within it: [{ passage, end }], `end` the side within `id` */
  const waysInto = (id, from) => {
    const out = [];
    if (!from || from === id || within(from, id)) return out;
    for (const p of passages) for (const [e, o] of [["a", "b"], ["b", "a"]])
      if (p[o] === from && (p[e] === id || within(p[e], id))) out.push({ passage: p, end: e });
    return out;
  };
  /** the room a party going to `id` without a passage is put in: its `entry`, else the inner end of
   *  its first entrance (§13.3), else its first child; down to a place with no places inside */
  const entryOf = (id, seen = new Set()) => {
    const L = get(id);
    if (!L || seen.has(id) || !placesIn(id).length) return L ? id : null;
    seen.add(id);
    let r = L.entry && get(L.entry) && within(L.entry, id) && L.entry !== id ? L.entry : null;
    if (!r) for (const p of passages) {
      const ia = within(p.a, id) && p.a !== id, ib = within(p.b, id) && p.b !== id;
      if (ia !== ib) { r = ia ? p.a : p.b; break; }
    }
    return entryOf(r || placesIn(id)[0].id, seen);
  };
  /** where a party going to `id` from `from` without a passage arrives (§13.4): for a group (from
   *  0.12), the part of it beside where the party is, else the part nearest to it on the map, else
   *  its entry; for any other place, entryOf */
  const arrive = (id, from) => {
    if (!isGroup(id)) return entryOf(id);
    const parts = placedOn(id);
    if (from) {
      const beside = parts.find((o) => neighbours(o.id).some((n) => n.id === from));
      if (beside) return entryOf(beside.id);
      const F = get(from), fsh = F?.origin && mapOf(from) === mapOf(parts[0]?.id) ? shapeOf(from) : null;
      if (fsh) {
        const centre = (o) => { const sh = shapeOf(o.id); let n = 0, cx = 0, cy = 0; for (let y = 0; y < sh.h; y++) for (let x = 0; x < sh.rows[y].length; x++) if (sh.inside(x, y)) { const [a, b] = sh.centre(x, y); cx += a + o.origin.x; cy += b + o.origin.y * sh.rowH; n++; } return n ? [cx / n, cy / n] : [0, 0]; };
        // on a cylinder or a sphere, the middle of its cells in space
        const inSpace = (o) => { const sh = shapeOf(o.id), m = [0, 0, 0]; let n = 0; sh.rows.forEach((r, y) => [...r].forEach((g, x) => { const c = sh.inside(x, y) && sh.mapCell(x, y); if (c) { sh.surface.position(...c).forEach((v, i) => (m[i] += v)); n++; } })); return m.map((v) => v / (n || 1)); };
        const middle = fsh.surface ? inSpace : centre, f = middle(F);
        const near = parts.filter((o) => shapeOf(o.id)).map((o) => [middle(o).reduce((a, v, i) => a + (v - f[i]) ** 2, 0), o]).sort((a, b) => a[0] - b[0])[0];
        if (near) return entryOf(near[1].id);
      }
    }
    return entryOf(id);
  };

  // a corner door is settled by the other end's cell when both rooms are placed on one grid
  const across = (p, end) => {
    const here = get(p[end]), there = get(p[end === "a" ? "b" : "a"]);
    // the other end is in a site on one cell beside this place: the edge they share (§7.4)
    const map = here?.origin ? mapOf(here.id) : null;
    if (here?.origin && there && !(there.origin && mapOf(there.id) === map))
      for (const o of up(there.id)) if (o.origin && mapOf(o.id) === map && isSiteMark(o)) return S.acrossFn(shapeOf(here.id), here.origin, shapeOf(o.id), o.origin, ".");
    if (!here?.origin || !there?.origin || mapOf(there.id) !== map || (here.level ?? null) !== (there.level ?? null) || !shapeOf(there.id)) return null;
    return S.acrossFn(shapeOf(here.id), here.origin, shapeOf(there.id), there.origin, S.glyphsFor(there.legend, p.id));
  };
  /** what the shape at end `end` says of passage p (§8.7): { gridDir, direction, reason } */
  const derive = (p, end) => {
    const loc = get(p[end]), sh = shapeOf(p[end]);
    if (!sh) return { gridDir: null, direction: null, reason: "absent" };
    const r = S.derive(sh, loc.legend, p.id, inherit(loc.id, "orientation")?.up, across(p, end));
    // on a sphere the side's direction depends on the cell it is on (§8.10)
    if (r.gridDir && sh.surface) r.direction = compassOf(loc.id, ...S.cellsOfId(sh, loc.legend, p.id)[0], r.gridDir);
    return r;
  };
  /** the direction of an end: written, or derived from the shape (§9.3) */
  const direction = (p, end) => p[`side_${end}`]?.direction || derive(p, end).direction || null;
  /** whether the end is in the floor or ceiling: stairs and the like going up or down, from 0.6 */
  const inFloor = (p, end) => !older(version, "0.6") && FLOOR_NATURES.has(p.nature) && ["up", "down"].includes(p[`side_${end}`]?.direction);
  /** the grid edge an end is drawn in, or null when it is in the floor or not on the plan (§8.7);
   *  a corner the shape cannot settle takes the edge that matches the written compass direction */
  const wallEdge = (p, end) => {
    if (inFloor(p, end)) return null;
    const r = derive(p, end);
    if (r.gridDir || (r.reason !== "ambiguous" && r.reason !== "floor")) return r.gridDir;
    const loc = get(p[end]), sh = shapeOf(p[end]), up_ = inherit(loc.id, "orientation")?.up;
    const cells = S.cellsOfId(sh, loc.legend, p.id), w = p[`side_${end}`]?.direction;
    // from 0.12, a written compass direction also puts a passage on that side of a cell that has no
    // outer edge there: a cave mouth in the side of a hex of mountain (§8.7)
    const open = !older(version, "0.12");
    if (r.reason !== "ambiguous" && !open) return null;
    return sh.dirs.find((d) => (open || cells.every(([x, y]) => S.outward(sh, x, y).includes(d))) && (sh.surface ? compassOf(loc.id, ...cells[0], d) : S.toCompass(d, up_)) === w) || null;
  };

  // ---------- kinds of ground (§7.6) ----------
  const declared = (!older(version, "0.11") && doc.world?.kinds) || {};
  const kindCache = new Map();
  /** a kind of ground by name: { key, name, moves, color, description, notes, builtin, declared },
   *  the world's declaration over the built-in one, key by key; null for an unknown name */
  const kind = (key) => {
    if (!key) return null;
    if (kindCache.has(key)) return kindCache.get(key);
    const b = Object.hasOwn(BUILTIN_KINDS, key) ? BUILTIN_KINDS[key] : null, d = Object.hasOwn(declared, key) ? declared[key] : null;
    const k = b || d ? { key, name: key, ...b, ...d, builtin: !!b, declared: !!d } : null;
    if (k && !MOVES.includes(k.moves)) k.moves = "open";
    kindCache.set(key, k);
    return k;
  };
  /** every kind of this world: the built-in ones, then the ones it declares */
  const kinds = () => [...new Set([...Object.keys(BUILTIN_KINDS), ...Object.keys(declared)])].map(kind);
  /** how the party moves on a location's ground (§7.6): from 0.11 its ground's kind; "open" before,
   *  or with no ground */
  const movesOn = (id) => (older(version, "0.11") ? null : kind(groundOf(id))?.moves) || "open";

  // ---------- unbounded places and their neighbours (§7.5, §13.2, from 0.10) ----------
  /** whether location id is bounded: its own `bounded`, else its nearest ancestor's, else true;
   *  always true in a world of a version before 0.10 */
  const bounded = (id) => older(version, "0.10") || inherit(id, "bounded") !== false;
  const nbCache = new Map();
  // which location each cell of a map that joins up belongs to: "x,y" -> id
  const onCells = new Map();
  const cellsOn = (map, level) => {
    const key = `${level ?? ""}|${map}`;
    if (!onCells.has(key)) {
      const m = new Map();
      for (const o of placedOn(map)) {
        const sh = o.template || (o.level ?? null) !== level ? null : shapeOf(o.id);
        if (sh?.surface) sh.rows.forEach((r, y) => [...r].forEach((g, x) => { const c = sh.inside(x, y) && sh.mapCell(x, y); if (c) m.set(c.join(), o.id); }));
      }
      onCells.set(key, m);
    }
    return onCells.get(key);
  };
  /** the compass direction of side `dir` of cell (x, y) of location id's shape (§8.5); on a sphere
   *  (§8.10), every way from the north pole is south, and from the south pole north */
  const compassOf = (id, x, y, dir) => {
    const sh = shapeOf(id), up_ = inherit(id, "orientation")?.up, c = sh?.surface && sh.mapCell(x, y);
    if (!c) return S.toCompass(dir, up_);
    if (sh.surface.form === "sphere" && (c[1] === 0 || c[1] === sh.surface.height - 1)) return c[1] === 0 ? "s" : "n";
    return S.toCompass(sh.surface.side(...c, dir), up_);
  };
  /** the neighbours of an unbounded placed location: the unbounded locations placed on the same
   *  map (from 0.12 through groups), on the same level, sharing an edge with it. [{ id, edges: [{ x, y, dir }], directions }]:
   *  the shared edges in L's own cells and grid directions, and their compass directions (§13.2) */
  const neighbours = (id) => {
    if (nbCache.has(id)) return nbCache.get(id);
    const out = [];
    nbCache.set(id, out);
    const L = get(id), sh = L?.type === "location" && L.origin && L.parent && !bounded(id) ? shapeOf(id) : null;
    if (!sh) return out;
    const up_ = inherit(id, "orientation")?.up;
    if (sh.surface) {
      const cells = cellsOn(mapOf(id), L.level ?? null), found = new Map();
      for (let y = 0; y < sh.h; y++) for (let x = 0; x < sh.rows[y].length; x++) {
        if (!sh.inside(x, y) || !sh.mapCell(x, y)) continue;
        for (const d of sh.dirs) {
          const c = sh.mapStep(x, y, d), o = c && cells.get(c.join());
          if (!o || o === id || bounded(o)) continue;
          if (!found.has(o)) found.set(o, []);
          found.get(o).push({ x, y, dir: d });
        }
      }
      for (const [o, edges] of found) out.push({ id: o, edges, directions: [...new Set(edges.map((e) => compassOf(L.id, e.x, e.y, e.dir)))] });
      return out;
    }
    for (const o of placedOn(mapOf(id))) {
      if (o.id === id || o.type !== "location" || o.template || !o.origin || (o.level ?? null) !== (L.level ?? null) || bounded(o.id)) continue;
      const osh = shapeOf(o.id);
      if (!osh || osh.hex !== sh.hex) continue;
      const edges = [];
      for (let y = 0; y < sh.h; y++) for (let x = 0; x < sh.rows[y].length; x++) {
        if (!sh.inside(x, y)) continue;
        for (const d of sh.dirs) {
          const [nx, ny] = sh.step(x, y, d);
          if (sh.inside(nx, ny)) continue;
          if (osh.inside(L.origin.x + nx - o.origin.x, L.origin.y + ny - o.origin.y)) edges.push({ x, y, dir: d });
        }
      }
      if (edges.length) out.push({ id: o.id, edges, directions: [...new Set(edges.map((e) => S.toCompass(e.dir, up_)))] });
    }
    return out;
  };

  /** §13.2: the passages with L as one end, seen from L */
  const exits = (L) => passages.filter((p) => p.a === L || p.b === L).flatMap((p) => (p.a === L && p.b === L ? ["a", "b"] : [p.a === L ? "a" : "b"]).map((here) => {
    const there = here === "a" ? "b" : "a", flow = p.flow || "both";
    return { passage: p, here, there, to: p[there], side: p[`side_${here}`] || {}, otherSide: p[`side_${there}`] || {},
      crossable: flow === "both" || flow === `${here}-to-${there}`, direction: direction(p, here) };
  }));
  /** §13.3: passages with exactly one end strictly inside L and the other outside it */
  const exitsThroughDescendants = (L) => passages.flatMap((p) => {
    const ia = p.a !== L && within(p.a, L), ib = p.b !== L && within(p.b, L);
    const oa = !within(p.a, L), ob = !within(p.b, L);
    return ia && ob ? [{ passage: p, inner: "a", outer: "b" }] : ib && oa ? [{ passage: p, inner: "b", outer: "a" }] : [];
  });
  /** §13.5: the clues whose targets include id */
  const cluesPointingTo = (id) => all.filter((o) => o.type === "clue" && (o.targets || []).includes(id));
  /** §13.6: the locations placed on P's grid, all levels together: its children with an origin and,
   *  from 0.12, the parts of its groups */
  const level = (P) => placedOn(P);
  /** §13.6: the levels of P, from the bottom up: [{ key, name, rooms }]. Without `levels`, one level
   *  with key and name null holding every placed child. A room naming no level of P is on none. */
  const levels = (P) => {
    const placed = level(P), declared = Array.isArray(get(P)?.levels) ? get(P).levels : null;
    if (!declared) return [{ key: null, name: null, rooms: placed }];
    return declared.map((l) => ({ key: l.key, name: l.name, rooms: placed.filter((o) => o.level === l.key) }));
  };
  /** the index (from the bottom) of the level location id is on among its parent's, or null */
  const levelIndex = (id) => {
    const o = get(id), ls = o?.parent && get(mapOf(id))?.levels;
    if (!Array.isArray(ls) || !o.origin) return null;
    const i = ls.findIndex((l) => l.key === o.level);
    return i < 0 ? null : i;
  };
  /** whether a passage goes up or down from its end `end`: "up", "down" or null. A side's own
   *  direction says it; failing that, the other side's, turned round. */
  const vertical = (p, end) => {
    const here = p[`side_${end}`]?.direction, there = p[`side_${end === "a" ? "b" : "a"}`]?.direction;
    if (here === "up" || here === "down") return here;
    return there === "up" ? "down" : there === "down" ? "up" : null;
  };
  /** For a world without levels: P's placed children grouped into the levels their passages imply,
   *  from the bottom up: [{ height, rooms: [ids] }], height 0 being the lowest group found first.
   *  Rooms joined by passages that are not up or down share a level; a passage going up from one
   *  room puts the other one level higher. Null when no passage goes up or down between them. */
  const inferLevels = (P) => {
    const rooms = level(P), ids = new Set(rooms.map((o) => o.id));
    const inside = passages.filter((p) => ids.has(p.a) && ids.has(p.b) && p.a !== p.b);
    if (!inside.some((p) => vertical(p, "a"))) return null;
    // groups joined without going up or down
    const group = new Map(rooms.map((o) => [o.id, o.id]));
    const find = (x) => (group.get(x) === x ? x : (group.set(x, find(group.get(x))), group.get(x)));
    for (const p of inside) if (!vertical(p, "a")) group.set(find(p.a), find(p.b));
    // heights from the up and down passages, group by group, in file order
    const steps = new Map();
    for (const p of inside) {
      const v = vertical(p, "a");
      if (!v) continue;
      const [ga, gb] = [find(p.a), find(p.b)], d = v === "up" ? 1 : -1;
      if (ga === gb) continue;
      if (!steps.has(ga)) steps.set(ga, []);
      if (!steps.has(gb)) steps.set(gb, []);
      steps.get(ga).push([gb, d]);
      steps.get(gb).push([ga, -d]);
    }
    const height = new Map();
    for (const o of rooms) {
      const g = find(o.id);
      if (height.has(g)) continue;
      height.set(g, 0);
      const queue = [g];
      while (queue.length) {
        const x = queue.shift();
        for (const [y, d] of steps.get(x) || []) if (!height.has(y)) { height.set(y, height.get(x) + d); queue.push(y); }
      }
    }
    const byHeight = new Map();
    for (const o of rooms) {
      const h = height.get(find(o.id));
      if (!byHeight.has(h)) byHeight.set(h, []);
      byHeight.get(h).push(o.id);
    }
    const min = Math.min(...byHeight.keys());
    return [...byHeight.keys()].sort((x, y) => x - y).map((h) => ({ height: h - min, rooms: byHeight.get(h) }));
  };

  // ---------- routes (§13.10, from 0.14) ----------
  /** the quickest way between two places of a hex map, for a traveller: `route(from, to, { pace, slow, swim })`
   *  gives { map, level, from, to, cells, steps, cost, distance, days }, or null. `routeResult` gives
   *  { route, reason } and `routePlaces(map, level, traveller)` the places that can be an end, `routeMaps(place)` the maps to travel on from one. See route.js. */
  const { route, routeResult, routePlaces, routeMaps, plan } = makeRoutes({ get, up, within, inherit, locationOf, passages, isGroup, mapOf, placedOn, movesOn, kind, shapeOf, surfaceOf, neighbours, wallEdge });

  // ---------- encounters on a journey (§10.8, §13.11, from 0.15) ----------
  /** `travelTable(id)`: the table with `travel` that counts in a place; `encounterRolls(route, { hoursADay, leftover })`:
   *  the rolls a journey makes; `rollTable(table, { random, used })`: one roll. See travel.js. */
  const { travelTable, encounterRolls, rollTable } = makeTravel({ all, up }, !older(version, "0.15"));

  // ---------- light (§7.8, §10.11, §13.12, from 0.15) ----------
  /** `lightOf(id)`: the light a place says, after inheritance, or null; `lightSource(id)`: the light source an object is, or null;
   *  `lightOnMap(map, level, { day, flags })`: how lit each cell of a level is. See light.js. */
  const { lightOf, lightHalves, lightSource, lightOnMap, ownLevel, lightReach } = makeLight({ all, up, get, locationOf, inherit, shapeOf, isGroup, mapOf, placedOn, plan, from015: !older(version, "0.15"), from04: !older(version, "0.4") });

  /** the day (SPEC §5.2): { dawn, dusk, dawnMinutes, duskMinutes }; and whether the world is a game's copy (§5.3) */
  const day = dayOf(doc), game = doc.world?.game && typeof doc.world.game === "object" ? doc.world.game : null;
  /** the mobs and npcs with no parent: only in a game's copy, listed for the GM, never drawn */
  const loose = all.filter(isAtLarge);

  return { doc, version, day, game, atLarge: loose, byId, get, all, children: (id) => children.get(id) || [], passages, root,
    ancestors, breadcrumb, within, inherit, locationOf, shapeOf, surfaceOf, compassOf, isSiteMark, isGroup, groupOf, isUnknown, placesIn, mapOf, placedOn, groundOf, waysInto, entryOf, arrive, kind, kinds, movesOn, bounded, neighbours, across, derive, direction, inFloor, wallEdge,
    exits, exitsThroughDescendants, cluesPointingTo, level, levels, levelIndex, vertical, inferLevels, route, routeResult, routePlaces, routeMaps, travelTable, encounterRolls, rollTable, lightOf, lightHalves, lightOwn: ownLevel, lightReach, lightSource, lightOnMap };
}
