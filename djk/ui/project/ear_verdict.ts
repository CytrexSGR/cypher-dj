// Judgement view (proj_analyse urteil): from the per-track measurements of one range to a short list of findings, worst first, one line each.
// It reads what an ear notices first: kick against bass in the same low band at the same time, harshness at 2 to 5 kHz, a track outside the key,
// a track too quiet or too loud for its role, a low end that is not mono, a groove that is stiff or scattered, a flat arc over the sections.
// Pure functions over `Teilmessung` (project/sound_measurement.ts) and the project; no I/O, no render. Nothing here is heard.
import type { Projekt, Spur, Tonart } from './model.ts';
import type { Teilmessung } from './sound_measurement.ts';
import { DB_BODEN } from './sound_contract.ts';
import { tonartText } from '../public/harmonie.js';
import {
  BEFUND_ARTEN, BEFUND_MAX, GRENZE_TEXT, SCHWERE_TEXT, type Abschnitt, type Befund, type BefundSpur, type Block, type Roh, type Schwere, type UrteilAntwort,
} from './ear_contract.ts';
import { rolleVon, KICK_QUELLEN, PEGEL_FENSTER, SCHLAG_ROLLEN, TON_ROLLEN, type Rolle } from './ear_roles.ts';
import { absNoten, grooveMass, tonartClash, tonPruefbar } from './ear_notes.ts';
import { stempelKarte } from './tempo_rechnung.ts';
import { baueBloecke, spaltenBloecke, takt, takteBeats, letzterTakt } from './ear_bloecke.ts';

export interface UrteilSpur { id: string; name: string; messung: Teilmessung | null }
export interface UrteilEingabe {
  projekt: Projekt; von: number; bis: number; takteJeBlock?: number; spuren: readonly UrteilSpur[]; master: Teilmessung | null; begrenzt: boolean;
  /** At most this many findings in the answer (default BEFUND_MAX). */
  max?: number;
}

// terz bands (project/sound_contract.ts TERZ_HZ): 3..7 = 40 to 127 Hz, 20..23 = 2.0 to 5.1 kHz, 20.. = above 2 kHz
const TIEF0 = 3, TIEF1 = 7, SCHARF0 = 20, SCHARF1 = 23, HELL0 = 20, TERZ = 30;
export const SCHWELLEN_OHR = {
  aktivDb: -55, stilleDb: -60, kickFensterDb: 15, naeheDb: 9, maskAnteil: 0.6, scharfAnteil: 0.18, pegelAbstandDb: 3, monoKorr: 0.5,
  grooveLoseMs: 25, grooveVersatzMs: 15, bogenSpreizDb: 2.5, schrittDb: 4, aufbauDb: 1.5, bogenDropDb: 3, monoBodenDb: -50,
} as const;

const lin = (db: number): number => (db > -150 ? 10 ** (db / 10) : 0);
const dbVon = (p: number): number => (p > 1e-20 ? 10 * Math.log10(p) : DB_BODEN);
const runde1 = (x: number): number => Math.round(x * 10) / 10;

interface Kurven { n: number; tot: Float64Array; tief: Float64Array; scharf: Float64Array; hell: Float64Array; monoKorr: Float32Array; monoP: Float64Array }
function kurven(m: Teilmessung, n: number): Kurven {
  const k: Kurven = { n, tot: new Float64Array(n), tief: new Float64Array(n), scharf: new Float64Array(n), hell: new Float64Array(n),
    monoKorr: new Float32Array(n), monoP: new Float64Array(n) };
  for (let c = 0; c < n; c++) {
    for (let j = 0; j < TERZ; j++) {
      const p = lin(m.spaltenTerz[c * TERZ + j]);
      k.tot[c] += p;
      if (j >= TIEF0 && j <= TIEF1) k.tief[c] += p;
      if (j >= SCHARF0 && j <= SCHARF1) k.scharf[c] += p;
      if (j >= HELL0) k.hell[c] += p;
    }
    k.monoKorr[c] = m.spaltenTief[2 * c];
    k.monoP[c] = lin(m.spaltenTief[2 * c + 1]);
  }
  return k;
}

