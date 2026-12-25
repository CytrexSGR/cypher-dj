// Controller focus: which synth is in front, told to the page server (POST /controller/fokus) so a controller place that follows can load its assignments.
// This module owns the sending and nothing else: no DOM, one import (the generated leaf pult.js). Every selection source (INSTRUMENTS and the device page, the workbench, PRODUCTION, a SEQ
// deck) calls fokus.melde(selection, sourceId); app.js connects the real send function. The server derives graph and base itself and answers with the reason
// when the selection has none, so a source that cannot tell whether its selection is a synth sends it anyway.
import { PULT_ALIAS_STROEME, pultStreamKind, pultContainerPfad } from './pult.js';

const KANAL = /^[a-z]+\/\d+$/;   // a live channel path: erz/5, pad/1 (a project track id is s3 and the like)

/** The message body for a selection: { ziel } | { kanal } | { spur_id } | null (nothing: no synth in front, send nothing).
 *  A selection is { ziel } (a stage in front: `ins:<stage id>`, up to 64 characters), { kanal } or { spur_id } (spurId too),
 *  or a plain string (a channel path or a track id). A selection may carry `seite`, the page of
 *  the synth's panel that is shown (main, mod, fx ...): it goes along, so a following controller takes the mapping of that page. */
export function fokusVon(auswahl) {
  const wie = (s) => (typeof s === 'string' && s.trim() !== '' ? s.trim() : null);
  if (typeof auswahl === 'string') { const s = wie(auswahl); return s ? (KANAL.test(s) ? { kanal: s } : { spur_id: s }) : null; }
  if (!auswahl || typeof auswahl !== 'object' || Array.isArray(auswahl)) return null;
  const seite = /^[a-z0-9_-]{1,24}$/.test(auswahl.seite ?? '') ? { seite: auswahl.seite } : {};
  const ziel = wie(auswahl.ziel);
  if (ziel && ziel.length <= 64) return { ziel, ...seite };
  const kanal = wie(auswahl.kanal);
  if (kanal) return { kanal, ...seite };
  const spur = wie(auswahl.spur_id) ?? wie(auswahl.spurId);
  return spur ? { spur_id: spur, ...seite } : null;
}

/** The selection to send when the window gets the focus: the source that spoke last first, then the others in order; one that shows nothing is skipped. */
export function waehleQuelle(quellen, zuletzt) {
  const reihe = [...quellen.filter(([id]) => id === zuletzt), ...quellen.filter(([id]) => id !== zuletzt)];
  for (const [, f] of reihe) {
    let a = null;
    try { a = f(); } catch { /* a source that fails shows nothing */ }
    if (fokusVon(a)) return a;
  }
  return null;
}

/** Whether a live channel carries a synth that a controller can follow: the instrument streams erz/2, 3, 5, 6, 7, 9, 10 (erz/1 is the sample kit, erz/4 the production, erz/8 unused),
 *  and a strip of the console (every place, the loop player) while a graph is loaded on it (`geladen` = channel -> graph name, as the page holds it). The stream numbers are bound to contract/streams.ts by the test. */
export const SYNTH_STROEME = PULT_ALIAS_STROEME.filter((n) => ['instrument', 'bk'].includes(pultStreamKind[n]));
export function istSynthKanal(kanal, geladen = {}) {
  const k = typeof kanal === 'string' ? kanal.trim() : '';
  const strom = /^erz\/(\d+)$/.exec(k);
  if (strom) return SYNTH_STROEME.includes(Number(strom[1]));
  return pultContainerPfad.includes(k) && !!geladen?.[k];
}

/** The source 'strudel': the voice of the SOUND column touched last, as long as its element is shown (offsetParent !== null: a hidden place shows nothing).
 *  `merke(kanal)` on a touch, `auswahl()` is the source function for fokus.registriere. */
export function neueStimmenQuelle(dok = null) {
  let zuletzt = null;
  return {
    merke(kanal) { zuletzt = kanal; },
    auswahl() {
      if (!zuletzt) return null;
      const d = dok ?? globalThis.document;
      const el = [...(d?.querySelectorAll?.('.sound-stimme') ?? [])].find((e) => e.dataset?.sound === zuletzt);
      return el && el.offsetParent !== null ? { kanal: zuletzt } : null;
    },
  };
}

