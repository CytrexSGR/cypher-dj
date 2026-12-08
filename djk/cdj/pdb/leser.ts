// Our reader of export.pdb pages (the third reader besides the Python oracle and the foreign parsers). It checks what it reads: a page whose
// counters, sizes, masks or chain links contradict each other throws a RangeError instead of returning plausible rows. The first half knows
// pages, the row index and chains; `liesExport` below decodes the rows of the tables the writer fills.
import type { Dateityp, ListenBaum, ListenKnoten } from '../model.ts';
import { KOPF_GROESSE, indexBytes, maskenPos, offsetPos } from './lines.ts';
import { liesString } from './strings.ts';
import { DATEITYP_CODE, TRACK_ERSTER_STRING, TRACK_KOPF, TRACK_STRINGS, TYP } from './tabellen.ts';

const TABELLEN_ZEIGER = 0x1c;
const ZEIGER_BYTES = 16;
const INDEX_BIT = 0x40;
const EXPORT_TABELLEN = 20;

export interface DateiKopf {
  seitenGroesse: number;
  tabellen: number;
  naechsteFrei: number;
  sequenz: number;
}
export interface TabellenZeiger {
  typ: number;
  leer: number;
  erste: number;
  letzte: number;
}
export interface ZeilenPlatz {
  /** Absolute file offset of the row start. */
  offset: number;
  vorhanden: boolean;
}
export interface SeitenZeilen {
  seite: number;
  zeilen: ZeilenPlatz[];
  flags: number;
  frei: number;
  benutzt: number;
}

const bitsGesetzt = (v: number): number => {
  let n = 0;
  for (let x = v; x !== 0; x >>>= 1) n += x & 1;
  return n;
};

function seitenGroesseVon(b: Buffer): number {
  if (b.length < TABELLEN_ZEIGER) throw new RangeError(`a file of ${b.length} bytes has no export.pdb header`);
  const psz = b.readUInt32LE(4);
  if (psz < 0x200 || psz > 0x10000 || (psz & (psz - 1)) !== 0) throw new RangeError(`page size ${psz} is not a power of two between 0x200 and 0x10000`);
  if (b.length < psz || b.length % psz !== 0) throw new RangeError(`file length ${b.length} is not a whole number of pages of ${psz} bytes`);
  return psz;
}

/** Reads the file header and the table pointers of page 0. */
export function liesDatei(b: Buffer): { kopf: DateiKopf; tabellen: TabellenZeiger[] } {
  const psz = seitenGroesseVon(b);
  if (b.readUInt32LE(0) !== 0) throw new RangeError('the first word of the file header is not 0');
  const anzahl = b.readUInt32LE(8);
  if (TABELLEN_ZEIGER + ZEIGER_BYTES * anzahl > psz) throw new RangeError(`${anzahl} table pointers do not fit page 0`);
  const tabellen: TabellenZeiger[] = [];
  for (let i = 0; i < anzahl; i++) {
    const o = TABELLEN_ZEIGER + ZEIGER_BYTES * i;
    tabellen.push({ typ: b.readUInt32LE(o), leer: b.readUInt32LE(o + 4), erste: b.readUInt32LE(o + 8), letzte: b.readUInt32LE(o + 12) });
  }
  return { kopf: { seitenGroesse: psz, tabellen: anzahl, naechsteFrei: b.readUInt32LE(0x0c), sequenz: b.readUInt32LE(0x14) }, tabellen };
}

/**
 * Walks the chain from page `erste` over `next_page` to page `letzte` and returns the row slots of every page on the way (index pages hold
 * none). Throws when a page does not carry its own index, when the type changes along the chain, when the chain does not end at `letzte`,
 * when the counters, the sizes or the presence masks of a page contradict each other, or, if the file header lists a table with exactly this
 * first and last page, when the last page does not point to that table's empty candidate.
 */
