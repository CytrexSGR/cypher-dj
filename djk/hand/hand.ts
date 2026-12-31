#!/usr/bin/env node
// djk-hand: Cyphers Hand an djk als MCP-Server (stdio). Plan docs/superpowers/plans/2026-09-28-djk-hand-mcp.md.
// Jeder Aufruf geht als HTTP an den Seiten-Server mit dem Kopf x-djk-quelle: cypher; der Server setzt damit die Quelle
// cypher in jeden Kern-Befehl (Stop Cypher blockt, Andreas' Hand bricht Rampen ab, „nur Hand“-Regler lehnt der Kern ab,
// Kanäle und Decks sind für Cypher frei, nur die Rampenregel bleibt).
// Aufruf: node hand.ts [--seite http://127.0.0.1:47300]
import { bereichVon, bereichText } from './hand_areas.ts';
import { runNamed } from './hand_graph_names.ts';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { SkillsExtension, type SkillFiles } from '@modelcontextprotocol/server/ext/skills';
import { nodeSkillFiles } from '@modelcontextprotocol/server/ext/skills/node';
import { ALLE_STROEME } from '../contract/streams.ts';
import { SEITE, FEHL_STATUS, type Json, AUFRUF, AUFRUF_PRAEFIX, unbekanntesFeld, kappeText, type Werkzeug, LETTERS_TO, STRIPS_LIST, PLACES_WORD_CAP, orList, lettersOfKind, FREE_LETTERS_TO, PLAYER_PLACE_LETTERS } from './hand_core.ts';
import { WERKZEUGE_LIVE } from './hand_live.ts';
import { WERKZEUGE_BIBLIOTHEK } from './hand_library.ts';
import { WERKZEUGE_WEITER } from './hand_weiter.ts';
import { WERKZEUGE_PROJ } from './hand_proj.ts';
import { WERKZEUGE_PROJ_CLIPS } from './hand_proj_clips.ts';
import { WERKZEUGE_SAMPLER } from './hand_sampler.ts';
import { WERKZEUGE_VOX } from './hand_vox.ts';
import { WERKZEUGE_WAVE } from './hand_wave.ts';
import { WERKZEUGE_RISER } from './hand_riser.ts';
import { WERKZEUGE_JAM } from './hand_jam.ts';
import { WERKZEUGE_KOMMENTAR } from './hand_kommentar.ts';
import { WERKZEUGE_MASCHINE } from './hand_machine.ts';
import { WERKZEUGE_UEBERBLICK } from './hand_ueberblick.ts';
import { WERKZEUGE_GEWISSEN } from './hand_gewissen.ts';
import { WERKZEUGE_SCHRITTE } from './hand_schritte.ts';
import { WERKZEUGE_SCHWARM } from './hand_schwarm.ts';
import { WERKZEUGE_VERHALTEN } from './hand_verhalten.ts';
import { WERKZEUGE_SPEKTRUM } from './hand_spectrum.ts';
import { WERKZEUGE_SENDUNG } from './hand_sendung.ts';
import { WERKZEUGE_STAGE } from './hand_stage.ts';
import { WERKZEUGE_EINSTELLUNGEN } from './hand_einstellungen.ts';
import { WERKZEUGE_CDJ } from './hand_cdj.ts';
import { WERKZEUGE_VORBEREITUNG } from './hand_vorbereitung.ts';
import { WERKZEUGE_OHR, OHR } from './hand_ear.ts';
import { WERKZEUGE_HOERBANK } from './hand_hoerbank.ts';
import { WERKZEUGE_RACK } from './hand_rack.ts';
import { WERKZEUGE_SHEET } from './hand_sheet.ts';
import { WERKZEUGE_COUNT } from './hand_count.ts';
import { WERKZEUGE_FAHRPLAN } from './hand_fahrplan.ts';

