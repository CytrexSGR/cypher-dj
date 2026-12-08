// ANLZ cue sections (spec 4.2): PCOB with 56-byte PCPT entries (classic list), PCO2 with PCP2 entries (extended list: comment, color, loop end),
// and the hot cue color palette. Times are already in the player's time base (plan task 6 contract) and are rounded half up to whole ms.
// All numbers big-endian. A hot cue list (type 1) holds the cues of art 'hot' by slot 1..8, the memory list (type 0) the cues of art 'memory'
// by time. A cue with a positive `loop_ms` is a loop that ends at `ms + loop_ms`; every other cue has no loop (loop end field 0).
import type { CueSatz } from '../model.ts';
import { abschnitt, u32 } from './kopf.ts';

export type CueListe = 'memory' | 'hot';

const PCPT_LAENGE = 56;
const PCP2_FEST = 44;                          // PCP2 bytes up to and including the comment length field
const PCP2_SCHWANZ = 4 + 20;                   // color code + RGB, then 20 bytes after them (five words that no public text explains)
const KOMMENTAR_MAX = 255;                     // UTF-16 units kept of a comment, the same cut as the database's free texts
const HOT_MAX = 8;

/** The hot cue colors rekordbox offers (4 x 4 palette grids), code 1 to 62; code 0 means "no color" (older players show green). Public facts. */
const PALETTE_HEX: readonly number[] = [
  0x305aff, 0x5073ff, 0x508cff, 0x50a0ff, 0x50b4ff, 0x50b0f2, 0x50aee8, 0x45acdb, 0x00e0ff, 0x19daf0, 0x32d2e6, 0x21b4b9, 0x20aaa0, 0x1fa392,
  0x19a08c, 0x14a584, 0x14aa7d, 0x10b176, 0x30d26e, 0x37de5a, 0x3ceb50, 0x28e214, 0x7dc13d, 0x8cc832, 0x9bd723, 0xa5e116, 0xa5dc0a, 0xaad208,
  0xb4c805, 0xb4be04, 0xbab404, 0xc3af04, 0xe1aa00, 0xffa000, 0xff9600, 0xff8c00, 0xff7500, 0xe0641b, 0xe0461e, 0xe0301e, 0xe02823, 0xe62828,
  0xff376f, 0xff2d6f, 0xff127b, 0xf51e8c, 0xeb2da0, 0xe637b4, 0xde44cf, 0xde448d, 0xe630b4, 0xe619dc, 0xe600ff, 0xdc00ff, 0xcc00ff, 0xb432ff,
  0xb93cff, 0xc542ff, 0xaa5aff, 0xaa72ff, 0x8272ff, 0x6473ff,
];

type Rgb = [number, number, number];
export const PALETTE: readonly { code: number; rgb: Rgb }[] = PALETTE_HEX.map((h, i) => ({ code: i + 1, rgb: [(h >> 16) & 255, (h >> 8) & 255, h & 255] }));

/** The palette color closest to `rgb` (squared distance in RGB, the lowest code wins a tie). A color of the palette maps to its own code. */
export function farbeNaechste(rgb: [number, number, number]): number {
  if (!Array.isArray(rgb) || rgb.length !== 3 || rgb.some((x) => !Number.isFinite(x))) throw new RangeError('a color is three finite numbers');
  const [r, g, b] = rgb.map((x) => Math.min(255, Math.max(0, Math.round(x))));
  let beste = PALETTE[0];
  let abstand = Infinity;
  for (const p of PALETTE) {
    const d = (p.rgb[0] - r) ** 2 + (p.rgb[1] - g) ** 2 + (p.rgb[2] - b) ** 2;
    if (d < abstand) { abstand = d; beste = p; }
  }
  return beste.code;
}

/** The cues of one list in writing order: hot cues by slot (1..8, each once), memory cues by time. */
function auswahl(cues: CueSatz[], liste: CueListe): CueSatz[] {
  if (liste !== 'memory' && liste !== 'hot') throw new RangeError(`cue list must be 'memory' or 'hot', not ${String(liste)}`);
  const eigene = cues.filter((c) => c.art === liste);
  if (liste === 'memory') return eigene.sort((a, b) => u32(a.ms) - u32(b.ms));
  const benutzt = new Set<number>();
  for (const c of eigene) {
    if (!Number.isInteger(c.slot) || c.slot < 1 || c.slot > HOT_MAX) throw new RangeError(`hot cue slot ${c.slot} is not in 1..${HOT_MAX}`);
    if (benutzt.has(c.slot)) throw new RangeError(`hot cue slot ${c.slot} is used twice`);
    benutzt.add(c.slot);
  }
  return eigene.sort((a, b) => a.slot - b.slot);
}

const hotNummer = (c: CueSatz): number => (c.art === 'hot' ? c.slot : 0);
const istSchleife = (c: CueSatz): boolean => c.loop_ms !== null && c.loop_ms !== undefined && c.loop_ms > 0;
const schleifenEnde = (c: CueSatz): number => (istSchleife(c) ? u32(u32(c.ms) + u32(c.loop_ms as number)) : 0);

