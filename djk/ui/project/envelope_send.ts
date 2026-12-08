// Stage 3 (S2): clip envelopes on a send. The core takes no relative send lane (arr_auto.cpp), so the playback folds them: for every return with send
// envelopes on a track's clips it writes one ABSOLUTE `send.<return number>` lane. Inside a clip copy the lane is the envelope's value (unrolled per loop
// copy like `relativeLanen` does), outside the copies it is the base: the track's own lane on that send when it has one, else its static send level.
// Every copy edge is a jump pair. A copy that starts later takes over from its start (the earlier one is cut there). Pure.
import { laneWert, type Punkt } from './lane.ts';
import { hkStrecke, type Huellkurve } from './envelope.ts';
import { MAX_LANE_PUNKTE, type Clip, type Spur } from './model.ts';
import { WiedergabeFehler, type WAuto } from './playback.ts';

export const FORM_NR: Record<string, number> = { linear: 0, s: 1, sprung: 2 };
export const FORM_NAME = ['linear', 's', 'sprung'] as const;
const SEND = /^send\.([A-Za-z][A-Za-z0-9_-]{0,31})$/;
export type Kopie = { a: number; k0: number; laenge: number; hk: Huellkurve; loop: number | null | undefined };

export const kopienVon = (c: Clip): [number, number][] => (c.loop_beats == null ? [[0, c.laenge_beats]]
  : Array.from({ length: Math.ceil(c.laenge_beats / c.loop_beats - 1e-9) },
    (_, k): [number, number] => [k * c.loop_beats!, Math.min(c.loop_beats!, c.laenge_beats - k * c.loop_beats!)]));

// of a run of points at one beat the first and the last stay (a jump pair); a last one with another value than the first gets the jump form
function verdichte(liste: Punkt[]): Punkt[] {
  const aus: Punkt[] = [];
  for (let i = 0; i < liste.length; i++) {
    let j = i;
    while (j + 1 < liste.length && liste[j + 1].beat === liste[i].beat) j++;
    aus.push(liste[i]);
    if (j > i && liste[j].wert !== liste[i].wert) aus.push({ ...liste[j], form: 'sprung' });
    i = j;
  }
  return aus;
}

// halten (Surge CC, strand F): there is no base; outside the copies the lane holds the end value of the copy before (before the first copy: its first value)
export function falte(kopien: Kopie[], basis: Punkt[], statisch: number, ziel: string, halten = false): Punkt[] {
  kopien.sort((x, y) => x.a - y.a);
  let halt = statisch;
  const grund = (b: number): number => (halten ? halt : basis.length ? laneWert(basis, b, ziel) : statisch);
  const liste: Punkt[] = [];
  let ende = 0;
  const luecke = (bis: number | null): void => {
    liste.push(liste.length ? { beat: ende, wert: grund(ende), form: 'sprung' } : { beat: ende, wert: grund(ende) });
    for (const q of basis) if (q.beat > ende && (bis === null || q.beat < bis)) liste.push({ ...q });
    if (bis !== null) liste.push({ beat: bis, wert: grund(bis) });
  };
  kopien.forEach(({ a, k0, laenge: voll, hk, loop }, i) => {
    const laenge = i + 1 < kopien.length ? Math.min(voll, kopien[i + 1].a - a) : voll;
    if (!(laenge > 1e-12) || a < ende - 1e-12) return;   // a copy cut to nothing, or inside the one before it
    if (a > ende + 1e-12 || !liste.length) luecke(a);
    hkStrecke(hk, k0, laenge, loop).forEach((q, j) => {
      liste.push({ ...q, beat: a + q.beat, ...(j === 0 ? { form: 'sprung' as const } : {}) });
      halt = q.wert;
    });
    ende = a + laenge;
  });
  luecke(null);
  return verdichte(liste);
}

/** The absolute lanes of a track with one folded `send.<return number>` lane per return that has envelopes on the track's clips (it replaces
 *  the lane of that send in `absolut`).
 *  A track without a send entry to the return, a return the playback does not have, or no envelope: `absolut` as it came. */
export function sendLanen(absolut: WAuto[], clips: readonly Clip[], spur: Spur, retNr: Map<string, number>): WAuto[] {
  const jeReturn = new Map<string, Kopie[]>();
  for (const c of [...clips].sort((a, b) => a.start_beat - b.start_beat)) {
    if (c.art !== 'midi') continue;
    for (const hk of c.huellkurven ?? []) {
      const rid = SEND.exec(hk.ziel)?.[1];
      if (!rid) continue;
      const liste = jeReturn.get(rid) ?? [];
      for (const [k0, laenge] of kopienVon(c)) liste.push({ a: c.start_beat + k0, k0, laenge, hk, loop: c.loop_beats });
      jeReturn.set(rid, liste);
    }
  }
  let aus = absolut;
  for (const [rid, kopien] of jeReturn) {
    const nr = retNr.get(rid), eintrag = (spur.sends ?? []).find((x) => x.id === rid);
    if (nr === undefined || !eintrag) continue;
    const ziel = `send.${nr}`, alt = aus.find((l) => l.ziel === ziel);
    const basis: Punkt[] = (alt?.punkte ?? []).map(([beat, wert, f]) => ({ beat, wert, form: FORM_NAME[f] ?? 'linear' }));
    const punkte = falte(kopien, basis, eintrag.db, ziel);
    if (punkte.length > MAX_LANE_PUNKTE) {
      throw new WiedergabeFehler('zu_gross', `send envelopes of ${spur.id} into ${rid}: ${punkte.length} lane points > ${MAX_LANE_PUNKTE}`);
    }
    const lane: WAuto = { ziel: ziel as WAuto['ziel'], punkte: punkte.map((q): [number, number, number] => [q.beat, q.wert, FORM_NR[q.form ?? 'linear']]) };
    aus = [...aus.filter((l) => l !== alt), lane];
  }
  return aus;
}
