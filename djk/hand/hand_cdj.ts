// The hand tools of the CDJ export (plan task 23, spec 5.2 and 7.2): USB sticks in the Device Library format, filled from the studio's catalog.
// A sibling file of the tool tables. Every tool is a thin wrapper over the routes of the `cdj` area of the page server, so page and agent walk the
// same code path with the same refusals. The tools keep no state and read no file: the stick, the registry and the plan live behind the routes.
// Two things stay with the person and have no field here: the owner flag `erzwingen` (an export while music plays) and the page's own clicks.
import nodeHttp from 'node:http';
import { type Json, http, koepfe, SEITE, fehlerAntwort, isObj, type Werkzeug } from './hand_core.ts';

type Antwort = { code: number; j: Json; roh?: string };

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const LISTEN = ['saetze', 'listen', 'shas'] as const;
const OPTIONEN = ['memoryAbleiten', 'rasterLos', 'spiegeln'] as const;
/** The route waits up to 1830 s for the plan unit (its own cap is 1800 s); the tool waits a little longer. DJK_HAND_FRIST_CDJ_PLAN_MS overrides it. */
const FRIST_PLAN_MS = 1_920_000;

const nein = (text: string): Antwort => fehlerAntwort(400, 'argument_ungueltig', text);
const textListe = (x: unknown): x is string[] => Array.isArray(x) && x.every((t) => typeof t === 'string' && t !== '');

/** A refusal of the area goes to the caller whole (the confirmation names carry `anzahl` and `namen`), not cut down to reason and text. */
function weiter(r: Antwort): Antwort {
  return r.code >= 400 ? { ...r, roh: JSON.stringify(r.j) } : r;
}

const stickPfad = (stick: unknown, art = ''): string | Antwort => {
  if (typeof stick !== 'string' || !ID.test(stick)) return nein('stick is the id of a stick as cdj_sticks lists it (letters, digits, - and _, at most 64)');
  return `/cdj/stick/${stick}${art}`;
};

/** POST over node:http with its own limit: the plan of a large library takes longer than the default wait of fetch (300 s). */
function postMitFrist(pfad: string, daten: Json): Promise<Antwort> {
  const eingestellt = Number(process.env.DJK_HAND_FRIST_CDJ_PLAN_MS);
  const ms = Number.isFinite(eingestellt) && eingestellt > 0 ? eingestellt : FRIST_PLAN_MS;
  const koerper = JSON.stringify(daten);
  return new Promise((ok, fehl) => {
    let fertig = false;
    const ende = (f: () => void): void => { if (fertig) return; fertig = true; clearTimeout(uhr); f(); };
    const kopf = { 'content-type': 'application/json', 'content-length': Buffer.byteLength(koerper), ...koepfe() };
    const q = nodeHttp.request(SEITE + pfad, { method: 'POST', headers: kopf }, (a) => {
      let text = '';
      a.setEncoding('utf8');
      a.on('data', (t: string) => { text += t; });
      a.on('end', () => ende(() => { let j: Json; try { j = JSON.parse(text) as Json; } catch { j = { text }; } ok({ code: a.statusCode ?? 0, j }); }));
      a.on('error', (e) => ende(() => fehl(e)));
    });
    const uhr = setTimeout(() => ende(() => {
      q.destroy();
      ok({ code: 504, j: { fehler: 'hand_frist', text: `no answer from the page server within ${Math.round(ms / 1000)} s (tool limit of cdj_plan); `
        + 'the plan unit may still be running: a repeated call answers export_laeuft while it does, and the stored plan is there when it ends' } });
    }), ms);
    q.on('error', (e) => ende(() => fehl(e)));
    q.end(koerper);
  });
}

/** `hinzu` and `weg`: objects with the lists `saetze`, `listen`, `shas`; each list a list of non-empty text. Null when well formed, else the refusal. */
function pruefeListen(name: string, x: unknown): Antwort | null {
  if (x === undefined) return null;
  if (!isObj(x)) return nein(`${name} is an object with the lists ${LISTEN.join(', ')}`);
  for (const [k, v] of Object.entries(x)) {
    if (!(LISTEN as readonly string[]).includes(k)) return nein(`${name} has no list "${k}"; lists: ${LISTEN.join(', ')}`);
    if (!textListe(v)) return nein(`${name}.${k} is a list of non-empty text`);
  }
  return null;
}

