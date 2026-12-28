// proj_sheet check: what the production sheet says against what the project holds. Pure functions, no render: the energy numbers come from the sections
// of proj_analyse {urteil: true}. Every finding is a line to act on. The few rules: one part per arrangement marker, same names; the named
// tracks exist; neighbouring parts differ in their roles; the lead of the loudest part is heard before it; the table and the clips agree; a lead moves in
// a part of 16 bars or more; level and brightness of the parts stand to each other as the sheet wants.

type Row = Record<string, unknown>;
const isRow = (x: unknown): x is Row => x !== null && typeof x === 'object' && !Array.isArray(x);
const rows = (x: unknown): Row[] => (Array.isArray(x) ? x.filter(isRow) : []);
const num = (x: unknown): number => (typeof x === 'number' ? x : 0);

export const LEVEL_TOLERANCE_DB = 2, BRIGHT_TOLERANCE_DB = 3;
const MOVE_FROM_BARS = 16;     // a lead has to move in a part this long
const STRAY_SHARE = 0.25;      // a track without a role may sound this share of a part (a fill, a pickup)

export interface Part { name: string; lead: string; support?: string[]; bed?: string[]; level_db?: number; bright_db?: number }
export interface Span { beat: number; end: number }
export interface Energy { part: string; level_db?: { want: number; is: number }; bright_db?: { want: number; is: number }; playing: number }

const beatsPerBar = (p: Row): number => {
  const t = Array.isArray(p.taktart) ? p.taktart : [4, 4];
  return (num(t[0]) * 4) / (num(t[1]) || 4);
};
// the clips of a track that can be heard: not of a muted track, not resting, not a muted audio clip, not a note clip without a note
const heard = (track: Row): Row[] => (track.mute === true ? [] : rows(track.clips).filter((c) => c.ruht !== true && c.stumm !== true
  && !(Array.isArray(c.noten) && c.noten.length === 0)));

/** End of the arrangement: the end of the last clip, in project beats. */
export const arrangementEnd = (p: Row): number =>
  Math.max(0, ...rows(p.spuren).flatMap((s) => rows(s.clips).map((c) => num(c.start_beat) + num(c.laenge_beats))));

const overlap = (track: Row, s: Span): number =>
  heard(track).reduce((sum, c) => sum + Math.max(0, Math.min(s.end, num(c.start_beat) + num(c.laenge_beats)) - Math.max(s.beat, num(c.start_beat))), 0);

function moves(p: Row, track: Row, s: Span): boolean {
  const lane = rows(track.automation).some((l) => {
    const pts = rows(l.punkte);
    return l.ziel !== 'mute' && pts.some((q, i) => i > 0 && q.wert !== pts[i - 1].wert && num(pts[i - 1].beat) < s.end && num(q.beat) > s.beat);
  });
  const envelope = heard(track).some((c) => Array.isArray(c.huellkurven) && c.huellkurven.length > 0
    && num(c.start_beat) < s.end && num(c.start_beat) + num(c.laenge_beats) > s.beat);
  const modulator = rows(p.modulatoren).some((m) => m.an !== false && rows(m.ziele).some((z) => z.strang_id === track.id));
  return lane || envelope || modulator;
}

const roles = (t: Part): string => JSON.stringify([t.lead, [...(t.support ?? [])].sort(), [...(t.bed ?? [])].sort()]);
const voices = (t: Part): string[] => [t.lead, ...(t.support ?? []), ...(t.bed ?? [])];

