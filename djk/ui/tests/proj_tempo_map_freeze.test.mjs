// Tempo map 2 task 9: a freeze works under a tempo map. The length of the frozen audio in beats comes from the map (E2), the master ramp before the
// run targets the map's tempo at the start beat, and a live ramp refusal of the core is told as such. Page server against the core double, no core.
import test from 'node:test';
import assert from 'node:assert/strict';
import { aufbau } from './support/output_setup.mjs';
import { alsAntwort } from '../areas/proj/output.ts';
import { dauerSek } from '../public/production/tempo_map.js';

// the acceptance map: 120 up to beat 64, a step to 140 (one beat), from beat 96 a ramp over 32 beats down to 100
const KARTE = [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 32 }];
const ruf = async (f) => { try { return { code: 200, body: await f() }; } catch (e) { return alsAntwort(e); } };
const setzeKarte = async (a) => {
  const r = await a.s.aendern({ rev: a.projekt().rev, label: 'Map', befehle: [{ befehl: 'tempo_karte_setzen', eintraege: KARTE }] }, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
};
// a Surge clip from `von` of `laenge` beats with one note at its start
const leadClip = async (a, von, laenge) => {
  const r = await a.s.aendern({ rev: a.projekt().rev, label: 'Lead', befehle: [
    { befehl: 'clip_loeschen', clip_id: 'c3' },
    { befehl: 'clip_neu', spur_id: 's3', art: 'midi', start_beat: von, laenge_beats: laenge, noten: [{ beat: 0, laenge: 1, ton: 60, vel: 90 }] }] }, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
};
const karteFrames = (von, bis) => Math.round(dauerSek(KARTE, 120, von, bis + 2) * 48000);

test('freeze under the map is accepted and the frozen clip is as long in beats as the map says (142, not 140.294)', async (t) => {
  const a = await aufbau(t, { tempo: 120, kern: { art: 'ok', frames: karteFrames(0, 140) } });
  await leadClip(a, 0, 140);
  await setzeKarte(a);
  const r = await ruf(() => a.ausgabe.freeze({ spur_id: 's3', an: true }));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.deepEqual(a.freezes().map((f) => [f.felder.von_beat, f.felder.bis_beat]), [[0, 140]]);
  assert.deepEqual(a.protokoll.tempoBeats, [0], 'the master is brought to the map tempo at the start beat');
  assert.equal(a.lead().freeze.frames, karteFrames(0, 140));
  assert.ok(await (async () => { for (let i = 0; i < 300 && !(a.zustand.kernNr === a.projekt().wiedergabe_rev && !a.s.ladenGesperrt()); i++) await new Promise((x) => setTimeout(x, 20)); return true; })());
  const s3 = a.wiedergabe(a.projekt().wiedergabe_rev).spuren.find((s) => s.nr === 3);
  assert.equal(s3.art, 'audio');
  const laenge = s3.clips[0].laenge_beats;
  assert.ok(Math.abs(laenge - 142) <= 1e-3, `length ${laenge}`);
  assert.ok(Math.abs(laenge - 140.294) > 1, 'one tempo would give 140.294');
});

test('a freeze that starts at beat 70 brings the master to 140 (the map there), not to the base tempo', async (t) => {
  const a = await aufbau(t, { tempo: 120, kern: { art: 'ok', frames: karteFrames(70, 78) } });
  await leadClip(a, 70, 8);
  await setzeKarte(a);
  a.vomKern('/uhr', { beat: 0, bpm: 100, sample: 0n });
  // the core double answers every other command with a receipt; the ramp ends when the clock passes its end beat
  const fertig = new Promise((res) => { const u = setInterval(() => {
    if (a.protokoll.gesendet.some((g) => g.adresse === '/k/tempo/rampe')) { clearInterval(u); a.vomKern('/uhr', { beat: 1e6, bpm: 140, sample: 1n }); res(); }
  }, 5); t.after(() => clearInterval(u)); });
  const r = await ruf(() => a.ausgabe.freeze({ spur_id: 's3', an: true }));
  await fertig;
  assert.equal(r.code, 200, JSON.stringify(r.body));
  const rampe = a.protokoll.gesendet.find((g) => g.adresse === '/k/tempo/rampe');
  assert.equal(rampe.felder.ziel_bpm, 140);
  assert.deepEqual(a.protokoll.tempoBeats, [70]);
});

test('a core refusal tempo_rampe under a map says a live ramp is open, not the map', async (t) => {
  const a = await aufbau(t, { tempo: 120, kern: { art: 'ablehnen', grund: 'tempo_rampe' } });
  await setzeKarte(a);
  const r = await ruf(() => a.ausgabe.freeze({ spur_id: 's3', an: true }));
  assert.deepEqual([r.code, r.body.fehler, r.body.text],
    [409, 'beschaeftigt', 'a live tempo ramp is open (not the map of the project); let it end or stop it, then freeze again']);
  assert.ok(!a.lead().freeze, 'nothing frozen');
});

// review fix: the core arms the map only in its state aktiv; under uebersteuert (2) or aus (3) the frozen audio would be at constant tempo while the
// clip length is computed over the map. The server refuses before it sends anything, and tells how to get the map back.
for (const [zustand, name] of [[2, 'uebersteuert'], [3, 'aus']]) {
  test(`freeze under a map the core has ${name} is refused tempo_karte_nicht_aktiv and sends nothing`, async (t) => {
    const a = await aufbau(t, { tempo: 120, kern: { art: 'ok', frames: karteFrames(0, 140) } });
    await leadClip(a, 0, 140);
    await setzeKarte(a);
    a.vomKern('/zustand/arr/tempo_karte', { zustand });
    const r = await ruf(() => a.ausgabe.freeze({ spur_id: 's3', an: true }));
    assert.deepEqual([r.code, r.body.fehler], [409, 'tempo_karte_nicht_aktiv'], JSON.stringify(r.body));
    assert.ok(!a.protokoll.gesendet.some((g) => g.adresse === '/k/arr/freeze'), 'no freeze was sent');
    assert.ok(!a.lead().freeze, 'nothing frozen');
    a.vomKern('/zustand/arr/tempo_karte', { zustand: 1 });                 // switched on again: the freeze runs
    const r2 = await ruf(() => a.ausgabe.freeze({ spur_id: 's3', an: true }));
    assert.equal(r2.code, 200, JSON.stringify(r2.body));
  });
}
