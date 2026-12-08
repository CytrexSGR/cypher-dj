// Heap and row index of one PDB data page (spec 4.1).
//
// Layout of a page of `psz` bytes: a 40-byte header, the heap with the rows packed forward from 0x28, and the row index built backward from
// the page end in groups of 16 rows. A group is 36 bytes at `psz - 36 * (g + 1)`: 16 u16 row offsets (slot j at +30 - 2 * j, so the
// offsets run backward), a u16 presence mask at +32 and a u16 transaction mask at +34. An offset is the distance of the row from the
// heap start (0x28). Only the slots that are in use take room: a page with n rows has 2 * n + 4 * ceil(n / 16) index bytes, and the heap may
// grow into the unused part of the last group. // from reference, unverified at device (measured: free + used + 40 + index = page size on
// every data page of the reference)

export const KOPF_GROESSE = 0x28;
export const GRUPPE_ZEILEN = 16;
export const GRUPPE_BYTES = 36;
/** Rows start on a multiple of 4 bytes in the heap. // from reference, unverified at device (every row offset of the reference is aligned) */
export const AUSRICHTUNG = 4;
/** The row counter of the page header has 13 bits (offsets allocated) and 11 bits (rows present). */
export const OFFSETS_MAX = 0x1fff;
export const ZEILEN_MAX = 0x7ff;

export const aufrunden = (n: number): number => (n + AUSRICHTUNG - 1) & ~(AUSRICHTUNG - 1);

/** Bytes the row index takes for `n` allocated slots. */
export const indexBytes = (n: number): number => (n === 0 ? 0 : 2 * n + 4 * Math.ceil(n / GRUPPE_ZEILEN));

/** Start of row-index group `g` in a page of `psz` bytes. */
export const gruppenStart = (psz: number, g: number): number => psz - GRUPPE_BYTES * (g + 1);

/** Page position of the u16 offset of slot `i`. */
export const offsetPos = (psz: number, i: number): number => gruppenStart(psz, i >> 4) + 30 - 2 * (i & 15);

/** Page position of the presence mask of group `g`; the transaction mask follows 2 bytes later. */
export const maskenPos = (psz: number, g: number): number => gruppenStart(psz, g) + 32;

/** The rows of one data page, before they are written. */
export class Heap {
  readonly psz: number;
  private readonly zeilen: Buffer[] = [];
  private readonly offsets: number[] = [];
  private benutzt = 0;

  constructor(psz: number) {
    this.psz = psz;
  }

  get anzahl(): number {
    return this.zeilen.length;
  }

  /** Heap bytes in use, including the padding of every row. */
  get heapBytes(): number {
    return this.benutzt;
  }

  /** Free bytes as the page header states them (page size minus header, heap and index). */
  get frei(): number {
    return this.psz - KOPF_GROESSE - this.benutzt - indexBytes(this.zeilen.length);
  }

  private passt(laenge: number): boolean {
    const n = this.zeilen.length + 1;
    if (n > ZEILEN_MAX) return false;
    return this.benutzt + aufrunden(laenge) + indexBytes(n) <= this.psz - KOPF_GROESSE;
  }

  /** Appends a row; false when the page is full. Throws when the row would not fit even an empty page. */
  hinzu(zeile: Buffer): boolean {
    if (aufrunden(zeile.length) + indexBytes(1) > this.psz - KOPF_GROESSE) {
      throw new RangeError(`a row of ${zeile.length} bytes does not fit a page of ${this.psz} bytes`);
    }
    if (!this.passt(zeile.length)) return false;
    this.offsets.push(this.benutzt);
    this.zeilen.push(zeile);
    this.benutzt += aufrunden(zeile.length);
    return true;
  }

  /** Writes heap and row index into `seite` (a zeroed page buffer); the page header is the caller's. */
  schreibe(seite: Buffer): void {
    this.zeilen.forEach((z, i) => {
      z.copy(seite, KOPF_GROESSE + this.offsets[i]);
      seite.writeUInt16LE(this.offsets[i], offsetPos(this.psz, i));
    });
    const n = this.zeilen.length;
    for (let g = 0; g * GRUPPE_ZEILEN < n; g++) {
      const imGruppe = Math.min(GRUPPE_ZEILEN, n - g * GRUPPE_ZEILEN);
      seite.writeUInt16LE((1 << imGruppe) - 1, maskenPos(this.psz, g));
      // transaction mask stays 0 // from reference, unverified at device (0 on every page of the reference that was never edited)
    }
  }
}
