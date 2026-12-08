// DeviceSQL strings of export.pdb (spec 4.1). The first byte `lk` tells the form:
//   short ASCII      bit 0 set; lk >> 1 is the length including the lk byte; for n text bytes lk = ((n + 1) << 1) | 1, so n <= 126
//   long ASCII       40 | len:u16 LE | 00 | text         (len includes the 4-byte head)
//   long UTF-16LE    90 | len:u16 LE | 00 | text         (len includes the head; characters outside the BMP as surrogate pairs)
//   ISRC (reference) 90 | len:u16 LE | 00 | 03 | ASCII | NUL; read only when the caller asks for it, never written (the ISRC slot takes the empty short form)
// Vectors: '' is 03, '1' is 05 31, 'ON' is 07 4f 4e. // from reference, unverified at device (the vectors are measured, the device read is not)
import { CdjFehler } from '../reasons.ts';

const SHORT_MAX = 126;
const KOPF = 4;
const LEN_MAX = 0xffff;

/** The empty short form that the ISRC slot of a written track row takes. */
export const ISRC_LEER: Buffer = Buffer.from([0x03]);

const istAscii = (s: string): boolean => {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0x7f) return false;
  return true;
};

/** Encodes text as a DeviceSQL string: ASCII up to 126 bytes short, other ASCII long ASCII, anything else long UTF-16LE. */
export function schreibeString(s: string): Buffer {
  if (istAscii(s)) {
    if (s.length <= SHORT_MAX) return Buffer.concat([Buffer.from([((s.length + 1) << 1) | 1]), Buffer.from(s, 'latin1')]);
    return lang(0x40, Buffer.from(s, 'latin1'));
  }
  return lang(0x90, Buffer.from(s, 'utf16le'));
}

function lang(art: number, text: Buffer): Buffer {
  const laenge = KOPF + text.length;
  if (laenge > LEN_MAX) throw new CdjFehler('name_unzulaessig', `string of ${text.length} bytes does not fit the 16-bit length field`);
  const kopf = Buffer.alloc(KOPF);
  kopf[0] = art;
  kopf.writeUInt16LE(laenge, 1);
  return Buffer.concat([kopf, text]);
}

// The ISRC form shares the lk byte 0x90 with UTF-16LE and cannot be told apart by its body: a UTF-16 text such as U+4E03 'A' (03 4e 41 00) has the same
// shape. So the form is never guessed: only a caller that reads the ISRC slot of a track row passes { isrc: true }; without it 0x90 is always UTF-16LE.
function istIsrc(text: Buffer): boolean {
  if (text.length < 2 || text[0] !== 0x03 || text[text.length - 1] !== 0x00) return false;
  for (let i = 1; i < text.length - 1; i++) if (text[i] < 0x20 || text[i] > 0x7e) return false;
  return true;
}

/**
 * Reads the string at `off`; `laenge` is the number of bytes it occupies. Throws RangeError when it reaches past the end of `b`.
 * `opt.isrc` marks the ISRC slot of a track row: only there a 0x90 body of 03, printable ASCII, NUL reads as ASCII text.
 */
export function liesString(b: Buffer, off: number, opt: { isrc?: boolean } = {}): { text: string; laenge: number } {
  if (off < 0 || off >= b.length) throw new RangeError(`string offset ${off} outside the buffer of ${b.length} bytes`);
  const lk = b[off];
  if (lk & 1) {
    const laenge = lk >> 1;
    if (laenge < 1 || off + laenge > b.length) throw new RangeError(`short string at ${off} reaches past the buffer end`);
    return { text: b.subarray(off + 1, off + laenge).toString('latin1'), laenge };
  }
  if (off + KOPF > b.length) throw new RangeError(`string head at ${off} reaches past the buffer end`);
  const laenge = b.readUInt16LE(off + 1);
  if (laenge < KOPF || off + laenge > b.length) throw new RangeError(`string at ${off} with length ${laenge} reaches past the buffer end`);
  const text = b.subarray(off + KOPF, off + laenge);
  if (opt.isrc === true && lk === 0x90 && istIsrc(text)) return { text: text.subarray(1, text.length - 1).toString('latin1'), laenge };
  return { text: text.toString(lk & 0x40 ? 'latin1' : 'utf16le'), laenge };
}
