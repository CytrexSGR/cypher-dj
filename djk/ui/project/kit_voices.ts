// Tune a drum kit to a key: from a kit and a tonic (pitch class 0..11, 0 = C) write a tuned copy `<kit>-<note>` (techno -> techno-a, techno-cs) in the
// kit folder. Every TONAL sound (kick, toms, sub, tonal percussion) gets `halbton` += the smallest shift (at most +-3 semitones, tonic preferred, else the
// fifth) that puts its f0 on the tonic or the fifth (any octave); noise sounds (hats, snare, clap, cymbals, rim, shaker, kick click) stay as they are.
// The copy is a new kit folder (kit schema 2); the source is never touched. It carries the marker `gestimmt` in kit.json: an existing kit of that name is
// replaced only when it has the marker (it was made here), otherwise the call is refused kit_vorhanden. A kit name allows only a-z, 0-9, _ and -, so the
// plan's `techno@a` is spelled `techno-a`. The f0 comes from kit_f0.ts (cached per sample sha).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { KIT_NAME } from './model.ts';
import { KitFehler, kitInhaltHash, kitSchemaVon, kitsOrdnerVon, pruefeKitOrdner, type VerwaltungsOpt } from './kit_storage.ts';
import { friereEin } from './kit_rendition.ts';
import { inReihe } from './kit_reihe.ts';
import { F0_KICK, F0_KLAR, F0_TOM, f0Verschoben, midiVonHz, schaetzeF0Gemerkt, type F0Bereich } from './kit_f0.ts';
import { kitSchreibGrund } from '../sampler/bk_schutz.ts';

export const KIT_STIMMEN_RATE = 48000;
export const STIMMEN_MAX_SCHRITT = 3;
export const NOTEN_NAMEN = ['c', 'cs', 'd', 'ds', 'e', 'f', 'fs', 'g', 'gs', 'a', 'as', 'b'] as const;

export type Gruppe = { art: 'ton' | 'laerm'; bereich: F0Bereich; klar: number };
const LAERM = new Set(['hh', 'oh', 'sd', 'cp', 'cr', 'rd', 'rim', 'sh', 'kick_click']);
const TON = new Map<string, { bereich: F0Bereich; klar: number }>([
  ['bd', { bereich: F0_KICK, klar: F0_KLAR }], ['kick_sub', { bereich: F0_KICK, klar: F0_KLAR }],
  ['lt', { bereich: F0_TOM, klar: F0_KLAR }], ['mt', { bereich: F0_TOM, klar: F0_KLAR }], ['ht', { bereich: F0_TOM, klar: F0_KLAR }],
]);
/** The tonal class of a sound by its name (`bd:0`, `lt:3`, `perc:1`): null = never tuned. Percussion and anything named sub/boom/tom needs a clearer f0. */
export function klangGruppe(name: string): { bereich: F0Bereich; klar: number } | null {
  const k = name.split(':')[0].toLowerCase();
  if (LAERM.has(k)) return null;
  const t = TON.get(k);
  if (t) return t;
  if (k === 'perc' || /sub|boom|tom/.test(k)) return { bereich: F0_TOM, klar: 0.8 };
  return null;
}

/** The shift in semitones (float) that puts a sound at midi pitch `m` on the tonic or the fifth, or null when none is within +-3. Tonic costs 1 less. */
export function stimmSchritt(m: number, tonika: number): { schritt: number; ziel: 'tonika' | 'quinte' } | null {
  const naechste = (pc: number): number => { const n = Math.round((m - pc) / 12) * 12 + pc; return n - m; };   // nearest note of that pitch class, as an offset
  const kand: { schritt: number; ziel: 'tonika' | 'quinte'; kosten: number }[] = [];
  for (const [ziel, pc, zuschlag] of [['tonika', tonika, 0], ['quinte', (tonika + 7) % 12, 1]] as const) {
    const s = naechste(pc);
    if (Math.abs(s) <= STIMMEN_MAX_SCHRITT + 1e-9) kand.push({ schritt: s, ziel, kosten: Math.abs(s) + zuschlag });
  }
  if (kand.length === 0) return null;
  kand.sort((a, b) => a.kosten - b.kosten);
  return { schritt: kand[0].schritt, ziel: kand[0].ziel };
}

export const STIMMEN_MAX_ITER = 6;
export const STIMMEN_TOL_HALBTON = 0.05;   // 5 cents: the iteration stops under this
export const STIMMEN_ANNAHME_HALBTON = 0.15;   // an unconverged result within 15 cents still counts

/** The total shift `halbton` that puts the render's body window on the note `zielMidi` (the pitch in the window is r * f0(original, window * r), r = 2^(h/12),
 * so a gliding kick does not move one-to-one with the shift). Fixed point: h += 12 log2(target / pitch(h)), at most 6 steps, from `start`. */
