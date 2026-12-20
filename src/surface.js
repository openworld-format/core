// OpenWorld Core: hex maps that join up with themselves (SPEC.md §8.10, from 0.14).
// A cylinder joins its left side to its right one. A sphere is an icosahedron whose edges are cut
// in `divisions` steps: 10n² + 2 cells, 12 of them pentagons. Both are written as a flat map; this
// says which cells of that map exist, and which cell lies across each side.
import "./shape.js";

const S = globalThis.DMShape;
const mod = (n, m) => ((n % m) + m) % m;
const FLIP = { "up-right": "down-right", right: "right", "down-right": "up-right", "down-left": "up-left", left: "left", "up-left": "down-left" };
const R3 = Math.sqrt(3);

// what both kinds share: `cell` gives a cell's own column, or null when the map has no such cell
function cylinder(width) {
  const r = width / (2 * Math.PI);
  return {
    form: "cylinder", width, height: null, radius: r,
    cell: (x, y) => [mod(x, width), y],
    side: (x, y, d) => d,
    pentagon: () => false,
    step(x, y, d) { const [nx, ny] = S.grid(true).step(x, y, d); return [mod(nx, width), ny]; },
    /** a cell's centre in space, in cells */
    position(x, y) { const [px, py] = S.grid(true).centre(x, y), a = px / r; return [r * Math.sin(a), -py, r * Math.cos(a)]; },
  };
}

function sphere(n) {
  const width = 5 * n, height = 3 * n + 1, odd = n % 2, low = (n + odd) / 2; // low: the column of the first lower corner
  // a cap's row, as a ring round its pole: `m` rows from the pole, 5m cells, five teeth of m cells each
  const left = (y) => (y <= n ? (odd + n - y - (y % 2)) / 2 : low + (y - 2 * n - (y % 2)) / 2);
  const fromPole = (y) => (y <= n ? y : height - 1 - y);
  const inCap = (y) => y < n || y > 2 * n;
  // a cell -> { k, j }: its tooth and its place in the tooth's row; null in a gap between two teeth
  const ring = (x, y) => {
    const m = fromPole(y), u = mod(x - left(y), width), k = Math.floor(u / n), j = u - k * n;
    if (m === 0) return u === 0 ? { m, k: 0, j: 0 } : null;
    return j < m ? { m, k, j } : null;
  };
  // ring position i (round the pole, from the left of the first tooth) -> the cell
  const at = (m, i, south) => {
    const y = south ? height - 1 - m : m;
    if (m === 0) return [mod(left(y), width), y];
    const k = Math.floor(mod(i, 5 * m) / m), j = mod(i, m);
    return [mod(left(y) + k * n + j, width), y];
  };
  const exists = (x, y) => y >= 0 && y < height && (!inCap(y) || !!ring(x, y));
  const POLE = ["down-left", "down-right", "right", "up-right", "up-left"]; // a pole's five sides, tooth by tooth
  // the sides of a cell of the north cap, or of the row it stands on; the south one is the same upside down
  const up = (x, y, d, south) => {
    const { m, k, j } = ring(x, y), i = k * m + j;
    if (m === 0) { const t = POLE.indexOf(d); return t < 0 ? null : at(1, t, south); }
    if (j === 0 && d === "up-left") return m === n ? null : at(m, i - 1, south);
    if (j === 0 && d === "left" && m < n) return at(m + 1, k * (m + 1) - 1, south);
    if (d === "up-right") return at(m - 1, k * (m - 1) + j, south);
    if (d === "up-left") return at(m - 1, k * (m - 1) + j - 1, south);
    if (d === "left" || d === "right") return at(m, i + (d === "right" ? 1 : -1), south);
    return at(m + 1, k * (m + 1) + j + (d === "down-right" ? 1 : 0), south);
  };
  const cell = (x, y) => (exists(x, y) ? [mod(x, width), y] : null);
  const step = (x, y, d) => {
    const c = cell(x, y);
    if (!c) return null;
    if (y < n || (y === n && d.startsWith("up"))) return up(...c, d, false);
    if (y > 2 * n || (y === 2 * n && d.startsWith("down"))) return up(...c, FLIP[d], true);
    const [nx, ny] = S.grid(true).step(...c, d);
    return [mod(nx, width), ny];
  };
  // on the left edge of a tooth, the two sides facing the gap are those of the same cell on the right
  // edge of the tooth before: one sixth of a turn
  const side = (x, y, d) => {
    const r = inCap(y) ? ring(x, y) : null;
    if (!r || r.m === 0 || r.j !== 0) return d;
    if (d === "left") return y < n ? "down-left" : "up-left";
    return d === (y < n ? "up-left" : "down-left") ? "left" : d;
  };
  const pentagon = (x, y) => {
    if (!exists(x, y)) return false;
    if (y === 0 || y === height - 1) return true;
    return (y === n || y === 2 * n) && mod(x - left(y), n) === 0;
  };
  // the icosahedron's corners: the poles, five above the equator and five below, turned by 36°
  const corner = (lon, up_) => { const a = (lon * Math.PI) / 180, z = 1 / Math.sqrt(5); return [2 * z * Math.sin(a), up_ * z, 2 * z * Math.cos(a)]; };
  const U = (k) => corner(72 * k, 1), L = (k) => corner(72 * k + 36, -1);
  const radius = Math.sqrt(((10 * n * n + 2) * R3) / (8 * Math.PI)); // so that a cell is as large as a flat one, on average
  const mix = (...parts) => {
    const v = [0, 1, 2].map((i) => parts.reduce((a, [w, p]) => a + w * p[i], 0)), l = Math.hypot(...v);
    return v.map((c) => (c / l) * radius);
  };
  const position = (x, y) => {
    if (y <= n || y >= 2 * n) {
      const { m, k, j } = ring(x, y), C = y <= n ? U : L;
      return mix([n - m, [0, y <= n ? 1 : -1, 0]], [m - j, C(k)], [j, C(k + 1)]);
    }
    const t = y - n, u = mod(mod(x, width) + (y % 2) / 2 - odd / 2 - t / 2, width), k = Math.floor(u / n), a = u - k * n;
    return a <= n - t ? mix([n - t - a, U(k)], [a, U(k + 1)], [t, L(k)]) : mix([n - t, U(k + 1)], [n - a, L(k)], [a - n + t, L(k + 1)]);
  };
  return { form: "sphere", divisions: n, width, height, radius, cell, step, side, pentagon, position };
}

