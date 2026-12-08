// Audio format table (spec 4.8) and the probe: decisions on synthetic probe results, the MP3 header reader on synthetic bytes,
// and (when ffmpeg is installed) the real probe on tiny generated files of every kind
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { entscheide, FORMATE, probe, mp3Kopf, wavKopfErweitert } from '../formate.ts';
import { textVon, GRUND_TEXT } from '../reasons.ts';
import { mp3Bild } from './mp3_image.mjs';

const p = (o) => ({ dateityp: 'mp3', codec: 'mp3', container: 'mp3', rate_hz: 44100, bits: null, bitrate_kbps: 320, cbr: true, lame: true,
  encoder_delay: 576, wav_extensible: false, dauer_s: 2, ...o });
const ok = (x) => { const e = entscheide(x); assert.equal(e.ok, true, JSON.stringify(e)); return e.dateityp; };
const nein = (x, wort) => {
  const e = entscheide(x);
  assert.equal(e.ok, false, JSON.stringify(e));
  assert.equal(e.grund, 'format_nicht_unterstuetzt');
  assert.match(e.text, wort, e.text);
  assert.match(e.text, /^[\x20-\x7e]+$/, 'English printable text');
  return e;
};

test('MP3 at 32, 44.1 and 48 kHz is copied, constant or variable; other rates are refused with the list named', () => {
  for (const r of [32000, 44100, 48000]) assert.equal(ok(p({ rate_hz: r })), 'mp3');
  assert.equal(ok(p({ cbr: false, lame: false, encoder_delay: null })), 'mp3');
  nein(p({ rate_hz: 22050 }), /22050/);
  nein(p({ rate_hz: 96000 }), /96000/);
});

test('AAC in M4A: 48 kHz and 16 bit is copied, 96 kHz is refused naming the rate', () => {
  const aac = { dateityp: 'm4a', codec: 'aac', container: 'mov,mp4,m4a,3gp,3g2,mj2', rate_hz: 48000, bits: 16 };
  assert.equal(ok(p(aac)), 'm4a');
  assert.equal(ok(p({ ...aac, rate_hz: 44100, bits: null })), 'm4a');
  nein(p({ ...aac, rate_hz: 96000 }), /96000/);
});

test('ALAC in an .m4a is refused because of the codec, not the extension; OGG and other codecs are refused', () => {
  nein(p({ dateityp: null, codec: 'alac', container: 'mov,mp4,m4a,3gp,3g2,mj2', bits: 16 }), /alac/i);
  nein(p({ dateityp: null, codec: 'vorbis', container: 'ogg' }), /vorbis|ogg/i);
  nein(p({ dateityp: null, codec: 'wmav2', container: 'asf' }), /wmav2|asf/i);
});

test('WAV: plain PCM up to 48 kHz and 24 bit is copied; an extensible header is refused with a text naming the header', () => {
  const wav = { dateityp: 'wav', codec: 'pcm_s24le', container: 'wav', rate_hz: 48000, bits: 24, cbr: false, lame: false, encoder_delay: null };
  assert.equal(ok(p(wav)), 'wav');
  assert.equal(ok(p({ ...wav, codec: 'pcm_s16le', bits: 16, rate_hz: 44100 })), 'wav');
  nein(p({ ...wav, wav_extensible: true }), /extensible/i);
  nein(p({ ...wav, rate_hz: 96000 }), /96000/);
  nein(p({ ...wav, codec: 'pcm_s32le', bits: 32 }), /32 bit/);
  nein(p({ ...wav, codec: 'pcm_f32le', bits: 32 }), /32 bit|float/i);
});

test('AIFF: 48 kHz and 24 bit is copied, 88.2 kHz and 32 bit are refused naming the limit', () => {
  const aiff = { dateityp: 'aiff', codec: 'pcm_s24be', container: 'aiff', rate_hz: 48000, bits: 24, cbr: false, lame: false, encoder_delay: null };
  assert.equal(ok(p(aiff)), 'aiff');
  nein(p({ ...aiff, rate_hz: 88200 }), /88200/);
  nein(p({ ...aiff, codec: 'pcm_s32be', bits: 32 }), /32 bit/);
});

