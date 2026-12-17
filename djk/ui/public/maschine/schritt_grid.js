// Step grid of a machine cell (S-FEIN, plan 2026-12-16 live-einspielen): the pure rules the readers and the GRID choice share. No DOM, no state.
// A cell step is `schritt` beats long (cell field; absent = 1/16 = 0.25, never stored). TAKT-16, RB-338 and LOWLINE offer 1/16 and 1/32 (GRID_WAHL); RAWLINE
// keeps its own rate table. Every function takes the step in beats (`sb`) as a parameter and gives the exact result of the old fixed-1/16 code for 0.25.
//   schrittBeats(z)            beats of one step of cell z
//   schritteProTakt(sb)        steps of one bar of 4 beats (16 at 1/16, 32 at 1/32)
//   zellSchritte(z, max)       steps of the cell, clamped to 2..max (the live readers)
//   verfeinere(z, swing?)      1/16 -> 1/32, the time stays fixed: { zelle } or { grund }
//   vergroebere(z, swing?)     1/32 -> 1/16, the time stays fixed: { zelle } or { grund }
//   gridSperre(z, sb, swing?)  null when the GRID option `sb` can be chosen, else the title of the locked chip
//   taktKlassen(i, sb)         'takt' | 'viertel' | 'achtel' | '' of step i (0-based)

/** The GRID choice of the machine faces: [label, beats per step]. */
export const GRID_WAHL = [['1/16', 0.25], ['1/32', 0.125]];
export const SCHRITT_VORGABE = 0.25;
const EPS = 1e-6;
const klemme = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const gleich = (a, b) => Math.abs(a - b) < 1e-9;
const rund9 = (x) => Math.round(x * 1e9) / 1e9;

/** The length of one step of a cell in cell beats: its `schritt`, else a quarter beat (the same rule as schrittBeats of project/machine_direction.ts). */
export const schrittBeats = (z) => (z?.schritt > 0 ? z.schritt : SCHRITT_VORGABE);

/** Steps of one bar (4 beats) at a step of `sb` beats: 16 at 1/16, 32 at 1/32; at least 1. */
export const schritteProTakt = (sb) => Math.max(1, Math.round(4 / (sb > 0 ? sb : SCHRITT_VORGABE)));

/** The steps of a cell at its own step, clamped to 2..`max`; a missing cell counts as 4 beats (the live readers' rule). */
export const zellSchritte = (z, max) => klemme(Math.round((z?.laenge_beats ?? 4) / schrittBeats(z)), 2, max);

/** The mark of step `i` (0-based, from the pattern start): the bar start, a beat start, on a step of 1/32 or finer also the eighth; '' otherwise. */
export function taktKlassen(i, sb = SCHRITT_VORGABE) {
  const proViertel = Math.max(1, Math.round(1 / (sb > 0 ? sb : SCHRITT_VORGABE)));
  if (i % (4 * proViertel) === 0) return 'takt';
  if (i % proViertel === 0) return 'viertel';
  if (sb <= 0.125 + 1e-9 && i % (proViertel / 2) === 0) return 'achtel';
  return '';
}

// ---------- the swing of the machine, as the unroller applies it ----------
// Odd steps of the SWING grid move by ssb * (2 * swing / 100 - 1). The swing grid is the step of the cell, except on a 1/32 cell of every machine but RAWLINE:
// there it is the sixteenth (machine_direction.ts swingSchrittBeats). The same rule here keeps a converted pattern sounding the same.
const swingVerschub = (beat, swing, ssb = 0.25) => (Math.floor(beat / ssb + EPS) % 2 === 1 ? ssb * (2 * swing / 100 - 1) : 0);

// ---------- 1/16 <-> 1/32 ----------
const fein = (z) => gleich(schrittBeats(z), 0.125);
const grob = (z) => gleich(schrittBeats(z), SCHRITT_VORGABE);
const fwd = (z) => z.richtung === undefined || z.richtung === 'fwd';
const gueltigerSwing = (s) => (Number.isFinite(s) && s >= 50 && s <= 80 ? s : 50);