export function liesZeilen(b: Buffer, erste: number, letzte: number): SeitenZeilen[] {
  const psz = seitenGroesseVon(b);
  const seitenImFile = b.length / psz;
  const zeiger = liesDatei(b).tabellen.find((t) => t.erste === erste && t.letzte === letzte);
  const aus: SeitenZeilen[] = [];
  const besucht = new Set<number>();
  let typ = -1;
  for (let seite = erste; ; ) {
    if (seite < 1 || seite >= seitenImFile) throw new RangeError(`page ${seite} lies outside the file of ${seitenImFile} pages`);
    if (besucht.has(seite)) throw new RangeError(`the page chain loops at page ${seite}`);
    besucht.add(seite);
    const po = seite * psz;
    if (b.readUInt32LE(po + 0x04) !== seite) throw new RangeError(`page ${seite} carries page index ${b.readUInt32LE(po + 0x04)}`);
    const t = b.readUInt32LE(po + 0x08);
    if (typ === -1) typ = t;
    else if (t !== typ) throw new RangeError(`page ${seite} is of type ${t} inside a chain of type ${typ}`);
    aus.push(liesSeite(b, psz, seite));
    const next = b.readUInt32LE(po + 0x0c);
    if (seite === letzte) {
      if (zeiger !== undefined && next !== zeiger.leer) throw new RangeError(`last page ${seite} points to ${next}, the table says ${zeiger.leer}`);
      return aus;
    }
    if (next === 0) throw new RangeError(`the chain from page ${erste} ends at page ${seite} before page ${letzte}`);
    seite = next;
  }
}

function liesSeite(b: Buffer, psz: number, seite: number): SeitenZeilen {
  const po = seite * psz;
  const flags = b[po + 0x1b];
  const frei = b.readUInt16LE(po + 0x1c);
  const benutzt = b.readUInt16LE(po + 0x1e);
  const gepackt = b.readUIntLE(po + 0x18, 3);
  const vergeben = gepackt & 0x1fff;
  const gezaehlt = gepackt >>> 13;
  if ((flags & INDEX_BIT) !== 0) {
    if (gepackt !== 0) throw new RangeError(`index page ${seite} states ${vergeben} offsets and ${gezaehlt} rows`);
    return { seite, zeilen: [], flags, frei, benutzt };
  }
  if (frei + benutzt + KOPF_GROESSE + indexBytes(vergeben) !== psz) {
    throw new RangeError(`page ${seite}: free ${frei} + used ${benutzt} + header + index of ${vergeben} slots is not the page size`);
  }
  const zeilen: ZeilenPlatz[] = [];
  let anwesend = 0;
  for (let g = 0; g * 16 < vergeben; g++) {
    const maske = b.readUInt16LE(po + maskenPos(psz, g));
    const imGruppe = Math.min(16, vergeben - g * 16);
    if ((maske >>> imGruppe) !== 0) {
      throw new RangeError(`page ${seite}: presence mask ${maske.toString(16)} has bits beyond the ${imGruppe} slots of group ${g}`);
    }
    anwesend += bitsGesetzt(maske);
    for (let j = 0; j < imGruppe; j++) {
      const vorhanden = (maske & (1 << j)) !== 0;
      const rel = b.readUInt16LE(po + offsetPos(psz, g * 16 + j));
      if (vorhanden && rel >= benutzt) throw new RangeError(`page ${seite}: row offset ${rel} lies outside the heap of ${benutzt} bytes`);
      zeilen.push({ offset: po + KOPF_GROESSE + rel, vorhanden });
    }
  }
  if (anwesend !== gezaehlt) throw new RangeError(`page ${seite}: ${gezaehlt} rows counted but ${anwesend} present in the masks`);
  return { seite, zeilen, flags, frei, benutzt };
}

// ---------------------------------------------------------------- the rows of the tables

export interface GelesenerTrack {
  id: number;
  titel: string;
  kuenstler: string | null;
  album: string | null;
  genre: string | null;
  label: string | null;
  remixer: string | null;
  tonart: string | null;
  mix_name: string;
  kommentar: string;
  jahr: number;
  bpm_x100: number;
  dauer_s: number;
  rate_hz: number;
  bits: number;
  bitrate_kbps: number;
  groesse: number;
  /** The file type code of the row and, when it is one we write, its name. */
  file_type: number;
  dateityp: Dateityp | null;
  artwork_id: number;
  /** File path, file name and analysis path as the strings of the row. */
  stick_pfad: string;
  dateiname: string;
  analyse_pfad: string;
  datum_hinzu: string;
  analyse_datum: string;
  isrc: string;
  /** Absolute file offset of the row. */
  zeile: number;
}
export interface TabellenBefund {
  typ: number;
  erste: number;
  letzte: number;
  leer: number;
  /** Pages of the chain, the index page included. */
  seiten: number;
  /** Rows present. */
  zeilen: number;
  /** Page flags along the chain, in order. */
  flags: number[];
}
export interface ExportInhalt {
  kopf: DateiKopf;
  tabellen: TabellenBefund[];
  tracks: GelesenerTrack[];
  listen: ListenBaum;
  artists: Map<number, string>;
  albums: Map<number, string>;
  genres: Map<number, string>;
  keys: Map<number, string>;
  labels: Map<number, string>;
  artwork: Map<number, string>;
  /** References to a row that does not exist (an id above 0 without a row); empty for a file we wrote. */
  hinweise: string[];
}

