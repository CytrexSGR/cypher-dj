// Tempo map 2 task 15: the audio take by the map, stamped (E6, E4). Pure: nehmeTakeAuf with a map.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nehmeTakeAuf } from '../project/recording.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt, sucheSpur } from '../project/model.ts';
import { beatsAusSek } from '../project/tempo_rechnung.ts';
import { kartenStempel, stempelGleich } from '../project/karten_stempel.ts';

const RATE = 48000, SHA = 'b'.repeat(64);
const KARTE = [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 32 }];
const A = { tempo_bpm: 120, tempo_karte: KARTE };
const FRAMES = 1_735_068;
const projekt = () => {
  let p = neuesProjekt('T');
  p = fuehreListeAus(p, [{ befehl: 'spur_neu', art: 'audio', name: 'Gitarre' }, { befehl: 'tempo_karte_setzen', eintraege: KARTE }]).projekt;
  return { p, sid: p.spuren[0].id };
};
const angabe = (sid, extra = {}) => ({ spurId: sid, startBeat: 56, laengeBeats: 1, sha256: SHA, pfadHinweis: 'take.wav', name: 'Take', ...extra });
const haupt = (p, sid) => sucheSpur(p, sid).clips[0];

// 1735068 frames are 76 beats minus 5.3e-6: the frame count is an integer, so the tolerance is one frame (5.2e-5 beats at most), here 1e-5.
test('a take of 1735068 frames at 56 lies on beats 56..132 and carries the stamp of that range', () => {
  const { p, sid } = projekt();
  const neu = nehmeTakeAuf(p, angabe(sid, { karte: A, sekunden: FRAMES / RATE }));
  const c = haupt(neu, sid);
  assert.equal(c.start_beat, 56);
  assert.ok(Math.abs(c.start_beat + c.laenge_beats - 132) < 1e-5, `ends at ${c.start_beat + c.laenge_beats}`);
  assert.ok(stempelGleich(c.karten_stempel, kartenStempel(A, 56, 132)), JSON.stringify(c.karten_stempel));
  const lane = sucheSpur(neu, sid).takes.at(-1).clips[0];
  assert.deepEqual(lane.karten_stempel, c.karten_stempel, 'the lane copy carries the stamp');
});

test('a punch 70..110 starts at 70, is 40 beats long, has the offset of 6.604396 s and the cut stamp', () => {
  const { p, sid } = projekt();
  const neu = nehmeTakeAuf(p, angabe(sid, { karte: A, sekunden: FRAMES / RATE, punch: { von_beat: 70, bis_beat: 110 } }));
  const c = haupt(neu, sid);
  assert.equal(c.start_beat, 70);
  assert.ok(Math.abs(c.laenge_beats - 40) < 1e-9);
  assert.ok(Math.abs(c.offset_s - 6.604396) < 1e-6, `offset_s ${c.offset_s}`);
  assert.deepEqual(c.karten_stempel, { bpm: 140, punkte: [{ beat: 26, bpm: 100, rampe_beats: 32 }] });
});

test('the length of a take from its seconds is the map length, 76 beats', () => {
  assert.ok(Math.abs(beatsAusSek(A, 56, FRAMES / RATE) - 76) < 1e-5);
});

test('without karte a take is what it was: no stamp, the old length and offset', () => {
  let p = neuesProjekt('T');
  p = fuehreListeAus(p, [{ befehl: 'spur_neu', art: 'audio', name: 'G' }]).projekt;
  const sid = p.spuren[0].id;
  const neu = nehmeTakeAuf(p, angabe(sid, { startBeat: 4, laengeBeats: 2, versatzSamples: 480 }));
  const c = haupt(neu, sid);
  assert.equal(c.karten_stempel, undefined);
  assert.equal(c.laenge_beats, 2);
  assert.equal(c.offset_s, 480 / RATE);
});
