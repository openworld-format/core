// OpenWorld Core: what the players may see of a world (not part of the format: the DM's choice).
// `playerView(doc, state, { here, rename })` gives a new world holding only what the party knows, and the play
// state cut the same way. It is the boundary a relay sends across, so it is built by allowlist: each type
// below names the attributes that go out, and everything else (what is unknown today, `ext`, `notes`, `tags`,
// `discovery`, `presence`, checks, stat blocks, templates) stays out by construction. No DOM, no clock.
// Pure: the inputs are not changed, and the same input gives the same output, byte for byte.
import "./shape.js";
import { readWorld, older, MOVES, defeated as isDefeated } from "./world.js";

const DMShape = globalThis.DMShape;
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const DOORS = new Set(["door", "gate", "trapdoor"]);
const LIGHTS = new Set(["bright", "dim", "dark", "daylight"]);
const SITES = new Set(["village", "town", "city", "castle", "tower", "temple", "ruin", "cave", "mine", "camp", "farm", "port"]);
const ACCESS = new Set(["open", "passages"]);
const DIRECTIONS = new Set(["n", "ne", "e", "se", "s", "sw", "w", "nw", "up", "down", "in", "out"]);
const SOURCES = new Set(["candle", "torch", "lamp", "lantern", "brazier", "fireplace", "campfire"]);
const ATTITUDES = ["hostile", "wary", "neutral", "friendly", "allied"];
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
const isNameChar = (c) => c !== undefined && /[A-Za-z0-9_-]/.test(c);
/**
 * The kind of callout that a line opens, or null: after any run of quote marks, list markers (`-`, `*`, `+`, `1.`, `1)`)
 * and spaces, at least one of which must be there, a `[!kind]`. So `> [!note]`, `> > [!note]`, `- > [!note]`, `1. [!x]`
 * and `>[!x]` all open one. In one pass over the line.
 */
function markOf(line) {
  let i = 0, tokens = 0;
  for (;;) {
    while (line[i] === " " || line[i] === "\t") i++;
    const c = line[i];
    if (c === ">") { i++; tokens++; continue; }
    if ((c === "-" || c === "*" || c === "+") && (line[i + 1] === " " || line[i + 1] === "\t")) { i++; tokens++; continue; }
    if (c >= "0" && c <= "9") {
      let j = i;
      while (line[j] >= "0" && line[j] <= "9") j++;
      if ((line[j] === "." || line[j] === ")") && (line[j + 1] === " " || line[j + 1] === "\t")) { i = j + 1; tokens++; continue; }
    }
    break;
  }
  if (!tokens || line[i] !== "[" || line[i + 1] !== "!") return null;
  let j = i + 2;
  while (isNameChar(line[j])) j++;
  return j > i + 2 && line[j] === "]" ? line.slice(i + 2, j).toLowerCase() : "";
}
/**
 * What of a description the players may read (SPEC §4.2). When it holds callouts `[!read]` (any case) at the first level
 * of quoting, only those, in order, as quotes; otherwise the whole text without its callouts of any kind. A callout ends
 * at the first line that is not quoted, so a lazy continuation line is left out of a read-aloud, and goes with the
 * callout it follows in the other case. A callout inside a read-aloud (of any kind, `[!read]` too), inside a list item,
 * or inside another quote is taken out with what follows it up to the next blank line. When unsure: less is sent.
 */
