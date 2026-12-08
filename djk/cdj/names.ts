// Names and paths on the stick (spec 4.3 and 4.9). Pure functions over strings; nothing here touches a file system.
//   audio     /Contents/<Artist>/<Album>/<Title>.<ext>        NFC, FAT-forbidden characters replaced, lengths in UTF-16 units
//   analysis  /PIONEER/USBANLZ/P<3 hex>/<8 hex>/ANLZ0000.<DAT|EXT|2EX>   from the sha, collisions resolved by taking the next digits
//   artwork   /PIONEER/Artwork/<id // 20 + 1, 5 digits>/a<id>.jpg and a<id>_m.jpg
// Collision handling never renames a name that is already held: the caller keeps the set of held names (case-folded, see falte) and the map of
// held analysis folders and records every result; these functions only read them.
import { createHash } from 'node:crypto';
import { CdjFehler } from './reasons.ts';

const KOMPONENTE_MAX = 120;           // one path component, in UTF-16 units (a FAT long name holds 255; players are less documented)
const ORDNER_KURZ = 40;               // Artist and Album when the whole path would pass the limit
const PFAD_MAX = 240;                 // the whole path
const MARKE_LAENGE = 5;               // '~' plus four hex digits
const ANLZ_STUFE = 8;                 // hex digits of the track folder
const SUFFIX_MAX = 10_000;

