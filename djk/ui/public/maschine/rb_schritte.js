// RB-338 face: pure conversion between a machine cell (spec 3.3, midi notes) and its step keys.
// One step = `schritt` beats of the cell (S-FEIN: absent = 1/16 = 0.25 beat, 1/32 = 0.125); every function reads it from the cell (schrittBeats) and gives the exact
// result of the old fixed-1/16 code for 0.25. No DOM. Slide = overlap of a note with the next one (the unroller emits a late off, art 2);
// tie (`halten`) = the note continues over the following steps. Gate and overlap are parts of the step: gateBeats(sb) = sb / 2, ueberlappBeats(sb) = sb / 4.
import { klemme } from '../util.js';
import { schrittBeats, SCHRITT_VORGABE } from './schritt_grid.js';

export const RB_BASIS = 36;          // pitch of key C at octave 0 (c1 in the page's note names)
export const RB_VEL = 100;
export const RB_AKZENT_VEL = 127;
export const RB_GATE = 0.125;        // half a step at 1/16 (gateBeats(0.25))
export const RB_UEBERLAPP = 0.0625;  // a quarter step at 1/16 (ueberlappBeats(0.25))
export const AKZENT_AB = 111;               // accent band of the text notation
const EPS = 1e-6;

/** The gate of a note written by the face (beats) at a step of `sb` beats: half a step. */
export const gateBeats = (sb = SCHRITT_VORGABE) => sb / 2;
/** How far a slide note reaches over the next start (beats) at a step of `sb` beats: a quarter step. */
export const ueberlappBeats = (sb = SCHRITT_VORGABE) => sb / 4;
const schrittVon = (beat, sb = SCHRITT_VORGABE) => Math.floor(beat / sb + EPS);
const pause = () => ({ gate: 'pause', taste: 0, oktave: 0, akzent: false, slide: false });

// Notes of the cell placed on a step: { i -> notes[] } plus the primary (lowest pitch) of each step.
function nachSchritt(noten, L, sb) {
  const karte = new Map();
  for (const n of noten || []) {
    if (!(n.beat >= 0)) continue;
    const i = schrittVon(n.beat, sb);
    if (i >= L) continue;
    if (!karte.has(i)) karte.set(i, []);
    karte.get(i).push(n);
  }
  const haupt = new Map();
  for (const [i, liste] of karte) haupt.set(i, liste.reduce((a, b) => (b.ton < a.ton ? b : a)));
  return { karte, haupt };
}

export function schritteAusZelle(zelle, L) {
  const sb = schrittBeats(zelle);
  const len = L ?? (zelle ? Math.round(zelle.laenge_beats / sb) : 16);
  const schritte = Array.from({ length: len }, pause);
  if (!zelle) return schritte;
  const noten = zelle.noten || [];
  const { haupt } = nachSchritt(noten, len, sb);
  const zellEnde = len * sb;
  const idx = [...haupt.keys()].sort((a, b) => a - b);
  idx.forEach((i, k) => {
    const n = haupt.get(i);
    const rel = n.ton - RB_BASIS;
    let oktave = Math.floor(rel / 12);
    let taste = rel - oktave * 12;
    let ausserhalb = false;
    if (oktave < -1) { oktave = -1; taste = 0; ausserhalb = true; }
    else if (oktave > 2) { oktave = 2; taste = 11; ausserhalb = true; }
    // next note of the cell (any note after this one in time), for the slide test
    let naechsterBeat = null;
    for (const m of noten) {
      if (m.beat > n.beat + EPS && m.beat < zellEnde - EPS && (naechsterBeat === null || m.beat < naechsterBeat)) naechsterBeat = m.beat;
    }
    const ende = n.beat + n.laenge;
    const slide = naechsterBeat !== null ? ende > naechsterBeat + EPS : ende > zellEnde + EPS;
    const s = { gate: 'note', taste, oktave, akzent: n.vel >= AKZENT_AB, slide };
    if (ausserhalb) s.ausserhalb = true;
    schritte[i] = s;
    const t = Math.max(0, Math.floor((n.laenge - EPS) / sb) - (slide ? 1 : 0));
    const grenze = k + 1 < idx.length ? idx[k + 1] : len;
    for (let j = i + 1; j <= i + t && j < grenze; j++) schritte[j] = { gate: 'halten', taste: 0, oktave: 0, akzent: false, slide: false };
  });
  return schritte;
}

