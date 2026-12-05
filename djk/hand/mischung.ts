// Task 7.2: pure functions of the `mischung` hand tool (mix check over N bars): averaging, genre target, chroma, key match, verdict.
import { TERZ_HZ, ZWOELFTEL_HZ, terzVon, DB_BODEN } from '../ui/project/sound_contract.ts';
import { rasterStrom, type RasterErgebnis, type RasterStrom } from './mischung_grid.ts';

export interface Ziele { v: number; grob: boolean; quelle: string; anker_hz: number[]; ziele: Record<string, number[]> }
export const REGIONEN = ['sub', 'bass', 'mitte', 'praesenz', 'luft'] as const;
export type Region = typeof REGIONEN[number];
export const KLASSEN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

// Sharpness: energy in 2..6 kHz against the genre target. The thresholds are rough like the targets themselves.
export const SCHARF_DB = 4;            // sustained: presence this far over the target (mean of a bar, or the level-matched presence region of the master)
export const SCHARF_SPITZE_DB = 9;     // a short peak: the loudest 100 ms of a bar this far over the target
export const BUSY_EINSAETZE = 17;      // onsets per bar from which a tonal stream is called busy: more than a 16th grid (the onset detector follows the level since W27 and dates 16ths up to 200 bpm, so 17 or more per bar is denser than 16th notes)
export const STILL_RMS_DB = -80;              // below this a bar is silent

const gueltig = (d: number): boolean => Number.isFinite(d) && d > -120;

// Power mean per band over samples of equal length (levels in dB).
export function mittle(proben: readonly (readonly number[])[]): number[] {
  if (proben.length === 0) return [];
  const n = proben[0].length;
  const aus: number[] = [];
  for (let i = 0; i < n; i++) {
    let p = 0;
    for (const s of proben) { const d = s[i]; if (Number.isFinite(d) && d > DB_BODEN) p += 10 ** (d / 10); }
    aus.push(p > 0 ? Math.max(DB_BODEN, 10 * Math.log10(p / proben.length)) : DB_BODEN);
  }
  return aus;
}

// Target anchors (dB re 1 kHz) interpolated log-linear onto the 1/3 octave centres; clamped outside the anchors.
export function zielAufTerz(anker_hz: readonly number[], werte: readonly number[]): number[] {
  return TERZ_HZ.map((hz) => {
    if (hz <= anker_hz[0]) return werte[0];
    const last = anker_hz.length - 1;
    if (hz >= anker_hz[last]) return werte[last];
    let k = 0;
    while (anker_hz[k + 1] < hz) k++;
    const t = Math.log(hz / anker_hz[k]) / Math.log(anker_hz[k + 1] / anker_hz[k]);
    return werte[k] + t * (werte[k + 1] - werte[k]);
  });
}

export function regionVon(hz: number): Region {
  return hz < 60 ? 'sub' : hz < 250 ? 'bass' : hz < 2000 ? 'mitte' : hz < 6000 ? 'praesenz' : 'luft';
}

// Level-matched difference to the target: the mean offset over 60 Hz..10 kHz is removed, so only the shape is judged.
// Positive = the mix has more than the target. Returns per-band differences and the mean per region.
export function gegenZiel(terz: readonly number[], ziel: readonly number[]): { versatz_db: number; diff: number[]; regionen: Record<Region, number | null> } {
  const roh = terz.map((d, i) => (gueltig(d) ? d - ziel[i] : NaN));
  const im = roh.filter((d, i) => Number.isFinite(d) && TERZ_HZ[i] >= 60 && TERZ_HZ[i] <= 10000);
  const versatz = im.length > 0 ? im.reduce((a, b) => a + b, 0) / im.length : 0;
  const diff = roh.map((d) => (Number.isFinite(d) ? d - versatz : NaN));
  const regionen = {} as Record<Region, number | null>;
  for (const r of REGIONEN) {
    const v = diff.filter((d, i) => Number.isFinite(d) && regionVon(TERZ_HZ[i]) === r);
    regionen[r] = v.length > 0 ? v.reduce((a, b) => a + b, 0) / v.length : null;
  }
  return { versatz_db: versatz, diff, regionen };
}