interface Teil { id: string; name: string; rolle: Rolle; spur: Spur | undefined; k: Kurven | null }
const namen = (t: readonly { name: string }[]): string => t.map((x) => x.name).join(' + ');
const bs = (t: readonly Teil[]): BefundSpur[] => t.map((x) => ({ id: x.id, name: x.name }));
const pct = (x: number): string => `${Math.round(x * 100)} %`;

// ---- spectral checks over the sections ----

// Kick against bass: of the columns in which the kick side sounds (within 15 dB of its loudest in the section), the share in which the bass is within
// 9 dB of it or louder, in the 40 to 127 Hz bands. A bass that ducks under the kick leaves the share low.
function bassMaskierung(kick: readonly Teil[], bass: readonly Teil[], spb: Int16Array, bloecke: readonly Block[]): Roh[] {
  const aus: Roh[] = [];
  const n = spb.length, K = new Float64Array(n), B = new Float64Array(n);
  for (const t of kick) for (let c = 0; c < n; c++) K[c] += t.k!.tief[c];
  for (const t of bass) for (let c = 0; c < n; c++) B[c] += t.k!.tief[c];
  for (const b of bloecke) {
    let kmax = 0;
    for (let c = 0; c < n; c++) if (spb[c] === b.nr && K[c] > kmax) kmax = K[c];
    const grenze = Math.max(kmax * lin(-SCHWELLEN_OHR.kickFensterDb), lin(SCHWELLEN_OHR.stilleDb));
    let aktiv = 0, ueber = 0, sk = 0, sb = 0;
    for (let c = 0; c < n; c++) {
      if (spb[c] !== b.nr || K[c] < grenze) continue;
      aktiv++; sk += K[c]; sb += B[c];
      if (B[c] > lin(SCHWELLEN_OHR.stilleDb) && B[c] >= K[c] * lin(-SCHWELLEN_OHR.naeheDb)) ueber++;
    }
    if (aktiv < 4) continue;
    const anteil = ueber / aktiv;
    if (anteil < SCHWELLEN_OHR.maskAnteil) continue;
    const diff = dbVon(sb) - dbVon(sk);
    aus.push({ art: 'bass_maskierung', block: b.nr, spuren: [...bs(kick), ...bs(bass)], wert: anteil, schwere: anteil >= 0.85 ? 3 : anteil >= 0.7 ? 2 : 1,
      satz: (m) => `${namen(kick)} and ${namen(bass)} share 40-127 Hz at the same time: the bass is within ${SCHWELLEN_OHR.naeheDb} dB of the kick in `
        + `${m ? 'up to ' : ''}${pct(anteil)} of the kick's sounding time (bass ${diff >= 0 ? '+' : ''}${runde1(diff)} dB against the kick)` });
  }
  return aus;
}

// 2 to 5 kHz: the share of the mix energy per section.
function schaerfe(mix: Kurven, teile: readonly Teil[], spb: Int16Array, bloecke: readonly Block[]): Roh[] {
  const aus: Roh[] = [];
  for (const b of bloecke) {
    let tot = 0, sch = 0, cols = 0;
    for (let c = 0; c < spb.length; c++) if (spb[c] === b.nr) { tot += mix.tot[c]; sch += mix.scharf[c]; cols++; }
    if (!cols || dbVon(tot / cols) < SCHWELLEN_OHR.stilleDb) continue;
    const anteil = sch / tot;
    if (anteil < SCHWELLEN_OHR.scharfAnteil) continue;
    const je = teile.filter((t) => t.k).map((t) => {
      let s = 0;
      for (let c = 0; c < spb.length; c++) if (spb[c] === b.nr) s += t.k!.scharf[c];
      return { t, s };
    }).sort((x, y) => y.s - x.s);
    const vorn = je.filter((x, i) => i === 0 || x.s >= je[0].s * 0.4).slice(0, 3).map((x) => x.t);
    aus.push({ art: 'schaerfe', block: b.nr, spuren: bs(vorn), wert: anteil, schwere: anteil >= 0.3 ? 3 : anteil >= 0.24 ? 2 : 1,
      satz: (m) => `2-5 kHz holds ${m ? 'up to ' : ''}${pct(anteil)} of the mix energy${vorn.length ? `, mostly ${namen(vorn)}` : ''}` });
  }
  return aus;
}

