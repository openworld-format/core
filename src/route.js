// OpenWorld Core: measuring a route on a hex map (SPEC.md §13.10, informative).
// The quickest way between two places of one map, and how far and how long it is. It is built on
// what readWorld already knows (shapes, neighbours, passages, kinds of ground); world.js hands those
// over, so this file holds only the algorithm. No DOM, no dependencies.
import "./shape.js";

const S = globalThis.DMShape;
const EPS = 1e-9; // costs closer than this are equal (§13.10)
const DIRS = S.HEX; // the six sides, in the order every table here uses
const tidy = (v) => Math.round(v * 1e9) / 1e9;
/** the units that convert into one another (§13.10), in metres */
const METRES = { ft: 0.3048, mi: 5280 * 0.3048, m: 1, km: 1000 };
// the geometry of a flat map's rows, plain and shifted (Appendix B); a cell takes the one its own row is drawn in
const PLAIN = S.grid(true, () => false), SHIFTED = S.grid(true, () => true), SQUARE = S.grid(false);
const mod = (n, m) => ((n % m) + m) % m;
const validGrid = (g) => !!g && Number.isFinite(g.size) && g.size > 0 && typeof g.unit === "string" && g.unit !== "";

/** a binary heap of [cost, steps, cell], the least first; equal costs go by steps, then by cell */
function heap() {
  const a = [];
  const less = (p, q) => (Math.abs(p[0] - q[0]) > EPS ? p[0] < q[0] : p[1] !== q[1] ? p[1] < q[1] : p[2] < q[2]);
  return {
    get size() { return a.length; },
    push(e) {
      let i = a.push(e) - 1;
      while (i > 0) { const p = (i - 1) >> 1; if (!less(a[i], a[p])) break; [a[i], a[p]] = [a[p], a[i]]; i = p; }
    },
    pop() {
      const top = a[0], last = a.pop();
      if (a.length) {
        a[0] = last;
        for (let i = 0; ;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < a.length && less(a[l], a[m])) m = l;
          if (r < a.length && less(a[r], a[m])) m = r;
          if (m === i) break;
          [a[i], a[m]] = [a[m], a[i]]; i = m;
        }
      }
      return top;
    },
  };
}

/** the routes of a world. `w` is what readWorld knows: get, up, within, inherit, locationOf, version,
 *  passages, bounded, isGroup, mapOf, placedOn, groundOf, movesOn, kind, shapeOf, surfaceOf,
 *  neighbours, wallEdge, levels. Returns { route, routeResult, routePlaces, routeMaps, plan }, `plan` being what light.js shares. */
