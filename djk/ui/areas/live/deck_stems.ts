// The four stems of the track on a deck, and MAKE STEMS for a track that has none.
//   GET  /deck/stems?deck=n -> { ok, deck, material_id, fassung, stems, ready, fallback, job, levels }
//        `stems`: the loaded version carries them (the keys drive deck/n/stem/*); `ready`: a newer version with stems is in the store, the next load takes it;
//        `job`: the separation of this track ({state: waiting|running|error, stage, part, seconds, reason, text}) or null;
//        `levels`: null, 'pending', or { rate, drums, bass, vocals, other } (base64, one byte per 1/rate s: the peak of the stem FILE, -48..0 dBFS -> 0..255).
//   POST /deck/stems/make {deck} -> 202 { status: 'queued' } | 200 { status: 'exists' | 'ready' }. Only on the owner's click: the separation runs on the GPU.
// A deck loads a version with stems by itself; it locks four times the memory. When the core refuses such a load for its memory budget, the same
// track is loaded again from the newest version without stems (`merke` + the hook on /q), so that the load is never lost.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { grundText } from '../../http/reasons.ts';
import { pultPlayerNumbers } from '../../../contract/pult.ts';
import { DECK_STEMS_GPU_TEXT } from '../../workshop_text.ts';

export const STEMS = ['drums', 'bass', 'vocals', 'other'] as const;
export const LEVEL_RATE = 20;                     // level values per second
const BLOCK_FRAMES = 48_000 / LEVEL_RATE;
const LEVEL_FLOOR_DB = 48;
const LEVEL_CACHE = 8;
const REFUSED = new Set([4, 6, 7, 8]);
const PROGRESS = '@@fortschritt ';

export interface DeckVersion { material_id: string; basis_bpm: number; fassung: number }
export interface LoadFields extends DeckVersion { id: number; quelle: string; deck: number; mit_stems: number }

const versionFolder = (store: string, v: DeckVersion): string =>
  path.join(store, v.material_id, 'fassungen', `${Math.round(v.basis_bpm * 1000)}_r${v.fassung}`);

function readVersion(folder: string): { analyse_quelle?: string; stems?: Record<string, { datei?: string }> } | null {
  try { return JSON.parse(fs.readFileSync(path.join(folder, 'fassung.json'), 'utf8')) as { analyse_quelle?: string }; } catch { return null; }
}

/** The versions of one basis tempo in the store, newest first: number and whether it carries stems. */
export function versionsOf(store: string, materialId: string, basisBpm: number): { fassung: number; stems: boolean }[] {
  const prefix = `${Math.round(basisBpm * 1000)}_r`;
  let names: string[] = [];
  try { names = fs.readdirSync(path.join(store, materialId, 'fassungen')); } catch { return []; }
  return names.filter((n) => n.startsWith(prefix) && /^[1-9][0-9]*$/.test(n.slice(prefix.length)))
    .map((n) => ({ fassung: Number(n.slice(prefix.length)), j: readVersion(path.join(store, materialId, 'fassungen', n)) }))
    .filter((v) => v.j !== null)
    .map((v) => ({ fassung: v.fassung, stems: v.j!.analyse_quelle === 'stems' }))
    .sort((a, b) => b.fassung - a.fassung);
}

/** The library list: a version that a later version of the same track and tempo repeats with stems is not offered beside it. */
export function withoutSuperseded<T extends { material_id: string; basis_bpm: number; fassung: number; stems: boolean }>(list: T[]): T[] {
  return list.filter((e) => e.stems || !list.some((x) => x.stems && x.material_id === e.material_id && x.basis_bpm === e.basis_bpm && x.fassung > e.fassung));
}

/** Peak per 1/LEVEL_RATE s of an interleaved stereo float32 file, as one byte (0 = at or below -48 dBFS). Read in pieces: the server keeps answering. */
export async function peaksOf(file: string): Promise<Uint8Array> {
  const values: number[] = [];
  let peak = 0, inBlock = 0;
  const close = (): void => {
    const db = peak > 0 ? 20 * Math.log10(peak) : -Infinity;
    values.push(Math.max(0, Math.min(255, Math.round((db + LEVEL_FLOOR_DB) / LEVEL_FLOOR_DB * 255))) || 0);
    peak = 0; inBlock = 0;
  };
  for await (const piece of fs.createReadStream(file, { highWaterMark: 1 << 19 })) {
    const b = piece as Buffer;
    const x = new Float32Array(b.buffer, b.byteOffset, b.length >> 2);
    for (let i = 0; i + 1 < x.length; i += 2) {
      const l = x[i] < 0 ? -x[i] : x[i], r = x[i + 1] < 0 ? -x[i + 1] : x[i + 1];
      if (l > peak) peak = l;
      if (r > peak) peak = r;
      if (++inBlock === BLOCK_FRAMES) close();
    }
  }
  if (inBlock) close();
  return Uint8Array.from(values);
}

export interface Job { state: 'waiting' | 'running' | 'error'; stage: string; part: number; seconds: number; reason?: string; text?: string }
const STAGE_PART: Record<string, [number, number]> = { laden: [0.02, 0.08], trennen: [0.1, 0.75], schreiben: [0.75, 0.85] };

