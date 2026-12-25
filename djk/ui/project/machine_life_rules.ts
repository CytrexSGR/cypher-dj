// The musical rules of LIFE (machine_life.ts): a varied copy of one cell for one variation. Pure and deterministic: every decision is a draw from
// (seed, track, slot, variation, what is decided, where), so the same setting gives the same pattern, byte for byte.
// Turning the amount up only adds changes: a change happens when its draw lies under a count that grows with the amount, and the candidates are taken in
// the order of their draws. The pattern drifts further from what was written, it does not get reshuffled.
//   line   bass voices, RB-338 units and one-note synth tracks: root and rhythm stay; octave, accent, slide, neighbouring notes of the scale
//   drum   drum graphs and TAKT tracks: kick, the hits on the beat and the offbeat pulse stay below 60 percent; velocity, ghosts, drops, small shifts,
//          rolls, same density
//   chord  synth tracks with chords: the inversion changes, never the notes of the chord
//   break  a TAKT track that plays slices: slices of the same kind change places
// The accent and slide rules of a bass track are those of RANDOM and MUTATE (machine_random.ts).
import type { MaschinenZelle, Note, Tonart } from './model_types.ts';
import { schrittBeats, schrittIndex, zellenSchritte } from './machine_direction.ts';
import { soundingNotes } from './machine_ausrollen.ts';
import type { SpurArt } from './machine_kind.ts';
import { bassNeutral, type BassProfil } from './machine_bass_punkte.ts';
import { gleitetVor, istAn, naechste, nahtKappen, setzeAn, setzeGleiten, setzeVel, tonLeiter, NOTEN_GATE, type ZufallsKontext } from './machine_random.ts';
import { klassen } from '../public/harmonie.js';

/** What a track is to the rules. `takt` (the TAKT voice) and `synth` (any other graph) are decided by the cell: break, drum or line; chord or line. */
export type LifeSort = 'line' | 'drum' | 'takt' | 'synth';
export interface LifeTrack {
  sort: LifeSort; art: SpurArt; profile: BassProfil | null; key?: Tonart;
  /** The first track of a TAKT-16: its preset is the kick. */
  kick: boolean;
  /** TAKT: the position of the knob Mode on the device (k1: 0 one shot, 0.5 grid, 1 slice); the kit of a cell goes before it. */
  mode: number;
  /** A drum graph that is one voice (machine_life_row.ts partOf): its job, whatever note it is played at. */
  part?: Part;
}
/** The job of a lane of drum hits. */
export type Part = 'kick' | 'back' | 'perc';

