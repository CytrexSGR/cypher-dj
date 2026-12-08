// The tables of export.pdb and exportExt.pdb and their rows (spec 4.1, plan "The PDB table sets"): table order and form, the constant vendor
// rows, and one pure builder per row shape. Page packing and ids are the job of writer.ts; this file only builds row bytes.
// Every layout constant here is from reference, unverified at device; tests/pdb_writer.test.mjs pins this file to the committed
// structure descriptor (tests/daten/referenz_struktur.json), so the two cannot drift apart.
import { ISRC_LEER, schreibeString } from './strings.ts';
import type { Dateityp } from '../model.ts';

export type TabellenForm = 'leer' | 'konstant' | 'befuellt';
export interface TabellenInfo {
  typ: number;
  name: string;
  form: TabellenForm;
}

export const TYP = {
  tracks: 0x00, genres: 0x01, artists: 0x02, albums: 0x03, labels: 0x04, keys: 0x05, colors: 0x06, playlistTree: 0x07,
  playlistEintraege: 0x08, artwork: 0x0d, columns: 0x10, verlauf: 0x13,
} as const;

/**
 * export.pdb: 20 tables in on-disk order. Types 0x09, 0x0a, 0x0e, 0x0f are empty on the reference; 0x0b and 0x0c hold user data there and are
 * written empty.
 */
export const TABELLEN: readonly TabellenInfo[] = [
  { typ: 0x00, name: 'tracks', form: 'befuellt' },
  { typ: 0x01, name: 'genres', form: 'befuellt' },
  { typ: 0x02, name: 'artists', form: 'befuellt' },
  { typ: 0x03, name: 'albums', form: 'befuellt' },
  { typ: 0x04, name: 'labels', form: 'befuellt' },
  { typ: 0x05, name: 'keys', form: 'befuellt' },
  { typ: 0x06, name: 'colors', form: 'konstant' },
  { typ: 0x07, name: 'playlist_tree', form: 'befuellt' },
  { typ: 0x08, name: 'playlist_entries', form: 'befuellt' },
  { typ: 0x09, name: 'unknown_09', form: 'leer' },
  { typ: 0x0a, name: 'unknown_0a', form: 'leer' },
  { typ: 0x0b, name: 'history_playlists', form: 'leer' },
  { typ: 0x0c, name: 'history_entries', form: 'leer' },
  { typ: 0x0d, name: 'artwork', form: 'befuellt' },
  { typ: 0x0e, name: 'unknown_0e', form: 'leer' },
  { typ: 0x0f, name: 'unknown_0f', form: 'leer' },
  { typ: 0x10, name: 'columns', form: 'konstant' },
  { typ: 0x11, name: 'unknown_11', form: 'konstant' },
  { typ: 0x12, name: 'unknown_12', form: 'konstant' },
  { typ: 0x13, name: 'history', form: 'konstant' },
];

/** exportExt.pdb: 9 tables, all in the empty form (whether the player needs rows in 0x03 and 0x07 is a device experiment). */
export const TABELLEN_EXT: readonly TabellenInfo[] = Array.from({ length: 9 }, (_, typ) => ({
  typ,
  name: `ext_${typ.toString(16).padStart(2, '0')}`,
  form: 'leer' as const,
}));