// A track against its role window (dB re the whole mix while the track sounds); only where at least two tracks sound.
// A section marked `abfall` (the level falls by 4 dB or more against the section before) is a break: a track under its usual window there is wanted,
// so no `pegel_zu_leise` is made for it (`abfall` holds the block numbers; the call says so in `ungeprueft` when it held something back).
function pegelRolle(teile: readonly Teil[], mix: Kurven, spb: Int16Array, bloecke: readonly Block[], abfall: ReadonlySet<number>, zurueck: Set<number>): Roh[] {
  const aus: Roh[] = [];
  const grenze = lin(SCHWELLEN_OHR.aktivDb);
  for (const b of bloecke) {
    const aktiv = teile.filter((t) => t.k && countCols(t.k.tot, spb, b.nr, grenze) >= 4);
    if (aktiv.length < 2) continue;
    for (const t of aktiv) {
      const fenster = PEGEL_FENSTER[t.rolle];
      if (!fenster) continue;
      let st = 0, sm = 0;
      for (let c = 0; c < spb.length; c++) if (spb[c] === b.nr && t.k!.tot[c] >= grenze) { st += t.k!.tot[c]; sm += mix.tot[c]; }
      const rel = dbVon(st) - dbVon(sm), [lo, hi] = fenster;
      const leise = lo - rel, laut = rel - hi, miss = Math.max(leise, laut);
      if (miss < SCHWELLEN_OHR.pegelAbstandDb) continue;
      const schwere: Schwere = miss >= 12 ? 3 : miss >= 6 ? 2 : 1, zuLeise = leise > laut;
      if (zuLeise && abfall.has(b.nr)) { zurueck.add(b.nr); continue; }
      aus.push({ art: zuLeise ? 'pegel_zu_leise' : 'pegel_zu_laut', block: b.nr, spuren: bs([t]), wert: runde1(rel), schwere,
        satz: (m) => `${t.name} (${t.rolle}) sits ${m ? 'up to ' : ''}${runde1(miss)} dB ${zuLeise ? 'under' : 'over'} `
          + `the usual ${lo} to ${hi} dB against the mix `
          + `(measured ${runde1(rel)} dB; rough club window, not a reference)` });
    }
  }
  return aus;
}
const countCols = (a: Float64Array, spb: Int16Array, nr: number, grenze: number): number => {
  let z = 0;
  for (let c = 0; c < spb.length; c++) if (spb[c] === nr && a[c] >= grenze) z++;
  return z;
};

// Mono compatibility below 150 Hz: the correlation of the low band, weighted by its level, over the columns that carry it.
function monoTief(teile: readonly Teil[], spb: Int16Array, bloecke: readonly Block[]): Roh[] {
  const aus: Roh[] = [];
  const grenze = lin(SCHWELLEN_OHR.monoBodenDb);   // a decay or a fade-out far under the track's level is not a mono problem anyone hears
  for (const t of teile) {
    if (!t.k) continue;
    for (const b of bloecke) {
      let sp = 0, sk = 0, z = 0;
      for (let c = 0; c < spb.length; c++) if (spb[c] === b.nr && t.k.monoP[c] > grenze) { sp += t.k.monoP[c]; sk += t.k.monoKorr[c] * t.k.monoP[c]; z++; }
      if (z < 4) continue;
      const korr = sk / sp;
      if (korr >= SCHWELLEN_OHR.monoKorr) continue;
      const verlust = korr <= -0.999 ? Infinity : -10 * Math.log10((1 + korr) / 2);
      aus.push({ art: 'mono_tief', block: b.nr, spuren: bs([t]), wert: runde1(korr * 100) / 100, schwere: korr < 0 ? 3 : korr < 0.3 ? 2 : 1,
        satz: (m) => `${t.name}: the low end below 150 Hz is not mono (correlation ${m ? 'down to ' : ''}${korr.toFixed(2)}), it ${Number.isFinite(verlust)
          ? `loses ${runde1(verlust)} dB` : 'cancels'} when summed to mono` });
    }
  }
  return aus;
}

// ---- the checks that read the notes ----

