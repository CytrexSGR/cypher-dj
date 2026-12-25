// Tempo map 2 task 5: the stamp of the tempo map on rendered audio (project/karten_stempel.ts), the seconds of a stamped clip
// (project/tempo_rechnung.ts, public/production/tempo_map.js) and the model field `karten_stempel` of an audio clip (E2, E4).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { schneideStempel, kartenStempel, stempelGleich, kartenStempelFehler } from '../project/karten_stempel.ts';
import { beatsAusSek, clipSek, clipBeatBeiSek, fristMsKarte, dauerMs } from '../project/tempo_rechnung.ts';
import { stempelSek, stempelBeat } from '../public/production/tempo_map.js';
import { neuesProjekt, pruefeProjekt, pruefeFehler, kanonisch } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { uebersetze, schreibeWiedergabe } from '../project/playback.ts';
import { tmpOrdner, kopie, zufall, SHA_A } from './support/project.mjs';

// The acceptance map: 120 up to beat 64, a step to 140, a ramp from 96 over 32 beats down to 100.
const KARTE = [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 32 }];
const p = { tempo_bpm: 120, tempo_karte: KARTE };
const ohne = { tempo_bpm: 120 };
const naeher = (a, b, eps, was) => assert.ok(Math.abs(a - b) <= eps, `${was}: ${a} vs ${b}`);

test('kartenStempel cuts the map to the clip range, relative to the clip start', () => {
  assert.deepEqual(kartenStempel(p, 56, 132), { bpm: 120, punkte: [{ beat: 8, bpm: 140 }, { beat: 40, bpm: 100, rampe_beats: 32 }] });
  assert.deepEqual(kartenStempel(p, 70, 110), { bpm: 140, punkte: [{ beat: 26, bpm: 100, rampe_beats: 32 }] });
  const s = kartenStempel(p, 110, 132);
  naeher(s.bpm, 124.0967, 1e-4, 'tempo at beat 110');
  assert.deepEqual(s.punkte, [{ beat: 0, bpm: 100, rampe_beats: 18 }]);
  assert.deepEqual(kartenStempel(p, 64.5, 70).punkte, [{ beat: 0, bpm: 140, rampe_beats: 0.5 }]);
});

test('touching is not inside, and without a map the stamp is always null', () => {
  assert.equal(kartenStempel(p, 0, 56), null);
  assert.equal(kartenStempel(p, 65, 96), null, 'the step ends at 65, the ramp starts at 96');
  assert.equal(kartenStempel(p, 0, 64), null, 'an entry at the end beat is not inside');
  assert.equal(kartenStempel(ohne, 0, 500), null);
  assert.equal(kartenStempel({ tempo_bpm: 120, tempo_karte: [] }, 0, 500), null);
  assert.equal(schneideStempel({ bpm: 120, punkte: [] }, 0, 10), null);
});

test('stempelGleich: both null, or the same cut within the tolerances', () => {
  const a = kartenStempel(p, 56, 132);
  assert.equal(stempelGleich(null, null), true);
  assert.equal(stempelGleich(a, null), false);
  assert.equal(stempelGleich(null, a), false);
  assert.equal(stempelGleich(a, kopie(a)), true);
  const b = kopie(a); b.bpm += 1e-7;
  assert.equal(stempelGleich(a, b), true, 'within 2e-3');
  b.bpm += 1e-2;
  assert.equal(stempelGleich(a, b), false);
  const c = kopie(a); c.punkte[0].beat += 1e-3;
  assert.equal(stempelGleich(a, c), false);
  const d = kopie(a); d.punkte.pop();
  assert.equal(stempelGleich(a, d), false);
  const e = kopie(a); e.punkte[1].rampe_beats = 31;
  assert.equal(stempelGleich(a, e), false);
  const f = { bpm: 120, punkte: [{ beat: 8, bpm: 140 }] }, g = { bpm: 120, punkte: [{ beat: 8, bpm: 140, rampe_beats: 1 }] };
  assert.equal(stempelGleich(f, g), true, 'an absent rampe_beats is 1');
});

