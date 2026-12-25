// Mix round part 2: note proposals (pure). For ONE instrument track, `notenVarianten` reads the MIDI notes that sound in the loop range and builds
// candidates, each ONE musical move a listener hears within a bar, as ordinary project commands (noten_aendern / noten_loeschen / noten_neu on the
// existing clips). Deterministic, no randomness, no I/O. Moved or new pitches stay in the scale: the project key, the harmony lane at that beat, or
// (without both) the pitch set of the clip itself. A move that changes nothing is left out. Intent: fewer, longer notes and contour over busier lines.
// @ts-ignore plain JS module of the production page (the scales of the project key)
import { klassen } from '../public/harmonie.js';
import type { MidiClip, Note, Projekt, Spur, Tonart } from './model.ts';
import { clipBpm } from './tempo_rechnung.ts';

export const NOTEN_ARTEN = ['referenz', 'luft', 'legato', 'oktave', 'synkope', 'antwort', 'akzent'] as const;
export type NotenArt = typeof NOTEN_ARTEN[number];
export type Befehl = Record<string, unknown>;
export interface NotenKandidat { art: NotenArt; text: string; befehle: Befehl[] }
export interface NotenOptionen { arten?: readonly NotenArt[]; groove?: GrooveRef }

/** The rhythm of a reference role as the move `referenz` takes it: per reference bar the onsets (beat 0..3.75 in the bar, length in beats, velocity,
 *  micro timing in ms against the grid). Made from the groove result file of the studio (werkstatt.referenz_groove, schema 1: bass.noten and, from
 *  version 2, melodie.noten, both optional). `bass` and `melodie` are the two roles; a role the file does not hold is absent. */
export interface GrooveBar { beat: number; laenge: number; vel: number; versatz_ms: number }
export type GrooveRolle = 'bass' | 'melodie';
export interface GrooveRef { name: string; bass?: GrooveBar[][]; melodie?: GrooveBar[][] }
export class GrooveFehler extends Error {}
const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** The note list of one role (field `noten` of `bass` / `melodie`) as bars; undefined when the role is absent or empty, GrooveFehler on a malformed note. */
function rolleVon(noten: unknown, was: string): GrooveBar[][] | undefined {
  if (!Array.isArray(noten) || noten.length === 0) return undefined;
  const nach = new Map<number, GrooveBar[]>();
  for (const n of noten as Record<string, unknown>[]) {
    if (!ok(n?.takt) || !ok(n.beat) || !ok(n.laenge) || !ok(n.vel) || n.beat < 0 || n.beat >= 4 || n.laenge <= 0) {
      throw new GrooveFehler(`the groove file has a malformed ${was} note`);
    }
    const vel = Math.max(1, Math.min(127, Math.round(n.vel)));
    nach.set(n.takt, [...(nach.get(n.takt) ?? []), { beat: n.beat, laenge: n.laenge, vel, versatz_ms: ok(n.versatz_ms) ? n.versatz_ms : 0 }]);
  }
  return [...nach].sort((a, b) => a[0] - b[0]).map(([, v]) => v.sort((a, b) => a.beat - b.beat));
}
/** The groove result file (parsed JSON) as GrooveRef; throws GrooveFehler when it holds neither bass notes (bass.noten) nor melody notes (melodie.noten). */
export function grooveVonDatei(j: unknown, name: string): GrooveRef {
  const o = j as { bass?: { noten?: unknown }; melodie?: { noten?: unknown }; name?: unknown } | null;
  const bass = rolleVon(o?.bass?.noten, 'bass'), melodie = rolleVon(o?.melodie?.noten, 'melody');
  if (bass === undefined && melodie === undefined) {
    throw new GrooveFehler('the groove file holds no bass notes (bass.noten) and no melody notes (melodie.noten)');
  }
  const n = o?.name;
  return { name: typeof n === 'string' && n !== '' ? n : name, ...(bass ? { bass } : {}), ...(melodie ? { melodie } : {}) };
}

const EPS = 1e-6;
const MAX_KANDIDATEN = 6;
const gleich = (a: number, b: number): boolean => Math.abs(a - b) < EPS;
const pk = (ton: number): number => ((ton % 12) + 12) % 12;

