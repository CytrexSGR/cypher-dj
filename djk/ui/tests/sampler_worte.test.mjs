// Plan P3 task 3: the read side of word transcripts: store path, sha256 of a file, schema 1 check, words in the frames of a cut, loop words.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WorteUngueltig, leseLoopWorte, leseWorte, sha256Datei, woerterInFrames, worteDatei } from '../sampler/worte.ts';

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'smp-worte-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const SHA = 'ab12'.repeat(16);
const wort = (w, start, ende, zweifel = false) => ({ wort: w, start, ende, p: 0.9, db: -17, zweifel, region: 0 });
const doc = (woerter, sha = SHA) => ({ schema: 1, art: 'worte', quelle: { pfad: '/x/y.wav', sha256: sha, dauer_s: 5, sr: 48000 }, modell: 'large-v3', rechner: 'cuda/float16', sprache: 'en', sprache_p: 0.97,
  regel: {}, erstellt: '2026-12-01T12:00:00Z', sekunden: 1, woerter, regionen: [] });
const schreibe = (store, j, sha = SHA) => { fs.mkdirSync(path.join(store, 'worte'), { recursive: true }); fs.writeFileSync(worteDatei(sha, store), typeof j === 'string' ? j : JSON.stringify(j)); };

test('the store path is <sampler>/worte/<sha16>.json and the file is found by the full sha', (t) => {
  const store = tmp(t);
  assert.equal(worteDatei(SHA, store), path.join(store, 'worte', `${SHA.slice(0, 16)}.json`));
  assert.equal(leseWorte(SHA, store), null);
  schreibe(store, doc([wort('Listen', 0, 0.24)]));
  assert.equal(leseWorte(SHA, store).woerter[0].wort, 'Listen');
  assert.equal(leseWorte(SHA.slice(0, 16), store).woerter.length, 1);
  assert.equal(leseWorte('nicht-hex', store), null);
});

test('sha256Datei is the sha256 of the bytes, also for a file larger than one block', (t) => {
  const d = tmp(t), f = path.join(d, 'x.bin'), b = crypto.randomBytes((1 << 20) + 12345);
  fs.writeFileSync(f, b);
  assert.equal(sha256Datei(f), crypto.createHash('sha256').update(b).digest('hex'));
  assert.throws(() => sha256Datei(path.join(d, 'weg')));
});

test('leseWorte refuses a file that is not schema 1, a file name that does not match its sha, a bad word', (t) => {
  const store = tmp(t);
  const e = (j) => { schreibe(store, j); assert.throws(() => leseWorte(SHA, store), WorteUngueltig); };
  e('{ not json');
  e({ ...doc([]), schema: 2 });
  e({ ...doc([]), art: 'loop_worte' });
  e(doc([], 'ff'.repeat(32)));
  e({ ...doc([]), woerter: 'x' });
  e(doc([wort('a', 1, 0.5)]));
  e(doc([{ ...wort('a', 0, 1), zweifel: 'ja' }]));
  e(doc([{ ...wort('a', 0, 1), wort: 5 }]));
  schreibe(store, doc([wort('a', 0, 1)]));
  assert.equal(leseWorte(SHA, store).woerter.length, 1);
});

test('woerterInFrames: seconds to frames minus the trimmed start, only words that start inside the audio, in time order', () => {
  const t = doc([wort('late', 2.0, 2.5), wort('before', 0.05, 0.2), wort('a', 0.1, 0.3, true), wort('b', 0.5, 0.75), wort('beyond', 9, 9.5)]);
  const w = woerterInFrames(t, 4800, 96000);   // 0.1 s trimmed, 2 s of audio
  assert.deepEqual(w.map((x) => x.text), ['before', 'a', 'b', 'late'], 'a word that starts in the trimmed silence but reaches past it starts at frame 0');
  assert.deepEqual([w[0].von, w[0].bis], [0, 4800]);
  assert.deepEqual(w[1], { von: 0, bis: 9600, text: 'a', zweifel: true });
  assert.deepEqual([w[2].von, w[2].bis], [19200, 31200]);
  assert.deepEqual([w[3].von, w[3].bis], [91200, 96000], 'the end is cut at the end of the audio');
});

test('woerterInFrames: the first word stamped at 0.0 survives a trimmed leading silence, a word that ends inside the trimmed silence is dropped', () => {
  const t = doc([wort('Stay', 0, 0.4), wort('inside', 0.4, 0.98), wort('gone', 0, 0.03)]);
  const w = woerterInFrames(t, 1920, 96000);   // 40 ms trimmed
  assert.deepEqual(w.map((x) => [x.text, x.von]), [['Stay', 0], ['inside', 17280]]);
  assert.equal(w[0].bis, 17280);
});

test('leseLoopWorte: words in frames of loop.f32 move with the versatz rotation, a word cut in two is dropped, none without a file', (t) => {
  const d = tmp(t);
  assert.equal(leseLoopWorte(d, 1000, 0), null);
  const j = { schema: 1, art: 'loop_worte', quelle_sha256: SHA, woerter: [{ wort: 'a', von: 100, bis: 200, p: 0.9, zweifel: false }, { wort: 'b', von: 700, bis: 800, p: 0.5, zweifel: true }, { wort: 'c', von: 900, bis: 1000, p: 0.9, zweifel: false }] };
  fs.writeFileSync(path.join(d, 'worte.json'), JSON.stringify(j));
  assert.deepEqual(leseLoopWorte(d, 1000, 0).map((x) => [x.text, x.von, x.bis, x.zweifel]), [['a', 100, 200, false], ['b', 700, 800, true], ['c', 900, 1000, false]]);
  // grid later by 150 frames: frame 150 of the file becomes frame 0; "a" (100..200) is cut in two and dropped
  assert.deepEqual(leseLoopWorte(d, 1000, 150).map((x) => [x.text, x.von, x.bis]), [['b', 550, 650], ['c', 750, 850]]);
  // a negative versatz counts from the end
  assert.deepEqual(leseLoopWorte(d, 1000, -100).map((x) => [x.text, x.von]), [['c', 0], ['a', 200], ['b', 800]]);
  fs.writeFileSync(path.join(d, 'worte.json'), JSON.stringify({ ...j, art: 'worte' }));
  assert.throws(() => leseLoopWorte(d, 1000, 0), WorteUngueltig);
});
