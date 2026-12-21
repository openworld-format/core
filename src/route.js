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
const GRID = S.grid(true);
const validGrid = (g) => !!g && Number.isFinite(g.size) && g.size > 0 && typeof g.unit === "string" && g.unit !== "";

/** hex distance in sides between two cells of a flat map, rows 1, 3, … shifted (Appendix B) */
const cube = (x, y) => [x - (y - (y & 1)) / 2, y];
function flatDistance(ax, ay, bx, by) {
  const [aq, ar] = cube(ax, ay), [bq, br] = cube(bx, by), dq = aq - bq, dr = ar - br;
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
}
/** the same on a cylinder: the quickest of the ways round it */
function cylinderDistance(width, ax, ay, bx, by) {
  const [aq, ar] = cube(ax, ay), [bq, br] = cube(bx, by), dq = aq - bq, dr = ar - br;
  const k0 = Math.round((-dr / 2 - dq) / width);
  let best = Infinity;
  for (let k = k0 - 1; k <= k0 + 1; k++) { const q = dq + k * width; best = Math.min(best, Math.max(Math.abs(q), Math.abs(dr), Math.abs(q + dr))); }
  return best;
}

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
 *  neighbours, wallEdge, levels. Returns { route, routeResult, routePlaces }. */
export function makeRoutes(w) {
  const maps = new Map();
  const middles = new Map();
  const spheres = new WeakMap();
  const nbSets = new Map();

  /** a location's own shape on its own map: where it is placed does not move it */
  const ownShape = (id) => { const o = w.get(id); return o?.shape ? (o.origin ? S.parse(o.shape) : w.shapeOf(id)) : null; };
  /** the neighbours (§13.2) of a place, as a set of ids */
  const neighbourSet = (id) => { if (!nbSets.has(id)) nbSets.set(id, new Set(w.neighbours(id).map((n) => n.id))); return nbSets.get(id); };

  /** everything about one level of a map (§13.6): its cells, how they join, and what is drawn on them */
  function mapOn(M, level) {
    const key = `${level ?? ""}|${M}`;
    if (maps.has(key)) return maps.get(key);
    const sf = w.surfaceOf(M), own = ownShape(M), placed = w.placedOn(M).filter((o) => !o.template && (o.level ?? null) === level);
    const shapes = new Map(); // holder id -> its shape
    const hex = !!sf || !!own?.hex || placed.some((o) => w.shapeOf(o.id)?.hex);
    const out = { M, level, sf, hex, n: 0, x: [], y: [], holder: [], glyph: [], move: [], index: new Map(), byHolder: new Map(), nb: null, adj: null };
    maps.set(key, out);
    if (!hex) return out;
    const found = new Map(); // "x,y" -> { x, y, holder, glyph }
    const take = (sh, id, ox, oy) => {
      if (!sh?.hex) return;
      shapes.set(id, sh);
      for (let y = 0; y < sh.h; y++) for (let x = 0; x < sh.rows[y].length; x++) {
        if (!sh.inside(x, y)) continue;
        const c = sh.surface ? sh.mapCell(x, y) : [ox + x, oy + y];
        if (c && !found.has(c.join())) found.set(c.join(), { x: c[0], y: c[1], holder: id, glyph: sh.at(x, y) });
      }
    };
    for (const o of placed) take(w.shapeOf(o.id), o.id, o.origin.x, o.origin.y);
    take(own, M, 0, 0); // what no child covers (§13.10)
    const list = [...found.values()].sort((a, b) => a.y - b.y || a.x - b.x);
    out.n = list.length;
    list.forEach((c, i) => {
      out.x.push(c.x); out.y.push(c.y); out.holder.push(c.holder); out.glyph.push(c.glyph);
      out.index.set(`${c.x},${c.y}`, i);
      if (!out.byHolder.has(c.holder)) out.byHolder.set(c.holder, []);
      out.byHolder.get(c.holder).push(i);
      const o = w.get(c.holder), t = c.glyph !== S.ROAD && o.terrain && Object.hasOwn(o.terrain, c.glyph) ? w.kind(o.terrain[c.glyph])?.moves : null;
      out.move.push(t || w.movesOn(c.holder));
    });
    // the neighbour across each side: nb[i * 6 + d], or -1
    out.nb = new Int32Array(out.n * 6).fill(-1);
    for (let i = 0; i < out.n; i++) DIRS.forEach((d, k) => {
      const c = sf ? sf.step(out.x[i], out.y[i], d) : GRID.step(out.x[i], out.y[i], d), j = c && out.index.get(c.join());
      if (j !== undefined && j !== null) out.nb[i * 6 + k] = j;
    });
    // passages drawn in a side of a cell (§8.7): "cell|side" -> [{ p, end }]
    const drawn = new Map();
    for (const p of w.passages) for (const end of ["a", "b"]) {
      const h = p[end], cells = out.byHolder.get(h);
      if (!cells || !shapes.has(h)) continue;
      const g = S.glyphFor(w.get(h).legend, p.id), edge = g && w.wallEdge(p, end), k = DIRS.indexOf(edge);
      if (k < 0) continue;
      for (const i of cells) if (out.glyph[i] === g) { const at = `${i}|${k}`; if (!drawn.has(at)) drawn.set(at, []); drawn.get(at).push({ p, end }); }
    }
    // the directed steps that can be taken, by cell; walls are borders (§8.3)
    const joins = (end, holder) => (holder === M ? end === M : end === holder || w.within(end, holder));
    // whether passage p can be taken from the cell held by `hi`, where its end `here` is, to the one held by `hj`
    const usable = (p, here, hi, hj) => {
      const there = here === "a" ? "b" : "a";
      return joins(p[here], hi) && joins(p[there], hj) && p.side_a?.visibility !== "hidden" && p.side_b?.visibility !== "hidden"
        && (p.length === undefined || p.length === null) && ((p.flow || "both") === "both" || p.flow === `${here}-to-${there}`);
    };
    const other = (end) => (end === "a" ? "b" : "a");
    out.adj = Array.from({ length: out.n }, () => []);
    for (let i = 0; i < out.n; i++) for (let k = 0; k < 6; k++) {
      const j = out.nb[i * 6 + k];
      if (j < 0) continue;
      const hi = out.holder[i], hj = out.holder[j];
      let ok = hi === hj || (hi !== M && hj !== M && neighbourSet(hi).has(hj));
      // a passage drawn on this side of the cell, or on the side of the other cell that faces it
      for (const { p, end } of drawn.get(`${i}|${k}`) || []) ok = ok || usable(p, end, hi, hj);
      for (let k2 = 0; k2 < 6 && !ok; k2++) if (out.nb[j * 6 + k2] === i)
        for (const { p, end } of drawn.get(`${j}|${k2}`) || []) ok = ok || usable(p, other(end), hi, hj);
      if (ok) out.adj[i].push(j);
    }
    return out;
  }

  /** a sphere's cells and their neighbours, once: for the middle cell of a place. `nb[6 * u + k]` is the cell
   *  across side k of cell u (y * width + x), or -1 */
  function sphereGraph(sf) {
    if (!spheres.has(sf)) {
      const nb = new Int32Array(sf.width * sf.height * 6).fill(-1);
      for (let y = 0; y < sf.height; y++) for (let x = 0; x < sf.width; x++) {
        if (!sf.cell(x, y)) continue;
        DIRS.forEach((d, k) => { const c = sf.step(x, y, d); if (c) nb[6 * (y * sf.width + x) + k] = c[1] * sf.width + c[0]; });
      }
      spheres.set(sf, nb);
    }
    return spheres.get(sf);
  }

  /** the middle cell of some cells of a map (§13.10): among those the traveller can enter (`swim`: and
   *  swims), else among all of them, the one with the fewest sides to cross to reach the others of that set,
   *  over every cell of the map and ignoring walls; ties to the lowest row, then column. `cells` are indexes
   *  into the map, in order of row and column. */
  function middle(m, all, swim) {
    const can = all.filter((c) => m.move[c] === "open" || m.move[c] === "difficult" || m.move[c] === "wade" || (swim && m.move[c] === "swim"));
    const cells = can.length ? can : all;
    if (cells.length === 1) return cells[0];
    const key = `${swim ? "swim" : "walk"}|${m.level ?? ""}|${m.M}|${cells.join(",")}`;
    if (middles.has(key)) return middles.get(key);
    const sums = new Array(cells.length).fill(0), sf = m.sf;
    if (sf?.form === "sphere") {
      const nb = sphereGraph(sf), size = sf.width * sf.height, target = new Uint8Array(size);
      for (const c of cells) target[m.y[c] * sf.width + m.x[c]] = 1;
      const seen = new Int32Array(size), queue = new Int32Array(size);
      cells.forEach((c, k) => {
        const from = m.y[c] * sf.width + m.x[c];
        seen.fill(-1); seen[from] = 0; queue[0] = from;
        let left = cells.length - 1, tail = 1, total = 0;
        for (let head = 0; head < tail && left > 0; head++) {
          const u = queue[head];
          for (let i = 6 * u; i < 6 * u + 6; i++) {
            const v = nb[i];
            if (v < 0 || seen[v] >= 0) continue;
            seen[v] = seen[u] + 1; queue[tail++] = v;
            if (target[v]) { total += seen[v]; left--; }
          }
        }
        sums[k] = total;
      });
    } else {
      const far = sf ? (a, b) => cylinderDistance(sf.width, m.x[a], m.y[a], m.x[b], m.y[b]) : (a, b) => flatDistance(m.x[a], m.y[a], m.x[b], m.y[b]);
      for (let a = 0; a < cells.length; a++) for (let b = a + 1; b < cells.length; b++) { const d = far(cells[a], cells[b]); sums[a] += d; sums[b] += d; }
    }
    let best = 0;
    for (let k = 1; k < cells.length; k++) if (sums[k] < sums[best]) best = k; // cells run by row and column: the first wins a tie
    middles.set(key, cells[best]);
    return cells[best];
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
    const add = (id, group, self, cells) => { if (cells.length) { const c = middle(m, cells, !!traveller?.swim); out.push({ id, group, self, cells: cells.length, x: m.x[c], y: m.y[c] }); } };
    add(M, false, true, m.byHolder.get(M) || []);
    for (const [h, cells] of m.byHolder) {
      if (h === M) continue;
      add(h, false, false, cells);
      for (let o = w.get(h)?.parent; w.isGroup(o); o = w.get(o)?.parent) { if (!groups.has(o)) groups.set(o, []); groups.get(o).push(...cells); }
    }
    for (const [g, cells] of groups) add(g, true, false, cells.sort((a, b) => a - b));
    return out;
  }

  /** the quickest way from the first cell to the last: { cells, steps, cost } or null */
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
    return { path: path.reverse(), steps: steps[to], cost: cost[to] };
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
    const cf = candidates(f), ct = candidates(g);
    const a = cf.find((c) => ct.some((d) => d.map === c.map)), b = a && ct.find((d) => d.map === a.map);
    if (!a) return no("no-map");
    const M = a.map, ls = Array.isArray(w.get(M).levels) ? w.get(M).levels : null;
    if (a.level !== undefined && b.level !== undefined && a.level !== b.level) return no("level");
    const level = a.level ?? b.level ?? (ls?.[0]?.key ?? null);
    const m = mapOn(M, level);
    if (!m.hex) return no("not-hex");
    const ca = cellsOf(m, a), cb = cellsOf(m, b);
    if (!ca.length || !cb.length) return no("no-cell");
    const start = middle(m, ca, swim), end = middle(m, cb, swim);
    const r = quickest(m, start, end, slow, swim);
    if (!r) return no(!swim && quickest(m, middle(m, ca, true), middle(m, cb, true), slow, true) ? "swim" : "blocked");
    const grid = w.inherit(M, "grid"), ok = validGrid(grid);
    const pace = t.pace && Number.isFinite(t.pace.size) && t.pace.size > 0 && typeof t.pace.unit === "string" ? t.pace : null;
    const metres = (u) => (Object.hasOwn(METRES, u) ? METRES[u] : null);
    // the pace in the unit of the grid, when the two convert
    const perDay = !ok || !pace ? null : pace.unit === grid.unit ? pace.size : metres(pace.unit) && metres(grid.unit) ? (pace.size * metres(pace.unit)) / metres(grid.unit) : null;
    return { route: {
      map: M, level, from: a.place, to: b.place,
      cells: r.path.map((i) => ({ x: m.x[i], y: m.y[i], id: m.holder[i] })),
      steps: r.steps, cost: tidy(r.cost),
      distance: ok ? { size: tidy(r.steps * grid.size), unit: grid.unit } : null,
      days: perDay ? tidy((r.cost * grid.size) / perDay) : null,
    }, reason: null };
  }

  const route = (fromId, toId, traveller) => routeResult(fromId, toId, traveller).route;
  return { route, routeResult, routePlaces };
}
