// Tempo map 2 task 11: merge and bounce work under a tempo map. The render starts at the map's tempo at the start beat, the new clip is as long as
// the range in project beats and carries the stamp of the map over its range (E4); a pasted bounce is as long as the seconds of the source range at
// the target (E2) and is stamped by its source range. Page server against the render stand-in, no core, no sound.
import test from 'node:test';
import assert from 'node:assert/strict';
import { aufbau } from './support/output_setup.mjs';
import { alsAntwort } from '../areas/proj/output.ts';
import { belegteSpuren } from '../areas/proj/output_controls.ts';
import { dauerSek } from '../public/production/tempo_map.js';
import { protokollDatei, renderAufrufe } from './support/render_aufrufe.mjs';

// the acceptance map: 120 up to beat 64, a step to 140, from beat 96 a ramp over 32 beats down to 100
const KARTE = [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 32 }];
const ruf = async (f) => { try { return { code: 200, body: await f() }; } catch (e) { return alsAntwort(e); } };
const mitMischung = async (a, f) => {
  const alt = [process.env.RENDER_ATTRAPPE_MISCHUNG, process.env.RENDER_ATTRAPPE_PROTOKOLL];
  process.env.RENDER_ATTRAPPE_MISCHUNG = '1'; process.env.RENDER_ATTRAPPE_PROTOKOLL = protokollDatei(a);
  try { return await f(); } finally {
    for (const [k, v] of [['RENDER_ATTRAPPE_MISCHUNG', alt[0]], ['RENDER_ATTRAPPE_PROTOKOLL', alt[1]]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
};
const argv = (a, name) => { const x = renderAufrufe(a).at(-1).argv; return x[x.indexOf(name) + 1]; };
// s2 plays from beat 56 to 132 (a MIDI clip with a note), a target audio track s4 is empty
const aufbauMitKarte = async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  await a.aendern([{ befehl: 'clip_neu', spur_id: 's2', art: 'midi', start_beat: 56, laenge_beats: 76, noten: [0, 14, 20, 30, 45].map((beat) => ({ beat, laenge: 1, ton: 40, vel: 100 })) },
    { befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 70, laenge_beats: 10, sha256: 'a'.repeat(64) },
    { befehl: 'spur_neu', art: 'audio', name: 'Pad' }, { befehl: 'tempo_karte_setzen', eintraege: KARTE }], 'Map');
  return a;
};
const clipVon = (a, spurId, clipId) => a.projekt().spuren.find((s) => s.id === spurId).clips.find((c) => c.id === clipId);

test('merge of 56..132 under the map: the render gets bpm 120, the clip is 56 + 76 beats with the stamp', async (t) => {
  const a = await aufbauMitKarte(t);
  const r = await mitMischung(a, () => ruf(() => a.ausgabe.zusammenfuehre({ spur_ids: ['s1', 's2'], von_beat: 56, bis_beat: 132 })));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(argv(a, '--bpm'), '120');
  const c = clipVon(a, r.body.spur_id, a.projekt().spuren.find((s) => s.id === r.body.spur_id).clips[0].id);
  assert.deepEqual([c.start_beat, c.laenge_beats], [56, 76]);
  assert.deepEqual(c.karten_stempel, { bpm: 120, punkte: [{ beat: 8, bpm: 140 }, { beat: 40, bpm: 100, rampe_beats: 32 }] });
});

test('merge of 70..110 starts the render at 140 and stamps the cut map', async (t) => {
  const a = await aufbauMitKarte(t);
  const r = await mitMischung(a, () => ruf(() => a.ausgabe.zusammenfuehre({ spur_ids: ['s1', 's2'], von_beat: 70, bis_beat: 110 })));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(argv(a, '--bpm'), '140');
  const c = a.projekt().spuren.find((s) => s.id === r.body.spur_id).clips[0];
  assert.deepEqual(c.karten_stempel, { bpm: 140, punkte: [{ beat: 26, bpm: 100, rampe_beats: 32 }] });
});

test('bounce to a new track of 56..132 is stamped like the merge', async (t) => {
  const a = await aufbauMitKarte(t);
  const r = await mitMischung(a, () => ruf(() => a.ausgabe.bounce({ art: 'neue_spur', spur_ids: ['s2'], von_beat: 56, bis_beat: 132 })));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(argv(a, '--bpm'), '120');
  const c = clipVon(a, r.body.spur_id, r.body.clip_id);
  assert.deepEqual([c.start_beat, c.laenge_beats], [56, 76]);
  assert.deepEqual(c.karten_stempel, { bpm: 120, punkte: [{ beat: 8, bpm: 140 }, { beat: 40, bpm: 100, rampe_beats: 32 }] });
});

test('bounce in place stamps the new clip over the hull of the clips it replaces', async (t) => {
  const a = await aufbauMitKarte(t);
  const r = await mitMischung(a, () => ruf(() => a.ausgabe.bounce({ art: 'an_ort', spur_id: 's1' })));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  const c = clipVon(a, 's1', r.body.clip_id);
  assert.deepEqual([c.start_beat, c.laenge_beats], [0, 80], 'the hull of the kick clips');
  assert.deepEqual(c.karten_stempel, { bpm: 120, punkte: [{ beat: 64, bpm: 140 }] });
});

test('bounce paste of 70..90 to beat 0 is as long as its seconds at the target and carries no stamp', async (t) => {
  const a = await aufbauMitKarte(t);
  const r = await mitMischung(a, () => ruf(() => a.ausgabe.bounce({ art: 'einfuegen', spur_ids: ['s2'], von_beat: 70, bis_beat: 90, ziel_spur_id: 's4', ziel_beat: 0 })));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  const c = clipVon(a, 's4', r.body.clip_id);
  assert.ok(Math.abs(c.laenge_beats - 17.142857) < 1e-6, String(c.laenge_beats));
  assert.equal('karten_stempel' in c, false);
});

test('bounce paste of 56..132 to beat 0 is refused tempo_im_clip with the move text; nothing is saved', async (t) => {
  const a = await aufbauMitKarte(t);
  const rev = a.projekt().rev;
  const r = await mitMischung(a, () => ruf(() => a.ausgabe.bounce({ art: 'einfuegen', spur_ids: ['s2'], von_beat: 56, bis_beat: 132, ziel_spur_id: 's4', ziel_beat: 0 })));
  assert.deepEqual([r.code, r.body.fehler], [409, 'tempo_im_clip'], JSON.stringify(r.body));
  assert.match(r.body.detail, /was rendered under the tempo map and fits only where the map changes as it does between beat 0 and/);
  assert.equal(a.projekt().rev, rev);
});

test('bounce paste of 56..132 to beat 56 keeps the stamp of its source range', async (t) => {
  const a = await aufbauMitKarte(t);
  const r = await mitMischung(a, () => ruf(() => a.ausgabe.bounce({ art: 'einfuegen', spur_ids: ['s2'], von_beat: 56, bis_beat: 132, ziel_spur_id: 's4', ziel_beat: 56 })));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  const c = clipVon(a, 's4', r.body.clip_id);
  assert.ok(Math.abs(c.laenge_beats - 76) < 1e-6, String(c.laenge_beats));
  assert.deepEqual(c.karten_stempel, { bpm: 120, punkte: [{ beat: 8, bpm: 140 }, { beat: 40, bpm: 100, rampe_beats: 32 }] });
});

test('without a map a merge and a pasted bounce have no stamp and the old length', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  await a.aendern([{ befehl: 'spur_neu', art: 'audio', name: 'Pad' }], 'Pad');
  const r = await mitMischung(a, () => ruf(() => a.ausgabe.bounce({ art: 'einfuegen', spur_ids: ['s2'], von_beat: 0, bis_beat: 4, ziel_spur_id: 's4', ziel_beat: 8 })));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  const c = clipVon(a, 's4', r.body.clip_id);
  assert.equal(c.laenge_beats, 4);
  assert.equal('karten_stempel' in c, false);
});

test('belegteSpuren sees a track frozen to beat 142 under the map (one tempo would end it at 140.29)', async (t) => {
  const a = await aufbauMitKarte(t);
  const p = structuredClone(a.projekt());
  const s = p.spuren.find((x) => x.id === 's3');
  s.freeze = { ...(s.freeze ?? {}), von_beat: 0, frames: Math.round(dauerSek(KARTE, 120, 0, 142) * 48000) };
  assert.equal(belegteSpuren(p, 141, 150).some((x) => x.id === 's3'), true);
  assert.equal(belegteSpuren(p, 142.5, 150).some((x) => x.id === 's3'), false);
});
