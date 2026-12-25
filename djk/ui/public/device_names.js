// The one place that turns a graph name (a file name: fx-tape-dub) into the name a person reads (Tape Dub). The server names every graph
// (GET /graphen `titel`, graph_titles.ts); the page keeps what it was told and shows the file name of a graph it was never told about.
// Narrow places (chips, tabs, track heads) take the short title, without the leading word "Cypher". The file name stays the id everywhere,
// in the tooltip (deviceTip) and in every search (searchWords).

/** Characters a title may have (the panel title of a graph). */
export const TITLE_MAX = 40;
/** Characters a short title of a shipped graph may have. */
export const SHORT_MAX = 24;
/** What the narrowest place, the chip of an effect chain, holds: this many lines of this many characters. */
export const CHIP_LINE = 12;
export const CHIP_LINES = 2;

export const shortTitle = (title) => String(title ?? '').replace(/^Cypher\s+(?=\S)/, '');

/** How a name breaks into the lines of a chip: at blanks, and after a hyphen. A single word longer than a line stays whole. */
export function chipLines(text, line = CHIP_LINE) {
  const lines = [];
  let glued = false;
  for (const word of String(text ?? '').split(/\s+/).filter(Boolean)) {
    for (const [i, part] of word.split(/(?<=-)/).entries()) {
      glued = i > 0;
      const last = lines[lines.length - 1];
      const joined = last === undefined ? part : `${last}${glued ? '' : ' '}${part}`;
      if (last !== undefined && joined.length <= line) lines[lines.length - 1] = joined;
      else lines.push(part);
    }
  }
  return lines;
}

const titles = new Map();   // graph name -> title, as the server said last
const listeners = new Set();

/** Takes the titles of a list of GET /graphen (or of any entries {name, titel}); the listeners redraw when one is new. */
export function learnNames(graphs) {
  let changed = false;
  for (const g of Array.isArray(graphs) ? graphs : []) {
    if (typeof g?.name !== 'string' || typeof g.titel !== 'string' || g.titel === '' || titles.get(g.name) === g.titel) continue;
    titles.set(g.name, g.titel);
    changed = true;
  }
  if (changed) for (const f of [...listeners]) { try { f(); } catch (e) { console.error('Device names:', e); } }
  return changed;
}
/** Forgets every title (tests). */
export function forgetNames() { titles.clear(); }
/** `f()` runs after a title was learned: a view that drew file names draws again. Returns the function that removes it. */
export function onNames(f) { listeners.add(f); return () => listeners.delete(f); }
/** Fetches the list once; a window that shows device names and fetches no list of its own calls this. Without a server the file names stay. */
export async function loadNames(get = (u) => fetch(u)) {
  try { const r = await get('/graphen'); if (r?.ok) learnNames((await r.json())?.graphen); } catch { /* no page server: the file names stay */ }
}

/** The title of a graph the server named, else null. */
export const knownTitle = (graph) => titles.get(graph) ?? null;
export const deviceName = (graph) => titles.get(graph) ?? String(graph ?? '');
export const deviceShort = (graph) => shortTitle(deviceName(graph));
/** The title of a list entry ({name, titel?, anzeige?}). A `titel` that only repeats the file name says nothing: `anzeige` wins over it. */
export const entryName = (entry) => String((entry?.titel !== entry?.name ? entry?.titel : null) ?? titles.get(entry?.name) ?? entry?.anzeige ?? entry?.name ?? '');
/** Title and file name, for a tooltip. */
export const deviceTip = (graph) => { const t = deviceName(graph); return t === String(graph ?? '') ? t : `${t} (${graph})`; };
