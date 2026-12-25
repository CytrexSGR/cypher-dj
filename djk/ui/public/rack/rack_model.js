// The rack view without a DOM: pages of pads, the free notes of the empty cells, the parts of a kit target, the knob table of the selected pad with its
// conversions, the request bodies. The state it works on is the answer of GET /rack/zustand (areas/rack/contract.ts: RackZustand, RackPad); a browser cannot
// load the contract file (TypeScript), so the route paths are repeated here and tests/rack_model.test.mjs holds them against RACK_ROUTEN.
import { skaliere, entskaliere, formatiereWert } from '../panel_skala.js';
import { deviceShort } from '../device_names.js';

export const RACK_PFADE = {
  zustand: '/rack/zustand', kit_waehlen: '/rack/kit_waehlen', pad_setzen: '/rack/pad_setzen', pad_einstellen: '/rack/pad_einstellen',
  rueckgaengig: '/rack/rueckgaengig', auswahl: '/rack/auswahl', anspielen: '/rack/anspielen', welle: '/kits/welle', aufnahme_lesen: '/rack/aufnahme', aufnahme: '/rack/aufnahme',
  resample: '/rack/resample', pad_aus_schnitt: '/rack/pad_aus_schnitt',
};
export const SEITE_PADS = 16;      // the grid of the large view: 4 x 4
export const KOMPAKT_PADS = 8;     // the strip of the compact deck
export const WELLE_PAARE = 64;     // min/max pairs asked per sound
export const BASIS_NOTEN = 128;    // notes 0..127 are the base kit, 128 and up the additional kit of `kit:a+b`
/** A click on a pad plays it through the core, `POST /rack/anspielen` (`/erz/pad`: the voice that the pattern would start, with the filter, drive and envelope of the pad).
 *  R1 used POST /kits/vorhoeren (a TypeScript render of schema 2 only); it stays for the library and the compact hand tools. */
export const PAD_ANSPIELEN_KERN = true;
/** The send knobs (room = fx/3, delay = fx/4) are saved in kit.json by the page server. Since W2-G a hit reaches the effect channels through the track strip of its
 *  stream (the core's send path, ADR 024 "Sends"), so the knobs are live. A send is still silent while no graph is loaded on its channel: the view names that reason
 *  (SEND_KEIN_GRAPH) instead of disabling the knob. With SENDS_AKTIV false the knobs would be shown disabled with SEND_GRUND again. */
export const SENDS_AKTIV = true;
export const SEND_GRUND = 'Deaf for now: the send path from the pad to the stream effects does not exist yet';
export const SEND_KEIN_GRAPH = 'kein_graph: no graph is loaded on this effect channel, so the send is silent until one is';
export const SCHNELL_KITS_MAX = 5;

const nachNote = (pads) => [...(pads ?? [])].sort((a, b) => a.note - b.note);

/** Free notes of the base kit for empty cells: after the highest base note upwards, then wrapping to the low notes. */
function freieNoten(pads, anzahl) {
  const belegt = new Set(pads.map((p) => p.note));
  const basis = pads.filter((p) => p.note < BASIS_NOTEN).map((p) => p.note);
  const letzte = basis.length ? Math.max(...basis) : -1;
  const aus = [];
  for (let i = 1; i <= BASIS_NOTEN && aus.length < anzahl; i++) {
    const note = (letzte + i + BASIS_NOTEN) % BASIS_NOTEN;
    if (!belegt.has(note)) aus.push(note);
  }
  return aus;
}
const hatFreieNote = (pads) => pads.filter((p) => p.note < BASIS_NOTEN).length < BASIS_NOTEN;
/** The first free pad of the kit (the first empty cell of the grid), null when the base kit is full. */
export const ersteFreieNote = (pads) => freieNoten(pads ?? [], 1)[0] ?? null;

