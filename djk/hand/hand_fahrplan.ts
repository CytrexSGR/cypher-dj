// The hand tool `fahrplan`: the visible plan of the next blocks, with the human's NOT (GET and POST /fahrplan of the page server). The server
// holds the plan and lays each block as an automation track; this file carries the arguments over and waits for what concerns the player.
import { http, type Werkzeug } from './hand_core.ts';
import { langText } from './commands_help.ts';

const WARTE_MAX_S = 240;
const WENIG = 2;   // fewer waiting steps than this: time to lay more

interface Lage { zustand?: string; offen?: number; ereignis_nr?: number; ereignisse?: unknown[] }

// reads once a second until something concerns the player: an event (NOT, a refusal), a held plan, a queue running low, or the time is up
async function warte(p: Record<string, unknown>): ReturnType<Werkzeug['lauf']> {
  const ende = Date.now() + Math.min(WARTE_MAX_S, Math.max(1, Number(p.sek ?? 120))) * 1000;
  let seit = typeof p.seit === 'number' ? p.seit : null;
  for (;;) {
    const r = await http('GET', seit === null ? '/fahrplan' : `/fahrplan?seit=${seit}`);
    if (r.code >= 400) return r;
    const l = r.j as Lage;
    seit ??= l.ereignis_nr ?? 0;
    const grund = l.ereignisse?.length ? 'ereignis' : l.zustand === 'gehalten' ? 'gehalten' : (l.offen ?? 0) < WENIG ? 'wenig' : Date.now() >= ende ? 'zeit' : null;
    if (grund) return { ...r, j: { grund, ...r.j } };
    await new Promise((ok) => setTimeout(ok, Math.min(1000, Math.max(50, ende - Date.now()))));
  }
}

const lies = (p: Record<string, unknown>): ReturnType<Werkzeug['lauf']> => {
  const q = [typeof p.seit === 'number' ? `seit=${p.seit}` : '', p.alle === true ? 'alle=1' : ''].filter(Boolean).join('&');
  return http('GET', q ? `/fahrplan?${q}` : '/fahrplan');
};

const SCHRITT = { type: 'object', additionalProperties: false, required: ['text'], properties: {
  text: { type: 'string', maxLength: 60, description: 'one plain sentence the human reads on the page' },
  takte: { type: 'integer', minimum: 8, maximum: 64, multipleOf: 8, description: 'length of the block in bars (default 16)' },
  energie: { type: 'integer', minimum: 1, maximum: 5, description: 'how dense and hard (default 3); shown as the height of the block' },
  akt: { type: 'string', maxLength: 40, description: 'name of the part of the set, shown at the left' },
  fahrten: { type: 'array', minItems: 1, items: { type: 'object' }, description: 'the moves, as in the tool spur; ab_takt 1 is the first bar of the block' },
  spur: { type: 'string', description: 'instead of fahrten: the name of a prepared track (spur {prepare: true})' },
  statt: { type: 'object', additionalProperties: false, required: ['text'], description: 'the spare NOT moves in: a gentler or different idea',
    properties: { text: { type: 'string', maxLength: 60 }, fahrten: { type: 'array', minItems: 1, items: { type: 'object' } }, spur: { type: 'string' } } } } };

export const WERKZEUGE_FAHRPLAN: Werkzeug[] = [
  { name: 'fahrplan', description: langText('fahrplan',
      'The visible plan of the next blocks: the human reads each step as one sentence on the page and can say NOT. aktion: dazu {eintraege} | los | halt | weg {nr} | leer | lies {seit?, alle?} | warte {seit?, sek?}. Silence means yes. NOT and refusals reach you through warte.',
      'The visible plan: the human sees what you will do next, as one plain sentence per block, and can say NOT. Silence means yes. Each block is run by the studio as an automation track of yours (name fp-<nr>), so every rule of a track holds. '
      + 'aktion dazu {eintraege: 1 to 16 steps {text, takte (8, 16, ... 64; default 16), energie 1 to 5, akt?, fahrten | spur, statt? {text, fahrten | spur}}}. fahrten are the moves of the tool spur (ramps and strom: patterns), ab_takt 1 = first bar of the block. Every step is checked at once: the answer lists dazu [{index, nr}] and abgelehnt [{index, grund}]; the others are in. A block can only move controls and write patterns: load instruments, graphs and create streams beforehand. Lay two hours as several calls. '
      + 'aktion los starts at the next phrase at least 3 bars ahead (only when the human asked for the set to run). Only one block is armed, 2 bars before its start. A running plan with nothing left is over (bereit) 32 bars after its last block: then los again. halt holds the plan; nothing starts on its own afterwards, and Stop Cypher, abbrechen, stille, a stopped clock or a restart hold it too. weg {nr} and leer take steps out (what starts in less than 16 bars stays, except after halt). '
      + 'aktion warte {seit: ereignis_nr, sek up to 240} returns when something concerns you: grund ereignis (ereignisse: art not = the human said NOT to text, so do not offer that kind next; refused with grund; spare; partly; halt; empty), gehalten, wenig (fewer than 2 steps waiting: lay more) or zeit (call again). Call warte again and again while the plan runs; NOT needs nothing from you, the spare moves in by itself. '
      + 'lies answers {zustand (bereit, laeuft, gehalten), halt_grund, takt, naechster_takt, laeuft, offen, offen_takte, voraus (next 8; alle: true for all), gespielt, ereignis_nr}.'),
    inputSchema: { type: 'object', additionalProperties: false, required: ['aktion'], properties: {
      aktion: { type: 'string', enum: ['dazu', 'los', 'halt', 'weg', 'leer', 'lies', 'warte'] },
      eintraege: { type: 'array', minItems: 1, maxItems: 16, items: SCHRITT, description: 'dazu: the steps, appended in this order' },
      nr: { type: 'integer', description: 'weg: the number of the step' },
      seit: { type: 'integer', description: 'lies, warte: only events after this ereignis_nr' },
      alle: { type: 'boolean', description: 'lies: every waiting step' },
      sek: { type: 'integer', minimum: 1, maximum: WARTE_MAX_S, description: 'warte: how long at most (default 120)' } } },
    lauf: (p) => (p.aktion === 'lies' ? lies(p) : p.aktion === 'warte' ? warte(p) : http('POST', '/fahrplan', p)) },
];
