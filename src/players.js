// OpenWorld Core: what the players may see of a world (not part of the format: the DM's choice).
// `playerView(doc, state, { here, rename })` gives a new world holding only what the party knows, and the play
// state cut the same way. It is the boundary a relay sends across, so it is built by allowlist: each type
// below names the attributes that go out, and everything else (what is unknown today, `ext`, `notes`, `tags`,
// `discovery`, `presence`, checks, stat blocks, templates) stays out by construction. No DOM, no clock.
// Pure: the inputs are not changed, and the same input gives the same output, byte for byte.
import "./shape.js";
import { readWorld, older, MOVES } from "./world.js";

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const DOORS = new Set(["door", "gate", "trapdoor"]);
const LIGHTS = new Set(["bright", "dim", "dark", "daylight"]);
const SITES = new Set(["village", "town", "city", "castle", "tower", "temple", "ruin", "cave", "mine", "camp", "farm", "port"]);
const ACCESS = new Set(["open", "passages"]);
const DIRECTIONS = new Set(["n", "ne", "e", "se", "s", "sw", "w", "nw", "up", "down", "in", "out"]);
const SOURCES = new Set(["candle", "torch", "lamp", "lantern", "brazier", "fireplace", "campfire"]);
const COINS = ["pp", "gp", "ep", "sp", "cp"];
/** the contained types that can ever go out; every other type (event, encounter-table, unknown ones) never does */
/** the natures SPEC §9.4 lists; any other value is free text, and stays out */
const NATURES = new Set(["opening", "door", "gate", "stairs", "ladder", "trapdoor", "dumbwaiter", "lift", "shaft", "tunnel", "corridor", "street", "road", "path", "bridge", "window", "portal"]);
const SENDABLE = new Set(["npc", "mob", "loot", "document", "clue", "trap", "fixture", "service"]);

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v) => (typeof v === "string" ? v : undefined);
const nat = (v) => (Number.isInteger(v) && v >= 0 ? v : undefined);
const finite = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
const idOf = (v) => (typeof v === "string" && ID.test(v) ? v : undefined);
/** an object holding only the defined values, in the order given */
const pack = (entries) => { const out = {}; for (const [k, v] of entries) if (v !== undefined) out[k] = v; return out; };

// ---------- read-aloud (SPEC §4.2) ----------
const QUOTE = /^ {0,3}>/;
const unquote = (line) => line.replace(/^ {0,3}>[ ]?/, "");
const MARK = /^\s*\[!([A-Za-z0-9_-]+)\]/;
/** the kind of callout a line opens, at any depth of quoting (`> [!note]`, `> > [!read]`), or null */
const deepMark = (line) => { const m = /^ {0,3}(?:>[ ]?)+\s*\[!([A-Za-z0-9_-]+)\]/.exec(line); return m ? m[1].toLowerCase() : null; };
/**
 * What of a description the players may read (SPEC §4.2). When it holds callouts `[!read]` (any case) at the first level
 * of quoting, only those, in order, as quotes (a quote that has nested callouts of another kind loses them); otherwise
 * the whole text without its callouts of any kind. A callout ends at the first line that is not quoted, so a lazy
 * continuation line is left out of a read-aloud, and goes with the callout that it follows in the other case. When
 * unsure: less is sent.
 */
