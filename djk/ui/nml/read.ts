// Reads a collection.nml file (the library file of another DJ program): tracks with cues, loops, grid markers, key, rating and comment,
// and the playlists. Own small tag scanner instead of an XML library: it never gives up on a damaged file, a broken entry is counted and
// skipped, a cut-off file yields what stands before the cut. Format versions 14 to 20 differ only in attributes we treat as optional.

export interface NmlCue { kind: 'cue' | 'loop' | 'grid'; startMs: number; lengthMs: number; pad: number | null; name: string }
export interface NmlTrack {
  /** The playlist key of the entry: volume + folder + file, as the playlists name it. */
  ref: string;
  /** Path as the other program stored it, with "/" separators and the volume in front (drive letter or volume name). */
  volume: string; dir: string; file: string;
  title: string; artist: string; comment: string;
  camelot: string | null;
  stars: number;
  bpm: number | null;
  sizeKb: number | null;
  durationS: number | null;
  cues: NmlCue[];
}
export interface NmlPlaylist { name: string; folders: string[]; refs: string[] }
export interface Nml { version: string; tracks: NmlTrack[]; playlists: NmlPlaylist[]; broken: number; smartSkipped: number }

export class NmlError extends Error {
  readonly reason: string;
  constructor(reason: string) { super(reason); this.reason = reason; }
}