// What a conversion cannot carry (the cell stays as it is), as codes: schritt (not 1/16 or 1/32 now), richtung (bwd, pp, pp2, rnd move the notes inside a
// step when the step changes), euklid (a euclid row has its own step count), schleife (the loop roll is counted in steps), zu_lang (more than 16 steps at
// 1/16: 32 at 1/32 is the longest), zu_kurz (fewer than 8 steps at 1/32: 4 at 1/16 is the shortest), feine_noten (a note or lock point at an odd 1/32
// step), versatz (a versatz that would need a fraction or more than 95 percent, or a repeat note that starts before 0), beat_gebunden (a note with chance, bed
// or a cell with lock lanes would have to move its beat), kollision (two notes of one pitch would share a step).
function blockiert(z, nach) {
  if (!z) return 'zelle';
  if (nach === 'fein' ? !grob(z) : !fein(z)) return 'schritt';
  if (!fwd(z)) return 'richtung';
  if (Object.values(z.zeilen ?? {}).some((r) => r?.euklid)) return 'euklid';
  if ((z.noten ?? []).some((n) => n.schleife !== undefined)) return 'schleife';
  const L = z.laenge_beats, n = L / schrittBeats(z);
  if (!gleich(n, Math.round(n))) return 'laenge';
  if (nach === 'fein' && n > 16 + EPS) return 'zu_lang';
  if (nach === 'grob' && (n < 8 - EPS || !gleich(L * 4, Math.round(L * 4)))) return 'zu_kurz';
  return null;
}

// One note: the same sound in the other step size. The start of a note is beat + the swing of the sixteenth it sits in + versatz percent of a step. The note keeps
// its beat when `versatz` scales without a rest (x2 / x0.5); otherwise it moves to the grid beat of the new step where its versatz is smallest (so a note that
// sounds near a step belongs to that step, and fine -> coarse of a note that moved goes back to the nearest step). Returns { beat, versatz? } (versatz absent
// = none) or null when no neighbour fits. `moved` tells the caller that the beat changed.
function note(n, sbAlt, sbNeu, swing, nach) {
  const v0 = n.versatz ?? 0;
  const ziel = n.beat + swingVerschub(n.beat, swing) + v0 * sbAlt / 100;   // where the note sounds (cell beats), relative to nothing but its own beat
  const lage = (b) => ({ beat: b, v: rund9((ziel - b - swingVerschub(b, swing)) / sbNeu * 100) });
  const tauglich = (c) => c.beat > -EPS && Math.abs(c.v - Math.round(c.v)) < 1e-6 && Math.abs(Math.round(c.v)) <= 95;
  const wahl = (c) => ({ beat: Math.max(0, rund9(c.beat)), ...(Math.round(c.v) !== 0 && c.beat >= 0 ? { versatz: Math.round(c.v) } : {}) });
  // fine: the note keeps its beat first (it also keeps a note that is off the step grid where it is); coarse: the 1/16 step the note sits in first.
  const unten = Math.floor(n.beat / sbNeu + EPS) * sbNeu;
  const erste = nach === 'fein' ? lage(rund9(n.beat)) : lage(rund9(unten));
  if (tauglich(erste)) return wahl(erste);
  // else the neighbouring grid beats of the new step: the one with the smallest versatz wins (a tie goes to the earlier in the list)
  const beats = nach === 'fein'
    ? [n.beat + sbNeu, n.beat - sbNeu, n.beat + 2 * sbNeu, n.beat - 2 * sbNeu, n.beat + 3 * sbNeu, n.beat - 3 * sbNeu]
    : [unten + sbNeu, unten - sbNeu];
  let best = null;
  for (const b of beats) {
    const c = lage(rund9(b));
    if (tauglich(c) && (best === null || Math.abs(c.v) < Math.abs(best.v) - 1e-9)) best = c;
  }
  if (best) return wahl(best);
  // a note before the start of a forward cell sounds at 0 (the unroller clamps), so a beat below 0 goes to 0 without versatz; but wdh / retrig hits count from the
  // UNCLAMPED start, so such a note would sound its repeats elsewhere: it does not convert
  if (ziel < EPS) return n.wdh > 1 || n.retrig ? null : { beat: 0 };
  return null;
}

// the beat of a note feeds the lock lane (the lane is read at the nominal beat), the chance seed and the conditions: a note with those does not move
const beatGebunden = (z, n) => n.chance !== undefined || n.bed !== undefined || (z.huellkurven ?? []).some((h) => (h.punkte ?? []).length > 0);

