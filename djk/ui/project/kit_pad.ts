// Edit one pad of a kit: cut the start and/or the tail, fade the end out, change the gain. The result is a NEW .f32 file plus a kit.json that names it
// (frames follow); the old file goes into the kit bin. The kit is edited in place; a version a saved project names is frozen first (kit_rendition.ts) and the
// edit is one step of the undo stack of the kit (kit_history.ts).
// Sounds are raw stereo float32 at 48 kHz, exactly what the core reads (djk/core/src/kit.cpp lade_kit).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { schreibeAtomar } from '../atomar.ts';
import { KIT_NAME } from './model.ts';
import { KitFehler, braucheFreienPlatz, kitsOrdnerVon, type VerwaltungsOpt } from './kit_storage.ts';
import { brauchtKeineFassung, friereEin } from './kit_rendition.ts';
import { merkeSchritt, parkeDatei, verwirfLetzten } from './kit_history.ts';
import { inReihe } from './kit_reihe.ts';
import { leseKit } from '../areas/proj/kits.ts';
import { kitSchreibGrund } from '../sampler/bk_schutz.ts';

export const KIT_PAD_RATE = 48000;
export type PadEdit = { name: string; pad: number; start_ms?: number; ende_ms?: number; ausblenden_ms?: number; gain_db?: number };
export type PadErgebnis = { name: string; kopie: false; fassung: string | null; pad: number; frames: number; datei: string; papierkorb: string };

const bad = (text: string): KitFehler => new KitFehler(400, 'argument_ungueltig', text);
const zahl = (v: unknown, feld: string, min: number, max: number): number | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw bad(`${feld} must be a number from ${min} to ${max}`);
  return v;
};

function finde(name: string, o: VerwaltungsOpt): { ordner: string; wurzel: string } {
  const wurzeln = { global: kitsOrdnerVon(o), projekt: o.projektOrdner ? path.join(o.projektOrdner, 'kits') : null };
  const erst = o.quelle ?? 'global', zweit = erst === 'global' ? 'projekt' : 'global';
  for (const q of o.quelle ? [erst] : [erst, zweit]) {
    const w = wurzeln[q];
    if (w !== null && leseKit(path.join(w, name)) !== null) return { ordner: path.join(w, name), wurzel: w };
  }
  if (o.quelle === 'projekt' && !o.projektOrdner) throw new KitFehler(409, 'kein_projekt');
  throw new KitFehler(404, 'kit_unbekannt');
}

/** Pure edit of an interleaved stereo float32 buffer. start/ende are frames (ende exclusive); the fade is linear and ends exactly at 0. */
export function schneidePad(roh: Float32Array, e: { startFrame: number; endeFrame: number; ausblendFrames: number; gain: number }): Float32Array {
  const frames = roh.length >> 1;
  const von = Math.max(0, Math.min(frames, e.startFrame)), bis = Math.max(0, Math.min(frames, e.endeFrame));
  if (bis <= von) throw bad('the cut leaves no sound: start_ms must be before ende_ms and inside the sound');
  const n = bis - von;
  if (e.ausblendFrames > n) throw bad('ausblenden_ms is longer than the sound that is left');
  const aus = roh.slice(von * 2, bis * 2);
  if (e.gain !== 1) for (let i = 0; i < aus.length; i++) aus[i] *= e.gain;
  const f = e.ausblendFrames;
  if (f > 0) for (let i = 0; i < f; i++) {
    const g = f === 1 ? 0 : (f - 1 - i) / f;   // last frame 0
    aus[(n - f + i) * 2] *= g; aus[(n - f + i) * 2 + 1] *= g;
  }
  for (let i = 0; i < aus.length; i++) if (!Number.isFinite(aus[i])) throw bad('the result holds NaN or infinity (gain_db too high)');
  return aus;
}

/** 8E-4d: after a destructive trim the sound's window (schema 2 start/ende, frames of the OLD file) is moved by the cut-off start and clamped to the new
 *  frames; a bound that falls outside is dropped, a window that would be shorter than 4 frames is dropped as a whole. Every other key stays. */
export function klemmeFenster(kl: Record<string, unknown>, abgeschnitten: number, frames: number): void {
  const hat = (k: string): boolean => typeof kl[k] === 'number';
  if (!hat('start') && !hat('ende')) return;
  let start = hat('start') ? (kl.start as number) - abgeschnitten : 0, ende = hat('ende') ? (kl.ende as number) - abgeschnitten : frames;
  if (start <= 0) start = 0;
  if (ende >= frames) ende = frames;
  delete kl.start; delete kl.ende;
  if (ende - start < 4) return;
  if (start > 0) kl.start = start;
  if (ende < frames) kl.ende = ende;
}