interface Zeile {
  off: number;
  /** The file bytes up to the end of the heap of the row's page: a string may not reach past it. */
  grenze: Buffer;
}

/** Decodes the tables of an export.pdb (20 tables); exportExt.pdb and any other table set give the structure and no content. */
export function liesExport(b: Buffer): ExportInhalt {
  const { kopf, tabellen: zeiger } = liesDatei(b);
  const nach = new Map<number, Zeile[]>();
  const befund: TabellenBefund[] = [];
  for (const z of zeiger) {
    if (nach.has(z.typ)) throw new RangeError(`table type ${z.typ} is listed twice`);
    const seiten = liesZeilen(b, z.erste, z.letzte);
    if ((seiten[0].flags & INDEX_BIT) === 0) throw new RangeError(`table ${z.typ} does not open with an index page`);
    const zeilen: Zeile[] = [];
    for (const s of seiten) {
      const ende = s.seite * kopf.seitenGroesse + KOPF_GROESSE + s.benutzt;
      for (const p of s.zeilen) if (p.vorhanden) zeilen.push({ off: p.offset, grenze: b.subarray(0, ende) });
    }
    nach.set(z.typ, zeilen);
    befund.push({
      typ: z.typ, erste: z.erste, letzte: z.letzte, leer: z.leer, seiten: seiten.length, zeilen: zeilen.length, flags: seiten.map((s) => s.flags),
    });
  }
  const aus: ExportInhalt = {
    kopf, tabellen: befund, tracks: [], listen: [], artists: new Map(), albums: new Map(), genres: new Map(), keys: new Map(), labels: new Map(),
    artwork: new Map(), hinweise: [],
  };
  if (befund.length !== EXPORT_TABELLEN || befund.some((t, k) => t.typ !== k)) return aus; // exportExt.pdb and other sets: structure only
  const zeilen = (typ: number): Zeile[] => nach.get(typ) ?? [];
  const eindeutig = (m: Map<number, string>, id: number, name: string, was: string): void => {
    if (m.has(id)) throw new RangeError(`${was} id ${id} is used twice`);
    m.set(id, name);
  };
  for (const z of zeilen(TYP.genres)) eindeutig(aus.genres, u32(z, 0), liesString(z.grenze, z.off + 4).text, 'genre');
  for (const z of zeilen(TYP.labels)) eindeutig(aus.labels, u32(z, 0), liesString(z.grenze, z.off + 4).text, 'label');
  for (const z of zeilen(TYP.keys)) {
    if (u32(z, 0) !== u32(z, 4)) throw new RangeError(`key row at ${z.off} has two different ids`);
    eindeutig(aus.keys, u32(z, 0), liesString(z.grenze, z.off + 8).text, 'key');
  }
  for (const z of zeilen(TYP.artwork)) eindeutig(aus.artwork, u32(z, 0), liesString(z.grenze, z.off + 4).text, 'artwork');
  for (const z of zeilen(TYP.artists)) {
    const sub = z.grenze.readUInt16LE(z.off);
    eindeutig(aus.artists, u32(z, 4), liesString(z.grenze, z.off + nameOffset(z, sub, 9)).text, 'artist');
  }
  for (const z of zeilen(TYP.albums)) {
    const sub = z.grenze.readUInt16LE(z.off);
    eindeutig(aus.albums, u32(z, 0x0c), liesString(z.grenze, z.off + nameOffset(z, sub, 0x15)).text, 'album');
  }
  const frage = (m: Map<number, string>, id: number, was: string, track: number): string | null => {
    if (id === 0) return null;
    const n = m.get(id);
    if (n === undefined) aus.hinweise.push(`track ${track}: ${was} ${id} has no row`);
    return n ?? null;
  };
  for (const z of zeilen(TYP.tracks)) aus.tracks.push(trackLesen(z, frage, aus));
  const ids = new Set<number>();
  for (const t of aus.tracks) {
    if (ids.has(t.id)) throw new RangeError(`track id ${t.id} is used twice`);
    ids.add(t.id);
  }
  const knoten = new Map<number, ListenKnoten>();
  for (const z of zeilen(TYP.playlistTree)) {
    const k: ListenKnoten = {
      id: u32(z, 0x0c), name: liesString(z.grenze, z.off + 0x14).text, eltern: u32(z, 0), ordner: u32(z, 0x10) !== 0, sort: u32(z, 8), tracks: [],
    };
    if (knoten.has(k.id)) throw new RangeError(`playlist node id ${k.id} is used twice`);
    knoten.set(k.id, k);
    aus.listen.push(k);
  }
  const posten = zeilen(TYP.playlistEintraege).map((z, i) => ({ nr: u32(z, 0), track: u32(z, 4), liste: u32(z, 8), i }));
  posten.sort((x, y) => x.liste - y.liste || x.nr - y.nr || x.i - y.i);
  for (const p of posten) {
    const k = knoten.get(p.liste);
    if (k === undefined) throw new RangeError(`playlist entry ${p.nr} names list ${p.liste}, which has no row`);
    if (!ids.has(p.track)) throw new RangeError(`playlist entry ${p.nr} of list ${p.liste} names track ${p.track}, which has no row`);
    k.tracks.push(p.track);
  }
  return aus;
}