/** Number of pages: the pads plus one empty cell to add a sound to, as long as the base kit has a free note (at least 1 page). */
export function seitenZahl(pads, proSeite = SEITE_PADS) {
  const n = (pads ?? []).length + (hatFreieNote(pads ?? []) ? 1 : 0);
  return Math.max(1, Math.ceil(n / proSeite));
}
/** The cells of one page: [{ pad }] in note order, on the last page followed by empty cells [{ leer: true, note }] (the note a drop on it would set). */
export function seitenZellen(pads, seite, proSeite = SEITE_PADS) {
  const alle = nachNote(pads);
  const zahl = seitenZahl(alle, proSeite);
  const s = Math.min(zahl - 1, Math.max(0, Math.trunc(seite) || 0));
  const zellen = alle.slice(s * proSeite, (s + 1) * proSeite).map((pad) => ({ pad }));
  if (zellen.length < proSeite) for (const note of freieNoten(alle, proSeite - zellen.length)) zellen.push({ leer: true, note });
  return zellen;
}
/** The page of a note (to bring a selected pad into view). */
export function seiteVonNote(pads, note, proSeite = SEITE_PADS) {
  const i = nachNote(pads).findIndex((p) => p.note === note);
  return i < 0 ? 0 : Math.floor(i / proSeite);
}

/** The text of a pad: `bd:2` when its bank has several sounds, else `bd`. */
export function padText(pad, pads) {
  const mehrere = (pads ?? []).some((p) => p !== pad && p.name === pad.name);
  return mehrere ? `${pad.name}:${pad.variante ?? 0}` : pad.name;
}

// ---- kit target ------------------------------------------------------------------------------------------------------------------------------------
export const basisKit = (z) => z?.teile?.[0] ?? String(z?.kit ?? '').split('+')[0];
/** The kit target after picking `kit` as base kit: the additional kits (`+rec`) stay. */
export function zielMitKit(ziel, kit) {
  const teile = String(ziel ?? '').split('+').filter(Boolean);
  return [kit, ...teile.slice(1)].join('+');
}
/** The kit part and the note inside it for a note of the grid: 128 and up is the additional kit (its own notes start at 0 again). */
export function teilVonNote(z, note) {
  const teile = z?.teile ?? [];
  if (note >= BASIS_NOTEN && teile.length > 1) return { name: teile[1], note: note - BASIS_NOTEN };
  return { name: teile[0] ?? '', note };
}
export function welleAbfrage(z, note, n = WELLE_PAARE) {
  const t = teilVonNote(z, note);
  return new URLSearchParams({ name: t.name, note: String(t.note), n: String(n) }).toString();
}
/** The body of POST /kits/vorhoeren (it takes no `kit:a+b` names: the part and the pad inside it). */
export function vorhoerKoerper(z, note) {
  const t = teilVonNote(z, note);
  return { name: t.name, pad: t.note };
}
/** Where the pads of a controller are, from the answer of GET /controller/fokus (the same object as the `controller_fokus` event): 'hier' they play the rack of
 *  stream 1, 'ohne' the rack is in front but no controller has pads, 'weg' they play something else, null unknown (no answer yet, or a stream the pads never play). */
export function padsOrt(lage, strom) {
  if (strom !== 1 || !Array.isArray(lage?.pads)) return null;
  if (lage.pads.some((p) => p.art === 'strom')) return 'hier';
  return lage.pads.length === 0 && /^rack-/.test(lage.fokus?.seite ?? '') ? 'ohne' : 'weg';
}
/** The velocity 40..127 of a press at `y` pixels below the top of a pad of height `h`: the top is hardest, the middle 100 (as before), the bottom soft. */
export function anschlagAusHoehe(y, h) {
  if (!(h > 0)) return 100;
  const f = Math.max(0, Math.min(1, 1 - y / h));
  return Math.round(f >= 0.5 ? 100 + (f - 0.5) * 54 : 40 + f * 120);
}
/** The kits of the quick chips: the current one first, then the last used, then the rest, no doubles, at most SCHNELL_KITS_MAX. */
export function schnellKits(aktuell, zuletzt, weitere) {
  return [...new Set([aktuell, ...(zuletzt ?? []), ...(weitere ?? [])].filter(Boolean))].slice(0, SCHNELL_KITS_MAX);
}