test('beatsAusSek follows the map; without a map it is the old expression, bit for bit', () => {
  // the result counts from the start: 76 beats from beat 56, so the audio ends at beat 132 (one tempo would end at 128.29)
  naeher(beatsAusSek(p, 56, 36.147252747), 76, 1e-6, 'sek to beats');
  naeher(56 + beatsAusSek(p, 56, 36.147252747), 132, 1e-6, 'end beat');
  assert.ok(Math.abs(56 + 36.147252747 * 120 / 60 - 128.29) < 0.01, 'precondition: one tempo would not reach 132');
  const z = zufall(5);
  for (let i = 0; i < 1000; i += 1) {
    const bpm = 60 + Math.floor(z() * 140), sek = z() * 90, start = z() * 200;
    assert.equal(beatsAusSek({ tempo_bpm: bpm }, start, sek), sek * bpm / 60);
  }
});

test('stempelSek and stempelBeat convert inside a stamped clip', () => {
  const st = kartenStempel(p, 56, 132);
  naeher(stempelSek(st, 76), 36.147252747, 1 / 48000, 'seconds over the clip');
  naeher(stempelBeat(st, 6.604396), 14, 1e-6, 'beat at 6.6 s');
  naeher(stempelBeat(st, stempelSek(st, 50)), 50, 1e-6, 'round trip');
});

test('clipSek and clipBeatBeiSek: an unstamped clip keeps the slice 1 expression, a stamped clip reads its stamp', () => {
  const z = zufall(9);
  for (let i = 0; i < 1000; i += 1) {
    const bpm = 60 + Math.floor(z() * 140), start = z() * 100, beat = start + z() * 50, sek = z() * 40;
    const q = { tempo_bpm: bpm };
    assert.equal(clipSek(q, { start_beat: start }, beat), (beat - start) * 60 / bpm);
    assert.equal(clipBeatBeiSek(q, { start_beat: start }, sek), start + sek * bpm / 60);
  }
  const mit = { start_beat: 70, karten_stempel: kartenStempel(p, 70, 110) };
  naeher(clipSek(p, mit, 110), dauerMs(p, 70, 110) / 1000, 1 / 48000, 'stamped clip seconds equal the map seconds');
  naeher(clipBeatBeiSek(p, mit, clipSek(p, mit, 100)), 100, 1e-6, 'beat at seconds');
  const ungestempelt = { start_beat: 70 };
  assert.equal(clipSek(p, ungestempelt, 80), (80 - 70) * 60 / 140, 'an unstamped clip uses the one tempo at its start');
});

test('fristMsKarte is the map duration over von..bis+extra', () => {
  assert.equal(fristMsKarte(p, 10, 100, 4), dauerMs(p, 10, 104));
  assert.equal(fristMsKarte(ohne, 10, 100, 4), dauerMs(ohne, 10, 104));
});

test('kartenStempelFehler states every rule', () => {
  const ok = { bpm: 120, punkte: [{ beat: 8, bpm: 140 }, { beat: 40, bpm: 100, rampe_beats: 32 }] };
  assert.equal(kartenStempelFehler(ok, 76), null);
  assert.equal(kartenStempelFehler({ bpm: 120, punkte: [{ beat: 0, bpm: 140, rampe_beats: 0.5 }] }, 10), null, 'a cut can be shorter than 1');
  const f = (x, l = 76) => kartenStempelFehler(x, l);
  assert.match(f(null), /object/);
  assert.match(f([]), /object/);
  assert.match(f({ ...ok, extra: 1 }), /unknown field.*extra/);
  assert.match(f({ punkte: ok.punkte }), /bpm/);
  assert.match(f({ bpm: 120 }), /punkte/);
  assert.match(f({ bpm: 59, punkte: ok.punkte }), /bpm/);
  assert.match(f({ bpm: 201, punkte: ok.punkte }), /bpm/);
  assert.match(f({ bpm: 120, punkte: [] }), /punkte/);
  assert.match(f({ bpm: 120, punkte: Array.from({ length: 32 }, (_, i) => ({ beat: i * 2, bpm: 100 })) }, 100), /at most 31/);
  assert.match(f({ bpm: 120, punkte: [{ beat: 8, bpm: 140, x: 1 }] }), /unknown field/);
  assert.match(f({ bpm: 120, punkte: [{ beat: 76, bpm: 140 }] }), /beat/, 'beat >= laenge');
  assert.match(f({ bpm: 120, punkte: [{ beat: -1, bpm: 140 }] }), /beat/);
  assert.match(f({ bpm: 120, punkte: [{ beat: 8, bpm: 59 }] }), /bpm/);
  assert.match(f({ bpm: 120, punkte: [{ beat: 8, bpm: 140, rampe_beats: 0 }] }), /rampe_beats/);
  assert.match(f({ bpm: 120, punkte: [{ beat: 8, bpm: 140, rampe_beats: Infinity }] }), /rampe_beats/);
  assert.match(f({ bpm: 120, punkte: [{ beat: 8, bpm: 140 }, { beat: 8, bpm: 150 }] }), /ascending/);
  assert.match(f({ bpm: 120, punkte: [{ beat: 8, bpm: 140, rampe_beats: 10 }, { beat: 12, bpm: 150 }] }), /ramp/, 'a ramp ends at or before the next entry');
  assert.equal(f({ bpm: 120, punkte: [{ beat: 8, bpm: 140, rampe_beats: 4 }, { beat: 12, bpm: 150 }] }), null, 'ending exactly at the next entry is fine');
});