/** The findings that need no render. `spans[i]` belongs to `parts[i]` (null: no marker for it). */
export function structure(p: Row): { findings: string[]; spans: (Span | null)[]; parts: Part[] } {
  const sheet = isRow(p.sheet) ? p.sheet : null;
  if (!sheet) return { findings: ['no sheet yet: proj_sheet {aktion: "write", sheet: {genre, pass: 1}}'], spans: [], parts: [] };
  const parts = rows(sheet.parts) as unknown as Part[];
  if (!parts.length) return { findings: ['the sheet has no parts yet (from pass 3 on: one part per arrangement marker)'], spans: [], parts };
  const findings: string[] = [];
  const markers = rows(p.marker).sort((a, b) => num(a.beat) - num(b.beat));
  const end = arrangementEnd(p);
  if (markers.length !== parts.length) findings.push(`${parts.length} parts in the sheet, ${markers.length} markers in the arrangement: one marker per part`);
  const spans = parts.map((t, i): Span | null => {
    const m = markers[i];
    if (!m) return null;
    if (m.name !== t.name) findings.push(`part ${i + 1} is "${t.name}" in the sheet and marker ${i + 1} is "${String(m.name)}"`);
    const next = markers[i + 1];
    return { beat: num(m.beat), end: next ? num(next.beat) : Math.max(end, num(m.beat)) };
  });
  const tracks = rows(p.spuren);
  const unknown = [...new Set(parts.flatMap(voices).filter((n) => !tracks.some((s) => s.name === n)))];
  for (const n of unknown) findings.push(`the sheet names "${n}", there is no track of that name`);
  for (let i = 1; i < parts.length; i += 1) {
    if (roles(parts[i]) === roles(parts[i - 1])) findings.push(`no role changes from "${parts[i - 1].name}" to "${parts[i].name}"`);
  }
  const wanted = parts.map((t) => t.level_db ?? -Infinity);
  const top = wanted.indexOf(Math.max(...wanted));
  if (top > 0 && wanted[top] > -Infinity && !parts.slice(0, top).some((t) => voices(t).includes(parts[top].lead))) {
    findings.push(`"${parts[top].lead}" leads "${parts[top].name}" and is not heard before it: hint it earlier as support or bed`);
  }
  parts.forEach((t, i) => {
    const s = spans[i];
    if (!s || s.end <= s.beat) return;
    for (const track of tracks) {
      const name = String(track.name), share = overlap(track, s) / (s.end - s.beat);
      if (voices(t).includes(name)) {
        if (share === 0) findings.push(`"${name}" has a role in "${t.name}" and nothing of it sounds there`);
      } else if (share > STRAY_SHARE) findings.push(`"${name}" sounds in "${t.name}" and has no role there: give it one or take the clips out`);
    }
    const lead = tracks.find((x) => x.name === t.lead);
    const bars = (s.end - s.beat) / beatsPerBar(p);
    if (lead && bars >= MOVE_FROM_BARS && !moves(p, lead, s)) {
      findings.push(`lead "${t.lead}" stands still for ${Math.round(bars)} bars in "${t.name}": a lane, a clip envelope or a modulator`);
    }
  });
  return { findings, spans, parts };
}

/** Level and brightness of the parts against the sections of the judgement view, both relative to the loudest (brightest) part. */
export function energy(p: Row, parts: readonly Part[], spans: readonly (Span | null)[], sections: unknown): { findings: string[]; table: Energy[] } {
  const all = rows(sections), tb = beatsPerBar(p);
  const found = parts.map((t, i) => {
    const s = spans[i];
    return s ? all.find((a) => a.takt_von === Math.floor(s.beat / tb + 1e-9) + 1) ?? null : null;
  });
  const findings: string[] = [];
  const table: Energy[] = parts.map((t, i) => ({ part: t.name, playing: num(found[i]?.spuren_aktiv) }));
  for (const [key, field, tolerance, word] of [['level_db', 'pegel_db', LEVEL_TOLERANCE_DB, 'level'],
    ['bright_db', 'hell_db', BRIGHT_TOLERANCE_DB, 'brightness']] as const) {
    const used = parts.map((t, i) => i).filter((i) => typeof parts[i][key] === 'number' && typeof found[i]?.[field] === 'number');
    if (used.length < 2) continue;
    const wantTop = Math.max(...used.map((i) => parts[i][key] as number)), isTop = Math.max(...used.map((i) => found[i]![field] as number));
    for (const i of used) {
      const want = Math.round(((parts[i][key] as number) - wantTop) * 10) / 10, is = Math.round(((found[i]![field] as number) - isTop) * 10) / 10;
      table[i][key] = { want, is };
      if (Math.abs(is - want) > tolerance) {
        findings.push(`"${parts[i].name}": ${word} ${is} dB, wanted ${want} dB (${is > want ? 'too much' : 'too little'} by ${Math.round(Math.abs(is - want) * 10) / 10})`);
      }
    }
  }
  return { findings, table };
}