/** The comment as it is written: cut at 255 UTF-16 units without leaving half a surrogate pair. */
function kommentar(name: string): string {
  let s = String(name ?? '').slice(0, KOMMENTAR_MAX);
  const letzte = s.charCodeAt(s.length - 1);
  if (letzte >= 0xd800 && letzte <= 0xdbff) s = s.slice(0, -1);
  return s;
}

/** The color of a cue: palette code (0 = none) and the RGB bytes written next to it (the cue's own color, else the palette's, else zeros). */
function farbe(c: CueSatz): { code: number; rgb: Rgb } {
  const eigen = c.farbe_rgb ?? null;
  let code = c.farbe_id || (eigen ? farbeNaechste(eigen) : 0);
  if (!Number.isInteger(code) || code < 0 || code > PALETTE.length) throw new RangeError(`color code ${code} is not in 0..${PALETTE.length}`);
  if (eigen) return { code, rgb: eigen.map((x) => Math.min(255, Math.max(0, Math.round(x)))) as Rgb };
  return { code, rgb: code === 0 ? [0, 0, 0] : PALETTE[code - 1].rgb };
}

/** PCOB: the classic cue list, 24-byte header, 56-byte PCPT entries. The memory count field is -1 in every reference file, empty or not. */
export function pcob(cues: CueSatz[], liste: CueListe): Buffer {
  const eintraege = auswahl(cues, liste);
  const kopf = Buffer.alloc(12);
  kopf.writeUInt32BE(liste === 'hot' ? 1 : 0, 0);
  kopf.writeUInt16BE(0, 4);
  kopf.writeUInt16BE(eintraege.length, 6);
  kopf.writeInt32BE(-1, 8);
  const nutz = Buffer.alloc(PCPT_LAENGE * eintraege.length);
  eintraege.forEach((c, i) => {
    const e = nutz.subarray(i * PCPT_LAENGE, (i + 1) * PCPT_LAENGE);
    e.write('PCPT', 0, 'latin1');
    e.writeUInt32BE(28, 4);
    e.writeUInt32BE(PCPT_LAENGE, 8);
    e.writeUInt32BE(hotNummer(c), 12);
    e.writeUInt32BE(1, 16);                    // status: active
    e.writeUInt16BE(0xffff, 24);               // from reference, unverified at device (sort order fields, 0xffff in every reference entry)
    e.writeUInt16BE(0xffff, 26);
    e[28] = istSchleife(c) ? 2 : 1;
    e.writeUIntBE(0x0003e8, 29, 3);            // from reference, unverified at device (the same three bytes in every entry)
    e.writeUInt32BE(u32(c.ms), 32);
    e.writeUInt32BE(schleifenEnde(c), 36);
  });
  return abschnitt('PCOB', kopf, nutz);
}

// from reference, unverified at device: the seven bytes after the color id differ between the two reference entries (a cue and a loop)
const PCP2_UNBEKANNT_CUE = Buffer.from('03 00 c0 00 00 00 00'.replace(/ /g, ''), 'hex');
const PCP2_UNBEKANNT_LOOP = Buffer.from('03 01 7a 01 64 00 00'.replace(/ /g, ''), 'hex');

/**
 * PCO2: the extended cue list, 20-byte header, PCP2 entries of 68 bytes plus the comment. Entry: 16-byte header, hot cue number, type, the
 * constant 00 03 e8, time, loop end, the memory-cue color id (0: our cues carry none), seven unexplained bytes, loop numerator and denominator
 * (0: loops are manual), comment length and comment (UTF-16BE with a terminating zero, empty comment: length 0), hot cue color code and RGB,
 * then 20 zero bytes.
 */
export function pco2(cues: CueSatz[], liste: CueListe): Buffer {
  const eintraege = auswahl(cues, liste);
  const kopf = Buffer.alloc(8);
  kopf.writeUInt32BE(liste === 'hot' ? 1 : 0, 0);
  kopf.writeUInt16BE(eintraege.length, 4);
  kopf.writeUInt16BE(0, 6);
  const teile = eintraege.map((c) => {
    const text = kommentar(c.name);
    const roh = text === '' ? Buffer.alloc(0) : Buffer.concat([Buffer.from(text, 'utf16le').swap16(), Buffer.alloc(2)]);
    const f = farbe(c);
    const e = Buffer.alloc(PCP2_FEST + roh.length + PCP2_SCHWANZ);
    e.write('PCP2', 0, 'latin1');
    e.writeUInt32BE(16, 4);
    e.writeUInt32BE(e.length, 8);
    e.writeUInt32BE(hotNummer(c), 12);
    e[16] = istSchleife(c) ? 2 : 1;
    e.writeUIntBE(0x0003e8, 17, 3);            // from reference, unverified at device
    e.writeUInt32BE(u32(c.ms), 20);
    e.writeUInt32BE(schleifenEnde(c), 24);
    (istSchleife(c) ? PCP2_UNBEKANNT_LOOP : PCP2_UNBEKANNT_CUE).copy(e, 29);
    e.writeUInt32BE(roh.length, 40);
    roh.copy(e, PCP2_FEST);
    const t = PCP2_FEST + roh.length;
    e[t] = f.code;
    e[t + 1] = f.rgb[0];
    e[t + 2] = f.rgb[1];
    e[t + 3] = f.rgb[2];
    return e;
  });
  return abschnitt('PCO2', kopf, Buffer.concat(teile));
}