function pruefeOptionen(x: unknown): Antwort | null {
  if (x === undefined) return null;
  if (!isObj(x)) return nein(`optionen is an object with the switches ${OPTIONEN.join(', ')}`);
  for (const [k, v] of Object.entries(x)) {
    if (!(OPTIONEN as readonly string[]).includes(k)) return nein(`optionen has no switch "${k}"; switches: ${OPTIONEN.join(', ')}`);
    if (k === 'rasterLos' ? v !== 'auslassen' && v !== 'ohne_raster' : typeof v !== 'boolean') {
      return nein(k === 'rasterLos' ? 'optionen.rasterLos is "auslassen" or "ohne_raster"' : `optionen.${k} is true or false`);
    }
  }
  return null;
}

const leer = (x: unknown): boolean => x === undefined || (isObj(x) && Object.keys(x).length === 0);
const stickSchema = { type: 'string', minLength: 1, maxLength: 64, description: 'the id of the stick: `id` of an entry of cdj_sticks (a name is not an id)' };
const listenSchema = (was: string): Json => ({
  type: 'object', additionalProperties: false,
  description: `${was}: lists of text, \`saetze\` (set slugs), \`listen\` (playlist names of the catalog), \`shas\` (single tracks by sha256)`,
  properties: Object.fromEntries(LISTEN.map((k) => [k, { type: 'array', items: { type: 'string', minLength: 1 } }])),
});

