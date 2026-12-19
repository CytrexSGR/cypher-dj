// The fixed colour of the boxes of a housing when NO controller drives them (ADR 048, the open item of ADR 047 "Where the colour shows"). GET /graphen/panel gives
// `farben`: {knob number: {familie, farbe}}, the colour of the box schema family of the knob (one colour per family from schemas/index.json, the shade of the second and third
// box of a family in its panel); the page keeps no palette of its own. The housings of RAWLINE, LOWLINE and TAKT paint box titles and knob arcs with it; a controller that drives
// a box overlays it (ctl_farben_stream.js faerbeGehaeuse). This module only holds what the server said, per panel name, and tells the painter when it arrived. Imports only ctl_farbe.js.
import { festeFarbe } from './ctl_farbe.js';

const stand = new Map();      // panel name -> Map(knob number -> { schluessel, led, text, lesbar })
const laeuft = new Map();     // panel name -> Promise of the ask in flight
const hoerer = new Set();
const maler = new Set();      // painters of one housing: f(housing element)

/** Registers `f(name)`, called when the colours of a panel arrived (ctl_farben_stream.js repaints the housings). */
export function beiGrundfarben(f) { hoerer.add(f); }

/** Registers `f(housing)`, called when a housing has (re)built its knob boxes or its colours arrived (ctl_farben_stream.js paints that one housing). */
export function beiGehaeuse(f) { maler.add(f); }

/** A housing tells that its knob boxes stand now (LOWLINE after its sound field, TAKT after a parameter page, RAWLINE once its colours arrived): the housing that contains
 *  `knoten` is painted at once. The colours may have arrived BEFORE the boxes were built (a cached panel, or the fetch answering first), so a paint on arrival is not enough. */
export function meldeGehaeuse(knoten) {
  const g = knoten?.closest?.('.rw-gehaeuse, .ll-gehaeuse, .tg-gehaeuse') ?? knoten;
  if (!g?.dataset) return;
  for (const f of maler) { try { f(g); } catch { /* a painter that fails must not stop the others */ } }
}

/** For tests: forget everything. */
export function vergissGrundfarben() { stand.clear(); laeuft.clear(); }

/** Stores the `farben` of the answer of GET /graphen/panel?name=<name> (a missing or damaged field gives no colour) and tells the listeners. Returns the map. */
export function merkeGrundfarben(name, farben) {
  const m = new Map();
  for (const [nr, z] of Object.entries(farben && typeof farben === 'object' ? farben : {})) {
    const f = /^[1-9][0-9]*$/.test(nr) ? festeFarbe(z) : null;
    if (f) m.set(`k${nr}`, f);
  }
  stand.set(name, m);
  for (const f of hoerer) { try { f(name); } catch { /* a painter that fails must not stop the others */ } }
  return m;
}

/** The colours of panel `name` as Map("k<nr>" -> { schluessel, led, text, lesbar }), or null while the server has not answered (yet). */
export function grundfarbenVon(name) {
  return typeof name === 'string' && name !== '' ? stand.get(name) ?? null : null;
}

/** Asks the server once per page and panel (a housing that does not fetch the panel itself, RAWLINE); a failed ask is forgotten, so the next open asks again. */
export function holeGrundfarben(name, hol = typeof fetch === 'function' ? fetch : null) {
  if (stand.has(name) || !hol) return Promise.resolve(grundfarbenVon(name));
  if (!laeuft.has(name)) {
    laeuft.set(name, (async () => {
      try {
        const r = await hol(`/graphen/panel?name=${encodeURIComponent(name)}`);
        if (r?.ok) merkeGrundfarben(name, (await r.json())?.farben);
      } catch { /* the page server is gone: the next open asks again */ } finally { laeuft.delete(name); }
    })());
  }
  return laeuft.get(name).then(() => grundfarbenVon(name));
}
