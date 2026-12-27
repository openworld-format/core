// OpenWorld Core: light on a plan (SPEC.md §7.8, §10.11, §13.12, informative).
// How lit a place is, what a light source is, and how the cells of an assembled level are lit by the sources that
// burn. It builds on the level route.js assembles (§13.6, §13.10): the same cells, the same neighbours, the same
// passages drawn in a side. Nothing here is written in the world: which sources burn, which doors are open, which
// hidden passages are found and whether it is day come in as the state of play. No DOM, no dependencies.
import "./shape.js";

const S = globalThis.DMShape;
/** the most work `lightOnMap` does for one plan: each bucket looked at, each cell tried by a source, and each bucket or
 *  side a line of light walks counts one. A drawn cell of a source that would spend more than what is left of it, or
 *  three quarters of the whole, is left out (`truncated`, `skipped` in the result), and the cells with the smallest
 *  reach go first. Plans of a few thousand cells with dozens of lamps need a few tens of thousands; the bound is
 *  under 100 ms. */
export const MAX_LIGHT_WORK = 3000000;
const EPS = 1e-9; // distances closer than this are equal; widths of a cell
const DELTA = 1e-6; // the shift of the two copies of a line (§13.12), in widths of a cell
const PAD = 4 * DELTA; // what a bucket search adds, so that a shifted copy is never missed
const RANK = { dark: 0, dim: 1, bright: 2 };
const LEVELS = ["dark", "dim", "bright"];
const STATED = new Set(["bright", "dim", "dark", "daylight"]);
/** the usual reaches of a `source` (§10.11), in feet */
const USUAL = { candle: [5, 10], lamp: [15, 45], lantern: [30, 60], torch: [20, 40], brazier: [20, 40], fireplace: [20, 40], campfire: [20, 40] };
const FT = 0.3048;
const tidy = (v) => Math.round(v * 1e9) / 1e9;
const DOORS = new Set(["door", "gate", "trapdoor"]);
const reach = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const key = (bx, by) => bx * 2097152 + by; // a bucket of one width of a cell
const COARSE = 8; // a coarse bucket is 8 × 8 of those: a line across empty space is looked at in 1/8 of the steps

