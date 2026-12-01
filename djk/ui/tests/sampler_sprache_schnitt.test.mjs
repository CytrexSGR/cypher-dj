// Plan P3 task 3: the cut methods `pause` and `wort` (and `einheit: silbe`) on synthetic speech with known pauses and word starts. Pure audio, no files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SCHNITT_METHODEN, SchnittFehler } from '../sampler/schnitt.ts';
import { findePausen, wortGrenzen } from '../sampler/sprache_schnitt.ts';
import { ms, sprache, sechsWoerter, vieleWoerter } from './support/sprache_audio.mjs';

const roh = (a) => ({ frames: a.frames, beats: 8, daten: a.daten });
const woerterVon = (a, j = [], zweifel = []) => a.onsets.map((von, i) => ({ von: von + ms(j[i] ?? 0), bis: a.enden[i] + ms(j[i] ?? 0), text: `w${i}`, zweifel: zweifel.includes(i) }));
const nah = (x, soll, tol, was) => assert.ok(Math.abs(x - soll) <= tol, `${was}: ${x} is ${x - soll} frames from ${soll} (allowed ${tol})`);

test('pause: bounds 20 ms before each word after a gap of 120 ms or more, none in the 60 ms gap or at the click', () => {
  const a = sechsWoerter();
  const m = SCHNITT_METHODEN.pause(roh(a), {});
  const soll = [1, 2, 3, 5].map((i) => a.onsets[i] - ms(20));
  assert.equal(m.grenzen.length, 6, JSON.stringify(m.grenzen));
  assert.deepEqual([m.grenzen[0], m.grenzen[5]], [0, a.frames]);
  soll.forEach((s, k) => nah(m.grenzen[k + 1], s, 240, `bound ${k + 1}`));
  assert.ok(!m.grenzen.some((g) => g > a.enden[3] && g < a.onsets[4]), '60 ms gap must not be cut');
  assert.ok(!m.grenzen.some((g) => Math.abs(g - a.klick) < ms(60)), 'the click must not cut');
  assert.deepEqual([m.pause_ms, m.schwelle_db], [120, -30]);
  assert.equal(m.guete.length, 5);
  assert.ok(Array.isArray(m.treffer));
});

test('pause: pause_ms 50 cuts the 60 ms gap as well; pause_ms 200 only the gaps of 250 ms and more', () => {
  const a = sechsWoerter();
  const kurz = SCHNITT_METHODEN.pause(roh(a), { pause_ms: 50 });
  assert.equal(kurz.grenzen.length, 7, JSON.stringify(kurz.grenzen));
  nah(kurz.grenzen[4], a.onsets[4] - ms(20), 240, 'bound in the 60 ms gap');
  assert.equal(kurz.pause_ms, 50);
  const lang = SCHNITT_METHODEN.pause(roh(a), { pause_ms: 200 });
  assert.equal(lang.grenzen.length, 4, JSON.stringify(lang.grenzen));
  [1, 5].forEach((i, k) => nah(lang.grenzen[k + 1], a.onsets[i] - ms(20), 240, `bound ${i}`));
});

test('pause: 70 gaps give 63 bounds, the longest gaps', () => {
  const a = vieleWoerter();
  const innen = findePausen(a.daten, a.frames, 120, -30);
  assert.equal(innen.length, 63);
  // gap i (130 + 4 i ms) lies before word i + 1; the seven shortest gaps (words 1..7) are the ones left out
  innen.forEach((g, k) => nah(g, a.onsets[k + 8] - ms(20), 240, `bound ${k}`));
  const m = SCHNITT_METHODEN.pause(roh(a), {});
  assert.equal(m.grenzen.length, 65);
});

test('pause: audio without a pause is refused keine_pausen, bad options argument_ungueltig', () => {
  const a = sprache({ woerter: [{ ms: 3000, huelle: 'konstant' }], luecken: [] });
  assert.throws(() => SCHNITT_METHODEN.pause(roh(a), {}), (e) => e instanceof SchnittFehler && e.code === 422 && e.grund === 'keine_pausen' && /pause/.test(e.text));
  const s = sechsWoerter();
  for (const opt of [{ pause_ms: 29 }, { pause_ms: 1001 }, { pause_ms: 'x' }, { schwelle_db: -5 }, { schwelle_db: -61 }, { schwelle_db: null }]) {
    assert.throws(() => SCHNITT_METHODEN.pause(roh(s), opt), (e) => e instanceof SchnittFehler && e.code === 400 && e.grund === 'argument_ungueltig', JSON.stringify(opt));
  }
  // a looser level (-6 dB below the loud parts) hears less: the quiet word edges are silence, but the gaps stay gaps
  assert.ok(SCHNITT_METHODEN.pause(roh(s), { schwelle_db: -6 }).grenzen.length >= 5);
});