export function readAloud(text, { callouts = false } = {}) {
  const lines = String(text).replace(/\r/g, "").split("\n");
  const reads = [];
  let cur = null, skipNested = false;
  for (const line of lines) {
    if (!QUOTE.test(line)) { cur = null; skipNested = false; continue; }
    const inner = unquote(line), m = MARK.exec(inner);
    if (m) {
      skipNested = false;
      cur = m[1].toLowerCase() === "read" ? { lines: [inner.slice(m[0].length).trim() ? `[!read] ${inner.slice(m[0].length).trim()}` : "[!read]"] } : null;
      if (cur) reads.push(cur);
    } else if (cur) {
      const nested = deepMark(inner);
      if (nested !== null && nested !== "read") { skipNested = true; continue; }
      if (skipNested && QUOTE.test(inner)) continue;
      skipNested = false;
      cur.lines.push(inner);
    }
  }
  if (reads.length && !callouts) {
    return reads.map((c) => {
      const l = [...c.lines];
      while (l.length > 1 && !l.at(-1).trim()) l.pop();
      return l.map((x) => (x ? `> ${x}` : ">")).join("\n");
    }).join("\n\n");
  }
  const out = [];
  let cut = false;
  for (const line of lines) {
    if (!line.trim()) { cut = false; out.push(line); continue; }
    if (deepMark(line) !== null) { cut = true; continue; }
    if (!cut) out.push(line);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** the location ids a journey's route went through, in order and without repeats, for a viewer to mark as
 *  visited. Takes what `routeResult(…)` gives (`{ route, reason }`) or a route; an empty list for no route. */
export function placesPassed(result) {
  const route = result && isObj(result) && "route" in result ? result.route : result;
  const out = [];
  for (const c of Array.isArray(route?.cells) ? route.cells : []) if (typeof c?.id === "string" && !out.includes(c.id)) out.push(c.id);
  return out;
}

/**
 * What the players may see.
 * @param doc the world as readWorld takes it
 * @param state the play state (SPEC Appendix A): { visited: [ids], flags: {}, night }
 * @param options { here, rename }: `here` the party's location id; `rename(id)` the id the players see (default:
 *   the same). It is called, once each, with the authored id of what goes out and with the keys of the levels
 *   that go out, never with anything else, and must give one id per input.
 * @returns { world, state, here }
 */
export function playerView(doc, state, options = {}) { return build(doc, state, options, false); }

/**
 * The authored ids of what goes out, by the very code that `playerView` runs, for the DM's screen to show what the
 * players see without renaming: `{ places, visited, passages, things, ids }`, each a Set. `places` holds the known
 * places and their bare ancestors, `visited` the known ones (visited, and `here`); `ids` is the union. The stand-ins
 * have no authored id and are not in it.
 */
export function playersSee(doc, state, options = {}) { return build(doc, state, options, true); }

function build(doc, state, options, idsOnly) {
  const opts = isObj(options) ? options : {};
  const rename0 = typeof opts.rename === "function" ? opts.rename : (id) => id;
  const st = isObj(state) ? state : {};
  const flags = isObj(st.flags) ? st.flags : {};
  const flag = (key) => Object.hasOwn(flags, key) && !!flags[key];
  const found = (id) => flag(`${id}:found`), done = (id) => flag(`${id}:done`);

  const objects = (Array.isArray(doc?.objects) ? doc.objects : []).filter((o) => isObj(o) && typeof o.id === "string");
  const rd = readWorld({ ...doc, objects });
  const version = rd.version;
  const { byId, all } = rd;
  const get = (id) => (typeof id === "string" ? byId.get(id) : undefined);

  // ---------- the new ids ----------
  const renamed = new Map(), taken = new Map();
  const rn = (id) => {
    if (renamed.has(id)) return renamed.get(id);
    const r = rename0(id);
    if (typeof r !== "string" || !r) throw new TypeError(`playerView: rename(${JSON.stringify(id)}) did not give an id`);
    if (taken.has(r) && taken.get(r) !== id) throw new RangeError("playerView: rename gave one id to two ids");
    renamed.set(id, r);
    taken.set(r, id);
    return r;
  };

  // ---------- the places the party knows ----------
  const visitedIn = (Array.isArray(st.visited) ? st.visited : []).filter((id) => get(id)?.type === "location" && !get(id).template);
  const here = get(opts.here)?.type === "location" && !get(opts.here).template ? opts.here : null;
  const K = new Set([...visitedIn, ...(here ? [here] : [])]);
  const bare = new Set();
  for (const id of K) for (const a of rd.ancestors(id)) if (!K.has(a.id) && a.type === "location") bare.add(a.id);

  // ---------- what is in them ----------
  const givenDoc = (o) => o.type === "clue" && get(o.parent)?.type === "document" && done(o.parent);
  /** the party has found, taken or been given it */
  const seen = (o) => found(o.id) || done(o.id) || (o.type === "trap" && flag(`${o.id}:disarmed`)) || givenDoc(o);
  /** the DM's own word on a thing: `<id>:shown` true or false (anything else is no word) */
  const shownOf = (o) => (SENDABLE.has(o.type) && Object.hasOwn(flags, `${o.id}:shown`) && typeof flags[`${o.id}:shown`] === "boolean" ? flags[`${o.id}:shown`] : undefined);
  const present = (o) => o.presence !== undefined && o.presence !== null && o.presence !== "";
  // visibility, and what each type needs before it goes out
  const gate = (o, ignoreDone) => {
    if (o.visibility === "dm-only" || shownOf(o) === false) return false;
    if (shownOf(o) === true) return o.type !== "mob" || ignoreDone || !done(o.id); // the DM's word; a defeated mob stays gone
    if ((o.visibility === "hidden" || present(o)) && !seen(o)) return false;
    switch (o.type) {
      case "mob": return ignoreDone || !done(o.id);
      case "document": return done(o.id);
      case "clue": case "trap": return seen(o);
      default: return true;
    }
  };

  const passageMemo = new Map();
  /** the side of p at `end` can be seen by the party: not hidden, or found from either known end, or revealed */
  const visibleFrom = (p, end) => {
    const side = p[`side_${end}`], other = end === "a" ? "b" : "a";
    if (side?.visibility !== "hidden") return true;
    return flag(`${p.id}:${end}:found`) || (K.has(p[other]) && flag(`${p.id}:${other}:found`))
      || (typeof side.revealed_by === "string" && side.revealed_by !== "other-side" && flag(`${side.revealed_by}:done`));
  };
  const passageSent = (p) => {
    if (!passageMemo.has(p.id)) {
      let ok = false;
      if (p.visibility !== "dm-only" && !((p.visibility === "hidden" || present(p)) && !(found(p.id) || done(p.id))))
        ok = ["a", "b"].some((e) => typeof p[e] === "string" && K.has(p[e]) && visibleFrom(p, e));
      passageMemo.set(p.id, ok);
    }
    return passageMemo.get(p.id);
  };

  const known = new Map(), busy = new Set();
  /** the thing o sits in, as the players see it: a known place, a passage that goes out, or a thing that goes out;
   *  what a defeated mob carried is in the mob's place */
  const holder = (o) => {
    const p = get(o.parent);
    if (!p || p.template) return null;
    if (p.type === "location") return K.has(p.id) ? p.id : null;
    if (p.type === "passage") return passageSent(p) ? p.id : null;
    if (p.type === "mob" && done(p.id)) return isKnown(p, true) ? holder(p) : null;
    return isKnown(p, false) ? p.id : null;
  };
  const isKnown = (o, ignoreDone) => {
    const key = `${o.id}\n${ignoreDone ? 1 : 0}`;
    if (known.has(key)) return known.get(key);
    if (busy.has(key)) return false; // a loop of parents
    busy.add(key);
    let ok = SENDABLE.has(o.type) && gate(o, ignoreDone) && holder(o) !== null;
    // inside another thing (a pocket, a chest, a defeated band): it must itself have been found or taken
    const parent = get(o.parent);
    if (ok && parent && parent.type !== "location" && parent.type !== "passage" && !seen(o) && shownOf(o) !== true) ok = false;
    busy.delete(key);
    known.set(key, ok);
    return ok;
  };

  // ---------- what goes out ----------
  const places = all.filter((o) => o.type === "location" && (K.has(o.id) || bare.has(o.id)));
  const passages = all.filter((o) => o.type === "passage" && passageSent(o));
  const things = all.filter((o) => SENDABLE.has(o.type) && isKnown(o, false));
  const sentPassage = new Set(passages.map((p) => p.id)), sentThing = new Set(things.map((o) => o.id));
  const outIds = new Set([...places.map((o) => o.id), ...sentPassage, ...sentThing]);
  if (idsOnly) return { places: new Set(places.map((o) => o.id)), visited: new Set(K), passages: sentPassage, things: sentThing, ids: outIds };
  const outIdsInOrder = new Set(all.filter((o) => outIds.has(o.id)).map((o) => o.id));
  for (const id of outIdsInOrder) rn(id); // in the order of the world, whatever the order the code goes in

  // ---------- Markdown: references to what is unknown become plain text ----------
  // A link whose target is an id (`[x](#id)`, `[x](id)`, `[x](owf:id)`, `[x](#place/thing)`), a wiki link
  // `[[id]]` or `[[id|x]]`, or a reference definition. Known ids are renamed; any other id-like target, whether
  // such an object exists or not (so that the text does not depend on it), goes, and the words of the link stay.
  const refOf = (target) => {
    const m = /^(\s*<?)((?:#|owf:)?\/?)([^\s>]*)([\s\S]*)$/.exec(target);
    let token = m[3];
    try { token = decodeURIComponent(token); } catch { return null; }
    const parts = token.split("/");
    if (!parts.every((x) => ID.test(x))) return null;
    return { parts, known: parts.every((x) => outIds.has(x)), text: `${m[1]}${m[2]}${parts.map(rn).join("/")}${m[4]}` };
  };
  const text = (s) => {
    if (typeof s !== "string") return undefined;
    if (!s.includes("[") && !s.includes("]")) return s;
    const defs = new Map();
    let t = s.replace(/^( {0,3}\[)([^\]\n]+)(\]:[ \t]*)(\S+)([^\n]*)(\n?)/gm, (all_, a, label, b, target, rest, nl) => {
      const r = refOf(target);
      defs.set(label.toLowerCase(), r);
      if (!r) return all_;
      return r.known ? `${a}${label}${b}${r.text}${rest}${nl}` : "";
    });
    t = t.replace(/\[\[([^\]\n|]*)(?:\|([^\]\n]*))?\]\]/g, (m, id, label) => {
      const r = refOf(id.trim());
      if (!r) return m;
      return r.known ? `[[${r.parts.map(rn).join("/")}${label === undefined ? "" : `|${label}`}]]` : (label ?? "…");
    });
    t = t.replace(/(!?)\[([^\]\n]*)\]\(([^)\n]*)\)/g, (m, bang, label, target) => {
      const r = refOf(target);
      if (!r) return m;
      return r.known ? `${bang}[${label}](${r.text})` : label;
    });
    t = t.replace(/\[([^\]\n]*)\]\[([^\]\n]*)\]/g, (m, label, ref) => {
      const r = defs.get((ref || label).toLowerCase());
      return r && !r.known ? label : m;
    });
    return t;
  };
  const plain = (s) => (typeof s === "string" ? readAloud(s, { callouts: true }) || undefined : undefined);
  const readAloudOf = (s) => (typeof s === "string" ? readAloud(s) || undefined : undefined);
  const texts = (list) => (Array.isArray(list) ? list.map(text).filter((x) => x !== undefined) : undefined);

  // ---------- shapes ----------
  const cleanShape = (shape, legend, terrain) => {
    const underscore = !(older(version, "0.5") && Object.hasOwn(legend || {}, "_"));
    const builtin = (c) => c === "." || c === "#" || c === " " || (c === "_" && underscore);
    return shape.replace(/\r/g, "").split("\n").map((row) => {
      const marked = row.startsWith(">");
      const cells = [...(marked ? row.slice(1) : row)].map((c) => (builtin(c) || Object.hasOwn(legend, c) || Object.hasOwn(terrain, c) ? c : "."));
      return (marked ? ">" : "") + cells.join("");
    }).join("\n");
  };
  const cleanFootprint = (s) => s.replace(/\r/g, "").split("\n").map((row) => {
    const marked = row.startsWith(">");
    return (marked ? ">" : "") + [...(marked ? row.slice(1) : row)].map((c) => (c === " " ? " " : ".")).join("");
  }).join("\n");

  // ---------- places ----------
  const usedKinds = new Set();
  const gridOut = (g) => (isObj(g) && typeof g.size === "number" && g.size > 0 && Number.isFinite(g.size) && typeof g.unit === "string" && g.unit
    ? { size: g.size, unit: g.unit } : undefined);
  const orientationOut = (o) => (isObj(o) && ["n", "e", "s", "w"].includes(o.up) ? { up: o.up } : undefined);
  const surfaceOut = (s) => {
    if (!isObj(s)) return undefined;
    if (s.form === "cylinder" && Number.isInteger(s.width)) return { form: "cylinder", width: s.width };
    if (s.form === "sphere" && Number.isInteger(s.divisions)) return { form: "sphere", divisions: s.divisions };
    return undefined;
  };
  /** the map a located place is drawn on: its nearest ancestor that is not a group */
  const mapOf = (o) => rd.mapOf(o.id);
  // the keys of the levels that hold a place that goes out, by map
  const levelsUsed = new Map();
  for (const o of places) if (K.has(o.id) && o.origin && typeof o.level === "string") {
    const m = mapOf(o);
    if (m) { if (!levelsUsed.has(m)) levelsUsed.set(m, new Set()); levelsUsed.get(m).add(o.level); }
  }
  const levelsOut = (o) => {
    const used = levelsUsed.get(o.id);
    if (!used || !Array.isArray(o.levels)) return undefined;
    const list = o.levels.filter((l) => isObj(l) && idOf(l.key) && used.has(l.key) && typeof l.name === "string")
      .map((l) => ({ key: rn(l.key), name: text(l.name) }));
    return list.length ? list : undefined;
  };
  const groundOut = (g) => { const v = idOf(g); if (v) usedKinds.add(v); return v; };
  const placeOut = (o) => {
    const full = K.has(o.id);
    const secret = o.visibility === "dm-only" || (!full && o.visibility === "hidden");
    const parent = get(o.parent)?.type === "location" ? rn(o.parent) : undefined;
    const group = o.group === true ? true : undefined;
    const common = [["access", ACCESS.has(o.access) ? o.access : undefined], ["light", LIGHTS.has(o.light) ? o.light : undefined]];
    const frame = [["bounded", typeof o.bounded === "boolean" ? o.bounded : undefined], ["group", group], ["grid", gridOut(o.grid)],
      ["orientation", orientationOut(o.orientation)], ["surface", surfaceOut(o.surface)]];
    if (!full) {
      // a container: what lays the map out, and its name
      return pack([["id", rn(o.id)], ["type", "location"], ["name", secret ? undefined : text(o.name)], ["parent", parent], ...common,
        ["ground", group ? groundOut(o.ground) : undefined], ...frame, ["levels", levelsOut(o)]]);
    }
    const legendIn = isObj(o.legend) ? o.legend : {}, terrainIn = isObj(o.terrain) ? o.terrain : {};
    const legend = {}, terrain = {};
    for (const [g, id] of Object.entries(legendIn)) if ([...g].length === 1 && typeof id === "string" && (sentPassage.has(id) || sentThing.has(id))) legend[g] = rn(id);
    for (const [g, k] of Object.entries(terrainIn)) if ([...g].length === 1 && idOf(k)) { terrain[g] = k; usedKinds.add(k); }
    const shape = typeof o.shape === "string" ? cleanShape(o.shape, legend, terrain) : undefined;
    const origin = isObj(o.origin) && nat(o.origin.x) !== undefined && nat(o.origin.y) !== undefined ? { x: o.origin.x, y: o.origin.y } : undefined;
    return pack([["id", rn(o.id)], ["type", "location"], ["name", secret ? undefined : text(o.name)], ["parent", parent],
      ["description", secret ? undefined : text(readAloudOf(o.description))], ...common, ["conditions", texts(o.conditions)], ["ground", groundOut(o.ground)],
      ["site", SITES.has(o.site) ? o.site : undefined], ...frame, ["shape", shape],
      ["legend", shape !== undefined && Object.keys(legend).length ? legend : undefined],
      ["terrain", shape !== undefined && Object.keys(terrain).length ? terrain : undefined],
      ["origin", origin], ["level", origin && idOf(o.level) ? rn(o.level) : undefined], ["levels", levelsOut(o)],
      ["footprint", typeof o.footprint === "string" && !o.shape && origin ? cleanFootprint(o.footprint) : undefined]]);
  };

  // ---------- passages ----------
  const sideOut = (p, end) => {
    if (!K.has(p[end])) return undefined; // the other end is not known: nothing of its side
    const direction = rd.direction(rd.get(p.id), end);
    const out = pack([["direction", DIRECTIONS.has(direction) ? direction : undefined]]);
    return Object.keys(out).length ? out : undefined;
  };
  const closureOf = (p) => {
    if (p.nature === "opening") return "open";
    if (Object.hasOwn(flags, `${p.id}:open`)) return flags[`${p.id}:open`] ? "open" : "closed";
    const own = p.closure ?? (DOORS.has(p.nature) && !older(version, "0.4") ? "closed" : "open");
    return own === "open" ? "open" : "closed"; // locked and barred are closed to the players
  };
  // ---------- the objects of the world, in order ----------
  const outObjects = [];
  for (const o of all) {
    if (o.type === "location") {
      if (K.has(o.id) || bare.has(o.id)) outObjects.push(placeOut(o));
    } else if (o.type === "passage") {
      if (!sentPassage.has(o.id)) continue;
      const slot = { id: rn(o.id) };
      const ends = {};
      for (const e of ["a", "b"]) ends[e] = K.has(o[e]) ? rn(o[e]) : null;
      outObjects.push({ slot, p: o, ends });
    } else if (sentThing.has(o.id)) {
      outObjects.push({ thing: o });
    }
  }
  // the ids of the stand-ins: one for each side of a passage that leads somewhere unknown, made from the passage's
  // new id and nothing of the place it leads to
  const usedIds = new Set(renamed.values());
  const stubId = new Map();
  for (const x of outObjects) if (x.p) for (const e of ["a", "b"]) if (x.ends[e] === null) {
    const base = `${x.slot.id}-${e}`;
    let id = base;
    for (let n = 2; usedIds.has(id); n++) id = `${base}-${n}`;
    usedIds.add(id);
    stubId.set(`${x.p.id}\n${e}`, id);
  }
  const rootOut = places.find((o) => !get(o.parent) || get(o.parent).type !== "location");
  const rootId = rootOut ? rn(rootOut.id) : undefined;

  const itemsOut = (list) => (Array.isArray(list) ? list.filter((i) => isObj(i) && typeof i.name === "string" && i.name)
    .map((i) => pack([["name", text(i.name)], ["quantity", Number.isInteger(i.quantity) && i.quantity >= 1 ? i.quantity : undefined]])) : undefined);
  const coinsOut = (c) => {
    if (!isObj(c)) return undefined;
    const out = pack(COINS.map((k) => [k, nat(c[k])]));
    return Object.keys(out).length ? out : undefined;
  };
  const lightOut = (l) => {
    if (!isObj(l)) return undefined;
    const out = pack([["source", SOURCES.has(l.source) ? l.source : undefined], ["bright", finite(l.bright)], ["dim", finite(l.dim)],
      ["unit", l.unit === "ft" || l.unit === "m" ? l.unit : undefined], ["lit", typeof l.lit === "boolean" ? l.lit : undefined],
      ["fixed", typeof l.fixed === "boolean" ? l.fixed : undefined]]);
    return Object.keys(out).length ? out : undefined;
  };
  const knownTarget = (id) => typeof id === "string" && (K.has(id) || sentPassage.has(id) || sentThing.has(id));
  const thingOut = (o) => {
    const parent = holder(o);
    const base = [["id", rn(o.id)], ["type", o.type], ["name", text(o.name)], ["parent", rn(parent)]];
    const desc = ["description", text(readAloudOf(o.description))];
    switch (o.type) {
      case "mob": return pack([["id", rn(o.id)], ["type", "mob"], ["parent", rn(parent)]]);
      case "npc": return pack([...base, desc]);
      case "loot": return pack([...base, desc, ["container", text(o.container)],
        ["items", done(o.id) ? itemsOut(o.items) : undefined], ["coins", done(o.id) ? coinsOut(o.coins) : undefined], ["light", lightOut(o.light)]]);
      case "document": return pack([...base, desc, ["form", text(o.form)], ["text", done(o.id) ? text(plain(o.text)) : undefined]]);
      case "clue": return pack([...base, ["content", text(plain(o.content))],
        ["targets", Array.isArray(o.targets) ? o.targets.filter(knownTarget).map(rn) : undefined]]);
      case "trap": return pack([...base, desc]);
      case "fixture": return pack([...base, desc, ["light", lightOut(o.light)]]);
      default: // service
        return pack([...base, desc, ["offers", Array.isArray(o.offers) ? o.offers.filter((x) => isObj(x) && typeof x.name === "string" && x.name)
          .map((x) => pack([["name", text(x.name)], ["price", text(x.price)]])) : undefined], ["hours", text(o.hours)]]);
    }
  };
  const passageFull = ({ slot, p, ends }) => {
    const side = (e) => sideOut(p, e);
    const sides = [["side_a", side("a")], ["side_b", side("b")]];
    return pack([["id", slot.id], ["type", "passage"],
      ["a", ends.a ?? stubId.get(`${p.id}\na`)], ["b", ends.b ?? stubId.get(`${p.id}\nb`)],
      ["nature", NATURES.has(p.nature) ? p.nature : undefined], ["closure", closureOf(p)], ...sides]);
  };
  const finalObjects = outObjects.map((x) => (x.p ? passageFull(x) : x.thing ? thingOut(x.thing) : x));
  for (const x of outObjects) if (x.p) for (const e of ["a", "b"]) if (x.ends[e] === null)
    finalObjects.push(pack([["id", stubId.get(`${x.p.id}\n${e}`)], ["type", "location"], ["parent", rootId], ["unknown", true]]));

  // ---------- world info ----------
  const info = rd.doc.world || {};
  const declared = (!older(version, "0.11") && isObj(info.kinds) && info.kinds) || {};
  const kinds = {};
  for (const key of Object.keys(declared)) if (usedKinds.has(key) && ID.test(key) && isObj(declared[key])) {
    const k = declared[key];
    kinds[key] = pack([["name", text(k.name)], ["moves", MOVES.includes(k.moves) ? k.moves : undefined],
      ["color", typeof k.color === "string" && COLOR.test(k.color) ? k.color : undefined], ["description", text(k.description)]]);
  }
  const world = pack([["title", typeof info.title === "string" ? info.title : ""], ["grid", gridOut(info.grid)], ["orientation", orientationOut(info.orientation)],
    ["kinds", Object.keys(kinds).length ? kinds : undefined]]);

  // ---------- the play state ----------
  const visited = [...new Set([...visitedIn, ...(here ? [here] : [])])].map(rn);
  const out = {};
  const put = (key, value) => { out[key] = value; };
  for (const o of all) {
    if (!outIds.has(o.id) || o.type === "location") continue;
    const id = rn(o.id);
    if (o.type === "passage") {
      if (Object.hasOwn(flags, `${o.id}:open`)) put(`${id}:open`, !!flags[`${o.id}:open`]);
      continue;
    }
    if (found(o.id)) put(`${id}:found`, true);
    if (done(o.id)) put(`${id}:done`, true);
    if (o.type === "trap" && flag(`${o.id}:disarmed`)) put(`${id}:disarmed`, true);
    if (isObj(o.light) && Object.hasOwn(flags, `${o.id}:lit`)) put(`${id}:lit`, !!flags[`${o.id}:lit`]);
  }

  return {
    world: { format: "openworld", version, world, objects: finalObjects },
    state: { visited, flags: out, night: st.night === true },
    here: here ? rn(here) : null,
  };
}
