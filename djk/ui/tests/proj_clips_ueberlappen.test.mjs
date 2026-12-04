// Wave 22 E6 (K4): two clips of one track that overlap both fire (double hits on a kit track) and nothing warned. proj_aendern now answers a hint
// clips_ueberlappen naming the track and the two clips when a change leaves a new overlap. No refusal: an overlap may be meant.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pruefKontext, sitzung } from './support/proj_context.mjs';
import { ueberlappungen, neueUeberlappungen } from '../areas/proj/clips_ueberlappen.ts';

const clip = (id, start, laenge) => ({ id, art: 'midi', start_beat: start, laenge_beats: laenge, noten: [] });
const proj = (clips, name = 'Kit') => ({ spuren: [{ id: 's1', nr: 1, name, clips }] });

test('ueberlappungen: only real overlaps count (touching is none), pairs name track, clips and the shared span; neueUeberlappungen skips old ones', () => {
  assert.deepEqual(ueberlappungen(proj([clip('c1', 0, 4), clip('c2', 4, 4)])), [], 'touching clips do not overlap');
  const u = ueberlappungen(proj([clip('c1', 0, 8), clip('c2', 4, 8)]));
  assert.deepEqual(u, [{ spur_id: 's1', spur: 'Kit', clips: ['c1', 'c2'], von_beat: 4, bis_beat: 8 }]);
  const alt = proj([clip('c1', 0, 8), clip('c2', 4, 8)]);
  assert.deepEqual(neueUeberlappungen(alt, alt), [], 'an old overlap is not repeated');
  assert.equal(neueUeberlappungen(proj([clip('c1', 0, 4), clip('c2', 8, 4)]), alt).length, 1);
});

test('proj_aendern: a change that leaves two clips of a track overlapping answers a hint; a clean change and an unrelated later change do not', async (t) => {
  const k = pruefKontext();
  const { s } = sitzung(t, {}, k);
  await s.neu('O', 'andreas');
  await s.aendern({ rev: 0, label: 'Track', befehle: [{ befehl: 'spur_neu', art: 'instrument' }] }, 'andreas');
  const neuClip = (rev, start) => s.aendern({ rev, label: 'Clip', befehle: [{ befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: start, laenge_beats: 8,
    noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }] }] }, 'andreas');
  const a = await neuClip(1, 0);
  assert.ok(!a.j.hinweise?.some((x) => x.hinweis === 'clips_ueberlappen'), 'negative control: one clip');
  const b = await neuClip(2, 8);
  assert.ok(!b.j.hinweise?.some((x) => x.hinweis === 'clips_ueberlappen'), 'negative control: touching clips');
  const c = await neuClip(3, 4);
  assert.equal(c.code, 200, 'no refusal');
  const h = c.j.hinweise.filter((x) => x.hinweis === 'clips_ueberlappen');
  assert.ok(h.length >= 1, JSON.stringify(c.j.hinweise));
  assert.equal(h[0].spur_id, 's1'); assert.equal(h[0].clips.length, 2);
  assert.match(h[0].text, /overlap/); assert.match(h[0].text, /both/);
  const d = await s.aendern({ rev: 4, label: 'Fader', befehle: [{ befehl: 'spur_aendern', spur_id: 's1', fader_db: -3 }] }, 'andreas');
  assert.ok(!d.j.hinweise?.some((x) => x.hinweis === 'clips_ueberlappen'), 'an unrelated change does not nag again');
});
