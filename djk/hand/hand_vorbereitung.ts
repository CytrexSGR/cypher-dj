// The hand tools of library preparation (library plan): `bibliothek_ordner` (task 5) adds a folder of tracks to the media library and reads the scan,
// `vorbereitung` (task 14) runs and reads the preparation runner (`/vorbereitung/...`), `bibliothek_pflege` (task 22) reads the library care report
// and hides or shows tracks in the browser (`/vorbereitung/pflege`, `/vorbereitung/ausblenden`).
// A sibling file of the tool tables. Every tool is a thin wrapper over routes of the page server (`/quellen`, `/quellen/dazu`, `/quellen/einlesen`,
// `/vorbereitung/stand`, ...), so page and agent walk the same code path with the same refusals. The tools keep no state and read no file;
// the media library is only ever written by its own CLI.
import { type Json, httpGrund, fehlerAntwort, isObj, type Werkzeug } from './hand_core.ts';

const AKTIONEN = ['dazu', 'einlesen', 'stand', 'quellen'] as const;
const ARTEN = ['track', 'sample', 'loop', 'oneshot'] as const;
const NAME_MAX = 40;

/**
 * The source name of a folder: lower case, [a-z0-9 _-], at most 40, never a leading '-' or space (the CLI would read '-' as an option);
 * a taken name gets " 2", " 3" ... Mirrors `ordnerName` of ui/public/browser/sektion_library.js; hand_library_ordner.test.mjs keeps both equal.
 */
export function ordnerName(pfad: unknown, vergeben: readonly unknown[] = []): string {
  const teil = String(pfad ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? '';
  const roh = teil.replace(/ß/g, 'ss').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const basis = roh.replace(/[^a-z0-9 _-]/g, '').replace(/\s+/g, ' ').replace(/^[-\s]+/, '').slice(0, NAME_MAX).trim() || 'tracks';
  const belegt = new Set(vergeben.map((n) => String(n).toLowerCase()));
  if (!belegt.has(basis)) return basis;
  for (let i = 2; ; i++) {
    const endung = ` ${i}`;
    const name = `${basis.slice(0, NAME_MAX - endung.length).trim()}${endung}`;
    if (!belegt.has(name)) return name;
  }
}

// ---- `vorbereitung` (task 14) -----------------------------------------------------------------------------------------------------------------------
const V_AKTIONEN = ['stand', 'start', 'stopp', 'pause', 'auftrag', 'fehler'] as const;
const V_FELDER: Record<(typeof V_AKTIONEN)[number], readonly string[]> = {
  stand: [], start: ['jobs'], stopp: [], pause: ['an'], auftrag: ['material_ids', 'prioritaet', 'neu'], fehler: ['max'],
};
const PRIORITAETEN = ['jetzt', 'ordner', 'set', 'zuletzt', 'bestand'] as const;   // the order of the queue (djk/vorbereitung/job.py), best first
const AUFTRAG_MAX = 2000, FEHLER_MAX = 1000;                                     // the limits of the routes (areas/vorbereitung/area.ts)
const PAUSE_TEXT: Record<string, string> = { musik: 'music', kern: 'music', cdj: 'cdj export', pause: 'pause' };
const gruppe = (n: number): string => String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const zahlOr0 = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0);

/** Why the last run stopped with work left: the runner's own safeguards write `halt` into the state file (series of alike failures, changed code). */
function haltTeil(halt: unknown): string[] {
  if (!isObj(halt)) return [];
  if (halt.art === 'serienfehler' && typeof halt.zahl === 'number' && halt.zahl > 0) {
    return [`stopped: ${gruppe(halt.zahl)} tracks in a row failed in ${String(halt.stufe ?? '?')} (${String(halt.grund ?? '?')})`];
  }
  return halt.art === 'code_geaendert' ? ['stopped: code changed during the run'] : [];
}

/**
 * The one line `vorbereitung stand` answers: "412 of 6 418 prepared tonight, 3 errors, paused: music". The base is what can still run or has run
 * (done + open + running + failed): excluded tracks, tracks whose file is not reachable and tracks without a detectable beat (their own count,
 * not an error) are not part of it.
 * Pure; takes the answer of GET /vorbereitung/stand.
 */
