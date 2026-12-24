// MVP 2 (ADR 025, INTERFACES §4.9): Loop-Bibliothek für die Seite. Ordner je Instanz wie im Kern (main.cpp):
// Vorgabe ~/.config/cypherdj/loops, Prüfinstanz <i> /dev/shm/cypherdj-<i>/loops. Gelistet wird, was der Kern laden
// würde: Name [a-z0-9_-]{1,32} (halbe .<name>.neu-Ordner nicht), schema 1, beats 1/2/4/8/16/32 (alte Dateien: takte 1/2/4/8 als beats = 4 · takte, wie der Kern).
import fs from 'node:fs';
import path from 'node:path';
import { LOOP_BEATS_KERN } from './project/taktart_live.ts';

export interface LoopEintrag { name: string; titel?: string; beats: number; quelle: string; erstellt: string; ladbar: boolean; grund: string; still: boolean }

// A loop whose loop.f32 is digital silence (every sample below 1e-6) still loads, but plays nothing: 14 of 73 loops of the
// studio library were silent on 2026-11-22 (takes of a stream that rec does not capture). Cached by path, size and mtime,
// so a listing reads each file once; a sounding file stops at its first non-zero sample.
const stilleCache = new Map<string, { groesse: number; mtime: number; still: boolean }>();
export function istStill(datei: string): boolean {
  let st: fs.Stats;
  try { st = fs.statSync(datei); } catch { return false; }
  const c = stilleCache.get(datei);
  if (c && c.groesse === st.size && c.mtime === st.mtimeMs) return c.still;
  let still = true;
  const fd = fs.openSync(datei, 'r');
  try {
    const puffer = Buffer.alloc(1 << 20);
    let pos = 0;
    while (still) {
      const n = fs.readSync(fd, puffer, 0, puffer.length, pos);
      if (n <= 0) break;
      const f = new Float32Array(puffer.buffer, puffer.byteOffset, n >> 2);
      for (let i = 0; i < f.length; i++) if (f[i] > 1e-6 || f[i] < -1e-6) { still = false; break; }
      pos += n;
    }
  } finally { fs.closeSync(fd); }
  stilleCache.set(datei, { groesse: st.size, mtime: st.mtimeMs, still });
  return still;
}

// Warum der Kern diesen Loop ablehnen würde (loop.cpp lade_loop: bpm 128, frames = beats · 22 500, loop.f32 mit
// frames · 8 Bytes); '' = ladbar. Text englisch, er steht auf der Seite.
function loopGrund(dir: string, name: string, j: Record<string, unknown>, beats: number): string {
  if (j.bpm !== 128) return `bpm ${String(j.bpm)}, expected 128`;
  if (j.frames !== beats * 22500) return `frames ${String(j.frames)}, expected ${beats * 22500} for ${beats} beat(s)`;
  if (j.datei !== 'loop.f32') return 'datei is not loop.f32';
  let bytes = -1;
  try { bytes = fs.statSync(path.join(dir, name, 'loop.f32')).size; } catch { return 'loop.f32 is missing'; }
  if (bytes !== beats * 22500 * 8) return `loop.f32 has ${bytes} bytes, expected ${beats * 22500 * 8}`;
  return '';
}

export const LOOP_NAME = /^[a-z0-9_-]{1,32}$/;

export { loopOrdnerVorgabe } from './paths.ts';   // Plan d1-s1 Task 7: Vorgabe lebt in paths.ts

export function leseLoops(dir: string): LoopEintrag[] {
  if (!fs.existsSync(dir)) return [];
  const aus: LoopEintrag[] = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (!LOOP_NAME.test(name)) continue;
    try {
      const j = JSON.parse(fs.readFileSync(path.join(dir, name, 'loop.json'), 'utf8')) as Record<string, unknown>;
      const beats = j.beats !== undefined ? j.beats as number : [1, 2, 4, 8].includes(j.takte as number) ? 4 * (j.takte as number) : 0;
      if (j.schema !== 1 || !LOOP_BEATS_KERN.includes(beats)) continue;
      const grund = loopGrund(dir, name, j, beats);
      aus.push({ name, ...(typeof j.titel === 'string' && j.titel !== '' ? { titel: j.titel } : {}), beats, quelle: String(j.quelle ?? ''), erstellt: String(j.erstellt ?? ''), ladbar: grund === '', grund,
        still: grund === '' && istStill(path.join(dir, name, 'loop.f32')) });
    } catch { /* unlesbar: nicht in der Liste */ }
  }
  return aus;
}

