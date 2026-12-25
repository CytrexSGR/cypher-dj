// Sequence window of a machine place (pure model, no DOM): what the live window under the transport row of a DJ place shows. The notes are not in the
// stand of GET /maschine/stand but in the live project; the cell of a track/unit is read the way the large faces read it, and turned into steps with
// the pure readers of the faces (trigsAusZelle, rb schritteAusZelle, the LOWLINE and RAWLINE readers).
//
// sequenzAnsicht(a, stand, projekt, wahl) -> null | { art: 'raster' | 'einheiten' | 'rolle', zeilen, laenge, sb, alle: { moeglich, an } }
//   art 'raster'    TAKT-16 / free box: one row per track, cells { an, vel (0..1) }
//   art 'einheiten' RB-338: one row per unit, cells { gate: 'pause' | 'note' | 'halten', text, akzent, slide }
//   art 'rolle'     RAWLINE / LOWLINE: one piano roll { lo, hi, noten: [{ i, len, ton, akzent, slide }] }
// Step rates (S-FEIN): a row has its own step `sb` (beats, from the cell `schritt`, default 0.25). The view counts in its FINEST row step `sb` (v.sb) and `laenge`
// is the longest row in those steps (at least a bar); a row with a coarser step has `spanne` = row step / view step (1 or 2) and its cell spans that many columns,
// so equal times stand under each other. `zeile.laenge` and `zeile.zellen` stay in the row's own steps; kopfSchritt answers in view steps.
// kopfSchritt(zeile, beat) -> the 0-based step of the playhead of a row (in view steps) or null. fensterVon(wahl, laenge, kopf, sb?) -> { ab, n }.
import { laufSchritt } from './model.js';
import { trigsAusZelle } from './bar_model.js';
import { schritteAusZelle as rbSchritte } from './rb_schritte.js';
import * as LL from './lowline.js';
import * as RW from './rawline.js';
import { schrittFenster } from './area_choice.js';
import { schrittBeats, schritteProTakt, zellSchritte, taktKlassen } from './schritt_grid.js';

export const SPUREN_KOLLAPS = 8;       // more tracks than this: only tracks with a cell are shown unless ALL is chosen
export const RB_MAX = 64;              // the RB-338 face reads up to 64 steps (4 bars)
export const TAKT_MAX = 128;           // the TAKT face reads up to 128 steps
const EPS = 1e-6;
const TASTEN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Name of a pitch class without octave: `C`, `D#`. */
export const notenName = (ton) => TASTEN[((Math.round(ton) % 12) + 12) % 12];

/** The project track `nr` (1-based) of the group `gruppeId`: tracks routed to the group, sorted by number (as the faces read them). */
export function spurObjekt(projekt, gruppeId, nr) {
  if (!gruppeId) return null;
  const liste = (projekt?.spuren ?? []).filter((s) => s.ausgang?.art === 'gruppe' && s.ausgang.id === gruppeId).sort((a, b) => a.nr - b.nr);
  return liste[nr - 1] ?? null;
}

/** The pattern a track shows: the one it plays, else the edit pattern. */
export const zeigMuster = (spur, bearbeit) => (Number.isInteger(spur?.spielt) && spur.spielt >= 1 ? spur.spielt : bearbeit);

const klemme = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// The shortest view: a bar, but never fewer than 16 steps (the old floor, which a view of 1/8 steps keeps).
const sichtMin = (sb) => Math.max(16, schritteProTakt(sb));
// The geometry of a set of rows: the finest step is the view's, a coarser row spans `spanne` columns per cell, `laenge` is in view steps (at least one bar).
function mitRaster(zeilen) {
  const sb = zeilen.length ? Math.min(...zeilen.map((z) => z.sb)) : 0.25;
  const mit = zeilen.map((z) => ({ ...z, spanne: Math.max(1, Math.round(z.sb / sb)) }));
  return { sb, zeilen: mit, laenge: Math.max(sichtMin(sb), ...mit.map((z) => z.laenge * z.spanne)) };
}

