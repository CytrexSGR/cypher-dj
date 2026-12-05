// Pure mapping of stored sections onto a loaded deck: frames, deck beats, merged names, suggested cues (track structure task 3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { abschnittSicht, vorschlaege, lageAbschnitt, FARBE } from '../abschnitte.ts';

const FPB = 22500;                       // 128 bpm at 48 kHz
const e = (name, von, bis, extra = {}) => ({ name, von_s: von * 60 / 128, bis_s: bis * 60 / 128, von_viertel: von, bis_viertel: bis, ...extra });
// intro, voll, 4-bar break, voll, 8-bar break, drop, 8-bar break, drop, outro; quarters in beats
const TRACK = [e('intro', 0, 32), e('voll', 32, 96), e('break', 96, 112), e('voll', 112, 176), e('break', 176, 208), e('drop', 208, 272),
  e('break', 272, 304), e('drop', 304, 368), e('outro', 368, 400)];
const K = { esf: 1000, fpb: FPB, v: 0, eins: 0 };

test('abschnittSicht: frames, deck beats, bars; adjacent equal names merge; nothing is dropped', () => {
  const s = abschnittSicht([...TRACK.slice(0, 1), e('voll', 32, 64), e('voll', 64, 96), ...TRACK.slice(2)], K);   // two neighbours of one name read as one
  assert.deepEqual(s.map((x) => x.name), ['intro', 'voll', 'break', 'voll', 'break', 'drop', 'break', 'drop', 'outro']);
  assert.equal(s[0].von_frame, 1000);
  assert.equal(s[0].bis_frame, 1000 + 32 * FPB);
  assert.equal(s[0].von_quell_beat, 0);
  assert.equal(s[0].bis_quell_beat, 32);
  assert.equal(s[0].takte, 8);
  assert.equal(s[1].takt, 9);
  assert.equal(s[5].farbe, FARBE.drop);
  assert.ok(!('farbe' in s[1]), 'voll draws no band');
  assert.equal(s[0].grad, 'erkannt');
});

test('abschnittSicht: the grid offset moves deck beats and takt, never the frames', () => {
  const v = FPB * 1.5;
  const a = abschnittSicht(TRACK, K), b = abschnittSicht(TRACK, { ...K, v });
  assert.equal(b[1].von_frame, a[1].von_frame);
  assert.equal(b[1].von_quell_beat, 30.5);
  assert.equal(b[0].von_quell_beat, -1.5);
});

test('abschnittSicht: unbekannt and voll have no colour; the lowest grade of a merged run shows; an empty list gives an empty list', () => {
  const s = abschnittSicht([e('unbekannt', 0, 32), e('intro', 32, 48, { grad: 'justiert' }), e('intro', 48, 64, { grad: 'erkannt' })], K);
  assert.equal(s[0].farbe, undefined);
  assert.ok(!('farbe' in s[0]));
  assert.ok(!('farbe' in abschnittSicht([e('voll', 0, 32)], K)[0]));
  assert.equal(s[1].grad, 'erkannt');
  assert.deepEqual(abschnittSicht([], K), []);
});

test('abschnittSicht: aufbau takes the build colour', () => {
  assert.equal(abschnittSicht([e('aufbau', 0, 32)], K)[0].farbe, FARBE.aufbau);
  assert.equal(FARBE.aufbau, '#e0a33e');
});