/** the light of a world. `w` is what readWorld knows: all, up, get, locationOf, version, from015, from04, plan. */
export function makeLight(w) {
  const { plan } = w;
  const sources = new Map();

  /** the `light` (§7.8) a location says, after inheritance: `bright`, `dim`, `dark` or `daylight`; null when it is
   *  unstated, that is, when no location from it upwards (its group included) says one. From 0.19 a location may say
   *  `{ day?, night? }`: when the nearest one that says anything does, the result is `lightHalves(id)`, `{ day, night }`. */
  function lightOf(id) {
    if (!w.from015) return null;
    for (const o of w.up(id)) {
      if (o.type !== "location") continue;
      if (STATED.has(o.light)) return o.light;
      if (halvesOf(o.light)) return lightHalves(id);
    }
    return null;
  }

  /** `{ day, night }` of a `light` that is an object (§7.8, from 0.19): each a level or undefined; null when it is not one that says a half */
  function halvesOf(l) {
    if (!l || typeof l !== "object" || Array.isArray(l)) return null;
    const day = Object.hasOwn(RANK, l.day) ? l.day : undefined, night = Object.hasOwn(RANK, l.night) ? l.night : undefined;
    return day || night ? { day, night } : null;
  }
  /** what one location says for one half of the day: a level, or undefined when it says nothing for it */
  const halfOf = (l, half) => {
    if (typeof l === "string" && STATED.has(l)) return l === "daylight" ? (half === "day" ? "bright" : "dark") : l;
    return halvesOf(l)?.[half];
  };
  /** the light of a place for the day and for the night (§7.8, from 0.19): `{ day, night }`, each `bright`, `dim`, `dark` or null
   *  when no location from it upwards says that half. The two halves are inherited each on its own. */
  function lightHalves(id) {
    const out = { day: null, night: null };
    if (!w.from015) return out;
    for (const half of ["day", "night"]) {
      for (const o of w.up(id)) {
        if (o.type !== "location") continue;
        const v = halfOf(o.light, half);
        if (v) { out[half] = v; break; }
      }
    }
    return out;
  }

  /** a light source (§10.11): { source, bright, dim, unit, lit, fixed } with the usual reaches applied and both reaches in
   *  `unit` (the one written, `ft` without one; a usual reach is in feet and is converted); `lit` as the world starts
   *  it. Null for what is not one: not a fixture or a loot, no `light` object, or neither a known `source` nor a reach.
   *  A `dim` below `bright` is taken as `bright`. Never throws. */
  function lightSource(id) {
    if (sources.has(id)) return sources.get(id);
    const o = w.get(id), l = o?.light;
    let out = null;
    if (w.from015 && (o?.type === "fixture" || o?.type === "loot")) {
      const r = reachesOf(l);
      if (r) out = { ...r, lit: l.lit !== false, fixed: l.fixed === true };
    }
    sources.set(id, out);
    return out;
  }
  /** { source, bright, dim, unit } of a `light` object (§10.11) with the usual reaches applied, or null when it is not one */
  function reachesOf(l) {
    if (!l || typeof l !== "object" || Array.isArray(l)) return null;
    const source = typeof l.source === "string" && Object.hasOwn(USUAL, l.source) ? l.source : null;
    const unit = l.unit === "m" ? "m" : "ft", usual = source ? USUAL[source].map((v) => (unit === "m" ? tidy(v * FT) : v)) : null;
    let bright = reach(l.bright), dim = reach(l.dim);
    if (!source && bright === null && dim === null) return null;
    if (bright === null) bright = usual ? usual[0] : 0;
    if (dim === null) dim = usual ? usual[1] : bright;
    return { source, bright, dim: Math.max(dim, bright), unit };
  }

  // ---------- the state of play (Appendix A) ----------
  /** `flags` as a function (key) => value, or undefined where nothing is recorded; a plain object works too */
  const reader = (flags) => (typeof flags === "function" ? (k) => flags(k) ?? undefined : (k) => (flags && typeof flags === "object" && Object.hasOwn(flags, k) ? flags[k] : undefined));
  /** whether a source burns (§10.11): `<id>:lit` if recorded, else its `lit`; a `fixed` source goes by its `lit` alone; a loot taken (`<id>:done`) does not */
  const burns = (o, src, flag) => {
    if (o.type === "loot" && flag(`${o.id}:done`)) return false;
    const set = src.fixed ? undefined : flag(`${o.id}:lit`);
    return set === undefined || set === null ? src.lit : !!set;
  };
  /** whether a passage is open to light (§13.12): an `opening` always; else `<passage>:open` if recorded, else its `closure` (§9.1) */
  const isOpen = (p, flag) => {
    if (p.nature === "opening") return true;
    const set = flag(`${p.id}:open`);
    if (set !== undefined && set !== null) return !!set;
    return (p.closure || (DOORS.has(p.nature) && w.from04 ? "closed" : "open")) === "open";
  };
  /** whether a passage is still hidden (§13.12): it has a hidden side (§9.2) and has been neither found from either end
   *  nor revealed (the event of `revealed_by` of a hidden side is done) */
  const isHidden = (p, flag) => {
    const hidden = ["a", "b"].map((e) => p[`side_${e}`]).filter((side) => side?.visibility === "hidden");
    if (!hidden.length || ["a", "b"].some((e) => flag(`${p.id}:${e}:found`))) return false;
    return !hidden.some((side) => side.revealed_by && side.revealed_by !== "other-side" && flag(`${side.revealed_by}:done`));
  };

  // ---------- where the sources are on a level (§13.12 "Where a source is") ----------
  const byLocation = new Map(), order = new Map();
  let listed = false;
  /** the sources by the location that holds them (the nearest location above, a passage's `a`), in the order of the objects */
  const sourcesAt = (loc) => {
    if (!listed) {
      listed = true;
      w.all.forEach((o, k) => { order.set(o.id, k); });
      for (const o of w.all) if (lightSource(o.id)) { const l = w.locationOf(o.id); if (l) { if (!byLocation.has(l)) byLocation.set(l, []); byLocation.get(l).push(o); } }
    }
    return byLocation.get(loc) || [];
  };
  /** the first level of a group's map, in the order `levels` declares, on which one of its parts has a cell: where an
   *  undrawn source of the group is (§13.12). Cached. */
  const groupLevels = new Map();
  const groupLevel = (G) => {
    if (!groupLevels.has(G)) {
      const M = w.mapOf(G), parts = w.placedOn(G).filter((o) => !o.template), declared = Array.isArray(w.get(M)?.levels) ? w.get(M).levels.map((l) => l.key) : [null];
      groupLevels.set(G, declared.find((key) => parts.some((o) => (o.level ?? null) === key && plan.mapOn(M, key).byHolder.has(o.id))));
    }
    return groupLevels.get(G);
  };
  /** the cells of level m where source o, held by location `loc`, is: where it, or its nearest ancestor object that is
   *  drawn, is drawn (on the cell even if a child placed on the map covers it); else the middle cell of the cells of its
   *  location, every cell counting as one that can be entered, or for a group those of its parts (on the first of their levels
   *  that has any); none when the location has no cell */
  function cellsOfSource(m, o, loc) {
    const holder = w.get(loc);
    if (w.isGroup(loc)) {
      if (groupLevel(loc) !== m.level) return [];
      const cells = w.placedOn(loc).flatMap((p) => m.byHolder.get(p.id) || []).sort((a, b) => a - b);
      return cells.length ? [plan.middle(m, cells, false, loc, true)] : [];
    }
    const sh = w.shapeOf(loc), origin = loc === m.M ? { x: 0, y: 0 } : holder.origin;
    for (const a of w.up(o.id)) {
      if (a.type === "location") break;
      const named = S.glyphsFor(holder.legend, a.id).length > 0;
      if (named) return !sh || !origin || m.sf ? [] : S.cellsOfId(sh, holder.legend, a.id).map(([x, y]) => m.index.get(`${origin.x + x},${origin.y + y}`)).filter((i) => i !== undefined);
    }
    const held = m.byHolder.get(loc) || [];
    return held.length ? [plan.middle(m, held, false, loc, true)] : [];
  }

  // ---------- the geometry of a level that does not depend on the state of play (cached) ----------
  function geometry(m) {
    if (m.lightGeo) return m.lightGeo;
    const K = m.k, n = m.n, cx = new Float64Array(n), cy = new Float64Array(n);
    const cellBuckets = new Map(), sideBuckets = new Map(), coarse = new Set();
    let minBx = Infinity, maxBx = -Infinity, minBy = Infinity, maxBy = -Infinity;
    for (let i = 0; i < n; i++) {
      [cx[i], cy[i]] = plan.gridOf(m, i).centre(m.x[i], m.y[i]);
      const bx = Math.floor(cx[i]), by = Math.floor(cy[i]), k = key(bx, by);
      if (!cellBuckets.has(k)) cellBuckets.set(k, []);
      cellBuckets.get(k).push(i);
      minBx = Math.min(minBx, bx); maxBx = Math.max(maxBx, bx); minBy = Math.min(minBy, by); maxBy = Math.max(maxBy, by);
    }
    // the sides that are, or can be, closed (§13.12 "What stops it"): ends, whether closed for good, the passages that can open it
    const ax = [], ay = [], bx2 = [], by2 = [], fixed = [], passages = [];
    const addSide = (i, d, shut, ps) => {
      const e = plan.gridOf(m, i).edge(m.x[i], m.y[i], m.dirs[d]), id = ax.length;
      ax.push(e[0]); ay.push(e[1]); bx2.push(e[2]); by2.push(e[3]); fixed.push(shut ? 1 : 0); passages.push(ps);
      for (let u = Math.floor((Math.min(e[0], e[2]) - PAD) / COARSE); u <= Math.floor((Math.max(e[0], e[2]) + PAD) / COARSE); u++)
        for (let v = Math.floor((Math.min(e[1], e[3]) - PAD) / COARSE); v <= Math.floor((Math.max(e[1], e[3]) + PAD) / COARSE); v++) coarse.add(key(u, v));
      for (let u = Math.floor(Math.min(e[0], e[2]) - PAD); u <= Math.floor(Math.max(e[0], e[2]) + PAD); u++)
        for (let v = Math.floor(Math.min(e[1], e[3]) - PAD); v <= Math.floor(Math.max(e[1], e[3]) + PAD); v++) {
          const k = key(u, v);
          if (!sideBuckets.has(k)) sideBuckets.set(k, []);
          sideBuckets.get(k).push(id);
        }
    };
    for (let i = 0; i < n; i++) for (let d = 0; d < K; d++) {
      const j = m.nb[i * K + d];
      if (j < 0) { addSide(i, d, true, null); continue; } // the edge of the plan, a wall
      if (j < i) continue; // the same side, seen from j
      const hi = m.holder[i], hj = m.holder[j];
      if (hi === hj || (hi !== m.M && hj !== m.M && m.neighbourSet(hi).has(hj))) continue; // one location, or neighbours: open
      const ps = m.across(i, d, j).map((c) => c.p);
      addSide(i, d, !ps.length, ps.length ? ps : null);
    }
    const dynamic = [];
    passages.forEach((ps, id) => { if (ps) dynamic.push(id); });
    // the buckets of cells that are not empty, for a source whose reach holds more buckets than there are
    const occupied = [...cellBuckets].map(([k, list]) => [Math.floor(cx[list[0]]), Math.floor(cy[list[0]]), list]);
    return (m.lightGeo = { occupied, coarse, cx, cy, cellBuckets, sideBuckets, ax: Float64Array.from(ax), ay: Float64Array.from(ay), bx: Float64Array.from(bx2), by: Float64Array.from(by2),
      fixed: Uint8Array.from(fixed), closedIds: Uint32Array.from(ax.keys()), passages, dynamic, bounds: [minBx, maxBx, minBy, maxBy], stamp: new Int32Array(ax.length), stamped: 0 });
  }

  /** whether the line between the centres of two cells is clear (§13.12 "The straight line"): not along a closed side,
   *  and at least one of its two copies, shifted a tiny way to either side, meets none. `ctx.work` counts what is walked:
   *  the buckets looked at, or, when the line is longer than the plan has sides, the closed sides all tried; and the sides tried. */
  function clear(g, closed, ctx, px, py, qx, qy) {
    const dx = qx - px, dy = qy - py, len = Math.hypot(dx, dy);
    if (len < EPS) return true;
    const x0 = Math.min(px, qx) - PAD, x1 = Math.max(px, qx) + PAD, y0 = Math.min(py, qy) - PAD, y1 = Math.max(py, qy) + PAD;
    // first a look in coarse buckets: when none of those the line passes through has a side, it is clear
    let coarseHit = false;
    for (let u = Math.floor(x0 / COARSE); u <= Math.floor(x1 / COARSE) && !coarseHit; u++) {
      const lo = Math.max(Math.min(px, qx), u * COARSE - PAD), hi = Math.min(Math.max(px, qx), (u + 1) * COARSE + PAD);
      let ya, yb;
      if (Math.abs(dx) < EPS) { ya = Math.min(py, qy); yb = Math.max(py, qy); } else { ya = py + ((lo - px) * dy) / dx; yb = py + ((hi - px) * dy) / dx; }
      const a = Math.floor((Math.min(ya, yb) - PAD) / COARSE), b = Math.floor((Math.max(ya, yb) + PAD) / COARSE);
      ctx.work += b - a + 1;
      for (let v = a; v <= b; v++) if (g.coarse.has(key(u, v))) { coarseHit = true; break; }
    }
    if (!coarseHit) return true;
    const near = [];
    const u0 = Math.floor(x0), u1 = Math.floor(x1), v0 = Math.floor(y0), v1 = Math.floor(y1);
    if (u1 - u0 + v1 - v0 + 2 > g.closedIds.length) {
      // a long line across few sides: no walk through the empty buckets, the sides are looked at one by one
      ctx.work += g.closedIds.length;
      for (const id of g.closedIds) if (closed[id] && Math.max(g.ax[id], g.bx[id]) >= x0 && Math.min(g.ax[id], g.bx[id]) <= x1 && Math.max(g.ay[id], g.by[id]) >= y0 && Math.min(g.ay[id], g.by[id]) <= y1) near.push(id);
    } else {
      // the buckets the segment passes through, with a little to spare, each side once
      const stamp = ++g.stamped;
      for (let u = u0; u <= u1; u++) {
        const lo = Math.max(Math.min(px, qx), u - PAD), hi = Math.min(Math.max(px, qx), u + 1 + PAD);
        let ya, yb;
        if (Math.abs(dx) < EPS) { ya = Math.min(py, qy); yb = Math.max(py, qy); } else { ya = py + ((lo - px) * dy) / dx; yb = py + ((hi - px) * dy) / dx; }
        const a = Math.floor(Math.min(ya, yb) - PAD), b = Math.floor(Math.max(ya, yb) + PAD);
        ctx.work += b - a + 1;
        for (let v = a; v <= b; v++) {
          const list = g.sideBuckets.get(key(u, v));
          if (list) for (const id of list) if (closed[id] && g.stamp[id] !== stamp) { g.stamp[id] = stamp; near.push(id); }
        }
      }
    }
    ctx.work += near.length;
    if (!near.length) return true;
    const nx = (-dy / len) * DELTA, ny = (dx / len) * DELTA;
    let plus = true, minus = true;
    for (const id of near) {
      const ax = g.ax[id], ay = g.ay[id], bx = g.bx[id], by = g.by[id];
      // the line runs along the side: both ends of the side on it, and more than one point in common
      const ca = (dx * (ay - py) - dy * (ax - px)) / len, cb = (dx * (by - py) - dy * (bx - px)) / len;
      if (Math.abs(ca) <= EPS && Math.abs(cb) <= EPS) {
        const ta = ((ax - px) * dx + (ay - py) * dy) / len, tb = ((bx - px) * dx + (by - py) * dy) / len;
        if (Math.min(len, Math.max(ta, tb)) - Math.max(0, Math.min(ta, tb)) > EPS) return false;
      }
      if (plus && meets(px + nx, py + ny, qx + nx, qy + ny, ax, ay, bx, by)) plus = false;
      if (minus && meets(px - nx, py - ny, qx - nx, qy - ny, ax, ay, bx, by)) minus = false;
      if (!plus && !minus) return false;
    }
    return true;
  }

  /** the own level of a place for a party's time of day (`day`: true by day, false by night, else unknown): its half of the light (§7.8, PLAY.md §8.4),
   *  or, with no party (or a place whose two halves differ), the level when both halves agree; -1 when unstated */
  function ownLevel(id, day) {
    const h = lightHalves(id), l = day === true ? h.day : day === false ? h.night : h.day === h.night ? h.day : null;
    return l ? RANK[l] : -1;
  }

  /** the plan: the cells of level `level` of map `mapId` with how lit each is, from what `state` says.
   *  See the README for the shape of `state` and of the result. Null when the map is unknown. */
  function lightOnMap(mapId, level, state) {
    const M = w.get(mapId) && mapId;
    if (!M) return null;
    const lv = level === undefined ? (Array.isArray(w.get(M).levels) ? w.get(M).levels[0]?.key ?? null : null) : level;
    const m = plan.mapOn(M, lv), flag = reader(state?.flags), n = m.n;
    const ownOf = new Map(), own = new Int8Array(n);
    for (let i = 0; i < n; i++) {
      const h = m.holder[i];
      if (!ownOf.has(h)) ownOf.set(h, ownLevel(h, state?.day));
      own[i] = ownOf.get(h);
    }
    const level_ = Int8Array.from(own), used = [];
    const grid = w.inherit(M, "grid"), gunit = plan.validGrid(grid) && Object.hasOwn(plan.METRES, grid.unit) ? grid.unit : null;
    const spreads = !!gunit && !m.sf;
    let truncated = false, skipped = 0;
    const ctx = { work: 0 };
    if (spreads && w.from015) {
      const width = grid.size * plan.METRES[gunit]; // one width of a cell, in metres
      // the burning sources on this level, in the order of the objects: those held by a place with cells here (or the map's
      // own, whose cells may all be covered), and those of the groups that have parts here
      const holders = new Set([m.M, ...m.byHolder.keys()]);
      for (const h of [...holders]) for (let o = w.get(h)?.parent && w.get(w.get(h).parent), seen = new Set(); o && w.isGroup(o) && !seen.has(o.id); seen.add(o.id), o = w.get(o.parent)) holders.add(o.id);
      const burning = [], seen = new Set();
      for (const h of holders) {
        for (const o of sourcesAt(h)) {
          const src = lightSource(o.id);
          if (!src || !burns(o, src, flag) || seen.has(o.id)) continue;
          const f = (src.unit === "m" ? 1 : FT) / width, rb = src.bright * f, rd = src.dim * f; // reaches in widths of a cell
          if (rd < 0.5 - EPS) continue; // a reach of less than half a cell lights nothing (§13.12 "Large scales")
          const cells = cellsOfSource(m, o, h);
          if (cells.length) { seen.add(o.id); burning.push({ o, src, cells, rb, rd }); }
        }
      }
      // the lights a party carries (PLAY.md §8.4): each a source at the middle cell of the party's place (or of the nearest place above that has cells here)
      const carried = Array.isArray(state?.carried) ? state.carried : [];
      carried.forEach((c, k) => {
        const src = reachesOf(c), at = typeof c?.place === "string" ? w.up(c.place) : [];
        if (!src) return;
        for (const a of at) {
          const held = a.type === "location" && (a.id === m.M ? m.byHolder.get(m.M) : m.byHolder.get(a.id));
          if (!held?.length) continue;
          const f = (src.unit === "m" ? 1 : FT) / (grid.size * plan.METRES[gunit]), rb = src.bright * f, rd = src.dim * f;
          if (rd < 0.5 - EPS) break;
          const o = { id: `carried:${k}` };
          order.set(o.id, Number.MAX_SAFE_INTEGER - carried.length + k);
          burning.push({ o, src, cells: [plan.middle(m, held, false, a.id, true)], rb, rd });
          break;
        }
      });
      burning.sort((a, b) => order.get(a.o.id) - order.get(b.o.id));
      if (burning.length) {
        const g = geometry(m), closed = Uint8Array.from(g.fixed);
        for (const id of g.dynamic) closed[id] = g.passages[id].some((p) => isOpen(p, flag) && !isHidden(p, flag)) ? 0 : 1;
        const [minBx, maxBx, minBy, maxBy] = g.bounds;
        // every drawn cell is a source of its own (§13.12), counted whole or not at all: what it raises is kept aside until it
        // is done. A cell may spend what is left of the bound, but no more than three quarters of it; one that would spend more is given up, and the
        // next ones go on, so that the whole stays within the bound.
        const spread = new Map();
        // the drawn cells with the smallest reach first (the order of the objects among equals): a large source that is too
        // dear to spread does not starve the small ones after it. The result does not depend on the order but for what is left out.
        const units = burning.flatMap((b) => b.cells.map((s) => ({ ...b, s }))).sort((a, b) => a.rd - b.rd);
        for (const { o, s, rb, rd } of units) {
          const limit = ctx.work + Math.min(MAX_LIGHT_WORK - ctx.work, MAX_LIGHT_WORK * 0.75);
          if (ctx.work >= MAX_LIGHT_WORK || ctx.work >= limit) { truncated = true; skipped++; continue; }
          const raised = [], sx = g.cx[s], sy = g.cy[s];
          let done = true;
          const try_ = (c) => {
            ctx.work++;
            if (own[c] < 0) return;
            const d = Math.hypot(g.cx[c] - sx, g.cy[c] - sy);
            const need = rb > 0 && d <= rb + EPS ? 2 : d <= rd + EPS ? 1 : 0;
            if (!need || level_[c] >= need) return;
            if (c === s || clear(g, closed, ctx, sx, sy, g.cx[c], g.cy[c])) raised.push(c, need);
          };
          const u0 = Math.max(minBx, Math.floor(sx - rd - EPS)), u1 = Math.min(maxBx, Math.floor(sx + rd + EPS)), v0 = Math.max(minBy, Math.floor(sy - rd - EPS)), v1 = Math.min(maxBy, Math.floor(sy + rd + EPS)); // as wide as the test of the distance
          if (u1 >= u0 && v1 >= v0) {
            scan: if ((u1 - u0 + 1) * (v1 - v0 + 1) <= g.occupied.length) {
              for (let u = u0; u <= u1; u++) for (let v = v0; v <= v1; v++) {
                ctx.work++;
                const list = g.cellBuckets.get(key(u, v));
                if (list) for (const c of list) { try_(c); if (ctx.work > limit) { done = false; break scan; } }
              }
            } else for (const [u, v, list] of g.occupied) { // few cells in a wide reach: the buckets that have any
              ctx.work++;
              if (u >= u0 && u <= u1 && v >= v0 && v <= v1) for (const c of list) { try_(c); if (ctx.work > limit) { done = false; break scan; } }
            }
          }
          if (!done || ctx.work > limit) { truncated = true; skipped++; continue; }
          for (let r = 0; r < raised.length; r += 2) if (level_[raised[r]] < raised[r + 1]) level_[raised[r]] = raised[r + 1];
          if (!spread.has(o.id)) { const entry = { id: o.id, cells: [], bright: tidy(rb * grid.size), dim: tidy(rd * grid.size), unit: gunit }; spread.set(o.id, entry); used.push(entry); }
          spread.get(o.id).cells.push({ x: m.x[s], y: m.y[s] });
        }
        used.sort((a, b) => order.get(a.id) - order.get(b.id));
        for (const u of used) u.cells.sort((a, b) => a.y - b.y || a.x - b.x);
      }
    }
    const cells = Array.from({ length: n }, (_, i) => ({ x: m.x[i], y: m.y[i], id: m.holder[i], own: own[i] < 0 ? null : LEVELS[own[i]], light: level_[i] < 0 ? null : LEVELS[level_[i]] }));
    // the light at the middle cell of a place (PLAY.md §8.4); null when the place has no cell on this level or is unstated
    const atPlace = (id) => {
      const held = m.byHolder.get(id);
      return held?.length ? cells[plan.middle(m, held, false, id, true)].light : null;
    };
    return { map: M, level: lv, spreads, cells, sources: used, truncated, skipped, work: ctx.work, at: (x, y) => { const i = m.index.get(`${x},${y}`); return i === undefined ? null : cells[i].light; }, atPlace };
  }

  return { lightOf, lightHalves, lightSource, lightOnMap, ownLevel, lightReach: reachesOf };
}

/** whether two closed segments have a point in common (the second is a closed side) */
function meets(px, py, qx, qy, ax, ay, bx, by) {
  const cr = (ux, uy, vx, vy) => ux * vy - uy * vx;
  const d1 = cr(qx - px, qy - py, ax - px, ay - py), d2 = cr(qx - px, qy - py, bx - px, by - py);
  if ((d1 > 0 && d2 > 0) || (d1 < 0 && d2 < 0)) return false;
  const d3 = cr(bx - ax, by - ay, px - ax, py - ay), d4 = cr(bx - ax, by - ay, qx - ax, qy - ay);
  return !((d3 > 0 && d4 > 0) || (d3 < 0 && d4 < 0));
}