// Wave 22 B7 (K9): a roll is a run of at least ROLL_MIN hits, each at most ROLL_LUECKE beats (under three quarters of a sixteenth) after the one before.
// A roll sits on no fixed grid (it speeds up), so the spread around the 1/16 grid says nothing about it: its hits are left out of the groove measure.
const ROLL_MIN = 5, ROLL_LUECKE = 0.18;
export function ohneRoll<T extends { beat: number }>(noten: readonly T[]): { rest: T[]; roll: number } {
  const s = [...noten].sort((a, b) => a.beat - b.beat), rest: T[] = [];
  let roll = 0, lauf: T[] = [];
  const schliesse = (): void => { if (lauf.length >= ROLL_MIN) roll += lauf.length; else rest.push(...lauf); lauf = []; };
  for (const n of s) { if (lauf.length && n.beat - lauf[lauf.length - 1].beat > ROLL_LUECKE) schliesse(); lauf.push(n); }
  schliesse();
  return { rest, roll };
}

function groove(p: Projekt, teile: readonly Teil[], bloecke: readonly Block[], ungeprueft: string[] = []): Roh[] {
  const aus: Roh[] = [];
  const rollen = new Map<string, { n: number; von: number; bis: number }>();
  const schlag = teile.filter((t) => t.k && t.spur?.art === 'instrument' && SCHLAG_ROLLEN.includes(t.rolle));   // only what sounds
  const kick = schlag.find((t) => t.rolle === 'kick');
  const masse = (t: Teil, b: Block, merke = false) => {
    const { rest, roll } = ohneRoll(absNoten(t.spur!, b.von, b.bis));
    if (merke && roll > 0) {
      const r = rollen.get(t.name) ?? { n: 0, von: b.nr, bis: b.nr };
      rollen.set(t.name, { n: r.n + roll, von: Math.min(r.von, b.nr), bis: Math.max(r.bis, b.nr) });
    }
    return grooveMass(rest, p.tempo_bpm, p.tempo_karte);
  };
  for (const t of schlag) {
    for (const b of bloecke) {
      const g = masse(t, b, true);
      if (!g) continue;
      if (g.streuung_ms >= SCHWELLEN_OHR.grooveLoseMs) {
        aus.push({ art: 'groove_lose', block: b.nr, spuren: bs([t]), wert: runde1(g.streuung_ms), schwere: g.streuung_ms >= 40 ? 3 : 2,
          satz: (m) => `${t.name}: the hits scatter ${m ? 'up to ' : ''}${runde1(g.streuung_ms)} ms around the ${g.raster} grid `
            + `(${g.n} hits, swing taken out)` });
      } else if (g.streuung_ms < 0.5 && Math.abs(g.swing_ms) < 1 && g.raster === '1/16' && g.n >= 16 && g.lagen >= 3 && t.rolle !== 'kick') {
        aus.push({ art: 'groove_starr', block: b.nr, spuren: bs([t]), wert: 0, schwere: 1,
          satz: () => `${t.name}: all ${g.n} hits sit exactly on the 1/16 grid (0 ms spread, no swing): a mechanical feel, fine when meant` });
      }
      if (kick && t !== kick && t.rolle !== 'kick') {
        const gk = masse(kick, b);
        const d = gk ? g.mittel_ms - gk.mittel_ms : 0;
        if (gk && Math.abs(d) >= SCHWELLEN_OHR.grooveVersatzMs) {
          aus.push({ art: 'groove_versetzt', block: b.nr, spuren: bs([t, kick]), wert: runde1(d), schwere: Math.abs(d) >= 25 ? 2 : 1,
            satz: (m) => `${t.name} sits ${m ? 'up to ' : ''}${runde1(Math.abs(d))} ms ${d > 0 ? 'behind' : 'ahead of'} the kick on the grid` });
        }
      }
    }
  }
  for (const [name, r] of rollen) {
    ungeprueft.push(`Groove: ${name}: ${r.n} hits in rolls (sections ${r.von}-${r.bis}, at most ${ROLL_LUECKE} beat apart) are not measured: `
      + 'a roll sits on no grid, the spread is that of the other hits around their grid.');
  }
  return aus;
}

// ---- the arc over the sections ----