export function readAloud(text, { callouts = false, keepRead = false } = {}) {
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
      if (!inner.trim()) skipNested = false;
      else if (skipNested) continue;
      else if (markOf(inner) !== null) { skipNested = true; continue; }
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
  let cut = false, inRead = false;
  for (const line of lines) {
    if (!line.trim()) { cut = false; inRead = false; out.push(line); continue; }
    if (keepRead && QUOTE.test(line)) {
      const inner = unquote(line), m = MARK.exec(inner);
      if (m && m[1].toLowerCase() === "read") { inRead = true; cut = false; out.push(line); continue; }
      if (inRead && !m && markOf(inner) === null) { out.push(line); continue; }
      inRead = false;
    }
    if (markOf(line) !== null || MARK.test(line) && QUOTE.test(line)) { cut = true; continue; }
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

/**
 * What the players of one party may see of a game (PLAY.md §9): the same cut as `playerView`, from a game's copy and a party instead
 * of a play state. `view` is `{ visited, place, found, seen, given, night }` (the party's own lists, as arrays or sets); `doc` is the
 * game's copy. Gives `{ world, here, visited, night }`: the world cut to what the party may know, with how things are now (doors,
 * `alive: false`, `taken`, `lit`), the party's place and the places it has visited. Called through `view` of `openworld-core/play`.
 */
export function viewOf(doc, view, options = {}) {
  const set = (v) => new Set(Array.isArray(v) ? v : v instanceof Set ? [...v] : []);
  const P = { found: set(view.found), seen: set(view.seen), given: set(view.given), night: view.night === true,
    texts: isObj(view.texts) ? new Map(Object.entries(view.texts)) : new Map() }; // `texts`: the text of a place for the party, its variants resolved (SPEC §10.18)
  const r = build(doc, { visited: Array.isArray(view.visited) ? view.visited : [] }, { rename: options.rename, here: view.place }, false, P);
  return { world: r.world, here: r.here, visited: r.state.visited, night: P.night };
}

function build(doc, state, options, idsOnly, P = null) {
  const opts = isObj(options) ? options : {};
  const rename0 = typeof opts.rename === "function" ? opts.rename : (id) => id;
  const st = isObj(state) ? state : {};
  const flags = isObj(st.flags) ? st.flags : {};
  const flag = (key) => Object.hasOwn(flags, key) && !!flags[key];
  // the party of a game's copy (PLAY.md §9) or the flags of Appendix A: what has been found, taken, given and what has happened
  const found = P ? (id) => P.found.has(id) : (id) => flag(`${id}:found`), done = (id) => flag(`${id}:done`);
  const lootTaken = (o) => (P ? o.taken === true : done(o.id));
  const defeated = (o) => (P ? isDefeated(o) : done(o.id));
  const happened = (o) => (P ? o.happened === true : done(o.id));
  const given = (o) => (P ? P.given.has(o.id) : done(o.id));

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
  // (`assume`, for the DM's screen only: places taken as visited, to prepare them before the party goes in)
  const assumed = (idsOnly && Array.isArray(opts.assume) ? opts.assume : []).filter((id) => get(id)?.type === "location" && !get(id).template);
  const K = new Set([...visitedIn, ...assumed, ...(here ? [here] : [])]);
  const bare = new Set();
  for (const id of K) for (const a of rd.ancestors(id)) if (!K.has(a.id) && a.type === "location") bare.add(a.id);

  // ---------- what is in them ----------
  const givenDoc = (o) => o.type === "clue" && get(o.parent)?.type === "document" && given(get(o.parent));
  /** the party has found, taken or been given it (in a game's copy: found, seen or given; that another party took a loot reveals nothing to this one) */
  const seen = (o) => (P
    ? found(o.id) || P.seen.has(o.id) || (o.type === "document" && given(o)) || givenDoc(o)
    : found(o.id) || done(o.id) || (o.type === "trap" && flag(`${o.id}:disarmed`)) || givenDoc(o));
  /** the DM's own word on a thing: `<id>:shown` true or false (anything else is no word) */
  const shownOf = (o) => (SENDABLE.has(o.type) && Object.hasOwn(flags, `${o.id}:shown`) && typeof flags[`${o.id}:shown`] === "boolean" ? flags[`${o.id}:shown`] : undefined);
  const present = (o) => o.presence !== undefined && o.presence !== null && o.presence !== "";
  // visibility, and what each type needs before it goes out
  const gate = (o, ignoreDone) => {
    if (o.visibility === "dm-only" || shownOf(o) === false) return false;
    if (shownOf(o) === true) return o.type !== "mob" || ignoreDone || !done(o.id); // the DM's word; a defeated mob stays gone
    if ((o.visibility === "hidden" || present(o)) && !seen(o)) return false;
    switch (o.type) {
      // in a game's copy a defeated mob is still there, `alive: false`; a document or a clue in plain view is shown, its text only once given (PLAY.md §9)
      case "mob": return P ? true : ignoreDone || !done(o.id);
      case "document": return P ? true : done(o.id);
      case "clue": return P ? true : seen(o);
      case "trap": return seen(o);
      default: return true;
    }
  };

  const passageMemo = new Map();
  /** the side of p at `end` can be seen by the party: not hidden, or found from either known end, or revealed */
  const visibleFrom = (p, end) => {
    const side = p[`side_${end}`], other = end === "a" ? "b" : "a";
    if (side?.visibility !== "hidden") return true;
    const has = (e) => (P ? P.found.has(`${p.id}:${e}`) : flag(`${p.id}:${e}:found`));
    return has(end) || (K.has(p[other]) && has(other))
      || (typeof side.revealed_by === "string" && side.revealed_by !== "other-side" && (P ? get(side.revealed_by)?.happened === true : flag(`${side.revealed_by}:done`)));
  };
  /** an end of a passage counts as known when its place is known and its side is not hidden from there */
  const endKnown = (p, end) => typeof p[end] === "string" && K.has(p[end]) && visibleFrom(p, end);
  const bothKnown = (p) => endKnown(p, "a") && endKnown(p, "b");
  const passageSent = (p) => {
    if (!passageMemo.has(p.id)) {
      let ok = false;
      if (p.visibility !== "dm-only" && !((p.visibility === "hidden" || present(p)) && !(found(p.id) || (!P && done(p.id)))))
        ok = endKnown(p, "a") || endKnown(p, "b");
      passageMemo.set(p.id, ok);
    }
    return passageMemo.get(p.id);
  };

  const known = new Map(), busy = new Set();
  /** the thing o sits in, as the players see it: a known place, a passage that goes out, or a thing that goes out;
   *  what a defeated mob carried is in the mob's place */
  const holding = new Set();
  const holder = (o, self = false) => {
    if (holding.has(o.id)) return null; // a loop of parents
    holding.add(o.id);
    try { return holderOf(o, self); } finally { holding.delete(o.id); }
  };
  const holderOf = (o, self) => {
    const p = get(o.parent);
    if (!p || p.template) return null;
    if (p.type === "location") return K.has(p.id) ? p.id : null;
    // on a door: when both its ends count, or the thing itself has been found, taken or shown
    if (p.type === "passage") return passageSent(p) && (bothKnown(p) || self || seen(o) || shownOf(o) === true) ? p.id : null;
    // summoned by an event: once it has happened, in its place, if found, taken or shown
    if (p.type === "event") return happened(p) && (self || seen(o) || shownOf(o) === true) ? holder(p, true) : null;
    if (p.type === "mob" && defeated(p)) return isKnown(p, true) ? holder(p) : null;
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
    // (in a game's copy what a mob carried is reachable once it is defeated: it shows when not hidden, the gate has asked for the rest)
    if (ok && parent && parent.type !== "location" && parent.type !== "passage" && !(P && parent.type === "mob" && defeated(parent)) && !seen(o) && shownOf(o) !== true) ok = false;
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
  if (idsOnly) {
    // what no box of the DM's can show: dm-only, a defeated mob, what is in what the players do not know
    const blocked = new Set(all.filter((o) => SENDABLE.has(o.type) && (o.visibility === "dm-only" || (o.type === "mob" && done(o.id)) || holder(o, true) === null)).map((o) => o.id));
    return { places: new Set(places.map((o) => o.id)), visited: new Set(K), passages: sentPassage, things: sentThing, ids: outIds, blocked };
  }
  const outIdsInOrder = new Set(all.filter((o) => outIds.has(o.id)).map((o) => o.id));
  for (const id of outIdsInOrder) rn(id); // in the order of the world, whatever the order the code goes in

  // ---------- Markdown: references to what is unknown become plain text ----------
  // A link whose target is an id (`[x](#id)`, `[x](id)`, `[x](owf:id)`, `[x](#place/thing)`), a wiki link
  // `[[id]]` or `[[id|x]]`, or a reference definition. Known ids are renamed; any other id-like target, whether
  // such an object exists or not (so that the text does not depend on it), goes, and the words of the link stay.
  const refOf = (target) => {
    const m = /^(\s*<?)((?:#|owf:)?\/?)([^\s>]*)/.exec(target);
    const tail = target.slice(m[0].length);
    let token = m[3];
    try { token = decodeURIComponent(token); } catch { return null; }
    const parts = token.split("/");
    if (!parts.every((x) => ID.test(x))) return null;
    const known = parts.every((x) => outIds.has(x));
    return { parts, known, text: known ? `${m[1]}${m[2]}${parts.map(rn).join("/")}${tail}` : "" };
  };
  // one pass, with the next `]`, `|`, `)` and line end of each place looked up in tables, so that the time is linear
  const nextOf = (t, a, b, c) => { const n = t.length, out = new Int32Array(n + 2); out[n] = out[n + 1] = n; for (let i = n - 1; i >= 0; i--) { const ch = t[i]; out[i] = ch === a || ch === b || ch === c ? i : out[i + 1]; } return out; };
  const SPACE = /\s/;
  /** a reference definition line `[label]: target rest` as [, `[`, label, `]: `, target, rest], or null; a scan, not a regex,
   *  whatever line ends are in the line */
  const definitionOf = (line) => {
    let i = 0;
    while (i < 3 && line[i] === " ") i++;
    if (line[i] !== "[") return null;
    const close = line.indexOf("]", i + 1);
    if (close < 0 || close === i + 1 || line[close + 1] !== ":") return null;
    let j = close + 2;
    while (line[j] === " " || line[j] === "\t") j++;
    const start = j;
    while (j < line.length && !SPACE.test(line[j])) j++;
    return j === start ? null : [line, line.slice(0, i + 1), line.slice(i + 1, close), line.slice(close, start), line.slice(start, j), line.slice(j)];
  };
  const linkOnly = (s) => {
    if (typeof s !== "string") return undefined;
    if (!s.includes("[")) return s;
    const defs = new Map(), kept = [];
    for (const line of s.split("\n")) {
      const m = definitionOf(line);
      if (!m || m[4].length > 512) { kept.push(line); continue; }
      const r = refOf(m[4]);
      defs.set(m[2].toLowerCase(), r);
      if (!r) kept.push(line);
      else if (r.known) kept.push(`${m[1]}${m[2]}${m[3]}${r.text}${m[5]}`);
    }
    const t = kept.join("\n"), n = t.length;
    const A = nextOf(t, "]", "\n", "\n"), B = nextOf(t, "]", "|", "\n"), P = nextOf(t, ")", "\n", "\n"), seenRef = new Map();
    const ref = (from, to) => { if (to - from > 512) return null; if (!seenRef.has(from)) seenRef.set(from, refOf(t.slice(from, to))); return seenRef.get(from); };
    let out = "", last = 0, i = 0;
    while (i < n) {
      if (t[i] !== "[") { i++; continue; }
      let rep = null, end = i + 1, bang = false;
      if (t[i + 1] === "[") {
        const j = B[i + 2];
        const sep = t[j] === "|", k = sep ? A[j + 1] : j;
        if (t[k] === "]" && t[k + 1] === "]" && j - (i + 2) <= 512) {
          const r = ref(i + 2, j);
          if (r) { const label = sep ? t.slice(j + 1, k) : undefined; end = k + 2; rep = r.known ? `[[${r.parts.map(rn).join("/")}${label === undefined ? "" : `|${label}`}]]` : (label ?? "…"); bang = !r.known; }
        }
      }
      if (rep === null) {
        const c = A[i + 1];
        if (t[c] === "]" && t[c + 1] === "(") {
          const d = P[c + 2], r = t[d] === ")" ? ref(c + 2, d) : null;
          if (r) { const label = t.slice(i + 1, c); end = d + 1; rep = r.known ? `[${label}](${r.text})` : label; bang = !r.known; }
        } else if (t[c] === "]" && t[c + 1] === "[") {
          const e = A[c + 2];
          if (t[e] === "]" && e - c <= 256 && c - i <= 4096) {
            const r = defs.get((t.slice(c + 2, e) || t.slice(i + 1, c)).toLowerCase());
            if (r && !r.known) { rep = t.slice(i + 1, c); end = e + 1; bang = true; }
          }
        }
      }
      if (rep === null) { i++; continue; }
      const cutBang = bang && t[i - 1] === "!" && last <= i - 1; // an image of what is unknown is its words too
      out += t.slice(last, cutBang ? i - 1 : i) + rep;
      last = i = end;
    }
    return out + t.slice(last);
  };
  /** a string that goes out: without its callouts of any kind, and with its links cleaned */
  const text = (s) => (typeof s === "string" ? linkOnly(readAloud(s, { callouts: true })) || undefined : undefined);
  /** a text that may hold read-aloud callouts (a clue's content, a document's text, a kind's description): those stay, the others go */
  const body = (s) => (typeof s === "string" ? linkOnly(readAloud(s, { callouts: true, keepRead: true })) || undefined : undefined);
  /** a description: only its read-aloud, if it has any, links cleaned */
  const description = (s) => (typeof s === "string" ? linkOnly(readAloud(s)) || undefined : undefined);
  const texts = (list) => (Array.isArray(list) ? list.map(text).filter((x) => x !== undefined) : undefined);

  // ---------- shapes ----------
  /** the plan with every mark that does not go out replaced by the ground around it, worked out from the cells that go out
   *  (the way the viewer draws a cell that holds an object): the kind that most of its neighbours are, if that is half of them
   *  or more, else plain floor. Several marks side by side leave each other out. */
  const cleanShape = (shape, legend, terrain, legendAll) => {
    const underscore = !(older(version, "0.5") && Object.hasOwn(legendAll || {}, "_"));
    const builtin = (c) => c === "." || c === "#" || c === " " || (c === "_" && underscore);
    const goneMemo = new Map();
    const gone = (c) => { let g = goneMemo.get(c); if (g === undefined) { g = !builtin(c) && !Object.hasOwn(legend, c) && !Object.hasOwn(terrain, c); goneMemo.set(c, g); } return g; };
    const plainRows = shape.replace(/\r/g, "").split("\n").map((row) => (row.startsWith(">") ? row.slice(1) : row));
    if (!plainRows.some((row) => [...row].some(gone))) return shape.replace(/\r/g, "");
    const sh = DMShape.parse(shape);
    const grid = sh.rows.map((r) => Array.from(r));
    const W = grid.reduce((m, r) => Math.max(m, r.length), 1) + 2;
    const keyOf = (x, y) => y * W + x;
    const index = new Int32Array((grid.length + 2) * W).fill(-1), wx = [], wy = []; // key -> number of the mark, and back
    grid.forEach((r, y) => r.forEach((c, x) => { if (gone(c)) { index[keyOf(x, y)] = wx.length; wx.push(x); wy.push(y); } }));
    const M = wx.length;
    // what is around each mark, once: the cells that go out (`fixed`: their glyphs, marks of the legend left out) and the
    // marks that are removed too (their numbers)
    const D = sh.dirs.length;
    const fixedN = new Int8Array(M), fixedT = new Array(M).fill(null), next = new Int32Array(M * D).fill(-1);
    const isGround = (c) => Object.hasOwn(terrain, c) || (c === "_" && underscore);
    for (let i = 0; i < M; i++) {
      const x = wx[i], y = wy[i];
      let d = 0;
      for (const dir of sh.dirs) {
        const [nx, ny] = sh.step(x, y, dir);
        if (!sh.inside(nx, ny)) continue;
        const c = sh.at(nx, ny);
        if (gone(c)) next[i * D + d++] = index[keyOf(nx, ny)];
        else if (!Object.hasOwn(legend, c)) { fixedN[i]++; if (isGround(c)) (fixedT[i] ||= []).push(c); }
      }
    }
    const value = new Array(M); // what each mark became
    // a mark takes the kind that half of the cells around it or more are, among the cells that go out and those already settled
    const kinds = [], counts = [];
    const decide = (i) => {
      kinds.length = 0; counts.length = 0;
      let plain = fixedN[i];
      const count = (c) => { const at = kinds.indexOf(c); if (at < 0) { kinds.push(c); counts.push(1); } else counts[at]++; };
      if (fixedT[i]) for (const c of fixedT[i]) count(c);
      for (let d = 0; d < D; d++) {
        const j = next[i * D + d];
        if (j < 0) break;
        const c = value[j];
        if (c === undefined) continue;
        plain++;
        if (isGround(c)) count(c);
      }
      let best = -1;
      for (let t = 0; t < kinds.length; t++) if (best < 0 || counts[t] > counts[best] || (counts[t] === counts[best] && kinds[t] < kinds[best])) best = t;
      return plain === 0 ? undefined : best >= 0 && counts[best] * 2 >= plain ? kinds[best] : ".";
    };
    // marks settle from the known cells in, a round at a time, each round from the one before; only the marks next to one that
    // has just settled are tried again, so that a long run costs a time linear in its length
    const stamp = new Int32Array(M).fill(-1);
    let todo = Array.from({ length: M }, (_, i) => i), round = 0;
    while (todo.length) {
      const got = todo.map(decide), fresh = [];
      for (let t = 0; t < todo.length; t++) if (got[t] !== undefined) value[todo[t]] = got[t];
      for (let t = 0; t < todo.length; t++) {
        if (got[t] === undefined) continue;
        for (let d = 0; d < D; d++) {
          const j = next[todo[t] * D + d];
          if (j < 0) break;
          if (value[j] === undefined && stamp[j] !== round) { stamp[j] = round; fresh.push(j); }
        }
      }
      todo = fresh; round++;
    }
    for (let i = 0; i < M; i++) if (value[i] === undefined) value[i] = ".";
    return shape.replace(/\r/g, "").split("\n").map((row, y) => {
      const marked = row.startsWith(">");
      const cells = [...(marked ? row.slice(1) : row)].map((c, x) => (gone(c) ? value[index[keyOf(x, y)]] : c));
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
  /** whether the mark of `id` stays on the plan of place `o`: a thing that goes out, or a passage that goes out by an end that is this place and counts */
  const markKept = (o, id) => {
    if (sentThing.has(id)) return true;
    const p = sentPassage.has(id) ? get(id) : null;
    return !!p && ["a", "b"].some((e) => p[e] === o.id && endKnown(p, e));
  };
  /** a location's `light`: a plain value or `daylight` as written; in a party's view an object `{ day?, night? }` becomes the level of the party's time of day */
  const lightFor = (o) => {
    if (LIGHTS.has(o.light)) return o.light;
    return P && isObj(o.light) ? rd.lightHalves(o.id)[P.night ? "night" : "day"] ?? undefined : undefined;
  };
  const placeOut = (o) => {
    const full = K.has(o.id);
    const secret = o.visibility === "dm-only" || (!full && o.visibility === "hidden");
    const parent = get(o.parent)?.type === "location" ? rn(o.parent) : undefined;
    const group = o.group === true ? true : undefined;
    const common = [["access", ACCESS.has(o.access) ? o.access : undefined], ["light", lightFor(o)]];
    const frame = [["bounded", typeof o.bounded === "boolean" ? o.bounded : undefined], ["group", group], ["grid", gridOut(o.grid)],
      ["orientation", orientationOut(o.orientation)], ["surface", surfaceOut(o.surface)]];
    if (!full) {
      // a container: what lays the map out, and its name
      return pack([["id", rn(o.id)], ["type", "location"], ["name", secret ? undefined : text(o.name)], ["parent", parent], ...common,
        ["ground", group ? groundOut(o.ground) : undefined], ...frame, ["levels", levelsOut(o)]]);
    }
    const legendIn = isObj(o.legend) ? o.legend : {}, terrainIn = isObj(o.terrain) ? o.terrain : {};
    const legend = {}, terrain = {};
    for (const [g, value] of Object.entries(legendIn)) {
      // a list (from 0.16) keeps the ids that go out: none drops the mark, one is written as an id
      const kept = [...g].length === 1 ? DMShape.legendIds(value).filter((id) => markKept(o, id)).map(rn) : [];
      if (kept.length) legend[g] = kept.length === 1 ? kept[0] : kept;
    }
    for (const [g, k] of Object.entries(terrainIn)) if ([...g].length === 1 && idOf(k)) { terrain[g] = k; usedKinds.add(k); }
    // a list that lost ids may be left with one that another key already names as an id (§8.2 rule 7): its cells are
    // drawn with that key, and it goes; a key that was an id keeps the id over one that became so
    const plainKey = new Map(), merge = new Map();
    const plains = Object.keys(legend).filter((g) => typeof legend[g] === "string");
    for (const g of [...plains.filter((c) => typeof legendIn[c] === "string"), ...plains.filter((c) => typeof legendIn[c] !== "string")]) {
      if (plainKey.has(legend[g])) merge.set(g, plainKey.get(legend[g])); else plainKey.set(legend[g], g);
    }
    for (const g of merge.keys()) delete legend[g];
    const shapeIn = typeof o.shape === "string" && merge.size ? o.shape.replace(/\r/g, "").split("\n").map((row) => {
      const marked = row.startsWith(">");
      return (marked ? ">" : "") + [...(marked ? row.slice(1) : row)].map((c) => merge.get(c) ?? c).join("");
    }).join("\n") : o.shape;
    const shape = typeof shapeIn === "string" ? cleanShape(shapeIn, legend, terrain, legendIn) : undefined;
    const origin = isObj(o.origin) && nat(o.origin.x) !== undefined && nat(o.origin.y) !== undefined ? { x: o.origin.x, y: o.origin.y } : undefined;
    return pack([["id", rn(o.id)], ["type", "location"], ["name", secret ? undefined : text(o.name)], ["parent", parent],
      ["description", secret ? undefined : description(P?.texts.has(o.id) ? P.texts.get(o.id) : o.description)], ...common, ["conditions", texts(o.conditions)], ["ground", groundOut(o.ground)],
      ["site", SITES.has(o.site) ? o.site : undefined], ...frame, ["shape", shape],
      ["legend", shape !== undefined && Object.keys(legend).length ? legend : undefined],
      ["terrain", shape !== undefined && Object.keys(terrain).length ? terrain : undefined],
      ["origin", origin], ["level", origin && idOf(o.level) ? rn(o.level) : undefined], ["levels", levelsOut(o)],
      ["footprint", typeof o.footprint === "string" && !o.shape && origin ? cleanFootprint(o.footprint) : undefined]]);
  };

  // ---------- passages ----------
  const sideOut = (p, end) => {
    if (!endKnown(p, end)) return undefined; // an end that does not count: nothing of its side
    const direction = rd.direction(rd.get(p.id), end);
    // the text of a side with `variants`, resolved for the party (SPEC §10.18, PLAY.md §9); the author's own description is never sent
    const resolved = P?.texts.get(`${p.id}:${end}`);
    const out = pack([["direction", DIRECTIONS.has(direction) ? direction : undefined], ["description", description(resolved)]]);
    return Object.keys(out).length ? out : undefined;
  };
  const closureOf = (p) => {
    if (p.nature === "opening") return "open";
    if (!P && Object.hasOwn(flags, `${p.id}:open`)) return flags[`${p.id}:open`] ? "open" : "closed";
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
      for (const e of ["a", "b"]) ends[e] = endKnown(o, e) ? rn(o[e]) : null;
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
  /** a creature's state, in a game's copy: what is not the default, and for a defeated one (SPEC §10.1) its attitude too */
  const stateOut = (o) => (P ? [["alive", o.alive === false ? false : undefined], ["conscious", o.conscious === false ? false : undefined], ["captured", o.captured === true ? true : undefined],
    ["attitude", isDefeated(o) && ATTITUDES.includes(o.attitude) ? o.attitude : undefined]] : []);
  const thingOut = (o) => {
    const parent = holder(o);
    const base = [["id", rn(o.id)], ["type", o.type], ["name", text(o.name)], ["parent", rn(parent)]];
    const desc = ["description", description(o.description)];
    switch (o.type) {
      case "mob": return pack([["id", rn(o.id)], ["type", "mob"], ["parent", rn(parent)], ...stateOut(o)]);
      case "npc": return pack([...base, desc, ...stateOut(o)]);
      case "loot": return pack([...base, desc, ["container", text(o.container)],
        ["items", lootTaken(o) ? itemsOut(o.items) : undefined], ["coins", lootTaken(o) ? coinsOut(o.coins) : undefined], ["light", lightOut(o.light)], ["taken", P && o.taken === true ? true : undefined]]);
      case "document": return pack([...base, desc, ["form", text(o.form)], ["text", given(o) ? body(o.text) : undefined]]);
      case "clue": return pack([...base, ["content", body(o.content)],
        ["targets", Array.isArray(o.targets) && o.targets.some(knownTarget) ? o.targets.filter(knownTarget).map(rn) : undefined]]);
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
      ["color", typeof k.color === "string" && COLOR.test(k.color) ? k.color : undefined], ["description", body(k.description)]]);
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

  if (P) return { world: { format: "openworld", version, world, objects: finalObjects }, state: { visited }, here: here ? rn(here) : null };
  return {
    world: { format: "openworld", version, world, objects: finalObjects },
    state: { visited, flags: out, night: st.night === true },
    here: here ? rn(here) : null,
  };
}
