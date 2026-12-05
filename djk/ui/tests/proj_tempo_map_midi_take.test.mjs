// Tempo map 2 task 14: MIDI take beats follow the tempo map (E6). Pure: takeBeat and nehmeMidiAuf with a map.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nehmeMidiAuf } from '../project/recording.ts';
import { takeBeat } from '../project/tempo_take.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt, sucheSpur } from '../project/model.ts';
import { beatZuSek } from '../public/production/tempo_map.js';

const RATE = 48000, START = 1_000_000;
const KARTE = [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 32 }];
const A = { tempo_bpm: 120, tempo_karte: KARTE };
const B = { tempo_bpm: 120, tempo_karte: [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 120 }] };
const sek = (k, b) => beatZuSek(k.tempo_karte, k.tempo_bpm, b);
const sampleVon = (k, b, b0) => START + Math.round((sek(k, b) - sek(k, b0)) * RATE);
const projekt = () => {
  let p = neuesProjekt('T');
  p = fuehreListeAus(p, [{ befehl: 'spur_neu', art: 'instrument', name: 'Keys' }]).projekt;
  return { p, sid: p.spuren[0].id };
};
const ev = (sample, an = true) => ({ sample, status: an ? 0x90 : 0x80, d1: 60, d2: an ? 100 : 0 });

test('takeBeat without a loop follows the map to within a millionth of a beat', () => {
  for (let b = 56; b <= 131; b++) {
    const e = (sek(A, b) - sek(A, 56));
    assert.ok(Math.abs(takeBeat(A, 56, null, e) - b) < 1e-6, `beat ${b}`);
  }
});

// One core sample is at most 5.2e-5 beats at 200 bpm, so a note written at an integer sample lies within 6e-5 of its beat.
test('MIDI events written at the core samples of beats 56..131 land on those beats', () => {
  const { p, sid } = projekt();
  for (const b of [56, 60, 64, 70, 100, 131]) {
    const ereignisse = [ev(sampleVon(A, b, 56)), ev(sampleVon(A, b + 0.5, 56), false)];
    const neu = nehmeMidiAuf(p, { spurIds: [sid], startBeat: 56, bpm: 120, startSample: START, ereignisse, versatzSamples: 0, overdub: false,
      endeBeat: 132, name: 'T', karte: A });
    const n = sucheSpur(neu, sid).clips.flatMap((c) => c.noten.map((x) => c.start_beat + x.beat))[0];
    assert.ok(Math.abs(n - b) < 6e-5, `note at ${b} lies at ${n}`);
  }
  // report: the same note at 70 under one tempo (what the old arithmetic gives)
  const alt = nehmeMidiAuf(p, { spurIds: [sid], startBeat: 56, bpm: 120, startSample: START, versatzSamples: 0, overdub: false, endeBeat: 132, name: 'T',
    ereignisse: [ev(sampleVon(A, 70, 56)), ev(sampleVon(A, 70.5, 56), false)] });
  const n0 = sucheSpur(alt, sid).clips.flatMap((c) => c.noten.map((x) => c.start_beat + x.beat))[0];
  assert.ok(Math.abs(n0 - 70) > 0.1, `one tempo misplaces it: ${n0}`);
});

test('a loop of two passes under map B puts the pass 2 note at 70 in its lane', () => {
  const loop = { von_beat: 56, bis_beat: 104 };
  const e = (sek(B, 104) - sek(B, 56)) + (sek(B, 70) - sek(B, 56));
  assert.ok(Math.abs(takeBeat(B, 56, loop, e) - 118) < 1e-6);
  const { p, sid } = projekt();
  const t0 = START + Math.round((sek(B, 70) - sek(B, 56)) * RATE);
  const t1 = START + Math.round(e * RATE);
  const ereignisse = [ev(t0), ev(t0 + 12000, false), ev(t1), ev(t1 + 12000, false)];
  const neu = nehmeMidiAuf(p, { spurIds: [sid], startBeat: 56, bpm: 120, startSample: START, ereignisse, versatzSamples: 0, overdub: false,
    endeBeat: 152, name: 'T', loop, karte: B });
  const sp = sucheSpur(neu, sid);   // pass 1 sits in the clip, pass 2 in a take lane
  const alle = [...sp.clips, ...sp.takes.flatMap((t) => t.clips)].flatMap((c) => c.noten.map((x) => c.start_beat + x.beat));
  assert.ok(alle.length >= 2 && alle.every((x) => Math.abs(x - 70) < 6e-5), JSON.stringify(alle));
});

test('without karte the result is what the old arithmetic gives', () => {
  const { p, sid } = projekt();
  const mk = (extra) => nehmeMidiAuf(p, { spurIds: [sid], startBeat: 0, bpm: 120, startSample: START, versatzSamples: 0, overdub: false, endeBeat: 8, name: 'T',
    ereignisse: [ev(START + 48000), ev(START + 96000, false)], ...extra });
  assert.deepEqual(mk({}), mk({ karte: undefined }));
  const n = sucheSpur(mk({}), sid).clips[0].noten[0];
  assert.equal(n.beat, 2);
});
