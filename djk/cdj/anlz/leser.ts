// Our ANLZ reader: the section chain of a file, strict. The step to the next section is the section length, except in PMAI (header length 28;
// its second length is the file size). Anything that does not add up throws a RangeError instead of returning plausible sections.
import { PMAI_KOPF } from './kopf.ts';

const GEMEINSAM = 12;

export interface AnlzAbschnitt {
  tag: string;
  /** The header after the 12 common bytes. */
  kopf: Buffer;
  /** The payload (empty for PMAI). */
  nutz: Buffer;
}

export function liesAnlz(b: Buffer): AnlzAbschnitt[] {
  if (b.length < PMAI_KOPF) throw new RangeError(`a file of ${b.length} bytes has no ANLZ header`);
  const aus: AnlzAbschnitt[] = [];
  let off = 0;
  while (off < b.length) {
    if (off + GEMEINSAM > b.length) throw new RangeError(`a section head at ${off} reaches past the file end`);
    const tag = b.subarray(off, off + 4).toString('latin1');
    if (!/^[A-Z0-9]{4}$/.test(tag)) throw new RangeError(`no section tag at ${off}`);
    const kopf = b.readUInt32BE(off + 4);
    const laenge = b.readUInt32BE(off + 8);
    const pmaiKopf = tag === 'PMAI';
    if (pmaiKopf) {
      if (off !== 0) throw new RangeError(`PMAI at ${off}, not at the file start`);
      if (laenge !== b.length) throw new RangeError(`PMAI states a file size of ${laenge}, the file has ${b.length}`);
    }
    const schritt = pmaiKopf ? kopf : laenge;
    if (kopf < GEMEINSAM || (!pmaiKopf && kopf > laenge)) throw new RangeError(`${tag} at ${off}: header length ${kopf} against section length ${laenge}`);
    if (schritt < GEMEINSAM || off + schritt > b.length) throw new RangeError(`${tag} at ${off}: section of ${schritt} bytes reaches past the file end`);
    const ende = off + (pmaiKopf ? kopf : laenge);
    aus.push({ tag, kopf: b.subarray(off + GEMEINSAM, off + kopf), nutz: b.subarray(off + kopf, ende) });
    off = ende;
  }
  return aus;
}
