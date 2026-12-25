// `ansage` with a spoken clip: the WAV goes through the effect Voice Box and then into the voice channel, in one call. The clip is rendered offline
// with graph_render (the graph the studio ships, the knobs of a Voice Box preset, the current tempo, a tail for echo and hall) and put into the
// spool of the voice player (djk/core/src/tools/voice_main.cpp: raw float32 stereo 48 kHz, written beside and renamed). The player mixes it in
// front of the master limiter and lowers the music while it speaks. The device's ceiling is a peak ceiling, not a loudness, so the clip is also
// brought down to VOICE_LUFS before it is queued. The queue is a folder and does not pass the page server: Stop Cypher and the key level are
// asked here, before the render and again right before the clip goes in. A clip that already speaks is ended by the page server (instrument_host.ts silenceVoice).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RANG } from '../ui/http/hand_klassen.ts';
import { messeLautheit } from '../ui/project/loudness.ts';
import { graphRenderPfad, lasse } from '../ui/wave/programme.ts';
import { fehlerAntwort, http, INSTANZ, SEITE, SP, type Json } from './hand_core.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const VOICE_BOX = 'fx-voice-box';
const GRAPH = path.resolve(HERE, '..', 'instruments', 'modular_dsp', 'demos', `${VOICE_BOX}.json`);
const RATE = 48000;
const CLIP_MAX_S = 60;
const TAIL_MAX_S = 8;                        // room for echo and hall after the last word
const SILENT = 0.001;                        // -60 dBFS: the tail is cut where it falls below this
const PRESET_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// The loudest an announcement goes into the queue (LUFS, integrated). The player adds it to the ducked music at unity: a mix of -11 LUFS that is
// ducked by 12 dB lies at -23, so the voice sits a little over the ducked music and well under the music as it was playing.
export const VOICE_LUFS = -20;

/** Why the agent may not speak right now, or null. No answer means no speech: what is queued is played, also into a running recording. */
async function refused(): Promise<{ code: number; j: Json } | null> {
  const me = await http('GET', '/hand/ich').catch(() => null);
  if (!me || me.code !== 200) return fehlerAntwort(503, 'hand_unknown', 'the page server did not say whether the agent may speak; nothing was queued');
  if (me.j.gestoppt === true) return fehlerAntwort(409, 'ki_gestoppt', 'the person stopped the agent; nothing was queued');
  const level = (RANG as Record<string, number>)[String(me.j.stufe)];
  if (level !== undefined && level < RANG.schreiben) return fehlerAntwort(403, 'stufe_zu_niedrig', 'this key may not do that');
  return null;
}

