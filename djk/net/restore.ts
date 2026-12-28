// What the player changes in the studio, and the way back. Every change is noted in a small file before it is made, so that a player that
// was killed, or that Stop Cypher holds, can put it back later. Only what still carries our value goes back: what the human has changed
// since is his.
// The studio ramps: tempo and faders start at the next bar line and report the value of before, or one in between, until the ramp is over. So
// shortly after a write of ours a value that is not ours says nothing yet: the ramp is waited out first, and the way back is waited out too.
import fs from 'node:fs';
import path from 'node:path';

type Change<T> = { before: T; ours: T };
type Kept = { pid?: number; tempo?: Change<number>; fader?: Change<number> & { path: string }; kits: Record<string, Change<string>>;
  streamFaders: Record<string, Change<number>>; streams: number[];
  project?: Change<string>;   // the project that was open before the live container
  moved?: number;          // when we last asked the studio to ramp something
  waiting?: boolean };     // Stop Cypher holds the player that is at work with this file
export type StudioNow = {
  http: (route: string, body?: unknown) => Promise<{ code: number; j: any }>;
  free: (streams: any[], stream: number) => boolean;           // listed with AUTO on
  sleep: (ms: number) => Promise<unknown>;
};
/** `done`: everything is as it was. `stopped`: Stop Cypher is pressed. Else what is left and why. */
export type Result = 'done' | 'stopped' | (string & {});

const CLOSED = -200;
// the studio reports a kit with its overlays ("techno+rec"): choosing the base kit brings them back, so only the base counts
const base = (kit: unknown) => String(kit).split('+')[0];
// up to a bar (4 beats) until the ramp begins, 4 beats of ramp (tempo; a fader takes one bar), and one for the way there
const rampMs = (...bpm: unknown[]) => (9 * 60_000) / Math.min(...bpm.filter((b): b is number => typeof b === 'number' && b > 0), 200);
const near = (a: unknown, b: number, by = 0.05) => typeof a === 'number' && Math.abs(a - b) < by;
const empty = (): Kept => ({ kits: {}, streamFaders: {}, streams: [] });

