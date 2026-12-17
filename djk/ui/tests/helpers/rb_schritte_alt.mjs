// COPY of the fixed-1/16 code of main (7662bcefe), kept only to prove the S-FEIN readers and writers give the same result without `schritt`. Delete after the merge.
// RB-338 face: pure conversion between a machine cell (spec 3.3, midi notes) and 16 step keys.
// One step = 0.25 beat. No DOM. Slide = overlap of a note with the next one (the unroller emits a late off, art 2);
// tie (`halten`) = the note continues over the following steps.
import { klemme } from '../../public/util.js';

export const RB_BASIS = 36;          // pitch of key C at octave 0 (c1 in the page's note names)
export const RB_VEL = 100;
export const RB_AKZENT_VEL = 127;
export const RB_GATE = 0.125;        // half a step
export const RB_UEBERLAPP = 0.0625;
export const AKZENT_AB = 111;               // accent band of the text notation
const EPS = 1e-6;

const schrittVon = (beat) => Math.floor(beat * 4 + EPS);
const pause = () => ({ gate: 'pause', taste: 0, oktave: 0, akzent: false, slide: false });

// Notes of the cell placed on a step: { i -> notes[] } plus the primary (lowest pitch) of each step.
function nachSchritt(noten, L) {
  const karte = new Map();
  for (const n of noten || []) {
    if (!(n.beat >= 0)) continue;
    const i = schrittVon(n.beat);
    if (i >= L) continue;
    if (!karte.has(i)) karte.set(i, []);
    karte.get(i).push(n);
  }
  const haupt = new Map();
  for (const [i, liste] of karte) haupt.set(i, liste.reduce((a, b) => (b.ton < a.ton ? b : a)));
  return { karte, haupt };
}

export function schritteAusZelle(zelle, L) {
  const len = L ?? (zelle ? Math.round(zelle.laenge_beats * 4) : 16);
  const schritte = Array.from({ length: len }, pause);
  if (!zelle) return schritte;
  const noten = zelle.noten || [];
  const { haupt } = nachSchritt(noten, len);
  const zellEnde = len / 4;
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
    const t = Math.max(0, Math.floor((n.laenge - EPS) / 0.25) - (slide ? 1 : 0));
    const grenze = k + 1 < idx.length ? idx[k + 1] : len;
    for (let j = i + 1; j <= i + t && j < grenze; j++) schritte[j] = { gate: 'halten', taste: 0, oktave: 0, akzent: false, slide: false };
  });
  return schritte;
}

const gleicherSchritt = (a, b) => a.gate === b.gate && a.taste === b.taste && a.oktave === b.oktave && a.akzent === b.akzent && a.slide === b.slide && !!a.ausserhalb === !!b.ausserhalb;
const haltenNach = (schritte, i) => { let t = 0; while (i + 1 + t < schritte.length && schritte[i + 1 + t].gate === 'halten') t++; return t; };

// Writes only the steps the user changed (compared with what the reader shows for `alt`). Notes of an unchanged step, notes the reader cannot
// place (off the 16-step window, negative beat) and the cell length stay as they are: a step edit never shortens the cell (only LEN does).
export function zelleAusSchritten(schritte, alt, vorgabe = {}) {
  const L = schritte.length;
  const basis = alt
    ? { ...alt }
    : { name: vorgabe.name, farbe: vorgabe.farbe, art: 'midi', laenge_beats: L / 4, noten: [] };
  const { karte, haupt } = nachSchritt(alt?.noten, L);
  const vorher = alt ? schritteAusZelle(alt, L) : Array.from({ length: L }, pause);
  const neu = [];
  for (const n of alt?.noten || []) {
    if (!(n.beat >= 0) || schrittVon(n.beat) >= L) neu.push(n);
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
    const laenge = s.slide ? 0.25 * (t + 1) + RB_UEBERLAPP : RB_GATE + 0.25 * t;
    neu.push({ ...(alte || {}), ton, vel, beat: i / 4, laenge });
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