/** What a move does to one clip: field changes of existing notes, notes to delete, new notes (no ids: the command draws them). */
interface Aenderung { setze: Map<string, Partial<Note>>; weg: Set<string>; neu: Omit<Note, 'id'>[] }
const leer = (): Aenderung => ({ setze: new Map(), weg: new Set(), neu: [] });
const leerer = (a: Aenderung): boolean => a.setze.size === 0 && a.weg.size === 0 && a.neu.length === 0;

/** One MIDI clip as the moves see it: the notes inside the window [w0, w1) (clip beats) that sound, and the bar grid of the window.
 * `ort` gives the project beat where a content beat of the window sounds (harmony and tempo are looked up there). */
interface Ansicht { clip: MidiClip; inhalt: number; w0: number; w1: number; takt: number; takte: number; aktiv: Note[]; ort: (beat: number) => number }
const takt = (p: Projekt): number => (p.taktart[0] * 4) / p.taktart[1];
const takteVon = (a: Ansicht, n: Note): number => Math.floor((n.beat - a.w0 + EPS) / a.takt);
const nachBeat = (n: Note[]): Note[] => [...n].sort((x, y) => x.beat - y.beat || x.ton - y.ton);

/** The part [w0, w1) of the clip content that the project loop plays (null = none of it). A looped clip folds the range by its loop length; a range
 * that runs over the loop end takes the whole loop. */
function fenster(p: Projekt, c: MidiClip): Pick<Ansicht, 'inhalt' | 'w0' | 'w1' | 'ort'> | null {
  const inhalt = c.loop_beats ?? c.laenge_beats;
  const ab = (versatz: number) => (beat: number): number => c.start_beat + versatz + beat;
  if (!p.loop.an) return { inhalt, w0: 0, w1: inhalt, ort: ab(0) };
  const a = Math.max(0, p.loop.von_beat - c.start_beat), b = Math.min(c.laenge_beats, p.loop.bis_beat - c.start_beat);
  if (b <= a) return null;
  if (c.loop_beats == null) return { inhalt, w0: a, w1: b, ort: ab(0) };
  const r = a % inhalt, durch = ab(a - r);                                    // the pass in which the range starts
  if (r + (b - a) <= inhalt + EPS) return { inhalt, w0: r, w1: r + (b - a), ort: durch };
  return { inhalt, w0: 0, w1: inhalt, ort: (beat) => durch(beat < r - EPS ? beat + inhalt : beat) };   // what lies before r sounds in the next pass
}

/** The clips of the track that sound in the loop range (the whole clip when the loop is off), linked pattern members once (a content command fans out). */
function ansichten(p: Projekt, s: Spur): Ansicht[] {
  const aus: Ansicht[] = [], gesehen = new Set<string>();
  for (const c of s.clips) {
    if (c.art !== 'midi' || c.ruht || (c.verbund !== undefined && gesehen.has(c.verbund))) continue;
    const f = fenster(p, c);
    if (!f) continue;
    const { inhalt, w0, w1, ort } = f;
    const aktiv = nachBeat(c.noten.filter((n) => n.beat >= w0 - EPS && n.beat < w1 - EPS));
    if (aktiv.length === 0) continue;
    if (c.verbund !== undefined) gesehen.add(c.verbund);
    const t = takt(p);
    aus.push({ clip: c, inhalt, w0, w1, takt: t, takte: Math.max(1, Math.ceil((w1 - w0) / t - EPS)), aktiv, ort });
  }
  return aus;
}

/** The number of notes of the track that sound in the loop range (0 = nothing to propose). */
export function aktiveNotenZahl(p: Projekt, s: Spur): number {
  return ansichten(p, s).reduce((z, a) => z + a.aktiv.length, 0);
}

/** The notes at the first / last onset of a sorted list. */
const beiBeat = (n: Note[], beat: number): Note[] => n.filter((x) => gleich(x.beat, beat));