export class RestoreState {
  readonly file: string;
  private kept: Kept = empty();
  private sealed = false;
  constructor(file: string) {
    this.file = file;
    try { this.kept = { ...empty(), ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { /* nothing left behind */ }
  }

  /** The process id of another player that is at work with this file, else null. */
  owner(): number | null {
    const pid = this.kept.pid;
    if (!pid || pid === process.pid) return null;
    try { return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('play.ts') ? pid : null; } catch { return null; }
  }
  dirty(): boolean {
    const k = this.kept;
    return !!(k.tempo || k.fader || k.project || k.streams.length || Object.keys(k.kits).length || Object.keys(k.streamFaders).length);
  }
  take(): void { this.kept.pid = process.pid; delete this.kept.waiting; this.save(); }
  /** A ramp has just been asked for (a write that was rate limited lands later than it was noted). */
  moved(): void { this.kept.moved = Date.now(); if (this.dirty()) this.save(); }
  /** Stop Cypher holds the putting back: `rave.sh stop` reads this and leaves the player at it. */
  waiting(): void { this.kept.waiting = true; this.save(); }

  /** The ending has begun: the player writes nothing more, so what its start still had in hand is not noted either. */
  seal(): void { this.sealed = true; }

  // the first value noted stays: it is the one from before our first change
  tempo(before: unknown, ours: number): void { if (this.sealed) return; if (typeof before === 'number' && !near(before, ours)) { this.kept.tempo ??= { before, ours }; this.moved(); } }
  fader(pfad: string, before: unknown, ours: number): void { if (this.sealed) return; this.kept.fader ??= { path: pfad, before: typeof before === 'number' ? before : CLOSED, ours }; this.moved(); }
  streamFader(stream: number, before: unknown, ours: number): void { if (this.sealed) return; if (typeof before === 'number' && !near(before, ours)) { this.kept.streamFaders[stream] ??= { before, ours }; this.moved(); } }
  kit(stream: number, before: string, ours: string): void { if (this.sealed) return; if (base(before) !== base(ours)) { this.kept.kits[stream] ??= { before: base(before), ours }; this.save(); } }
  project(before: string, ours: string): void { if (this.sealed) return; if (before !== ours) { this.kept.project ??= { before, ours }; this.save(); } }
  stream(stream: number): void { if (this.sealed) return; if (!this.kept.streams.includes(stream)) { this.kept.streams.push(stream); this.save(); } }

  private save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(`${this.file}.new`, JSON.stringify(this.kept));
    fs.renameSync(`${this.file}.new`, this.file);
  }

  async putBack(studio: StudioNow): Promise<Result> {
    const { http, free } = studio, k = this.kept;
    let lage = await http('/lage');
    if (lage.code !== 200) return 'the studio does not answer';
    if (lage.j.ki?.gestoppt === true) return 'stopped';
    if (k.waiting) { delete k.waiting; this.save(); }
    const streams: any[] = lage.j.studio?.stroeme ?? [];
    const left: string[] = [];
    let stopped = false;
    const write = async (route: string, body: unknown, what: string): Promise<boolean> => {
      const r = await http(route, body);
      if (r.code === 200) {
        if (route === '/regler' || route === '/tempo') back = Math.max(back, rampMs(lage.j.uhr?.bpm, k.tempo?.before));
        return true;
      }
      if (r.j?.fehler === 'ki_gestoppt') stopped = true;
      left.push(`${what}: ${r.code} ${r.j?.fehler ?? ''}`.trim());
      return false;
    };

    // silence first: our streams that still play our pattern; one the human wrote himself stays
    const silence: number[] = [], keep: number[] = [];
    for (const stream of k.streams) {
      if (!free(streams, stream)) { keep.push(stream); left.push(`stream ${stream} is held (AUTO off)`); continue; }
      const now = (await http(`/strudel?strom=${stream}`)).j;
      if (typeof now.bezeichnung === 'string' ? now.bezeichnung.startsWith('rave ') : now.von !== 'andreas') silence.push(stream);
    }
    if (silence.length && !await write('/strudel/gruppe', { muster: silence.map((strom) => ({ strom, text: 'silence', bezeichnung: 'rave end' })) }, 'silence')) keep.push(...silence);
    k.streams = keep;

    // a ramp of ours may still be on its way: what does not show our value yet is read again once it is over
    const shown = (regler: any, bpm: unknown): [unknown, number][] => [
      ...(k.tempo ? [[bpm, k.tempo.ours] as [unknown, number]] : []), ...(k.fader ? [[regler[k.fader.path], k.fader.ours] as [unknown, number]] : []),
      ...Object.entries(k.streamFaders).map(([n, c]): [unknown, number] => [regler[`erz/${n}/fader`], c.ours])];
    const horizon = rampMs(lage.j.uhr?.bpm, k.tempo?.before, k.tempo?.ours);
    const left4ramp = (k.moved ?? 0) + horizon - Date.now();
    if (left4ramp > 0 && shown(lage.j.regler ?? {}, lage.j.uhr?.bpm).some(([now, ours]) => !near(now, ours))) {
      await studio.sleep(Math.min(left4ramp, horizon));
      lage = await http('/lage');
      if (lage.code !== 200 || lage.j.ki?.gestoppt === true) {
        this.save();
        return lage.code !== 200 ? 'the studio does not answer' : 'stopped';
      }
    }
    const regler: Record<string, unknown> = lage.j.regler ?? {};
    let back = 0;                                                  // the longest ramp of the way back

    for (const [key, c] of Object.entries(k.kits)) {
      const stream = Number(key);
      if (!free(streams, stream)) { left.push(`kit of stream ${stream} (AUTO off)`); continue; }
      if (base((await http(`/rack/zustand?strom=${stream}`)).j.kit) !== base(c.ours) || await write('/rack/kit_waehlen', { strom: stream, kit: c.before }, `kit of stream ${stream}`)) delete k.kits[key];
    }
    for (const [key, c] of Object.entries(k.streamFaders)) {
      const stream = Number(key);
      if (!free(streams, stream)) { left.push(`fader of stream ${stream} (AUTO off)`); continue; }
      const now = regler[`erz/${stream}/fader`];
      if ((now !== undefined && !near(now, c.ours)) || await write('/regler', { pfad: `erz/${stream}/fader`, nach: c.before, takte: 1 }, `fader of stream ${stream}`)) delete k.streamFaders[key];
    }
    if (k.fader) {
      const now = regler[k.fader.path];
      if ((now !== undefined && !near(now, k.fader.ours)) || await write('/regler', { pfad: k.fader.path, nach: k.fader.before, takte: 1 }, 'place fader')) delete k.fader;
    }
    if (k.tempo) {
      const now = lage.j.uhr?.bpm;
      if (!near(now, k.tempo.ours) || await write('/tempo', { bpm: k.tempo.before }, 'tempo')) delete k.tempo;
    }

    // as it was only once the ramps have arrived; a player that starts after us must not take a value on its way for the one of before
    if (back) await studio.sleep(back);
    // last of all: with it the live container closes, and what was put back above belongs to that
    if (k.project && !stopped) {
      if ((await http('/proj/aktuell')).j.slug !== k.project.ours || await write('/proj/oeffnen', { slug: k.project.before }, `project ${k.project.before}`)) delete k.project;
    }
    if (this.dirty()) this.save(); else fs.rmSync(this.file, { force: true });
    return stopped ? 'stopped' : left.length ? left.join(', ') : 'done';
  }
}
