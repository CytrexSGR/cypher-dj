// The offline Surge renderer of the Surge presets (D30): spawns hosts/carla/surge_render.py (Surge XT as CLAP, no sound server) for one job.
//   render  the phrase of a preset as a loop, exactly its state
//   level   write the loudness into the state: SURGE_ZIEL_LUFS in the phrase, no sample above SURGE_SPITZE_DBFS in the phrase or under
//           stress (a held note, single notes over the keyboard, a chord)
//   measure loudness and highest sample of a state, the same way, without changing it
// The listening bench plays every Surge preview SURGE_BANK_HEBUNG_DB above its state (the difference to the bench's common loudness):
// one constant for all of them, so their levels among each other are the ones the studio will play. The peak ceiling leaves room for it.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { festerPfad } from '../paths.ts';
import { ZIEL_LUFS } from './hoerbank_loudness.ts';
import { genreVon, hoerbankPhrase, istTonRolle } from './hoerbank_phrasen.ts';
import { phraseFuer, rolleVon, type LoopsDatei, type Phrase } from './prelisten_source.ts';
import type { Preset } from './model.ts';

export const SURGE_ZIEL_LUFS = -21.4;       // the level the other instruments' presets are bred to (lautheit.json ziel_lufs)
export const SURGE_SPITZE_DBFS = -4.4;      // -1 dBFS after the lift of the bench
export const SURGE_BANK_HEBUNG_DB = ZIEL_LUFS - SURGE_ZIEL_LUFS;
const FRIST_MS = 90_000;
const SKRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'hosts', 'carla', 'surge_render.py');
export const LOOPS_DATEI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'starter', 'loops.json');

export interface SurgeAuftrag {
  cmd: 'render' | 'level' | 'measure'; fxp: string; out: string; bpm: number; beats: number; noten: [number, number, number, number][];
  halte: number; loops?: number; name?: string; ziel_lufs?: number; spitze_dbfs?: number;
}
/** ok false: grund and text say why; ok true: what the command reports (one shape, the ui typechecks without strictNullChecks) */
export interface SurgeAntwort { ok: boolean; grund?: string; text?: string; frames?: number; peak_db?: number; volume?: number; volume_vorher?: number; lufs?: number | null; spitze_db?: number }
/** home: a private folder Surge may write its user data into (never the user's home) */
export type SurgeRenderer = (auftrag: SurgeAuftrag, home: string) => Promise<SurgeAntwort>;

/** The phrase a Surge preset is heard and levelled with: the bench phrase of its genre and role, the starter phrase for drums, percussion and fx. */
export function surgePhrase(preset: Preset, loops: () => LoopsDatei): { phrase: Phrase; genre?: string; halte: number; noten: [number, number, number, number][] } {
  const rolle = rolleVon(preset) ?? 'keys';
  const genre = istTonRolle(rolle) ? genreVon(preset) : undefined;
  const phrase = istTonRolle(rolle) ? hoerbankPhrase(genre as string, rolle) : phraseFuer(rolle, loops());
  return { phrase, ...(genre ? { genre } : {}), halte: rolle === 'bass' ? 36 : 48, noten: phrase.noten.map((n) => [n.beat, n.ton, n.laenge_beats, n.vel]) };
}

/** Changes when the plugin or the renderer changes: part of the preview cache key. */
export function surgeStand(): string {
  return [festerPfad('surge_clap'), SKRIPT, path.join(path.dirname(SKRIPT), 'surge_clap.py')]
    .map((d) => { try { const s = fs.statSync(d); return `${s.size}-${Math.floor(s.mtimeMs)}`; } catch { return 'none'; } }).join('/');
}

export const surgeRenderer: SurgeRenderer = (auftrag, home) => new Promise((ok) => {
  const nein = (text: string): void => ok({ ok: false, grund: 'render_fehlgeschlagen', text });
  const job = { ...auftrag, clap: festerPfad('surge_clap'), daten: path.dirname(festerPfad('surge_werk')), home };
  const k = spawn('nice', ['-n', '19', 'python3', SKRIPT], { stdio: ['pipe', 'pipe', 'pipe'] });
  let aus = '', err = '';
  const uhr = setTimeout(() => k.kill('SIGKILL'), FRIST_MS);
  k.stdout.on('data', (b: Buffer) => { if (aus.length < 65536) aus += b.toString(); });
  k.stderr.on('data', (b: Buffer) => { err = (err + b.toString()).slice(-2000); });
  k.on('error', (e) => { clearTimeout(uhr); nein(e.message); });
  k.on('close', (code) => {
    clearTimeout(uhr);
    try { ok(JSON.parse(aus.trim().split('\n').pop() as string) as SurgeAntwort); } catch { nein(`the renderer ended with ${code ?? 'a signal'}: ${err.trim().slice(-300)}`); }
  });
  k.stdin.on('error', () => { /* the process is gone: close reports it */ });
  k.stdin.end(JSON.stringify(job));
});