function bogen(mix: Kurven | null, teile: readonly Teil[], spb: Int16Array, bloecke: readonly Block[], tb: number): { abschnitte: Abschnitt[]; roh: Roh[] } {
  const abschnitte: Abschnitt[] = [];
  const grenze = lin(SCHWELLEN_OHR.aktivDb);
  let vorher: number | null = null;
  for (const b of bloecke) {
    let tot = 0, hell = 0, cols = 0;
    if (mix) for (let c = 0; c < spb.length; c++) if (spb[c] === b.nr) { tot += mix.tot[c]; hell += mix.hell[c]; cols++; }
    const pegel = cols && dbVon(tot / cols) > SCHWELLEN_OHR.stilleDb ? runde1(dbVon(tot / cols)) : null;
    const hellDb = cols && dbVon(hell / cols) > SCHWELLEN_OHR.stilleDb ? runde1(dbVon(hell / cols)) : null;
    let blCols = 0;
    for (let c = 0; c < spb.length; c++) if (spb[c] === b.nr) blCols++;
    const aktiv = teile.filter((t) => t.k && countCols(t.k.tot, spb, b.nr, grenze) * 3 > blCols).length;
    const schritt = pegel !== null && vorher !== null ? runde1(pegel - vorher) : null;
    const marke = schritt === null ? '' : schritt >= SCHWELLEN_OHR.schrittDb ? 'drop' : schritt >= SCHWELLEN_OHR.aufbauDb ? 'aufbau'
      : schritt <= -SCHWELLEN_OHR.schrittDb ? 'abfall' : '';
    abschnitte.push({ nr: b.nr + 1, name: b.name, takt_von: takt(b.von, tb), takt_bis: letzterTakt(b.bis, tb), pegel_db: pegel, hell_db: hellDb,
      spuren_aktiv: aktiv, schritt_db: schritt, marke });
    if (pegel !== null) vorher = pegel;
  }
  const roh: Roh[] = [];
  const mitPegel = abschnitte.filter((a) => a.pegel_db !== null);
  if (mitPegel.length >= 3) {
    const ps = mitPegel.map((a) => a.pegel_db!), ns = mitPegel.map((a) => a.spuren_aktiv);
    const spreiz = Math.max(...ps) - Math.min(...ps), dichte = Math.max(...ns) - Math.min(...ns);
    // the loudest section (the drop) against the first (intro) and the last (outro), whichever of the two it is not itself; section level of the mix
    const intro = mitPegel[0], outro = mitPegel[mitPegel.length - 1];
    const drop = mitPegel.reduce((a, x) => (x.pegel_db! > a.pegel_db! ? x : a));
    const ueberIntro = drop === intro ? null : runde1(drop.pegel_db! - intro.pegel_db!);
    const ueberOutro = drop === outro ? null : runde1(drop.pegel_db! - outro.pegel_db!);
    const ueber = [ueberIntro, ueberOutro].filter((v): v is number => v !== null);
    const lage = drop === intro ? 'the loudest section (the intro' : drop === outro ? 'the loudest section (the outro' : 'the loudest middle section (bars';
    const teile = [ueberIntro !== null ? `${ueberIntro} dB over the intro` : '', ueberOutro !== null ? `${ueberOutro} dB over the outro` : ''];
    const vgl = teile.filter(Boolean).join(' and ');
    if (spreiz < SCHWELLEN_OHR.bogenSpreizDb && dichte <= 1) {
      for (const b of bloecke) roh.push({ art: 'bogen_flach', block: b.nr, spuren: [], wert: runde1(spreiz), schwere: 2,
        satz: () => `the level moves only ${runde1(spreiz)} dB over ${mitPegel.length} sections and ${Math.max(...ns)} tracks sound throughout: `
          + 'no build, break or drop' });
    } else if (Math.max(...ueber) < SCHWELLEN_OHR.bogenDropDb) {
      for (const b of bloecke) roh.push({ art: 'bogen_flach', block: b.nr, spuren: [], wert: Math.max(...ueber), schwere: 2,
        satz: () => `${lage} ${lage.endsWith('bars') ? `${drop.takt_von}-${drop.takt_bis}` : `, bars ${drop.takt_von}-${drop.takt_bis}`}) is only ${vgl} `
          + `(section level of the mix, under ${SCHWELLEN_OHR.bogenDropDb} dB against ${ueber.length > 1 ? 'both' : 'it'}): `
          + 'the drop does not stand out' });
    }
  }
  return { abschnitte, roh };
}

