// Loudness per window from the ebur128 frame log (project/loudness.ts: leseFrame, fensterWerte, messeLautheit with frames).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { leseFrame, fensterWerte, messeLautheit } from '../project/loudness.ts';
import { wavKopf } from '../project/recording.ts';

const STEREO = 't: 9.99998    TARGET:-23 LUFS    M: -18.9 S: -19.3     I: -19.2 LUFS       LRA:   0.3 LU  FTPK: -15.2 -15.4 dBFS  TPK:  -8.5  -8.6 dBFS';
const MONO = 't: 0.0999773  TARGET:-23 LUFS    M:-120.7 S:-120.7     I: -70.0 LUFS       LRA:   0.0 LU  FTPK: -18.1 dBFS  TPK: -18.1 dBFS';

test('leseFrame reads t, M and the larger channel peak; other lines give null', () => {
  assert.deepEqual(leseFrame(STEREO), { t: 9.99998, m: -18.9, tp: -15.2 });
  assert.deepEqual(leseFrame(MONO), { t: 0.0999773, m: null, tp: -18.1 }, 'M below -120 is no value; mono has one peak');
  assert.deepEqual(leseFrame('t: 1.0 TARGET:-23 LUFS    M: -inf S: -inf     I: -70.0 LUFS  LRA: 0.0 LU  FTPK: -inf -inf dBFS  TPK: -inf -inf dBFS'),
    { t: 1, m: null, tp: null });
  assert.equal(leseFrame('  Integrated loudness:\n    I:         -19.2 LUFS'), null);
  assert.equal(leseFrame('[Parsed_ebur128_0 @ 0x1] Summary:'), null);
});

// frames every 0.1 s from 0.1 s on, M from a function of t
const folge = (bis, m, tp = -3) => Array.from({ length: Math.round(bis * 10) }, (_, i) => ({ t: (i + 1) / 10, m: m((i + 1) / 10), tp: tp }));

test('fensterWerte: a steady level is the level of every window, the peak is the largest frame peak inside', () => {
  const f = folge(20, () => -20);
  f[55].tp = -1;                                         // t = 5.6
  assert.equal(fensterWerte(f, 0, 8).lufs_i.toFixed(3), '-20.000');
  assert.equal(fensterWerte(f, 8, 16).lufs_i.toFixed(3), '-20.000');
  assert.equal(fensterWerte(f, 0, 8).spitze_db, -1);
  assert.equal(fensterWerte(f, 8, 16).spitze_db, -3);
});

test('fensterWerte: windows see only their own blocks (a loud second half stays out of the first window)', () => {
  const f = folge(16, (t) => (t <= 8 ? -30 : -14));
  assert.equal(fensterWerte(f, 0, 8).lufs_i.toFixed(1), '-30.0');
  assert.equal(fensterWerte(f, 8, 16).lufs_i.toFixed(1), '-14.0');
});

test('fensterWerte: absolute gate -70 and relative gate -10 LU', () => {
  // first window: quiet part under -70 never counts
  const a = folge(8, (t) => (t <= 4 ? -75 : -20));
  assert.equal(fensterWerte(a, 0, 8).lufs_i.toFixed(1), '-20.0');
  // relative gate: -50 is 30 LU below -20, so it falls out; -25 stays in
  const b = folge(8, (t) => (t <= 2 ? -50 : t <= 4 ? -25 : -20));
  const erwartet = 10 * Math.log10((20 * 10 ** (-2.5) + 40 * 10 ** (-2.0)) / 60);     // blocks at -25 (20 of them) and -20 (40)
  const w = fensterWerte(b, 0, 8);
  assert.ok(Math.abs(w.lufs_i - erwartet) < 0.1, `${w.lufs_i} vs ${erwartet}`);
});

test('fensterWerte: silence or a window without blocks gives lufs_i null and -200 peak', () => {
  assert.deepEqual(fensterWerte(folge(8, () => null, null), 0, 8), { lufs_i: null, spitze_db: -200, blocks: 0 });
  assert.deepEqual(fensterWerte([], 0, 8), { lufs_i: null, spitze_db: -200, blocks: 0 });
  assert.equal(fensterWerte(folge(8, () => -80), 0, 8).lufs_i, null, 'all blocks under the absolute gate');
});

function zweiPegelWav(sek, amp1, amp2) {
  const frames = 48000 * sek, d = Buffer.alloc(frames * 8);
  for (let i = 0; i < frames; i++) {
    const v = (i < frames / 2 ? amp1 : amp2) * Math.sin(2 * Math.PI * 1000 * i / 48000);
    d.writeFloatLE(v, i * 8); d.writeFloatLE(v, i * 8 + 4);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-fenster-'));
  const datei = path.join(dir, 's.wav');
  fs.writeFileSync(datei, Buffer.concat([wavKopf(frames), d]));
  return { dir, datei };
}

test('messeLautheit with frames: the windows match ffmpeg, the whole file matches its summary, the answer keeps its shape', async (t) => {
  const { dir, datei } = zweiPegelWav(16, 0.25, 0.0625);                         // 8 s at -12 dBFS peak, 8 s at -24 dBFS (12 dB lower)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const frames = [];
  const l = await messeLautheit(datei, ['ffmpeg'], 120_000, { frames });
  assert.equal(l.loudness_fehler, undefined);
  assert.deepEqual(Object.keys(l).sort(), ['lra', 'lufs_i', 'true_peak_dbtp']);
  assert.ok(frames.length >= 150, `${frames.length} frames`);
  const ganz = fensterWerte(frames, 0, 16);
  assert.ok(Math.abs(ganz.lufs_i - l.lufs_i) < 0.2, `window ${ganz.lufs_i} vs summary ${l.lufs_i}`);
  const eins = fensterWerte(frames, 0, 8), zwei = fensterWerte(frames, 8, 16);
  assert.ok(Math.abs(eins.lufs_i - zwei.lufs_i - 12) < 0.3, `${eins.lufs_i} vs ${zwei.lufs_i}`);
  // the same window measured on its own by ffmpeg (-ss/-t)
  const allein = await messeLautheit(datei, ['ffmpeg'], 120_000, { von_s: 8, dauer_s: 8 });
  assert.ok(Math.abs(zwei.lufs_i - allein.lufs_i) < 0.2, `window ${zwei.lufs_i} vs ffmpeg ${allein.lufs_i}`);
  // a frame is 100 ms and its boundaries drift by a sample, so a peak is only attributed to a window to within one frame: look away from the edge
  assert.ok(Math.abs(fensterWerte(frames, 0, 7.8).spitze_db + 12) < 0.2 && Math.abs(fensterWerte(frames, 8.2, 16).spitze_db + 24) < 0.2,
    `${fensterWerte(frames, 0, 7.8).spitze_db} / ${fensterWerte(frames, 8.2, 16).spitze_db}`);
});
