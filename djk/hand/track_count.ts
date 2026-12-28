// proj_count: who plays when, counted from the clips of the project. Pure functions, no render. A drop that does not hit is mostly crowded:
// the count shows it against the bars that do hit. A track sounds in a bar when a note starts there or an audio clip lies over it.

type Row = Record<string, unknown>;
const isRow = (x: unknown): x is Row => x !== null && typeof x === 'object' && !Array.isArray(x);
const rows = (x: unknown): Row[] => (Array.isArray(x) ? x.filter(isRow) : []);
const num = (x: unknown): number => (typeof x === 'number' ? x : 0);
const round1 = (x: number): number => Math.round(x * 10) / 10;
const EARLY = 0.05;            // beats: a note played this little before the bar line belongs to the bar after it
const BASS_NAME = /\b(low|bass|sub|rumble)\b/i;

export interface Bars { from: number; to: number }
export interface Line { bars: string; part?: string; tracks: number; hits: number; bass: string[]; more?: number }
export interface Voice { name: string; bars: number[] }

const beatsPerBar = (p: Row): number => {
  const t = Array.isArray(p.taktart) ? p.taktart : [4, 4];
  return (num(t[0]) * 4) / (num(t[1]) || 4);
};

/** The names of the tracks nobody hears: muted themselves, in a muted group, or not soloed while another track is. */
export function silent(p: Row): Set<Row> {
  const groups = new Map(rows(p.gruppen).map((g) => [g.id, g]));
  const up = (x: Row): Row | undefined => (isRow(x.ausgang) && x.ausgang.art === 'gruppe' ? groups.get(x.ausgang.id) : undefined);
  const chain = (track: Row): Row[] => {
    const out = [track];
    for (let g = up(track); g && !out.includes(g); g = up(g)) out.push(g);
    return out;
  };
  const tracks = rows(p.spuren), solo = [...tracks, ...groups.values()].some((x) => x.solo === true);
  return new Set(tracks.filter((s) => chain(s).some((x) => x.mute === true) || (solo && !chain(s).some((x) => x.solo === true))));
}

/** Hits per bar of one track; index 0 is bar 1. */
function hitsPerBar(track: Row, tb: number): number[] {
  const out: number[] = [];
  const hit = (bar: number): void => { out[bar] = (out[bar] ?? 0) + 1; };
  for (const c of rows(track.clips)) {
    if (c.ruht === true || c.stumm === true) continue;
    const start = num(c.start_beat), length = num(c.laenge_beats);
    if (Array.isArray(c.noten)) {
      for (const n of rows(c.noten)) if (num(n.beat) < length) hit(Math.floor((start + num(n.beat) + EARLY) / tb));
    } else for (let b = Math.floor(start / tb + 1e-9); b * tb < start + length - 0.01; b += 1) hit(b);
  }
  return Array.from(out, (x) => x ?? 0);
}

export interface Count { voices: { name: string; hits: number[] }[]; muted: string[]; bass: string[]; end: number; part: (bar: number) => string | undefined; unknown: string[] }

export function count(p: Row, bassNames?: readonly string[]): Count {
  const tb = beatsPerBar(p), off = silent(p), tracks = rows(p.spuren).filter((s) => rows(s.clips).length > 0);
  const voices = tracks.filter((s) => !off.has(s)).map((s) => ({ name: String(s.name), hits: hitsPerBar(s, tb) })).filter((v) => v.hits.length > 0);
  const markers = rows(p.marker).map((m) => ({ bar: Math.floor(num(m.beat) / tb + 1e-9) + 1, name: String(m.name) })).sort((a, b) => a.bar - b.bar);
  const names = tracks.map((s) => String(s.name));
  return { voices, muted: tracks.filter((s) => off.has(s)).map((s) => String(s.name)), end: Math.max(0, ...voices.map((v) => v.hits.length)),
    bass: bassNames ? [...bassNames] : names.filter((n) => BASS_NAME.test(n)), unknown: (bassNames ?? []).filter((n) => !names.includes(n)),
    part: (bar) => markers.filter((m) => m.bar <= bar).at(-1)?.name };
}

/** Tracks at once and hits, both as the mean per bar, and the bass tracks that play in these bars. */
export function measure(c: Count, b: Bars): { tracks: number; hits: number; bass: string[] } {
  const n = b.to - b.from + 1;
  let tracks = 0, hits = 0;
  const bass: string[] = [];
  for (const v of c.voices) {
    const here = v.hits.slice(b.from - 1, b.to), sounding = here.filter((x) => x > 0).length;
    tracks += sounding;
    hits += here.reduce((s, x) => s + x, 0);
    if (sounding && c.bass.includes(v.name) && !bass.includes(v.name)) bass.push(v.name);
  }
  return { tracks: round1(tracks / n), hits: Math.round(hits / n), bass };
}

/** One line per `step` bars; with a yardstick every line says how many tracks more (or fewer) play than there. */
export function lines(c: Count, range: Bars, step: number, yardstick?: Bars): Line[] {
  const want = yardstick ? measure(c, yardstick).tracks : undefined;
  const out: Line[] = [];
  for (let from = range.from; from <= range.to; from += step) {
    const to = Math.min(range.to, from + step - 1), m = measure(c, { from, to }), part = c.part(from);
    out.push({ bars: `${from}-${to}`, ...(part ? { part } : {}), ...m, ...(want === undefined ? {} : { more: round1(m.tracks - want) }) });
  }
  return out;
}

/** The tracks that play in the range, with their hits in every bar. */
export const voicesIn = (c: Count, b: Bars): Voice[] =>
  c.voices.map((v) => ({ name: v.name, bars: Array.from({ length: b.to - b.from + 1 }, (_, i) => v.hits[b.from - 1 + i] ?? 0) })).filter((v) => v.bars.some((x) => x > 0));
