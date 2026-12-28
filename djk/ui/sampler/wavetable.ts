// WAVETABLE: a playable synth sound out of a recording. The analysis finds the pitched, steady stretches, measures the pitch there and reads the harmonic
// magnitudes of one cycle at 32..64 places in time order; the store puts them as `spektren` frames into a copy of the factory wavetable graph (wavetable-chor),
// whose position knob then walks through the recording. Only magnitudes are kept and the node plays every harmonic in sine phase: all cycles start at the same
// phase (no click between frames, no DC), and the node's band limited mips take care of aliasing.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { REPO } from '../paths.ts';
import { graphenOrdner } from '../graphs.ts';
import { SchnittFehler, samplerOrdner, type Ordner } from './schnitt.ts';
import { slug } from './instrument.ts';
import { schreibeBkAtomar } from './bk_schutz.ts';

const SR = 48000, SR_GROB = SR / 4;
const FENSTER = 600, LAG_MIN = 8, LAG_MAX = 400;   // coarse pitch at 12 kHz: 30 Hz to 1500 Hz; higher notes are found by their harmonics (zyklus)
const STELLEN_MAX = 256, SPAETER = 360;             // 30 ms: a stretch is steady when the pitch is still there
export const FRAMES_MIN = 32, FRAMES_MAX = 64;
const HARMONISCHE_MAX = 256, OBEN_HZ = 19000;
const STABIL_ANTEIL = 0.5, STABIL_LAUF_S = 0.1;
const MIN_FRAMES = 7200;                            // 0.15 s
const TEILTON_MIN = 0.03;                           // -30 dB under the strongest harmonic: below that a harmonic does not count as there
const OHNE_GRUNDTON_MAX = 0.25;                     // share of the frames that may lack their fundamental
const ggt = (a: number, b: number): number => (b ? ggt(b, a % b) : a);
export const NAME_MAX = 60;

export type Analyse = { spektren: number[][]; hz: number[]; zeiten: number[] };

const unbrauchbar = (grund: string, text: string): SchnittFehler => new SchnittFehler(422, grund, text);

/** Low pass at 5 kHz (windowed sinc) and every fourth sample. */
function grobes(x: Float32Array): Float32Array {
  const M = 31, fc = 5000 / SR;
  const h = Array.from({ length: 2 * M + 1 }, (_, i) => {
    const k = i - M, s = k === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * k) / (Math.PI * k);
    return s * (0.54 + 0.46 * Math.cos(Math.PI * k / M));
  });
  const aus = new Float32Array(Math.floor(x.length / 4));
  for (let j = 0; j < aus.length; j++) {
    let s = 0;
    for (let k = -M; k <= M; k++) { const i = j * 4 + k; if (i >= 0 && i < x.length) s += h[k + M] * x[i]; }
    aus[j] = s;
  }
  return aus;
}

const rms = (x: Float32Array, a: number, n: number): number => { let s = 0; for (let i = a; i < a + n; i++) s += x[i] * x[i]; return Math.sqrt(s / n); };

/** YIN (cumulative mean normalised difference) at one place of the 12 kHz signal: the period in samples, or null when nothing repeats. */
function periode(x: Float32Array, start: number): number | null {
  const d = new Float64Array(LAG_MAX + 2);
  let summe = 0;
  d[0] = 1;
  for (let lag = 1; lag <= LAG_MAX + 1; lag++) {
    let s = 0;
    for (let i = start; i < start + FENSTER; i++) { const e = x[i] - x[i + lag]; s += e * e; }
    summe += s;
    d[lag] = summe > 0 ? s * lag / summe : 1;
  }
  // dips are compared at the bottom of the parabola: between two samples a true period reads higher than it is (a short period would be passed over)
  const tief = (k: number): number => { const n = d[k - 1] - 2 * d[k] + d[k + 1]; return Math.max(0, n > 0 ? d[k] - (d[k - 1] - d[k + 1]) ** 2 / (8 * n) : d[k]); };
  const mulden: number[] = [];
  for (let k = LAG_MIN; k <= LAG_MAX; k++) if (d[k] <= d[k - 1] && d[k] < d[k + 1]) mulden.push(k);
  // the first dip under 0.15; detuned or rough tones never get that low, for them the first dip near the deepest one counts when that is under 0.25
  const tiefste = mulden.reduce((m, k) => Math.min(m, tief(k)), 1);
  if (tiefste >= 0.25) return null;
  const grenze = Math.max(0.15, tiefste + 0.05);
  const boden = (k: number): number => { while (k < LAG_MAX && d[k + 1] < d[k]) k++; while (k > LAG_MIN && d[k - 1] < d[k]) k--; return k; };
  let lag = mulden.find((k) => tief(k) < grenze)!;
  // a weak fundamental lets half the period pass: the double (or triple) period wins when it fits far better
  for (const m of [2, 3]) {
    if (lag < 20 || tief(lag) <= 0.04 || m * lag + 2 > LAG_MAX) break;   // (short periods read too coarsely at 12 kHz to compare)
    const k = boden(m * lag);
    if (tief(k) < 0.25 * tief(lag)) { lag = k; break; }
  }
  const a = d[lag - 1], b = d[lag], c = d[lag + 1], n = a - 2 * b + c;
  return lag + (n > 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / n)) : 0);
}

