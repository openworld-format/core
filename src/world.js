// OpenWorld Core: reading a world as the spec defines it (SPEC.md §6, §8.7, §11, §13).
// No DOM and no file system: give it the parsed .owf document.
import "./shape.js";

const S = globalThis.DMShape;

/** natures that are in the floor or ceiling when their side goes up or down (§8.7, from 0.6) */
export const FLOOR_NATURES = new Set(["stairs", "ladder", "trapdoor", "dumbwaiter", "lift", "shaft"]);

/** whether format version a is older than b ("0.5" < "0.10") */
export function older(a, b) {
  const [x, y] = String(a).split(".").map(Number), [u, v] = String(b).split(".").map(Number);
  return x < u || (x === u && y < v);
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

  const shapes = new Map();
  const shapeOf = (id) => {
    const o = get(id);
    if (!o?.shape) return null;
    if (!shapes.has(id)) shapes.set(id, S.parse(o.shape));
    return shapes.get(id);
  };
  // a corner door is settled by the other end's cell when both rooms are placed on one grid
  const across = (p, end) => {
    const here = get(p[end]), there = get(p[end === "a" ? "b" : "a"]);
    if (!here?.origin || !there?.origin || here.parent !== there.parent || !shapeOf(there.id)) return null;
    return S.acrossFn(shapeOf(here.id), here.origin, shapeOf(there.id), there.origin, S.glyphFor(there.legend, p.id));
  };
  /** what the shape at end `end` says of passage p (§8.7): { gridDir, direction, reason } */
  const derive = (p, end) => {
    const loc = get(p[end]), sh = shapeOf(p[end]);
    if (!sh) return { gridDir: null, direction: null, reason: "absent" };
    return S.derive(sh, loc.legend, p.id, inherit(loc.id, "orientation")?.up, across(p, end));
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
    if (r.gridDir || r.reason !== "ambiguous") return r.gridDir;
    const loc = get(p[end]), sh = shapeOf(p[end]), up_ = inherit(loc.id, "orientation")?.up;
    const cells = S.cells(sh, S.glyphFor(loc.legend, p.id)), w = p[`side_${end}`]?.direction;
    return sh.dirs.find((d) => cells.every(([x, y]) => S.outward(sh, x, y).includes(d)) && S.toCompass(d, up_) === w) || null;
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
  /** §13.6: the child locations placed on P's grid */
  const level = (P) => (children.get(P) || []).filter((o) => o.type === "location" && o.origin);

  return { doc, version, byId, get, all, children: (id) => children.get(id) || [], passages, root,
    ancestors, breadcrumb, within, inherit, locationOf, shapeOf, across, derive, direction, inFloor, wallEdge,
    exits, exitsThroughDescendants, cluesPointingTo, level };
}