export async function bearbeitePad(d: PadEdit, o: VerwaltungsOpt): Promise<PadErgebnis> {
  if (typeof d.name !== 'string' || !KIT_NAME.test(d.name)) throw new KitFehler(400, 'kit_name_ungueltig');
  if (!Number.isInteger(d.pad) || d.pad < 0 || d.pad > 127) throw bad('pad must be a note number from 0 to 127');
  const start = zahl(d.start_ms, 'start_ms', 0, 600_000), ende = zahl(d.ende_ms, 'ende_ms', 0, 600_000);
  const aus = zahl(d.ausblenden_ms, 'ausblenden_ms', 0, 600_000), gainDb = zahl(d.gain_db, 'gain_db', -96, 24);
  if (start === undefined && ende === undefined && aus === undefined && gainDb === undefined) {
    throw bad('give at least one of start_ms, ende_ms, ausblenden_ms, gain_db');
  }
  const fund = finde(d.name, o);
  return inReihe(fund.ordner, () => schneideImKit(d, o, fund, { start, ende, aus, gainDb }));
}

type Schnitt = { start: number | undefined; ende: number | undefined; aus: number | undefined; gainDb: number | undefined };

type Fund = { ordner: string; wurzel: string };

async function schneideImKit(d: PadEdit, o: VerwaltungsOpt, fund: Fund, { start, ende, aus, gainDb }: Schnitt): Promise<PadErgebnis> {
  { const g = kitSchreibGrund(fund.wurzel); if (g !== null) throw new KitFehler(409, 'kit_ordner_fehlt', g); }
  const klang0 = (JSON.parse(fs.readFileSync(path.join(fund.ordner, 'kit.json'), 'utf8')) as { klaenge?: { note: number }[] }).klaenge ?? [];
  if (!klang0.some((k) => k.note === d.pad)) throw new KitFehler(404, 'pad_unbekannt');

  brauchtKeineFassung(fund.ordner, d.name);
  const ziel = fund, name = d.name;
  let gemerkt = false, geschrieben = false;
  try {
    const jDatei = path.join(ziel.ordner, 'kit.json');
    const j = JSON.parse(fs.readFileSync(jDatei, 'utf8')) as { klaenge: { note: number; datei: string; frames: number }[] };
    const kl = j.klaenge.find((k) => k.note === d.pad);
    if (!kl) throw new KitFehler(404, 'pad_unbekannt');
    const buf = await fs.promises.readFile(path.join(ziel.ordner, kl.datei));
    const roh = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
    const ms = KIT_PAD_RATE / 1000;
    const neu = schneidePad(roh, {
      startFrame: Math.round((start ?? 0) * ms), endeFrame: ende === undefined ? roh.length >> 1 : Math.round(ende * ms),
      ausblendFrames: Math.round((aus ?? 0) * ms), gain: gainDb === undefined ? 1 : 10 ** (gainDb / 20),
    });
    braucheFreienPlatz(ziel.wurzel, neu.byteLength);
    const fassung = await friereEin(d.name, fund, o);   // a version a saved project names is frozen first; the edit lands on the kit itself
    merkeSchritt(ziel.ordner, [kl.datei]); gemerkt = true;
    const stamm = kl.datei.replace(/\.f32$/, '').replace(/-e[0-9a-f]{6}$/, '').slice(0, 50);
    const datei = `${stamm}-e${crypto.randomBytes(3).toString('hex')}.f32`;
    const tmp = path.join(ziel.ordner, `.${datei}.tmp`);
    try { await fs.promises.writeFile(tmp, Buffer.from(neu.buffer)); fs.renameSync(tmp, path.join(ziel.ordner, datei)); }
    catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
    const alt = kl.datei;
    kl.datei = datei; kl.frames = neu.length >> 1;
    klemmeFenster(kl as unknown as Record<string, unknown>, Math.min(roh.length >> 1, Math.round((start ?? 0) * ms)), kl.frames);
    try { schreibeAtomar(jDatei, JSON.stringify(j, null, 1), { endung: 'tmp', schema: 'zufall', mkdir: false, aufraeumen: true }); }
    catch (e) { fs.rmSync(path.join(ziel.ordner, datei), { force: true }); throw e; }
    geschrieben = true;
    const korb = parkeDatei(ziel.wurzel, name, ziel.ordner, alt);
    return { name, kopie: false, fassung, pad: d.pad, frames: neu.length >> 1, datei, papierkorb: korb };
  } catch (e) {
    if (gemerkt && !geschrieben) verwirfLetzten(ziel.ordner);
    throw e;
  }
}