// Live places task 10: one ladbar loop with what the module needs from loop.json (null = not in the library or not loadable). `datei` is loop.f32.
export interface LoopQuelle { name: string; titel?: string; beats: number;frames: number; datei: string; versatz_frames: number; quelle: string; herkunft: Record<string, unknown> | null }
export function leseLoopQuelle(dir: string, name: string): LoopQuelle | null {
  if (!LOOP_NAME.test(name)) return null;
  const e = leseLoops(dir).find((l) => l.name === name);
  if (!e || !e.ladbar) return null;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, name, 'loop.json'), 'utf8')) as Record<string, unknown>;
    const v = leseLoopVersatz(dir, name);
    const h = j.herkunft;
    return { name, ...(e.titel ? { titel: e.titel } : {}), beats: e.beats, frames: e.beats * 22500,datei: path.join(dir, name, 'loop.f32'), versatz_frames: v?.versatz ?? 0, quelle: String(j.quelle ?? ''),
      herkunft: h !== null && typeof h === 'object' && !Array.isArray(h) ? h as Record<string, unknown> : null };
  } catch { return null; }
}

// The name a person reads for a new recording (`E SEQ 4 beats`): stored beside the technical name, which stays the key. A name that is taken
// (another loop of the library or one of `taken`) gets a running number. Returns the stored title, or null when the loop is not there.
export function setzeLoopTitel(dir: string, name: string, base: string, taken: readonly string[] = []): string | null {
  if (!LOOP_NAME.test(name)) return null;
  const file = path.join(dir, name, 'loop.json');
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    const used = new Set([...taken, ...leseLoops(dir).filter((l) => l.name !== name).map((l) => l.titel ?? '')]);
    let titel = base;
    for (let n = 2; used.has(titel); n++) titel = `${base} ${n}`;
    fs.writeFileSync(`${file}.neu`, JSON.stringify({ ...j, titel }));
    fs.renameSync(`${file}.neu`, file);
    return titel;
  } catch { return null; }
}
/** The title of a take: where it was taken from and how long it is. */
export const takeTitle = (source: string, beats: number): string => `${source} ${beats} beat${beats === 1 ? '' : 's'}`;

// Plan Grid (D6): Versatz des Rasters im Loop, aus und in loop.json (übrige Felder bleiben, atomar).
export function leseLoopVersatz(dir: string, name: string): { versatz: number; frames: number } | null {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, name, 'loop.json'), 'utf8')) as Record<string, unknown>;
    const frames = Number(j.frames), v = j.versatz_frames;
    if (!Number.isInteger(frames) || frames <= 0) return null;
    return { frames, versatz: typeof v === 'number' && Number.isInteger(v) && Math.abs(v) < frames ? v : 0 };
  } catch {
    return null;
  }
}

// The cut itself: `frames` stereo float32 frames of the rendering file from `startFrame`; outside the file silence. Shared by the loop library
// (schreibeLoopAusFassung) and the live module export, so both cut the same samples.
export function schneideAusFassung(basis: string, startFrame: number, frames: number): Buffer {
  const buf = Buffer.alloc(frames * 8);
  const fd = fs.openSync(basis, 'r');
  try {
    const gesamt = fs.fstatSync(fd).size / 8;
    const von = Math.max(0, startFrame), bis = Math.min(gesamt, startFrame + frames);
    if (bis > von) fs.readSync(fd, buf, (von - startFrame) * 8, (bis - von) * 8, von * 8);
  } finally { fs.closeSync(fd); }
  return buf;
}

// Deck-Loop → Loop der Bibliothek: Ausschnitt der Fassung (Stereo float32, 8 Byte je Frame) ab startFrame, frames lang;
// außerhalb der Datei Stille. Atomar über .<name>.neu (leseLoops überspringt halbe Ordner).
export function schreibeLoopAusFassung(o: { basis: string; dir: string; name: string; startFrame: number; frames: number;
  bpm: number; beats: number; herkunft: Record<string, unknown> }): void {
  const buf = schneideAusFassung(o.basis, o.startFrame, o.frames);
  const tmp = path.join(o.dir, `.${o.name}.neu`), ziel = path.join(o.dir, o.name);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  fs.writeFileSync(path.join(tmp, 'loop.f32'), buf);
  const jetzt = new Date(), z = (n: number) => String(n).padStart(2, '0');
  fs.writeFileSync(path.join(tmp, 'loop.json'), JSON.stringify({ schema: 1, name: o.name, beats: o.beats, bpm: o.bpm, frames: o.frames,
    datei: 'loop.f32', quelle: 'deck', erstellt: `${jetzt.getFullYear()}-${z(jetzt.getMonth() + 1)}-${z(jetzt.getDate())} ${z(jetzt.getHours())}:${z(jetzt.getMinutes())}`,
    herkunft: o.herkunft }));
  fs.renameSync(tmp, ziel);
}