/** Magnitude of the Hann windowed signal at `f` Hz (start `a`, `n` samples), scaled to the amplitude of a sine. */
function betrag(x: Float32Array, a: number, n: number, f: number): number {
  const w = 2 * Math.PI * f / SR, dr = Math.cos(w), di = Math.sin(w), hr = Math.cos(2 * Math.PI / n), hi = Math.sin(2 * Math.PI / n);
  let cr = 1, ci = 0, vr = 1, vi = 0, re = 0, im = 0, gewicht = 0, t: number;
  for (let i = 0; i < n; i++) {
    const g = 0.5 - 0.5 * vr, s = x[a + i] * g;
    re += s * cr; im += s * ci; gewicht += g;
    t = cr * dr - ci * di; ci = cr * di + ci * dr; cr = t;
    t = vr * hr - vi * hi; vi = vr * hi + vi * hr; vr = t;
  }
  return 2 * Math.hypot(re, im) / gewicht;
}

/** One frame at time `t` (s): the exact pitch near `grob` (golden section on the energy of the first harmonics) and the harmonics of that cycle. */
function zyklus(x: Float32Array, t: number, grob: number): { hz: number; spektrum: number[] } {
  const n = Math.min(x.length, Math.max(1024, Math.round(4 * SR / grob)));
  const a = Math.max(0, Math.min(x.length - n, Math.round(t * SR - n / 2)));
  const teile = Math.max(1, Math.min(12, Math.floor(8000 / grob)));
  const energie = (cent: number): number => { let s = 0; for (let h = 1; h <= teile; h++) s += betrag(x, a, n, h * grob * 2 ** (cent / 1200)) ** 2; return s; };
  const g = (Math.sqrt(5) - 1) / 2;
  let lo = -60, hi = 60, p = hi - g * (hi - lo), q = lo + g * (hi - lo), ep = energie(p), eq = energie(q);
  while (hi - lo > 0.5) {
    if (ep > eq) { hi = q; q = p; eq = ep; p = hi - g * (hi - lo); ep = energie(p); } else { lo = p; p = q; ep = eq; q = lo + g * (hi - lo); eq = energie(q); }
  }
  const hz = grob * 2 ** ((lo + hi) / 2 / 1200);
  const amp = Array.from({ length: Math.max(1, Math.min(HARMONISCHE_MAX, Math.floor(OBEN_HZ / hz))) }, (_, h) => betrag(x, a, n, (h + 1) * hz));
  const max = Math.max(...amp) || 1;
  const spektrum = amp.map((v) => (v / max < 1e-4 ? 0 : Math.round(v / max * 1e5) / 1e5));
  while (spektrum.length > 1 && spektrum.at(-1) === 0) spektrum.pop();
  // only every k-th harmonic is there: the pitch is k times higher (above the coarse search the period found is a multiple of the true one)
  const k = spektrum.reduce((m, v, h) => (v >= TEILTON_MIN ? ggt(m, h + 1) : m), 0);
  if (k > 1) return zyklus(x, t, grob * k);
  return { hz, spektrum };
}

