// Stand-ins for the offline Surge renderer in tests: a WAV in the plain layout the renderer writes (32 bit float, stereo, 48 kHz).
import fs from 'node:fs';

export function sinusWav(datei, sekunden, amp) {
  const n = Math.round(48000 * sekunden), daten = Buffer.alloc(n * 8);
  for (let i = 0; i < n; i++) { const x = amp * Math.sin(2 * Math.PI * 250 * i / 48000); daten.writeFloatLE(x, i * 8); daten.writeFloatLE(x, i * 8 + 4); }
  const k = Buffer.alloc(44);
  k.write('RIFF', 0, 'latin1'); k.writeUInt32LE(36 + daten.length, 4); k.write('WAVEfmt ', 8, 'latin1'); k.writeUInt32LE(16, 16);
  k.writeUInt16LE(3, 20); k.writeUInt16LE(2, 22); k.writeUInt32LE(48000, 24); k.writeUInt32LE(48000 * 8, 28); k.writeUInt16LE(8, 32); k.writeUInt16LE(32, 34);
  k.write('data', 36, 'latin1'); k.writeUInt32LE(daten.length, 40);
  fs.writeFileSync(datei, Buffer.concat([k, daten]));
}
