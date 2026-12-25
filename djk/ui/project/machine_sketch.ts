// SKETCH: a groove box becomes the first version of a track. The forms are data (sketch_forms.json); this module picks the pattern of every role, says
// which tracks play in every phrase, hands the windows to the way + MACHINE takes (machine_arrangement.ts) and adds the section markers and the slow
// knob moves. Pure: it answers a command list, the route runs it as one undo step. Only new tracks and a new group are written.
import fs from 'node:fs';
import { fuehreListeAus } from './commands.ts';
import { MAX_INS, MAX_INSERTS_PRO_STRANG, MAX_RETURNS, alleInserts } from './model.ts';
import type { Maschine, MaschinenZelle, Projekt, Spur } from './model.ts';
import { MaschinenFehler, soundingNotes } from './machine_ausrollen.ts';
import { artenVon, graphVon } from './machine_kind.ts';
import { maschineZuArrangement, type Abschnitt, type ArrangementBericht, type ExportLife } from './machine_arrangement.ts';
import { hallReturn, lowCutValues, revHall, type MachineRoom } from './machine_room.ts';
import type { MaschinenInfo } from './machine_ausrollen.ts';

export type Role = 'main' | 'variation' | 'intro' | 'build' | 'drop' | 'break' | 'fill' | 'contrast';
export type Kind = 'kick' | 'hats' | 'perc' | 'bass' | 'acid' | 'lead' | 'keys' | 'fx';
type Layer = (Kind | 'all')[];
export interface SketchSection { id: string; name: string; pattern: Role; bars: number; max: number; from?: number; fill?: boolean; layers: Layer[] }
type MoveId = 'filter' | 'space' | 'lift';
export interface SketchForm { name: string; sections: SketchSection[]; moves: { id: MoveId; points: [string, number, number | 'base'][] }[] }
export interface SketchForms { minutes: number[]; grow: string[]; forms: Record<string, SketchForm> }

export const FORMS: SketchForms = JSON.parse(fs.readFileSync(new URL('./sketch_forms.json', import.meta.url), 'utf8'));
export const DEFAULT_MINUTES = 6;
const BEATS = 4;   // beats per bar
const PHRASE = 16;
// the slot of each role in an eight pattern box, the order of every factory box; a cell named like a role wins over its slot
const SLOTS: Role[] = ['main', 'variation', 'intro', 'build', 'drop', 'break', 'fill', 'contrast'];
const LOW: Kind[] = ['bass', 'acid'];

/** The form that suits a box: by its genre line, else by the tempo. */
export function formFor(genre: string | undefined, bpm: number): string {
  const g = (genre ?? '').toLowerCase();
  if (g.includes('dub techno')) return 'dub';
  if (g.includes('dub') && g.includes('drum and bass')) return 'dub';
  if (/drum and bass|jungle/.test(g)) return 'dnb';
  if (/schranz|hard/.test(g)) return 'schranz';
  if (/house|tribal/.test(g)) return 'tech-house';
  if (g.includes('techno')) return 'club';
  if (bpm >= 160) return 'dnb';
  if (bpm >= 144) return 'schranz';
  return 'club';   // house is taken only from the genre line: techno at 124 to 136 BPM is not house
}

const notesOf = (z: MaschinenZelle | null | undefined) => (z ? soundingNotes(z) : []);
const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

const drumKind = (tones: number[]): Kind => {
  if (tones.some((x) => x === 35 || x === 36)) return 'kick';
  const hats = tones.filter((x) => x === 42 || x === 44 || x === 46 || x === 51).length;
  return hats * 2 > tones.length ? 'hats' : 'perc';
};
/** A whole drum kit on one track is the kick of the box, but a pattern in which it plays only hats or a rim is no kick there (the intro of a dub box). */
function kindIn(s: Spur, kind: Kind, z: MaschinenZelle): Kind {
  const graph = graphVon(s) ?? '';
  if (kind !== 'kick' || /kick/.test(graph) || graph.startsWith('tk-') || graph === 'takt-stimme') return kind;
  return drumKind(notesOf(z).map((n) => n.ton));
}