/** what a location's `surface` says, ready to use; null when it says nothing that can be used.
 *  { form, width, height, radius, cell(x, y), step(x, y, dir), side(x, y, dir), pentagon(x, y), position(x, y) }:
 *  `cell` and `step` give a cell's one true place on the map, null when there is none (a gap, or the
 *  sixth side of a pentagon); `side` is the side whose compass direction that step has */
export function surface(spec) {
  const whole = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
  if (spec?.form === "cylinder" && whole(spec.width, 3, 1000)) return cylinder(spec.width);
  if (spec?.form === "sphere" && whole(spec.divisions, 1, 100)) return sphere(spec.divisions);
  return null;
}

/** every cell of a sphere, row by row */
export function cellsOf(sf) {
  const out = [];
  for (let y = 0; y < (sf.height ?? 0); y++) for (let x = 0; x < sf.width; x++) if (sf.cell(x, y)) out.push([x, y]);
  return out;
}

/** a shape laid on such a map from its origin: `step` crosses the joins between its own cells, and
 *  `mapStep` gives the cell of the map across a side */
export function layOn(shape, origin, sf) {
  const own = new Map(); // "X,Y" on the map -> [x, y] in the shape
  shape.rows.forEach((r, y) => [...r].forEach((g, x) => { const c = shape.inside(x, y) && sf.cell(origin.x + x, origin.y + y); if (c && !own.has(c.join())) own.set(c.join(), [x, y]); }));
  const mapStep = (x, y, d) => sf.step(origin.x + x, origin.y + y, d);
  const step = (x, y, d) => { const c = mapStep(x, y, d), mine = c && own.get(c.join()); return mine ?? outsideOf(x, y, d); };
  // a cell that is not the shape's own, whatever the flat text has there
  const outsideOf = (x, y, d) => { const s = shape.step(x, y, d); return shape.inside(...s) ? [-1, -1] : s; };
  return { ...shape, step, mapStep, surface: sf, mapCell: (x, y) => sf.cell(origin.x + x, origin.y + y), atMap: (X, Y) => { const c = own.get(`${X},${Y}`); return c ? shape.at(...c) : " "; } };
}
