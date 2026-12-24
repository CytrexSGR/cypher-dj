// BREED for Surge presets (DECISIONS.md D31): the parents are the kept presets of the device `surge`, the program is
// hosts/carla/surge_breed.py (Surge XT as CLAP, no sound server). It crosses whole blocks of two parents, measures parents, known
// sounds and children on one note, and writes each child it keeps as a levelled state; here each of those becomes a draft of the
// listening bench with exactly that state. zucht.ts decides who is a parent and holds the one-run lock.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { festerPfad } from '../paths.ts';
import { PresetFehler, type Preset } from './model.ts';
import { TONROLLEN, type TonRolle } from './hoerbank_phrasen.ts';
import { LOOPS_DATEI, surgePhrase, SURGE_SPITZE_DBFS, SURGE_ZIEL_LUFS } from './surge_render.ts';
import { zustandPfad } from './surge_state.ts';
import type { EntwurfAufnahme, EntwurfEingabe, EntwurfLager } from './hoerbank_entwuerfe.ts';
import type { PresetSpeicher } from './store.ts';
import type { LoopsDatei } from './prelisten_source.ts';

export const SURGE_TITLE = 'Surge XT';   // the name of the instrument in the BREED control; its graph name is the device `surge`
const TIMEOUT_MS = 58_000;               // the program stops on its own before this: a run is over within a minute
const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'hosts', 'carla', 'surge_breed.py');
const USE: Record<TonRolle, string> = { bass: 'drop', lead: 'drop', pad: 'breakdown', keys: 'breakdown', pluck: 'build' };

export interface SurgeBreedOrder {
  parents: { path: string; role: string }[]; known: string[]; out: string; count: number; seed: number; threads: number;
  phrases: Record<string, { bpm: number; beats: number; noten: [number, number, number, number][]; halte: number }>;
  target_lufs: number; ceiling_dbfs: number; cache: string;
}
/** a, b, near: indexes into the order's parents */
export interface SurgeChild { file: string; a: number; b: number; near: number; role: string; sub: string; word: string; distance: number; volume: number; lufs: number; peak_db: number }
/** Why fewer children came than were asked for: the time budget was used up, or no cross was left that gives a new sound. */
export type SurgeShort = 'time' | 'nothing_new';
export interface SurgeBreedResult { children: SurgeChild[]; tried: number; clean: number; min_distance: number; short?: SurgeShort }
/** home: a private folder Surge may write its user data into (never the user's home) */
export type SurgeBreeder = (order: SurgeBreedOrder, home: string) => Promise<SurgeBreedResult>;