// ---- the scale at a place ----
interface Skala { klassen: Set<number>; wurzel: number }
function skalaVon(p: Projekt, a: Ansicht, beat: number): Skala {
  const abs = a.ort(beat);
  let t: Tonart | undefined = p.tonart;
  const lane = p.harmonie?.eintraege.filter((e) => e.beat <= abs + EPS) ?? [];
  if (lane.length > 0) { const e = lane.reduce((x, y) => (y.beat >= x.beat ? y : x)); t = { grundton: e.grundton, skala: e.skala }; }
  if (t !== undefined) return { klassen: klassen(t) as Set<number>, wurzel: t.grundton };
  // fallback: the pitch set of the clip; its most used pitch class (lowest on a tie) stands for the root
  const zaehl = new Map<number, number>();
  for (const n of a.clip.noten) zaehl.set(pk(n.ton), (zaehl.get(pk(n.ton)) ?? 0) + 1);
  let wurzel = pk(a.aktiv[0].ton), best = -1;
  for (const [k, z] of [...zaehl].sort((x, y) => x[0] - y[0])) if (z > best) { best = z; wurzel = k; }
  return { klassen: new Set(zaehl.keys()), wurzel };
}
/** The nearest pitch to `ton` whose class is in `klassenMenge` (a tie goes down, the darker choice), within 0..127. */
function naechster(ton: number, menge: ReadonlySet<number>): number {
  for (let d = 0; d < 12; d++) {
    if (ton - d >= 0 && menge.has(pk(ton - d))) return ton - d;
    if (ton + d <= 127 && menge.has(pk(ton + d))) return ton + d;
  }
  return ton;
}

// ---- the moves ----
type Zug = (p: Projekt, s: Spur, a: Ansicht) => Aenderung;

// luft: drop the fast filler notes. Per beat the first onset stays whatever it is; the other onsets of that beat that are off the 1/8 grid go.
// At least half of the notes in the window stay (the earliest drops count first).
const luft: Zug = (_p, _s, a) => {
  const aus = leer(), nach = new Map<number, Note[]>();
  for (const n of a.aktiv) { const k = Math.floor(n.beat + EPS); nach.set(k, [...(nach.get(k) ?? []), n]); }
  const kandidaten: Note[] = [];
  for (const g of nach.values()) {
    const erste = g[0].beat;
    for (const n of g) if (!gleich(n.beat, erste) && !gleich(n.beat * 2, Math.round(n.beat * 2))) kandidaten.push(n);
  }
  for (const n of kandidaten.slice(0, Math.floor(a.aktiv.length / 2))) aus.weg.add(n.id);
  return aus;
};

// legato: monophonic lines only (every onset alone); each note lasts until the next onset, at most 2 beats
const legato: Zug = (_p, _s, a) => {
  const aus = leer(), n = a.aktiv;
  for (let i = 1; i < n.length; i++) if (gleich(n[i].beat, n[i - 1].beat)) return aus;
  n.forEach((x, i) => {
    const gap = (i + 1 < n.length ? n[i + 1].beat : a.w1) - x.beat;
    const neu = x.laenge > gap + EPS ? gap : Math.max(x.laenge, Math.min(gap, 2));
    if (neu > EPS && !gleich(neu, x.laenge)) aus.setze.set(x.id, { laenge: neu });
  });
  return aus;
};

// oktave: the second half of the phrase (the second half of the bar when the window is one bar) one octave up or down, so that the track stays inside
// its played range +-12; with both possible, the move goes to the side where the line has more room
const oktave: Zug = (_p, s, a) => {
  const aus = leer();
  const grenze = a.takte >= 2 ? a.w0 + Math.ceil(a.takte / 2) * a.takt : a.w0 + (a.w1 - a.w0) / 2;
  const zweite = a.aktiv.filter((n) => n.beat >= grenze - EPS), erste = a.aktiv.filter((n) => n.beat < grenze - EPS);
  if (zweite.length === 0 || erste.length === 0) return aus;
  const alle = s.clips.flatMap((c) => (c.art === 'midi' ? c.noten : []));
  const lo = Math.min(...alle.map((n) => n.ton)) - 12, hi = Math.max(...alle.map((n) => n.ton)) + 12;
  const passt = (d: number): boolean => zweite.every((n) => n.ton + d >= Math.max(0, lo) && n.ton + d <= Math.min(127, hi));
  const mitte = (Math.min(...alle.map((n) => n.ton)) + Math.max(...alle.map((n) => n.ton))) / 2;
  const mittel = zweite.reduce((z, n) => z + n.ton, 0) / zweite.length;
  const wunsch = mittel < mitte ? [12, -12] : [-12, 12];
  const d = wunsch.find(passt);
  if (d === undefined) return aus;
  for (const n of zweite) aus.setze.set(n.id, { ton: n.ton + d });
  return aus;
};

