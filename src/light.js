// OpenWorld Core: light on a plan (SPEC.md §7.8, §10.11, §13.12, informative).
// How lit a place is, what a light source is, and how the cells of an assembled level are lit by the sources that
// burn. It builds on the level route.js assembles (§13.6, §13.10): the same cells, the same neighbours, the same
// passages drawn in a side. Nothing here is written in the world: which sources burn, which doors are open, which
// hidden passages are found and whether it is day come in as the state of play. No DOM, no dependencies.
import "./shape.js";

const S = globalThis.DMShape;
/** the most work `lightOnMap` does for one plan: each bucket of the plan looked at and each cell tried by a source
 *  counts one. Past it, the sources not yet spread are left out (`truncated`, `skipped` in the result). Plans of a
 *  few thousand cells with dozens of lamps need a few tens of thousands. */
export const MAX_LIGHT_WORK = 1000000;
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

/** the light of a world. `w` is what readWorld knows: all, up, get, locationOf, version, from015, from04, plan. */
export function makeLight(w) {
  const { plan } = w;
  const sources = new Map();

  /** the `light` (§7.8) a location says, after inheritance: `bright`, `dim`, `dark` or `daylight`; null when it is
   *  unstated, that is, when no location from it upwards (its group included) says one */
  function lightOf(id) {
    if (!w.from015) return null;
    for (const o of w.up(id)) if (o.type === "location" && STATED.has(o.light)) return o.light;
    return null;
  }

  /** a light source (§10.11): { source, bright, dim, unit, lit, fixed } with the usual reaches applied and both reaches in
   *  `unit` (the one written, `ft` without one; a usual reach is in feet and is converted); `lit` as the world starts
   *  it. Null for what is not one: not a fixture or a loot, no `light` object, or neither a known `source` nor a reach.
   *  A `dim` below `bright` is taken as `bright`. Never throws. */
  function lightSource(id) {
    if (sources.has(id)) return sources.get(id);
    const o = w.get(id), l = o?.light;
    let out = null;
    if (w.from015 && (o?.type === "fixture" || o?.type === "loot") && l && typeof l === "object" && !Array.isArray(l)) {
      const source = typeof l.source === "string" && Object.hasOwn(USUAL, l.source) ? l.source : null;
      const unit = l.unit === "m" ? "m" : "ft", usual = source ? USUAL[source].map((v) => (unit === "m" ? tidy(v * FT) : v)) : null;
      let bright = reach(l.bright), dim = reach(l.dim);
      if (source || bright !== null || dim !== null) {
        if (bright === null) bright = usual ? usual[0] : 0;
        if (dim === null) dim = usual ? usual[1] : bright;
        out = { source, bright, dim: Math.max(dim, bright), unit, lit: l.lit !== false, fixed: l.fixed === true };
      }
    }
    sources.set(id, out);
    return out;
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
  /** whether a passage is still hidden: a side hidden and not revealed by its event, and not found from either end */
  const isHidden = (p, flag) => ["a", "b"].some((e) => p[`side_${e}`]?.visibility === "hidden" && !(p[`side_${e}`].revealed_by && p[`side_${e}`].revealed_by !== "other-side" && flag(`${p[`side_${e}`].revealed_by}:done`)))
    && !["a", "b"].some((e) => flag(`${p.id}:${e}:found`));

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
  /** the cells of level m where source o is: where it, or its nearest ancestor object that is drawn, is drawn;
   *  else the middle cell of its location, every cell counting as one that can be entered; none when the location has no cell */
  function cellsOfSource(m, o, loc) {
    const holder = w.get(loc), held = m.byHolder.get(loc) || [];
    if (!held.length) return [];
    for (const a of w.up(o.id)) {
      if (a.type === "location") break;
      const g = S.glyphFor(holder.legend, a.id);
      if (g) return held.filter((i) => m.glyph[i] === g);
    }
    return [plan.middle(m, held, false, loc, true)];
  }

  // ---------- the geometry of a level that does not depend on the state of play (cached) ----------
  function geometry(m) {
    if (m.lightGeo) return m.lightGeo;
    const K = m.k, n = m.n, cx = new Float64Array(n), cy = new Float64Array(n);
    const cellBuckets = new Map(), sideBuckets = new Map();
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
    return (m.lightGeo = { cx, cy, cellBuckets, sideBuckets, ax: Float64Array.from(ax), ay: Float64Array.from(ay), bx: Float64Array.from(bx2), by: Float64Array.from(by2),
      fixed: Uint8Array.from(fixed), passages, dynamic, bounds: [minBx, maxBx, minBy, maxBy], stamp: new Int32Array(ax.length), stamped: 0 });
  }

  /** whether the line between the centres of two cells is clear (§13.12 "The straight line"): not along a closed side,
   *  and at least one of its two copies, shifted a tiny way to either side, meets none */
  function clear(g, closed, px, py, qx, qy) {
    const dx = qx - px, dy = qy - py, len = Math.hypot(dx, dy);
    if (len < EPS) return true;
    // the buckets the segment passes through, with a little to spare, each side once
    const x0 = Math.min(px, qx) - PAD, x1 = Math.max(px, qx) + PAD;
    const near = [];
    const stamp = ++g.stamped;
    for (let u = Math.floor(x0); u <= Math.floor(x1); u++) {
      const lo = Math.max(Math.min(px, qx), u - PAD), hi = Math.min(Math.max(px, qx), u + 1 + PAD);
      let ya, yb;
      if (Math.abs(dx) < EPS) { ya = Math.min(py, qy); yb = Math.max(py, qy); } else { ya = py + ((lo - px) * dy) / dx; yb = py + ((hi - px) * dy) / dx; }
      for (let v = Math.floor(Math.min(ya, yb) - PAD); v <= Math.floor(Math.max(ya, yb) + PAD); v++) {
        const list = g.sideBuckets.get(key(u, v));
        if (list) for (const id of list) if (closed[id] && g.stamp[id] !== stamp) { g.stamp[id] = stamp; near.push(id); }
      }
    }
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

  /** the plan: the cells of level `level` of map `mapId` with how lit each is, from what `state` says.
   *  See the README for the shape of `state` and of the result. Null when the map is unknown. */
  function lightOnMap(mapId, level, state) {
    const M = w.get(mapId) && mapId;
    if (!M) return null;
    const lv = level === undefined ? (Array.isArray(w.get(M).levels) ? w.get(M).levels[0]?.key ?? null : null) : level;
    const m = plan.mapOn(M, lv), flag = reader(state?.flags), n = m.n;
    const day = state?.day === true ? "bright" : state?.day === false ? "dark" : null;
    // the cell's own level, by its location: -1 when unstated
    const ownOf = new Map(), own = new Int8Array(n);
    for (let i = 0; i < n; i++) {
      const h = m.holder[i];
      if (!ownOf.has(h)) { const l = lightOf(h); ownOf.set(h, l === "daylight" ? (day ? RANK[day] : -1) : l ? RANK[l] : -1); }
      own[i] = ownOf.get(h);
    }
    const level_ = Int8Array.from(own), used = [];
    const grid = w.inherit(M, "grid"), gunit = plan.validGrid(grid) && Object.hasOwn(plan.METRES, grid.unit) ? grid.unit : null;
    const spreads = !!gunit && !m.sf;
    let truncated = false, skipped = 0, work = 0;
    if (spreads && w.from015) {
      const width = grid.size * plan.METRES[gunit]; // one width of a cell, in metres
      // the burning sources on this level, in the order of the objects
      const burning = [];
      for (const h of m.byHolder.keys()) {
        for (const o of sourcesAt(h)) {
          const src = lightSource(o.id);
          if (!src || !burns(o, src, flag)) continue;
          const f = (src.unit === "m" ? 1 : FT) / width, rb = src.bright * f, rd = src.dim * f; // reaches in widths of a cell
          if (rd < 0.5 - EPS) continue; // a reach of less than half a cell lights nothing (§13.12 "Large scales")
          const cells = cellsOfSource(m, o, h);
          if (cells.length && !burning.some((b) => b.o === o)) burning.push({ o, src, cells, rb, rd });
        }
      }
      burning.sort((a, b) => order.get(a.o.id) - order.get(b.o.id));
      if (burning.length) {
        const g = geometry(m), closed = Uint8Array.from(g.fixed);
        for (const id of g.dynamic) closed[id] = g.passages[id].some((p) => isOpen(p, flag) && !isHidden(p, flag)) ? 0 : 1;
        const [minBx, maxBx, minBy, maxBy] = g.bounds;
        for (let b = 0; b < burning.length; b++) {
          const { o, cells, rb, rd } = burning[b];
          if (work > MAX_LIGHT_WORK) { truncated = true; skipped++; continue; }
          scan: for (const s of cells) {
            const sx = g.cx[s], sy = g.cy[s];
            for (let u = Math.max(minBx, Math.floor(sx - rd)); u <= Math.min(maxBx, Math.floor(sx + rd)); u++)
              for (let v = Math.max(minBy, Math.floor(sy - rd)); v <= Math.min(maxBy, Math.floor(sy + rd)); v++) {
                if (++work > MAX_LIGHT_WORK) { truncated = true; break scan; }
                const list = g.cellBuckets.get(key(u, v));
                if (list) for (const c of list) {
                  work++;
                  if (own[c] < 0) continue;
                  const d = Math.hypot(g.cx[c] - sx, g.cy[c] - sy);
                  const need = rb > 0 && d <= rb + EPS ? 2 : d <= rd + EPS ? 1 : 0;
                  if (!need || level_[c] >= need) continue;
                  if (c === s || clear(g, closed, sx, sy, g.cx[c], g.cy[c])) level_[c] = need;
                }
              }
          }
          if (truncated) skipped++;
          else used.push({ id: o.id, cells: cells.map((i) => ({ x: m.x[i], y: m.y[i] })), bright: tidy(rb * grid.size), dim: tidy(rd * grid.size), unit: gunit });
        }
      }
    }
    const cells = Array.from({ length: n }, (_, i) => ({ x: m.x[i], y: m.y[i], id: m.holder[i], own: own[i] < 0 ? null : LEVELS[own[i]], light: level_[i] < 0 ? null : LEVELS[level_[i]] }));
    return { map: M, level: lv, spreads, cells, sources: used, truncated, skipped, at: (x, y) => { const i = m.index.get(`${x},${y}`); return i === undefined ? null : cells[i].light; } };
  }

  return { lightOf, lightSource, lightOnMap };
}

/** whether two closed segments have a point in common (the second is a closed side) */
function meets(px, py, qx, qy, ax, ay, bx, by) {
  const cr = (ux, uy, vx, vy) => ux * vy - uy * vx;
  const d1 = cr(qx - px, qy - py, ax - px, ay - py), d2 = cr(qx - px, qy - py, bx - px, by - py);
  if ((d1 > 0 && d2 > 0) || (d1 < 0 && d2 < 0)) return false;
  const d3 = cr(bx - ax, by - ay, px - ax, py - ay), d4 = cr(bx - ax, by - ay, qx - ax, qy - ay);
  return !((d3 > 0 && d4 > 0) || (d3 < 0 && d4 < 0));
}
