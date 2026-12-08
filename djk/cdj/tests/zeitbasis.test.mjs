// Time base (spec 4.4): the shift applies to one measured kind only, in samples converted with the file's own rate
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { zeitbasis, VERSATZ_SAMPLES } from '../zeitbasis.ts';
import { mp3Kopf } from '../formate.ts';
import { mp3Bild } from './mp3_image.mjs';

const probe = (o) => ({ dateityp: 'mp3', codec: 'mp3', container: 'mp3', rate_hz: 44100, bits: null, bitrate_kbps: 320, cbr: true, lame: true,
  encoder_delay: 576, wav_extensible: false, dauer_s: 200, ...o });
const halbauf = (x) => Math.floor(x + 0.5);

test('MP3 CBR with a LAME header and delay 576 at 44.1 kHz shifts by samples / rate and is verified', () => {
  const r = zeitbasis(10, probe({}), 1000);
  assert.deepEqual(r, { ms: halbauf(10000 + 1000 / 44100 * 1000), geprueft: true });
  assert.equal(r.ms, 10023);
});

test('the same kind at 48 kHz converts the sample count with 48000, not with a fixed millisecond figure', () => {
  const r = zeitbasis(10, probe({ rate_hz: 48000 }), 1000);
  assert.deepEqual(r, { ms: halbauf(10000 + 1000 / 48000 * 1000), geprueft: true });
  assert.equal(r.ms, 10021);
  assert.notEqual(r.ms, zeitbasis(10, probe({ rate_hz: 44100 }), 1000).ms);
});

test('32 kHz converts with 32000', () => {
  assert.equal(zeitbasis(0, probe({ rate_hz: 32000 }), 3200).ms, 100);
});

test('every other kind is written without correction and is not verified', () => {
  const andere = [
    probe({ cbr: false }),                                  // VBR
    probe({ lame: false }),                                 // no LAME header
    probe({ encoder_delay: 1105 }),                         // another delay
    probe({ encoder_delay: null }),
    probe({ dateityp: 'wav', codec: 'pcm_s24le', cbr: false, lame: false, encoder_delay: null }),
    probe({ dateityp: 'aiff', codec: 'pcm_s24be', cbr: false, lame: false, encoder_delay: null }),
    probe({ dateityp: 'm4a', codec: 'aac', cbr: false, lame: false, encoder_delay: null }),
    probe({ dateityp: 'flac', codec: 'flac', cbr: false, lame: false, encoder_delay: null }),
    // the verified-looking flags on a non-MP3 kind must not count
    probe({ dateityp: 'flac', codec: 'flac' }),
  ];
  for (const p of andere) assert.deepEqual(zeitbasis(12.3456, p, 1000), { ms: 12346, geprueft: false }, JSON.stringify(p));
});

test('seconds are converted to whole milliseconds, rounding half up', () => {
  assert.equal(zeitbasis(0.0005, probe({ cbr: false }), 0).ms, 1);
  assert.equal(zeitbasis(0.0004, probe({ cbr: false }), 0).ms, 0);
  assert.equal(zeitbasis(1.5, probe({}), 0).ms, 1500);
});

test('without an explicit offset the exported constant is used and it is a positive sample count', () => {
  assert.ok(Number.isInteger(VERSATZ_SAMPLES) && VERSATZ_SAMPLES > 0 && VERSATZ_SAMPLES < 5000, String(VERSATZ_SAMPLES));
  const r = zeitbasis(5, probe({}));
  assert.equal(r.ms, halbauf(5000 + VERSATZ_SAMPLES / 44100 * 1000));
  assert.equal(r.geprueft, true);
});

test('a track at time zero in the verified kind moves later by the offset (the player decodes later than the studio)', () => {
  assert.ok(zeitbasis(0, probe({}), 2210).ms > 0);
});

test('the measurement script reads the MP3 info tag by the same rules as formate.ts', () => {
  const skript = path.join(path.dirname(fileURLToPath(import.meta.url)), '../werkzeuge/zeitbasis_measure.py');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdj-zb-'));
  try {
    const faelle = [{}, { tag: 'Xing' }, { delay: 1105 }, { encoder: 'Lavf58.76' }, { id3: 300 }, { tag: null }, { ohneErweiterung: true }, { mono: true }];
    for (const [i, o] of faelle.entries()) {
      const f = path.join(dir, `${i}.mp3`);
      const bild = mp3Bild(o);
      fs.writeFileSync(f, bild);
      const r = spawnSync('python3', ['-I', skript, '--mp3-kopf', f], { encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(JSON.parse(r.stdout), mp3Kopf(bild), JSON.stringify(o));
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
