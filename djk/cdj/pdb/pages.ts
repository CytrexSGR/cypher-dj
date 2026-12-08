// Pages of export.pdb and exportExt.pdb (spec 4.1): file header (page 0), table pointers, page chains, data and index pages.
//
// Page 0: u32 0, u32 page size, u32 table count, u32 next unused page, u32 unknown, u32 sequence, then from 0x1c one 16-byte pointer per table
// (type, empty candidate, first page, last page). A page of a table is a link of a chain through `next_page` (0x0c): the first page of a table
// is an index page, the data pages follow, and the last page points to the table's empty candidate (a page number nobody has used yet, which
// may lie beyond the written file). An empty table is its one index page.
//
// Data page header (40 bytes): u32 0, u32 page index, u32 type, u32 next page, u32 transaction, u32 0, u24 packed counts (13 bits offsets
// allocated, 11 bits rows present), u8 flags, u16 free size, u16 used size, u16 unknown, u16 unknown, u16 0, u16 0; heap and row index: lines.ts.
// Index page: the same first 0x20 bytes with flags 0x64 and no rows, then an index body (index capacity, own page index, first data page,
// 0x1ffffff8 for every unused entry). All of it from reference, unverified at device (the player has not read a page written here).
import { Heap, KOPF_GROESSE } from './lines.ts';

export const SEITE = 0x1000;
/** Data page flag of most tables. // from reference, unverified at device (0x34 on a few; the table descriptor of the writer decides) */
export const FLAGS_DATEN = 0x24;
export const FLAGS_INDEX = 0x64;
const INDEX_BIT = 0x40;
const TABELLEN_ZEIGER = 0x1c;
const ZEIGER_BYTES = 16;
const KEINE_SEITE = 0x03ffffff;
const INDEX_LEER = 0x1ffffff8;
const INDEX_RAND = 20;
const INDEX_KOPF = 0x3c;
/** File header field after the page counters. // from reference, unverified at device */
const KOPF_UNBEKANNT = 5;
/** Header field `unknown5` of a data page (1 on most pages of the reference). // from reference, unverified at device */
const SEITE_UNBEKANNT = 1;
const TRANSAKTION_INDEX = 1;

type Art = 'daten' | 'index' | 'leer';
interface Seite {
  art: Art;
  typ: number;
  flags: number;
  heap: Heap | null;
  naechste: number;
}
interface Zeiger {
  typ: number;
  erste: number;
  letzte: number;
  leer: number;
}

export class SeitenBauer {
  readonly seitenGroesse: number;
  private readonly seiten: Seite[] = []; // page index n is seiten[n - 1]; page 0 is the file header
  private readonly zeiger: Zeiger[] = [];
  private readonly zuletzt = new Map<number, number>(); // type -> last page allocated for it

  constructor(seitenGroesse: number = SEITE) {
    if (!Number.isInteger(seitenGroesse) || seitenGroesse < 0x200 || seitenGroesse > 0x10000 || (seitenGroesse & (seitenGroesse - 1)) !== 0) {
      throw new RangeError(`page size ${seitenGroesse} is not a power of two between 0x200 and 0x10000`);
    }
    this.seitenGroesse = seitenGroesse;
  }

  /** Number of pages allocated so far, not counting page 0. */
  get anzahl(): number {
    return this.seiten.length;
  }

  private neu(art: Art, typ: number, flags: number, heap: Heap | null): number {
    const index = this.seiten.length + 1;
    this.seiten.push({ art, typ, flags, heap, naechste: 0 });
    if (art !== 'leer') {
      const vorige = this.zuletzt.get(typ);
      if (vorige !== undefined) this.seiten[vorige - 1].naechste = index;
      this.zuletzt.set(typ, index);
    }
    return index;
  }

  /** Allocates a data page of table `typ` and chains it behind the previous page of that type; returns its page index. */
  neueSeite(typ: number, flags: number = FLAGS_DATEN): number {
    if ((flags & INDEX_BIT) !== 0 || flags < 0 || flags > 0xff) throw new RangeError(`data page flags ${flags} must be a byte without the index bit`);
    return this.neu('daten', typ, flags, new Heap(this.seitenGroesse));
  }

  /** Allocates the index page of table `typ` (flag 0x64, no rows); the first page of a table, or the only one of an empty table. */
  indexSeite(typ: number): number {
    return this.neu('index', typ, FLAGS_INDEX, null);
  }

  /** Allocates a zeroed page that belongs to no table, to serve as the empty candidate of one. */
  leerSeite(): number {
    return this.neu('leer', -1, 0, null);
  }

  /** Appends a row to a data page; false when the page is full. Throws when the row would not fit an empty page. */
  zeileHinzu(seite: number, zeile: Buffer): boolean {
    const s = this.seiten[seite - 1];
    if (s === undefined || s.heap === null) throw new RangeError(`page ${seite} is not an allocated data page`);
    return s.heap.hinzu(zeile);
  }