export interface JobOptions {
  command: (materialId: string) => { cmd: string; args: string[]; cwd: string };
  done?: (materialId: string) => void;
  log?: (z: Record<string, unknown>) => void;
  timeoutMs?: number;
  now?: () => number;
}

/** One separation at a time, in the order of the clicks. */
export class StemJobs {
  private readonly o: JobOptions;
  private readonly jobs = new Map<string, Job & { since: number }>();
  private readonly queue: string[] = [];
  private child: ChildProcess | null = null;
  constructor(o: JobOptions) { this.o = o; }

  state(materialId: string): Job | null {
    const j = this.jobs.get(materialId);
    if (!j) return null;
    const { since, ...rest } = j;
    return { ...rest, seconds: j.state === 'running' ? Math.floor(((this.o.now ?? Date.now)() - since) / 1000) : 0 };
  }
  start(materialId: string): void {
    const j = this.jobs.get(materialId);
    if (j && j.state !== 'error') return;
    this.jobs.set(materialId, { state: 'waiting', stage: '', part: 0, seconds: 0, since: 0 });
    this.queue.push(materialId);
    this.next();
  }
  stop(): void { this.queue.length = 0; this.child?.kill('SIGTERM'); }

  private next(): void {
    if (this.child) return;
    const mid = this.queue.shift();
    if (mid === undefined) return;
    const job = this.jobs.get(mid)!;
    job.state = 'running'; job.since = (this.o.now ?? Date.now)();
    const c = this.o.command(mid);
    const child = spawn(c.cmd, c.args, { cwd: c.cwd, stdio: ['ignore', 'pipe', 'pipe'] });   // no shell: the id stays an argument
    this.child = child;
    let out = '', rest = '', err = '', ended = false;
    child.stdout.on('data', (d: Buffer) => { out = (out + d.toString('utf8')).slice(-32_768); });
    child.stderr.on('data', (d: Buffer) => {
      const lines = (rest + d.toString('utf8')).split('\n');
      rest = (lines.pop() ?? '').slice(-4096);
      for (const line of lines) {
        if (!line.startsWith(PROGRESS)) { err = (err + line + '\n').slice(-4096); continue; }
        try {
          const p = JSON.parse(line.slice(PROGRESS.length)) as { name?: string; prozent?: number | null };
          const [a, b] = STAGE_PART[String(p.name)] ?? [job.part, job.part];
          job.stage = String(p.name); job.part = a + (b - a) * Math.max(0, Math.min(100, Number(p.prozent) || 0)) / 100;
        } catch { /* a torn line: the next one says more */ }
      }
    });
    const end = (answer: { status?: string; grund?: string; text?: string }): void => {
      if (ended) return;
      ended = true; clearTimeout(timer); this.child = null;
      if (answer.status === 'new' || answer.status === 'exists') {
        this.jobs.delete(mid);
        this.o.log?.({ typ: 'stems_made', material_id: mid, status: answer.status });
        this.o.done?.(mid);
      } else {
        const text = answer.grund === 'keine_gpu' ? DECK_STEMS_GPU_TEXT : answer.text ?? '';
        Object.assign(job, { state: 'error', reason: answer.grund ?? 'stems_crashed', text });
        this.o.log?.({ typ: 'stems_failed', material_id: mid, grund: answer.grund, stderr: err.slice(-500) });
      }
      this.next();
    };
    const timer = setTimeout(() => { child.kill('SIGKILL'); end({ status: 'fehler', grund: 'zeitlimit' }); }, this.o.timeoutMs ?? 20 * 60_000);
    timer.unref();
    child.once('error', () => end({ status: 'fehler', grund: 'start' }));
    child.once('close', (rc) => {
      const last = out.trim().split('\n').pop() ?? '';
      try { end(JSON.parse(last) as { status?: string }); } catch { end({ status: 'fehler', grund: `exit_${rc}` }); }
    });
  }
}

export interface DeckStemsOptions {
  store: string;
  deckVersion: (deck: number) => DeckVersion | null;
  copy: (materialId: string, basisBpm: number, fassung: number) => Promise<unknown>;   // store -> working stock
  jobs: StemJobs;
  missing?: () => Promise<string | null>;   // set while preparing is not set up (workshop.ts): no job then, the deck says it needs a GPU
}

export type DeckStems = Bereich & { merke(fields: LoadFields): void; stop(): void };