function umstellen(z, nach, swingRoh) {
  const grund = blockiert(z, nach);
  if (grund) return { grund };
  const swing = gueltigerSwing(z.swing ?? swingRoh), sbAlt = schrittBeats(z), sbNeu = nach === 'fein' ? 0.125 : SCHRITT_VORGABE;
  const ende = z.laenge_beats;
  const noten = [];
  for (const n of z.noten ?? []) {
    // coarse: a note at an odd 1/32 beat without versatz is a real 1/32 note, the 1/16 cell cannot hold it as a step
    if (nach === 'grob') {
      const rest = (n.beat / SCHRITT_VORGABE) % 1, schief = Math.min(rest, 1 - rest) > EPS;
      if (schief && n.versatz === undefined) return { grund: 'feine_noten' };
    }
    const w = note(n, sbAlt, sbNeu, swing, nach);
    if (!w || w.beat >= ende - EPS) return { grund: 'versatz' };
    if (Math.abs(w.beat - n.beat) > EPS && beatGebunden(z, n)) return { grund: 'beat_gebunden' };
    const { versatz: _alt, ...rest } = n;
    noten.push({ ...rest, beat: w.beat, ...(w.versatz !== undefined ? { versatz: w.versatz } : {}) });
  }
  // two notes of one pitch on one step: the page reads one note per step and the step route clears them all. A pair that already shared a step stays allowed.
  const schluessel = (n, sb) => `${n.ton}|${Math.floor(n.beat / sb + EPS)}`;
  const neuSchluessel = new Map();
  for (let i = 0; i < noten.length; i++) {
    const k = schluessel(noten[i], sbNeu), alt = schluessel(z.noten[i], sbAlt);
    if (neuSchluessel.has(k) && neuSchluessel.get(k) !== alt) return { grund: 'kollision' };
    if (!neuSchluessel.has(k)) neuSchluessel.set(k, alt);
  }
  if (nach === 'grob') {
    for (const h of z.huellkurven ?? []) for (const p of h.punkte ?? []) {
      const q = p.beat / SCHRITT_VORGABE;
      if (Math.abs(q - Math.round(q)) > EPS) return { grund: 'feine_noten' };
    }
  }
  const aus = { ...z, noten };
  if (nach === 'fein') aus.schritt = 0.125; else delete aus.schritt;
  return { zelle: aus };
}

/** 1/16 -> 1/32 with the time fixed: the beats of notes, lock points and the cell stay, the steps double, `versatz` doubles (a rest over 95 percent moves the note
 *  one 1/32 step). `swing` = the MACHINE's swing (the cell's own swing wins, as in the unroller: z.swing ?? m.swing ?? 50); only a note that moves needs it, but the caller must pass it:
 *  the default 50 is right only for a machine at swing 50. */
export const verfeinere = (zelle, swing = 50) => umstellen(zelle, 'fein', swing);

/** 1/32 -> 1/16 with the time fixed: possible when nothing sits at an odd 1/32 step (a displaced note, a note with `versatz`, goes back onto its 1/16 step), the
 *  cell is at least 8 steps long and has no direction, euclid row or loop roll. Nothing is rounded: otherwise { grund }. */
export const vergroebere = (zelle, swing = 50) => umstellen(zelle, 'grob', swing);

/** The title of a GRID option that cannot be chosen, or null when it can (also when it is the current one or the cell is missing: an empty cell takes any). */
export function gridSperre(zelle, sb, swing = 50) {
  if (!zelle || gleich(schrittBeats(zelle), sb)) return null;
  const nach = gleich(sb, 0.125) ? 'fein' : gleich(sb, SCHRITT_VORGABE) ? 'grob' : null;
  if (nach === null) return 'Only 1/16 and 1/32';
  const r = umstellen(zelle, nach, swing);
  return r.grund ? GRUND_TITEL[r.grund] ?? r.grund : null;
}
const GRUND_TITEL = {
  schritt: 'The cell step is not 1/16 or 1/32 (set by text)',
  richtung: 'Not with a direction other than forward',
  euklid: 'Not with a euclid row',
  schleife: 'Not with a loop roll',
  zu_lang: 'Too long for 1/32: shorten to 16 steps first',
  zu_kurz: 'Too short for 1/16',
  feine_noten: '1/32 notes present',
  versatz: 'A note offset does not fit the other grid',
  beat_gebunden: 'A note with chance, condition or lock lane would move',
  kollision: 'Two notes of one pitch would land on one step',
  laenge: 'The length is not a whole number of steps',
  zelle: 'No pattern',
};
