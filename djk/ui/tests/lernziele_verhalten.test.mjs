// Page targets of the behaviour layer: the forwarder passes `modul/strudel/...` to the layer, the pure mapping builds the POST body.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LernzielWeiterleitung } from '../areas/lernziele/weiterleitung.ts';
import { VERHALTEN_PFADE, verhaltenZiel, zielZuSetze } from '../verhalten/targets.ts';

const ziel = (z, wert = 1) => ['/e/seitenziel', { ziel: z, wert, quelle: 1, sample: 0, beat: 0 }];

function aufbau({ ergebnis } = {}) {
  const griffe = [], blend = [], log = [];
  const w = new LernzielWeiterleitung({
    deck: () => undefined,
    log: (z) => log.push(z),
    blend: () => ({ greife: (...a) => { blend.push(a); return true; } }),
    verhalten: () => ({ greife: (z, v) => { griffe.push([z, v]); return ergebnis; } }),
  });
  return { w, griffe, blend, log };
}

test('a knob value on the coupling target reaches the layer and counts once', () => {
  const x = aufbau();
  x.w.ereignis(...ziel('modul/strudel/verhalten/kopplung', 64));
  x.w.ereignis(...ziel('modul/strudel/verhalten/kopplung', 65));   // same gesture
  assert.deepEqual(x.griffe[0], ['modul/strudel/verhalten/kopplung', 64]);
  assert.equal(x.w.zaehler().ausgefuehrt, 1);
});

test('coupling maps to a clamped 0..1 value', () => {
  assert.deepEqual(zielZuSetze('modul/strudel/verhalten/kopplung', 64, {}), { aktion: 'setze', kopplung: 64 / 127 });
  assert.deepEqual(zielZuSetze('modul/strudel/verhalten/kopplung', 200, {}), { aktion: 'setze', kopplung: 1 });
  assert.deepEqual(zielZuSetze('modul/strudel/3/verhalten/eigensinn', 127, {}), { aktion: 'setze', strom: 3, eigensinn: 1 });
});

test('a stream switch toggles on the press and ignores the release', () => {
  const t = 'modul/strudel/2/verhalten/an';
  assert.deepEqual(zielZuSetze(t, 1, { stroeme: [{ strom: 2, an: true }] }), { aktion: 'setze', strom: 2, an: false });
  assert.deepEqual(zielZuSetze(t, 1, { stroeme: [] }), { aktion: 'setze', strom: 2, an: true });
  assert.equal(zielZuSetze(t, 0, { stroeme: [] }), null);
  const x = aufbau();
  x.w.ereignis(...ziel(t, 1));
  x.w.ereignis(...ziel(t, 0));
  assert.equal(x.griffe.length, 1);
  assert.equal(x.w.zaehler().ausgefuehrt, 1);
});

test('the main switch stops when on and starts when off', () => {
  const t = 'modul/strudel/verhalten/an';
  assert.deepEqual(zielZuSetze(t, 1, { an: true }), { aktion: 'stopp' });
  assert.deepEqual(zielZuSetze(t, 1, { an: false }), { aktion: 'setze', an: true });
  assert.equal(zielZuSetze(t, 0, { an: true }), null);
});

test('the role press walks aus, folgt, anker, frei, aus', () => {
  const t = 'modul/strudel/5/verhalten/rolle';
  const von = (rolle) => zielZuSetze(t, 1, { stroeme: rolle ? [{ strom: 5, rolle }] : [] }).rolle;
  assert.deepEqual([von(undefined), von('folgt'), von('anker'), von('frei')], ['folgt', 'anker', 'frei', 'aus']);
});

test('the target table: art, streams, and no stream 4', () => {
  assert.equal(verhaltenZiel('modul/strudel/verhalten/kopplung').art, 'absolut');
  assert.equal(verhaltenZiel('modul/strudel/verhalten/an').art, 'taste');
  assert.equal(verhaltenZiel('modul/strudel/10/verhalten/rolle').art, 'taste');
  assert.equal(verhaltenZiel('modul/strudel/1/verhalten/eigensinn').art, 'absolut');
  assert.equal(verhaltenZiel('modul/strudel/4/verhalten/an'), null);
  assert.equal(verhaltenZiel('modul/strudel/verhalten/eigensinn'), null);
  assert.equal(VERHALTEN_PFADE.length, 2 + 8 * 3);
});

test('an unknown stream is a target without effect and never reaches the layer', () => {
  const x = aufbau();
  x.w.ereignis(...ziel('modul/strudel/4/verhalten/an'));
  assert.equal(x.griffe.length, 0);
  assert.equal(x.w.zaehler().ohne_wirkung, 1);
});

test('a refused gesture counts as refused', () => {
  const x = aufbau({ ergebnis: false });
  x.w.ereignis(...ziel('modul/strudel/verhalten/kopplung', 10));
  assert.deepEqual(x.w.zaehler(), { ausgefuehrt: 0, abgelehnt: 1, ohne_wirkung: 0 });
});

test('a blend target still reaches the blend', () => {
  const x = aufbau();
  x.w.ereignis(...ziel('modul/A/blend/drums', 64));
  assert.equal(x.blend.length, 1);
  assert.equal(x.griffe.length, 0);
});
