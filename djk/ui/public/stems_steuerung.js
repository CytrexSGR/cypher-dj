// The controls of a stems place that holds a live module (UI gap list: KEY, FADE OUT, SAVE AS MODULE, SEPARATE AGAIN). Pure: the model of what the place
// shows (stemsSteuerung) and the four calls with an injected holeJson, so they run in node tests. stems_view.js draws them.
// The place n is the container slot A..D (live_module.js SLOTS); the server takes the letter (or 1..4) as `slot`.
import { modulAnsicht, tonartAnsicht, SLOTS } from './live_module.js';
import { gruppeVon } from './slots.js';

/** The bar counts POST /modul/leeren accepts (areas/live/leeren.ts LEEREN_TAKTE); 0 clears at once. */
export const FADE_TAKTE = Object.freeze([0, 1, 2, 4, 8, 16]);
/** The length the FADE OUT chips start on. */
export const FADE_VORGABE = 4;
/** The bar counts POST /modul/blend accepts (the same list as the fade-out); 0 blends at once. */
export const BLEND_TAKTE = FADE_TAKTE;

const MINUS = '−';
const vorzeichen = (n) => (n > 0 ? `+${n}` : n < 0 ? `${MINUS}${Math.abs(n)}` : '0');

/**
 * What the stems place n shows for its module, or null when the place holds no live module (then there are no controls).
 * projekt = the live project, stand = GET /modul/stand, stems = the proj_stems state ({auftrag_id, zustand, prozent}) or null.
 */
export function stemsSteuerung(projekt, stand, stems, n) {
  const gruppeId = gruppeVon(projekt?.plaetze ?? null, n);
  const slot = SLOTS[n - 1];
  const g = projekt?.live && slot && projekt.plaetze?.[n - 1]?.typ === 'stems' ? (projekt.gruppen ?? []).find((x) => x.id === gruppeId && x.ausgang === undefined) : undefined;
  if (!g?.modul) return null;
  const ansicht = modulAnsicht(projekt, stand, stems).slots.find((s) => s.slot === slot);
  if (!ansicht || ansicht.leer) return null;
  const fade = stand?.leeren?.[slot];
  const laeuft = fade?.zustand === 'rampe';
  const z = ansicht.zustand;
  const status = laeuft ? { art: 'trennt', text: `${g.modul.titel} · FADING OUT ${fade.takte} bar${fade.takte === 1 ? '' : 's'}` }
    : { art: z.art, text: `${g.modul.titel} · ${z.text}` };
  return {
    slot, gruppeId, titel: g.modul.titel, key: tonartAnsicht(stand?.[slot]), zustand: z, status,
    leeren: { laeuft, takte: laeuft ? fade.takte : null },
    neuTrennen: { sichtbar: z.art === 'fehler', text: z.text },
    // BLEND: one row per stem that has a new instrument path (Drums, Bass); wert 0 = the original, 1 = the new path
    blend: ansicht.stems.filter((x) => x.neu).map((x) => ({ stem: x.stem, name: x.name, wert: x.blend ?? 0, laeuft: stand?.blend?.[slot]?.[x.stem]?.zustand === 'rampe' })),
  };
}

const grundVon = (j, status) => j?.text ?? j?.fehler ?? `status ${status}`;
const abgelehnt = (was, r) => ({ ok: false, text: `${was} refused: ${grundVon(r.j, r.status)}` });

/** KEY: adapts the module of `slot` to the key of the deck on the master (POST /modul/tonart). */
export async function passeTonartAn(holeJson, slot) {
  const r = await holeJson('/modul/tonart', { slot });
  if (r.status !== 200) return abgelehnt('KEY', r);
  const { abstand, bewegt, deck_tonart: deck } = r.j ?? {};
  return { ok: true, text: bewegt === 0 || typeof abstand !== 'number' ? `Module ${slot} is already in key with ${deck ?? 'the deck'}`
    : `Module ${slot} adapted to ${deck ?? 'the deck'}: ${vorzeichen(abstand)} semitones` };
}

/** FADE OUT: the module fader ramps down over `takte` bars, then the module leaves the place (POST /modul/leeren; saved to the store first). */
export async function blendeAus(holeJson, slot, takte) {
  const r = await holeJson('/modul/leeren', { slot, takte });
  if (r.status !== 200) return abgelehnt('FADE OUT', r);
  return { ok: true, text: takte === 0 ? `Module ${slot} cleared` : `Module ${slot} fades out over ${takte} bar${takte === 1 ? '' : 's'}` };
}

/** SAVE AS MODULE: puts the module group into the module store (POST /modul/speichern). */
export async function sichereModul(holeJson, gruppeId) {
  const r = await holeJson('/modul/speichern', { gruppe_id: gruppeId });
  if (r.status !== 200) return abgelehnt('SAVE AS MODULE', r);
  const fehlt = r.j?.audio_fehlt;
  return { ok: true, text: `Module saved (${r.j?.modul_id})${fehlt?.length ? `, audio missing: ${fehlt.join(', ')}` : ''}` };
}

/** SEPARATE AGAIN: starts the stem separation of the module of `slot` once more (POST /modul/stems). */
export async function trenneNeu(holeJson, slot) {
  const r = await holeJson('/modul/stems', { slot });
  return r.status === 200 ? { ok: true, text: `Separating the stems of module ${slot} again` } : abgelehnt('SEPARATE AGAIN', r);
}

/** BLEND: sets the blend of one stem between the original (0) and its new instrument path (1), at once or as a ramp over `takte` bars (POST /modul/blend). */
export async function setzeBlend(holeJson, slot, stem, wert, takte) {
  const name = `${stem.charAt(0).toUpperCase()}${stem.slice(1)}`, prozent = Math.round(wert * 100);
  const r = await holeJson('/modul/blend', { slot, stem, wert, ...(takte > 0 ? { takte } : {}) });
  if (r.status !== 200) return abgelehnt('BLEND', r);
  return { ok: true, text: takte > 0 ? `${name} of module ${slot} blends to ${prozent}% new over ${takte} bar${takte === 1 ? '' : 's'}` : `${name} of module ${slot} blended to ${prozent}% new` };
}