/** The frames of a mono recording at 48 kHz. Refuses (SchnittFehler 422) what has no steady single note: `zu_kurz`, `keine_tonhoehe`. */
export function analysiere(x: Float32Array): Analyse {
  if (x.length < MIN_FRAMES) throw unbrauchbar('zu_kurz', `the stretch is ${(x.length / SR).toFixed(2)} s long; a wavetable needs at least 0.15 s of a held sound`);
  const y = grobes(x), breite = FENSTER + LAG_MAX + 2;
  const bereich = y.length - breite - SPAETER;
  const sprung = Math.max(64, Math.floor(bereich / (STELLEN_MAX - 1)));
  const stellen: number[] = [];
  for (let s = 0; s <= bereich && stellen.length < STELLEN_MAX; s += sprung) stellen.push(s);
  const pegel = stellen.map((s) => Math.min(rms(y, s, breite >> 1), rms(y, s + (breite >> 1), breite >> 1)));
  const schwelle = Math.max(0.003, 0.05 * pegel.reduce((a, b) => Math.max(a, b), 0));
  const laut = pegel.map((p) => p >= schwelle);
  const hz = stellen.map((s, i) => {
    if (!laut[i]) return null;
    const a = periode(y, s);
    if (a === null) return null;
    const b = periode(y, s + SPAETER);
    return b !== null && Math.abs(1200 * Math.log2(a / b)) <= 60 ? SR_GROB / a : null;
  });
  const stabil: { t: number; hz: number }[] = [];
  let lauf = 0, laengster = 0;
  for (let i = 0; i < stellen.length; i++) {
    const f = hz[i];
    if (f === null) { lauf = 0; continue; }
    laengster = Math.max(laengster, ++lauf);
    stabil.push({ t: (stellen[i] + (FENSTER + SR_GROB / f) / 2) / SR_GROB, hz: f });
  }
  const aktiv = laut.filter(Boolean).length;
  if (aktiv === 0) throw unbrauchbar('keine_tonhoehe', 'the stretch is silent: there is nothing to make a wavetable of');
  const laufS = (laengster * sprung + SPAETER) / SR_GROB;
  if (stabil.length / aktiv < STABIL_ANTEIL || laufS < STABIL_LAUF_S) {
    throw unbrauchbar('keine_tonhoehe', `no steady pitch found (${Math.round(100 * stabil.length / aktiv)} % of the sound holds a note): drums and noise make no wavetable; pick a held note, a voice or a bass`);
  }
  const median = stabil.map((s) => s.hz).sort((a, b) => a - b)[stabil.length >> 1];
  const perioden = stabil.length * sprung / SR_GROB * median;
  const frames = Math.max(FRAMES_MIN, Math.min(FRAMES_MAX, Math.floor(perioden / 2)));
  const aus: Analyse = { spektren: [], hz: [], zeiten: [] };
  for (let k = 0; k < frames; k++) {
    const stelle = k * (stabil.length - 1) / (frames - 1), i = Math.floor(stelle), a = stabil[i], b = stabil[Math.min(i + 1, stabil.length - 1)];
    // between two neighbouring places the time is interpolated (a short recording has fewer places than frames), across a gap the nearer place is taken
    const nah = b.t - a.t <= 1.5 * sprung / SR_GROB, w = stelle - i;
    const t = nah ? a.t + (b.t - a.t) * w : (w < 0.5 ? a.t : b.t);
    const z = zyklus(x, t, w < 0.5 ? a.hz : b.hz);
    aus.spektren.push(z.spektrum); aus.hz.push(z.hz); aus.zeiten.push(t);
  }
  // a chord repeats at the common period of its notes, where nothing sounds: the period found is a note only when its first harmonic is there
  if (aus.spektren.filter((s) => s[0] < TEILTON_MIN).length > OHNE_GRUNDTON_MAX * frames) {
    throw unbrauchbar('keine_tonhoehe', 'no single note found: nothing sounds at the pitch the wave repeats at, so this is a chord or a note without its lowest partial; pick a single held note');
  }
  return aus;
}

export type WavetableEintrag = { schema: 1; id: string; name: string; quelle: { art: string; ref: string }; ausschnitt?: [number, number];
  frames: number; hz: number; note: number; erstellt: string };

const metaDatei = (id: string, o: Ordner): string => path.join(o.ordner ?? samplerOrdner(), 'wavetables', `${id}.json`);
export function liesWavetable(id: string, o: Ordner = {}): WavetableEintrag | null {
  try {
    const m = JSON.parse(fs.readFileSync(metaDatei(id, o), 'utf8')) as WavetableEintrag;
    return m !== null && typeof m === 'object' && m.schema === 1 && m.id === id && typeof m.name === 'string' ? m : null;
  } catch { return null; }
}