/** Rows of the constant tables, hex, each row as it sits in the heap (padded to 4 bytes). Vendor content. // from reference, unverified at device */
export const KONSTANTE_ZEILEN: Readonly<Record<number, readonly string[]>> = {
  0x06: [
    '00000000010100000b50696e6b000000',
    '000000000202000009526564',
    '00000000030300000f4f72616e676500',
    '00000000040400000f59656c6c6f7700',
    '00000000050500000d477265656e0000',
    '00000000060600000b41717561000000',
    '00000000070700000b426c7565000000',
    '00000000080800000f507572706c6500',
  ],
  0x10: [
    '0100800090120000faff470045004e0052004500fbff0000',
    '0200810090140000faff410052005400490053005400fbff',
    '0300820090120000faff41004c00420055004d00fbff0000',
    '0400830090120000faff54005200410043004b00fbff0000',
    '05008500900e0000faff420050004d00fbff0000',
    '0600860090140000faff52004100540049004e004700fbff',
    '0700870090100000faff5900450041005200fbff',
    '0800880090160000faff520045004d004900580045005200fbff0000',
    '0900890090120000faff4c004100420045004c00fbff0000',
    '0a008a0090260000faff4f0052004900470049004e0041004c002000410052005400490053005400fbff0000',
    '0b008b00900e0000faff4b0045005900fbff0000',
    '0c008d00900e0000faff430055004500fbff0000',
    '0d008e0090120000faff43004f004c004f005200fbff0000',
    '0e00920090100000faff540049004d004500fbff',
    '0f00930090160000faff4200490054005200410054004500fbff0000',
    '10009400901a0000faff460049004c00450020004e0041004d004500fbff0000',
    '1100840090180000faff50004c00410059004c00490053005400fbff',
    '1200980090200000faff48004f00540020004300550045002000420041004e004b00fbff',
    '1300950090160000faff48004900530054004f0052005900fbff0000',
    '1400910090140000faff530045004100520043004800fbff',
    '1500960090180000faff43004f004d004d0045004e0054005300fbff',
    '16008c00901c0000faff4400410054004500200041004400440045004400fbff',
    '1700970090220000faff44004a00200050004c0041005900200043004f0055004e005400fbff0000',
    '1800900090140000faff46004f004c00440045005200fbff',
    '1900a10090160000faff440045004600410055004c005400fbff0000',
    '1a00a20090180000faff41004c00500048004100420045005400fbff',
    '1b00aa0090180000faff4d00410054004300480049004e004700fbff',
  ],
  0x11: [
    '0100010063010000',
    '0500060005010000',
    '0600070063010000',
    '0700080063010000',
    '0800090063010000',
    '09000a0063010000',
    '0a000b0063010000',
    '0d000f0063010000',
    '0e00130004010000',
    '0f00140006010000',
    '1000150063010000',
    '1200170063010000',
    '0200020002000100',
    '0300030003000200',
    '0400040001000300',
    '0b000c0063000400',
    '1100050063000500',
    '1300160063000600',
    '1400120063000700',
    '1b001a0063020800',
    '1800110063000900',
    '16001b0063000a00',
  ],
  0x12: [
    '0100060001000000',
    '1500070001000000',
    '0e00080001000000',
    '0800090001000000',
    '09000a0001000000',
    '0a000b0001000000',
    '0f000d0001000000',
    '0d000f0001000000',
    '1700100001000000',
    '1600110001000000',
    '1900000000010000',
    '1a00010000020000',
    '0200020000030000',
    '0300030000040000',
    '0500040000050000',
    '0600050000060000',
    '0b000c0000070000',
  ],
};

/** The row of table 0x13 (the history counter), 40 bytes: slot 0, counter and date zeroed. // from reference, unverified at device */
const VERLAUF_VORLAGE = '80020000000000000000000017303030302d30302d3030191e0b3130303003000000000000000000';
const VERLAUF_ZAEHLER = 0x04;
const VERLAUF_DATUM = 0x0d;
export const DATUM_FORM = /^\d{4}-\d{2}-\d{2}$/;

/** A row whose bytes carry `index_shift` (slot * 0x20) at `shift`; the page packer writes it once the slot is known. */
export interface ZeilenSpez {
  bytes: Buffer;
  shift: number; // offset of the u16 index_shift, -1 when the shape has none
}
export const SLOT_SCHRITT = 0x20;

export const konstanteZeilen = (typ: number): ZeilenSpez[] => (KONSTANTE_ZEILEN[typ] ?? []).map((h) => ({ bytes: Buffer.from(h, 'hex'), shift: -1 }));

export function verlaufZeile(zaehler: number, datum: string): ZeilenSpez {
  if (!DATUM_FORM.test(datum)) throw new RangeError(`date ${datum} is not YYYY-MM-DD`);
  const b = Buffer.from(VERLAUF_VORLAGE, 'hex');
  b.writeUInt32LE(Math.min(Math.max(0, Math.round(zaehler)), 0xffffffff), VERLAUF_ZAEHLER);
  b.write(datum, VERLAUF_DATUM, 'latin1');
  return { bytes: b, shift: 0x02 };
}

// ---------------------------------------------------------------- strings inside rows

/** A string not in the short form starts on a multiple of 4 bytes in its row. // from reference, unverified at device (all long strings) */
const LANG_AUSRICHTUNG = 4;
const kurz = (s: Buffer): boolean => (s[0] & 1) === 1;
const aufrunden = (n: number, a: number): number => Math.ceil(n / a) * a;

/** Position of the string inside a row whose fixed part is `ab` bytes long: long forms are aligned. */
const stringStart = (s: Buffer, ab: number): number => (kurz(s) ? ab : aufrunden(ab, LANG_AUSRICHTUNG));

const u32 = (n: number): number => Math.min(Math.max(0, Math.round(Number.isFinite(n) ? n : 0)), 0xffffffff);
const u16 = (n: number): number => Math.min(Math.max(0, Math.round(Number.isFinite(n) ? n : 0)), 0xffff);