const VERBOTEN = /[<>:"/\\|?*\u0000-\u001f]/g;
const EINZELNER_SURROGAT = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const RESERVIERT = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** Length in UTF-16 code units, the unit of the FAT long-name limit: a character outside the BMP (emoji) counts 2. */
export function utf16Laenge(s: string): number {
  return s.length;
}

/** The key under which a path is held in the set of used names: NFC and case-folded (FAT and HFS+ are case-insensitive). */
export function falte(pfad: string): string {
  return pfad.normalize('NFC').toLowerCase();
}

/**
 * One path component made legal for FAT: NFC, forbidden characters and lone surrogates to `_`, a trailing run of dots and spaces to `_`,
 * a reserved device name (also with an extension) gets a leading `_`, empty becomes `_`. A component of only dots is refused.
 */
export function bereinige(teil: string): string {
  const nfc = teil.normalize('NFC');
  if (/^\.+$/.test(nfc)) throw new CdjFehler('name_unzulaessig', 'a path component of only dots');
  let s = nfc.replace(VERBOTEN, '_').replace(EINZELNER_SURROGAT, '_');
  s = s.replace(/[. ]+$/, (lauf) => '_'.repeat(lauf.length));
  if (s === '') return '_';
  const basis = s.split('.')[0].replace(/ +$/, '');
  if (RESERVIERT.test(basis)) s = `_${s}`;
  return s;
}

/** The longest code-point-aligned prefix of text that fits the budget in UTF-16 units (a surrogate pair is never split). */
function schneide(text: string, budget: number): string {
  let aus = '';
  for (const zeichen of text) {
    if (aus.length + zeichen.length > budget) break;
    aus += zeichen;
  }
  return aus;
}

const leer = (s: string | null): boolean => s === null || s === undefined || s.trim() === '';

/** A folder component (Artist or Album): cleaned, and cut to `max` units with `~` and four hex digits of the name itself when longer. */
function ordnerName(roh: string | null, ersatz: string, max: number): string {
  const sauber = bereinige(leer(roh) ? ersatz : (roh as string));
  if (sauber.length <= max) return sauber;
  // the marker comes from the name, not from the track: all tracks of one long-named artist share one folder
  const marke = createHash('sha1').update(sauber, 'utf8').digest('hex').slice(0, 4);
  return `${schneide(sauber, max - MARKE_LAENGE)}~${marke}`;
}

/** The file name: title, collision suffix and extension, cut to 120 units with `~` and four hex digits of the sha when longer. */
function dateiName(titel: string, suffix: string, endung: string, sha: string): string {
  const voll = `${titel}${suffix}${endung}`;
  if (voll.length <= KOMPONENTE_MAX) return voll;
  const budget = KOMPONENTE_MAX - endung.length - suffix.length - MARKE_LAENGE;
  if (budget < 1) throw new CdjFehler('pfad_zu_lang', 'the extension leaves no room for a name');
  return `${schneide(titel, budget)}~${sha.slice(0, 4).toLowerCase()}${suffix}${endung}`;
}

/**
 * The path of a track's audio file on the stick, `/Contents/<Artist>/<Album>/<Title>.<ext>`, free under `belegt` (the case-folded paths already
 * held, see falte): the first holder keeps its name for good, a later one gets ` (2)`, ` (3)` on the title. The set is not changed here.
 * Missing or blank artist is `Unknown Artist`, album `Singles`. Throws name_unzulaessig (only dots) and pfad_zu_lang.
 */
export function stickPfad(
  t: { kuenstler: string | null; album: string | null; titel: string; sha: string; ext: string },
  belegt: Set<string>,
): string {
  const endung = t.ext.replace(/^\./, '').replace(/[^A-Za-z0-9]/g, '');
  const dotExt = endung === '' ? '' : `.${endung}`;
  const titel = bereinige(t.titel);
  const baue = (max: number, suffix: string): string =>
    `/Contents/${ordnerName(t.kuenstler, 'Unknown Artist', max)}/${ordnerName(t.album, 'Singles', max)}/${dateiName(titel, suffix, dotExt, t.sha)}`;
  for (let n = 1; n <= SUFFIX_MAX; n++) {
    const suffix = n === 1 ? '' : ` (${n})`;
    let pfad = baue(KOMPONENTE_MAX, suffix);
    if (pfad.length > PFAD_MAX) pfad = baue(ORDNER_KURZ, suffix);
    if (pfad.length > PFAD_MAX) throw new CdjFehler('pfad_zu_lang', `${pfad.length} UTF-16 units`);
    if (!belegt.has(falte(pfad))) return pfad;
  }
  throw new CdjFehler('name_unzulaessig', 'no free name for the title');
}

/**
 * The analysis folder of a track, `/PIONEER/USBANLZ/P<3 hex>/<8 hex>`: `P` plus the three upper-case hex digits of (first byte of the sha & 0x7F),
 * then eight digits of the sha after the first byte. `belegt` maps 'P01E/0002C3D4' to the sha that holds it: another holder moves this track to the
 * following eight digits; the same sha keeps its folder. Refused when the digits run out (seven windows of a sha256).
 */
export function anlzOrdner(sha: string, belegt: Map<string, string>): string {
  if (!/^[0-9a-f]{10,}$/i.test(sha)) throw new CdjFehler('name_unzulaessig', 'not a sha digest');
  const hex = sha.toUpperCase();
  const gruppe = `P${(parseInt(hex.slice(0, 2), 16) & 0x7f).toString(16).toUpperCase().padStart(3, '0')}`;
  for (let von = 2; von + ANLZ_STUFE <= hex.length; von += ANLZ_STUFE) {
    const schluessel = `${gruppe}/${hex.slice(von, von + ANLZ_STUFE)}`;
    const halter = belegt.get(schluessel);
    if (halter === undefined || halter.toLowerCase() === sha.toLowerCase()) return `/PIONEER/USBANLZ/${schluessel}`;
  }
  throw new CdjFehler('name_unzulaessig', 'no free analysis folder');
}

/** The single place that composes the path of an ANLZ file: `<folder>/ANLZ0000.<DAT|EXT|2EX>`. */
export function anlzDatei(ordner: string, endung: 'DAT' | 'EXT' | '2EX'): string {
  return `${ordner.replace(/\/+$/, '')}/ANLZ0000.${endung}`;
}

/** The path of a cover: folder `id // 20 + 1` in five digits, `a<id>.jpg` (80x80) or `a<id>_m.jpg` (240x240). */
export function artworkPfad(id: number, gross: boolean): string {
  const ordner = String(Math.floor(id / 20) + 1).padStart(5, '0');
  return `/PIONEER/Artwork/${ordner}/a${id}${gross ? '_m' : ''}.jpg`;
}
