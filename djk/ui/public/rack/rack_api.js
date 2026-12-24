// The requests of the rack view: one function per route of areas/rack/contract.ts (the paths are RACK_PFADE of rack_model.js). Every call answers
// { ok, code, j } and never throws: a page server that is gone or an answer that is no JSON is { ok: false, j: { text } }, so a view only decides what to show.
import { RACK_PFADE, welleAbfrage, vorhoerKoerper } from './rack_model.js';

async function frage(pfad, opt) {
  try {
    const r = await fetch(pfad, opt);
    let j = null;
    try { j = await r.json(); } catch { j = null; }
    return { ok: r.ok && j?.ok !== false, code: r.status, j: j ?? { text: `no answer (${r.status})` } };
  } catch (e) {
    return { ok: false, code: 0, j: { text: `The page server does not answer: ${e.message}` } };
  }
}
const post = (pfad, daten) => frage(pfad, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(daten ?? {}) });

export const rackApi = {
  zustand: (strom) => frage(`${RACK_PFADE.zustand}?strom=${strom}&leer=ok`),   // leer=ok: a stream without a kit answers 200, not 404
  kitWaehlen: (strom, kit) => post(RACK_PFADE.kit_waehlen, { strom, kit }),
  padEinstellen: (koerper) => post(RACK_PFADE.pad_einstellen, koerper),
  rueckgaengig: (strom) => post(RACK_PFADE.rueckgaengig, { strom }),
  /** The selected pad, told to the page server: the learned pad knobs act on it (W1-F). A controller hit (`treffer`) is answered with the pad that is selected then.
   *  `leer`: the note is an empty cell, the knobs write nothing. */
  auswahl: (strom, note, { treffer = false, leer = false } = {}) => post(RACK_PFADE.auswahl, { strom, note, ...(treffer ? { treffer } : {}), ...(leer ? { leer } : {}) }),
  anspielen: (strom, note, vel = 100) => post(RACK_PFADE.anspielen, { strom, note, vel }),
  /** R1 preview: POST /kits/vorhoeren {name, pad} of the part that holds the note (no `kit:a+b` names). */
  vorhoeren: (zustand, note) => post('/kits/vorhoeren', vorhoerKoerper(zustand, note)),
  welle: (zustand, note) => frage(`${RACK_PFADE.welle}?${welleAbfrage(zustand, note)}`),
  /** A take of the master or of a place onto a pad; answers when the take is on the pad (seconds). */
  resample: (koerper) => post(RACK_PFADE.resample, koerper),
  kits: () => frage('/kits'),
  /** Where the controller pads are (the controller focus of the page server; later changes come as `controller_fokus` events). */
  fokus: () => frage('/controller/fokus'),
};