test('wort: with a transcript jittered by +-30 ms the bounds land in the true gaps; zweifel words are ignored', () => {
  const a = sechsWoerter();
  const jitter = [30, -30, 25, -20, 30, -30];
  const m = SCHNITT_METHODEN.wort({ ...roh(a), worte: woerterVon(a, jitter) }, {});
  assert.equal(m.grenzen.length, 7, JSON.stringify(m.grenzen));
  for (let i = 1; i < 6; i++) {
    const g = m.grenzen[i];
    assert.ok(g >= a.enden[i - 1] - 240 && g <= a.onsets[i] + 240, `bound ${i} at ${g} is outside the gap ${a.enden[i - 1]}..${a.onsets[i]}`);
  }
  assert.deepEqual(m.scheiben_text, ['w0', 'w1', 'w2', 'w3', 'w4', 'w5']);
  assert.equal(m.einheit, 'wort');
  assert.equal(m.guete.length, 6);
  // word 2 is in doubt: no bound at its start, its audio belongs to the slice of word 1
  const z = SCHNITT_METHODEN.wort({ ...roh(a), worte: woerterVon(a, jitter, [2]) }, {});
  assert.equal(z.grenzen.length, 6, JSON.stringify(z.grenzen));
  assert.ok(!z.grenzen.some((g) => g > a.enden[1] && g < a.onsets[2] + ms(100) && Math.abs(g - a.onsets[2]) < ms(60)));
  assert.deepEqual(z.scheiben_text, ['w0', 'w1', 'w3', 'w4', 'w5']);
});

test('wort: more than 63 bounds merge at the smallest gaps', () => {
  const a = vieleWoerter();
  const g = wortGrenzen(a.daten, a.frames, woerterVon(a), 'wort');
  assert.equal(g.grenzen.length, 63);
  g.grenzen.forEach((f, k) => assert.ok(f >= a.enden[k + 7] - 240 && f <= a.onsets[k + 8] + 240, `bound ${k} at ${f} is outside the gap before word ${k + 8}`));
  assert.equal(g.scheibenText.length, 64);
  assert.equal(g.scheibenText[0], 'w0 w1 w2 w3 w4 w5 w6 w7');
});

test('wort: refused keine_worte without words, with only doubtful words; bad einheit argument_ungueltig', () => {
  const a = sechsWoerter();
  const e = (f) => assert.throws(f, (x) => x instanceof SchnittFehler && x.code === 422 && x.grund === 'keine_worte' && /vox transkript/.test(x.text));
  e(() => SCHNITT_METHODEN.wort(roh(a), {}));
  e(() => SCHNITT_METHODEN.wort({ ...roh(a), worte: [] }, {}));
  e(() => SCHNITT_METHODEN.wort({ ...roh(a), worte: woerterVon(a, [], [0, 1, 2, 3, 4, 5]) }, {}));
  assert.throws(() => SCHNITT_METHODEN.wort({ ...roh(a), worte: woerterVon(a) }, { einheit: 'satz' }), (x) => x.code === 400 && x.grund === 'argument_ungueltig');
});

test('silbe: a 500 ms word with a 9 dB dip is split there, a steady 500 ms tone is not, and words with a noisy envelope are not', () => {
  const a = sprache({ woerter: [{ ms: 500, huelle: 'konstant' }, { ms: 500, huelle: 'konstant', tal: { bei: 250, breite: 100, db: 9 } }], luecken: [300], vorn: 200, hinten: 200 });
  const w = woerterVon(a);
  const wort = SCHNITT_METHODEN.wort({ ...roh(a), worte: w }, { einheit: 'wort' });
  assert.equal(wort.grenzen.length, 3, JSON.stringify(wort.grenzen));
  const silbe = SCHNITT_METHODEN.wort({ ...roh(a), worte: w }, { einheit: 'silbe' });
  assert.equal(silbe.grenzen.length, 4, JSON.stringify(silbe.grenzen));
  nah(silbe.grenzen[2], a.onsets[1] + ms(250), ms(15), 'split at the dip');
  assert.deepEqual(silbe.scheiben_text, ['w0', 'w1', '-']);
  assert.equal(silbe.einheit, 'silbe');
  // the six words of the pause test hold words over 300 ms with a noisy envelope (4 dB at most): no split
  const s = sechsWoerter();
  assert.deepEqual(SCHNITT_METHODEN.wort({ ...roh(s), worte: woerterVon(s) }, { einheit: 'silbe' }).grenzen,
    SCHNITT_METHODEN.wort({ ...roh(s), worte: woerterVon(s) }, { einheit: 'wort' }).grenzen);
});

test('silbe: words that split into syllables still give at most 63 bounds, the word bounds first', () => {
  const n = 70;
  const a = sprache({ woerter: Array.from({ length: n }, () => ({ ms: 900, huelle: 'konstant', tal: { bei: 450, breite: 100, db: 9 } })), luecken: Array.from({ length: n - 1 }, () => 200), vorn: 200, hinten: 200 });
  const w = woerterVon(a);
  const wort = wortGrenzen(a.daten, a.frames, w, 'wort');
  const silbe = wortGrenzen(a.daten, a.frames, w, 'silbe');
  assert.equal(wort.grenzen.length, 63);
  assert.equal(silbe.grenzen.length, 63, `${silbe.grenzen.length} bounds`);
  assert.equal(silbe.scheibenText.length, 64);
  assert.ok(silbe.grenzen.every((g, i) => i === 0 || g > silbe.grenzen[i - 1]));
  // the 63 word bounds all stay; no syllable split displaces one
  assert.deepEqual(silbe.grenzen, wort.grenzen);
  const m = SCHNITT_METHODEN.wort({ ...roh(a), worte: w }, { einheit: 'silbe' });
  assert.equal(m.grenzen.length, 65);
  // below the cap the splits are kept
  const b = sprache({ woerter: Array.from({ length: 20 }, () => ({ ms: 900, huelle: 'konstant', tal: { bei: 450, breite: 100, db: 9 } })), luecken: Array.from({ length: 19 }, () => 200), vorn: 200, hinten: 200 });
  assert.equal(wortGrenzen(b.daten, b.frames, woerterVon(b), 'silbe').grenzen.length, 19 + 20);
});
