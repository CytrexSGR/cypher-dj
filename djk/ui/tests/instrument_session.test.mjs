// External instruments through the project session (spec 2026-12-23 I7, I9; plan slice 4): the input of the faster of two instruments on one cable is delayed by
// /k/container/input, and a clocked instrument sends no recording offset.
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';

const inputs = (r, ab) => r.protokoll.gesendet.slice(ab).filter((g) => g.adresse === '/k/container/input')
  .map((g) => [g.felder.container, g.felder.paar, g.felder.versatz, g.felder.verzoegerung]);
const setze = (r, platz, device) => r.s.aendern({ rev: r.projekt().rev, label: 'Test', befehle: [{ befehl: 'platz_setzen', platz, typ: 'input', device }] }, 'andreas');
const midi = (port) => ({ port, channel: 1, to: `cable ${port}` });
const lead = (samples) => ({ samples, quantum: 256, by: 'align', measured_at: 'x' });

test('two instruments on one cable: the faster input is delayed by the difference, both places are told', async (t) => {
  const r = await liveAufbau(t);
  const devices = { A: { pair: 1, midi: midi(5), lead: lead(900), latency: 700 }, B: { pair: 2, midi: midi(5), lead: lead(1400), latency: 700 } };
  r.s.inputOf = (name) => (devices[name] ? { released: false, ...devices[name] } : null);
  assert.equal((await setze(r, 1, 'A')).code, 200);
  let n = r.protokoll.gesendet.length;
  assert.equal((await setze(r, 2, 'B')).code, 200);
  assert.deepEqual(inputs(r, n).sort(), [[1, 1, 700, 500], [2, 2, 700, 0]], 'the first place learns that it now waits');
  n = r.protokoll.gesendet.length;
  devices.A.clocked = true; devices.B.clocked = true;
  await r.s.inputsChanged();
  assert.deepEqual(inputs(r, n), [[1, 1, 0, 500], [2, 2, 0, 0]], 'running on the clock: no recording offset');
  n = r.protokoll.gesendet.length;
  await r.s.inputsChanged();
  assert.deepEqual(inputs(r, n), []);
});