// ---- the three readers ----
function takSpur(zelle, L) {
  return trigsAusZelle(zelle, L).map((t) => (t ? { an: true, vel: klemme((t.vel ?? 100) / 127, 0.05, 1) } : { an: false, vel: 0 }));
}
function rbSpur(zelle, L) {
  return rbSchritte(zelle, L).map((s) => ({ gate: s.gate, text: s.gate === 'note' ? notenName(s.taste) : '', akzent: s.gate === 'note' && !!s.akzent,
    slide: s.gate === 'note' && !!s.slide }));
}
/** Piano roll of a cell: one bar per note step. `leser` = { schritteAusZelle, zellenLaenge, schrittBeats }; `sb` the step size in beats. */
export function rolle(zelle, leser) {
  const L = leser.zellenLaenge(zelle), sb = leser.schrittBeats(zelle);
  const schritte = leser.schritteAusZelle(zelle, L);
  const noten = [];
  schritte.forEach((s, i) => { if (s.an) noten.push({ i, ton: s.ton, akzent: s.acc > 0, slide: s.slide > 0, len: 1 }); });
  // bar length: the note's own length in steps (never past the next note), from the cell notes of that step
  for (let k = 0; k < noten.length; k++) {
    const n = noten[k];
    const echt = (zelle?.noten ?? []).find((m) => Math.floor(m.beat / sb + EPS) === n.i && m.ton === n.ton);
    const grenze = k + 1 < noten.length ? noten[k + 1].i : L;
    n.len = klemme(echt ? Math.round((echt.laenge / sb) * 4) / 4 : 1, 0.25, Math.max(0.25, grenze - n.i));
  }
  let lo = Infinity, hi = -Infinity;
  for (const n of noten) { lo = Math.min(lo, n.ton); hi = Math.max(hi, n.ton); }
  if (!noten.length) { lo = 48; hi = 60; }
  // at least an octave of range, a pitch of margin; the range fits the notes
  const mitte = (lo + hi) / 2;
  lo -= 1; hi += 1;
  if (hi - lo < 11) { lo = Math.floor(mitte - 5.5); hi = lo + 11; }
  return { laenge: L, lo, hi, noten };
}
const LL_LESER = { schritteAusZelle: LL.schritteAusZelle, zellenLaenge: LL.zellenLaenge, schrittBeats };
const RW_LESER = { schritteAusZelle: RW.schritteAusZelle, zellenLaenge: RW.zellenLaenge, schrittBeats: RW.schrittBeats };

// ---- the window ----
/** The view of a machine place: `a` = maschineAnsicht, `stand` = its stand entry, `projekt` = live project, `wahl` = { bearbeit, alle } (edit pattern,
 *  ALL tracks). Null for no machine or a machine without a window. */
