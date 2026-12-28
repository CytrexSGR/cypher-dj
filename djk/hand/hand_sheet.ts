// Tool table module. proj_sheet: the production sheet of the open project (project field `sheet`): read it, write it (command sheet_set, one undo step),
// check it against the arrangement (sheet_check.ts). The passes that use it: skill djk-production, references/passes.md.
import { type Json, http, httpLang, mitRev, fehlerAntwort, type Werkzeug } from './hand_core.ts';
import { arrangementEnd, structure, energy } from './sheet_check.ts';

type Row = Record<string, unknown>;
const isRow = (x: unknown): x is Row => x !== null && typeof x === 'object' && !Array.isArray(x);
const rows = (x: unknown): Row[] => (Array.isArray(x) ? x.filter(isRow) : []);
const WAIT_S = 300;
const URTEIL_MAX_BEATS = 1024;

const texts = (max: number, description: string): Json => ({ type: 'array', items: { type: 'string', minLength: 1, maxLength: max }, description });

async function read(): Promise<{ code: number; j: Json }> {
  const r = await http('GET', '/proj/aktuell?noten=zahl');
  if (r.code !== 200 || !isRow(r.j.projekt)) return r.code !== 200 ? r : fehlerAntwort(409, 'kein_projekt', 'open or create a project first (proj_oeffnen, proj_neu)');
  const p = r.j.projekt;
  return { code: 200, j: { slug: r.j.slug ?? null, sheet: p.sheet ?? null, tempo_bpm: p.tempo_bpm, tonart: p.tonart ?? null,
    markers: rows(p.marker).map((m) => ({ beat: m.beat, name: m.name })), tracks: rows(p.spuren).map((s) => s.name),
    comments_open: rows(p.kommentare).filter((k) => k.erledigt !== true).length } as Json };
}

async function check(args: Json, urteil: (body: Json) => Promise<{ code: number; j: Json }>): Promise<{ code: number; j: Json }> {
  const r = await http('GET', '/proj/aktuell');
  if (r.code !== 200 || !isRow(r.j.projekt)) return r.code !== 200 ? r : fehlerAntwort(409, 'kein_projekt', 'open or create a project first (proj_oeffnen, proj_neu)');
  const p = r.j.projekt;
  const s = structure(p);
  const sheet = isRow(p.sheet) ? p.sheet : null;
  const out: Json = { pass: sheet?.pass ?? null, findings: s.findings };
  const wanted = s.parts.filter((t) => t.level_db !== undefined || t.bright_db !== undefined).length >= 2;
  if (args.render === false || !wanted) return { code: 200, j: out };
  const end = Math.min(URTEIL_MAX_BEATS, Math.ceil(arrangementEnd(p)));
  if (end < 1) return { code: 200, j: out };
  // ohne_master: the curve of the arrangement, before the limiter flattens it; ohne_freeze: a check never writes into the project
  const u = await urteil(args.auftrag_id !== undefined
    ? { urteil: true, auftrag_id: args.auftrag_id, warte_s: WAIT_S }
    : { urteil: true, von_beat: 0, bis_beat: end, ohne_master: true, ohne_freeze: true, warte_s: WAIT_S });
  if (u.code !== 200 || u.j.fehler !== undefined) return { code: 200, j: { ...out, energy_error: u.j.fehler ?? `http ${u.code}`, energy_text: u.j.text ?? null } };
  if (u.j.zustand === 'laeuft') {
    return { code: 200, j: { ...out, energy_running: { auftrag_id: u.j.auftrag_id, text: 'call again with {aktion: "check", auftrag_id}' } } };
  }
  const e = energy(p, s.parts, s.spans, u.j.abschnitte);
  return { code: 200, j: { ...out, findings: [...s.findings, ...e.findings], energy: e.table, heard: false } as unknown as Json };
}

export const WERKZEUGE_SHEET: Werkzeug[] = [
  { name: 'proj_sheet', description: 'The production sheet of the open project: the memory of a track that is built in passes, saved with the project (undo, versions) and shown on the page. '
    + 'Read it before every step; a new player starts here. aktion read: {sheet, tempo_bpm, tonart, markers, tracks, comments_open}. '
    + 'aktion write {sheet: {genre?, pass?, reference?, parts?, open?, say?, remove?}}: a given field replaces that field, one undo step; genre is needed the first time. '
    + 'pass 1 skeleton, 2 motif and harmony, 3 arrangement, 4 movement, 5 emphasis, 6 mix, 7 master. '
    + 'parts: one per arrangement marker, in order, same name: {name, lead (one track name), support? [track names], bed? [track names], level_db?, bright_db?} '
    + '(level and brightness wanted, relative to the loudest part = 0). A track that is in no list of a part is off there. open: your open points (the whole list each time). '
    + 'say: one sentence of the human, in their words; it is appended and never replaced. '
    + 'aktion check: what does not fit yet, one line each (parts against markers and clips, one role change per new part, the lead of the loudest part heard before it, '
    + 'a lead that stands still for 16 bars, level and brightness of the parts). The energy numbers render the whole arrangement (transport state does not matter); '
    + 'every track over its whole length, so many tracks take many minutes and block an export meanwhile; render: false skips that. While the run goes on the answer has energy_running: call again with auftrag_id. Measured, not heard.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['aktion'], properties: {
      aktion: { type: 'string', enum: ['read', 'write', 'check'] },
      sheet: { type: 'object', additionalProperties: false, description: 'write: the fields to set', properties: {
        genre: { type: 'string', minLength: 1, maxLength: 40 },
        pass: { type: 'integer', minimum: 1, maximum: 7 },
        reference: { type: 'string', maxLength: 120, description: 'the reference track or measurement; "" removes it' },
        parts: { type: 'array', maxItems: 32, items: { type: 'object', additionalProperties: false, required: ['name', 'lead'], properties: {
          name: { type: 'string', minLength: 1, maxLength: 40 }, lead: { type: 'string', minLength: 1, maxLength: 80 },
          support: texts(80, 'track names that accompany'), bed: texts(80, 'track names that lie under'),
          level_db: { type: 'number', minimum: -60, maximum: 0 }, bright_db: { type: 'number', minimum: -60, maximum: 0 } } } },
        open: texts(200, 'open points'),
        say: { type: 'string', minLength: 1, maxLength: 280, description: 'one sentence of the human, verbatim' },
        remove: { type: 'boolean', description: 'true (alone): take the sheet away' } } },
      label: { type: 'string', minLength: 1, maxLength: 200, description: 'write: history label, default "Production sheet"' },
      render: { type: 'boolean', description: 'check: false = only what needs no render' },
      auftrag_id: { type: 'integer', minimum: 1, description: 'check: wait for the energy run of an earlier call' },
      rev: { type: 'integer', minimum: 0 } } },
    lauf: async (p) => {
      if (p.aktion === 'read') return read();
      if (p.aktion === 'check') return check(p, (body) => httpLang('proj_analyse', '/proj/analyse', body));
      if (p.aktion !== 'write' || !isRow(p.sheet)) return fehlerAntwort(400, 'argument_ungueltig', 'aktion is read, write (with sheet: {...}) or check');
      return mitRev(p, '/proj/aendern', { label: typeof p.label === 'string' ? p.label : 'Production sheet', befehle: [{ ...p.sheet, befehl: 'sheet_set' }] });
    } },
];