// synkope: in every second bar the notes that sit on a beat move a 16th earlier (an anticipation)
const synkope: Zug = (_p, _s, a) => {
  const aus = leer();
  for (const n of a.aktiv) {
    if (takteVon(a, n) % 2 !== 1) continue;
    const r = n.beat - a.w0;
    if (!gleich(r, Math.round(r)) || n.beat - 0.25 < 0) continue;
    aus.setze.set(n.id, { beat: n.beat - 0.25 });
  }
  return aus;
};

// antwort: a phrase of 2^n bars whose second half repeats the first (the question) gets a different closing tone: the last onset of the second half
// goes to the root when the question did not end there, else to the fifth (or the nearest other tone of the scale). Phrases whose halves differ are left alone.
const antwort: Zug = (p, _s, a) => {
  const aus = leer();
  let phrase = 1;
  while (phrase * 2 <= a.takte) phrase *= 2;
  if (phrase < 2) return aus;
  const h = phrase / 2, laenge = h * a.takt;
  const erste = a.aktiv.filter((n) => n.beat < a.w0 + laenge - EPS);
  const zweite = a.aktiv.filter((n) => n.beat >= a.w0 + laenge - EPS && n.beat < a.w0 + 2 * laenge - EPS);
  if (erste.length === 0 || erste.length !== zweite.length) return aus;
  const kenn = (n: Note, d: number): string => `${Math.round((n.beat - d) * 1000)}/${n.ton}/${Math.round(n.laenge * 1000)}`;
  const k1 = erste.map((n) => kenn(n, 0)).sort(), k2 = zweite.map((n) => kenn(n, laenge)).sort();
  if (k1.some((k, i) => k !== k2[i])) return aus;
  const letzte = beiBeat(zweite, zweite[zweite.length - 1].beat), davor = beiBeat(erste, erste[erste.length - 1].beat);
  const s = skalaVon(p, a, letzte[0].beat);
  const hoch = (n: Note[]): number => Math.max(...n.map((x) => x.ton));
  const aktuell = hoch(letzte);
  const wurzelKlasse = pk(s.wurzel), quinte = pk(s.wurzel + 7);
  const ziele = pk(hoch(davor)) !== wurzelKlasse ? [wurzelKlasse] : [quinte];
  let ziel = naechster(aktuell, new Set(ziele.filter((z) => s.klassen.has(z))));
  if (ziel === aktuell || !s.klassen.has(pk(ziel))) {
    const andere = new Set([...s.klassen].filter((k) => k !== pk(aktuell)));
    if (andere.size === 0) return aus;
    ziel = naechster(aktuell, andere);
  }
  if (ziel === aktuell) return aus;
  const d = ziel - aktuell;
  for (const n of letzte) {
    const neu = n.ton === aktuell ? ziel : naechster(n.ton + d, s.klassen);
    if (neu !== n.ton) aus.setze.set(n.id, { ton: neu });
  }
  return aus;
};

// akzent: groove by velocity: the off-beat 16ths are accents (+10), every other note 20 softer; needs both kinds of notes
const akzent: Zug = (_p, _s, a) => {
  const aus = leer();
  const ist16 = (n: Note): boolean => gleich(((n.beat - a.w0) % 0.5 + 0.5) % 0.5, 0.25);
  if (!a.aktiv.some(ist16) || a.aktiv.every(ist16)) return aus;
  for (const n of a.aktiv) {
    const v = ist16(n) ? Math.min(127, n.vel + 10) : Math.max(1, n.vel - 20);
    if (v !== n.vel) aus.setze.set(n.id, { vel: v });
  }
  return aus;
};

