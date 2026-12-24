// GET /scope/samples?tap=<id>[&holder=<id>][&since=<w>][&periods=<n>][&env=<w>]: the live tap for the page and the agent. The core has two slots; the page server
// lends them. A request claims its point (or joins who holds it) and keeps it for TAP_LEASE_MS; a named holder holds one point at a time. A slot
// nobody asks for is switched off in the core. When both are held by others the answer is 409 and names them. Master and cue are read from the
// audio ring and need no slot.
// The rings are files and stay behind when the core stops: a source is only shown once the core was seen writing (or taking the selection) under this
// claim. Without that for a second the answer is unavailable.
// env=<w>: the answer of a live point also carries its level over time behind frame w (project/tap_envelope.ts), for the pictures of echoes and tails.
import { parseTap, TAP_KIND, type TapPoint } from '../../project/tap_points.ts';
import { analyseTap, fineOf, newTapMemory, TAP_FRAMES, TAP_MIN_FRAMES, type TapFine, type TapMemory, type TapPicture } from '../../project/tap_analysis.ts';
import { leseBusRing } from '../../project/sound_live.ts';
import { readTapSamples, readTapSlots, type RingSlot } from './tap_ring.ts';
import { envelopeColumns, envelopeNeed } from '../../project/tap_envelope.ts';

export const TAP_LEASE_MS = 2000;     // a viewer polls far more often; an agent reads within this
const SWEEP_MS = 500, RESEND_MS = 300, STILL_MS = 600, NO_ANSWER_MS = 1000;
const ENV_MAX = 31744;   // frames the level over time reads at most: the slot ring less one block the writer may be writing
export const TAP_PICTURE_MS = 40, TAP_FINE_MS = 100;   // a new window at most 25 times a second, a new spectrum 10 times, however many viewers

export type TapAnswer = { code: number; j: Record<string, unknown> };
export interface TapCommand { slot: number; kind: number; nr: number; point: number; art: number }
export interface TapDeskDeps { ring: () => string; bus: () => string; send: (c: TapCommand) => void; now?: () => number }

// What one point keeps between requests: the trigger, the last picture, since when its ring stands, and what was heard of the core: the write counter
// of the last look (`seen`), when it last moved (`heard`, at first the claim), whether a selection was asked for and whether the core answered at all.
interface Source {
  memory: TapMemory; w: number; moved: number;
  seen: number; heard: number; looked: number; asked: boolean; answered: boolean;
  picture: { w: number; at: number; periods: number | null; value: TapPicture } | null;
  fine: { at: number; value: TapFine } | null;
}
const newSource = (now: number): Source => ({ memory: newTapMemory(), w: -1, moved: 0, seen: -1, heard: now, looked: now, asked: false,
  answered: false, picture: null, fine: null });

// One look at the ring of a source: w of the selected point, null while the ring holds something else. true once the core was heard.
function heardFrom(s: Source, w: number | null, now: number): boolean {
  s.looked = now;
  if (w === null) { s.asked = true; return false; }
  if (s.asked || (s.seen >= 0 && w !== s.seen)) s.answered = true;
  if (w !== s.seen) { s.seen = w; s.heard = now; }
  return s.answered;
}
// Not heard yet: ask again for a moment, then say the core does not answer.
const waiting = (head: Record<string, unknown>, s: Source, now: number): TapAnswer => ({ code: 200,
  j: now - s.heard < NO_ANSWER_MS ? { ...head, state: 'starting' } : { ...head, state: 'unavailable', reason: 'no_answer' } });
interface Lease { tap: TapPoint; holders: Map<string, number>; sent: number; source: Source }

const bad = (fehler: string): TapAnswer => ({ code: 400, j: { fehler } });
const off = (slot: number): TapCommand => ({ slot, kind: TAP_KIND.off, nr: 0, point: 0, art: 0 });
const matches = (r: RingSlot, t: TapPoint): boolean => r.kind === t.kind && r.nr === t.nr && r.point === t.point && r.art === t.art;

export class TapDesk {
  private readonly deps: TapDeskDeps;
  private readonly leases: (Lease | null)[] = [null, null];
  private readonly outputs = new Map<string, Source>();
  private readonly offSent = [0, 0];
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(deps: TapDeskDeps) { this.deps = deps; }