test('FLAC: 44.1 and 48 kHz at 16 and 24 bit are copied, 96 kHz is refused naming the limit', () => {
  const flac = { dateityp: 'flac', codec: 'flac', container: 'flac', rate_hz: 44100, bits: 16, cbr: false, lame: false, encoder_delay: null };
  for (const [r, b] of [[44100, 16], [44100, 24], [48000, 16], [48000, 24]]) assert.equal(ok(p({ ...flac, rate_hz: r, bits: b })), 'flac');
  const e = nein(p({ ...flac, rate_hz: 96000, bits: 24 }), /96000/);
  assert.match(e.text, /48000/, 'the limit is named');
  nein(p({ ...flac, rate_hz: 44100, bits: 32 }), /32 bit/);
  nein(p({ ...flac, rate_hz: 32000 }), /32000/);
});

test('every refusal uses the reason code of the table and its text is English', () => {
  assert.ok(GRUND_TEXT.format_nicht_unterstuetzt);
  assert.match(textVon('format_nicht_unterstuetzt'), /not read by the target players/);
});

test('FORMATE has a row per spec 4.8 line, each with source and action; only "manual or notice" before a device check', () => {
  assert.ok(Array.isArray(FORMATE));
  const arten = FORMATE.map((r) => r.art);
  for (const a of ['MP3', 'AAC', 'WAV', 'AIFF', 'FLAC']) assert.ok(arten.some((x) => x.startsWith(a)), a);
  assert.ok(arten.some((x) => /ALAC/.test(x)), 'ALAC row');
  for (const r of FORMATE) {
    assert.ok(r.grenze.length > 0 && /^[\x20-\x7e]+$/.test(r.grenze), r.art);
    assert.ok(['manual or notice', 'device-tested'].includes(r.quelle), r.art);
    assert.ok(['kopieren', 'ablehnen'].includes(r.aktion), r.art);
  }
  assert.equal(FORMATE.find((r) => r.art === 'MP3').aktion, 'kopieren');
  assert.equal(FORMATE.find((r) => /ALAC/.test(r.art)).aktion, 'ablehnen');
  assert.ok(FORMATE.every((r) => r.quelle === 'manual or notice'), 'nothing is device-tested yet');
});

// ---- MP3 header reader on synthetic bytes ------------------------------------------------------------------------------------

test('mp3Kopf: Info tag with a LAME string and delay 576 is CBR, LAME, delay 576', () => {
  assert.deepEqual(mp3Kopf(mp3Bild({})), { cbr: true, lame: true, encoder_delay: 576 });
});

test('mp3Kopf: Xing tag is variable bit rate; a mono frame has its tag at the other offset', () => {
  assert.deepEqual(mp3Kopf(mp3Bild({ tag: 'Xing' })), { cbr: false, lame: true, encoder_delay: 576 });
  assert.deepEqual(mp3Kopf(mp3Bild({ mono: true })), { cbr: true, lame: true, encoder_delay: 576 });
});

test('mp3Kopf: delay 1105 and another encoder string are read as they are; ffmpeg\'s Lavf string is not LAME', () => {
  assert.deepEqual(mp3Kopf(mp3Bild({ delay: 1105 })), { cbr: true, lame: true, encoder_delay: 1105 });
  assert.deepEqual(mp3Kopf(mp3Bild({ encoder: 'Lavf58.76' })), { cbr: true, lame: false, encoder_delay: 576 });
});

test('mp3Kopf: an ID3v2 tag in front is skipped; no tag and a tag without the LAME extension give no delay', () => {
  assert.deepEqual(mp3Kopf(mp3Bild({ id3: 300 })), { cbr: true, lame: true, encoder_delay: 576 });
  assert.deepEqual(mp3Kopf(mp3Bild({ tag: null })), { cbr: false, lame: false, encoder_delay: null });
  assert.deepEqual(mp3Kopf(mp3Bild({ ohneErweiterung: true })), { cbr: true, lame: false, encoder_delay: null });
});

test('mp3Kopf: garbage and empty input do not throw', () => {
  assert.deepEqual(mp3Kopf(Buffer.alloc(0)), { cbr: false, lame: false, encoder_delay: null });
  assert.deepEqual(mp3Kopf(Buffer.alloc(5000, 7)), { cbr: false, lame: false, encoder_delay: null });
  assert.deepEqual(mp3Kopf(Buffer.from('ID3\x03\x00\x00\x7f\x7f\x7f\x7f', 'latin1')), { cbr: false, lame: false, encoder_delay: null });
});