/** What each track of the machine is to the form, from its instrument, its name and the notes of its patterns. */
export function trackKinds(m: Maschine, spuren: Spur[], category: (graph: string) => string | null | undefined,
  soundName: (graph: string) => string | null | undefined = () => null): Kind[] {
  const arten = artenVon(m, spuren);
  return spuren.map((s, t) => {
    const graph = graphVon(s) ?? '';
    const tones = (s.mzellen ?? []).flatMap((z) => notesOf(z).map((n) => n.ton));
    if (arten[t] === 'rb' || graph === 'rawline-stimme') return 'acid';
    const sample = graph.startsWith('tk-') || graph === 'takt-stimme';
    if (sample) {
      const n = `${graph.slice(3)} ${soundName(graph) ?? ''}`.toLowerCase();
      if (m.typ === 'takt16' && t === 0) return 'kick';
      if (/break|chop|hard-142|techstep|kick|\bbd\b/.test(n)) return 'kick';
      if (/top|hat|ride|shaker|cymbal/.test(n)) return 'hats';
      if (/bass|sub\b/.test(n)) return 'bass';
      if (/stab|chord|organ|pad|string|key/.test(n)) return 'keys';
      if (/vox|voice|lead|synth/.test(n)) return 'lead';
      return 'perc';
    }
    if (/kick/.test(graph)) return 'kick';
    if (graph === 'percussion-shaker') return 'hats';
    const cat = category(graph);
    if (cat === 'drums' || /drum|perc|hat|snare|clap/.test(graph)) {
      return drumKind(tones);
    }
    if (cat === 'bass') return median(tones) >= 48 ? 'lead' : 'bass';
    if (cat === 'keys' || cat === 'pad') return 'keys';
    if (cat === 'textur') return 'fx';
    return 'lead';
  });
}

/** Which pattern slot (1..16) plays which role. A slot without any note has none. */
export function patternRoles(spuren: Spur[], kinds: Kind[]): Partial<Record<Role, number>> {
  const slots = Array.from({ length: 16 }, (_, i) => i + 1).filter((n) => spuren.some((s) => notesOf(s.mzellen?.[n - 1]).length > 0));
  const out: Partial<Record<Role, number>> = {};
  const named = new Set<number>();
  for (const n of slots) {
    for (const s of spuren) {
      const word = (s.mzellen?.[n - 1]?.name ?? '').toLowerCase().split(/[^a-z]+/)[0] as Role;
      if (SLOTS.includes(word) && out[word] === undefined) { out[word] = n; named.add(n); break; }
    }
  }
  // six or more patterns: the eight slot layout of the factory boxes; fewer: the first two play, one without a kick is the break
  const layout = slots.filter((n) => n <= SLOTS.length).length >= 6;
  if (layout) for (const n of slots) { const r = SLOTS[n - 1]; if (r && !named.has(n) && out[r] === undefined) out[r] = n; }
  else {
    const free = slots.filter((n) => !named.has(n));
    const hasKick = (n: number): boolean => spuren.some((s, t) => kinds[t] === 'kick' && notesOf(s.mzellen?.[n - 1]).length > 0);
    out.main ??= free[0];
    out.break ??= free.find((n) => n !== out.main && !hasKick(n));
    out.variation ??= free.find((n) => n !== out.main && n !== out.break);
  }
  out.main ??= slots[0];
  return out;
}

export interface LaidSection extends Omit<SketchSection, 'bars' | 'max'> { bar: number; bars: number }
/** The sections of a form at a tempo, grown in blocks of 16 or 8 bars until the song has the wanted length. */
export function layOut(form: SketchForm, minutes: number, bpm: number, grow: string[] = FORMS.grow): LaidSection[] {
  const used = form.sections.filter((s) => (s.from ?? 0) <= minutes);
  const bars = used.map((s) => s.bars);
  const target = Math.round(minutes * bpm / BEATS / 8) * 8;
  let total = bars.reduce((a, b) => a + b, 0);
  const order = [...used.keys()].sort((a, b) => grow.indexOf(used[a].id) - grow.indexOf(used[b].id));
  for (let grew = true; grew && total < target;) {
    grew = false;
    for (const i of order) {
      if (total >= target) break;
      const step = used[i].max - bars[i] >= PHRASE && target - total >= PHRASE ? PHRASE : 8;
      if (used[i].max - bars[i] < step) continue;
      bars[i] += step; total += step; grew = true;
    }
  }
  let bar = 0;
  return used.map(({ max: _max, ...s }, i) => { const out = { ...s, bar, bars: bars[i] }; bar += bars[i]; return out; });
}

