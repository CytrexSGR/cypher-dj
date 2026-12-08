// Beat grid of the ANLZ .DAT (spec 4.2, 4.4): PQTZ, 8 bytes per beat. The times are already in the player's time base; no offset is applied here.
import type { Beat } from '../model.ts';
import { abschnitt, u16, u32 } from './kopf.ts';

const BEAT_BYTES = 8;

/** PQTZ: u16 beat number 1..4 counted from bar one, u16 tempo x100, u32 time in ms. Zero beats write a section with count 0. */
export function pqtz(beats: Beat[]): Buffer {
  const kopf = Buffer.alloc(12);
  kopf.writeUInt32BE(0, 0);
  kopf.writeUInt32BE(0x00080000, 4);           // from reference, unverified at device
  kopf.writeUInt32BE(beats.length, 8);
  const nutz = Buffer.alloc(BEAT_BYTES * beats.length);
  beats.forEach((b, i) => {
    nutz.writeUInt16BE(u16(b.nr), BEAT_BYTES * i);
    nutz.writeUInt16BE(u16(b.tempo_x100), BEAT_BYTES * i + 2);
    nutz.writeUInt32BE(u32(b.ms), BEAT_BYTES * i + 4);
  });
  return abschnitt('PQTZ', kopf, nutz);
}