/** A source 'the channel reported last, as long as it is shown': `merke(kanal)` when a source reports, `auswahl()` is the source function for fokus.registriere.
 *  `sichtbar(kanal)` tells whether the place of that channel is still there (a window closed or a picker hidden shows nothing). Without such a source, melde(.., id) sets
 *  the source that spoke last, waehleQuelle finds nothing for it and an older source pulls the focus back at the next window focus. */
export function neueKanalQuelle(sichtbar) {
  let zuletzt = null;
  return {
    merke(kanal) { zuletzt = kanal; },
    auswahl() { return zuletzt && sichtbar(zuletzt) ? { kanal: zuletzt } : null; },
  };
}

const schluessel = (f) => JSON.stringify(f);
/** `opt.senden(body) -> Promise<{status}>` (a fetch Response will do). */
export function neuerFokusSender(opt = {}) {
  let senden = opt.senden ?? null;
  let letzte = null;        // key of the focus the server has (sent by this page, or reported by controller_fokus)
  let fehlt = false;        // the server answered 404: it does not know the route
  let schritt = null;       // key of a focus the server took by a ring step (Track left/right on the controller): the window focus must not pull it back to what this page shows
  let wartet = null;        // a selection made before a send function was connected
  let zuletzt = null;       // id of the source that spoke last
  const quellen = [];
  let erlaubt = null, darf = () => true;   // a window of one place: which sources count, and whether this window may speak now (nur)
  const zaehlt = (id) => !erlaubt || erlaubt.has(id);
  const gezeigte = () => fokusVon(waehleQuelle(quellen.filter(([id]) => zaehlt(id)), zuletzt));
  function schick(f) {
    if (!senden) { wartet = f; return true; }
    letzte = schluessel(f);
    schritt = null;
    Promise.resolve().then(() => senden(f)).then((r) => {
      fehlt = r?.status === 404;
      if (fehlt) letzte = null;
    }, () => { letzte = null; });   // a failed send is tried again at the next change
    return true;
  }
  return {
    /** A selection changed. Sends when it names a synth and differs from the last focus (opt.erzwingen: also when it does not); returns whether something went out. */
    melde(auswahl, quelle = null, opt = {}) {
      const f = fokusVon(auswahl);
      if (!f || !zaehlt(quelle)) return false;
      if (quelle) zuletzt = quelle;
      if (!darf()) return false;
      if (fehlt) return false;                    // no spam against a server that does not know the route; erneut() asks again
      if (!opt?.erzwingen && schluessel(f) === letzte) return false;   // erzwingen: a click on the tab that is chosen already (the focus may have moved elsewhere)
      return schick(f);
    },
    /** The window got the browser focus (or loaded): send what this page shows, whatever was sent last (another window may have moved the focus). */
    erneut() {
      if (schritt !== null && schritt === letzte) return false;   // the controller stepped to another synth: that stays, whatever this page shows (a selection here sends again)
      const f = darf() ? gezeigte() : null;
      if (!f) return false;
      return schick(f);
    },
    /** A click into a window of one place: it takes the focus, also back from a ring step; nothing goes out when the server has it already. */
    klick() {
      const f = darf() && !fehlt ? gezeigte() : null;
      if (!f || schluessel(f) === letzte) return false;
      return schick(f);
    },
    /** From now on only the sources `ids` count, and only while `wenn()` holds (a window of one place: what it shows, while it has the focus). */
    nur(ids, wenn) { erlaubt = new Set(ids); darf = wenn; },
    /** controller_fokus event or GET /controller/fokus: what the server has now. */
    vomServer(stand) {
      const f = stand?.fokus;
      const k = f ? fokusVon({ kanal: f.kanal, spur_id: f.spur_id, ziel: f.ziel }) : null;
      letzte = k ? schluessel(k) : null;
      schritt = k && f.schritt === true ? letzte : null;
    },
    registriere(id, auswahl) { quellen.push([id, auswahl]); },
    /** The id of the source that spoke last (a source that acts only while it is the one in front asks this). */
    zuletzt: () => zuletzt,
    verbinde(f) { senden = f; if (wartet) { const w = wartet; wartet = null; schick(w); } },
    fehlt: () => fehlt,
  };
}

/** The one sender of the page. */
export const fokus = neuerFokusSender();

/** window focus and load: the page sends what it shows now. */
export function bindeFensterFokus(fenster = globalThis.window, dok = globalThis.document) {
  if (!fenster?.addEventListener) return;
  fenster.addEventListener('focus', () => fokus.erneut());
  if (dok?.readyState === 'complete') fokus.erneut(); else fenster.addEventListener('load', () => fokus.erneut());
}