test('vorschlaege: order of importance, the 4-bar break is left out, the mix-in is the first full run when it is not the first section', () => {
  const v = vorschlaege(TRACK, K, {});
  assert.deepEqual(v.map((x) => x.name), ['mix in', 'drop', 'outro', 'break', 'break', 'drop']);
  assert.deepEqual(v.map((x) => x.rang), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(v.map((x) => x.quell_beat), [32, 208, 368, 176, 272, 304]);
  assert.equal(v[0].farbe, FARBE['mix in']);
  assert.equal(v[1].farbe, FARBE.drop);
  assert.equal(v[2].farbe, FARBE.outro);
  assert.equal(v[4].farbe, FARBE.break);
  assert.equal(v[0].frame, 1000 + 32 * FPB);
  assert.equal(v[0].takt, 9);
  assert.ok(v.every((x) => x.da === false));
  const ohne = vorschlaege(TRACK.slice(1), K, {});   // the track starts with the full run: bar 1 is where a load parks, no mix in
  assert.deepEqual(ohne.map((x) => x.name), ['drop', 'outro', 'break', 'break', 'drop']);
  const ohne2 = vorschlaege([e('intro', 0, 32), e('drop', 32, 96)], K, {});   // the first full run is a drop: its own cue is enough
  assert.deepEqual(ohne2.map((x) => x.name), ['drop']);
  assert.deepEqual(vorschlaege([e('intro', 0, 32), e('voll', 32, 96), e('outro', 96, 128)], K, {}).map((x) => [x.name, x.quell_beat]), [['mix in', 32], ['outro', 96]]);
  assert.deepEqual(vorschlaege([e('voll', 0, 96)], K, {}), [], 'a track of one full run suggests nothing');
});

test('vorschlaege: deck beat is round(q - v / fpb) with v = 1.5 beats plus 3 ms; takt follows the deck beat', () => {
  const v = FPB * 1.5 + 144;   // 3 ms = 144 frames
  const r = vorschlaege(TRACK, { ...K, v, eins: 2 }, {});
  assert.deepEqual(r.map((x) => x.quell_beat), [32, 208, 368, 176, 272, 304].map((q) => Math.round(q - v / FPB)));
  assert.equal(r[1].quell_beat, 206);
  assert.equal(r[1].takt, Math.floor((206 - 2) / 4) + 1);
  assert.equal(r[1].frame, 1000 + 208 * FPB);
});

test('vorschlaege: da is true within 1 beat of a set cue and false at 1.01', () => {
  const nah = vorschlaege(TRACK, K, { 1: { quell_beat: 209, art: 'shot' } });
  assert.equal(nah.find((x) => x.name === 'drop' && x.quell_beat === 208).da, true);
  const fern = vorschlaege(TRACK, K, { 1: { quell_beat: 209.01, art: 'shot' } });
  assert.equal(fern.find((x) => x.name === 'drop' && x.quell_beat === 208).da, false);
  const kaputt = vorschlaege(TRACK, K, { 1: { art: 'shot' }, 2: null });
  assert.ok(kaputt.every((x) => x.da === false));
});

test('vorschlaege: an unbekannt section gives no suggestion; nothing in, nothing out', () => {
  assert.deepEqual(vorschlaege([e('unbekannt', 0, 64)], K, {}), []);
  assert.deepEqual(vorschlaege([], K, {}), []);
  const mitU = vorschlaege([e('intro', 0, 32), e('voll', 32, 96), e('unbekannt', 96, 128), e('drop', 128, 192)], K, {});
  assert.deepEqual(mitU.map((x) => x.name), ['mix in', 'drop']);
});

test('vorschlaege: an aufbau section is not suggested (the rule names mix in, drops, breaks, outro)', () => {
  const r = vorschlaege([e('intro', 0, 32), e('aufbau', 32, 64), e('drop', 64, 128)], K, {});
  assert.deepEqual(r.map((x) => x.name), ['drop']);
});

// --- task 7: lageAbschnitt ---
const SICHT = abschnittSicht([e('intro', 0, 32), e('voll', 32, 96), e('break', 96, 128), e('drop', 128, 192)], K);
test('lageAbschnitt: first and last bar of an 8-bar break, the section after it, voll named as stored', () => {
  assert.deepEqual(lageAbschnitt(SICHT, 96), { name: 'break', takt: 1, von_takten: 8, bis_wechsel_takte: 8, danach: 'drop' });
  assert.deepEqual(lageAbschnitt(SICHT, 124), { name: 'break', takt: 8, von_takten: 8, bis_wechsel_takte: 1, danach: 'drop' });
  assert.equal(lageAbschnitt(SICHT, 127.5).bis_wechsel_takte, 1, 'inside the last bar');
  assert.deepEqual(lageAbschnitt(SICHT, 20), { name: 'intro', takt: 6, von_takten: 8, bis_wechsel_takte: 3, danach: 'voll' });
  assert.deepEqual(lageAbschnitt(SICHT, 90), { name: 'voll', takt: 15, von_takten: 16, bis_wechsel_takte: 2, danach: 'break' });
});
test('lageAbschnitt: no danach in the last section; null before the first and after the last', () => {
  const l = lageAbschnitt(SICHT, 130);
  assert.equal(l.name, 'drop'); assert.ok(!('danach' in l));
  assert.equal(lageAbschnitt(SICHT, -1), null);
  assert.equal(lageAbschnitt(SICHT, 192), null);
  assert.equal(lageAbschnitt([], 5), null);
});