export function sequenzAnsicht(a, stand, projekt, wahl = {}) {
  if (!a?.da || !stand) return null;
  const gid = stand.gruppe_id, be = wahl.bearbeit ?? 1;
  const laufVon = (i) => stand.spuren?.[i]?.lauf ?? stand.lauf ?? null;
  if (a.typ === 'takt16' || a.typ === 'frei') {
    const alle = a.spuren.slice(0, 16).map((s, i) => {
      const slot = zeigMuster(s, be);
      const zelle = spurObjekt(projekt, gid, i + 1)?.mzellen?.[slot - 1] ?? null;
      const L = zellSchritte(zelle, TAKT_MAX);
      return { nr: i + 1, spur: s, slot, lauf: laufVon(i), zelle, laenge: L, sb: schrittBeats(zelle), hat: stand.spuren?.[i]?.zellen?.[slot - 1] != null,
        stumm: !!a.kanal?.[String(i + 1)]?.mute, spielt: !!s.spielt };
    });
    const moeglich = alle.length > SPUREN_KOLLAPS && alle.some((z) => z.hat);   // an empty machine shows its tracks: there the first step is set
    const r = mitRaster((moeglich && !wahl.alle ? alle.filter((z) => z.hat) : alle).map((z) => ({ ...z, zellen: takSpur(z.zelle, z.laenge) })));
    const zeilen = r.zeilen;
    return { art: 'raster', zeilen, laenge: r.laenge, sb: r.sb, alle: { moeglich, an: !!wahl.alle, versteckt: alle.length - zeilen.length } };
  }
  if (a.typ === 'rb338') {
    const zeilen = a.spuren.slice(0, 2).map((s, i) => {
      const slot = zeigMuster(s, be);
      const zelle = spurObjekt(projekt, gid, i + 1)?.mzellen?.[slot - 1] ?? null;
      const L = zellSchritte(zelle, RB_MAX);
      return { nr: i + 1, spur: s, slot, lauf: laufVon(i), zelle, laenge: L, sb: schrittBeats(zelle), stumm: !!a.kanal?.[String(i + 1)]?.mute, spielt: !!s.spielt, zellen: rbSpur(zelle, L) };
    });
    const r = mitRaster(zeilen);
    return { art: 'einheiten', zeilen: r.zeilen, laenge: r.laenge, sb: r.sb, alle: { moeglich: false, an: false, versteckt: 0 } };
  }
  if (a.typ === 'lowline' || a.typ === 'rawline') {
    const ll = a.typ === 'lowline', s = a.spuren[0] ?? null, slot = zeigMuster(s, be);
    const zelle = spurObjekt(projekt, gid, 1)?.mzellen?.[slot - 1] ?? null;
    const r = rolle(zelle, ll ? LL_LESER : RW_LESER);
    const sb = (ll ? LL_LESER : RW_LESER).schrittBeats(zelle);
    const z = { nr: 1, spur: s, slot, lauf: laufVon(0), zelle, laenge: r.laenge, sb, spanne: 1, stumm: !!a.kanal?.['1']?.mute, spielt: !!s?.spielt, rolle: r, art: a.typ };
    return { art: 'rolle', zeilen: [z], laenge: Math.max(sichtMin(sb), r.laenge), sb, alle: { moeglich: false, an: false, versteckt: 0 } };
  }
  return null;
}

/** The 0-based step of the playhead of a row, or null (no playing pattern, stopped, direction random). */
export function kopfSchritt(zeile, beat) {
  if (!zeile?.spielt || !zeile.zelle || !zeile.lauf) return null;
  if (zeile.art === 'lowline') return LL.laeuferSchritt(zeile.lauf, zeile.zelle, beat);
  if (zeile.art === 'rawline') return RW.laeuferSchritt(zeile.lauf, zeile.zelle, beat);
  const i = laufSchritt(zeile.lauf, zeile.zelle, beat);
  return i === null ? null : i * (zeile.spanne ?? 1);
}

/** The page of steps shown: follows the playhead (`kopf` null = first page); `laenge` is the longest pattern shown. */
export const fensterVon = (wahl, laenge, kopf, sb = 0.25) => schrittFenster(wahl, laenge, kopf, sb);

/** Class of a step: bar, beat (and on 1/32 eighth) marks relative to the pattern start, `aus` beyond the pattern length of the row. `sb` = the step of the row. */
export function zellKlasse(i, zelle, laenge, sb = 0.25) {
  const k = [];
  if (i >= laenge) return 'aus';
  const marke = taktKlassen(i, sb);
  if (marke) k.push(marke);
  if (zelle?.an) k.push('an');
  if (zelle?.gate === 'note') k.push('an');
  if (zelle?.gate === 'halten') k.push('halten');
  if (zelle?.akzent) k.push('akzent');
  if (zelle?.slide) k.push('slide');
  return k.join(' ');
}
