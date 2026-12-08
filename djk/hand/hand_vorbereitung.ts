// The hand tools of library preparation (library plan): `bibliothek_ordner` (task 5) adds a folder of tracks to the media library and reads the scan.
// A sibling file of the tool tables. Every tool is a thin wrapper over routes of the page server (`/quellen`, `/quellen/dazu`, `/quellen/einlesen`),
// so page and agent walk the same code path with the same refusals. The tools keep no state and read no file;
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

const nein = (text: string): { code: number; j: Json } => fehlerAntwort(400, 'argument_ungueltig', text);
/** A name the route takes: 1 to 40 characters, no slash, and none that the CLI would read as an option (leading '-') or the page trims (leading space). */
const nameOk = (x: unknown): x is string => typeof x === 'string' && x.length >= 1 && x.length <= NAME_MAX && !x.includes('/') && !/^[-\s]/.test(x);

export const WERKZEUGE_VORBEREITUNG: Werkzeug[] = [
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
];