// Pitch-class energy from the 120-band spectrum, bands 110 Hz..4 kHz; class of band i is (9 + i - 53) mod 12 (A4 = band 53 = A). Sums to 1 (or all 0).
export function chroma(db120: readonly number[]): number[] {
  const c = new Array<number>(12).fill(0);
  for (let i = 0; i < db120.length && i < ZWOELFTEL_HZ.length; i++) {
    const hz = ZWOELFTEL_HZ[i], d = db120[i];
    if (hz < 110 || hz > 4000 || !gueltig(d)) continue;
    c[(((9 + i - 53) % 12) + 12) % 12] += 10 ** (d / 10);
  }
  const s = c.reduce((a, b) => a + b, 0);
  return s > 0 ? c.map((x) => x / s) : c;
}

const KS_DUR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KS_MOLL = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const TON: Record<string, number> = { C: 0, 'C#': 1, DB: 1, D: 2, 'D#': 3, EB: 3, E: 4, F: 5, 'F#': 6, GB: 6, G: 7, 'G#': 8, AB: 8, A: 9, 'A#': 10, BB: 10, B: 11 };
const CAM_DUR = [11, 6, 1, 8, 3, 10, 5, 0, 7, 2, 9, 4];   // Camelot 1B..12B -> tonic pitch class
const CAM_MOLL = [8, 3, 10, 5, 0, 7, 2, 9, 4, 11, 6, 1];  // Camelot 1A..12A