export function makeRoutes(w) {
  const maps = new Map();
  const middles = new Map();
  const hexes = new Map();
  const nbSets = new Map();

  /** the geometry (Appendix B) of cell i of a flat plan: its row's, plain or shifted, or the square one */
  const gridOf = (m, i) => (m.hex ? (m.shifted[i] ? SHIFTED : PLAIN) : SQUARE);

  /** a location's own shape on its own map: where it is placed does not move it */
  const ownShape = (id) => { const o = w.get(id); return o?.shape ? (o.origin ? S.parse(o.shape) : w.shapeOf(id)) : null; };
  /** the neighbours (§13.2) of a place, as a set of ids */
  const neighbourSet = (id) => { if (!nbSets.has(id)) nbSets.set(id, new Set(w.neighbours(id).map((n) => n.id))); return nbSets.get(id); };

  /** whether a map is a hex one: it has a surface, or its own shape or a placed one is hex */
  function isHex(M) {
    if (!hexes.has(M)) hexes.set(M, !!w.surfaceOf(M) || !!ownShape(M)?.hex || w.placedOn(M).some((o) => !o.template && w.shapeOf(o.id)?.hex));
    return hexes.get(M);
  }

  /** everything about one level of a map (§13.6): its cells, how they join, and what is drawn on them */
  function mapOn(M, level) {
    const key = `${level ?? ""}|${M}`;
    if (maps.has(key)) return maps.get(key);
    const sf = w.surfaceOf(M), own = ownShape(M), placed = w.placedOn(M).filter((o) => !o.template && (o.level ?? null) === level);
    const shapes = new Map(); // holder id -> its shape
    const hex = isHex(M), dirs = hex ? DIRS : S.GRID, K = dirs.length; // a plan is square or hex, never both (§8.6)
    const out = { M, level, sf, hex, dirs, k: K, n: 0, x: [], y: [], shifted: [], holder: [], glyph: [], move: [], index: new Map(), byHolder: new Map(), nb: null, adj: null };
    maps.set(key, out);
    const found = new Map(); // "x,y" -> { x, y, holder, glyph }
    const take = (sh, id, ox, oy) => {
      if (!sh || sh.hex !== hex) return;
      shapes.set(id, sh);
      for (let y = 0; y < sh.h; y++) for (let x = 0; x < sh.rows[y].length; x++) {
        if (!sh.inside(x, y)) continue;
        const c = sh.surface ? sh.mapCell(x, y) : [ox + x, oy + y];
        if (c && !found.has(c.join())) found.set(c.join(), { x: c[0], y: c[1], holder: id, glyph: sh.at(x, y), shifted: sh.surface ? mod(c[1], 2) === 1 : sh.shifted(y) });
      }
    };
    for (const o of placed) take(w.shapeOf(o.id), o.id, o.origin.x, o.origin.y);
    take(own, M, 0, 0); // what no child covers (§13.10)
    const list = [...found.values()].sort((a, b) => a.y - b.y || a.x - b.x);
    out.n = list.length;
    list.forEach((c, i) => {
      out.x.push(c.x); out.y.push(c.y); out.shifted.push(c.shifted); out.holder.push(c.holder); out.glyph.push(c.glyph);
      out.index.set(`${c.x},${c.y}`, i);
      if (!out.byHolder.has(c.holder)) out.byHolder.set(c.holder, []);
      out.byHolder.get(c.holder).push(i);
      const o = w.get(c.holder), t = c.glyph !== S.ROAD && o.terrain && Object.hasOwn(o.terrain, c.glyph) ? w.kind(o.terrain[c.glyph])?.moves : null;
      out.move.push(t || w.movesOn(c.holder));
    });
    // the neighbour across each side: nb[i * k + d], or -1
    out.nb = new Int32Array(out.n * K).fill(-1);
    for (let i = 0; i < out.n; i++) dirs.forEach((d, k) => {
      const c = sf ? sf.step(out.x[i], out.y[i], d) : gridOf(out, i).step(out.x[i], out.y[i], d), j = c && out.index.get(c.join());
      if (j !== undefined && j !== null) out.nb[i * K + k] = j;
    });
    // passages drawn in a side of a cell (§8.7): "cell|side" -> [{ p, end }]
    const drawn = new Map();
    for (const p of w.passages) for (const end of ["a", "b"]) {
      const h = p[end], cells = out.byHolder.get(h);
      if (!cells || !shapes.has(h)) continue;
      const g = S.glyphsFor(w.get(h).legend, p.id), edge = g.length && w.wallEdge(p, end), k = dirs.indexOf(edge);
      if (k < 0) continue;
      for (const i of cells) if (g.includes(out.glyph[i])) { const at = `${i}|${k}`; if (!drawn.has(at)) drawn.set(at, []); drawn.get(at).push({ p, end }); }
    }
    // the directed steps that can be taken, by cell; walls are borders (§8.3)
    const joins = (end, holder) => (holder === M ? end === M : end === holder || w.within(end, holder));
    const other = (end) => (end === "a" ? "b" : "a");
    // whether passage p, whose end `here` is where the first cell is, joins the cell held by `hi` to the one held by `hj`
    // as §13.10 asks of a step across a side: its ends are in (or within) the two places, it is not `up` or `down`, it has no `length`
    const joined = (p, here, hi, hj) => {
      const goes = (side) => side?.direction === "up" || side?.direction === "down"; // never used (§13.10)
      return !goes(p.side_a) && !goes(p.side_b) && joins(p[here], hi) && joins(p[here === "a" ? "b" : "a"], hj) && (p.length === undefined || p.length === null);
    };
    // the passages that join cell i to its neighbour j across side k, drawn in this side or in the one facing it: [{ p, here }],
    // `here` the end of p at cell i. Whether they can be used (flow, hidden, open) is for the caller.
    out.across = (i, k, j) => {
      const list = [], hi = out.holder[i], hj = out.holder[j];
      // a passage drawn on this side of the cell, or on the side of the other cell that faces it
      for (const { p, end } of drawn.get(`${i}|${k}`) || []) if (joined(p, end, hi, hj)) list.push({ p, here: end });
      for (let k2 = 0; k2 < K; k2++) if (out.nb[j * K + k2] === i)
        for (const { p, end } of drawn.get(`${j}|${k2}`) || []) if (joined(p, other(end), hi, hj)) list.push({ p, here: other(end) });
      return list;
    };
    /** whether a step can be taken through passage p from its end `here` (§13.10): no hidden side, and `flow` allows it */
    const stepOk = (p, here) => p.side_a?.visibility !== "hidden" && p.side_b?.visibility !== "hidden" && ((p.flow || "both") === "both" || p.flow === `${here}-to-${other(here)}`);
    out.neighbourSet = neighbourSet;
    out.adj = Array.from({ length: out.n }, () => []);
    for (let i = 0; i < out.n; i++) for (let k = 0; k < K; k++) {
      const j = out.nb[i * K + k];
      if (j < 0) continue;
      const hi = out.holder[i], hj = out.holder[j];
      if (hi === hj || (hi !== M && hj !== M && neighbourSet(hi).has(hj)) || out.across(i, k, j).some(({ p, here }) => stepOk(p, here))) out.adj[i].push(j);
    }
    return out;
  }

  /** the centre of cell i of a map, as a point (§13.10): Appendix B's on a flat map; on a cylinder or a sphere, in space */
  const point = (m, i) => {
    if (m.sf) return m.sf.position(m.x[i], m.y[i]);
    const [cx, cy] = gridOf(m, i).centre(m.x[i], m.y[i]);
    return [cx, cy, 0];
  };

  /** the middle cell of a place (§13.10): among its cells the traveller can enter (`swim`: and swims), else among
   *  all of them, the one whose centre is nearest to the mean of the centres of that set; ties, within 1e-9 of
   *  a cell, to the lowest row, then column. `all` are indexes into the map, in order of row and column; `key`
   *  names the place on its map level. One pass over the cells. */
  function middle(m, all, swim, key, every = false) {
    const can = every ? all : all.filter((c) => m.move[c] === "open" || m.move[c] === "difficult" || m.move[c] === "wade" || (swim && m.move[c] === "swim"));
    const cells = can.length ? can : all;
    if (cells.length === 1) return cells[0];
    const ck = `${every ? "every" : swim ? "swim" : "walk"}|${m.level ?? ""}|${m.M}|${key}`;
    if (middles.has(ck)) return middles.get(ck);
    const mean = [0, 0, 0];
    for (const c of cells) point(m, c).forEach((v, k) => { mean[k] += v; });
    for (let k = 0; k < 3; k++) mean[k] /= cells.length;
    let best = cells[0], near = Infinity;
    for (const c of cells) {
      const p = point(m, c), d = Math.hypot(p[0] - mean[0], p[1] - mean[1], p[2] - mean[2]);
      if (d < near - EPS) { near = d; best = c; } // in order of row and column: the first wins a tie
    }
    middles.set(ck, best);
    return best;
  }

  /** what an end can be on the maps above it (§13.10), nearest first: { map, place, holders, level, self }.
   *  A place is a location placed on the map, or within one, or the map's own location when it has a shape. */
  function candidates(id) {
    const out = [], seen = new Set();
    const add = (c) => { if (!seen.has(c.map)) { seen.add(c.map); out.push(c); } };
    for (const X of w.up(id)) {
      if (X.type !== "location") continue;
      if (X.shape) add({ map: X.id, place: X.id, level: undefined, self: true, group: false });
      if (w.isGroup(X)) {
        const parts = w.placedOn(X.id).filter((o) => !o.template);
        if (X.parent) add({ map: w.mapOf(X.id), place: X.id, level: parts.length ? parts[0].level ?? null : null, self: false, group: true, parts: parts.map((o) => o.id) });
      } else if (X.origin && X.parent) add({ map: w.mapOf(X.id), place: X.id, level: X.level ?? null, self: false, group: false });
    }
    return out;
  }

  const levelsOf = (M) => (Array.isArray(w.get(M)?.levels) ? w.get(M).levels.map((l) => l.key) : [null]);
  const holdersOf = (c, level) => c.self ? [c.place] : c.group ? c.parts.filter((id) => (w.get(id).level ?? null) === level) : [c.place];
  const cellsOf = (m, c) => holdersOf(c, m.level).flatMap((h) => m.byHolder.get(h) || []).sort((a, b) => a - b);

  /** the places of a map level that can be an end: [{ id, group, self, cells, x, y }], x and y those of the cell a route
   *  by this traveller (only `swim` matters; none cannot swim) ends on */
  function routePlaces(mapId, level, traveller) {
    const M = w.get(mapId) && mapId;
    if (!M) return [];
    const ls = Array.isArray(w.get(M).levels) ? w.get(M).levels : null;
    const lv = level === undefined ? (ls?.[0]?.key ?? null) : level;
    const m = mapOn(M, lv), out = [], groups = new Map();
    if (!m.hex) return out;
    const add = (id, group, self, cells) => { if (cells.length) { const c = middle(m, cells, !!traveller?.swim, id); out.push({ id, group, self, cells: cells.length, x: m.x[c], y: m.y[c] }); } };
    add(M, false, true, m.byHolder.get(M) || []);
    for (const [h, cells] of m.byHolder) {
      if (h === M) continue;
      add(h, false, false, cells);
      for (let o = w.get(h)?.parent, seen = new Set(); w.isGroup(o) && !seen.has(o); seen.add(o), o = w.get(o)?.parent) { if (!groups.has(o)) groups.set(o, []); groups.get(o).push(...cells); }
    }
    for (const [g, cells] of groups) add(g, true, false, cells.sort((a, b) => a - b));
    return out;
  }

  /** the quickest way from the first cell to the last: { path, costs, steps, cost } or null */
  function quickest(m, from, to, slow, swim) {
    const enter = m.move.map((mv) => (mv === "open" ? 1 : mv === "difficult" || mv === "wade" ? slow : mv === "swim" && swim ? 1 : Infinity));
    const cost = new Float64Array(m.n).fill(Infinity), steps = new Int32Array(m.n), prev = new Int32Array(m.n).fill(-1), done = new Uint8Array(m.n);
    const q = heap();
    cost[from] = 0;
    q.push([0, 0, from]);
    while (q.size) {
      const [c, s, u] = q.pop();
      if (done[u] || c !== cost[u] || s !== steps[u]) continue;
      done[u] = 1;
      if (u === to) break;
      for (const v of m.adj[u]) {
        if (done[v] || enter[v] === Infinity) continue;
        const nc = c + enter[v], ns = s + 1;
        if (nc < cost[v] - EPS || (Math.abs(nc - cost[v]) <= EPS && ns < steps[v])) { cost[v] = nc; steps[v] = ns; prev[v] = u; q.push([nc, ns, v]); }
      }
    }
    if (!done[to]) return null;
    const path = [];
    for (let u = to; u >= 0; u = prev[u]) path.push(u);
    path.reverse();
    // what each cell costs to enter (§13.10, §13.11): the start costs nothing
    return { path, costs: path.map((u, k) => (k ? enter[u] : 0)), steps: steps[to], cost: cost[to] };
  }

  /** { route, reason }: the route, or null and why not (see `route` in world.js) */
  function routeResult(fromId, toId, traveller) {
    const no = (reason) => ({ route: null, reason });
    const t = traveller || {};
    const slow = t.slow === undefined || t.slow === null ? 2 : t.slow, swim = !!t.swim;
    if (typeof slow !== "number" || !Number.isFinite(slow) || slow < 1) return no("traveller");
    const place = (id) => { const o = w.get(id); return o ? (o.type === "location" ? id : w.locationOf(id)) : null; };
    const f = place(fromId), g = place(toId);
    if (!f || !g || !w.get(f) || !w.get(g)) return no("unknown");
    // the nearest map both ends have a cell on, and on it the first level (in the order `levels` declares) where both do
    const cf = candidates(f), ct = candidates(g), common = cf.filter((c) => ct.some((d) => d.map === c.map));
    if (!common.length) return no("no-map");
    let a, b, m, why = "no-cell";
    for (const c of common) {
      if (!isHex(c.map)) return no("not-hex");
      const d = ct.find((e) => e.map === c.map);
      let someA = false, someB = false;
      for (const lv of levelsOf(c.map)) {
        const mm = mapOn(c.map, lv), ca = cellsOf(mm, c), cb = cellsOf(mm, d);
        someA = someA || ca.length > 0; someB = someB || cb.length > 0;
        if (ca.length && cb.length) { a = c; b = d; m = mm; break; }
      }
      if (m) break;
      if (someA && someB) why = "level"; // each has cells on this map, but never on one level: the more useful reason
    }
    if (!m) return no(why);
    const M = m.M, level = m.level, ca = cellsOf(m, a), cb = cellsOf(m, b);
    const start = middle(m, ca, swim, a.place), end = middle(m, cb, swim, b.place);
    const r = quickest(m, start, end, slow, swim);
    if (!r) return no(!swim && quickest(m, middle(m, ca, true, a.place), middle(m, cb, true, b.place), slow, true) ? "swim" : "blocked");
    const grid = w.inherit(M, "grid"), ok = validGrid(grid);
    const pace = t.pace && Number.isFinite(t.pace.size) && t.pace.size > 0 && typeof t.pace.unit === "string" ? t.pace : null;
    const metres = (u) => (Object.hasOwn(METRES, u) ? METRES[u] : null);
    // the pace in the unit of the grid, when the two convert
    const perDay = !ok || !pace ? null : pace.unit === grid.unit ? pace.size : metres(pace.unit) && metres(grid.unit) ? (pace.size * metres(pace.unit)) / metres(grid.unit) : null;
    return { route: {
      map: M, level, from: a.place, to: b.place,
      // `cost` and `days`: what the cell costs to enter and the time it takes (not rounded; null without a time), for §13.11
      cells: r.path.map((i, k) => ({ x: m.x[i], y: m.y[i], id: m.holder[i], shifted: m.shifted[i], cost: r.costs[k], days: perDay ? (r.costs[k] * grid.size) / perDay : null })),
      steps: r.steps, cost: tidy(r.cost),
      distance: ok ? { size: tidy(r.steps * grid.size), unit: grid.unit } : null,
      days: perDay ? tidy((r.cost * grid.size) / perDay) : null,
    }, reason: null };
  }

  /** the maps the party can travel on from a place, nearest first: [{ map, level, place }], one for each level of a hex
   *  map on which the place has a cell and some other place has one too */
  function routeMaps(fromId) {
    const o = w.get(fromId), f = o && (o.type === "location" ? fromId : w.locationOf(fromId)), out = [];
    if (!f || !w.get(f)) return out;
    for (const c of candidates(f)) {
      if (!isHex(c.map)) continue;
      for (const lv of levelsOf(c.map)) {
        const m = mapOn(c.map, lv), mine = new Set(holdersOf(c, lv));
        if (cellsOf(m, c).length && [...m.byHolder.keys()].some((h) => !mine.has(h))) out.push({ map: c.map, level: lv, place: c.place });
      }
    }
    return out;
  }

  const route = (fromId, toId, traveller) => routeResult(fromId, toId, traveller).route;
  // what the light of a plan (light.js) shares with routes: the assembled level, its middle cells, its geometry
  const plan = { mapOn, isHex, middle, gridOf, METRES, validGrid };
  return { route, routeResult, routePlaces, routeMaps, plan };
}
