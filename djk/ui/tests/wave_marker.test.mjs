// Wave Editor extended: marker detection (hits, pauses, words), slices from markers or a grid, stutter. Pure functions, no sound, no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MARKER_ARTEN, NOTENWERTE, findeMarker, notenFrames, scheibenAusMarkern, scheibenAusRaster, scheibenAusTakt, stotter } from '../wave/marker.ts';

const SR = 48000;
/** Stereo audio of `sek` seconds: a 220 Hz tone at `pegel` inside each [von, bis] second range, silence elsewhere. */
function burst(sek, bereiche, pegel = 0.5) {
  const f = new Float32Array(Math.round(sek * SR) * 2);
  for (const [von, bis] of bereiche) {
    for (let i = Math.round(von * SR); i < Math.round(bis * SR); i++) { const v = pegel * Math.sin(2 * Math.PI * 220 * i / SR); f[2 * i] = v; f[2 * i + 1] = v; }
  }
  return f;
}
const SPRACHE = [[0.2, 0.6], [0.8, 1.3], [1.5, 1.8], [2.0, 2.6]];
const WORTE = [['stay', 0.2, 0.6], ['inside', 0.8, 1.3], ['the', 1.5, 1.8], ['loop', 2.0, 2.6]]
  .map(([text, s, e]) => ({ text, von: Math.round(s * SR), bis: Math.round(e * SR), zweifel: false }));

test('pauses: the gaps of the audio with the threshold and the minimum length given', () => {
  const m = findeMarker(burst(3, SPRACHE), { arten: ['pause'], pause_ms: 100, schwelle_db: -40 });
  assert.ok(m.every((x) => x.art === 'pause' && x.bis > x.frame));
  const luecken = m.filter((x) => x.frame > 0.1 * SR && x.bis < 2.9 * SR).map((x) => [x.frame / SR, x.bis / SR]);
  assert.equal(luecken.length, 3, JSON.stringify(luecken));
  assert.ok(Math.abs(luecken[0][0] - 0.6) < 0.05 && Math.abs(luecken[0][1] - 0.8) < 0.05, JSON.stringify(luecken[0]));
  // a gap shorter than the minimum is no pause
  const lang = findeMarker(burst(3, SPRACHE), { arten: ['pause'], pause_ms: 300, schwelle_db: -40 });
  assert.ok(!lang.some((x) => x.frame > 0.1 * SR && x.bis < 2.9 * SR), 'a 200 ms gap must not pass a 300 ms minimum');
  // the threshold is relative to the loud part of the file: the same speech much quieter has the same gaps
  const leise = findeMarker(burst(3, SPRACHE, 0.01), { arten: ['pause'], pause_ms: 100, schwelle_db: -30 });
  assert.equal(leise.length, 3);
});

test('hits: sensitivity decides how many onsets are found', () => {
  const daten = burst(3, [[0.2, 0.5]], 0.5);
  for (const [von, bis] of [[1.0, 1.3]]) for (let i = Math.round(von * SR); i < Math.round(bis * SR); i++) { const v = 0.04 * Math.sin(2 * Math.PI * 220 * i / SR); daten[2 * i] = v; daten[2 * i + 1] = v; }
  const streng = findeMarker(daten, { arten: ['anschlag'], empfindlichkeit: 0.1 });
  const fein = findeMarker(daten, { arten: ['anschlag'], empfindlichkeit: 0.95 });
  assert.ok(streng.length >= 1, 'the loud onset is found even when strict');
  assert.ok(fein.length >= streng.length, `${fein.length} >= ${streng.length}`);
  assert.ok(Math.abs(streng[0].frame / SR - 0.2) < 0.03, String(streng[0].frame / SR));
  assert.ok(streng.every((x) => x.art === 'anschlag' && typeof x.staerke === 'number'));
});

test('words: one marker per word with its text, the first word starts a little before its start', () => {
  const m = findeMarker(burst(3, SPRACHE), { arten: ['wort'], worte: WORTE });
  assert.deepEqual(m.map((x) => x.text), ['stay', 'inside', 'the', 'loop']);
  assert.ok(m.every((x) => x.art === 'wort'));
  assert.ok(m[0].frame <= 0.2 * SR && m[0].frame > 0.15 * SR, String(m[0].frame));
  assert.ok(m.every((x, i) => i === 0 || x.frame > m[i - 1].frame));
});

test('words: a doubtful word is listed with zweifel and is not cut at', () => {
  const worte = WORTE.map((w, i) => (i === 2 ? { ...w, zweifel: true } : w));
  const m = findeMarker(burst(3, SPRACHE), { arten: ['wort'], worte });
  assert.deepEqual(m.filter((x) => x.zweifel).map((x) => x.text), ['the']);
  const s = scheibenAusMarkern(m, 3 * SR, 'wort');
  assert.ok(!s.some((x) => x.name === 'the'));
});

test('markers come sorted by frame and an unknown kind or a bad setting is refused', () => {
  const m = findeMarker(burst(3, SPRACHE), { arten: ['pause', 'anschlag', 'wort'], worte: WORTE });
  assert.ok(m.every((x, i) => i === 0 || x.frame >= m[i - 1].frame));
  assert.deepEqual(MARKER_ARTEN, ['wort', 'silbe', 'anschlag', 'pause', 'hand']);
  assert.throws(() => findeMarker(burst(1, []), { arten: ['quatsch'] }), /arten/);
  assert.throws(() => findeMarker(burst(1, []), { arten: ['pause'], schwelle_db: 3 }), /schwelle_db/);
  assert.throws(() => findeMarker(burst(1, []), { arten: ['pause'], pause_ms: 5 }), /pause_ms/);
});

