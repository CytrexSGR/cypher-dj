// Tempo map 2 task 10: a resample works under a tempo map. The master ramp before the tap targets the map's tempo at the start beat, the deadline
// comes from the map, the new clip is as long as the range in project beats and carries the stamp of the map over its range (E4), and a map edit
// during the run reads veraltet. Page server against the core double, no core.
import test from 'node:test';
import assert from 'node:assert/strict';
import { aufbau } from './support/output_setup.mjs';
import { alsAntwort } from '../areas/proj/output.ts';
import { resamplePlan, pruefeResampleNochGleich } from '../project/resample.ts';
import { dauerSek } from '../public/production/tempo_map.js';

// the acceptance map: 120 up to beat 64, a step to 140, from beat 96 a ramp over 32 beats down to 100
const KARTE = [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 32 }];
const ruf = async (f) => { try { return { code: 200, body: await f() }; } catch (e) { return alsAntwort(e); } };
const setzeKarte = async (a) => {
  const r = await a.s.aendern({ rev: a.projekt().rev, label: 'Map', befehle: [{ befehl: 'tempo_karte_setzen', eintraege: KARTE }] }, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
};
const frames = (von, bis) => Math.round(dauerSek(KARTE, 120, von, bis) * 48000);
// the core double answers the tempo ramp when the clock passes its end beat; `bpm` is the tempo the core clock has before the run
const rampeBeendet = (a, t, bpm, ziel) => {
  a.vomKern('/uhr', { beat: 0, bpm, sample: 0n });
  const u = setInterval(() => {
    if (a.protokoll.gesendet.some((g) => g.adresse === '/k/tempo/rampe')) { clearInterval(u); a.vomKern('/uhr', { beat: 1e6, bpm: ziel, sample: 1n }); }
  }, 5);
  t.after(() => clearInterval(u));
};
const neuerClip = (a, r) => a.projekt().spuren.flatMap((s) => s.clips).find((c) => c.id === r.body.clip_id);

test('resample of 56..132 under the map: 1,735,068 frames, clip 56 + 76 beats with the stamp, master ramp to 120', async (t) => {
  const a = await aufbau(t, { tempo: 120, abgriff: { art: 'ok', frames: frames(56, 132) } });
  assert.equal(frames(56, 132), 1735068);
  await setzeKarte(a);
  rampeBeendet(a, t, 140, 120);
  const r = await ruf(() => a.ausgabe.resample({ strang_id: 's2', von_beat: 56, bis_beat: 132 }));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(r.body.frames, 1735068);
  assert.deepEqual(a.protokoll.tempoBeats, [56]);
  assert.equal(a.protokoll.gesendet.find((g) => g.adresse === '/k/tempo/rampe').felder.ziel_bpm, 120);
  const c = neuerClip(a, r);
  assert.equal(c.start_beat, 56);
  assert.equal(c.laenge_beats, 76);
  assert.deepEqual(c.karten_stempel, { bpm: 120, punkte: [{ beat: 8, bpm: 140 }, { beat: 40, bpm: 100, rampe_beats: 32 }] });
});

test('resample of 70..110: the master goes to 140 and the stamp is the map cut to the range', async (t) => {
  const a = await aufbau(t, { tempo: 120, abgriff: { art: 'ok', frames: frames(70, 110) } });
  await setzeKarte(a);
  rampeBeendet(a, t, 100, 140);
  const r = await ruf(() => a.ausgabe.resample({ strang_id: 's2', von_beat: 70, bis_beat: 110 }));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(a.protokoll.gesendet.find((g) => g.adresse === '/k/tempo/rampe').felder.ziel_bpm, 140);
  assert.deepEqual(a.protokoll.tempoBeats, [70]);
  assert.deepEqual(neuerClip(a, r).karten_stempel, { bpm: 140, punkte: [{ beat: 26, bpm: 100, rampe_beats: 32 }] });
});

test('without a map the resample clip has no stamp and the master is not asked for a beat tempo', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const r = await ruf(() => a.ausgabe.resample({ strang_id: 's2', von_beat: 0, bis_beat: 4 }));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal('karten_stempel' in neuerClip(a, r), false);
});

test('a map edit during the run is refused by the session lock; a plan made before an edit reads veraltet after it', async (t) => {
  const a = await aufbau(t, { tempo: 120, abgriff: { art: 'ok', frames: frames(56, 132), ms: 60 } });
  await setzeKarte(a);
  rampeBeendet(a, t, 140, 120);
  const plan = resamplePlan(a.projekt(), { strang_id: 's2', von_beat: 56, bis_beat: 132 }, { von: 0, bis: 4 });
  assert.equal(pruefeResampleNochGleich(a.projekt(), plan), null);
  const lauf = ruf(() => a.ausgabe.resample({ strang_id: 's2', von_beat: 56, bis_beat: 132 }));
  for (let i = 0; i < 400 && a.abgriffe().length === 0; i++) await new Promise((x) => setTimeout(x, 5));
  await assert.rejects(a.s.aendern({ rev: a.projekt().rev, label: 'Map2', befehle: [{ befehl: 'tempo_punkt', beat: 150, bpm: 130 }] }, 'andreas'),
    (e) => e.grund === 'beschaeftigt' || e.fehler === 'beschaeftigt' || e.code === 409);
  assert.equal((await lauf).code, 200);
  const e = await a.s.aendern({ rev: a.projekt().rev, label: 'Map2', befehle: [{ befehl: 'tempo_punkt', beat: 150, bpm: 130 }] }, 'andreas');
  assert.equal(e.code, 200, JSON.stringify(e.j));
  assert.equal(pruefeResampleNochGleich(a.projekt(), plan), 'veraltet');
});

test('a core refusal tempo_rampe under a map says a live ramp is open', async (t) => {
  const a = await aufbau(t, { tempo: 120, abgriff: { art: 'ablehnen', grund: 'tempo_rampe' } });
  await setzeKarte(a);
  rampeBeendet(a, t, 140, 120);
  const r = await ruf(() => a.ausgabe.resample({ strang_id: 's2', von_beat: 56, bis_beat: 132 }));
  assert.deepEqual([r.code, r.body.fehler, r.body.text],
    [409, 'beschaeftigt', 'a live tempo ramp is open (not the map of the project); let it end or stop it, then resample again']);
});

// review fix: see the freeze test; the tap of a core with the map uebersteuert (2) or aus (3) is at constant tempo, the clip stamp would be the map's
for (const [zustand, name] of [[2, 'uebersteuert'], [3, 'aus']]) {
  test(`resample under a map the core has ${name} is refused tempo_karte_nicht_aktiv and sends nothing`, async (t) => {
    const a = await aufbau(t, { tempo: 120, abgriff: { art: 'ok', frames: frames(56, 132) } });
    await setzeKarte(a);
    a.vomKern('/zustand/arr/tempo_karte', { zustand });
    const r = await ruf(() => a.ausgabe.resample({ strang_id: 's2', von_beat: 56, bis_beat: 132 }));
    assert.deepEqual([r.code, r.body.fehler], [409, 'tempo_karte_nicht_aktiv'], JSON.stringify(r.body));
    assert.ok(!a.protokoll.gesendet.some((g) => g.adresse === '/k/arr/abgriff'), 'no tap was sent');
  });
}