// referenz: the rhythm of a reference role (bass or melody, see `grooveRolle`) on the notes of the track. The pitches stay: every note of the track,
// in order, no pitch dropped, none added (the note count of every bar is unchanged; notes that sound together stay together as one event).
// Per bar the reference bar (they cycle over the bars of the window) gives the onsets, lengths and velocities, plus the micro timing capped at
// +-VERSATZ_MAX_MS (the measured values contain the sidechain lag of the reference and detector bias, they are no feel to copy 1:1).
//   n events in the bar of the track, r onsets in the reference bar:
//   r >= n: the first event takes the first reference onset (the nearest to beat 1), the others take n-1 reference onsets spread evenly over the rest
//   r <  n: all r reference onsets are used, the n-r missing times are the track's own onsets (own length, velocity), taken in order and skipping any
//           that falls on a taken time; if that does not give enough, free 16ths are added; the events take the times in order
// So the first event always sits on the earliest time of the union: on beat 1 if the track had a note there, else at the reference's first onset.
// A bar without notes stays empty, a reference without bars (role absent) leaves the move out.
export const VERSATZ_MAX_MS = 15;
interface Zeit { beat: number; laenge: number; vel: number; versatz_ms: number; eigen: boolean }
const referenz = (bars: GrooveBar[][]): Zug => (p, _s, a) => {
  const aus = leer();
  if (bars.length === 0 || a.takt < 4 - EPS) return aus;
  const proBar: Note[][] = Array.from({ length: a.takte }, () => []);
  for (const n of a.aktiv) proBar[Math.min(a.takte - 1, takteVon(a, n))].push(n);
  const neu: Omit<Note, 'id'>[] = [];
  proBar.forEach((noten, b) => {
    if (noten.length === 0) return;
    const schrittMs = 15000 / clipBpm(p, a.ort(a.w0 + b * a.takt));   // a 16th in ms at the tempo of this bar
    const ereignisse: Note[][] = [];                                    // notes that start together
    for (const n of noten) {
      const e = ereignisse[ereignisse.length - 1];
      if (e !== undefined && gleich(e[0].beat, n.beat)) e.push(n); else ereignisse.push([n]);
    }
    const ref = bars[b % bars.length], n = ereignisse.length, r = ref.length;
    const eigen = ereignisse.map((e): Zeit => ({ beat: e[0].beat - a.w0 - b * a.takt, laenge: e[0].laenge, vel: e[0].vel, versatz_ms: 0, eigen: true }));
    const vonRef = (x: GrooveBar): Zeit => ({ ...x, versatz_ms: Math.max(-VERSATZ_MAX_MS, Math.min(VERSATZ_MAX_MS, x.versatz_ms)), eigen: false });
    let zeiten: Zeit[];
    if (r >= n) {
      zeiten = n === 1 ? [vonRef(ref[0])] : Array.from({ length: n }, (_, k) => vonRef(ref[Math.round((k * (r - 1)) / (n - 1))]));
    } else {
      zeiten = ref.map(vonRef);
      for (const z of eigen) {
        if (zeiten.length >= n) break;
        if (!zeiten.some((t) => gleich(t.beat, z.beat))) zeiten.push(z);
      }
      for (let s = 0; zeiten.length < n && s < 16; s++) {                // fill with free 16ths (only when the own onsets coincide with the reference)
        if (!zeiten.some((t) => gleich(t.beat, s / 4))) zeiten.push({ beat: s / 4, laenge: 0.25, vel: eigen[0].vel, versatz_ms: 0, eigen: true });
      }
      zeiten.sort((x, y) => x.beat - y.beat);
    }
    zeiten.forEach((z, j) => {
      const beat = a.w0 + b * a.takt + z.beat;
      if (beat >= a.w1 - EPS) return;
      const bisNaechste = (j + 1 < zeiten.length ? zeiten[j + 1].beat : a.takt) - z.beat;
      const laenge = Math.max(0.0625, Math.min(z.laenge, bisNaechste, a.w1 - beat));
      const versatz = Math.round((z.versatz_ms / schrittMs) * 100);
      for (const q of ereignisse[j]) {
        neu.push({ beat, laenge: Math.round(laenge * 1e4) / 1e4, ton: q.ton, vel: z.vel, ...(versatz !== 0 ? { versatz } : {}) });
      }
    });
  });
  const kenn = (n: { beat: number; laenge: number; ton: number; vel: number; versatz?: number }): string =>
    `${Math.round(n.beat * 1e3)}/${n.ton}/${Math.round(n.laenge * 1e3)}/${n.vel}/${n.versatz ?? 0}`;
  const alt = a.aktiv.map(kenn).sort(), nu = neu.map(kenn).sort();
  if (alt.length === nu.length && alt.every((k, i) => k === nu[i])) return aus;
  for (const n of a.aktiv) aus.weg.add(n.id);
  aus.neu.push(...neu);
  return aus;
};

