// Tempo map tasks 9 to 11: merge, bounce and resample run under a tempo map, the core refusal of a live ramp has its own text, and a stamp made
// before a map was set reads stale after it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { aufbau } from './support/output_setup.mjs';
import { alsAntwort, freezeAbgelehnt, abgriffAbgelehnt } from '../areas/proj/output.ts';
import { grundText } from '../http/reasons.ts';
import { resamplePlan, pruefeResampleNochGleich } from '../project/resample.ts';
import { mergePlan, pruefeMergeNochGleich } from '../project/merge.ts';
import { bouncePlan, pruefeBounceNochGleich } from '../project/bounce.ts';

const ruf = async (f) => { try { return { code: 200, body: await f() }; } catch (e) { return alsAntwort(e); } };
const KARTE = [{ befehl: 'tempo_punkt', beat: 8, bpm: 140 }];
const MERGE = { spur_ids: ['s1', 's2'], von_beat: 0, bis_beat: 4 };
const BOUNCE = { art: 'neue_spur', spur_ids: ['s1'] };
const RESAMPLE = { strang_id: 's2', von_beat: 0, bis_beat: 4 };

test('merge, bounce and resample run under a map', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  await a.aendern(KARTE, 'Map', 'andreas');
  const rev = a.projekt().rev;
  for (const [art, f] of [['merge', () => a.ausgabe.zusammenfuehre(MERGE)], ['bounce', () => a.ausgabe.bounce(BOUNCE)]]) {
    const r = await ruf(f);
    assert.equal(r.code, 200, `${art}: ${JSON.stringify(r.body)}`);
  }
  assert.equal(a.projekt().rev, rev + 2, 'merge and bounce each saved one step');
  assert.equal((await ruf(() => a.ausgabe.resample(RESAMPLE))).code, 200, 'resample');
  assert.equal(a.s.ladenGesperrt(), false, 'no lock left');
});

test('resample runs under a map (task 10) and without one', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  await a.aendern(KARTE, 'Map', 'andreas');
  assert.equal((await ruf(() => a.ausgabe.resample(RESAMPLE))).code, 200, 'under a map');
  await a.aendern([{ befehl: 'tempo_karte_setzen', eintraege: [] }], 'Unmap', 'andreas');
  const r = await ruf(() => a.ausgabe.resample(RESAMPLE));
  assert.equal(r.code, 200, JSON.stringify(r.body));
});

test('a stamp made before a map was set reads stale after it; without a map the stamps carry no new member', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const p0 = a.projekt();
  const rp = resamplePlan(p0, RESAMPLE, { von: 0, bis: 4 });
  const mp = mergePlan(p0, MERGE, 'andreas');
  const bp = bouncePlan(p0, BOUNCE, 'andreas');
  assert.equal('tempo_karte' in rp, false, 'resample plan: no member without a map');
  assert.equal(JSON.stringify(mp).includes('tempo_karte'), false, 'merge plan: byte-identical without a map');
  assert.equal(pruefeResampleNochGleich(p0, rp), null);
  assert.equal(pruefeMergeNochGleich(p0, mp), null);
  assert.equal(pruefeBounceNochGleich(p0, bp), null);
  await a.aendern(KARTE, 'Map', 'andreas');
  const p1 = a.projekt();
  assert.equal(pruefeResampleNochGleich(p1, rp), 'veraltet');
  assert.equal(pruefeMergeNochGleich(p1, mp), 'veraltet');
  assert.equal(pruefeBounceNochGleich(p1, bp), 'veraltet');
  const rp1 = resamplePlan(p1, RESAMPLE, { von: 0, bis: 4 });
  assert.equal(pruefeResampleNochGleich(p1, rp1), null, 'a plan made under the map is fresh under it');
  await a.aendern([{ befehl: 'tempo_punkt', beat: 8, bpm: 150 }], 'Map2', 'andreas');
  assert.equal(pruefeResampleNochGleich(a.projekt(), rp1), 'veraltet', 'a changed map is stale too');
});

test('a core tempo_rampe refusal under a map says the map text, not "waits until the ramp is done"', () => {
  const t = (f, ...x) => { try { f(...x); } catch (e) { return [e.grund, e.text]; } };
  assert.deepEqual(t(abgriffAbgelehnt, 'tempo_rampe', true),
    ['beschaeftigt', 'a live tempo ramp is open (not the map of the project); let it end or stop it, then resample again']);
  assert.deepEqual(t(freezeAbgelehnt, 'tempo_rampe', true),
    ['beschaeftigt', 'a live tempo ramp is open (not the map of the project); let it end or stop it, then freeze again']);
  assert.match(t(abgriffAbgelehnt, 'tempo_rampe')[1], /waits until the ramp is done/, 'error case: no map keeps the old text');
  assert.match(t(freezeAbgelehnt, 'tempo_rampe', false)[1], /waits until the ramp is done/);
  assert.match(grundText('tempo_karte'), /tempo map/);
  assert.doesNotMatch(grundText('tempo_karte'), /the answer says/, 'the reason text must stand on its own');
  assert.match(grundText('tempo_karte'), /ramp/, 'it says what is refused');
});