const u32 = (z: Zeile, o: number): number => z.grenze.readUInt32LE(z.off + o);

/** Offset of the name inside an artist or album row: the near offset byte at `nahPos`, or the far u16 behind it when the subtype has bit 2. */
function nameOffset(z: Zeile, sub: number, nahPos: number): number {
  if (z.grenze[z.off + nahPos - 1] !== 3) throw new RangeError(`row at ${z.off} has marker ${z.grenze[z.off + nahPos - 1]} instead of 3`);
  const o = (sub & 4) !== 0 ? z.grenze.readUInt16LE(z.off + nahPos + 1) : z.grenze[z.off + nahPos];
  if (o <= nahPos) throw new RangeError(`row at ${z.off} puts its name at ${o}, inside the fixed part`);
  return o;
}

type Frage = (m: Map<number, string>, id: number, was: string, track: number) => string | null;

function trackLesen(z: Zeile, frage: Frage, aus: ExportInhalt): GelesenerTrack {
  const g = z.grenze;
  const o = z.off;
  if (g.readUInt16LE(o) !== 0x24) throw new RangeError(`track row at ${o} has subtype ${g.readUInt16LE(o)}`);
  const zeiger: number[] = [];
  for (let i = 0; i < TRACK_STRINGS; i++) {
    const p = g.readUInt16LE(o + TRACK_KOPF + 2 * i);
    if (p < TRACK_ERSTER_STRING) throw new RangeError(`track row at ${o}: string ${i} points to ${p}, inside the fixed part`);
    zeiger.push(p);
  }
  const s = (i: number): string => liesString(g, o + zeiger[i], { isrc: i === 0 }).text;
  const id = g.readUInt32LE(o + 0x48);
  const code = g.readUInt16LE(o + 0x5a);
  return {
    id,
    titel: s(17),
    kuenstler: frage(aus.artists, g.readUInt32LE(o + 0x44), 'artist', id),
    album: frage(aus.albums, g.readUInt32LE(o + 0x40), 'album', id),
    genre: frage(aus.genres, g.readUInt32LE(o + 0x3c), 'genre', id),
    label: frage(aus.labels, g.readUInt32LE(o + 0x28), 'label', id),
    remixer: frage(aus.artists, g.readUInt32LE(o + 0x2c), 'remixer', id),
    tonart: frage(aus.keys, g.readUInt32LE(o + 0x20), 'key', id),
    mix_name: s(12),
    kommentar: s(16),
    jahr: g.readUInt16LE(o + 0x50),
    bpm_x100: g.readUInt32LE(o + 0x38),
    dauer_s: g.readUInt16LE(o + 0x54),
    rate_hz: g.readUInt32LE(o + 0x08),
    bits: g.readUInt16LE(o + 0x52),
    bitrate_kbps: g.readUInt32LE(o + 0x30),
    groesse: g.readUInt32LE(o + 0x10),
    file_type: code,
    dateityp: (Object.keys(DATEITYP_CODE) as Dateityp[]).find((k) => DATEITYP_CODE[k] === code) ?? null,
    artwork_id: g.readUInt32LE(o + 0x1c),
    stick_pfad: s(20),
    dateiname: s(19),
    analyse_pfad: s(14),
    datum_hinzu: s(10),
    analyse_datum: s(15),
    isrc: s(0),
    zeile: o,
  };
}