export function deckStemsBereich(ctx: Pick<BereichKontext, 'sende' | 'quelle' | 'verteile' | 'log'>, o: DeckStemsOptions): DeckStems {
  const latest = new Map<number, LoadFields>();       // the last load sent to each deck
  const fallback = new Map<number, string>();         // deck -> material that was loaded without its stems for memory
  const levels = new Map<string, Record<string, string | number> | 'pending' | null>();

  const levelsOf = (v: DeckVersion): Record<string, string | number> | 'pending' | null => {
    const key = `${v.material_id}|${v.basis_bpm}|${v.fassung}`;
    const have = levels.get(key);
    if (have !== undefined) return have;
    levels.set(key, 'pending');
    while (levels.size > LEVEL_CACHE) levels.delete(levels.keys().next().value as string);
    const folder = versionFolder(o.store, v), fj = readVersion(folder);
    void (async () => {
      const out: Record<string, string | number> = { rate: LEVEL_RATE };
      for (const n of STEMS) out[n] = Buffer.from(await peaksOf(path.join(folder, fj?.stems?.[n]?.datei ?? `stems/${n}.f32`))).toString('base64');
      levels.set(key, out);
    })().catch((e) => { levels.set(key, null); ctx.log({ typ: 'stem_levels_failed', material_id: v.material_id, fehler: (e as Error).message }); });
    return 'pending';
  };
  const deckOf = (x: unknown): number | null => ((pultPlayerNumbers as readonly number[]).includes(Number(x)) ? Number(x) : null);
  const answerState = (a: http.ServerResponse, url: URL): void => {
    const deck = deckOf(url.searchParams.get('deck'));
    if (deck === null) return json(a, 400, { fehler: 'unbekanntes_deck', text: grundText('unbekanntes_deck') });
    const v = o.deckVersion(deck);
    if (!v) return json(a, 200, { ok: true, deck, material_id: null });
    const all = versionsOf(o.store, v.material_id, v.basis_bpm);
    const stems = all.some((x) => x.fassung === v.fassung && x.stems), job = o.jobs.state(v.material_id);
    json(a, 200, { ok: true, deck, material_id: v.material_id, fassung: v.fassung, stems,
      ready: !stems && job?.state !== 'error' && all.some((x) => x.stems && x.fassung > v.fassung),
      fallback: fallback.get(deck) === v.material_id, job, levels: stems ? levelsOf(v) : null });
  };
  const make = async (q: http.IncomingMessage, a: http.ServerResponse): Promise<void> => {
    let d: Record<string, unknown>;
    try { d = await koerper(q); } catch { return json(a, 400, { fehler: 'json', text: grundText('json') }); }
    if (ctx.quelle() === 'cypher') return json(a, 403, { fehler: 'nur_andreas', text: grundText('nur_andreas') });
    const deck = deckOf(d.deck);
    if (deck === null) return json(a, 400, { fehler: 'unbekanntes_deck', text: grundText('unbekanntes_deck') });
    const v = o.deckVersion(deck);
    if (!v) return json(a, 409, { fehler: 'nicht_geladen', text: grundText('nicht_geladen') });
    const all = versionsOf(o.store, v.material_id, v.basis_bpm);
    if (all.some((x) => x.fassung === v.fassung && x.stems)) return json(a, 200, { status: 'exists' });
    // after a failed run the new version may be there but missing in the library index: another run enters it
    if (o.jobs.state(v.material_id)?.state !== 'error' && all.some((x) => x.stems && x.fassung > v.fassung)) return json(a, 200, { status: 'ready' });
    if (await o.missing?.()) return json(a, 409, { fehler: 'keine_gpu', text: DECK_STEMS_GPU_TEXT });   // not `cypher-dj workshop`: CPU only
    o.jobs.start(v.material_id);
    ctx.log({ typ: 'stems_asked', material_id: v.material_id, deck });
    json(a, 202, { status: 'queued' });
  };
  const loadWithout = async (p: LoadFields): Promise<void> => {
    const plain = versionsOf(o.store, p.material_id, p.basis_bpm).find((x) => !x.stems);
    if (!plain) return;
    fallback.set(p.deck, p.material_id);
    ctx.verteile({ a: 'stems_fallback', f: { id: p.id, deck: p.deck } });
    await o.copy(p.material_id, p.basis_bpm, plain.fassung);
    if (latest.get(p.deck)?.id !== p.id) return;   // something else was loaded to the deck meanwhile
    ctx.sende('/k/deck/laden', { quelle: p.quelle, deck: p.deck, material_id: p.material_id, basis_bpm: p.basis_bpm, fassung: plain.fassung, mit_stems: 0 });
    ctx.log({ typ: 'stems_fallback', material_id: p.material_id, deck: p.deck, fassung: plain.fassung });
  };
  return {
    name: 'deck_stems',
    routen: (): Route[] => [
      { methode: 'GET', pfad: '/deck/stems', schutz: 'offen', handler: (_q, a, url) => answerState(a, url) },
      { methode: 'POST', pfad: '/deck/stems/make', schutz: 'fremdePost', handler: (q, a) => make(q, a) },
    ],
    merke(fields) { latest.set(fields.deck, fields); fallback.delete(fields.deck); },
    ereignis(address, f) {
      if (address !== '/q') return;
      const p = [...latest.values()].find((x) => x.id === Number(f.id));
      if (!p || p.mit_stems !== 1 || !REFUSED.has(Number(f.status)) || f.grund !== 'budget_speicher') return;
      loadWithout(p).catch((e) => ctx.log({ typ: 'stems_fallback_failed', material_id: p.material_id, fehler: (e as Error).message }));
    },
    stop() { o.jobs.stop(); },
  };
}