// ---- merge, sort, lines ----

const ART_REIHE = new Map(BEFUND_ARTEN.map((a, i) => [a, i] as const));
function verschmelze(roh: readonly Roh[], bloecke: readonly Block[], tb: number): Befund[] {
  const gruppen = new Map<string, Roh[]>();
  for (const r of roh) {
    const k = `${r.art}|${r.spuren.map((s) => s.id).join(',')}`;
    (gruppen.get(k) ?? gruppen.set(k, []).get(k)!).push(r);
  }
  const aus: Befund[] = [];
  for (const g of gruppen.values()) {
    g.sort((a, b) => a.block - b.block);
    for (let i = 0; i < g.length;) {
      let e = i;
      while (e + 1 < g.length && g[e + 1].block === g[e].block + 1) e++;
      const lauf = g.slice(i, e + 1);
      const schlimmste = lauf.reduce((a, b) => (b.schwere > a.schwere || (b.schwere === a.schwere && Math.abs(b.wert) > Math.abs(a.wert)) ? b : a));
      const von = bloecke[lauf[0].block], bis = bloecke[lauf[lauf.length - 1].block];
      aus.push({ art: schlimmste.art, schwere: Math.max(...lauf.map((x) => x.schwere)) as Schwere,
        takt_von: takt(von.von, tb), takt_bis: letzterTakt(bis.bis, tb),
        spuren: schlimmste.spuren, wert: schlimmste.wert, text: schlimmste.satz(lauf.length > 1) });
      i = e + 1;
    }
  }
  return aus.sort((a, b) => b.schwere - a.schwere || a.takt_von - b.takt_von || (ART_REIHE.get(a.art) ?? 0) - (ART_REIHE.get(b.art) ?? 0));
}
const takteText = (b: Befund): string => (b.takt_von === b.takt_bis ? `bar ${b.takt_von}` : `bars ${b.takt_von}-${b.takt_bis}`);
const zeile = (b: Befund, i: number): string =>
  `#${i + 1} ${SCHWERE_TEXT[b.schwere]} | ${takteText(b)} | ${b.spuren.length ? namen(b.spuren) : 'all'} | ${b.art} | ${b.text}`;

// ---- the whole view ----