// --- the model field ---------------------------------------------------------------------------------------------------------------------
const mitStempel = () => {
  const q = pruefeProjekt(kopie(fuehreListeAus(neuesProjekt('T'), [
    { befehl: 'spur_neu', art: 'audio', name: 'Take' },
    { befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 56, laenge_beats: 76, sha256: SHA_A, pfad_hinweis: '/p/aufnahmen/take-3-1.wav' },
  ]).projekt)).projekt;
  q.tempo_karte = kopie(KARTE);
  q.spuren[0].clips[0].dekodiert = 'fertig';
  q.spuren[0].clips[0].karten_stempel = kartenStempel(p, 56, 132);
  return q;
};
const optW = { nr: 1, audioOrdner: '/arbeit/arr/audio', frames: (sha) => (sha === SHA_A ? 24000 : null) };

test('a project with a stamped clip round-trips byte-identical', () => {
  const q = mitStempel();
  assert.equal(pruefeFehler(JSON.parse(kanonisch(q))), null);
  const text = kanonisch(q);
  assert.ok(text.includes('"karten_stempel"'));
  assert.equal(kanonisch(pruefeProjekt(JSON.parse(text)).projekt), text);
});

test('a file with a bad stamp is refused with its text', () => {
  const q = JSON.parse(kanonisch(mitStempel()));
  const schlecht = kopie(q);
  schlecht.spuren[0].clips[0].karten_stempel.punkte[0].beat = 76;
  assert.match(pruefeFehler(schlecht) ?? '', /clips\[0\]\.karten_stempel.*beat/);
  const leer = kopie(q);
  leer.spuren[0].clips[0].karten_stempel = null;
  assert.match(pruefeFehler(leer) ?? '', /karten_stempel/, 'never null');
});

test('the playback file of a project with a stamped clip equals that of the same project with the field deleted', (t) => {
  const mit = mitStempel(), ohneFeld = kopie(mit);
  delete ohneFeld.spuren[0].clips[0].karten_stempel;
  const a = uebersetze(mit, optW);
  assert.ok(a.spuren[0].clips.length === 1, 'precondition: the clip is part of the playback');
  assert.equal(JSON.stringify(a), JSON.stringify(uebersetze(ohneFeld, optW)));
  const d = tmpOrdner(t);
  const f1 = schreibeWiedergabe(path.join(d, 'a'), a), f2 = schreibeWiedergabe(path.join(d, 'b'), uebersetze(ohneFeld, optW));
  assert.equal(fs.readFileSync(f1, 'utf8'), fs.readFileSync(f2, 'utf8'));
});

test('a left trim dragged back out takes the map\'s stamp again', async () => {
  const { stempelNachAenderung } = await import('../project/karten_stempel.ts');
  const q = { tempo_bpm: 120, tempo_karte: [{ beat: 8, bpm: 140 }] };
  const voll = kartenStempel(q, 0, 16);
  const kurz = stempelNachAenderung(q, voll, { start: 0, laenge: 16 }, { start: 4, laenge: 12 }, true);
  assert.deepEqual(stempelNachAenderung(q, kurz, { start: 4, laenge: 12 }, { start: 0, laenge: 16 }, true), voll);
  // rendered under another map: the old stamp stays and the checker decides
  const fremd = { bpm: 120, punkte: [{ beat: 4, bpm: 99 }] };
  assert.equal(stempelNachAenderung(q, fremd, { start: 4, laenge: 12 }, { start: 0, laenge: 16 }, true), fremd);
});