// ---- the knob table of the selected pad: SOURCE, FILTER, DRIVE, AMP, PAN / SEND, CHOKE (all visible at once, no tabs) -------------------------------------
// A knob: key of kit.json / the request, name, range (panel_skala.js: min, max, optional `mitte` that sits at knob position 0.5, `log`), the value at rest (the key
// is removed), decimals kept, readout (`format` of panel_skala.js, or `anzeige(value)` for a unit it has no format for), unit text. `ende`: the top of the knob is
// "no value" (the key is removed) and reads `endeText` (END, OPEN, OFF). The rest value is the default of the core when the key is absent (kit_param.h `vorgabe`, pinned
// by rack_model.test.mjs), so a knob never shows something other than what sounds. Where the core's value for an absent key depends on another key, `ruheMit` names it:
// `sustain` is absent-full without a decay and absent-silent with one, so its readout follows `decay`; and `ausdruecklich` keeps the key written even at the rest value
// (a sustain of 1 next to a decay is a different sound than no sustain key). `taub`: marks a send; it is deaf only while SENDS_AKTIV is false (the reason is SEND_GRUND);
// `kanal` names the effect channel of a send. The ranges are fixed for lack of the length of the sound (the contract carries none): start and end reach 2 s and 4 s, a
// longer cut is made by hand tool. Every range lies inside the limits of the page server (project/kit_schema3.ts), which rack_model.test.mjs checks.
const sek = (w) => formatiereWert(w * 1000, 'ms');
const prozent = (w) => formatiereWert(w, 'percent');
const panText = (w) => { const d = Math.round((w - 0.5) * 200); return d === 0 ? 'C' : d < 0 ? `L ${-d}` : `R ${d}`; };
const gainText = (w) => (w <= 0 ? '-inf dB' : formatiereWert(20 * Math.log10(w), 'db'));
const FILTER_TYP = {
  schluessel: 'ftype', titel: 'Filter slope: 12 dB per octave, the ladder model, or 24 dB per octave', standard: '12db',
  optionen: [{ wert: '12db', text: '12 dB', titel: '12 dB per octave (default)' }, { wert: 'ladder', text: 'LADDER', titel: 'Ladder filter model' }, { wert: '24db', text: '24 dB', titel: '24 dB per octave' }],
};
export const GRUPPEN = [
  {
    id: 'source', titel: 'SOURCE',
    knoepfe: [
      { schluessel: 'halbton', name: 'Pitch', titel: 'Pitch of the pad in semitones (varispeed)', bereich: { min: -48, max: 48 }, standard: 0, stellen: 2, format: 'raw', einheit: 'st' },
      { schluessel: 'start_ms', name: 'Start', titel: 'Where the sound starts, in milliseconds', bereich: { min: 0, max: 2000, mitte: 150 }, standard: 0, stellen: 0, format: 'ms' },
      { schluessel: 'ende_ms', name: 'End', titel: 'Where the sound ends, in milliseconds (top: to the end of the sound)', bereich: { min: 0, max: 4000, mitte: 300 }, standard: null, stellen: 0, format: 'ms', ende: true },
    ],
  },
  {
    id: 'filter', titel: 'FILTER',
    typ: FILTER_TYP,
    knoepfe: [
      { schluessel: 'cutoff', name: 'Cutoff', titel: 'Low pass cutoff in Hz (top: open, no filter)', bereich: { min: 20, max: 20000, mitte: 1000, log: true }, standard: null, stellen: 0, format: 'hz', ende: true, endeText: 'OPEN' },
      { schluessel: 'resonance', name: 'Reso', titel: 'Resonance of the filter in dB', bereich: { min: 0, max: 50, mitte: 8 }, standard: 1, stellen: 1, format: 'db' },
      { schluessel: 'lpenv', name: 'Env', titel: 'Depth of the filter envelope in octaves (negative: the cutoff falls on the hit). As in Strudel the envelope is on as soon as one of the F knobs is set and then runs 1 octave without this key; 0 turns it off', bereich: { min: -8, max: 8 }, standard: 1, stellen: 2, format: 'raw', einheit: 'oct' },
      { schluessel: 'lpattack', name: 'F Att', titel: 'Attack of the filter envelope', bereich: { min: 0, max: 2, mitte: 0.2 }, standard: 0.005, stellen: 3, anzeige: sek },
      { schluessel: 'lpdecay', name: 'F Dec', titel: 'Decay of the filter envelope', bereich: { min: 0, max: 2, mitte: 0.3 }, standard: 0.14, stellen: 3, anzeige: sek },
      { schluessel: 'lpsustain', name: 'F Sus', titel: 'Sustain level of the filter envelope', bereich: { min: 0, max: 1 }, standard: 0, stellen: 2, anzeige: prozent },
      { schluessel: 'lprelease', name: 'F Rel', titel: 'Release of the filter envelope', bereich: { min: 0, max: 2, mitte: 0.3 }, standard: 0.1, stellen: 3, anzeige: sek },
    ],
  },
  {
    id: 'drive', titel: 'DRIVE',
    knoepfe: [
      { schluessel: 'shape', name: 'Shape', titel: 'Waveshaper drive', bereich: { min: 0, max: 1 }, standard: 0, stellen: 2, anzeige: prozent },
      { schluessel: 'crush', name: 'Crush', titel: 'Bit crusher: the bit depth (top: off, 16 bit)', bereich: { min: 1, max: 16 }, standard: null, stellen: 0, anzeige: (w) => `${w} bit`, ende: true, endeText: 'OFF' },
      { schluessel: 'coarse', name: 'Coarse', titel: 'Sample rate reducer: hold every n-th sample', bereich: { min: 1, max: 64, log: true }, standard: 1, stellen: 0, anzeige: (w) => `${w}x` },
    ],
  },
  {
    id: 'amp', titel: 'AMP',
    knoepfe: [
      { schluessel: 'attack_ms', name: 'Attack', titel: 'Fade-in of the pad in milliseconds', bereich: { min: 0, max: 2000, mitte: 50 }, standard: 0, stellen: 1, format: 'ms' },
      { schluessel: 'decay', name: 'Decay', titel: 'Time the level falls to the sustain level (top: off, the sound plays through)', bereich: { min: 0.01, max: 4, log: true }, standard: null, stellen: 3, anzeige: sek, ende: true, endeText: 'OFF' },
      { schluessel: 'sustain', name: 'Sustain', titel: 'Level after the decay. Without this key the sound plays at full level, and with a decay set it falls to silence; a value set here always counts (0 without a decay is silent after 1 ms)', bereich: { min: 0, max: 1 }, standard: 1, stellen: 2, anzeige: prozent, ausdruecklich: true, ruheMit: { schluessel: 'decay', wert: 0 } },
      { schluessel: 'release_ms', name: 'Release', titel: 'Fade-out after the hit (or the note off with HOLD) in milliseconds', bereich: { min: 0, max: 10000, mitte: 500 }, standard: 0, stellen: 0, format: 'ms' },
      { schluessel: 'gain', name: 'Gain', titel: 'Level of the pad (a gain of the pattern multiplies with it)', bereich: { min: 0, max: 4, mitte: 1 }, standard: 1, stellen: 2, anzeige: gainText },
    ],
    schalter: { schluessel: 'halten', text: 'HOLD', titel: 'The sound holds until the note off and releases then' },
  },
  {
    id: 'pansend', titel: 'PAN / SEND',
    knoepfe: [
      { schluessel: 'pan', name: 'Pan', titel: 'Position in the stereo field', bereich: { min: 0, max: 1 }, standard: 0.5, stellen: 2, anzeige: panText },
      { schluessel: 'room', name: 'Room', titel: 'Send to the reverb channel fx/3', bereich: { min: 0, max: 1 }, standard: 0, stellen: 2, anzeige: prozent, taub: 'nur_strom_fx', kanal: 'fx/3' },
      { schluessel: 'delay', name: 'Delay', titel: 'Send to the delay channel fx/4', bereich: { min: 0, max: 1 }, standard: 0, stellen: 2, anzeige: prozent, taub: 'nur_strom_fx', kanal: 'fx/4' },
    ],
  },
  { id: 'choke', titel: 'CHOKE', knoepfe: [], wahl: { schluessel: 'choke', titel: 'Pads of one choke group cut each other off (OFF: none)' } },
];
/** The reason a knob is deaf (a send while SENDS_AKTIV is false), or null. */
export const taubGrund = (def) => (def?.taub && !SENDS_AKTIV ? SEND_GRUND : null);
/** The text of a send under the knobs: its channel and the graph that is loaded there (`geladen` = the `geladen` of GET /graphen). */
export const sendText = (def, geladen) => `${def.kanal}: ${deviceShort(geladen?.[def.kanal]) || 'no graph'}`;
/** `kein_graph` when the effect channel of a send has no graph loaded (the send is silent then), else null; a knob without a channel has none. */
export const sendGrund = (def, geladen) => (def?.kanal && !geladen?.[def.kanal] ? 'kein_graph' : null);
export const alleSchluessel = () => GRUPPEN.flatMap((g) => [...g.knoepfe.map((k) => k.schluessel), ...(g.typ ? [g.typ.schluessel] : []), ...(g.schalter ? [g.schalter.schluessel] : []), ...(g.wahl ? [g.wahl.schluessel] : [])]);
export const knopfDef = (schluessel) => GRUPPEN.flatMap((g) => g.knoepfe).find((k) => k.schluessel === schluessel);