export const surgeBreeder: SurgeBreeder = (order, home) => new Promise((ok, no) => {
  const job = { ...order, clap: festerPfad('surge_clap'), data: path.dirname(festerPfad('surge_werk')), home };
  // its own process group: the program runs Surge in several processes, and all of them go when the time is up
  const k = spawn('nice', ['-n', '19', 'python3', SCRIPT], { stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  let out = '', err = '';
  const fail = (grund: string, text: string): void => no(new PresetFehler(503, grund, text));
  const clock = setTimeout(() => { try { process.kill(-(k.pid as number), 'SIGKILL'); } catch { /* gone */ } }, TIMEOUT_MS);
  k.stdout.on('data', (b: Buffer) => { if (out.length < 262144) out += b.toString(); });
  k.stderr.on('data', (b: Buffer) => { err = (err + b.toString()).slice(-2000); });
  k.on('error', (e) => { clearTimeout(clock); fail('render_fehlgeschlagen', e.message); });
  k.on('close', (code) => {
    clearTimeout(clock);
    let r: SurgeBreedResult & { ok?: boolean; grund?: string; text?: string };
    try { r = JSON.parse(out.trim().split('\n').pop() as string); } catch { return fail('render_fehlgeschlagen', `the breeder ended with ${code ?? 'a signal'}: ${err.trim().slice(-300)}`); }
    if (r.ok) ok(r); else fail(String(r.grund), String(r.text));
  });
  k.stdin.on('error', () => { /* the process is gone: close reports it */ });
  k.stdin.end(JSON.stringify(job));
});

export interface SurgeBreedRun { speicher: PresetSpeicher; lager: EntwurfLager; run: SurgeBreeder; threads: number; loopsDatei?: string }

// a state that can be read and matches its hash, as a path for the program; a damaged one is neither a parent nor a sound
function stateFile(speicher: PresetSpeicher, origin: 'werk' | 'nutzer', p: Preset): string | null {
  try { speicher.zustandVon(origin, p); } catch { return null; }
  return zustandPfad(origin === 'werk' ? speicher.werk : speicher.nutzer, (p.zustand as { sha256: string }).sha256);
}

const mostFrequent = (words: string[]): string | undefined =>
  [...words].sort((a, b) => words.filter((w) => w === b).length - words.filter((w) => w === a).length)[0];

/** One run: `known` are the Surge sounds that are no parents (of the library; the drafts are added here). */
export async function breedSurge(o: SurgeBreedRun, parents: { origin: 'werk' | 'nutzer'; preset: Preset }[], known: { origin: 'werk' | 'nutzer'; preset: Preset }[],
  d: { count: number; seed: number; name: (a: string, b: string) => string }): Promise<{ eltern: number; probiert: number; sauber: number; entwuerfe: EntwurfAufnahme; short?: SurgeShort }> {
  const ready = parents.flatMap((x) => { const file = stateFile(o.speicher, x.origin, x.preset); return file ? [{ file, preset: x.preset }] : []; });
  const drafts = o.lager.liste().filter((e) => e.fehler === undefined && e.geraet === 'surge')
    .flatMap((e) => { try { return [o.lager.speicher.lies('nutzer', e.geraet, e.slug) as Preset]; } catch { return []; } });
  const knownFiles = [...known.map((x) => stateFile(o.speicher, x.origin, x.preset)), ...drafts.map((p) => stateFile(o.lager.speicher, 'nutzer', p))].filter((f) => f !== null) as string[];
  const genre = mostFrequent(ready.flatMap((x) => (x.preset.beschreibung.genre as string[] | undefined)?.slice(0, 1) ?? []));
  let loops: LoopsDatei | null = null;
  const phrases = Object.fromEntries(TONROLLEN.map((role) => {
    const p = surgePhrase({ geraet: 'surge', geraet_typ: 'instrument', beschreibung: { art: role, genre: genre ? [genre] : [] } } as unknown as Preset,
      () => (loops ??= JSON.parse(fs.readFileSync(o.loopsDatei ?? LOOPS_DATEI, 'utf8')) as LoopsDatei));
    return [role, { bpm: p.phrase.bpm, beats: p.phrase.beats, noten: p.noten, halte: p.halte }];
  }));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-surge-breed-'));
  try {
    const r = await o.run({ parents: ready.map((x) => ({ path: x.file, role: String(x.preset.beschreibung.art ?? '') })), known: knownFiles,
      out: path.join(work, 'children'), count: d.count, seed: d.seed, threads: o.threads, phrases, target_lufs: SURGE_ZIEL_LUFS, ceiling_dbfs: SURGE_SPITZE_DBFS,
      cache: path.join(o.speicher.nutzer, '.surge-measures') }, path.join(work, 'home'));
    const taken = new Set([...ready.map((x) => x.preset), ...known.map((x) => x.preset), ...drafts].map((p) => p.name.toLowerCase()));
    const inputs: EntwurfEingabe[] = r.children.map((c) => {
      const x = ready[c.a].preset, y = ready[c.b].preset, near = ready[c.near].preset.beschreibung;
      const base = d.name(x.name, y.name);
      let name = base;
      for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} ${i}`;
      taken.add(name.toLowerCase());
      return { name, geraet: 'surge', datei: c.file, tags: ['surge', 'bred'], notiz: '',
        beschreibung: { art: c.role, unterart: c.sub, charakter: [c.word], genre: genre ? [genre] : [], einsatz: [USE[c.role as TonRolle] ?? 'drop'],
          energie: near.energie ?? 3, text: `Bred from ${x.name} and ${y.name}.` } };
    });
    const entwuerfe = inputs.length ? await o.lager.nimm(inputs, { levelled: true }) : { angelegt: [], doppelt: [], abgelehnt: [] };
    return { eltern: ready.length, probiert: r.tried, sauber: r.clean, entwuerfe, ...(r.short ? { short: r.short } : {}) };
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}