const gleicherSchritt = (a, b) => a.gate === b.gate && a.taste === b.taste && a.oktave === b.oktave && a.akzent === b.akzent && a.slide === b.slide && !!a.ausserhalb === !!b.ausserhalb;
const haltenNach = (schritte, i) => { let t = 0; while (i + 1 + t < schritte.length && schritte[i + 1 + t].gate === 'halten') t++; return t; };

// Writes only the steps the user changed (compared with what the reader shows for `alt`). Notes of an unchanged step, notes the reader cannot
// place (off the step window, negative beat) and the cell length stay as they are: a step edit never shortens the cell (only LEN does).
// A new cell (no `alt`) is at the step `vorgabe.schritt` (default 1/16; a 1/32 cell carries `schritt: 0.125`).
export function zelleAusSchritten(schritte, alt, vorgabe = {}) {
  const L = schritte.length, sb = alt ? schrittBeats(alt) : schrittBeats(vorgabe);
  const basis = alt
    ? { ...alt }
    : { name: vorgabe.name, farbe: vorgabe.farbe, art: 'midi', laenge_beats: L * sb, noten: [], ...(sb !== SCHRITT_VORGABE ? { schritt: sb } : {}) };
  const { karte, haupt } = nachSchritt(alt?.noten, L, sb);
  const vorher = alt ? schritteAusZelle(alt, L) : Array.from({ length: L }, pause);
  const neu = [];
  for (const n of alt?.noten || []) {
    if (!(n.beat >= 0) || schrittVon(n.beat, sb) >= L) neu.push(n);
  }
  for (let i = 0; i < L; i++) {
    const s = schritte[i];
    const gleich = gleicherSchritt(s, vorher[i]) && (s.gate !== 'note' || haltenNach(schritte, i) === haltenNach(vorher, i));
    if (gleich) { for (const n of karte.get(i) || []) neu.push(n); continue; }
    if (s.gate !== 'note') continue;
    const t = haltenNach(schritte, i);
    const alte = haupt.get(i);
    const ton = alte && s.ausserhalb ? alte.ton : klemme(RB_BASIS + 12 * s.oktave + s.taste, 0, 127);
    const vel = s.akzent ? RB_AKZENT_VEL : (alte && alte.vel < AKZENT_AB ? alte.vel : RB_VEL);
    const laenge = s.slide ? sb * (t + 1) + ueberlappBeats(sb) : gateBeats(sb) + sb * t;
    neu.push({ ...(alte || {}), ton, vel, beat: i * sb, laenge });
    for (const extra of karte.get(i) || []) if (extra !== alte) neu.push(extra);
  }
  neu.sort((a, b) => a.beat - b.beat);
  basis.noten = neu;
  return basis;
}

export function setzeSchritt(schritte, i, aenderung) {
  const aus = schritte.map((s) => ({ ...s }));
  const alt = aus[i];
  const neu = { ...alt, ...aenderung };
  if (aenderung.taste !== undefined || aenderung.oktave !== undefined) delete neu.ausserhalb;
  if (neu.gate === 'note' && alt.gate !== 'note') {
    let vor = null;
    for (let j = i - 1; j >= 0; j--) if (aus[j].gate === 'note') { vor = aus[j]; break; }
    if (aenderung.taste === undefined) neu.taste = vor ? vor.taste : 0;
    if (aenderung.oktave === undefined) neu.oktave = vor ? vor.oktave : 0;
  }
  aus[i] = neu;
  return aus;
}