export function standZeile(stand: unknown): string {
  if (!isObj(stand) || !isObj(stand.auftrag)) return 'no state';
  const a = stand.auftrag, lauf = isObj(stand.lauf) ? stand.lauf : null;
  const fertig = zahlOr0(a.fertig), fehler = zahlOr0(a.fehler), ohneTakt = zahlOr0(a.ohne_takt);
  const basis = fertig + zahlOr0(a.offen) + zahlOr0(a.laeuft) + fehler;
  const laeuft = stand.laeuft === true;
  const grund = laeuft && typeof lauf?.pause_grund === 'string' ? lauf.pause_grund : stand.pause === true ? 'pause' : '';
  const teile = [
    basis === 0 ? 'nothing queued' : `${gruppe(fertig)} of ${gruppe(basis)} prepared${laeuft && lauf?.nacht === true ? ' tonight' : ''}`,
    ...(fehler > 0 ? [`${gruppe(fehler)} ${fehler === 1 ? 'error' : 'errors'}`] : []),
    ...(ohneTakt > 0 ? [`${gruppe(ohneTakt)} without beat`] : []),
    grund ? `paused: ${PAUSE_TEXT[grund] ?? grund}` : laeuft ? 'running' : 'idle',
    ...(!laeuft && lauf ? haltTeil(lauf.halt) : []),
  ];
  return teile.join(', ');
}

// ---- `bibliothek_pflege` (task 22) ------------------------------------------------------------------------------------------------------------------
const P_AKTIONEN = ['bericht', 'ausblenden', 'einblenden'] as const;
const P_FELDER: Record<(typeof P_AKTIONEN)[number], readonly string[]> = { bericht: ['max'], ausblenden: ['material_ids'], einblenden: ['material_ids'] };
const PFLEGE_MAX = 200, AUSBLENDEN_MAX = 2000;   // the limits of the routes (areas/vorbereitung/area.ts)
const MID = /^[0-9a-f]{16}$/;
const mehrzahl = (n: number, eins: string, viele: string): string => `${gruppe(n)} ${n === 1 ? eins : viele}`;

/**
 * The one line `bibliothek_pflege bericht` adds: "2 410 tracks: 120 same file, 85 same audio, 2 versions, 0 broken, 40 missing details,
 * 6 unreachable, 30 excluded, 12 hidden". Pure; takes the answer of GET /vorbereitung/pflege.
 */
export function pflegeZeile(bericht: unknown): string {
  if (!isObj(bericht) || !isObj(bericht.zahlen) || typeof bericht.tracks !== 'number') return 'no report';
  const z = bericht.zahlen, n = (k: string): number => zahlOr0(z[k]);
  const versteckt = Array.isArray(bericht.ausgeblendet) ? bericht.ausgeblendet.length : 0;
  return `${mehrzahl(zahlOr0(bericht.tracks), 'track', 'tracks')}: ${gruppe(n('gleiche_datei'))} same file, ${gruppe(n('gleicher_klang'))} same audio, `
    + `${mehrzahl(n('fassungen'), 'version', 'versions')}, ${gruppe(n('kaputt'))} broken, ${gruppe(n('ohne_angaben'))} missing details, `
    + `${gruppe(n('unerreichbar'))} unreachable, ${gruppe(n('ausgeschlossen'))} excluded, ${gruppe(versteckt)} hidden`;
}

const nein = (text: string): { code: number; j: Json } => fehlerAntwort(400, 'argument_ungueltig', text);
/** A name the route takes: 1 to 40 characters, no slash, and none that the CLI would read as an option (leading '-') or the page trims (leading space). */
const nameOk = (x: unknown): x is string => typeof x === 'string' && x.length >= 1 && x.length <= NAME_MAX && !x.includes('/') && !/^[-\s]/.test(x);

