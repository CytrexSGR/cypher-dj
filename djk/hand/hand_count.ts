// Tool table module. proj_count: tracks at once, bass lines and hits per bar of the open project (track_count.ts), against the bars that hit.
import { type Json, http, fehlerAntwort, type Werkzeug } from './hand_core.ts';
import { type Bars, count, lines, measure, voicesIn } from './track_count.ts';

const DETAIL_MAX_BARS = 64;
const bars = (x: unknown): Bars | null => {
  const m = typeof x === 'string' ? /^(\d{1,5})-(\d{1,5})$/.exec(x) : null;
  const b = m ? { from: Number(m[1]), to: Number(m[2]) } : null;
  return b && b.from >= 1 && b.from <= b.to ? b : null;
};
const bad = (text: string): { code: number; j: Json } => fehlerAntwort(400, 'argument_ungueltig', text);

async function run(p: Json): Promise<{ code: number; j: Json }> {
  for (const k of ['bars', 'yardstick'] as const) if (p[k] !== undefined && !bars(p[k])) return bad(`${k} is a range of bars counted from 1, like "65-72"`);
  const step = p.step === undefined ? 4 : p.step;
  if (typeof step !== 'number' || !Number.isInteger(step) || step < 1 || step > 64) return bad('step is a whole number of bars, 1 to 64');
  if (p.bass !== undefined && !(Array.isArray(p.bass) && p.bass.every((x) => typeof x === 'string'))) return bad('bass is a list of track names');
  const r = await http('GET', '/proj/aktuell');
  if (r.code !== 200) return r;
  const project = r.j.projekt;
  if (project === null || typeof project !== 'object' || Array.isArray(project)) return fehlerAntwort(409, 'kein_projekt', 'open or create a project first (proj_oeffnen, proj_neu)');
  const c = count(project as Record<string, unknown>, p.bass as string[] | undefined);
  if (c.unknown.length) return bad(`no track is called ${c.unknown.map((n) => `"${n}"`).join(', ')}: take the names from proj_lage`);
  const head = { slug: r.j.slug ?? null, muted: c.muted, bass_tracks: c.bass };
  if (!c.end) return { code: 200, j: { ...head, lines: [], text: 'nothing plays in this project' } as unknown as Json };
  const wanted = bars(p.bars), range = { from: Math.min(wanted?.from ?? 1, c.end), to: Math.min(wanted?.to ?? c.end, c.end) };
  if (wanted && wanted.from > c.end) return bad(`the arrangement ends at bar ${c.end}`);
  const yard = bars(p.yardstick);
  if (yard && yard.to > c.end) return bad(`the arrangement ends at bar ${c.end}`);
  if (p.detail === true) {
    if (range.to - range.from + 1 > DETAIL_MAX_BARS) return bad(`detail shows at most ${DETAIL_MAX_BARS} bars: name them with bars`);
    return { code: 200, j: { ...head, bars: `${range.from}-${range.to}`, tracks: voicesIn(c, range).map((v) => ({ name: v.name, hits: v.bars.join(' ') })), heard: false } as unknown as Json };
  }
  return { code: 200, j: { ...head, ...(yard ? { yardstick: { bars: p.yardstick, ...measure(c, yard) } } : {}), lines: lines(c, range, step, yard ?? undefined), heard: false } as unknown as Json };
}

export const WERKZEUGE_COUNT: Werkzeug[] = [
  { name: 'proj_count', description: 'Count who plays when in the open project: read this FIRST when a drop is weak, crowded or does not hit. No render, answers at once, changes nothing. '
    + 'One line per 4 bars (step): {bars, part, tracks (tracks at once), hits (notes per bar), bass (the bass tracks that play), more?}. '
    + 'yardstick "65-72" names the bars that do hit: more says how many tracks more (or fewer) play than there. bars limits the range. '
    + 'detail: true lists every track with its hits in each bar instead (at most 64 bars). bass: exact track names that count as bass '
    + '(default: low, bass, sub or rumble in the name). muted lists the tracks that are left out: a muted kick is found here. It counts notes, not loudness: '
    + 'a fader or a lane at zero still counts.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      bars: { type: 'string', pattern: '^\\d{1,5}-\\d{1,5}$', description: 'bars from 1, e.g. "137-176" (default: the whole arrangement)' },
      yardstick: { type: 'string', pattern: '^\\d{1,5}-\\d{1,5}$', description: 'the bars that hit, e.g. the first drop "65-72"' },
      step: { type: 'integer', minimum: 1, maximum: 64, description: 'bars per line, default 4' },
      detail: { type: 'boolean' },
      bass: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 80 }, maxItems: 32 } } },
    lauf: run },
];