export const WERKZEUGE_CDJ: Werkzeug[] = [
  { name: 'cdj_sticks', description: 'USB sticks for Pioneer CDJ and XDJ players (classic Device Library, as rekordbox writes it). '
    + 'Lists every stick that is mounted now and every known stick that is absent (`GET /cdj/sticks`): '
    + '{sticks: [{id, name, zustand, da, mount, dateisystem, kapazitaet, frei, schreibbar, fremd, grund?, text?, rev, zuletzt, plan_hash, lauf}]}. '
    + 'zustand: `da` (named by this tool and present), `unbenannt` (no name yet: name it with cdj_benennen, its id is then a new one), '
    + '`fremd` (written by rekordbox or another tool: shown read only and never written), `abwesend` (known, not plugged in). '
    + 'schreibbar false names the reason in grund (file system not supported, mounted read only, foreign stick). '
    + '`lauf` is the key of the last run on that stick, the argument of cdj_bericht. Reading changes nothing.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    lauf: () => http('GET', '/cdj/sticks').then(weiter) },
  { name: 'cdj_stick_lesen', description: 'What a stick holds, read from the stick itself (`GET /cdj/stick/<id>`), also for a foreign stick: '
    + '{stick: <the entry of cdj_sticks>, inhalt: {tracks, listen, ...} | null}; inhalt is null for an absent stick. '
    + 'The content carries the playlists and the tracks as the player will read them, with the counts of cues, the grid and the waveform sections, '
    + 'and the health of the files (missing or damaged files, a database that cannot be read: stick_unlesbar, 422). Reading changes nothing. '
    + 'Refusals: kein_stick (404, the id is not known).',
    inputSchema: { type: 'object', required: ['stick'], properties: { stick: stickSchema }, additionalProperties: false },
    lauf: (p) => { const pf = stickPfad(p.stick); return typeof pf === 'string' ? http('GET', pf).then(weiter) : Promise.resolve(pf); } },
  { name: 'cdj_benennen', description: 'Names a stick (`POST /cdj/stick/<id>/benennen`): writes the marker file `PIONEER/cdj-stick.json` on the stick '
    + 'and enters '
    + 'it in the registry. A stick must be named before it can be assigned, planned or exported. '
    + 'Answers {stick: <the entry>, vorher}: after naming an unnamed stick its id is a new one (`stick.id`), '
    + '`vorher` is the id it had; use the new one from then on. '
    + 'rev: the revision of the entry (as in cdj_sticks), only to rename a stick that is named already; without it the current one is used. '
    + 'Refusals: stick_name_unzulaessig (400, empty, over 64 characters or control characters), stick_name_vergeben (409, another stick has the name), '
    + 'stick_fremd (a foreign stick is never marked), stick_nur_lesen and stick_dateisystem (the stick cannot be written), kein_stick (404), '
    + 'zuordnung_veraltet (409, the revision is old).',
    inputSchema: { type: 'object', required: ['stick', 'name'], additionalProperties: false, properties: {
      stick: stickSchema,
      name: { type: 'string', minLength: 1, maxLength: 64, description: 'the name of the stick, up to 64 characters, unique among the known sticks' },
      rev: { type: 'integer', minimum: 0, description: 'the revision of the stick entry to rename; default: the current one' } } },
    lauf: (p) => {
      const pf = stickPfad(p.stick, '/benennen');
      if (typeof pf !== 'string') return Promise.resolve(pf);
      if (typeof p.name !== 'string' || p.name.trim() === '') return Promise.resolve(nein('name is the name of the stick, as text'));
      if (p.rev !== undefined && (typeof p.rev !== 'number' || !Number.isSafeInteger(p.rev) || p.rev < 0)) {
        return Promise.resolve(nein('rev is a whole number from 0'));
      }
      return http('POST', pf, { name: p.name, ...(p.rev === undefined ? {} : { rev: p.rev }) }).then(weiter);
    } },
  { name: 'cdj_zuordnung', description: 'Reads or changes what goes to a stick (the assignment): sets, playlists and single tracks, and three options. '
    + 'Without hinzu, weg and optionen it reads (`GET /cdj/stick/<id>/zuordnung`): {zuordnung: {saetze, listen, shas, optionen, rev}, '
    + 'angebot: {sammlungen}, tracks: [{sha, titel, kuenstler, bpm, dauer_s}]} (the tracks of the assignment by name). '
    + 'With one of them it reads, applies the change and posts the whole assignment (`POST /cdj/stick/<id>/zuordnung`) with the revision it read, '
    + 'or with `rev` when you give one; answers {zuordnung}. weg is applied first, then hinzu; a name that is in a list already is not added twice. '
    + 'optionen: `memoryAbleiten` (true: derive memory cues from the cue files), `rasterLos` (`auslassen` skips a track without a beat grid, '
    + '`ohne_raster` exports it without), `spiegeln` (true: the stick mirrors the assignment, so the next plan removes tracks that are no longer assigned; '
    + 'the removal itself needs the confirmation of cdj_export). Only the fields you name change. '
    + 'Refusals: stick_unbenannt (409, name it first), zuordnung_veraltet (409, the assignment changed meanwhile: read again and repeat), '
    + 'zuordnung_ungueltig (400), kein_stick (404), stick_fremd, ki_gestoppt (a change under Stop Cypher).',
    inputSchema: { type: 'object', required: ['stick'], additionalProperties: false, properties: {
      stick: stickSchema,
      hinzu: listenSchema('what to add to the assignment'),
      weg: listenSchema('what to remove from the assignment'),
      optionen: { type: 'object', additionalProperties: false, description: 'the switches to change; the others stay',
        properties: { memoryAbleiten: { type: 'boolean' }, rasterLos: { type: 'string', enum: ['auslassen', 'ohne_raster'] }, spiegeln: { type: 'boolean' } } },
      rev: { type: 'integer', minimum: 0, description: 'the revision of the assignment the change is based on; default: the one just read' } } },
    lauf: async (p) => {
      const pf = stickPfad(p.stick, '/zuordnung');
      if (typeof pf !== 'string') return pf;
      const falsch = pruefeListen('hinzu', p.hinzu) ?? pruefeListen('weg', p.weg) ?? pruefeOptionen(p.optionen);
      if (falsch !== null) return falsch;
      if (p.rev !== undefined && (typeof p.rev !== 'number' || !Number.isSafeInteger(p.rev) || p.rev < 0)) return nein('rev is a whole number from 0');
      const gelesen = weiter(await http('GET', pf));
      if (leer(p.hinzu) && leer(p.weg) && leer(p.optionen)) return gelesen;
      if (gelesen.code !== 200) return gelesen;
      const z = gelesen.j.zuordnung;
      if (!isObj(z) || !LISTEN.every((k) => textListe(z[k])) || !isObj(z.optionen)) {
        return fehlerAntwort(502, 'antwort_unlesbar', 'the page server answered an assignment of a form this tool does not know');
      }
      const hinzu = (isObj(p.hinzu) ? p.hinzu : {}) as Record<string, string[]>;
      const weg = (isObj(p.weg) ? p.weg : {}) as Record<string, string[]>;
      const neu: Json = {};
      for (const k of LISTEN) {
        const raus = new Set(weg[k] ?? []);
        neu[k] = [...new Set([...(z[k] as string[]).filter((x) => !raus.has(x)), ...(hinzu[k] ?? [])])];
      }
      const rev = p.rev === undefined ? z.rev : p.rev;
      return weiter(await http('POST', pf, { ...neu, optionen: { ...z.optionen, ...(isObj(p.optionen) ? p.optionen : {}) }, rev }));
    } },
  { name: 'cdj_plan', description: 'Plans the export of a stick (`POST /cdj/plan`): compares what the assignment wants with what is on the stick and answers '
    + '{plan: {id, neu, geaendert, entfernt, gleich, ...}}: the tracks to add, the tracks to change (each with the reason), the tracks to remove, '
    + 'the count of the unchanged, the sizes, and the refusals of single tracks (plan.abgelehnt, with a reason each). `plan.id` is a hash of the plan '
    + 'content, the argument of cdj_export. Nothing is written to the stick. The work (tags, grids, cues, covers) runs in its own capped unit '
    + 'and the call waits for it, up to 32 minutes for a very large library; after that it answers hand_frist and the unit may still run. '
    + 'Refusals: musik_laeuft (409, a deck plays or the arrangement runs: no override, the plan work is not light), stick_unbenannt, kein_stick (404), '
    + 'stick_fremd, export_laeuft (409, a plan or a run is active on this stick), plan_misslungen (502), ki_gestoppt (Stop Cypher).',
    inputSchema: { type: 'object', required: ['stick'], properties: { stick: stickSchema }, additionalProperties: false },
    lauf: (p) => {
      const pf = stickPfad(p.stick);
      return typeof pf === 'string' ? postMitFrist('/cdj/plan', { stick: p.stick }).then(weiter) : Promise.resolve(pf);
    } },
  { name: 'cdj_export', description: 'Runs the export for a plan (`POST /cdj/stick/<id>/export`): copies the music and writes the stick database, '
    + 'in its own capped unit. '
    + 'The call answers at once {lauf, unit, stick, plan} (202); read the progress and the result with cdj_bericht {lauf}. '
    + 'plan is the `plan.id` of cdj_plan for this stick: the stored plan must be that one (plan_veraltet otherwise), and the assignment must not have '
    + 'changed since. A stick whose plan removes tracks needs `bestaetigt: true`: without it the answer is bestaetigung_fehlt (409) with `anzahl` and `namen`, '
    + 'the tracks that would go. Tell the person what goes before you confirm. '
    + 'Refusals: musik_laeuft (409, music plays: deleting, overwriting and exporting wait until it stops; the person can override it, an agent cannot), '
    + 'plan_fehlt (409, no stored plan: plan first), plan_veraltet (409), export_laeuft (409), stick_unbenannt, stick_fremd, stick_nur_lesen, '
    + 'stick_dateisystem, kein_stick (404), ki_gestoppt (Stop Cypher). '
    + 'A run that music interrupts ends as unterbrochen_musik and keeps the tracks it finished.',
    inputSchema: { type: 'object', required: ['stick', 'plan'], additionalProperties: false, properties: {
      stick: stickSchema,
      plan: { type: 'string', minLength: 1, maxLength: 128, description: '`plan.id` of the plan of cdj_plan for this stick' },
      bestaetigt: { type: 'boolean',
        description: 'true: the person has been told which tracks the plan removes and agrees (only needed when it removes tracks)' } } },
    lauf: (p) => {
      const pf = stickPfad(p.stick, '/export');
      if (typeof pf !== 'string') return Promise.resolve(pf);
      if (typeof p.plan !== 'string' || p.plan === '') return Promise.resolve(nein('plan is the id of a plan (plan.id of cdj_plan)'));
      if (p.bestaetigt !== undefined && typeof p.bestaetigt !== 'boolean') return Promise.resolve(nein('bestaetigt is true or false'));
      return http('POST', pf, { plan: p.plan, ...(p.bestaetigt === true ? { bestaetigt: true } : {}) }).then(weiter);
    } },
  { name: 'cdj_bericht', description: 'The report of a run (`GET /cdj/bericht/<lauf>`), `lauf` from the answer of cdj_export or from cdj_sticks. '
    + 'While the run goes on: {lauf, stick, laeuft: true}; ask again later. When it ended: {lauf, stick, ende, zaehler, abgelehnt, hinweise, '
    + 'ungeprueft_zeitbasis, quelle_cues, listen, dauer_ms}: ende is `fertig`, `abgebrochen`, `unterbrochen_musik` or `fehler` (then fehler {grund, text}); '
    + 'zaehler counts the tracks written, kept and removed; abgelehnt names the tracks that were refused with a reason each; hinweise are warnings; '
    + 'ungeprueft_zeitbasis lists the files whose time base is not verified at a player. Reading changes nothing. '
    + 'Refusals: bericht_fehlt (404, no report for that key).',
    inputSchema: { type: 'object', required: ['lauf'], additionalProperties: false, properties: {
      lauf: { type: 'string', minLength: 1, maxLength: 64, description: 'the key of the run: `lauf` of cdj_export or of an entry of cdj_sticks' } } },
    lauf: (p) => {
      if (typeof p.lauf !== 'string' || !ID.test(p.lauf)) return Promise.resolve(nein('lauf is the key of a run (letters and digits)'));
      return http('GET', `/cdj/bericht/${p.lauf}`).then(weiter);
    } },
  { name: 'cdj_leeren', description: 'Removes the library this tool wrote from a stick (`POST /cdj/stick/<id>/leeren`): the database is rewritten empty first, '
    + 'then the tracks it lists and their files go; it never touches a stick that rekordbox wrote and never deletes anything it did not write. '
    + 'Without `bestaetigt: true` nothing happens and the answer is bestaetigung_fehlt (409) with `anzahl` and `namen` of the tracks that would go. '
    + 'Tell the person what goes and wait for a yes before you confirm. With it, a run starts in its own unit: answers {lauf, unit, stick, plan, leeren: true} '
    + '(202), read the result with cdj_bericht {lauf}. '
    + 'Refusals: musik_laeuft (409, music plays: deleting waits until it stops), export_laeuft (409), stick_unbenannt, stick_fremd, stick_nur_lesen, '
    + 'stick_dateisystem, kein_stick (404), ki_gestoppt (Stop Cypher).',
    inputSchema: { type: 'object', required: ['stick'], additionalProperties: false, properties: {
      stick: stickSchema,
      bestaetigt: { type: 'boolean', description: 'true: the person has been told which tracks go and agrees; without it the call only names them' } } },
    lauf: (p) => {
      const pf = stickPfad(p.stick, '/leeren');
      if (typeof pf !== 'string') return Promise.resolve(pf);
      if (p.bestaetigt !== undefined && typeof p.bestaetigt !== 'boolean') return Promise.resolve(nein('bestaetigt is true or false'));
      return http('POST', pf, p.bestaetigt === true ? { bestaetigt: true } : {}).then(weiter);
    } },
];