const VORLAGE = path.join(REPO, 'djk', 'instruments', 'modular_dsp');
type Knoten = { id: string; art: string; tabelle?: number; spektren?: number[][]; vorgabe?: number };
type Control = { id: string; label?: string; text?: string; default?: number };

/** Graph and panel of the sound `id`: the factory wavetable graph with the frames of the recording in place of its table. */
function geraet(id: string, name: string, spektren: number[][]): { graph: string; panel: string } {
  const g = JSON.parse(fs.readFileSync(path.join(VORLAGE, 'demos', 'wavetable-chor.json'), 'utf8')) as { name: string; regler_namen: Record<string, string>; knoten: Knoten[] };
  const p = JSON.parse(fs.readFileSync(path.join(VORLAGE, 'paneele', 'wavetable-chor.json'), 'utf8')) as { geraet: { graph: string }; title: string; sections: { controls: Control[] }[] };
  g.name = id;
  g.regler_namen['1'] = 'Position';
  g.regler_namen['2'] = 'Motion';
  const vorgabe: Record<string, number> = { k_vokal: 0.5, k_bewegung: 0.6, k_det: 0.25, k_att: 0.2 };   // knob positions 0..1
  for (const k of g.knoten) {
    if (k.id === 'osz') { delete k.tabelle; k.spektren = spektren; }
    if (vorgabe[k.id] !== undefined) k.vorgabe = vorgabe[k.id];
  }
  p.geraet.graph = id;
  p.title = `Wavetable · ${name}`.slice(0, 40).trim();
  const neu: Record<string, Partial<Control>> = {
    vowel: { id: 'position', label: 'Position', default: 0.5 }, motion: { default: 0.6 }, detune: { default: 0.25 }, attack: { default: 0.2 },
    lf: { label: 'Position motion' }, t1: { text: 'Table: the recording, position = time in it' },
  };
  for (const s of p.sections) for (const c of s.controls) Object.assign(c, neu[c.id]);
  return { graph: `${JSON.stringify(g)}\n`, panel: `${JSON.stringify(p, null, 1)}\n` };
}

/** Writes graph, panel and the record of the sound, all of them or none. `mono` is the recording at 48 kHz. */
export function legeWavetable(a: { mono: Float32Array; name: string; quelle: { art: string; ref: string }; ausschnitt?: [number, number] }, o: Ordner = {}): WavetableEintrag {
  const analyse = analysiere(a.mono);
  const bk = o.bk ?? graphenOrdner(), name = a.name.trim().slice(0, NAME_MAX).trim() || 'sound';
  let id = '';
  do id = `wt-${slug(name)}-${crypto.randomBytes(2).toString('hex')}`; while (fs.existsSync(path.join(bk, `${id}.json`)));
  const hz = [...analyse.hz].sort((x, y) => x - y)[analyse.hz.length >> 1];
  const eintrag: WavetableEintrag = { schema: 1, id, name, quelle: a.quelle, ...(a.ausschnitt ? { ausschnitt: a.ausschnitt } : {}),
    frames: analyse.spektren.length, hz: Math.round(hz * 100) / 100, note: Math.round(69 + 12 * Math.log2(hz / 440)), erstellt: new Date().toISOString() };
  const { graph, panel } = geraet(id, name, analyse.spektren);
  try {
    schreibeBkAtomar(path.join(bk, 'panels', `${id}.json`), panel);
    schreibeBkAtomar(path.join(bk, `${id}.json`), graph);
    schreibeBkAtomar(metaDatei(id, o), `${JSON.stringify(eintrag, null, 1)}\n`);
  } catch (e) { loescheWavetable(id, o); throw e; }
  return eintrag;
}

/** Removes the files of a sound that was just made (the project refused the track for it). */
export function loescheWavetable(id: string, o: Ordner = {}): void {
  const bk = o.bk ?? graphenOrdner();
  for (const f of [path.join(bk, `${id}.json`), path.join(bk, 'panels', `${id}.json`), metaDatei(id, o)]) fs.rmSync(f, { force: true });
}