let aufrufZaehler = 0;
const W: Werkzeug[] = [
  ...WERKZEUGE_LIVE,
  ...WERKZEUGE_BIBLIOTHEK,
  ...WERKZEUGE_WEITER,
  ...WERKZEUGE_PROJ,
  ...WERKZEUGE_PROJ_CLIPS,
  ...WERKZEUGE_SAMPLER,
  ...WERKZEUGE_VOX,
  ...WERKZEUGE_WAVE,
  ...WERKZEUGE_RISER,
  ...WERKZEUGE_JAM,
  ...WERKZEUGE_KOMMENTAR,
  ...WERKZEUGE_MASCHINE,
  ...WERKZEUGE_UEBERBLICK,
  ...WERKZEUGE_GEWISSEN,
  ...WERKZEUGE_SCHRITTE,
  ...WERKZEUGE_SCHWARM,
  ...WERKZEUGE_VERHALTEN,
  ...WERKZEUGE_SPEKTRUM,
  ...WERKZEUGE_SENDUNG,
  ...WERKZEUGE_STAGE,
  ...WERKZEUGE_EINSTELLUNGEN,
  ...WERKZEUGE_CDJ,
  ...WERKZEUGE_VORBEREITUNG,
  ...WERKZEUGE_OHR,
  ...WERKZEUGE_HOERBANK,
  ...WERKZEUGE_RACK,
  ...WERKZEUGE_SHEET,
  ...WERKZEUGE_COUNT,
  ...WERKZEUGE_FAHRPLAN,
];

// Ergebnis → MCP: HTTP ≥ 400 oder eine Quittung mit Fehlerstatus ist ein Werkzeugfehler mit Grund
function antwort(r: { code: number; j: Json; text?: string; roh?: string }, werkzeug = ''): { content: { type: 'text'; text: string }[]; isError?: boolean } {
  const q = r.j.quittung as { status: number; grund: string } | null | undefined;
  const fehler = r.code >= 400 || (q && FEHL_STATUS.has(q.status));
  if (fehler && r.roh !== undefined) return { content: [{ type: 'text', text: r.roh }], isError: true };   // plan 7: the tag tools carry {ok, grund, text} of the page unchanged
  // A5: a receipt of status 6 (ausserhalb_bereich) on a regler path names the range of that path
  const fe = r.j.felder as { pfad?: unknown; nach?: unknown } | undefined;
  const bereich = q?.status === 6 && q.grund === 'ausserhalb_bereich' && typeof fe?.pfad === 'string' ? bereichVon(fe.pfad) : null;
  const text = fehler
    // Ohr T11: kein_hoerschein trägt urteil/gruende des letzten Scheins (server.ts regler()) — mitgeben, sonst
    // verschwindet der Beleg für den Fehlerfall hinter der generischen Fehlerform.
    // ziel: welche Fahrt einer Spur abgelehnt wurde (ueber_projekt, D1 Spec 6.22/6.30)
    // seq_geleert: a stopped track of a SEQ deck place was ejected by this refused open; the same call may succeed now (plan seq-fader-frei)
    ? JSON.stringify({ fehler: r.j.fehler ?? q?.grund ?? `http ${r.code}`, text: bereich && fe ? bereichText(fe.pfad as string, fe.nach, bereich) : r.j.text, bereich: bereich ?? undefined, detail: r.j.detail, details: r.j.details, ziel: r.j.ziel, urteil: r.j.urteil, gruende: r.j.gruende, seq_geleert: r.j.seq_geleert, quittung: q ?? undefined })
    : r.text ?? JSON.stringify(r.j);
  const gekappt = kappeText(text, werkzeug);   // finding 6: no answer floods the context, a cut one says how to read the rest
  return fehler ? { content: [{ type: 'text', text: gekappt }], isError: true } : { content: [{ type: 'text', text: gekappt }] };
}

// MCP 2026-07-28: djk-hand ships the agent skills with its tools (skills over MCP), so a client that connects the hand
// gets them without copying files. Source: the public skills of the project, found next to the program (skills/ at the
// root of a checkout or the package; docs/veroeffentlichung/public/skills in the working repo). DJK_HAND_SKILLE names
// another folder of skill folders, DJK_HAND_SKILLE_NUR limits it to a comma list. No folder: no skills, tools unaffected.
const HIER = path.dirname(fileURLToPath(import.meta.url));
const SKILL_WURZEL = process.env.DJK_HAND_SKILLE
  ?? [path.resolve(HIER, '../../skills'), path.resolve(HIER, '../../docs/veroeffentlichung/public/skills')].find((d) => fs.existsSync(d));
const SKILL_NUR = process.env.DJK_HAND_SKILLE_NUR ? new Set(process.env.DJK_HAND_SKILLE_NUR.split(',').map((x) => x.trim()).filter(Boolean)) : undefined;
function nurDiese(f: SkillFiles, nur: Set<string>): SkillFiles {
  const erlaubt = (p: string) => nur.has(p.split('/')[0]);
  return {
    list: async (dir) => (dir === '' ? (await f.list(dir)).filter((e) => nur.has(e.name)) : (erlaubt(dir) ? f.list(dir) : [])),
    read: async (p) => { if (!erlaubt(p)) throw new Error(`skill not served: ${p}`); return f.read(p); },
  };
}