  private now(): number { return this.deps.now ? this.deps.now() : Date.now(); }

  // A viewer that closes its picture gives its point back at once instead of waiting out the lease.
  private giveBack(holder: string): TapAnswer {
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(holder)) return bad('holder');
    this.leases.forEach((l, i) => { if (l && l.holders.delete(holder) && l.holders.size === 0) this.release(i); });
    return { code: 200, j: { released: true } };
  }

  answer(q: URLSearchParams): TapAnswer {
    if (q.get('release') === '1') return this.giveBack(q.get('holder') ?? '');
    const tap = parseTap(q.get('tap') ?? '');
    if (tap === null) return bad('tap');
    const holder = q.get('holder') ?? '';
    if (!/^[A-Za-z0-9_-]{0,40}$/.test(holder)) return bad('holder');
    const since = q.get('since');
    if (since !== null && !/^\d{1,15}$/.test(since)) return bad('since');
    const rawPeriods = q.get('periods');
    const periods = rawPeriods === null ? null : Number(rawPeriods);
    if (periods !== null && !(/^\d{1,2}$/.test(rawPeriods as string) && periods >= 1 && periods <= 16)) return bad('periods');
    const env = q.get('env');
    if (env !== null && !/^\d{1,15}$/.test(env)) return bad('env');
    const seen = since === null ? null : Number(since), cursor = env === null ? null : Number(env);
    if ('output' in tap) return this.output(tap.output, seen, periods, cursor);
    return this.point(tap, holder, seen, periods, cursor);
  }

  private output(name: 'master' | 'cue', since: number | null, periods: number | null, cursor: number | null): TapAnswer {
    const x = leseBusRing(this.deps.bus(), TAP_FRAMES, name === 'cue' ? 2 : 0);
    if (x === null) return { code: 200, j: { tap: name, state: 'unavailable', reason: 'no_ring' } };
    const now = this.now();
    let s = this.outputs.get(name);
    if (!s || now - s.looked >= TAP_LEASE_MS) this.outputs.set(name, s = newSource(now));   // nobody looked for a while: the old counter says nothing
    if (!heardFrom(s, x.w, now)) return waiting({ tap: name }, s, now);
    const split = (daten: Float32Array): { l: Float32Array; r: Float32Array } => {
      const n = daten.length / 2, l = new Float32Array(n), r = new Float32Array(n);
      for (let i = 0; i < n; i++) { l[i] = daten[2 * i]; r[i] = daten[2 * i + 1]; }
      return { l, r };
    };
    const a = this.picture({ tap: name }, s, x.w, since, periods, () => split(x.daten));
    if (cursor !== null && a.j.state === 'live') {
      const y = leseBusRing(this.deps.bus(), Math.min(x.w, envelopeNeed(x.w, cursor, ENV_MAX)), name === 'cue' ? 2 : 0);
      if (y !== null) { const b = split(y.daten); a.j.env = envelopeColumns(b.l, b.r, y.w, cursor); }
    }
    return a;
  }

  private point(tap: TapPoint, holder: string, since: number | null, periods: number | null, cursor: number | null): TapAnswer {
    this.sweep();
    // a named holder holds one point: turning to another one frees the old slot at once
    if (holder !== '') this.leases.forEach((l, i) => { if (l && l.tap.id !== tap.id && l.holders.delete(holder) && l.holders.size === 0) this.release(i); });
    let slot = this.leases.findIndex((l) => l?.tap.id === tap.id);
    if (slot < 0) {
      slot = this.leases.indexOf(null);
      if (slot < 0) {
        return { code: 409, j: { fehler: 'no_free_slot', tap: tap.id, taps: this.leases.map((l) => ({ tap: l?.tap.id, viewers: l?.holders.size })) } };
      }
      this.leases[slot] = { tap, holders: new Map(), sent: -Infinity, source: newSource(this.now()) };
      this.timer ??= setInterval(() => this.sweep(), SWEEP_MS);
      this.timer.unref?.();
    }
    const lease = this.leases[slot] as Lease, now = this.now();
    lease.holders.set(holder, now + TAP_LEASE_MS);

    const head = { tap: tap.id, slot };
    const ring = readTapSlots(this.deps.ring());
    if (ring === null) return { code: 200, j: { ...head, state: 'unavailable', reason: 'no_ring' } };
    this.clearStrays(ring);
    const found = ring[slot], r = found && matches(found, tap) ? found : null;
    if (!r && now - lease.sent >= RESEND_MS) {   // not selected yet, or a new core: (again) ask for it
      lease.sent = now;
      this.deps.send({ slot, kind: tap.kind, nr: tap.nr, point: tap.point, art: tap.art });
    }
    if (!heardFrom(lease.source, r ? r.w : null, now) || !r) return waiting(head, lease.source, now);
    if (r.state === 2) return { code: 200, j: { ...head, state: 'gone', w: r.w } };
    if (r.w - r.since < TAP_MIN_FRAMES) return { code: 200, j: { ...head, state: 'starting' } };
    const a = this.picture(head, lease.source, r.w, since, periods, () => {
      const x = readTapSamples(this.deps.ring(), slot, TAP_FRAMES);
      return x && matches(x.slot, tap) && x.l.length >= TAP_MIN_FRAMES ? { l: x.l, r: x.r } : null;
    });
    if (cursor !== null && a.j.state === 'live') {
      const x = readTapSamples(this.deps.ring(), slot, envelopeNeed(r.w, cursor, ENV_MAX));
      if (x && matches(x.slot, tap)) {
        a.j.env = envelopeColumns(x.l, x.r, x.slot.w, cursor);
        a.j.ring = readTapSlots(this.deps.ring())?.map((s) => s?.w ?? 0);   // both write counters of one moment: the clock two points share
      }
    }
    return a;
  }

  // The picture of one source at write counter w: still, unchanged, the one of a moment ago, or a new one.
  private picture(head: Record<string, unknown>, s: Source, w: number, since: number | null, periods: number | null,
    read: () => { l: Float32Array; r: Float32Array } | null): TapAnswer {
    const now = this.now();
    if (w !== s.w) { s.w = w; s.moved = now; }
    else if (now - s.moved >= STILL_MS) return { code: 200, j: { ...head, state: 'still', w } };
    let p = s.picture;
    if (!p || p.periods !== periods || (p.w !== w && now - p.at >= TAP_PICTURE_MS)) {
      const x = read();
      if (x === null) return { code: 200, j: { ...head, state: 'starting' } };
      const fresh = s.fine === null || now - s.fine.at >= TAP_FINE_MS || s.fine.value.spectrum.db.length === 0;
      if (fresh) s.fine = { at: now, value: fineOf(x.l, x.r) };
      p = s.picture = { w, at: now, periods, value: analyseTap(x.l, x.r, s.memory, periods, s.fine!.value, w) };
    }
    if (since === p.w) return { code: 200, j: { ...head, state: 'live', w: p.w, unchanged: true } };
    return { code: 200, j: { ...head, state: 'live', w: p.w, rate: 48000, ...p.value } };
  }

  // A slot the core still runs though nobody holds it (the page server restarted): switch it off.
  private clearStrays(ring: (RingSlot | null)[]): void {
    ring.forEach((r, i) => {
      if (i >= this.leases.length || this.leases[i] || !r || r.kind === TAP_KIND.off || this.now() - this.offSent[i] < RESEND_MS) return;
      this.offSent[i] = this.now();
      this.deps.send(off(i));
    });
  }

  private release(slot: number): void {
    this.leases[slot] = null;
    this.offSent[slot] = this.now();
    this.deps.send(off(slot));
  }

  private sweep(): void {
    const now = this.now();
    this.leases.forEach((l, i) => {
      if (!l) return;
      for (const [holder, until] of l.holders) if (until <= now) l.holders.delete(holder);
      if (l.holders.size === 0) this.release(i);
    });
    if (this.timer && this.leases.every((l) => l === null)) { clearInterval(this.timer); this.timer = null; }
  }

  /** At the stop of the page server: the core writes for nobody afterwards. */
  close(): void {
    this.leases.forEach((l, i) => { if (l) this.release(i); });
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }
}