interface Window { role: Role; bars: number; layer: Layer }
// a section cut into phrases: a new window where the layer changes or a phrase of 16 bars begins, the last bar of a phrase as the fill
export function windowsOf(s: LaidSection): Window[] {
  const n = s.layers.length;
  const chunk = s.bars / 8 >= n ? 8 : 4;
  const parts: { from: number; to: number; li: number }[] = [];
  for (let b = 0; b < s.bars; b += chunk) {
    const li = Math.min(n - 1, Math.floor(b * n / s.bars)), last = parts.at(-1);
    if (last && last.li === li && b % PHRASE !== 0) last.to = Math.min(s.bars, b + chunk);
    else parts.push({ from: b, to: Math.min(s.bars, b + chunk), li });
  }
  return parts.flatMap(({ from, to, li }) => {
    const w: Window = { role: s.pattern, bars: to - from, layer: s.layers[li] };
    const fill = s.fill && (to % PHRASE === 0 || to === s.bars) && to - from > 1;
    return fill ? [{ ...w, bars: w.bars - 1 }, { ...w, role: 'fill' as Role, bars: 1 }] : [w];
  });
}

const FALLBACK: Record<Role, Role[]> = { main: [], variation: ['main'], intro: ['main'], build: ['main'], drop: ['variation', 'main'],
  break: ['main'], fill: [], contrast: ['variation', 'main'] };

/** The windows as sections of the arrangement export: the pattern of the role, with the cells of the tracks that rest taken out. Never silent. */
function sectionsOf(spuren: Spur[], kinds: Kind[], roles: Partial<Record<Role, number>>, windows: Window[]): Abschnitt[] {
  const rows = new Map<string, (MaschinenZelle | null)[] | null>();
  const row = (slot: number, allow: (k: Kind) => boolean): (MaschinenZelle | null)[] | null => {
    const cells = spuren.map((s, t) => {
      const z = s.mzellen?.[slot - 1] ?? null;
      return z && notesOf(z).length > 0 && allow(kindIn(s, kinds[t], z)) ? z : null;
    });
    const key = `${slot}|${cells.map((c) => (c ? 1 : 0)).join('')}`;
    if (!rows.has(key)) rows.set(key, cells.some(Boolean) ? cells : null);
    return rows.get(key)!;
  };
  return windows.map((w) => {
    let role = w.role;
    // no fill pattern: the phrase keeps its own pattern through the last bar
    const own = roles[role] ?? FALLBACK[role].map((r) => roles[r]).find((x) => x !== undefined);
    if (role === 'fill' && own === undefined) role = 'main';
    const slot = own ?? roles.main!;
    const inLayer = (k: Kind): boolean => w.layer.includes('all') || w.layer.includes(k);
    // a break the box does not have is its main pattern without kick and bass
    const noBreak = w.role === 'break' && roles.break === undefined;
    const wanted = (k: Kind): boolean => inLayer(k) && !(noBreak && (k === 'kick' || k === 'bass'));
    const noLow = (k: Kind): boolean => !LOW.includes(k);
    const cells = row(slot, wanted) ?? row(roles.main!, wanted) ?? row(slot, noLow) ?? row(roles.main!, noLow)
      ?? row(slot, () => true) ?? row(roles.main!, () => true);
    if (!cells) throw new MaschinenFehler('arrangement_leer', 'the box has no pattern with a note');
    return { muster: slot, beats: w.bars * BEATS, fill: [], rows: [{ bis: 1e9, zellen: cells }] };
  });
}

type Point = { beat: number; wert: number };
const round = (x: number): number => Math.round(x * 1000) / 1000;
// a filter sweep sounds even when the frequency moves by ratio: extra points every two bars
function byRatio(points: Point[]): Point[] {
  const out: Point[] = [];
  points.forEach((p, i) => {
    out.push(p);
    const q = points[i + 1];
    if (!q || q.beat - p.beat <= 8 || Math.abs(Math.log(q.wert / p.wert)) < 0.4) return;
    for (let b = p.beat + 8; b < q.beat - 1e-6; b += 8) out.push({ beat: b, wert: round(p.wert * (q.wert / p.wert) ** ((b - p.beat) / (q.beat - p.beat))) });
  });
  return out;
}

