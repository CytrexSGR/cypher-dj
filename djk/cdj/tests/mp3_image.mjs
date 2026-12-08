// Synthetic MP3 bytes for the header tests: one MPEG-1 Layer III frame with an optional ID3v2 tag in front and an info tag inside

/** One MPEG-1 Layer III frame of 44.1 kHz stereo, 128 kbit/s (417 bytes), optional ID3v2 in front and an info tag inside. */
export function mp3Bild({ tag = 'Info', encoder = 'LAME3.99r', delay = 576, padding = 1105, id3 = 0, ohneErweiterung = false, mono = false }) {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, mono ? 0xc0 : 0x00]);                            // MPEG1, L3, no CRC, 128 kbit/s, 44.1 kHz, stereo or mono
  if (tag) {
    const off = 4 + (mono ? 17 : 32);
    frame.write(tag, off, 'latin1');
    frame.writeUInt32BE(0x0f, off + 4);                                          // flags: frames, bytes, TOC, quality
    let q = off + 8 + 4 + 4 + 100 + 4;
    if (!ohneErweiterung) {
      frame.write(encoder.padEnd(9, ' '), q, 'latin1');
      frame.writeUIntBE((delay << 12) | padding, q + 21, 3);
    }
  }
  const kopf = Buffer.alloc(id3 ? 10 + id3 : 0);
  if (id3) {
    kopf.write('ID3', 0, 'latin1');
    kopf[3] = 3;
    [kopf[6], kopf[7], kopf[8], kopf[9]] = [(id3 >> 21) & 0x7f, (id3 >> 14) & 0x7f, (id3 >> 7) & 0x7f, id3 & 0x7f];
  }
  return Buffer.concat([kopf, frame, frame]);
}