const TAG = /<(\/?)([A-Za-z_][\w.-]*)((?:\s+[^\s=/<>"']+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/g;
const ATTR = /([^\s=/<>"']+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/g;
const LAST_HOTCUE = 7;   // the other program numbers its hot cue keys from 0; -1 is a stored cue without a key

const unescapeXml = (s: string): string => (s.indexOf('&') < 0 ? s : s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (m, k: string) => {
  if (k === 'amp') return '&';
  if (k === 'lt') return '<';
  if (k === 'gt') return '>';
  if (k === 'quot') return '"';
  if (k === 'apos') return "'";
  const n = k[1] === 'x' ? parseInt(k.slice(2), 16) : Number(k.slice(1));
  return n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
}));

function attributes(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of text.matchAll(ATTR)) out[m[1]] = unescapeXml(m[2] ?? m[3] ?? '');
  return out;
}

const num = (s: string | undefined): number | null => {
  if (s === undefined || s.trim() === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

// Key value 0..11 = C, Db, D ... B major, 12..23 = the minor keys in the same order.
const MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];
const MINOR = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];
const PITCH: Record<string, number> = { c: 0, 'c#': 1, db: 1, d: 2, 'd#': 3, eb: 3, e: 4, f: 5, 'f#': 6, gb: 6, g: 7, 'g#': 8, ab: 8, a: 9, 'a#': 10, bb: 10, b: 11 };

/** Camelot name from the numeric key value, or from the key text in one of the usual notations (8A, 1d, Am, C#); null when unknown. */
export function camelotOf(value: number | null, text: string | undefined): string | null {
  if (value !== null && Number.isInteger(value) && value >= 0 && value < 24) return value < 12 ? `${MAJOR[value]}B` : `${MINOR[value - 12]}A`;
  const t = (text ?? '').trim().replace(/♯/g, '#').replace(/♭/g, 'b');
  let m = /^(1[0-2]|0?[1-9])\s*([ABab])$/.exec(t);
  if (m) return `${Number(m[1])}${m[2].toUpperCase()}`;
  m = /^(1[0-2]|0?[1-9])\s*([dm])$/.exec(t);
  if (m) return `${((Number(m[1]) + 6) % 12) + 1}${m[2] === 'd' ? 'B' : 'A'}`;
  m = /^([A-Ga-g][#b]?)\s*(m|min|minor|maj|major)?$/.exec(t);
  if (m) {
    const p = PITCH[m[1].toLowerCase()];
    if (p === undefined) return null;
    return m[2] === 'm' || m[2] === 'min' || m[2] === 'minor' ? `${MINOR[p]}A` : `${MAJOR[p]}B`;
  }
  return null;
}

/** The volume and folders of a LOCATION: "/:a/:b/:" means a/b; volume is "C:" or a volume name. */
const folderOf = (dir: string): string => dir.split('/:').filter((s) => s !== '').join('/');

export function readNml(text: string): Nml {
  if (!/<NML[\s>]/.test(text)) throw new NmlError('not_a_collection_file');
  const tracks: NmlTrack[] = [], playlists: NmlPlaylist[] = [];
  let version = '', broken = 0, smartSkipped = 0;
  let section: '' | 'collection' | 'playlists' = '';
  let cur: NmlTrack | null = null;
  const nodes: { type: string; name: string }[] = [];
  let list: NmlPlaylist | null = null;

  const flush = (): void => {
    if (!cur) return;
    if (cur.file === '') broken++;
    else { cur.ref = `${cur.volume}${cur.ref}${cur.file}`; tracks.push(cur); }
    cur = null;
  };

  TAG.lastIndex = 0;
  for (let m = TAG.exec(text); m; m = TAG.exec(text)) {
    const closing = m[1] === '/', name = m[2], selfClosing = m[4] === '/';
    if (closing) {
      if (name === 'ENTRY') flush();
      else if (name === 'COLLECTION') { flush(); section = ''; }
      else if (name === 'NODE') { const n = nodes.pop(); if (n?.type === 'PLAYLIST' && list) { playlists.push(list); list = null; } }
      continue;
    }
    if (name === 'NML') { version = attributes(m[3]).VERSION ?? ''; continue; }
    if (name === 'COLLECTION') { section = 'collection'; continue; }
    if (name === 'PLAYLISTS') { flush(); section = 'playlists'; continue; }
    if (section === 'collection') {
      if (name === 'ENTRY') {
        flush();
        const a = attributes(m[3]);
        cur = { ref: '', volume: '', dir: '', file: '', title: a.TITLE ?? '', artist: a.ARTIST ?? '', comment: '', camelot: null, stars: 0,
          bpm: null, sizeKb: null, durationS: null, cues: [] };
        if (selfClosing) flush();
      } else if (cur && name === 'LOCATION') {
        const a = attributes(m[3]);
        cur.volume = a.VOLUME ?? '';
        cur.ref = a.DIR ?? '';
        cur.dir = folderOf(a.DIR ?? '');
        cur.file = a.FILE ?? '';
      } else if (cur && name === 'INFO') {
        const a = attributes(m[3]);
        cur.comment = (a.COMMENT ?? '').trim();
        // PLAYTIME is the length cut to whole seconds, so its middle is taken; older entries have no PLAYTIME_FLOAT
        const whole = num(a.PLAYTIME);
        cur.durationS = num(a.PLAYTIME_FLOAT) ?? (whole !== null && whole > 0 ? whole + 0.5 : null);
        cur.sizeKb = num(a.FILESIZE);
        cur.stars = Math.max(0, Math.min(5, Math.round((num(a.RANKING) ?? 0) / 51)));
        cur.camelot ??= camelotOf(null, a.KEY);
      } else if (cur && name === 'TEMPO') {
        const b = num(attributes(m[3]).BPM);
        cur.bpm = b !== null && b > 0 ? b : null;
      } else if (cur && name === 'MUSICAL_KEY') {
        const v = num(attributes(m[3]).VALUE);
        if (v !== null) cur.camelot = camelotOf(v, undefined) ?? cur.camelot;
      } else if (cur && name === 'CUE_V2') {
        const a = attributes(m[3]);
        const type = num(a.TYPE), start = num(a.START);
        if (type === null || start === null || type < 0 || type > 5 || start < -1000) { broken++; continue; }
        const len = num(a.LEN) ?? 0, pad = num(a.HOTCUE);
        const title = a.NAME === 'n.n.' || a.NAME === 'AutoGrid' ? '' : (a.NAME ?? '').trim();
        cur.cues.push({ kind: type === 4 ? 'grid' : type === 5 && len > 0 ? 'loop' : 'cue', startMs: Math.max(0, start), lengthMs: Math.max(0, len),
          pad: pad !== null && Number.isInteger(pad) && pad >= 0 && pad <= LAST_HOTCUE ? pad + 1 : null, name: title });
      }
    } else if (section === 'playlists') {
      if (name === 'NODE') {
        const a = attributes(m[3]);
        if (selfClosing) continue;
        nodes.push({ type: a.TYPE ?? '', name: a.NAME ?? '' });
        if (a.TYPE === 'SMARTLIST') smartSkipped++;
        // names with "_" in front are the program's own bins (loops, recordings)
        if (a.TYPE === 'PLAYLIST' && !(a.NAME ?? '').startsWith('_')) {
          list = { name: a.NAME ?? '', folders: nodes.slice(0, -1).map((n) => n.name).filter((n) => n !== '' && n !== '$ROOT'), refs: [] };
        }
      } else if (list && name === 'PRIMARYKEY') {
        const key = attributes(m[3]).KEY;
        if (key) list.refs.push(key);
      }
    }
  }
  flush();
  if (list) playlists.push(list);   // cut-off file
  return { version, tracks, playlists, broken, smartSkipped };
}