// 'Am', 'F#', 'C# minor', 'Bb major', Camelot '8A'/'8B' -> {tonika 0..11, moll}; null when not understood.
export function parseTonart(s: string): { tonika: number; moll: boolean } | null {
  const t = s.trim();
  const cam = /^(\d{1,2})([AaBb])$/.exec(t);
  if (cam) {
    const n = Number(cam[1]);
    if (n < 1 || n > 12) return null;
    const moll = cam[2].toUpperCase() === 'A';
    return { tonika: (moll ? CAM_MOLL : CAM_DUR)[n - 1], moll };
  }
  const m = /^([A-Ga-g])([#b]?)\s*(m|min|minor|moll|maj|major|dur)?$/.exec(t);
  if (!m) return null;
  const name = m[1].toUpperCase() + (m[2] === 'b' ? 'B' : m[2]);
  const tonika = TON[name];
  if (tonika === undefined) return null;
  const q = m[3] ?? '';
  return { tonika, moll: q === 'm' || q === 'min' || q === 'minor' || q === 'moll' };
}

function korr(a: readonly number[], b: readonly number[]): number {
  const ma = a.reduce((x, y) => x + y, 0) / a.length, mb = b.reduce((x, y) => x + y, 0) / b.length;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < a.length; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0;
}

// Krumhansl profile correlation of the chroma with the given key, clamped to 0..1 (0.8 is a clean fit, below 0.5 the key does not show).
// Wave 22 B7 (K3): a chroma whose strongest class holds less than FLACH_ANTEIL of the energy (twelve equal classes hold 0.083, a clean key about 0.14 and
// more) is nearly flat: kick, bass and noise, too little pitched material to judge a key from. `staerkste_anteil` says it, `schwach_belegt: true` marks it.
export const FLACH_ANTEIL = 0.10;
export function tonartPasst(chr: readonly number[], tonart: string): { name: string; passt: number; staerkste: string[]; staerkste_anteil: number; schwach_belegt?: true } | null {
  const k = parseTonart(tonart);
  if (!k) return null;
  const profil = k.moll ? KS_MOLL : KS_DUR;
  const dreh = Array.from({ length: 12 }, (_, i) => profil[(((i - k.tonika) % 12) + 12) % 12]);
  const r = korr(chr, dreh);
  const staerkste = chr.map((v, i) => ({ v, i })).sort((a, b) => b.v - a.v).slice(0, 3).map((x) => KLASSEN[x.i]);
  const spitze = Math.max(0, ...chr), summe = chr.reduce((a, b) => a + b, 0);
  const flach = summe > 0 && spitze < FLACH_ANTEIL;
  return { name: KLASSEN[k.tonika] + (k.moll ? 'm' : ''), passt: Math.max(0, Math.min(1, r)), staerkste, staerkste_anteil: Math.round(spitze * 100) / 100, ...(flach ? { schwach_belegt: true as const } : {}) };
}

export interface UrteilEin { peak_db: number | null; regionen: Partial<Record<Region, number | null>>; tonart?: { name: string; passt: number; staerkste_anteil?: number; schwach_belegt?: boolean } | null; ziel?: string }

// One line: hot peak, regions off by more than 3 dB (with sign; the presence region 4 dB or more over the target is called sharp), key match below 0.5; else ok.
export function urteil(e: UrteilEin): string {
  const teile: string[] = [];
  if (e.peak_db !== null && e.peak_db > -1) teile.push(`peak too hot (${e.peak_db.toFixed(1)} dB)`);
  for (const r of REGIONEN) {
    const d = e.regionen[r];
    if (d !== null && d !== undefined && Math.abs(d) > 3) teile.push(`${r === 'praesenz' && d >= SCHARF_DB ? 'sharp: ' : ''}${r} ${d > 0 ? 'over' : 'under'} by ${Math.abs(d).toFixed(1)} dB`);
  }
  if (e.tonart && e.tonart.passt < 0.5) {
    // K3: on kick-heavy material the chroma is flat; then the low match is no clash, it is a reading from too little pitched material
    if (e.tonart.schwach_belegt) teile.push(`key ${e.tonart.name} not judged (${e.tonart.passt.toFixed(2)}): too little pitched material in the chroma (strongest class ${(e.tonart.staerkste_anteil ?? 0).toFixed(2)}), check the notes with proj_noten`);
    else teile.push(`key ${e.tonart.name} does not show (${e.tonart.passt.toFixed(2)})`);
  }
  const bezug = e.ziel ? ` (target ${e.ziel}, rough)` : '';
  return teile.length > 0 ? teile.join('; ') + bezug : 'ok' + bezug;
}

// ---- Per bar and per stream (ring measurement, GET /ohr/takte) ----
// W25 F4: the `strom` argument. A number N (or a digit string) means the stream channel erz/N, a name stays as it is. Returns the channel names, or a refusal
// text that names the wrong entry and lists the valid channels. 1..8 different channels.
export function stromKanaele(roh: unknown, gueltig: readonly string[]): { namen: string[] } | { fehler: string } {
  const liste = `${gueltig.join(', ')}; a number N means erz/N`;
  if (!Array.isArray(roh) || roh.length < 1 || roh.length > 8) return { fehler: `strom: 1..8 different channels out of ${liste}` };
  const namen: string[] = [];
  for (const x of roh) {
    const name = typeof x === 'number' && Number.isInteger(x) ? `erz/${x}` : typeof x === 'string' && /^\d{1,3}$/.test(x) ? `erz/${Number(x)}` : typeof x === 'string' ? x : null;
    if (name === null || !gueltig.includes(name)) return { fehler: `strom: "${String(x)}"${typeof x !== 'string' || name !== x ? ` (${name ?? 'not a channel'})` : ''} is not a channel; valid: ${liste}` };
    if (namen.includes(name)) return { fehler: `strom: ${name} twice; give every channel once` };
    namen.push(name);
  }
  return { namen };
}

export interface TaktEin { takt: number; n: number; spitze_db: number; rms_db: number; baender_db: number[]; einsaetze: number; einsatz_ms?: number[]; praesenz_rel_db: number; praesenz_rel_spitze_db: number }

// The genre target as the ring sees it: 2-6 kHz power against 90 Hz-2 kHz power, in dB (sums of the third-octave targets inside each range).
export function praesenzZiel(anker_hz: readonly number[], werte: readonly number[]): number {
  const ziel = zielAufTerz(anker_hz, werte);
  let body = 0, pr = 0;
  TERZ_HZ.forEach((hz, i) => { const p = 10 ** (ziel[i] / 10); if (hz >= 90 && hz < 2000) body += p; else if (hz >= 2000 && hz < 6000) pr += p; });
  return 10 * Math.log10(pr / body);
}

const eine = (x: number): string => x.toFixed(1);
const rund = (x: number): number => Math.round(x * 10) / 10;

// What a channel is. The genre target describes a whole mix, so it is applied to sums and to tonal streams; a percussion stream (hats, claps: noise bursts)
// carries presence by nature and is not judged against it. 'ton' = a single stream with pitches, 'schlag' = a single stream without, 'summe' = master, deck, pad, cue.
export type Rolle = 'ton' | 'schlag' | 'summe';

// One line per bar: silent, sharp (sustained or a short peak, with the numbers), busy (tonal streams only), or ok; the onsets are always said.
export function urteilTakt(t: TaktEin, ziel_db: number, rolle: Rolle = 'ton', raster: RasterErgebnis | null = null): { urteil: string; scharf: boolean } {
  if (!(t.rms_db > STILL_RMS_DB)) return { urteil: `bar ${t.takt}: silent`, scharf: false };
  const neben = raster !== null && !raster.auf_dem_raster ? `, ${raster.urteil}` : '';   // W25 F5: said only when the bar is off the grid
  if (rolle === 'schlag') return { urteil: `bar ${t.takt}: percussion (sharpness not judged), ${t.einsaetze} onsets${neben}`, scharf: false };
  const mittel = t.praesenz_rel_db - ziel_db, spitze = t.praesenz_rel_spitze_db - ziel_db;
  const teile: string[] = [];
  let scharf = false;
  if (mittel >= SCHARF_DB) { scharf = true; teile.push(`sharp (presence +${eine(mittel)} dB over target, loudest 100 ms +${eine(spitze)})`); }
  else if (spitze >= SCHARF_SPITZE_DB) { scharf = true; teile.push(`sharp peaks (presence +${eine(spitze)} dB over target in the loudest 100 ms)`); }
  const busy = rolle === 'ton' && t.einsaetze >= BUSY_EINSAETZE;
  teile.push(busy ? `busy (${t.einsaetze} onsets)` : `${t.einsaetze} onsets`);
  if (neben !== '') teile.push(neben.slice(2));
  if (!scharf && !busy && neben === '') teile.unshift('ok');
  return { urteil: `bar ${t.takt}: ${teile.join(', ')}`, scharf };
}

export interface RasterAus { art: string; anteil_auf_raster: number; median_ms: number; einsaetze: number; swing_ms?: number; urteil: string }
// `grid` (W25 F5, optional): the bar length for streams whose bars carry no length of their own, and the meter; with it every bar and the stream get a grid verdict.
export function urteilStrom(takte: readonly TaktEin[], ziel_db: number, rolle: Rolle = 'ton', grid?: { pro_takt: number; takt_ms: number | null }): {
  urteil: string; raster?: RasterAus; takte: { takt: number; urteil: string; scharf_db: number; einsaetze: number; rms_db: number }[];
} {
  if (takte.length === 0) return { urteil: 'no whole bar in the ring', takte: [] };
  const rs: RasterStrom | null = grid && rolle !== 'summe' ? rasterStrom(takte, grid.pro_takt, grid.takt_ms) : null;
  const zeilen = takte.map((t, i) => ({ t, u: urteilTakt(t, ziel_db, rolle, rs?.takte[i] ?? null) }));
  const scharfe = zeilen.filter((z) => z.u.scharf);
  let urteil = rolle === 'schlag' ? 'percussion: sharpness and density not judged' : 'ok';
  if (scharfe.length > 0) {
    const schlimmste = scharfe.reduce((a, b) => (b.t.praesenz_rel_db > a.t.praesenz_rel_db ? b : a));
    urteil = `sharp in ${scharfe.length} of ${takte.length} bars (worst bar ${schlimmste.t.takt}, +${eine(schlimmste.t.praesenz_rel_db - ziel_db)} dB)`;
  }
  let raster: RasterAus | undefined;
  if (rs?.gesamt) {
    const g = rs.gesamt;
    raster = { art: g.art, anteil_auf_raster: g.anteil_auf_raster, median_ms: g.median_ms, einsaetze: g.einsaetze, ...(g.swing_ms !== undefined ? { swing_ms: g.swing_ms } : {}), urteil: g.urteil };
    const neben = rs.takte.filter((r) => r !== null && !r.auf_dem_raster).length;
    if (neben > 0 || !g.auf_dem_raster) {
      const text = neben > 0 ? `off the grid in ${neben} of ${takte.length} bars` : 'off the grid over the bars looked at';
      urteil = urteil === 'ok' ? text : `${urteil}; ${text}`;
    }
  }
  return { urteil, ...(raster ? { raster } : {}), takte: zeilen.map(({ t, u }) => ({ takt: t.takt, urteil: u.urteil, scharf_db: rund(t.praesenz_rel_db - ziel_db), einsaetze: t.einsaetze, rms_db: t.rms_db })) };
}

// ---- Low end of two streams side by side (the six band ring values of /ohr/takte) ----
export const BAND_NAMEN = ['sub', 'tief', 'tiefmitte', 'mitte', 'praesenz', 'hoch'] as const;
export const TIEF_GLEICH_DB = 1.5;       // sub band difference under this: neither stream leads

// Mean level per band over the bars that are not silent (power mean, dB); null when no bar sounds.
function bandMittel(takte: readonly TaktEin[]): number[] | null {
  const laut = takte.filter((t) => t.rms_db > STILL_RMS_DB && t.baender_db.length === BAND_NAMEN.length);
  if (laut.length === 0) return null;
  return BAND_NAMEN.map((_, b) => 10 * Math.log10(laut.reduce((s, t) => s + 10 ** (t.baender_db[b] / 10), 0) / laut.length));
}

// Which of two streams leads in the low end. The ring has six bands (sub 30-90, tief 90-250, ...), none ends at 120 Hz: the sub band is the one that lies
// wholly below 120 Hz and decides; the tief band (it starts at 90 Hz) is in the difference but not in the verdict.
export function tiefVergleich(a: { name: string; takte: readonly TaktEin[] }, b: { name: string; takte: readonly TaktEin[] }): {
  a: string; b: string; baender_db: Record<string, Record<string, number> | null>; differenz_db: Record<string, number> | null; fuehrt_unter_120_hz: string; zeile: string;
} {
  const ma = bandMittel(a.takte), mb = bandMittel(b.takte);
  const tabelle = (m: number[] | null): Record<string, number> | null => (m === null ? null : Object.fromEntries(BAND_NAMEN.map((n, i) => [n, rund(m[i])])));
  const kopf = { a: a.name, b: b.name, baender_db: { [a.name]: tabelle(ma), [b.name]: tabelle(mb) } };
  if (ma === null || mb === null) {
    const still = [ma === null ? a.name : null, mb === null ? b.name : null].filter((x) => x !== null).join(' and ');
    return { ...kopf, differenz_db: null, fuehrt_unter_120_hz: 'keiner', zeile: `${still} is silent in the bars looked at: no comparison` };
  }
  const diff = Object.fromEntries(BAND_NAMEN.map((n, i) => [n, rund(ma[i] - mb[i])]));
  const d = ma[0] - mb[0];
  const fuehrt = Math.abs(d) < TIEF_GLEICH_DB ? 'gleich' : d > 0 ? a.name : b.name;
  const zeile = fuehrt === 'gleich'
    ? `neither stream leads below 120 Hz: the sub band (30-90 Hz) differs by ${eine(Math.abs(d))} dB, under ${TIEF_GLEICH_DB} dB`
    : `${fuehrt} leads below 120 Hz by ${eine(Math.abs(d))} dB in the sub band (30-90 Hz); tief band (90-250 Hz): ${a.name} ${diff.tief >= 0 ? '+' : ''}${eine(diff.tief)} dB against ${b.name}`;
  return { ...kopf, differenz_db: diff, fuehrt_unter_120_hz: fuehrt, zeile };
}

// ---- Key clash from the PLANNED notes (the pattern text of a stream), not from audio: the ring has six bands, too coarse for a pitch ----
export interface NotenAus { noten: number; klassen: number[]; grad: boolean; folgt_lane: boolean }
const NOTEN_AUFRUF = /\b(?:note|n)\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
const NOTEN_TON = /^([a-g])([#bs]?)(-?\d+)?$/i;
const STUFE: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

// Note names inside note("...") and n("..."): repeat counts and rests are dropped; drum names never match (bd, hh, sd). Degrees (n("0 2 4")) are told apart.
export function notenAusText(text: string): NotenAus {
  const klassen = new Array<number>(12).fill(0);
  let noten = 0, zahlen = 0;
  for (const m of text.matchAll(NOTEN_AUFRUF)) {
    const roh = m[2].replace(/[*\/!@]\d+(?:\.\d+)?/g, ' ');
    for (const tok of roh.split(/[\s\[\]<>(),~|?:_]+/)) {   // mini-notation separators; a word like 'sd' stays one token and is no pitch
      if (tok === '') continue;
      const n = NOTEN_TON.exec(tok);
      if (n) {
        const pc = STUFE[n[1].toLowerCase()] + (n[2] === '#' || n[2].toLowerCase() === 's' ? 1 : n[2] === 'b' ? -1 : 0);
        klassen[((pc % 12) + 12) % 12] += 1;
        noten += 1;
      } else if (/^-?\d+(\.\d+)?$/.test(tok)) zahlen += 1;
    }
  }
  const folgt = /\.(?:harm|akkordton)\(/.test(text);
  return { noten, klassen, grad: noten === 0 && (zahlen > 0 || /\.scale\(/.test(text)), folgt_lane: folgt };
}

const DUR = [0, 2, 4, 5, 7, 9, 11], MOLL = [0, 2, 3, 5, 7, 8, 10, 11];   // minor with the leading tone: harmonic minor is common, not a clash
export const AUSSERHALB_GRENZE = 0.25;   // share of the notes outside the key from which a stream is called out of key
export const HALBTON_GRENZE = 0.25;      // share of two streams' pitch classes that sit a semitone from each other, from which the pair is called a clash

export function tonklang(stroeme: readonly ({ name: string } & NotenAus)[], tonart: string | null): {
  stroeme: Record<string, { noten: number; ausserhalb_anteil: number | null; urteil: string }>;
  paare: { stroeme: [string, string]; halbton_anteil: number }[];
} {
  const k = tonart !== null ? parseTonart(tonart) : null;
  const skala = k ? new Set((k.moll ? MOLL : DUR).map((x) => (x + k.tonika) % 12)) : null;
  const aus: Record<string, { noten: number; ausserhalb_anteil: number | null; urteil: string }> = {};
  for (const s of stroeme) {
    if (s.noten === 0) {
      aus[s.name] = { noten: 0, ausserhalb_anteil: null, urteil: s.folgt_lane ? 'follows the harmony lane (degrees)' : s.grad ? 'scale degrees, key not checked' : 'no notes (drums or sample patterns)' };
      continue;
    }
    if (!skala) { aus[s.name] = { noten: s.noten, ausserhalb_anteil: null, urteil: 'notes found, no key to compare with' }; continue; }
    const aussen = s.klassen.reduce((a, c, pc) => a + (skala.has(pc) ? 0 : c), 0) / s.noten;
    aus[s.name] = { noten: s.noten, ausserhalb_anteil: rund(aussen * 100) / 100,
      urteil: aussen >= AUSSERHALB_GRENZE ? `out of key (${Math.round(aussen * 100)}% of the notes outside ${KLASSEN[k!.tonika]}${k!.moll ? 'm' : ''})` : 'in key' };
  }
  const paare: { stroeme: [string, string]; halbton_anteil: number }[] = [];
  const mit = stroeme.filter((s) => s.noten > 0);
  // The scale the semitone pairs are judged against: the key, else the diatonic scale that holds most of the notes of all streams. B/C and E/F are
  // semitone neighbours in every 7-note scale, so a pair only counts when at least one of its two pitch classes lies outside that scale.
  const alle = new Array<number>(12).fill(0);
  for (const s of mit) s.klassen.forEach((c, pc) => { alle[pc] += c; });
  let pruefSkala: Set<number> | null = skala;
  if (!pruefSkala && mit.length > 0) {
    let beste = -1;
    for (let t = 0; t < 12; t++) {
      const sk = new Set(DUR.map((x) => (x + t) % 12));
      const im = alle.reduce((a, c, pc) => a + (sk.has(pc) ? c : 0), 0);
      if (im > beste) { beste = im; pruefSkala = sk; }
    }
  }
  for (let i = 0; i < mit.length; i++) {
    for (let j = i + 1; j < mit.length; j++) {
      const a = mit[i], b = mit[j];
      const nah = (x: NotenAus, y: NotenAus): number => x.klassen.reduce((acc, c, pc) => {
        if (c === 0) return acc;
        const stoert = [(pc + 1) % 12, (pc + 11) % 12].some((n) => y.klassen[n] > 0 && (!pruefSkala!.has(pc) || !pruefSkala!.has(n)));
        return acc + (stoert ? c : 0);
      }, 0) / x.noten;
      const anteil = (nah(a, b) + nah(b, a)) / 2;
      if (anteil >= HALBTON_GRENZE) paare.push({ stroeme: [a.name, b.name], halbton_anteil: rund(anteil * 100) / 100 });
    }
  }
  return { stroeme: aus, paare };
}