export const WERKZEUGE_VORBEREITUNG: Werkzeug[] = [
  { name: 'bibliothek_nml',
    description: 'Take over the collection of another DJ program from its collection.nml file (cues, loops, playlists, keys, comments, ratings). '
      + 'Without uebernehmen: only reads {pfad} and answers what is in it (tracks, found = in the library here, elsewhere, cues, loops, playlists, broken, '
      + 'sentence); nothing is written. With uebernehmen true (after the human said so): takes it over. Playlists and 4 and 5 star tracks become '
      + 'collections, keys and short comments fill empty tags, cues and loops land on our grid when the hot cues of a prepared track are read. '
      + 'Nothing set here is overwritten; reading the same file again adds only what is new. Tracks are matched by file name, size and length. '
      + 'Refusals: not_a_collection_file (400), pfad_fehlt (404), pfad_ausserhalb (403: only below home, /media/<user> and /mnt), nml_too_large (413).',
    inputSchema: { type: 'object', required: ['pfad'], properties: {
      pfad: { type: 'string', minLength: 1, description: 'absolute path of the collection.nml file on this machine' },
      uebernehmen: { type: 'boolean', description: 'true: take it over; default false: only say what is in it' } },
      additionalProperties: false },
    lauf: async (p) => {
      const { pfad, uebernehmen } = p as { pfad?: unknown; uebernehmen?: unknown };
      if (typeof pfad !== 'string' || pfad === '') return fehlerAntwort(400, 'argument_fehlt', 'bibliothek_nml needs pfad');
      const read = await httpGrund('POST', '/nml/read', { pfad });
      if (read.code !== 200 || uebernehmen !== true) return read;
      return httpGrund('POST', '/nml/apply', { id: (read.j as { id?: unknown }).id });
    } },
  { name: 'bibliothek_ordner',
    description: 'Folders of the media library (the tracks) and their scan. '
      + 'aktion dazu {pfad, name?, art?}: registers a folder (absolute path on this machine) as a source and reads its new tracks at once; '
      + 'art defaults to track (also sample, loop, oneshot); without name the tool derives one from the folder name '
      + '(lower case, [a-z0-9 _-], at most 40, a taken name gets " 2"); '
      + 'answers the source list and, for a folder of tracks, einlesen: the scan state '
      + '(phase ruht | scan | katalog | fertig | fehler, neu = new tracks, auftrag = how many queue rows it made (also excluded and unreachable ones), '
      + 'ausgeschlossen = of those the ones that never run: a root\'s ohne list, unknown format, shorter than 90 s or longer than 20 min, '
      + 'ohne_datei, grund). '
      + 'A scan that cannot start does not fail the add: the folder stays and einlesen carries phase fehler with the reason. '
      + 'aktion einlesen {name}: reads the tracks of a known source again (POST /quellen/einlesen). '
      + 'aktion stand: the scan state (GET /quellen/einlesen). '
      + 'aktion quellen: the source list (GET /quellen): each source with name, art, pfad, erreichbar. '
      + 'Reading the library never changes your files. '
      + 'Refusals carry fehler (the reason) and text: argument_ungueltig (400; also a missing pfad or name, a name that starts with - or a space), '
      + 'unbekannt (404, no source with that name), ordner_unerreichbar (409, the folder is not reachable now: drive off), '
      + 'ordner_scan_laeuft (409, another folder is being read), '
      + 'quellen_fehler (503 or 500, the scan is not set up on this server or the source list failed).',
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: [...AKTIONEN], description: 'dazu | einlesen | stand | quellen' },
      pfad: { type: 'string', minLength: 1, description: 'dazu: the absolute path of the folder on this machine' },
      name: { type: 'string', minLength: 1, maxLength: NAME_MAX,
        description: 'dazu: the source name (default: derived from the folder name); einlesen: the name of the source to read again' },
      art: { type: 'string', enum: [...ARTEN], description: 'dazu: what the folder holds, default track' } },
      additionalProperties: false },
    lauf: async (p) => {
      const { aktion, pfad, name, art } = p as { aktion?: unknown; pfad?: unknown; name?: unknown; art?: unknown };
      if (typeof aktion !== 'string' || !(AKTIONEN as readonly string[]).includes(aktion)) {
        return fehlerAntwort(400, 'aktion_unbekannt', `aktion must be one of ${AKTIONEN.join(', ')}`);
      }
      if (aktion === 'quellen') return httpGrund('GET', '/quellen');
      if (aktion === 'stand') return httpGrund('GET', '/quellen/einlesen');
      if (aktion === 'einlesen') {
        if (pfad !== undefined || art !== undefined) return nein('einlesen takes only name (the source to read again)');
        if (typeof name !== 'string' || name === '') return nein('aktion einlesen needs name (a source as aktion quellen lists it)');
        return httpGrund('POST', '/quellen/einlesen', { name });
      }
      if (typeof pfad !== 'string' || pfad === '') return nein('aktion dazu needs pfad (the absolute path of the folder)');
      if (art !== undefined && (typeof art !== 'string' || !(ARTEN as readonly string[]).includes(art))) return nein(`art is one of ${ARTEN.join(', ')}`);
      if (name !== undefined && !nameOk(name)) return nein(`name: 1 to ${NAME_MAX} characters, no slash, not starting with - or a space`);
      let wahl = name as string | undefined;
      if (wahl === undefined) {
        const q = await httpGrund('GET', '/quellen');
        if (q.code >= 400) return q;
        const wurzeln = Array.isArray(q.j.wurzeln) ? q.j.wurzeln : [];
        const vergeben = wurzeln.map((w) => (isObj(w) ? w.name : undefined)).filter((n) => typeof n === 'string');
        wahl = ordnerName(pfad, vergeben);
      }
      return httpGrund('POST', '/quellen/dazu', { name: wahl, pfad, art: art ?? 'track' });
    } },
  { name: 'vorbereitung',
    description: 'Preparation of the tracks of the media library: analysis, bar one, key, loudness, chords, waveforms, '
      + 'run by a queue while the computer is on and the studio is silent '
      + '(the run works only after the studio has been silent for 10 minutes: while music plays it waits). '
      + 'aktion stand: ONE short line, for example "412 of 6 418 prepared tonight, 3 errors, paused: music" '
      + '(zeile; also laeuft, pause, auftrag = queue counts offen | laeuft | fertig | fehler | ohne_datei | ausgeschlossen | ohne_takt (no beat found, not an error) | gesamt, '
      + 'lauf = the runner\'s state file, timer). '
      + 'aktion start {jobs?}: starts a run now (jobs 1 to 3); a run that is active is joined, not started twice; '
      + 'while music plays the answer says pause_grund musik. '
      + 'aktion stopp: stops the run (a stop of a stopped run is fine). '
      + 'aktion pause {an?}: sets the pause file (an true, the default: also stops a running run and keeps new ones away) or removes it (an false). '
      + 'aktion auftrag {material_ids, prioritaet?}: puts tracks (16 hex characters each, as stoebern lists them) into the queue; '
      + 'prioritaet jetzt (default) | ordner | set | zuletzt | bestand, best first; a track queued twice keeps the better priority; '
      + 'neu true also puts tracks whose preparation failed back into the queue with fresh attempts (without it a failed track stays failed). '
      + 'aktion fehler {max?}: the failed tracks with the reason, stage and attempts (file names only, no folders). '
      + 'The tool never changes your files; it writes the studio\'s own stores and queue. '
      + 'Refusals carry fehler (the reason) and text: argument_ungueltig (400; a missing or malformed argument, one that does not belong to the action), '
      + 'mid_ungueltig (400, a material id that is not 16 hex characters), vorbereitung_unbekannt (404, a track is not in the media library), '
      + 'vorbereitung_fehler (500, the runner or its queue could not be reached).',
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: [...V_AKTIONEN], description: 'stand | start | stopp | pause | auftrag | fehler' },
      material_ids: { type: 'array', minItems: 1, maxItems: AUFTRAG_MAX, items: { type: 'string', pattern: '^[0-9a-f]{16}$' },
        description: 'auftrag: the tracks to queue (material ids)' },
      prioritaet: { type: 'string', enum: [...PRIORITAETEN], description: 'auftrag: queue priority, default jetzt' },
      neu: { type: 'boolean', description: 'auftrag: true requeues failed tracks (fresh attempts); default false' },
      jobs: { type: 'integer', minimum: 1, maximum: 3, description: 'start: how many tracks at once, 1 to 3 (default from the night configuration)' },
      an: { type: 'boolean', description: 'pause: true (default) sets the pause, false lifts it' },
      max: { type: 'integer', minimum: 1, maximum: FEHLER_MAX, description: `fehler: at most this many rows (default 100, at most ${FEHLER_MAX})` } },
      additionalProperties: false },
    lauf: async (p) => {
      const aktion = p.aktion;
      if (typeof aktion !== 'string' || !(V_AKTIONEN as readonly string[]).includes(aktion)) {
        return fehlerAntwort(400, 'aktion_unbekannt', `aktion must be one of ${V_AKTIONEN.join(', ')}`);
      }
      const erlaubt = V_FELDER[aktion as (typeof V_AKTIONEN)[number]];
      const fremd = Object.keys(p).filter((k) => k !== 'aktion' && p[k] !== undefined && !erlaubt.includes(k));
      if (fremd.length > 0) return nein(`aktion ${aktion} takes ${erlaubt.length ? erlaubt.join(', ') : 'no argument'} (not ${fremd.join(', ')})`);
      if (aktion === 'stand') {
        const r = await httpGrund('GET', '/vorbereitung/stand');
        if (r.code >= 400) return r;
        const j = r.j;
        return { code: r.code, j: { zeile: standZeile(j), laeuft: j.laeuft === true, pause: j.pause === true, auftrag: j.auftrag ?? null,
          lauf: j.lauf ?? null, timer: j.timer ?? null } };
      }
      if (aktion === 'stopp') return httpGrund('POST', '/vorbereitung/stopp', {});
      if (aktion === 'start') {
        const jobsFalsch = p.jobs !== undefined && (typeof p.jobs !== 'number' || !Number.isInteger(p.jobs) || p.jobs < 1 || p.jobs > 3);
        if (jobsFalsch) return nein('jobs is a whole number from 1 to 3');
        return httpGrund('POST', '/vorbereitung/start', { jetzt: true, ...(p.jobs !== undefined ? { jobs: p.jobs } : {}) });
      }
      if (aktion === 'pause') {
        if (p.an !== undefined && typeof p.an !== 'boolean') return nein('an is true or false');
        return httpGrund('POST', '/vorbereitung/pause', { an: p.an ?? true });
      }
      if (aktion === 'fehler') {
        if (p.max !== undefined && (typeof p.max !== 'number' || !Number.isInteger(p.max) || p.max < 1 || p.max > FEHLER_MAX)) {
          return nein(`max is a whole number from 1 to ${FEHLER_MAX}`);
        }
        return httpGrund('GET', `/vorbereitung/fehler${p.max !== undefined ? `?max=${p.max}` : ''}`);
      }
      const ids = p.material_ids;
      if (!Array.isArray(ids) || ids.length === 0 || ids.length > AUFTRAG_MAX || !ids.every((m) => typeof m === 'string')) {
        return nein(`aktion auftrag needs material_ids: a list of 1 to ${AUFTRAG_MAX} material ids (strings)`);
      }
      if (p.prioritaet !== undefined && (typeof p.prioritaet !== 'string' || !(PRIORITAETEN as readonly string[]).includes(p.prioritaet))) {
        return nein(`prioritaet is one of ${PRIORITAETEN.join(', ')}`);
      }
      if (p.neu !== undefined && typeof p.neu !== 'boolean') return nein('neu is true or false');
      return httpGrund('POST', '/vorbereitung/auftrag', { material_ids: ids, ...(p.prioritaet !== undefined ? { prioritaet: p.prioritaet } : {}),
        ...(p.neu === true ? { neu: true } : {}) });
    } },
  { name: 'bibliothek_pflege',
    description: 'Care of the media library: what is doubled, broken or missing, and hiding copies in the library browser. '
      + 'aktion bericht {max?}: the care report (zeile: one short line; tracks; zahlen: the count per class; '
      + 'one list per class cut to max, default 50, at most 200; ausgeblendet: the hidden material ids). '
      + 'Classes: gleiche_datei (one content at several paths, a mirrored folder pair counts once), '
      + 'gleicher_klang (the same audio in different files: behalten names the one to keep, the others are the copies; wirkt true when hiding a copy '
      + 'takes it out of the track list, false when it shares its row with the kept file because both are the same work), '
      + 'fassungen (one work with different audio: versions, never duplicates), kaputt (files that failed the check or the analysis), '
      + 'ohne_angaben (title, artist, BPM or key missing, with what the analysis could supply), unerreichbar (the drive is off), '
      + 'ausgeschlossen (never prepared: audio books, too short or too long, unknown format). Paths are cut to the folder name of the source. '
      + 'aktion ausblenden {material_ids}: hides tracks in the library browser (a list of the studio, reversible); '
      + 'aktion einblenden {material_ids}: shows them again. Hiding changes no file and no row of the media library. '
      + 'There is no action that moves, deletes or tags files: that stays with the person, in the page. '
      + 'Refusals carry fehler (the reason) and text: argument_ungueltig (400; a missing or malformed argument, one that does not belong to the action), '
      + 'mid_ungueltig (400, a material id that is not 16 hex characters), vorbereitung_pflege_fehler '
      + '(503 or 500, the library cannot be read or the report is not set up), vorbereitung_ausblenden_fehler (500, the hide list could not be written).',
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: [...P_AKTIONEN], description: 'bericht | ausblenden | einblenden' },
      material_ids: { type: 'array', minItems: 1, maxItems: AUSBLENDEN_MAX, items: { type: 'string', pattern: '^[0-9a-f]{16}$' },
        description: 'ausblenden, einblenden: the tracks (material ids, as the report and stoebern list them)' },
      max: { type: 'integer', minimum: 1, maximum: PFLEGE_MAX,
        description: `bericht: at most this many entries per list (default 50, at most ${PFLEGE_MAX})` } },
      additionalProperties: false },
    lauf: async (p) => {
      const aktion = p.aktion;
      if (typeof aktion !== 'string' || !(P_AKTIONEN as readonly string[]).includes(aktion)) {
        return fehlerAntwort(400, 'aktion_unbekannt', `aktion must be one of ${P_AKTIONEN.join(', ')}`);
      }
      const erlaubt = P_FELDER[aktion as (typeof P_AKTIONEN)[number]];
      const fremd = Object.keys(p).filter((k) => k !== 'aktion' && p[k] !== undefined && !erlaubt.includes(k));
      if (fremd.length > 0) return nein(`aktion ${aktion} takes ${erlaubt.join(', ')} (not ${fremd.join(', ')})`);
      if (aktion === 'bericht') {
        if (p.max !== undefined && (typeof p.max !== 'number' || !Number.isInteger(p.max) || p.max < 1 || p.max > PFLEGE_MAX)) {
          return nein(`max is a whole number from 1 to ${PFLEGE_MAX}`);
        }
        const r = await httpGrund('GET', `/vorbereitung/pflege${p.max !== undefined ? `?max=${p.max}` : ''}`);
        return r.code >= 400 ? r : { code: r.code, j: { zeile: pflegeZeile(r.j), ...r.j } };
      }
      const ids = p.material_ids;
      if (!Array.isArray(ids) || ids.length === 0 || ids.length > AUSBLENDEN_MAX || !ids.every((m) => typeof m === 'string' && MID.test(m))) {
        return nein(`aktion ${aktion} needs material_ids: a list of 1 to ${AUSBLENDEN_MAX} material ids (16 hex characters each)`);
      }
      return httpGrund('POST', '/vorbereitung/ausblenden', { material_ids: ids, an: aktion === 'ausblenden' });
    } },
];