/** Cuts a text to at most `max` UTF-16 units without splitting a surrogate pair. */
export function kuerze(s: string, max: number): string {
  if (s.length <= max) return s;
  let ende = max;
  const c = s.charCodeAt(ende - 1);
  if (c >= 0xd800 && c <= 0xdbff) ende--;
  return s.slice(0, ende);
}
/** The longest free text (title, comment, names) of a row, so that a track row stays far below the page size. */
export const TEXT_MAX = 255;
const text = (s: string | null | undefined): string => kuerze((s ?? '').trim(), TEXT_MAX);

// ---------------------------------------------------------------- the track row (subtype 0x24)

export const TRACK_SUBTYPE = 0x24;
export const TRACK_BITMASK = 0x000c0700;
export const TRACK_KOPF = 0x5e;
export const TRACK_STRINGS = 21;
export const TRACK_ERSTER_STRING = TRACK_KOPF + 2 * TRACK_STRINGS; // 0x88
/** Fields that are constant inside one database; the reference values. // from reference, unverified at device */
const TRACK_UNKNOWN3 = 25095;
const TRACK_UNKNOWN4 = 47636;
const TRACK_UNKNOWN5 = 41;
const OFFSET_MAGIC = 3;
export const SLOT = {
  isrc: 0, texter: 1, unbekannt2: 2, unbekannt3: 3, unbekannt4: 4, nachricht: 5, veroeffentlichen: 6, hotcues: 7, unbekannt5: 8, unbekannt6: 9,
  datumHinzu: 10, erscheinung: 11, mixName: 12, unbekannt7: 13, analysePfad: 14, analyseDatum: 15, kommentar: 16, titel: 17, unbekannt8: 18,
  dateiname: 19, dateipfad: 20,
} as const;

export const DATEITYP_CODE: Readonly<Record<Dateityp, number>> = { mp3: 0x01, m4a: 0x04, flac: 0x05, wav: 0x0b, aiff: 0x0c };

export interface TrackFelder {
  id: number; rate: number; groesse: number; artwork: number; key: number; label: number; remixer: number; bitrate: number; tempo: number;
  genre: number; album: number; artist: number; jahr: number; bits: number; dauer: number; dateityp: Dateityp; unbekannt2: number;
}
export interface TrackTexte {
  datumHinzu: string; mixName: string; analysePfad: string; analyseDatum: string; kommentar: string; titel: string; dateiname: string; dateipfad: string;
}

export function trackZeile(f: TrackFelder, t: TrackTexte): ZeilenSpez {
  const strings: Buffer[] = Array.from({ length: TRACK_STRINGS }, () => schreibeString(''));
  strings[SLOT.isrc] = ISRC_LEER;
  strings[SLOT.unbekannt2] = schreibeString('1'); // from reference, unverified at device (the most common value)
  strings[SLOT.unbekannt3] = schreibeString('1');
  strings[SLOT.veroeffentlichen] = schreibeString('ON');
  strings[SLOT.hotcues] = schreibeString('ON');
  strings[SLOT.datumHinzu] = schreibeString(t.datumHinzu);
  strings[SLOT.mixName] = schreibeString(text(t.mixName));
  strings[SLOT.analysePfad] = schreibeString(t.analysePfad);
  strings[SLOT.analyseDatum] = schreibeString(t.analyseDatum);
  strings[SLOT.kommentar] = schreibeString(text(t.kommentar));
  strings[SLOT.titel] = schreibeString(text(t.titel));
  strings[SLOT.dateiname] = schreibeString(t.dateiname);
  strings[SLOT.dateipfad] = schreibeString(t.dateipfad);

  const kopf = Buffer.alloc(TRACK_ERSTER_STRING);
  kopf.writeUInt16LE(TRACK_SUBTYPE, 0x00);
  kopf.writeUInt32LE(TRACK_BITMASK, 0x04);
  kopf.writeUInt32LE(u32(f.rate), 0x08);
  kopf.writeUInt32LE(u32(f.groesse), 0x10);
  kopf.writeUInt32LE(u32(f.unbekannt2), 0x14);
  kopf.writeUInt16LE(TRACK_UNKNOWN3, 0x18);
  kopf.writeUInt16LE(TRACK_UNKNOWN4, 0x1a);
  kopf.writeUInt32LE(u32(f.artwork), 0x1c);
  kopf.writeUInt32LE(u32(f.key), 0x20);
  kopf.writeUInt32LE(u32(f.label), 0x28);
  kopf.writeUInt32LE(u32(f.remixer), 0x2c);
  kopf.writeUInt32LE(u32(f.bitrate), 0x30);
  kopf.writeUInt32LE(u32(f.tempo), 0x38);
  kopf.writeUInt32LE(u32(f.genre), 0x3c);
  kopf.writeUInt32LE(u32(f.album), 0x40);
  kopf.writeUInt32LE(u32(f.artist), 0x44);
  kopf.writeUInt32LE(u32(f.id), 0x48);
  kopf.writeUInt16LE(u16(f.jahr), 0x50);
  kopf.writeUInt16LE(u16(f.bits), 0x52);
  kopf.writeUInt16LE(u16(f.dauer), 0x54);
  kopf.writeUInt16LE(TRACK_UNKNOWN5, 0x56);
  kopf.writeUInt16LE(DATEITYP_CODE[f.dateityp], 0x5a);
  kopf.writeUInt16LE(OFFSET_MAGIC, 0x5c);

  const teile: Buffer[] = [kopf];
  let pos = TRACK_ERSTER_STRING;
  strings.forEach((s, i) => {
    const start = stringStart(s, pos);
    if (start > pos) teile.push(Buffer.alloc(start - pos));
    kopf.writeUInt16LE(start, TRACK_KOPF + 2 * i);
    teile.push(s);
    pos = start + s.length;
  });
  const bytes = Buffer.concat(teile);
  if (bytes.length > 0xffff) throw new RangeError(`track row of ${bytes.length} bytes`);
  return { bytes, shift: 0x02 };
}