const runde = (w, stellen) => { const f = 10 ** stellen; return Math.round(w * f) / f; };
/** Knob position 0..1 -> the value of the key (`null` at the top of an end knob: the key is removed). */
export function wertVonKnopf(def, k) {
  if (def.ende && k >= 0.999) return null;
  return runde(skaliere(k, def.bereich), def.stellen);
}
/** The value of a key (undefined = not set) -> knob position 0..1. */
export function knopfVonWert(def, wert, params) {
  if (typeof wert !== 'number') return def.ende ? 1 : entskaliere(ruheWert(def, params), def.bereich);
  return entskaliere(wert, def.bereich);
}
/** What the core plays when the key of the knob is absent from the pad (`params` = the keys of the pad, when known). */
export function ruheWert(def, params) {
  const m = def.ruheMit;
  return m && typeof params?.[m.schluessel] === 'number' ? m.wert : (def.standard ?? 0);
}
export function wertText(def, wert, params) {
  if (wert === null || wert === undefined) return def.ende ? (def.endeText ?? 'END') : (def.ruheMit ? wertText(def, ruheWert(def, params)) : '');
  return def.anzeige ? def.anzeige(wert) : formatiereWert(wert, def.format, def.einheit);
}
/** The body of POST /rack/pad_einstellen for knob position k. At the rest value the key is removed (`null`), so kit.json stays clean. */
export function einstellKoerper(def, strom, note, k) {
  const w = wertVonKnopf(def, k);
  return { strom, note, [def.schluessel]: w === null || (w === def.standard && !def.ausdruecklich) ? null : w };
}
/** The key of a choice of a chip group (the filter slope) for the request: the default choice removes the key. Stream and note are added by the store. */
export function wahlTeil(typ, wert) {
  return { [typ.schluessel]: wert === typ.standard ? null : wert };
}
/** The chips of the choke group: OFF, 1..8, and a group above that (set by hand tool) so a set value never hides. */
export function chokeOptionen(aktuell) {
  const werte = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  if (Number.isInteger(aktuell) && aktuell > 8) werte.push(aktuell);
  return werte.map((wert) => ({ wert, text: wert === 0 ? 'OFF' : String(wert), titel: wert === 0 ? 'No choke group' : `Choke group ${wert}` }));
}

/** A string that changes when anything the view shows changes (pads, names, parameters, kit, undo count). */
export function zustandSig(z) {
  if (!z) return '';
  return JSON.stringify([z.kit, z.fassung ?? null, z.schema, z.rueckgaengig, (z.pads ?? []).map((p) => [p.note, p.name, p.variante, p.welle, p.params, p.gruppe ?? null])]);
}