  /** Registers the pointer of table `typ`: chain `erste` to `letzte`, the last page then points to `leerKandidat`. */
  tabelle(typ: number, erste: number, letzte: number, leerKandidat: number): void {
    if (this.zeiger.some((z) => z.typ === typ)) throw new Error(`table type ${typ} is registered twice`);
    const e = this.seiten[erste - 1];
    const l = this.seiten[letzte - 1];
    if (e === undefined || l === undefined || e.typ !== typ || l.typ !== typ || e.art === 'leer' || l.art === 'leer') {
      throw new RangeError(`first page ${erste} and last page ${letzte} must be pages of table type ${typ}`);
    }
    for (let p = erste, schritte = 0; p !== letzte; p = this.seiten[p - 1].naechste) {
      const n = this.seiten[p - 1]?.naechste;
      if (n === undefined || n === 0 || ++schritte > this.seiten.length) throw new RangeError(`the chain from page ${erste} does not reach page ${letzte}`);
    }
    if (leerKandidat <= 0 || !Number.isInteger(leerKandidat)) throw new RangeError(`empty candidate ${leerKandidat} is not a page number`);
    const k = this.seiten[leerKandidat - 1];
    if (k !== undefined && k.art !== 'leer') throw new RangeError(`empty candidate ${leerKandidat} is a page of a table`);
    if (this.zeiger.some((z) => z.leer === leerKandidat)) throw new RangeError(`empty candidate ${leerKandidat} serves another table`);
    l.naechste = leerKandidat;
    this.zeiger.push({ typ, erste, letzte, leer: leerKandidat });
  }

  /** The whole file: page 0 with the table pointers in registration order, then every allocated page. */
  bytes(sequenz: number): Buffer {
    const psz = this.seitenGroesse;
    if (TABELLEN_ZEIGER + ZEIGER_BYTES * this.zeiger.length > psz) throw new RangeError('the table pointers do not fit page 0');
    const kandidaten = new Set(this.zeiger.map((z) => z.leer));
    for (const k of kandidaten) {
      const s = this.seiten[k - 1];
      if (s !== undefined && s.art !== 'leer') throw new RangeError(`empty candidate ${k} was allocated as a page of a table`);
    }
    const naechsteFrei = Math.max(this.seiten.length + 1, ...[...kandidaten].map((k) => k + 1));
    const out = Buffer.alloc((this.seiten.length + 1) * psz);
    out.writeUInt32LE(psz, 4);
    out.writeUInt32LE(this.zeiger.length, 8);
    out.writeUInt32LE(naechsteFrei, 0x0c);
    out.writeUInt32LE(KOPF_UNBEKANNT, 0x10);
    out.writeUInt32LE(sequenz >>> 0, 0x14);
    this.zeiger.forEach((z, i) => {
      const o = TABELLEN_ZEIGER + ZEIGER_BYTES * i;
      out.writeUInt32LE(z.typ, o);
      out.writeUInt32LE(z.leer, o + 4);
      out.writeUInt32LE(z.erste, o + 8);
      out.writeUInt32LE(z.letzte, o + 12);
    });
    this.seiten.forEach((s, i) => {
      if (s.art === 'leer') return;
      const seite = out.subarray((i + 1) * psz, (i + 2) * psz);
      this.schreibeSeite(seite, i + 1, s, sequenz);
    });
    return out;
  }

  private schreibeSeite(seite: Buffer, index: number, s: Seite, sequenz: number): void {
    const psz = this.seitenGroesse;
    seite.writeUInt32LE(index, 0x04);
    seite.writeUInt32LE(s.typ, 0x08);
    seite.writeUInt32LE(s.naechste, 0x0c);
    seite[0x1b] = s.flags;
    if (s.heap !== null) {
      const n = s.heap.anzahl;
      seite.writeUInt32LE(sequenz >>> 0, 0x10);
      seite.writeUIntLE(((n << 13) | n) >>> 0, 0x18, 3);
      seite.writeUInt16LE(s.heap.frei, 0x1c);
      seite.writeUInt16LE(s.heap.heapBytes, 0x1e);
      seite.writeUInt16LE(SEITE_UNBEKANNT, 0x20);
      s.heap.schreibe(seite);
      return;
    }
    // index page in the empty form of the reference: no rows, an index body of unused entries
    seite.writeUInt32LE(TRANSAKTION_INDEX, 0x10);
    seite.writeUInt16LE(0x1fff, 0x20);
    seite.writeUInt16LE(0x1fff, 0x22);
    const kapazitaet = (psz - INDEX_RAND - INDEX_KOPF) >> 2;
    seite.writeUInt16LE(kapazitaet & 0xffff, 0x24);
    seite.writeUInt32LE(index, KOPF_GROESSE);
    const folge = this.seiten[s.naechste - 1];
    seite.writeUInt32LE(folge !== undefined && folge.art === 'daten' && folge.typ === s.typ ? s.naechste : KEINE_SEITE, 0x2c);
    seite.writeUInt32LE(KEINE_SEITE, 0x30);
    seite.writeUInt16LE(0x1fff, 0x3a);
    for (let o = INDEX_KOPF; o < INDEX_KOPF + kapazitaet * 4; o += 4) seite.writeUInt32LE(INDEX_LEER, o);
  }
}
