// Tempo map 2 task 8 (E7): the loop seam hint names the unwarped clips that sound during the first beat of the loop and says by how many ms they move.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempoHinweise, tempoStand } from '../project/tempo_check.ts';

// The acceptance map: 120 up to beat 64, a step to 140, a ramp from 96 over 32 beats down to 100. The loop 56..132 starts at 120 and ends at 100.
const KARTE = [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 32 }];
const LOOP = { an: true, von_beat: 56, bis_beat: 132 };
const clip = (id, start, laenge, extra = {}) => ({ id, art: 'audio', start_beat: start, laenge_beats: laenge, fade_ein_beats: 0, fade_aus_beats: 0, ...extra });
const stand = (clips, karte = KARTE, loop = LOOP) => ({ tempo_bpm: 120, tempo_karte: karte, loop, spuren: [{ id: 's1', clips }] });
const KEIN = { tempo_bpm: 120, loop: LOOP, spuren: [{ id: 's1', clips: [] }] };
const WARP = { an: true };

test('the hint names the stamped clip over the seam and the milliseconds it is ahead', () => {
  const c = clip('c1', 56, 76, { karten_stempel: { bpm: 120, punkte: [{ beat: 8, bpm: 140 }] } });
  const h = tempoHinweise(KEIN, stand([c]), 0);
  assert.equal(h.length, 1);
  assert.match(h[0].text, /^the loop ends at 100 BPM and starts at 120 BPM: every pass after the first begins with a one-beat ramp/);
  assert.match(h[0].text, /; unwarped clips c1 sound during that beat and run 45\.5 ms ahead of the grid in every pass after the first; a warped clip follows the seam$/);
});

test('at most three ids, then "and n more"; a warped clip and a clip outside the first beat are not named', () => {
  const four = ['c1', 'c2', 'c3', 'c4'].map((id) => clip(id, 56, 8));
  const t = tempoHinweise(KEIN, stand([...four, clip('w', 56, 8, { warp: WARP }), clip('x', 57, 8), clip('y', 40, 16)]), 0)[0].text;
  assert.match(t, /unwarped clips c1, c2, c3 and 1 more sound during that beat/);
  assert.doesNotMatch(t, /c4, |, [wxy]\b| [wxy] /);
  assert.match(t, /; a warped clip follows the seam$/);
  const eins = tempoHinweise(KEIN, stand([clip('c1', 56, 8), clip('w', 56, 8, { warp: WARP })]), 0)[0].text;
  assert.doesNotMatch(eins, /c1, /);
  assert.match(eins, /unwarped clips c1 sound/);
});

test('without clips the old text stays; equal ends give no hint; a changed clip set alone fires the hint', () => {
  const ohneClips = tempoHinweise(KEIN, stand([]), 0);
  assert.equal(ohneClips.length, 1);
  assert.doesNotMatch(ohneClips[0].text, /unwarped/);
  const gleich = stand([clip('c1', 56, 8)], [{ beat: 64, bpm: 120 }]);
  assert.deepEqual(tempoHinweise(KEIN, gleich, 0), []);
  const a = stand([]), b = stand([clip('c1', 56, 8)]);
  assert.equal(tempoHinweise(a, a, 0).length, 0);
  const h = tempoHinweise(a, b, 0);
  assert.equal(h.length, 1);
  assert.match(h[0].text, /unwarped clips c1/);
  assert.equal(tempoHinweise(b, b, 0).length, 0);
});

test('a loop copy of a clip counts by its copy; the id is the clip id', () => {
  const h = tempoHinweise(KEIN, stand([clip('c1', 40, 40, { loop_beats: 20 })]), 0)[0].text;
  assert.match(h, /unwarped clips c1 sound/);
});

test('a missing spuren list (older callers) is an empty one', () => {
  const alt = { tempo_bpm: 120, loop: { an: true, von_beat: 0, bis_beat: 8 } };
  const h = tempoHinweise(alt, { ...alt, tempo_karte: [{ beat: 4, bpm: 150 }] }, 0);
  assert.equal(h.length, 1);
  assert.doesNotMatch(h[0].text, /unwarped/);
});

test('a snapshot of the draft survives in-place edits: a clip pushed or moved onto the seam alone fires the hint', () => {
  const entwurf = stand([clip('c1', 20, 8)]);
  const alt = tempoStand(entwurf);
  entwurf.spuren[0].clips.push(clip('c2', 56, 8));
  const h = tempoHinweise(alt, tempoStand(entwurf), 0);
  assert.equal(h.length, 1);
  assert.match(h[0].text, /unwarped clips c2 sound/);
  const alt2 = tempoStand(entwurf);
  entwurf.spuren[0].clips[0].start_beat = 56;
  assert.match(tempoHinweise(alt2, tempoStand(entwurf), 0)[0].text, /unwarped clips c1, c2 sound/);
  assert.equal(tempoHinweise(tempoStand(entwurf), tempoStand(entwurf), 0).length, 0);
});