test('slices from word markers are named after the words, the last one runs to the end', () => {
  const m = findeMarker(burst(3, SPRACHE), { arten: ['wort'], worte: WORTE });
  const s = scheibenAusMarkern(m, 3 * SR, 'wort');
  assert.deepEqual(s.map((x) => x.name), ['stay', 'inside', 'the', 'loop']);
  assert.equal(s[3].bis, 3 * SR);
  assert.ok(s.every((x, i) => i === 0 || x.von === s[i - 1].bis));
});

test('slices from pauses are the sound between the gaps, unnamed', () => {
  const m = findeMarker(burst(3, SPRACHE), { arten: ['pause'], pause_ms: 100, schwelle_db: -40 });
  const s = scheibenAusMarkern(m, 3 * SR, 'pause');
  assert.ok(s.length >= 4, String(s.length));
  assert.ok(s.every((x) => x.name === undefined));
  assert.ok(s.every((x, i) => i === 0 || x.von >= s[i - 1].bis));
});

test('slices from hand markers cut at the marker; too many slices are refused', () => {
  const s = scheibenAusMarkern([{ art: 'hand', frame: 1000 }, { art: 'hand', frame: 9000, text: 'mid' }], 20000, 'hand');
  assert.deepEqual(s, [{ von: 1000, bis: 9000 }, { von: 9000, bis: 20000, name: 'mid' }]);
  const viele = Array.from({ length: 93 }, (_, i) => ({ art: 'hand', frame: 1000 + i * 1000 }));
  assert.throws(() => scheibenAusMarkern(viele, 200000, 'hand'), (e) => e.code === 'zu_viele_scheiben' || /zu_viele_scheiben|at most 92/.test(String(e.message)));
});

test('grid slices: equal parts, or one note value at a tempo', () => {
  const r = scheibenAusRaster(8000, 4);
  assert.deepEqual(r, [{ von: 0, bis: 2000 }, { von: 2000, bis: 4000 }, { von: 4000, bis: 6000 }, { von: 6000, bis: 8000 }]);
  assert.equal(notenFrames(120, '1/16'), 6000);
  const t = scheibenAusTakt(SR, 120, '1/16');
  assert.equal(t.length, 8);
  assert.deepEqual(t[1], { von: 6000, bis: 12000 });
  assert.throws(() => scheibenAusRaster(8000, 0), /raster/);
});

test('stutter: n repeats of one note length with a level ramp, every repeat ends with a short fade', () => {
  const scheibe = new Float32Array(2 * 24000).fill(0.5);          // half a second of constant level
  const out = stotter(scheibe, { wiederholungen: 4, notenwert: '1/16', tempo: 120, rampeDb: -12 });
  const nl = notenFrames(120, '1/16');
  assert.equal(out.length, 2 * 4 * nl);
  const pegel = (k) => Math.abs(out[2 * (k * nl + Math.floor(nl / 2))]);
  assert.ok(Math.abs(pegel(0) - 0.5) < 1e-3, String(pegel(0)));
  assert.ok(Math.abs(20 * Math.log10(pegel(3) / pegel(0)) + 12) < 0.3, String(20 * Math.log10(pegel(3) / pegel(0))));
  assert.ok(Math.abs(out[2 * (nl - 1)]) < 0.05, 'the repeat ends faded, no click');
  assert.equal(NOTENWERTE['1/16'], 0.25);
  assert.throws(() => stotter(scheibe, { wiederholungen: 1, notenwert: '1/16', tempo: 120 }), /wiederholungen/);
  assert.throws(() => stotter(scheibe, { wiederholungen: 4, notenwert: '1/7', tempo: 120 }), /notenwert/);
});

test('stutter: a slice shorter than the note is repeated as it is, padded with silence to the grid', () => {
  const kurz = new Float32Array(2 * 1000).fill(0.5);
  const out = stotter(kurz, { wiederholungen: 2, notenwert: '1/16', tempo: 120 });
  const nl = notenFrames(120, '1/16');
  assert.equal(out.length, 2 * 2 * nl);
  assert.equal(out[2 * (nl - 10)], 0);
});

test('slices by syllable cut at the words AND at the syllable splits, like the sampler', () => {
  const f = new Float32Array(4 * SR * 2);
  const ton = (von, bis, p) => { for (let i = Math.round(von * SR); i < Math.round(bis * SR); i++) { const v = p * Math.sin(2 * Math.PI * 220 * i / SR); f[2 * i] = v; f[2 * i + 1] = v; } };
  ton(0.2, 0.6, 0.5); ton(0.8, 1.15, 0.5); ton(1.15, 1.25, 0.03); ton(1.25, 1.7, 0.5); ton(2.0, 2.5, 0.5);
  const W = [['one', 0.2, 0.6], ['banana', 0.8, 1.7], ['two', 2.0, 2.5]].map(([text, s, e]) => ({ text, von: Math.round(s * SR), bis: Math.round(e * SR), zweifel: false }));
  const m = findeMarker(f, { arten: ['wort', 'silbe'], worte: W, einheit: 'silbe' });
  const s = scheibenAusMarkern(m, 4 * SR, 'silbe');
  assert.equal(s.length, 4, JSON.stringify(s));
  assert.deepEqual(s.map((x) => x.name), ['one', 'banana', undefined, 'two']);
  assert.ok(s[0].von < 0.3 * SR && s[3].von > 1.9 * SR && s[3].bis === 4 * SR);
  assert.ok(s[2].von > 1.1 * SR && s[2].von < 1.3 * SR, 'the syllable split of banana is a cut point');
});