export function urteil(e: UrteilEingabe & { rev?: number }): UrteilAntwort {
  const p = e.projekt, tb = takteBeats(p.taktart);
  const { bloecke, fest } = baueBloecke(p, e.von, e.bis, e.takteJeBlock);
  const erste = e.master ?? e.spuren.find((s) => s.messung)?.messung ?? null;
  const n = Math.min(...[e.master, ...e.spuren.map((s) => s.messung)].filter((m): m is Teilmessung => m !== null).map((m) => m.spalten), Infinity);
  const spb = erste && Number.isFinite(n) ? spaltenBloecke(n, erste.zeitbild.sek_je_spalte, e.von, p.tempo_bpm, bloecke, p.tempo_karte) : new Int16Array(0);
  const teile: Teil[] = e.spuren.map((s) => {
    const spur = p.spuren.find((x) => x.id === s.id);
    const k = s.messung && !s.messung.stumm && spb.length ? kurven(s.messung, spb.length) : null;
    return { id: s.id, name: s.name, rolle: spur ? rolleVon(spur) : 'other', spur, k };
  });
  const summe: Kurven | null = teile.some((t) => t.k) ? teile.reduce((a, t) => {
    if (t.k) for (let c = 0; c < a.n; c++) { a.tot[c] += t.k.tot[c]; a.scharf[c] += t.k.scharf[c]; a.hell[c] += t.k.hell[c]; }
    return a;
  }, { n: spb.length, tot: new Float64Array(spb.length), tief: new Float64Array(0), scharf: new Float64Array(spb.length), hell: new Float64Array(spb.length),
    monoKorr: new Float32Array(0), monoP: new Float64Array(0) } as Kurven) : null;
  const master = e.master && !e.master.stumm && spb.length ? kurven(e.master, spb.length) : null;
  const mix = master ?? summe;
  const roh: Roh[] = [];
  const ungeprueft: string[] = [];
  const kick = teile.filter((t) => t.k && KICK_QUELLEN.includes(t.rolle)), bass = teile.filter((t) => t.k && t.rolle === 'bass');
  if (spb.length && kick.length && bass.length) roh.push(...bassMaskierung(kick, bass, spb, bloecke));
  else ungeprueft.push('Bass masking: needs a sounding kick or drums track and a bass track (roles come from the device or the name); '
    + `found kick/drums: ${kick.length}, bass: ${bass.length}.`);
  if (mix) roh.push(...schaerfe(mix, teile, spb, bloecke));
  const mono = master ? [...teile, { id: 'master', name: 'Master', rolle: 'other' as Rolle, spur: undefined, k: master }] : teile;
  roh.push(...monoTief(mono, spb, bloecke));
  for (const t of teile) if (t.spur && t.k) roh.push(...tonartClash(p, t.spur, t.rolle, bloecke, (k: Tonart) => tonartText(k)));
  roh.push(...groove(p, teile, bloecke, ungeprueft));
  const { abschnitte, roh: bogenRoh } = bogen(mix, teile, spb, bloecke, tb);
  const abfall = new Set(bloecke.filter((b) => abschnitte[b.nr]?.marke === 'abfall').map((b) => b.nr)), zurueck = new Set<number>();
  if (mix) roh.push(...pegelRolle(teile, mix, spb, bloecke, abfall, zurueck));
  roh.push(...bogenRoh);
  if (zurueck.size) {
    const takte = [...zurueck].sort((x, y) => x - y).map((i) => `${abschnitte[i].takt_von}-${abschnitte[i].takt_bis}`).join(', ');
    ungeprueft.push(`Level against the role: no "too quiet" finding in the sections marked abfall (bars ${takte}): a drop in level is wanted in a break.`);
  }
  if (abschnitte.filter((a) => a.pegel_db !== null).length < 3) {
    ungeprueft.push('Arc over the sections: needs at least 3 sections with sound (give a longer range or takte_je_block).');
  }
  // what was not looked at
  const klingt = teile.filter((t) => t.k);
  if (!p.tonart && !(p.harmonie?.eintraege.length)) ungeprueft.push('Key clash: the project has no key (tonart_setzen), so the notes were not checked.');
  const audio = klingt.filter((t) => t.spur?.art !== 'instrument' && t.spur);
  const audioTon = audio.filter((t) => !SCHLAG_ROLLEN.includes(t.rolle)), audioSchlag = audio.filter((t) => SCHLAG_ROLLEN.includes(t.rolle));
  if (audioTon.length) ungeprueft.push(`Key clash: audio tracks are not checked (${namen(audioTon)}).`);
  if (audioSchlag.length) ungeprueft.push(`Groove: audio drums are not checked (${namen(audioSchlag)}).`);
  const gebogen = klingt.filter((t) => t.spur?.art === 'instrument' && TON_ROLLEN.includes(t.rolle) && !tonPruefbar(t.spur, t.rolle)
    && !(t.spur.geraet?.art === 'intern' && t.spur.geraet.name === 'kit'));
  if (gebogen.length) ungeprueft.push(`Key clash: a Scale or Chord stage bends the notes of ${namen(gebogen)}.`);
  if (e.begrenzt) ungeprueft.push('Only the 24 loudest tracks were measured.');
  const alle = verschmelze(roh, bloecke, tb);
  const max = e.max ?? BEFUND_MAX, befunde = alle.slice(0, max);
  const tonartAnz = p.harmonie?.eintraege.length ? 'follows the harmony lane' : p.tonart ? tonartText(p.tonart) : null;
  return { rev: e.rev ?? p.rev, von_beat: e.von, bis_beat: e.bis, tempo_bpm: p.tempo_bpm, ...stempelKarte(p), taktart: [...p.taktart], takte_je_block: fest,
    anzahl: e.spuren.length, begrenzt: e.begrenzt,
    tonart: tonartAnz, rollen: teile.map((t) => ({ id: t.id, name: t.name, rolle: t.rolle })), abschnitte, befunde, weitere: alle.length - befunde.length,
    zeilen: befunde.map(zeile), ungeprueft, grenze: GRENZE_TEXT, gehoert: false };
}
