import test from 'node:test';
import assert from 'node:assert/strict';
import { PROFIL_VORGABE } from '../profile.ts';
import { encoderArgumente, filterKette, starteEncoder, ffmpegDa } from '../encoder.ts';
import { sinus, rmsDb, spitzeDb, anteilBei, astatsSpitze } from './support/pcm.mjs';

const profil = (o = {}) => ({ ...PROFIL_VORGABE, ...o });
const FORMATE = ['mp3', 'aac', 'opus'];
const alle = () => {
  const aus = [];
  for (const format of FORMATE) {
    for (const rate of format === 'opus' ? [48000] : [48000, 44100]) {
      for (const gain_db of [-12, 0, 6]) for (const decke_db of [-6, -1, 0]) aus.push(profil({ format, rate, gain_db, decke_db, kbit: 128 }));
    }
  }
  return aus;
};
const nach = (args, flag) => args[args.indexOf(flag) + 1];

// Asked before the first test: with --test-force-exit node ends a file as soon as the tests registered so far have finished, and an await further
// down lost the seven tests behind it (CI run 891 reported 8 of 15 and stayed green).
const ffmpegVorhanden = await ffmpegDa();
const echt = { skip: ffmpegVorhanden ? false : 'ffmpeg is not available (ffmpegDa() is false)' };

test('the input part reads raw float32 stereo at 48 kHz from stdin', () => {
  const a = encoderArgumente(profil());
  const i = a.indexOf('-i');
  assert.deepEqual(a.slice(i - 6, i + 2), ['-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', 'pipe:0']);
  assert.ok(a.includes('-hide_banner'));
  assert.equal(nach(a, '-loglevel'), 'error');
  assert.equal(nach(a, '-flush_packets'), '1');
  assert.equal(a[a.length - 1], 'pipe:1');
});

test('the filter chain is gain then limiter at the linear ceiling with level=0', () => {
  assert.equal(filterKette(profil()), 'volume=0dB,alimiter=limit=0.8913:level=0');
  assert.equal(filterKette(profil({ gain_db: -3.5, decke_db: -6 })), 'volume=-3.5dB,alimiter=limit=0.5012:level=0');
  assert.equal(filterKette(profil({ gain_db: 6, decke_db: 0 })), 'volume=6dB,alimiter=limit=1.0000:level=0');
  assert.equal(nach(encoderArgumente(profil()), '-af'), filterKette(profil()));
});

test('44.1 kHz adds a resampler in front of the limiter, so the ceiling holds at what the codec gets; 48 kHz adds none', () => {
  assert.ok(!filterKette(profil()).includes('aresample'));
  const k = filterKette(profil({ rate: 44100 }));
  assert.equal(k, 'aresample=44100,volume=0dB,alimiter=limit=0.8913:level=0');
  assert.ok(k.indexOf('aresample') < k.indexOf('alimiter'));
});

test('guard: no chain of any format, rate, gain or ceiling lacks level=0 after the alimiter', () => {
  for (const p of alle()) {
    const a = encoderArgumente(p);
    const kette = nach(a, '-af');
    assert.match(kette, /alimiter=limit=[0-9.]+:level=0(,|$)/, `${JSON.stringify(p)}: ${kette}`);
    assert.ok(!/level=1/.test(kette));
  }
});

test('codec lines per format', () => {
  const m = encoderArgumente(profil({ kbit: 160 }));
  assert.equal(nach(m, '-c:a'), 'libmp3lame');
  assert.equal(nach(m, '-b:a'), '160k');
  assert.equal(nach(m, '-write_xing'), '0');
  assert.equal(nach(m, '-id3v2_version'), '0');
  assert.equal(m[m.lastIndexOf('-f') + 1], 'mp3');
  const a = encoderArgumente(profil({ format: 'aac', kbit: 96 }));
  assert.equal(nach(a, '-c:a'), 'aac');
  assert.equal(nach(a, '-b:a'), '96k');
  assert.equal(a[a.lastIndexOf('-f') + 1], 'adts');
  assert.ok(!a.includes('-write_xing'));
  const o = encoderArgumente(profil({ format: 'opus', kbit: 128 }));
  assert.equal(nach(o, '-c:a'), 'libopus');
  assert.equal(nach(o, '-b:a'), '128k');
  assert.equal(o[o.lastIndexOf('-f') + 1], 'ogg');
  assert.ok(!o.includes('-write_xing'));
});

test('the output sample rate follows the profile and the output is stereo', () => {
  for (const [rate, erwartet] of [[48000, '48000'], [44100, '44100']]) {
    const a = encoderArgumente(profil({ rate }));
    const ausgabe = a.slice(a.indexOf('-c:a'));
    assert.equal(ausgabe[ausgabe.indexOf('-ar') + 1], erwartet);
    assert.equal(ausgabe[ausgabe.indexOf('-ac') + 1], '2');
  }
});

test('a static title goes in as metadata for opus only (other formats carry titles in-band)', () => {
  const o = encoderArgumente(profil({ format: 'opus' }), 'Vorspiel & Nachspiel = 100%');
  assert.equal(nach(o, '-metadata'), 'title=Vorspiel & Nachspiel = 100%');
  assert.ok(!encoderArgumente(profil({ format: 'opus' })).includes('-metadata'));
  assert.ok(!encoderArgumente(profil(), 'x').includes('-metadata'));
  assert.ok(!encoderArgumente(profil({ format: 'aac' }), 'x').includes('-metadata'));
});

