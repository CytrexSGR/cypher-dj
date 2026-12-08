// ANLZ section framing (spec 4.2), all numbers big-endian. A section is tag(4), header length u32, section length u32, the rest of the header,
// then the payload. The writers here take times that are already in the player's time base and detect no file kind (plan task 6).

export const PMAI_KOPF = 28;
const GEMEINSAM = 12;                          // tag + header length + section length
const PVBR_EINTRAEGE = 400;                    // from reference, unverified at device (all index entries are 0 in the reference)
const PVBR_MIN_DAUER_S = 15;                   // under this the reference stores 0 as the final value (8 of 2199 reference files)

/** Rounds half up and clamps to the u16 field width (spec 4.1). */
export const u16 = (x: number): number => Math.min(0xffff, Math.max(0, Math.round(x)));
/** Rounds half up and clamps to the u32 field width (spec 4.1). */
export const u32 = (x: number): number => Math.min(0xffffffff, Math.max(0, Math.round(x)));

/**
 * One section. `kopf` is the header after the 12 common bytes (header length = 12 + kopf.length), `nutz` the payload;
 * the section length is the sum of all three.
 */
export function abschnitt(tag: string, kopf: Buffer, nutz: Buffer): Buffer {
  if (!/^[A-Z0-9]{4}$/.test(tag)) throw new RangeError(`section tag ${JSON.stringify(tag)} is not four upper-case ASCII characters`);
  const kopfLaenge = GEMEINSAM + kopf.length;
  const b = Buffer.alloc(kopfLaenge + nutz.length);
  b.write(tag, 0, 'latin1');
  b.writeUInt32BE(kopfLaenge, 4);
  b.writeUInt32BE(b.length, 8);
  kopf.copy(b, GEMEINSAM);
  nutz.copy(b, kopfLaenge);
  return b;
}

/** The file header: unlike other sections its second length is the size of the whole file, and the step to the next section is the header length. */
export function pmai(gesamt: number): Buffer {
  const b = Buffer.alloc(PMAI_KOPF);
  b.write('PMAI', 0, 'latin1');
  b.writeUInt32BE(PMAI_KOPF, 4);
  b.writeUInt32BE(u32(gesamt), 8);
  b.writeUInt32BE(1, 12);                      // from reference, unverified at device (1 in 2198 of 2199 files)
  b.writeUInt32BE(0x00010000, 16);             // from reference, unverified at device
  b.writeUInt32BE(0x00010000, 20);             // from reference, unverified at device
  b.writeUInt32BE(0, 24);
  return b;
}

/** The audio path as the player finds it on the stick: UTF-16BE with a terminating zero. The caller passes the stick path; nothing is computed here. */
export function ppth(stickPfad: string): Buffer {
  const text = Buffer.concat([Buffer.from(stickPfad, 'utf16le').swap16(), Buffer.alloc(2)]);
  const kopf = Buffer.alloc(4);
  kopf.writeUInt32BE(text.length, 0);
  return abschnitt('PPTH', kopf, text);
}

/** The VBR index: 400 zero entries, then the sample count (`rate * duration`), 0 for tracks under 15 seconds. */
export function pvbr(rateHz: number, dauerS: number): Buffer {
  const nutz = Buffer.alloc(4 * PVBR_EINTRAEGE + 4);
  if (dauerS >= PVBR_MIN_DAUER_S) nutz.writeUInt32BE(u32(rateHz * dauerS), 4 * PVBR_EINTRAEGE);
  return abschnitt('PVBR', Buffer.alloc(4), nutz);
}