export function loeseStimmung(pitch: (h: number) => number | null, zielMidi: number, start: number): { halbton: number; fehler: number } | null {
  let h = start;
  for (let i = 0; i <= STIMMEN_MAX_ITER; i++) {
    const m = pitch(h);
    if (m === null) return null;
    const fehler = zielMidi - m;
    if (Math.abs(fehler) < STIMMEN_TOL_HALBTON || i === STIMMEN_MAX_ITER) return { halbton: h, fehler };
    h += fehler;
  }
  return null;
}

/** A tonic as pitch class: an integer 0..11, or a note name (a, c#, cs, bb, case free). null when it is neither. */
export function tonikaVon(v: unknown): number | null {
  if (typeof v === 'number') return Number.isInteger(v) && v >= 0 && v <= 11 ? v : null;
  if (typeof v !== 'string') return null;
  const m = /^([a-g])([#sb]?)$/i.exec(v.trim());
  if (!m) return null;
  const basis: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
  return (basis[m[1].toLowerCase()] + (m[2] === '' ? 0 : m[2] === 'b' ? -1 : 1) + 12) % 12;
}

export type StimmZeile = {
  note: number; name: string; f0: number | null; ziel: 'tonika' | 'quinte' | null; schritt: number; halbton: number | null; grund?: string;
};
export type StimmErgebnis = { name: string; von: string; tonika: number; neu: boolean; ueberschrieben: boolean; gestimmt: number; klaenge: StimmZeile[] };
type KitJson = { schema: number; name?: string; gestimmt?: { von?: string; tonika?: number; version?: number }; klaenge: Record<string, unknown>[] };

const gerundet = (x: number): number => Math.round(x * 100) / 100;
const zufall = (): string => crypto.randomBytes(5).toString('hex');

/** The name of the tuned copy: `<base>-<note>`, the base cut so that the whole stays within 32 characters. */
export function stimmName(basis: string, tonika: number): string {
  const suffix = NOTEN_NAMEN[tonika];
  return `${basis.slice(0, 32 - 1 - suffix.length).replace(/[-_]+$/, '')}-${suffix}`;
}

export type KlangStimmung = { f0: number | null; ziel: 'tonika' | 'quinte' | null; halbton: number; grund?: string };

/** The tuning of ONE sound of a tonal class: the total `halbton` (given the shift `hat` it already carries) that puts it on the tonic or the fifth of `tonika`
 * within +-3 semitones, rounded to 0.01. `ziel` null = it stays as it is, `grund` says why (`halbton` is then `hat`).
 * Used by the kit tuner and by the rack tool. */
export function stimmeKlang(daten: Float32Array, g: { bereich: F0Bereich; klar: number }, tonika: number, hat: number): KlangStimmung {
  const f = schaetzeF0Gemerkt(daten, KIT_STIMMEN_RATE, g.bereich);
  if (f.f0 === null || f.konfidenz < g.klar) return { f0: f.f0, ziel: null, halbton: hat, grund: 'no clear pitch' };
  const f0 = Math.round(f.f0 * 10) / 10;
  const pitch = (h: number): number | null => {
    const e = f0Verschoben(daten, KIT_STIMMEN_RATE, g.bereich, h);
    return e.f0 === null || e.konfidenz < g.klar ? null : midiVonHz(e.f0);
  };
  const m0 = pitch(hat);
  const s = m0 === null ? null : stimmSchritt(m0, tonika);   // the first guess: the pitch it sounds at today, with the shift it already carries
  if (!s || m0 === null) return { f0, ziel: null, halbton: hat, grund: 'no tonic or fifth within 3 semitones' };
  // the target is decided by the converged shift: both notes (tonic, fifth) are solved, the cheaper one within +-3 semitones of today's shift wins
  let best: { halbton: number; ziel: 'tonika' | 'quinte'; kosten: number } | null = null;
  for (const [ziel, pc, zuschlag] of [['tonika', tonika, 0], ['quinte', (tonika + 7) % 12, 1]] as const) {
    const zielMidi = m0 + (Math.round((m0 - pc) / 12) * 12 + pc - m0);
    const l = loeseStimmung(pitch, zielMidi, hat + (zielMidi - m0));
    if (!l || Math.abs(l.fehler) > STIMMEN_ANNAHME_HALBTON || Math.abs(l.halbton - hat) > STIMMEN_MAX_SCHRITT + 1e-9) continue;
    const kosten = Math.abs(l.halbton - hat) + zuschlag;
    if (!best || kosten < best.kosten) best = { halbton: l.halbton, ziel, kosten };
  }
  if (!best) return { f0, ziel: null, halbton: hat, grund: 'no tonic or fifth within 3 semitones' };
  return { f0, ziel: best.ziel, halbton: Math.max(-48, Math.min(48, gerundet(best.halbton))) };
}

/** Puts the new tuning in place of an earlier one, which may carry pad edits: saved projects that name it get it frozen as it is (as before every
 * other edit in place), and the old folder with its history goes to the kit bin. The same sounds again change nothing. */
async function ersetzeKit(name: string, stage: string, wurzel: string, o: VerwaltungsOpt): Promise<void> {
  const ordner = path.join(wurzel, name);
  if (await kitInhaltHash(ordner) === await kitInhaltHash(stage)) return;
  await friereEin(name, { ordner, wurzel }, o);
  const korb = path.join(wurzel, '.papierkorb');
  const alt = path.join(korb, `${name}-${new Date().toISOString().replace(/[:.]/g, '-')}-${zufall()}`);
  fs.mkdirSync(korb, { recursive: true });
  fs.renameSync(ordner, alt);
  try { fs.renameSync(stage, ordner); } catch (e) { fs.renameSync(alt, ordner); throw e; }
}

export async function stimmeKit(kit: string, tonartWert: unknown, o: VerwaltungsOpt = {}): Promise<StimmErgebnis> {
  if (typeof kit !== 'string' || !KIT_NAME.test(kit)) throw new KitFehler(400, 'kit_name_ungueltig');
  const tonika = tonikaVon(tonartWert);
  if (tonika === null) throw new KitFehler(400, 'argument_ungueltig', 'tonart must be a note name (a, cs, bb ...) or a pitch class 0..11');
  const wurzel = kitsOrdnerVon(o);
  const quelle = path.join(wurzel, kit);
  let j: KitJson;
  try { j = JSON.parse(fs.readFileSync(path.join(quelle, 'kit.json'), 'utf8')) as KitJson; } catch { throw new KitFehler(404, 'kit_unbekannt'); }
  if (!Array.isArray(j.klaenge)) throw new KitFehler(404, 'kit_unbekannt');
  { const g = kitSchreibGrund(wurzel); if (g !== null) throw new KitFehler(409, 'kit_ordner_fehlt', g); }
  const basis = j.gestimmt?.von && KIT_NAME.test(j.gestimmt.von) ? j.gestimmt.von : kit;
  const ziel = stimmName(basis, tonika);
  if (!KIT_NAME.test(ziel)) throw new KitFehler(400, 'kit_name_ungueltig');
  const zielOrdner = path.join(wurzel, ziel);
  let ueberschrieben = false;
  if (fs.existsSync(zielOrdner)) {
    let alt: KitJson | null = null;
    try { alt = JSON.parse(fs.readFileSync(path.join(zielOrdner, 'kit.json'), 'utf8')) as KitJson; } catch { /* not ours */ }
    if (!alt || typeof alt.gestimmt !== 'object' || alt.gestimmt === null) throw new KitFehler(409, 'kit_vorhanden');
    ueberschrieben = true;
  }

  const zeilen: StimmZeile[] = [];
  const neueKlaenge = j.klaenge.map((k) => ({ ...k }));
  for (const k of neueKlaenge) {
    const name = typeof k.name === 'string' ? k.name : String(k.datei ?? '');
    const z: StimmZeile = { note: k.note as number, name, f0: null, ziel: null, schritt: 0, halbton: typeof k.halbton === 'number' ? k.halbton : null };
    const g = klangGruppe(name);
    if (!g) { z.grund = 'noise or not a tonal sound'; zeilen.push(z); continue; }
    const datei = typeof k.datei === 'string' ? k.datei : '';
    if (!/^[A-Za-z0-9._-]+$/.test(datei)) throw new KitFehler(400, 'argument_ungueltig', `sound ${name} has an unusable file name`);
    const b = fs.readFileSync(path.join(quelle, datei));
    const daten = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength - (b.byteLength % 4)));
    const r = stimmeKlang(daten, g, tonika, typeof k.halbton === 'number' ? k.halbton : 0);
    z.f0 = r.f0;
    if (r.ziel === null) { z.grund = r.grund; zeilen.push(z); continue; }
    z.ziel = r.ziel; z.schritt = gerundet(r.halbton - (typeof k.halbton === 'number' ? k.halbton : 0)); z.halbton = r.halbton;
    if (r.halbton !== 0 || typeof k.halbton === 'number') k.halbton = r.halbton;
    zeilen.push(z);
  }
  const gestimmt = zeilen.filter((z) => z.ziel !== null).length;

  const ausJ: KitJson = { ...j, name: ziel, gestimmt: { von: basis, tonika, version: 1 }, klaenge: neueKlaenge };
  ausJ.schema = kitSchemaVon(ausJ);
  const stage = path.join(wurzel, `.einspielen-stimmen-${zufall()}`);
  try {
    fs.mkdirSync(stage);
    for (const k of neueKlaenge) fs.copyFileSync(path.join(quelle, k.datei as string), path.join(stage, k.datei as string), fs.constants.COPYFILE_FICLONE);
    fs.writeFileSync(path.join(stage, 'kit.json'), JSON.stringify(ausJ, null, 1) + '\n');
    const p = await pruefeKitOrdner(stage);
    if (!p.ok) throw new KitFehler(400, p.grund, p.text);
    if (ueberschrieben) await inReihe(zielOrdner, () => ersetzeKit(ziel, stage, wurzel, o));
    else fs.renameSync(stage, zielOrdner);
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
  return { name: ziel, von: basis, tonika, neu: !ueberschrieben, ueberschrieben, gestimmt, klaenge: zeilen };
}