test('wavKopfErweitert: format tag 0xfffe is extensible, 1 is plain; other bytes are not', () => {
  const wav = (tag, vorher = Buffer.alloc(0)) => {
    const fmt = Buffer.alloc(24); fmt.write('fmt ', 0, 'latin1'); fmt.writeUInt32LE(16, 4); fmt.writeUInt16LE(tag, 8);
    return Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE', 'latin1'), vorher, fmt]);
  };
  assert.equal(wavKopfErweitert(wav(0xfffe)), true);
  assert.equal(wavKopfErweitert(wav(1)), false);
  const junk = Buffer.alloc(8 + 28); junk.write('JUNK', 0, 'latin1'); junk.writeUInt32LE(28, 4);
  assert.equal(wavKopfErweitert(wav(0xfffe, junk)), true, 'a chunk in front of fmt is stepped over');
  assert.equal(wavKopfErweitert(Buffer.from('not a wav file at all, really not')), false);
});

// ---- real probe on generated files (needs ffmpeg) ------------------------------------------------------------------------------

const FFMPEG = spawnSync('ffmpeg', ['-version']).status === 0;
const bau = (dir, name, args) => {
  const f = path.join(dir, name);
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', ...args, f], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  return f;
};

test('probe on ffmpeg-made files: each kind is recognised and the table decides', { skip: !FFMPEG && 'ffmpeg missing' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdj-formate-'));
  try {
    const faelle = [
      ['a.mp3', ['-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '128k'], { dateityp: 'mp3', codec: 'mp3', rate_hz: 44100 }, true],
      ['b.m4a', ['-ar', '48000', '-c:a', 'aac'], { dateityp: 'm4a', codec: 'aac', rate_hz: 48000 }, true],
      ['c.wav', ['-ar', '44100', '-c:a', 'pcm_s16le'], { dateityp: 'wav', codec: 'pcm_s16le', rate_hz: 44100, bits: 16, wav_extensible: false }, true],
      // ffmpeg writes 24-bit WAV with the extensible header, the form the table refuses until a device shows it plays
      ['c24.wav', ['-ar', '48000', '-c:a', 'pcm_s24le'], { dateityp: 'wav', codec: 'pcm_s24le', rate_hz: 48000, bits: 24, wav_extensible: true }, false],
      ['d.aiff', ['-ar', '48000', '-c:a', 'pcm_s24be'], { dateityp: 'aiff', codec: 'pcm_s24be', rate_hz: 48000, bits: 24 }, true],
      ['e.flac', ['-ar', '44100', '-c:a', 'flac'], { dateityp: 'flac', codec: 'flac', rate_hz: 44100 }, true],
      ['f.flac', ['-ar', '96000', '-c:a', 'flac'], { dateityp: 'flac', codec: 'flac', rate_hz: 96000 }, false],
      ['g.m4a', ['-ar', '44100', '-c:a', 'alac'], { dateityp: null, codec: 'alac' }, false],
      ['h.ogg', ['-ar', '44100', '-c:a', 'libvorbis'], { dateityp: null, codec: 'vorbis' }, false],
    ];
    for (const [name, args, erwartet, erlaubt] of faelle) {
      const f = bau(dir, name, args);
      if (f === null) continue;                                                   // an encoder this ffmpeg lacks is not a failure of the probe
      const r = await probe(f);
      for (const [k, v] of Object.entries(erwartet)) assert.equal(r[k], v, `${name}.${k}`);
      assert.equal(r.dauer_s, 2, `${name} duration`);
      assert.equal(entscheide(r).ok, erlaubt, `${name} ${JSON.stringify(entscheide(r))}`);
    }
    const mp3 = path.join(dir, 'a.mp3');
    if (fs.existsSync(mp3)) {
      const r = await probe(mp3);
      assert.ok(Math.abs(r.bitrate_kbps - 128) <= 8, String(r.bitrate_kbps));   // the average includes the info frame
      assert.equal(typeof r.cbr, 'boolean');
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('probe on a missing or empty file rejects with track_ohne_datei or format_nicht_unterstuetzt', async () => {
  await assert.rejects(() => probe('/nonexistent/x.mp3'), (e) => e.code === 'track_ohne_datei');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdj-formate-'));
  try {
    const f = path.join(dir, 'leer.mp3'); fs.writeFileSync(f, '');
    await assert.rejects(() => probe(f), (e) => e.code === 'format_nicht_unterstuetzt' || e.code === 'track_ohne_datei');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