export interface SketchReport extends ArrangementBericht {
  form: string; form_name: string; minutes: number; bpm: number; bars: number; ab_beat: number;
  sections: { name: string; bar: number; bars: number }[];
  moves: string[];
  tracks: { name: string; kind: Kind }[];
}
export interface SketchSource { maschine: Maschine; spuren: Spur[]; name: string; projekt?: Projekt; room?: MachineRoom }
export interface SketchOptions {
  form: string; minutes?: number; ab_beat?: number; rastend: MaschinenInfo['rastend']; life?: ExportLife;
  category: (graph: string) => string | null | undefined; soundName?: (graph: string) => string | null | undefined;
}

// where the sketch starts: an empty song at bar 1, else behind everything the song holds, on a block of 8 bars
export function startBeat(song: Projekt): number {
  const end = Math.max(0, ...song.spuren.flatMap((s) => s.clips.map((c) => c.start_beat + c.laenge_beats)));
  return Math.ceil(end / (8 * BEATS) - 1e-9) * 8 * BEATS || 0;   // an empty song starts at 0, not at -0
}

export function sketchArrangement(song: Projekt, source: SketchSource, o: SketchOptions): { befehle: unknown[]; bericht: SketchReport } {
  const form = Object.hasOwn(FORMS.forms, o.form) ? FORMS.forms[o.form] : undefined;
  if (!form) throw new MaschinenFehler('argument_ungueltig', `form: one of ${Object.keys(FORMS.forms).join(', ')} expected`);
  const minutes = o.minutes ?? DEFAULT_MINUTES;
  if (!FORMS.minutes.includes(minutes)) throw new MaschinenFehler('argument_ungueltig', `minutes: one of ${FORMS.minutes.join(', ')} expected`);
  const { maschine, spuren } = source;
  const kinds = trackKinds(maschine, spuren, o.category, o.soundName);
  const roles = patternRoles(spuren, kinds);
  if (roles.main === undefined) throw new MaschinenFehler('arrangement_leer', 'the box has no pattern with a note');
  const sections = layOut(form, minutes, song.tempo_bpm);
  const windows = sections.flatMap(windowsOf);
  const ab0 = o.ab_beat ?? startBeat(song);
  const r = maschineZuArrangement(song, source, sectionsOf(spuren, kinds, roles, windows), { ab_beat: ab0, rastend: o.rastend, life: o.life });

  let w = fuehreListeAus(song, r.befehle as Record<string, unknown>[]).projekt;
  const befehle = [...r.befehle];
  const run = (b: Record<string, unknown>): void => { w = fuehreListeAus(w, [b]).projekt; befehle.push(b); };
  const hinweise = r.bericht.hinweise;
  const bars = sections.reduce((x, s) => x + s.bars, 0);
  if (ab0 > 0 && o.ab_beat === undefined) hinweise.unshift(`The song holds clips: the sketch starts at bar ${ab0 / BEATS + 1}, behind them`);
  for (const s of sections) {
    const beat = ab0 + s.bar * BEATS;
    if (!(w.marker ?? []).some((m) => Math.abs(m.beat - beat) < 1e-6)) run({ befehl: 'marker_setzen', beat, name: s.name });
  }

  const group = [...w.gruppen!].reverse().find((g) => g.name === r.bericht.gruppe_name)!;
  const written = spuren.map((_, t) => w.spuren.find((x) => x.ausgang?.id === group.id && (x.name === `T${t + 1}` || x.name === `RB${t + 1}`)));
  const pick = (order: Kind[]): Spur | undefined => order.map((k) => written.find((s, t) => s && kinds[t] === k)).find(Boolean);
  const points = (move: SketchForm['moves'][number], base: number): Point[] => move.points.flatMap(([id, at, value]) => {
    const s = sections.find((x) => x.id === id);
    return s ? [{ beat: ab0 + Math.round((s.bar + at * s.bars) * BEATS), wert: value === 'base' ? base : value }] : [];
  }).map((p, i) => ({ p, i })).sort((a, b) => a.p.beat - b.p.beat || a.i - b.i).map((x) => x.p)
    // a lane holds two points on a beat at most (a section that is left out lets its neighbours meet): the first and the last stay
    .filter((p, i, all) => !(all[i - 1]?.beat === p.beat && all[i + 1]?.beat === p.beat));
  const strip = (id: string) => [...w.spuren, ...(w.gruppen ?? [])].find((x) => x.id === id)!;
  // an EQ stage of its own at the end of the strip, and the lane on one of its knobs (a frequency moves by ratio, a gain in dB in a straight line)
  const sweep = (id: string, name: string, werte: Record<string, number>, knob: 'b1/freq' | 'b1/gain', p: Point[]): boolean => {
    const stages = strip(id).inserts ?? [];
    if (stages.length >= MAX_INSERTS_PRO_STRANG || alleInserts(w).filter((x) => x.insert.art === 'eq').length >= MAX_INS.eq) {
      hinweise.push(`${name} not written: no EQ stage is free`);
      return false;
    }
    run({ befehl: 'insert_setzen', strang_id: id, pos: stages.length, art: 'eq', werte: { ...werte, [knob]: p[0].wert } });
    const ziel = `insert.${strip(id).inserts!.at(-1)!.id}.${knob}`;
    run({ befehl: 'auto_neu', strang_id: id, ziel, punkte: knob === 'b1/freq' ? byRatio(p) : p });
    return true;
  };
  const moves: string[] = [];
  for (const move of form.moves) {
    if (move.id === 'filter') {
      const s = pick(['acid', 'lead', 'keys', 'perc', 'hats', 'fx']), p = points(move, 0);
      if (s && p.length > 1 && sweep(s.id, 'The filter move', { 'b1/an': 1, 'b1/typ': 4, 'b1/q': 1.2 }, 'b1/freq', p)) moves.push(`filter on ${s.name}`);
    } else if (move.id === 'lift') {
      // a low shelf, not a low cut: at 0 dB it leaves the drop as it was
      const p = points(move, 0), shelf = { 'b1/an': 1, 'b1/typ': 1, 'b1/freq': 180, 'b1/q': 0.707 };
      if (p.length > 1 && sweep(group.id, 'The bass move of the builds', shelf, 'b1/gain', p)) moves.push('bass taken out of the group in the builds');
    } else {
      const s = pick(['lead', 'keys', 'acid', 'perc', 'hats', 'fx']);
      if (!s) continue;
      const hall = hallReturn(w, group);
      let ret = (w.returns ?? []).find((x) => x.hall.an && (x.id === hall?.id || x.name === `REV ${r.bericht.gruppe_name}`.slice(0, 80)))
        ?? (w.returns ?? []).find((x) => x.hall.an && (s.sends ?? []).some((y) => y.id === x.id));
      if (!ret) {
        if ((w.returns ?? []).length >= MAX_RETURNS) {
          hinweise.push(`The reverb move not written: all ${MAX_RETURNS} returns of the song are in use`);
          continue;
        }
        run({ befehl: 'return_neu', name: `REV ${r.bericht.gruppe_name}`.slice(0, 80), hall: revHall() });
        ret = w.returns!.at(-1)!;
        if (alleInserts(w).filter((x) => x.insert.art === 'eq').length < MAX_INS.eq) {
          run({ befehl: 'insert_setzen', strang_id: ret.id, pos: 0, art: 'eq', werte: lowCutValues(300) });
        }
      }
      const have = w.spuren.find((x) => x.id === s.id)!.sends?.find((x) => x.id === ret!.id)?.db;
      const base = have !== undefined && have > -40 ? have : -40;
      const p = points(move, base).map((q) => ({ beat: q.beat, wert: Math.max(q.wert, base) }));
      if (p.length < 2) continue;
      run({ befehl: 'send_setzen', strang_id: s.id, return_id: ret.id, db: base });
      run({ befehl: 'auto_neu', spur_id: s.id, ziel: `send.${ret.id}`, punkte: p });
      moves.push(`reverb send on ${s.name}`);
    }
  }
  return { befehle, bericht: { ...r.bericht, form: o.form, form_name: form.name, minutes, bpm: song.tempo_bpm, bars, ab_beat: ab0,
    sections: sections.map((s) => ({ name: s.name, bar: ab0 / BEATS + s.bar + 1, bars: s.bars })), moves,
    tracks: written.flatMap((s, t) => (s ? [{ name: s.name, kind: kinds[t] }] : [])) } };
}