test('no argument carries a secret from a secret list, and no argument looks like a credential', () => {
  const geheim = ['hunter2-quelle', 'hunter2-admin'];
  for (const p of alle()) {
    for (const arg of encoderArgumente(p, 'A title')) {
      assert.ok(!geheim.some((g) => arg.includes(g)));
      assert.ok(!/passw|secret|:\/\/[^/]*:[^/]*@/i.test(arg), arg);
    }
  }
});

test('ffmpegDa answers false for a program that does not exist', async () => {
  assert.equal(await ffmpegDa('/nonexistent/ffmpeg-nicht-da'), false);
});

/** Run a profile over a buffer and collect everything the encoder wrote. */
async function kodiere(p, pcm, opt) {
  const e = starteEncoder(p, opt);
  const teile = [];
  e.ausgang.on('data', (d) => teile.push(d));
  e.eingang.end(pcm);
  const ende = await e.ende;
  return { bytes: Buffer.concat(teile), ende };
}

async function dekodiere(bytes, endung) {
  const { spawn } = await import('node:child_process');
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', endung, '-i', 'pipe:0', '-f', 'f32le', '-ar', '48000', '-ac', '2', 'pipe:1']);
    const teile = [];
    p.stdout.on('data', (d) => teile.push(d));
    p.stdin.on('error', () => {});
    p.on('error', reject);
    p.on('close', () => resolve(Buffer.concat(teile)));
    p.stdin.end(bytes);
  });
}

test('each format produces its own container bytes from real PCM', echt, async () => {
  const pcm = sinus({ hz: 1000, dbfs: -12, sekunden: 1 });
  const m = await kodiere(profil({ kbit: 128 }), pcm);
  assert.equal(m.ende.code, 0, m.ende.letzteZeile);
  assert.ok(m.bytes.length > 8000, `mp3 bytes ${m.bytes.length}`);
  assert.ok(m.bytes[0] === 0xff && (m.bytes[1] & 0xe0) === 0xe0, 'mp3 starts with a frame sync, no ID3 header');
  const a = await kodiere(profil({ format: 'aac', kbit: 128 }), pcm);
  assert.equal(a.ende.code, 0, a.ende.letzteZeile);
  assert.ok(a.bytes[0] === 0xff && (a.bytes[1] & 0xf0) === 0xf0, 'adts sync word');
  const o = await kodiere(profil({ format: 'opus', kbit: 96 }), pcm, { titel: 'Static title' });
  assert.equal(o.ende.code, 0, o.ende.letzteZeile);
  assert.equal(o.bytes.subarray(0, 4).toString('latin1'), 'OggS');
  assert.ok(o.bytes.includes(Buffer.from('Static title')), 'the opus tags carry the static title');
});

test('a -12 dBFS sine encoded to MP3 and decoded keeps its RMS within 1 dB and its tone', echt, async () => {
  const pcm = sinus({ hz: 1000, dbfs: -12, sekunden: 3 });
  const { bytes, ende } = await kodiere(profil(), pcm);
  assert.equal(ende.code, 0, ende.letzteZeile);
  const raus = await dekodiere(bytes, 'mp3');
  assert.ok(raus.length > 48000 * 8 * 2, `decoded ${raus.length} bytes`);
  // Skip the codec's start and end, compare the middle second.
  const mitte = raus.subarray(48000 * 8, 48000 * 8 * 2);
  assert.ok(Math.abs(rmsDb(mitte) - rmsDb(pcm)) <= 1, `rms ${rmsDb(mitte)} vs ${rmsDb(pcm)}`);
  assert.ok(anteilBei(mitte, 1000) > 0.95, `1 kHz share ${anteilBei(mitte, 1000)}`);
});

test('a +6 dBFS sine through the MP3 chain peaks at the ceiling at most, measured before the codec', echt, async () => {
  const heiss = sinus({ hz: 1000, dbfs: 6, sekunden: 2 });
  assert.ok(spitzeDb(heiss) > 5.9);
  const spitze = await astatsSpitze(heiss, filterKette(profil()));
  assert.ok(spitze <= -1 + 0.1, `peak ${spitze} dBFS`);
  // The same signal without level=0 would be lifted back toward 0 dBFS: this probe can tell the two apart.
  const ohne = await astatsSpitze(heiss, 'volume=0dB,alimiter=limit=0.8913:level=1');
  assert.ok(ohne > -0.5, `level=1 peak ${ohne} dBFS`);
});

test('the ceiling holds for 44.1 kHz and for a gain boost', echt, async () => {
  const heiss = sinus({ hz: 440, dbfs: -2, sekunden: 2 });
  for (const p of [profil({ rate: 44100 }), profil({ gain_db: 6, decke_db: -3 })]) {
    const spitze = await astatsSpitze(heiss, filterKette(p));
    assert.ok(spitze <= p.decke_db + 0.1, `${JSON.stringify(p)} peak ${spitze}`);
  }
});

test('a missing ffmpeg ends the encoder with a null code and a line, it does not throw', async () => {
  const e = starteEncoder(profil(), { ffmpeg: '/nonexistent/ffmpeg-nicht-da' });
  e.eingang.end(Buffer.alloc(16));
  const ende = await e.ende;
  assert.equal(ende.code, null);
  assert.ok(ende.letzteZeile.length > 0);
});

test('stopp ends a running encoder and is safe to call twice', echt, async () => {
  const e = starteEncoder(profil());
  e.ausgang.resume();
  e.eingang.write(sinus({ hz: 1000, dbfs: -12, sekunden: 0.2 }));
  e.stopp();
  e.stopp();
  const ende = await e.ende;
  assert.ok(ende.code === null || typeof ende.code === 'number');
});