let skille: SkillsExtension | undefined;
try {
  if (!SKILL_WURZEL) throw new Error('no skills folder');
  const dateien = nodeSkillFiles(SKILL_WURZEL);
  const katalog = await SkillsExtension.load(SKILL_NUR ? nurDiese(dateien, SKILL_NUR) : dateien, { onWarning: (w) => console.error('djk-hand skill:', JSON.stringify(w)) });
  skille = katalog;
  console.error(`djk-hand: ${katalog.entries.length} skills`);
} catch (e) { console.error(`djk-hand: no skills (${(e as Error).message})`); }

// Wave 25: sent at initialize (Claude Code shows it; Hermes reads only the capabilities of the initialize answer, so the tool texts of ueberblick, lage and studio carry the same first step), so a new session knows what it plays with before the human says a word. Plain facts and the one first step; the tool texts
// carry the rest. The fixed numbers are the stream table of contract/streams.ts and the places of the live container.
const INSTRUCTIONS = [
  'djk-hand is the hand of the cypher-dj studio: you play, mix and produce through these tools.',
  `First step of every session: call ueberblick once, before anything else. It reads what the studio holds right now and changes nothing.`,
  `The studio has ${ALLE_STROEME.length} Strudel streams (${ALLE_STROEME.join(', ')}), no ninth: when the streams are full, merge two parts into one stream or use the SEQ deck and the loop player.`,
  PLACES_WORD_CAP + ' DJ places ' + LETTERS_TO + ' (strips ' + STRIPS_LIST + '). ' + FREE_LETTERS_TO + ' hold the Strudel module, a SEQ deck or a groove machine, ' + orList(PLAYER_PLACE_LETTERS, ' and ') + ' also a track or stems; a stream sounds through its place. ' + orList(lettersOfKind('loops'), ' and ') + ' is the loop player (tools loopdeck and session): loops on the core beat.',
  'Before you write to a stream, read studio: AUTO off means the human holds it and your write is refused. After a write, check pegel: a channel that is not listed is silent.',
  skille !== undefined
    ? 'Skills come with this server: djk-live (play over streams and decks), djk-jam (a jam that becomes a song), djk-production, djk-craft (what to play), djk-measure (before you say how it sounds), djk-set (library, stick, broadcast), djk-release (hand a track out), djk-stage (pictures); load the one that fits.'
    : 'Skills djk-live, djk-jam, djk-production, djk-craft, djk-measure, djk-set, djk-release and djk-stage tell how to play; this server could not load them, so use them from your own skill folder if you have them.',
].join(' ');

// A session that ends without `ohr stopp` (stdin closed, or a signal) must not leave the ear's own recording running: the recorder is a unit of its own
// and would write on until the disk is nearly full.
const ohrBeenden = (): Promise<unknown> => OHR.stopp().catch(() => undefined);
process.stdin.once('end', () => void ohrBeenden());
// `on`, not `once`: a second signal would otherwise end the process by default before the stop is sent; stopp() makes it wait for the same clean-up
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void ohrBeenden().finally(() => process.exit(0)));

// serveStdio picks the era from the opening exchange: 2026-07-28 (server/discover) or 2025 (initialize), one instance per connection
serveStdio(() => {
  const mcp = new McpServer({ name: 'djk-hand', version: '0.2.0' }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });
  mcp.server.setRequestHandler('tools/list', async () => ({ tools: W.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) }));
  mcp.server.setRequestHandler('tools/call', async (req) => {
    const w = W.find((x) => x.name === req.params.name);
    if (!w) return { content: [{ type: 'text', text: `unknown tool ${req.params.name}` }], isError: true };
    const args = (req.params.arguments ?? {}) as Json;
    const kopf = { werkzeug: w.name, aktion: w.aktion?.(args) ?? (typeof args.aktion === 'string' ? args.aktion : null), aufruf: `${AUFRUF_PRAEFIX}-${++aufrufZaehler}` };
    const fremd = unbekanntesFeld(w, args);
    if (fremd !== null) return antwort(fremd);
    try { return antwort(await AUFRUF.run(kopf, () => runNamed(w.name, args, (named) => w.lauf(named))), w.name); }
    catch (e) { return { content: [{ type: 'text', text: JSON.stringify({ fehler: 'seite_nicht_erreichbar', text: (e as Error).message, seite: SEITE }) }], isError: true }; }
  });
  skille?.attach(mcp);
  return mcp;
});
