// Step face by kind of instrument, the pure part: the notes of one step (a chord, the drums of a kit, a slice), chord names and chords from a root
// and a type, slice numbers. No DOM. A step is `schritt` beats of the cell (schritt_grid.js). Cells are never mutated.
import { TON_NAMEN, tonartOk, stufenAkkord } from '../harmonie.js';
import { schrittBeats } from './schritt_grid.js';
import { trigVorgabe, wendeFelder } from './bar_model.js';
import { tonName } from './rb338.js';

const EPS = 1e-6;
/** [id, suffix of the name, label in the TYPE select, semitones above the root] */
export const AKKORD_TYPEN = [
  ['min', 'm', 'minor', [0, 3, 7]], ['maj', '', 'major', [0, 4, 7]], ['m7', 'm7', 'minor 7', [0, 3, 7, 10]], ['maj7', 'maj7', 'major 7', [0, 4, 7, 11]],
  ['dom7', '7', 'dominant 7', [0, 4, 7, 10]], ['m9', 'm9', 'minor 9', [0, 3, 7, 10, 14]], ['sus2', 'sus2', 'sus 2', [0, 2, 7]],
  ['sus4', 'sus4', 'sus 4', [0, 5, 7]], ['dim', 'dim', 'diminished', [0, 3, 6]], ['m7b5', 'm7b5', 'half diminished', [0, 3, 6, 10]],
  ['fifth', '5', 'fifth', [0, 7]],
];
/** The pitches of a chord: root 0..11 (C = 0), a type id, the octave of the root (3: C3 = 60). Pitches above 127 are left out. */
export function akkordToene(grundton, typ, oktave = 3) {
  const t = AKKORD_TYPEN.find(([id]) => id === typ) ?? AKKORD_TYPEN[0];
  return t[3].map((d) => (oktave + 2) * 12 + grundton + d).filter((n) => n >= 0 && n <= 127);
}

/** The name of the pitches of a step: a note name for one, `Am`, `Cmaj7` ... for a known chord (the lowest note first tried as the root),
 *  else the note names side by side; '' without a pitch. */
export function akkordName(toene) {
  const t = [...new Set(toene)].sort((a, b) => a - b);
  if (t.length === 0) return '';
  if (t.length === 1) return tonName(t[0]);
  for (const root of t) {
    const klassen = [...new Set(t.map((n) => (((n - root) % 12) + 12) % 12))].sort((a, b) => a - b).join();
    const treffer = AKKORD_TYPEN.find(([, , , d]) => [...new Set(d.map((x) => x % 12))].sort((a, b) => a - b).join() === klassen);
    if (treffer) return `${TON_NAMEN[root % 12]}${treffer[1]}`;
  }
  return t.map((n) => TON_NAMEN[n % 12]).join(' ');
}

/** The seven chords of a key (triads on each step), for one-click chords: [{name, toene}]; [] without a key or for a scale without seven notes. */
export function stufenDerTonart(tonart, oktave = 3) {
  if (!tonartOk(tonart)) return [];
  const aus = [];
  for (let stufe = 1; stufe <= 7; stufe++) {
    const toene = stufenAkkord(tonart, stufe, oktave, 3);
    const name = akkordName(toene);
    if (!aus.some((a) => a.name === name)) aus.push({ name, toene });
  }
  return aus.length === 7 ? aus : [];
}

const imSchritt = (zelle, i) => {
  const sb = schrittBeats(zelle);
  return (n) => n.beat >= 0 && Math.floor(n.beat / sb + EPS) === i;
};
/** The pitches that start on step i, lowest first. */
export const toeneImSchritt = (zelle, i) => (zelle?.noten ?? []).filter(imSchritt(zelle, i)).map((n) => n.ton).sort((a, b) => a - b);

/** The notes of step i become `toene`: length, velocity, chance, condition and retrig of the first note there stay, else `vorgabe`. No pitch: the
 *  step is empty. */
export function setzeSchritt(zelle, i, toene, vorgabe) {
  const noten = zelle?.noten ?? [], auf = imSchritt(zelle, i);
  const alt = noten.filter(auf).sort((a, b) => a.beat - b.beat)[0];
  const basis = alt ?? { beat: i * schrittBeats(zelle), ...trigVorgabe(zelle), ...(vorgabe ?? {}) };
  const { id: _id, ...ohne } = basis;
  const neu = [...new Set(toene)].sort((a, b) => a - b).map((ton) => {
    const da = noten.filter(auf).find((n) => n.ton === ton);
    return { ...ohne, ...(da?.id !== undefined ? { id: da.id } : {}), ton };
  });
  return { ...zelle, noten: [...noten.filter((n) => !auf(n)), ...neu] };
}

/** `felder` (vel, laenge, chance, bed, retrig) on every note of step i; `ton` moves the chord so its lowest note is that pitch. */
export function aendereSchritt(zelle, i, felder) {
  const noten = zelle?.noten ?? [], auf = imSchritt(zelle, i);
  const tief = Math.min(...noten.filter(auf).map((n) => n.ton));
  if (!Number.isFinite(tief)) return zelle;
  const { ton, ...rest } = felder;
  const schieben = ton === undefined ? 0 : ton - tief;
  return { ...zelle, noten: noten.map((n) => (auf(n) ? wendeFelder({ ...n, ton: Math.min(127, Math.max(0, n.ton + schieben)) }, rest) : n)) };
}

// ---- slices: the pitch of a note is the slice it plays, +64 plays it backwards ---------------------------------------
export const RUECKWAERTS = 64;
export const scheibenTon = (k, rueckwaerts = false) => k + (rueckwaerts ? RUECKWAERTS : 0);
/** `5` for the fifth slice, `5R` played backwards. */
export function scheibenText(ton, anzahl) {
  const k = ton % RUECKWAERTS;
  return `${(k % Math.max(1, anzahl)) + 1}${ton >= RUECKWAERTS ? 'R' : ''}`;
}
/** The break as it was recorded: step i of the cell plays slice i, one note per step. */
export function inReihenfolge(zelle, schritte, anzahl) {
  const sb = schrittBeats(zelle);
  return { ...zelle, noten: Array.from({ length: schritte }, (_, i) => ({ beat: i * sb, laenge: sb, ton: i % anzahl, vel: 100 })) };
}