// ---------------------------------------------------------------- the other rows

/** genre (0x01) and label (0x04): id, name. */
export function namensZeile(id: number, name: string): ZeilenSpez {
  return { bytes: Buffer.concat([u32le(id), schreibeString(text(name))]), shift: -1 };
}

/** key (0x05): id, id again, name. */
export function schluesselZeile(id: number, name: string): ZeilenSpez {
  return { bytes: Buffer.concat([u32le(id), u32le(id), schreibeString(name)]), shift: -1 };
}

export const ARTIST_SUBTYPE = 0x60;
export const ALBUM_SUBTYPE = 0x80;
const MARKER = 3;

/** artist (0x02): subtype 0x60, index_shift, id, marker 3, near name offset, name. */
export function artistZeile(id: number, name: string): ZeilenSpez {
  const s = schreibeString(text(name));
  const kopf = Buffer.alloc(0x0a);
  kopf.writeUInt16LE(ARTIST_SUBTYPE, 0);
  kopf.writeUInt32LE(u32(id), 4);
  kopf[8] = MARKER;
  return { bytes: mitName(kopf, 9, s), shift: 0x02 };
}

/** album (0x03): subtype 0x80, index_shift, unknown, artist id, id, unknown, marker 3, near name offset, name. */
export function albumZeile(id: number, name: string, artistId: number): ZeilenSpez {
  const s = schreibeString(text(name));
  const kopf = Buffer.alloc(0x16);
  kopf.writeUInt16LE(ALBUM_SUBTYPE, 0);
  kopf.writeUInt32LE(u32(artistId), 8);
  kopf.writeUInt32LE(u32(id), 0x0c);
  kopf[0x14] = MARKER;
  return { bytes: mitName(kopf, 0x15, s), shift: 0x02 };
}

/** Appends the name behind a fixed part (the byte at `nahPos` takes the near offset); a long form starts on a multiple of 4. */
function mitName(kopf: Buffer, nahPos: number, s: Buffer): Buffer {
  const start = stringStart(s, kopf.length);
  kopf[nahPos] = start;
  return Buffer.concat([kopf, Buffer.alloc(start - kopf.length), s]);
}

/** playlist tree (0x07): parent, unknown, sort, id, folder flag, name. */
export function baumZeile(k: { id: number; name: string; eltern: number; ordner: boolean; sort: number }): ZeilenSpez {
  const kopf = Buffer.alloc(0x14);
  kopf.writeUInt32LE(u32(k.eltern), 0);
  kopf.writeUInt32LE(u32(k.sort), 8);
  kopf.writeUInt32LE(u32(k.id), 0x0c);
  kopf.writeUInt32LE(k.ordner ? 1 : 0, 0x10);
  return { bytes: Buffer.concat([kopf, schreibeString(text(k.name))]), shift: -1 };
}

/** playlist entry (0x08): entry number inside the list (1-based), track id, list id. */
export function eintragZeile(nr: number, trackId: number, listeId: number): ZeilenSpez {
  return { bytes: Buffer.concat([u32le(nr), u32le(trackId), u32le(listeId)]), shift: -1 };
}

/** artwork (0x0d): id, path of the 80x80 cover. */
export function artworkZeile(id: number, pfad: string): ZeilenSpez {
  return { bytes: Buffer.concat([u32le(id), schreibeString(pfad)]), shift: -1 };
}

function u32le(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(u32(n));
  return b;
}