/** FNV-1a 32 with a mixer: one draw in [0, 1). */
export function draw(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** The threshold below which kick, backbeat and the hits on the beat stay. */
export const LIFE_FREE = 0.6;
const EPS = 1e-6;
const rund = (x: number): number => Math.round(x * 1e9) / 1e9;
const pc = (t: number): number => ((t % 12) + 12) % 12;
const onBeat = (beat: number): boolean => Math.abs(beat - Math.round(beat)) < 1e-6;
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
/** A note that keeps its own trig rules (condition, chance, retrig, loop roll, repeat): the rules change its sound, never its place. */
const fixed = (n: Note): boolean => n.chance !== undefined || n.bed !== undefined || n.retrig !== undefined || n.schleife !== undefined || n.wdh !== undefined;

interface Draws {
  a: number;                                   // amount 0..1
  u: (what: string) => number;                 // one draw of this variation
  /** `x` as a whole number, rounded up with the probability of its fraction; never falls when `x` grows. */
  count: (x: number, what: string) => number;
  /** The first `k` of `list` in the order of their draws (`bias` moves a candidate forward or back); a longer `k` keeps the shorter pick. */
  pick: <T>(list: readonly T[], k: number, key: (x: T) => string, bias?: (x: T) => number) => T[];
}
// the name of a note in the draws: where and what it was WRITTEN (not its id, which a copy of the machine renumbers, and not where a rule moved it)
const written = new WeakMap<Note, string>();
const noteKey = (n: Note): string => written.get(n) ?? `${Math.round(n.beat * 960)}|${n.ton}`;
function draws(a: number, base: string): Draws {
  const u = (what: string): number => draw(`${base}|${what}`);
  return {
    a, u,
    count: (x, what) => (x <= 0 ? 0 : Math.floor(x + u(`count ${what}`))),
    pick: (list, k, key, bias) => {
      if (k <= 0) return [];
      return list.map((x) => ({ x, w: u(key(x)) - (bias?.(x) ?? 0) })).sort((p, q) => p.w - q.w).slice(0, k).map((p) => p.x);
    },
  };
}

/** The cell with what it sounds written as notes: a euclid row is played out and switched off, so a note of it can change like any other. */
export function soundingCell(z: MaschinenZelle): MaschinenZelle {
  const rows = Object.entries(z.zeilen ?? {});
  if (!rows.some(([, r]) => r.euklid)) return z;
  const kept = rows.map(([k, r]) => { const { euklid: _e, ...rest } = r; return [k, rest] as const; }).filter(([, r]) => Object.keys(r).length > 0);
  const { zeilen: _z, ...cell } = z;
  return { ...cell, noten: soundingNotes(z).sort((a, b) => a.beat - b.beat || a.ton - b.ton), ...(kept.length ? { zeilen: Object.fromEntries(kept) } : {}) };
}

interface Cell { z: MaschinenZelle; sb: number; steps: number; fresh: () => string }

// ---------- velocity ----------
// a hit at accent strength stays one, a softer one does not become one
function nudge(n: Note, delta: number): void {
  const v = Math.round(n.vel + delta);
  n.vel = n.vel >= 120 ? clamp(v, 120, 127) : clamp(v, 1, 119);
}

// ---------- drums ----------
/** The job of one lane (the hits of one pitch): the kick, the backbeat (snare, clap on 2 and 4) or percussion. The graph of a single voice says it; in a
 *  kit the note does; else the figure. */
function role(t: LifeTrack, ton: number, hits: Note[], beats: number): Part {
  if (t.kick) return 'kick';
  const onTwoFour = hits.every((n) => onBeat(n.beat) && Math.round(n.beat) % 2 === 1);
  if (t.part) return t.part === 'perc' && onTwoFour ? 'back' : t.part;
  if (t.sort === 'drum') {
    if (ton === 35 || ton === 36) return 'kick';
    if (ton >= 37 && ton <= 40) return 'back';
  }
  if (!hits.every((n) => onBeat(n.beat))) return 'perc';
  if (onTwoFour) return 'back';
  // on the beat from the one on, at least on every other beat: four on the floor or half time
  return hits.some((n) => n.beat < EPS) && hits.length * 2 >= beats ? 'kick' : 'perc';
}
const offbeat = (beat: number): boolean => Math.abs(beat - Math.floor(beat) - 0.5) < EPS;
/** A lane that sits on (nearly) every offbeat eighth, an open hat or the "and" of a hat line: the pulse a dancer misses first. */
const isPulse = (hits: Note[], beats: number): boolean =>
  new Set(hits.filter((n) => offbeat(n.beat)).map((n) => Math.floor(n.beat))).size >= Math.max(1, Math.ceil(Math.floor(beats) * 0.75));

function drums(c: Cell, t: LifeTrack, d: Draws): void {
  const { z, sb, steps } = c, a = d.a, wild = a >= LIFE_FREE;
  const beats = z.laenge_beats;
  const lanes = new Map<number, Note[]>();
  for (const n of z.noten) { const l = lanes.get(n.ton); if (l) l.push(n); else lanes.set(n.ton, [n]); }
  const gone = new Set<Note>();
  const added: Note[] = [];
  for (const [ton, hits] of [...lanes].sort((x, y) => x[0] - y[0])) {
    const r = role(t, ton, hits, beats);
    const pulse = isPulse(hits, beats);
    // what never moves: below 60 percent the whole kick, every hit on the beat and the offbeat pulse; above it only the one
    const stays = (n: Note): boolean => (wild ? n.beat < EPS : r === 'kick' || onBeat(n.beat) || (pulse && offbeat(n.beat)));
    const movable = hits.filter((n) => !stays(n) && !fixed(n));
    const taken = new Set(hits.map((n) => schrittIndex(n.beat, sb)));
    const free = Array.from({ length: steps }, (_, i) => i).filter((i) => !taken.has(i) && !onBeat(i * sb));
    const vels = hits.map((n) => n.vel).sort((x, y) => x - y), middle = vels[Math.floor(vels.length / 2)];
    const length = Math.min(sb, Math.min(...hits.map((n) => n.laenge)));

    const roll = sb < 0.2 || (r === 'kick' && !wild) ? 0 : d.count((r === 'kick' ? a - LIFE_FREE : a - 0.2) * hits.length * 0.12, `roll ${ton}`);
    const rolled = d.pick(movable.filter((n) => n.laenge >= sb - EPS), roll, (n) => `roll ${noteKey(n)}`);
    // ghosts: soft extra hits. Never on the kick, nor beside a pure offbeat pulse; a lone hit (crash, ride on the one) stays alone
    const bare = r === 'kick' || (hits.length < 2 && r !== 'back') || (pulse && !wild && hits.every((n) => offbeat(n.beat)));
    const wanted = bare ? 0 : d.count(a * hits.length * (r === 'back' ? 0.6 : 0.25), `ghost ${ton}`);
    const near = (i: number): number => (hits.some((n) => Math.abs(schrittIndex(n.beat, sb) - i) <= 2) ? 1 : 0);
    const ghosts = d.pick(free, wanted, (i) => `ghost ${ton} at ${i}`, (i) => (r === 'back' ? near(i) * 0.5 : (i % 2) * 0.3));
    // as many hits leave as ghosts and rolls bring, the weak sixteenths first; a lane without a free step breathes by leaving one out now and then
    const out = movable.filter((n) => !rolled.includes(n));
    const drops = d.pick(out, ghosts.length + rolled.length + (free.length === 0 ? d.count(a * hits.length * 0.08, `breathe ${ton}`) : 0),
      (n) => `drop ${noteKey(n)}`, (n) => (schrittIndex(n.beat, sb) % 2) * 0.4);
    for (const n of drops) gone.add(n);
    for (const n of rolled) { n.wdh = 2; n.laenge = sb; }
    for (const i of ghosts) {
      const soft = Math.max(1, Math.round(Math.min(middle, 110) * (0.25 + 0.3 * d.u(`ghost vel ${ton} ${i}`))));
      added.push({ id: c.fresh(), beat: rund(i * sb), laenge: length, ton, vel: soft });
      taken.add(i);
    }
    const left = out.filter((n) => !drops.includes(n));
    // small shifts, more often late than early
    for (const n of d.pick(left, d.count(a * left.length * 0.15, `shift ${ton}`), (x) => `shift ${noteKey(x)}`)) {
      const by = Math.round(4 + 14 * a * d.u(`shift by ${noteKey(n)}`)) * (d.u(`shift dir ${noteKey(n)}`) < 0.7 ? 1 : -1);
      const versatz = clamp((n.versatz ?? 0) + (n.beat < EPS ? Math.abs(by) : by), -95, 95);
      if (versatz !== 0) n.versatz = versatz; else delete n.versatz;
    }
    // above the threshold a hit may also move to the next free step
    if (wild) {
      for (const n of d.pick(left, d.count((a - LIFE_FREE) * left.length * 0.5, `move ${ton}`), (x) => `move ${noteKey(x)}`)) {
        const i = schrittIndex(n.beat, sb), to = [i + 1, i - 1].find((j) => j > 0 && j < steps && !taken.has(j));
        if (to === undefined) continue;
        taken.add(to); n.beat = rund(to * sb);
      }
    }
    if (r === 'kick' && !wild) continue;
    for (const n of hits) {
      if (gone.has(n) || d.u(`vel? ${noteKey(n)}`) >= Math.min(1, 0.3 + a)) continue;
      const span = r === 'kick' || stays(n) ? 10 * a : 4 + 28 * a;
      nudge(n, (d.u(`vel ${noteKey(n)}`) - 0.5) * 2 * span);
    }
  }
  z.noten = [...z.noten.filter((n) => !gone.has(n)), ...added];
}

// ---------- lines ----------
type Lane = { ziel: string; punkte: { beat: number; wert: number; form?: string }[] };
const lanesOf = (z: MaschinenZelle): Lane[] => (z.huellkurven ?? []) as unknown as Lane[];
/** The lane of a step value with a point on `beat` (neutral where there was none): a bass cell without the lane gets it with a point on every note. */
function lanePoint(z: MaschinenZelle, k: ZufallsKontext, alias: string, beat: number): boolean {
  const def = k.profil.bahnen.find((b) => b.alias === alias);
  if (!def) return false;
  const ziel = `geraet.k${def.k}`, list = lanesOf(z);
  let lane = list.find((h) => h.ziel === ziel);
  if (!lane) {
    if (list.length >= 15) return false;   // 16 lanes per cell, one of them may be the slide time the machine writes
    lane = { ziel, punkte: [...new Set(z.noten.map((n) => n.beat))].sort((x, y) => x - y).map((b) => ({ beat: b, wert: bassNeutral(def), form: 'sprung' })) };
    z.huellkurven = [...list, lane] as unknown as MaschinenZelle['huellkurven'];
  }
  if (!lane.punkte.some((q) => Math.abs(q.beat - beat) < EPS)) {
    lane.punkte.push({ beat, wert: bassNeutral(def), form: 'sprung' });
    lane.punkte.sort((x, y) => x.beat - y.beat);
  }
  return true;
}

/** The pitches a neighbour step may use: the key of the project, else the pitches the line itself plays (with the minor pentatonic under a thin one). */
function scale(z: MaschinenZelle, root: number, key?: Tonart): number[] {
  if (key) { const k = klassen(key) as Set<number>; return Array.from({ length: 128 }, (_, t) => t).filter((t) => k.has(pc(t))); }
  const own = new Set(z.noten.map((n) => pc(n.ton)));
  if (own.size < 4) return [...new Set([...tonLeiter(root), ...Array.from({ length: 128 }, (_, t) => t).filter((t) => own.has(pc(t)))])].sort((a, b) => a - b);
  return Array.from({ length: 128 }, (_, t) => t).filter((t) => own.has(pc(t)));
}

// RB-338: accent is the velocity, a slide is a note that reaches over the next start (public/maschine/rb_schritte.js)
const RB_ACCENT = 111;

function line(c: Cell, t: LifeTrack, d: Draws): void {
  const { z, sb } = c, a = d.a;
  if (z.noten.length === 0) return;
  const notes = z.noten;
  const anchor = notes[0];
  const others = notes.slice(1).filter((n) => !fixed(n));
  const root = pc(anchor.ton), pitches = scale(z, root, t.key);
  const m = notes.length - 1;
  const k: ZufallsKontext | null = t.profile ? { profil: t.profile, tonart: t.key, neueId: c.fresh } : null;
  const slides = t.art !== 'bk';

  // rest: only above the threshold and never on the beat; the rhythm skeleton stays
  const rests = d.pick(others.filter((n) => !onBeat(n.beat)), a > LIFE_FREE ? d.count((a - LIFE_FREE) * m * 0.3, 'rest') : 0, (n) => `rest ${noteKey(n)}`);
  // neighbour: one step of the scale; the root keeps its pitch, a note on the beat keeps it below the threshold. Changes of pitch stand out most, so the
  // low end of the knob brings accent and slide and hardly another pitch
  const mayMove = others.filter((n) => !rests.includes(n) && pc(n.ton) !== root && (a >= LIFE_FREE || !onBeat(n.beat)));
  for (const n of d.pick(mayMove, d.count((a - 0.1) * m * 0.2, 'tone'), (x) => `tone ${noteKey(x)}`)) {
    const dir = d.u(`tone dir ${noteKey(n)}`) < 0.5 ? -1 : 1;
    const i = pitches.indexOf(n.ton);
    if (i >= 0) n.ton = pitches[i + dir] ?? pitches[i - dir] ?? n.ton;
    else n.ton = pitches.find((p) => p > n.ton) ?? n.ton;
  }
  for (const n of d.pick(others.filter((x) => !rests.includes(x)), d.count((a - 0.15) * m * 0.22, 'octave'), (x) => `octave ${noteKey(x)}`)) {
    const by = d.u(`octave dir ${noteKey(n)}`) < 0.4 ? -12 : 12;
    n.ton = n.ton + by > 127 || n.ton + by < 0 ? n.ton - by : n.ton + by;
  }
  if (rests.length > 0) {
    z.noten = z.noten.filter((n) => !rests.includes(n));
    const gone = rests.map((n) => n.beat).filter((b) => !z.noten.some((n) => Math.abs(n.beat - b) < EPS));
    if (z.huellkurven) {
      for (const lane of lanesOf(z)) lane.punkte = lane.punkte.filter((q) => q.form !== 'sprung' || !gone.some((b) => Math.abs(b - q.beat) < EPS));
      z.huellkurven = lanesOf(z).filter((l) => l.punkte.length > 0) as unknown as MaschinenZelle['huellkurven'];
    }
  }
  const rest = others.filter((n) => !rests.includes(n));
  // accent
  for (const n of d.pick(rest, d.count(a * m * 0.3, 'accent'), (x) => `accent ${noteKey(x)}`)) {
    if (k) {
      if (!lanePoint(z, k, 'acc', n.beat)) continue;
      const on = !istAn(z, k, 'acc', n.beat);
      setzeAn(z, k, 'acc', n.beat, on);
      setzeVel(n, k, on, !on);
    } else if (t.art === 'rb') n.vel = n.vel >= RB_ACCENT ? 100 : 127;
    else n.vel = n.vel >= 112 ? 80 : 127;
  }
  // slide into the next note of another pitch
  if (slides) {
    const gate = rund(sb * NOTEN_GATE);
    for (const n of d.pick(rest, d.count(a * m * 0.2, 'slide'), (x) => `slide ${noteKey(x)}`)) {
      const next = naechste(z, n.beat);
      if (!next) continue;
      if (k) {
        if (!lanePoint(z, k, 'slide', next.beat) || !lanePoint(z, k, 'slide', n.beat)) continue;
        const on = !gleitetVor(z, k, n);
        setzeGleiten(z, k, n, on);
        n.laenge = on ? rund(next.beat - n.beat + gate) : Math.min(n.laenge, gate);
      } else {
        const on = !(n.beat + n.laenge > next.beat + EPS);
        n.laenge = on ? rund(next.beat - n.beat + sb / 4) : Math.min(n.laenge, sb / 2);
      }
    }
    if (k) nahtKappen(z, k, sb);
  } else {
    for (const n of rest) if (d.u(`vel? ${noteKey(n)}`) < a) nudge(n, (d.u(`vel ${noteKey(n)}`) - 0.5) * 36 * a);
  }
}

// ---------- chords ----------
function chords(c: Cell, d: Draws): void {
  const { z } = c, a = d.a;
  const groups = new Map<number, Note[]>();
  for (const n of z.noten) { const k = Math.round(n.beat * 960); const g = groups.get(k); if (g) g.push(n); else groups.set(k, [n]); }
  const all = [...groups].sort((x, y) => x[0] - y[0]);
  const isChord = (g: Note[]): boolean => new Set(g.map((n) => n.ton)).size >= 2;
  const list = all.filter(([, g]) => isChord(g));
  const turn = ([at, g]: [number, Note[]], round: string): void => {
    const up = d.u(`turn dir ${round} ${at}`) < 0.5;
    for (const dir of up ? [1, -1] : [-1, 1]) {
      // up: the lowest note an octave higher; down: the highest an octave lower. The notes of the chord stay the same.
      const n = g.reduce((best, x) => (dir > 0 ? x.ton < best.ton : x.ton > best.ton) ? x : best);
      const to = n.ton + 12 * dir;
      if (to < 0 || to > 127 || g.some((x) => x.ton === to)) continue;
      n.ton = to;
      return;
    }
  };
  const turned = d.pick(list, d.count(a * list.length * 0.4, 'turn'), ([at]) => `turn ${at}`);
  for (const g of turned) turn(g, 'a');
  for (const g of d.pick(turned, d.count((a - 0.5) * turned.length * 0.6, 'turn again'), ([at]) => `turn again ${at}`)) turn(g, 'b');
  for (const [at, g] of all) {
    if (d.u(`vel? ${at}`) >= a) continue;
    const delta = (d.u(`vel ${at}`) - 0.5) * 2 * 14 * a;
    for (const n of g) nudge(n, delta);
  }
}

// ---------- breaks ----------
const SLICE_LANE = 'geraet.k5';
const SLICES_GRID = 15;   // the knob Slice: position = slice / 15
/** The kind of a slice by where it sat in the break (16 slices to a bar): the one and the three, the backbeat, the other eighths, the sixteenths. */
export const sliceKind = (s: number): number => { const i = s % 16; return i === 0 || i === 8 ? 0 : i === 4 || i === 12 ? 1 : i % 2 === 0 ? 2 : 3; };

function breaks(c: Cell, d: Draws): void {
  const { z, sb } = c, a = d.a;
  const lane = lanesOf(z).find((h) => h.ziel === SLICE_LANE);
  const movable = z.noten.filter((n) => n.beat >= EPS && !fixed(n));
  const k = d.count(a * movable.length * 0.4, 'slice');
  if (lane) {
    // grid: the slice is the step value of the knob Slice
    const slice = (v: number): number => Math.round(v * SLICES_GRID);
    const palette = [...new Set(lane.punkte.map((q) => q.wert))].sort((x, y) => x - y);
    for (const n of d.pick(movable, k, (x) => `slice ${noteKey(x)}`)) {
      const q = lane.punkte.find((p) => Math.abs(p.beat - n.beat) < EPS);
      if (!q) continue;
      const like = palette.filter((v) => v !== q.wert && sliceKind(slice(v)) === sliceKind(slice(q.wert)));
      if (like.length) q.wert = like[Math.floor(d.u(`slice to ${noteKey(n)}`) * like.length)];
    }
  } else {
    // slice mode: the pitch names the slice, 0..63 forward and 64..127 the same slices reversed; the direction of the hit stays
    const palette = [...new Set(z.noten.map((n) => n.ton % 64))].sort((x, y) => x - y);
    for (const n of d.pick(movable, k, (x) => `slice ${noteKey(x)}`)) {
      const s = n.ton % 64;
      const like = palette.filter((v) => v !== s && sliceKind(v) === sliceKind(s));
      if (like.length) n.ton = n.ton - s + like[Math.floor(d.u(`slice to ${noteKey(n)}`) * like.length)];
    }
  }
  const off = movable.filter((n) => !onBeat(n.beat));
  if (sb >= 0.2) {
    const long = off.filter((x) => x.laenge >= sb - EPS);
    for (const n of d.pick(long, d.count((a - 0.2) * off.length * 0.15, 'roll'), (x) => `roll ${noteKey(x)}`)) { n.wdh = 2; n.laenge = sb; }
  }
  for (const n of off) if (d.u(`vel? ${noteKey(n)}`) < Math.min(1, 0.2 + a)) nudge(n, (d.u(`vel ${noteKey(n)}`) - 0.5) * 2 * (4 + 24 * a));
}

// ---------- the cell ----------
// A playback build makes thousands of variants, so the copy and the comparison touch only what the rules may change: the notes and the step values.
function copyForRules(z: MaschinenZelle): MaschinenZelle {
  const copy: MaschinenZelle = { ...z, noten: z.noten.map((n) => ({ ...n })) };
  if (z.huellkurven) copy.huellkurven = lanesOf(z).map((h) => ({ ...h, punkte: h.punkte.map((q) => ({ ...q })) })) as unknown as MaschinenZelle['huellkurven'];
  return copy;
}
const sameFields = (a: object, b: object): boolean => {
  const keys = Object.keys(a) as (keyof typeof a)[];
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
};
function unchanged(a: MaschinenZelle, b: MaschinenZelle): boolean {
  if (a.noten.length !== b.noten.length || !a.noten.every((n, i) => sameFields(n, b.noten[i]))) return false;
  const x = lanesOf(a), y = lanesOf(b);
  return x.length === y.length && x.every((h, i) => h.ziel === y[i].ziel && h.punkte.length === y[i].punkte.length
    && h.punkte.every((q, j) => sameFields(q, y[i].punkte[j])));
}

/** Which rules a cell of this track gets. */
export function rulesFor(z: MaschinenZelle, t: LifeTrack): 'line' | 'drum' | 'chord' | 'break' {
  if (t.sort === 'line' || t.sort === 'drum') return t.sort;
  const pitches = new Set(z.noten.map((n) => n.ton)).size;
  if (t.sort === 'takt') {
    // a turn of the Mode knob and `kit k1 1` are stored in the cell, a preset on the device
    if ((z.regler?.k1 ?? t.mode) >= 0.25 && (pitches > 1 || lanesOf(z).some((h) => h.ziel === SLICE_LANE))) return 'break';
    return pitches > 1 ? 'line' : 'drum';
  }
  const starts = new Map<number, Set<number>>();
  for (const n of z.noten) { const k = Math.round(n.beat * 960); (starts.get(k) ?? starts.set(k, new Set()).get(k)!).add(n.ton); }
  return [...starts.values()].some((s) => s.size >= 2) ? 'chord' : 'line';
}

/**
 * The cell of `variation` (0 = the stored pattern): the same object when nothing changes, else a new cell with its sounding notes written out.
 * `amount` 0..100. `seed`, `slot` and `track` (1-based) name the draws.
 */
export function lifeCell(z: MaschinenZelle, t: LifeTrack,
  o: { amount: number; seed?: number; slot: number; track: number; variation: number }): MaschinenZelle {
  if (o.variation <= 0 || o.amount <= 0 || (z.noten.length === 0 && !z.zeilen)) return z;
  const sounding = soundingCell(z);
  if (sounding.noten.length === 0) return z;
  const cell = copyForRules(sounding);
  cell.noten.sort((a, b) => a.beat - b.beat || a.ton - b.ton);
  for (const n of cell.noten) written.set(n, noteKey(n));
  let next = 0;
  const c: Cell = { z: cell, sb: schrittBeats(cell), steps: zellenSchritte(cell), fresh: () => `life${next++}` };
  const d = draws(Math.min(1, o.amount / 100), `${o.seed ?? 0}|${o.track}|${o.slot}|${o.variation}`);
  const rules = rulesFor(sounding, t);
  if (rules === 'drum') drums(c, t, d);
  else if (rules === 'chord') chords(c, d);
  else if (rules === 'break') breaks(c, d);
  // a melodic TAKT track has no accent or slide: its line is pitch and velocity
  else line(c, t.sort === 'takt' ? { ...t, art: 'bk', profile: null } : t, d);
  cell.noten.sort((a, b) => a.beat - b.beat || a.ton - b.ton);
  return unchanged(cell, sounding) ? z : cell;
}
