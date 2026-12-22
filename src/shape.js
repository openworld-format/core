// OpenWorld Core: text floor plans (SPEC.md §8).
// Loaded as a module or as a classic <script>, it defines globalThis.DMShape; the package also
// exports it (import { DMShape } from "openworld-core").
// Walls are borders: a shape holds only its own cells; a wall runs along every edge
// between one of them and a cell that is not part of it.
// Square grids, or pointy-top hex grids: a row starting with ">" is shifted half a cell right,
// and one such row makes the whole shape hex.
"use strict";

(function (root) {
  const GRID = ["up", "right", "down", "left"];
  const HEX = ["up-right", "right", "down-right", "down-left", "left", "up-left"];
  const STEP = { up: [0, -1], right: [1, 0], down: [0, 1], left: [-1, 0] };
  // hex neighbours: rows alternate, so the rows above and below a plain row are shifted, and
  // the other way round
  const HEX_STEP = {
    plain: { "up-right": [0, -1], right: [1, 0], "down-right": [0, 1], "down-left": [-1, 1], left: [-1, 0], "up-left": [-1, -1] },
    shifted: { "up-right": [1, -1], right: [1, 0], "down-right": [1, 1], "down-left": [0, 1], left: [-1, 0], "up-left": [0, -1] },
  };
  // screen angle of each grid direction, counter-clockwise from the right
  const ANGLE = { right: 0, "up-right": 60, up: 90, "up-left": 120, left: 180, "down-left": 240, down: 270, "down-right": 300 };
  const COMPASS4 = ["n", "e", "s", "w"];
  const COMPASS8 = ["n", "ne", "e", "se", "s", "sw", "w", "nw"];
  const BUILT_IN = new Set([".", "#", " "]);
  const SHIFT = ">";
  const ROAD = "_"; // built-in from version 0.5: a road cell
  const mod = (n, m) => ((n % m) + m) % m;
  const R3 = Math.sqrt(3);

  // the geometry of a grid, in cells, without any shape: a square is 1 × 1, a hex 1 wide between
  // flat sides, pointy-top. `shifted(y)` says which rows are shifted half a cell right (a hex grid's
  // odd rows, by default). Shared by every tool that draws or hit-tests a plan.
  function grid(hex, shifted = (y) => mod(y, 2) === 1) {
    const sh = hex ? shifted : () => false;
    const rowH = hex ? R3 / 2 : 1;
    const R = 1 / R3;
    const centre = (x, y) => (hex ? [x + 0.5 + (sh(y) ? 0.5 : 0), y * rowH + R] : [x + 0.5, y + 0.5]);
    const corners = (x, y) => {
      if (!hex) return [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]];
      const [cx, cy] = centre(x, y);
      return [[cx, cy - R], [cx + 0.5, cy - R / 2], [cx + 0.5, cy + R / 2], [cx, cy + R], [cx - 0.5, cy + R / 2], [cx - 0.5, cy - R / 2]];
    };
    // the two ends of the edge on side d
    const edge = (x, y, d) => { const c = corners(x, y); const [i, j] = (hex ? HEX_EDGE : SQ_EDGE)[d]; return [...c[i], ...c[j]]; };
    // the cell a point is in
    const cellAt = (px, py) => {
      if (!hex) return [Math.floor(px), Math.floor(py)];
      let best = Infinity, out = [0, 0];
      const yr = Math.floor((py - R + rowH / 2) / rowH);
      for (let y = yr - 1; y <= yr + 1; y++) {
        const xr = Math.round(px - 0.5 - (sh(y) ? 0.5 : 0));
        for (let x = xr - 1; x <= xr + 1; x++) {
          const [cx, cy] = centre(x, y);
          const d = (cx - px) ** 2 + (cy - py) ** 2;
          if (d < best) { best = d; out = [x, y]; }
        }
      }
      return out;
    };
    const step = (x, y, d) => {
      const [dx, dy] = hex ? HEX_STEP[sh(y) ? "shifted" : "plain"][d] : STEP[d];
      return [x + dx, y + dy];
    };
    return { hex, shifted: sh, dirs: hex ? HEX : GRID, step, rowH, radius: hex ? R : Math.SQRT1_2, centre, corners, edge, cellAt };
  }
  const SQ_EDGE = { up: [0, 1], right: [1, 2], down: [2, 3], left: [3, 0] };
  const HEX_EDGE = { "up-right": [0, 1], right: [1, 2], "down-right": [2, 3], "down-left": [3, 4], left: [4, 5], "up-left": [5, 0] };

  // rows of characters; trailing spaces carry no meaning, missing cells are outside
  function parse(text) {
    let src = String(text ?? "").replace(/\r/g, "");
    let end = src.length;
    while (end > 0 && src[end - 1] === "\n") end--; // the newlines at the end (not a regex: it is linear)
    const raw = src.slice(0, end).split("\n");
    const marked = raw.map((r) => r.startsWith(SHIFT));
    const hex = marked.some(Boolean);
    const rows = raw.map((r, y) => (marked[y] ? r.slice(1) : r).trimEnd());
    const w = Math.max(0, ...rows.map((r) => r.length));
    const at = (x, y) => (y < 0 || y >= rows.length || x < 0 ? " " : rows[y][x] ?? " ");
    const inside = (x, y) => { const g = at(x, y); return g !== " " && g !== "#"; };
    // which rows are shifted: they alternate from the first row that holds a cell
    const y0 = Math.max(0, rows.findIndex((r) => /\S/.test(r)));
    const shifted = (y) => hex && marked[y0] !== (mod(y - y0, 2) === 1);
    const { dirs, step, rowH, centre, corners, edge, cellAt } = grid(hex, shifted);
    return { rows, w, h: rows.length, at, inside, hex, marked, shifted, dirs, step, rowH, centre, corners, edge, cellAt };
  }

  function cells(shape, glyph) {
    const out = [];
    shape.rows.forEach((r, y) => [...r].forEach((c, x) => { if (c === glyph) out.push([x, y]); }));
    return out;
  }

  // grid directions whose neighbour is not part of the location (its outer edges)
  function outward(shape, x, y) {
    // on a map that joins up (§8.10), a pentagon has no sixth side
    return shape.dirs.filter((d) => !shape.inside(...shape.step(x, y, d)) && (!shape.mapStep || shape.mapStep(x, y, d)));
  }

  // quarter turns from north to the direction at the top of the drawing
  const quarter = (up) => Math.max(0, COMPASS4.indexOf(up || "n"));
  // a grid direction as a true compass direction; hex sides take the nearest of the eight
  const toCompass = (gridDir, up) => COMPASS8[mod(Math.round((90 - ANGLE[gridDir] + 90 * quarter(up)) / 45), 8)];

  // the ids a legend value names: one id, or (from format 0.16) a list of them
  const legendIds = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === "string") : typeof value === "string" ? [value] : []);
  // the ids in the cells drawn with a character (all of them for a list), [] for a character not in the legend
  const idsAt = (legend, glyph) => (legend && Object.hasOwn(legend, glyph) ? legendIds(legend[glyph]) : []);
  // every character whose legend value is `id` or a list that holds it ([] when none): an id MAY be named under several keys
  // when one of them is a list (from 0.16)
  const glyphsFor = (legend, id) => Object.keys(legend || {}).filter((g) => legendIds(legend[g]).includes(id));
  // one such character (the first), or null
  const glyphFor = (legend, id) => glyphsFor(legend, id)[0] ?? null;
  // the cells of an id, those of all its characters: [[x, y], ...], [] when it is not in the legend
  const cellsOfId = (shape, legend, id) => glyphsFor(legend, id).flatMap((g) => cells(shape, g));

  // The edge of a passage's cells that is the door, as a grid direction.
  // `across(x, y, gridDir)` (optional) says whether the cell across that edge is the other
  // end's cell for the same passage; it settles corners when both ends are placed.
  // -> { gridDir, direction, reason }: reason is "absent", "floor" or "ambiguous"
  function derive(shape, legend, id, up, across) {
    const list = cellsOfId(shape, legend, id);
    if (!list.length) return { gridDir: null, direction: null, reason: "absent" };
    let common = null;
    for (const [x, y] of list) {
      const o = outward(shape, x, y);
      common = common ? common.filter((d) => o.includes(d)) : o;
    }
    if (common.length > 1 && across) {
      const facing = common.filter((d) => list.some(([x, y]) => across(x, y, d)));
      if (facing.length === 1) common = facing;
    }
    if (common.length === 1) return { gridDir: common[0], direction: toCompass(common[0], up), reason: null };
    const anyOut = list.some(([x, y]) => outward(shape, x, y).length);
    return { gridDir: null, direction: null, reason: anyOut ? "ambiguous" : "floor" };
  }

  // `across` for derive(), when both rooms are placed on the same grid by their origins
  const acrossFn = (shape, origin, other, otherOrigin, otherGlyphs) => (x, y, d) => {
    const mine = [].concat(otherGlyphs || []); // a character, or all the characters of the other end's id
    if (!mine.length) return false;
    if (shape.mapStep && other.atMap) { const c = shape.mapStep(x, y, d); return !!c && mine.includes(other.atMap(...c)); }
    const [nx, ny] = shape.step(x, y, d);
    return mine.includes(other.at(origin.x + nx - otherOrigin.x, origin.y + ny - otherOrigin.y));
  };

  // a site standing on one cell of its parent's grid (SPEC §7.4, from 0.9): the text of a one-cell
  // shape of that grid's kind, for a cell on row y (a hex on an odd row is a shifted one)
  const siteText = (hex, y) => (!hex ? "." : y % 2 === 1 ? ">." : ".\n>");
  root.DMShape = { parse, grid, siteText, cells, outward, derive, acrossFn, glyphFor, glyphsFor, legendIds, idsAt, cellsOfId, toCompass, quarter, GRID, HEX, STEP, BUILT_IN, COMPASS4, COMPASS8, SHIFT, ROAD };
})(globalThis);