/** The reference role that fits the track: bass when the median pitch of its notes is below 48 (C3) or its device / graph name contains "bass",
 *  else melody. */
export function grooveRolle(s: Spur): GrooveRolle {
  const g = s.geraet as { name?: string; graph?: string } | undefined;
  if (/bass/i.test(`${g?.name ?? ''} ${g?.graph ?? ''}`)) return 'bass';
  const ton = s.clips.flatMap((c) => (c.art === 'midi' ? c.noten.map((n) => n.ton) : [])).sort((x, y) => x - y);
  if (ton.length === 0) return 'melodie';
  const m = ton.length % 2 === 1 ? ton[(ton.length - 1) / 2] : (ton[ton.length / 2 - 1] + ton[ton.length / 2]) / 2;
  return m < 48 ? 'bass' : 'melodie';
}

const ZUEGE: Record<Exclude<NotenArt, 'referenz'>, { zug: Zug; text: string }> = {
  luft: { zug: luft, text: 'Thin out: drop the fast filler notes, keep the beat' },
  legato: { zug: legato, text: 'Longer, connected notes' },
  oktave: { zug: oktave, text: 'Second half of the phrase an octave away' },
  synkope: { zug: synkope, text: 'Anticipate the beats of every second bar by a 16th' },
  antwort: { zug: antwort, text: 'Answer: the second half closes on another tone' },
  akzent: { zug: akzent, text: 'Groove: accent the off-beat 16ths, the rest softer' },
};

/** The project commands of a change of one clip. */
function befehleVon(clip: MidiClip, x: Aenderung): Befehl[] {
  const b: Befehl[] = [];
  if (x.setze.size > 0) b.push({ befehl: 'noten_aendern', clip_id: clip.id, noten: [...x.setze].map(([id, f]) => ({ id, ...f })) });
  if (x.weg.size > 0) b.push({ befehl: 'noten_loeschen', clip_id: clip.id, ids: [...x.weg] });
  if (x.neu.length > 0) b.push({ befehl: 'noten_neu', clip_id: clip.id, noten: x.neu });
  return b;
}

/** On a drum track a pitch names a drum (kit pad or drum graph note), so only the moves that keep every pitch apply. */
export const TROMMEL_ARTEN: readonly NotenArt[] = ['luft', 'synkope', 'akzent'];
export function istTrommelSpur(s: Spur): boolean {
  const g = s.geraet as { name?: string; graph?: string } | undefined;
  if (!g) return false;
  if (g.name === 'kit') return true;
  return g.name === 'bk' && typeof g.graph === 'string' && /(^|-)(drums?|kit|909|808|perc)(-|$)/.test(g.graph);
}

/** Candidates for the track: one per move that changes something, in the order of NOTEN_ARTEN, at most 6. The project is not changed. */
export function notenVarianten(p: Projekt, s: Spur, opts: NotenOptionen = {}): NotenKandidat[] {
  const sicht = ansichten(p, s), aus: NotenKandidat[] = [];
  const trommel = istTrommelSpur(s);
  for (const art of NOTEN_ARTEN) {
    if (opts.arten !== undefined && !opts.arten.includes(art)) continue;
    if (trommel && !TROMMEL_ARTEN.includes(art)) continue;
    if (art === 'referenz' && opts.groove === undefined) continue;
    const g = opts.groove as GrooveRef;
    // a melody takes the reference rhythm only when asked by name: the owner heard it twice on melodies (2026-12-02) and it did not help
    if (art === 'referenz' && grooveRolle(s) === 'melodie' && !opts.arten?.includes('referenz')) continue;
    const bars = art === 'referenz' ? g[grooveRolle(s)] : undefined;
    if (art === 'referenz' && bars === undefined) continue;             // the role the track needs is not in the file: the move is left out
    const zug = art === 'referenz' ? { zug: referenz(bars as GrooveBar[][]), text: `Rhythm of ${g.name.slice(0, 60)}` }
      : ZUEGE[art as Exclude<NotenArt, 'referenz'>];
    const befehle: Befehl[] = [];
    for (const a of sicht) { const x = zug.zug(p, s, a); if (!leerer(x)) befehle.push(...befehleVon(a.clip, x)); }
    if (befehle.length > 0) aus.push({ art, text: zug.text, befehle });
  }
  return aus.slice(0, MAX_KANDIDATEN);
}