/** Turns a clip (stereo f32) down to VOICE_LUFS where it is louder; a quiet one keeps its level. */
async function bringDown(clip: Float32Array): Promise<void> {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-box-'));
  try {
    const file = path.join(folder, 'clip.f32');
    const measured = new Float32Array(Math.max(clip.length, RATE * 2 * 0.4));   // the meter needs one block of 400 ms
    measured.set(clip);
    fs.writeFileSync(file, Buffer.from(measured.buffer));
    const m = await messeLautheit(file, ['ffmpeg', '-f', 'f32le', '-ar', String(RATE), '-ac', '2'], 30_000);
    if (m.lufs_i === null) throw new Error(m.loudness_fehler ?? 'no loudness');
    const gain = Math.min(1, 10 ** ((VOICE_LUFS - m.lufs_i) / 20));
    for (let i = 0; i < clip.length; i++) clip[i] *= gain;
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
}

/** The folder of the voice player this hand may write into: its own instance's, the production one only when it talks to the production page. */
function spool(): string {
  const env = process.env.DJK_HAND_VOICE_SPOOL;
  if (env) return env;
  if (SP === 0 && ['127.0.0.1', 'localhost'].includes(new URL(SEITE).hostname)) return '/dev/shm/cypherdj/stimme';
  return INSTANZ ? `/dev/shm/cypherdj-${INSTANZ}/stimme` : '';
}

/** Fades the speaking clip out and drops the waiting ones (the file `stopp`, as Stop Cypher writes it). Without a clip no mark, it would stay and cut
 *  the next one off. True when there was something to stop. */
export function stopVoice(): boolean {
  const folder = spool();
  try {
    if (!folder || !fs.readdirSync(folder).some((n) => /\.f32(\.laeuft)?$/.test(n))) return false;
    fs.writeFileSync(path.join(folder, 'stopp'), '');
    return true;
  } catch { return false; }   // no voice player
}

/** Does the voice player of this instance run? Its folder stays behind a player that stopped or died, and what lies there is played later.
 *  djk-demo starts it with CYPHERDJ_INSTANZ set (empty for production). */
function playerRuns(): boolean {
  return fs.readdirSync('/proc').some((pid) => {
    if (!/^\d+$/.test(pid)) return false;
    try {
      if (fs.readFileSync(`/proc/${pid}/comm`, 'utf8') !== 'cypherdj-stimme\n') return false;
    } catch { return false; }   // the process ended during the scan
    try {
      const own = fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').find((e) => e.startsWith('CYPHERDJ_INSTANZ='));
      return (own?.slice('CYPHERDJ_INSTANZ='.length) ?? '') === INSTANZ;
    } catch { return true; }   // runs, but does not say for which instance
  });
}

const channelOff = () => fehlerAntwort(409, 'voice_channel_off', 'no voice player is running, nothing was queued: it needs stimme_eingang in kern.toml and djk-demo stimme; for a microphone or a pad put Voice Box on its strip instead (graph {kanal, name: "fx-voice-box"})');

/** Any audio file ffmpeg reads, as interleaved stereo float32 at 48 kHz, at most CLIP_MAX_S + 1 seconds. */
function decode(file: string): Promise<Buffer> {
  return new Promise((ok, no) => execFile('nice', ['-n', '19', 'ffmpeg', '-v', 'error', '-nostdin', '-i', file, '-t', String(CLIP_MAX_S + 1), '-vn', '-ac', '2', '-ar', String(RATE), '-f', 'f32le', '-'],
    { encoding: 'buffer', maxBuffer: (CLIP_MAX_S + 2) * RATE * 8, timeout: 30000 }, (e, out, err) => (e ? no(new Error(String(err).trim() || e.message)) : ok(out))));
}

/** The knob arguments of graph_render for a Voice Box sound: '' or 'start' keeps the start values of the graph, a slug is a factory preset, a full id any preset. */
async function knobs(sound: string): Promise<{ args: string[] } | { refusal: { code: number; j: Json } }> {
  if (sound === '' || sound === 'start') return { args: [] };
  const id = sound.includes(':') ? sound : `werk:baukasten/${VOICE_BOX}-${sound}`;
  const m = /^(werk|nutzer):baukasten\/([^/]+)$/.exec(id);
  if (!m || !PRESET_SLUG.test(m[2])) return { refusal: fehlerAntwort(400, 'argument_ungueltig', 'voice_box: a Voice Box sound such as machine, dub-shout or radio, a preset id, or "start"') };
  const r = await http('GET', `/presets/${m[1]}/baukasten/${m[2]}`);
  if (r.code !== 200) return { refusal: r };
  if (r.j.graph !== VOICE_BOX) return { refusal: fehlerAntwort(409, 'graph_anders', `${id} is not a Voice Box sound`) };
  const args: string[] = [];
  for (const [name, w] of Object.entries((r.j.werte ?? {}) as Record<string, unknown>)) {
    const n = /^knob([1-9]|[1-5][0-9]|6[0-4])$/.exec(name);
    if (n && typeof w === 'number' && Number.isFinite(w)) args.push(`${n[1]}=${w}`);
  }
  return { args };
}

/** Cuts the silent end off (stereo f32), keeping 50 ms after the last audible frame. */
export function trimTail(samples: Float32Array): Float32Array {
  let last = samples.length - 1;
  while (last >= 0 && Math.abs(samples[last]) < SILENT) last--;
  const frames = Math.min(samples.length / 2, Math.floor(last / 2) + 1 + RATE / 20);
  return samples.subarray(0, last < 0 ? 0 : frames * 2);
}

/** Renders `file` through Voice Box with `sound` and queues it for the voice player. */
export async function speakThroughVoiceBox(file: string, sound: string): Promise<{ code: number; j: Json }> {
  if (!path.isAbsolute(file) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return fehlerAntwort(400, 'argument_ungueltig', 'file: the absolute path of an audio file');
  const folder = spool();
  if (!folder || !fs.existsSync(folder) || !playerRuns()) return channelOff();
  const stopped = await refused();
  if (stopped) return stopped;
  const k = await knobs(sound);
  if ('refusal' in k) return k.refusal;
  let dry: Buffer;
  try { dry = await decode(file); } catch (e) { return fehlerAntwort(400, 'quelle_unlesbar', (e as Error).message.slice(0, 300)); }
  if (dry.length === 0 || dry.length > CLIP_MAX_S * RATE * 8) return fehlerAntwort(400, 'argument_ungueltig', `file: audio of at most ${CLIP_MAX_S} seconds`);
  const l = await http('GET', '/lage');
  const bpm = Number((l.j.uhr as { bpm?: number } | undefined)?.bpm) || 120;
  let out: Buffer;
  try {
    out = await lasse('graph_render', graphRenderPfad(), [GRAPH, `bpm=${bpm}`, ...k.args], Buffer.concat([dry, Buffer.alloc(TAIL_MAX_S * RATE * 8)]));
  } catch (e) { return fehlerAntwort(503, 'graph_render_fehlt', `${(e as Error).message.slice(0, 300)} (djk/instruments/install.sh graph_render)`); }
  const all = new Float32Array(out.length / 4);
  new Uint8Array(all.buffer).set(out);
  const wet = trimTail(all);
  if (wet.length === 0) return fehlerAntwort(409, 'silent', 'nothing came out: the file is silent or below the gate');
  try { await bringDown(wet); } catch (e) { return fehlerAntwort(503, 'loudness_unmeasured', `the clip was not queued: ${(e as Error).message.slice(0, 300)}`); }
  const late = await refused();   // Stop Cypher may have been pressed while the clip rendered; nothing awaits between here and the rename
  if (late) return late;
  if (!playerRuns()) return channelOff();   // it may have ended while the clip rendered
  const name = path.join(folder, `${BigInt(Date.now()) * 1_000_000n}.f32`);
  fs.writeFileSync(`${name}.teil`, Buffer.from(wet.buffer, wet.byteOffset, wet.byteLength));
  fs.renameSync(`${name}.teil`, name);
  return { code: 200, j: { voice_box: sound || 'start', seconds: Math.round(wet.length / 2 / RATE * 10) / 10, clip: name } };
}

/** `ansage` with file: speaks the clip, then shows its line. A queued clip is heard, so what the page refuses about the text (POST /ansage in
 *  areas/server/anfrage.ts) is refused before it is spoken. */
export async function announceClip(file: string, sound: string, line: Json): Promise<{ code: number; j: Json }> {
  if (typeof line.text !== 'string') return fehlerAntwort(400, 'text_muss_text', 'text: the line to show (a string); nothing was spoken');
  if (line.text.replace(/\s+/g, ' ').trim().length > 300) return fehlerAntwort(400, 'text_zu_lang', 'text: at most 300 characters; nothing was spoken');
  const spoken = await speakThroughVoiceBox(file, sound);
  if (spoken.code !== 200) return spoken;
  const shown = await http('POST', '/ansage', { ...line, quelle: 'stimme' });
  if (shown.code === 200) return { code: 200, j: { ...shown.j, ...spoken.j } };
  const why = typeof shown.j.text === 'string' ? `${shown.j.text}; ` : '';
  return { code: shown.code, j: { ...shown.j, detail: spoken.j, text: `${why}the line was not shown, but the clip is already queued and will be heard: do not send it again` } };
}
