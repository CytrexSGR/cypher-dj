// What a place gets from its input device (plan slice 2): the recording offset on /k/container/input (the measured latency of the input plus what the core
// delays its master, spec I9) and, for a microphone, the gate of the strip (switched on with it, off when it leaves).
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { warteBis } from './support/proj_context.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer } from './support/echter_server.mjs';

belegeTestInstanz();

const inputs = (r, ab = 0) => r.protokoll.gesendet.slice(ab).filter((g) => g.adresse === '/k/container/input').map((g) => [g.felder.container, g.felder.paar, g.felder.versatz]);
const setze = (r, platz, device) => r.s.aendern({ rev: r.projekt().rev, label: 'Test', befehle: [{ befehl: 'platz_setzen', platz, typ: 'input', device }] }, 'andreas');

test('the measured latency plus the master delay goes out as the recording offset, again when the delay changes; zero without a measurement', async (t) => {
  const r = await liveAufbau(t);
  const liste = { Mic: { pair: 2, released: false, latency: 300 }, Deck: { pair: 3, released: false, latency: null } };
  r.s.inputOf = (name) => liste[name] ?? null;
  r.vomKern('/zustand/rec', { status: 0, ausgang_vorhalt: 144 });
  const n = r.protokoll.gesendet.length;
  assert.equal((await setze(r, 1, 'Mic')).code, 200);
  assert.equal((await setze(r, 2, 'Deck')).code, 200);
  assert.deepEqual(inputs(r, n), [[1, 2, 444], [2, 3, 0]]);
  let m = r.protokoll.gesendet.length;
  r.vomKern('/zustand/rec', { status: 0, ausgang_vorhalt: 144 });
  r.vomKern('/zustand/rec', { status: 0, ausgang_vorhalt: 200 });
  assert.ok(await warteBis(() => inputs(r, m).length === 1, 5000), JSON.stringify(inputs(r, m)));
  assert.deepEqual(inputs(r, m), [[1, 2, 500]]);
  m = r.protokoll.gesendet.length;
  liste.Mic.latency = null;   // another device, or the measurement gone
  await r.s.inputsChanged();
  assert.deepEqual(inputs(r, m), [[1, 2, 0]]);
});

test('undo and redo of the agent bring no unreleased input back onto a place (spec I12)', async (t) => {
  const r = await liveAufbau(t);
  const liste = { Mic: { pair: 1, released: false, latency: null } };
  r.s.inputOf = (name) => liste[name] ?? null;
  assert.equal((await setze(r, 1, 'Mic')).code, 200);
  await r.aendern([{ befehl: 'platz_setzen', platz: 1, typ: 'leer' }]);
  const n = r.protokoll.gesendet.length;
  const x = await r.fehl(() => r.s.umkehr('undo', { rev: r.projekt().rev }, 'cypher'));
  assert.deepEqual([x.code, x.fehler], [409, 'eingang_nicht_frei']);
  assert.equal(r.projekt().plaetze[0].typ, 'leer', 'nothing changed');
  assert.deepEqual(inputs(r, n), [], 'nothing went to the core');
  assert.equal((await r.s.umkehr('undo', { rev: r.projekt().rev }, 'andreas')).code, 200, 'the human may');
  assert.equal((await r.s.umkehr('undo', { rev: r.projekt().rev }, 'cypher')).code, 200, 'taking it off again is free');
  assert.equal((await r.fehl(() => r.s.umkehr('redo', { rev: r.projekt().rev }, 'cypher'))).fehler, 'eingang_nicht_frei');
  liste.Mic.released = true;
  assert.equal((await r.s.umkehr('redo', { rev: r.projekt().rev }, 'cypher')).code, 200, 'released: the agent may');
});

// ---------- the gate of a microphone ----------
const T = { timeout: 60000 };
const S8 = 'Traktor Kontrol S8';
const ERK = { midi: [], audio: [{ knoten: 'alsa_input.usb-S8', beschreibung: S8, zustand: 'idle', kanaele: 4, usb: null, ports: [0, 1, 2, 3].map((i) => `${S8}:c${i}`) }] };

test('a microphone on a place switches its gate on; it goes off again when the microphone leaves; another device leaves the gate alone', T, async (t) => {
  const s = await echterServer(t, 'ss1', 9, { erkenne: async () => ERK, echteGeraete: true, lauscher: { levels: () => new Map() } });
  await s.o.proj.sitzung.liveOeffnen('andreas');
  const gate = [];
  const send = s.o.kern.sende.bind(s.o.kern);
  s.o.kern.sende = (address, f) => {
    const r = send(address, f);
    if (address === '/k/teil' && /\/gate\/an$/.test(f.pfad)) { gate.push([f.pfad, f.nach]); s.o.stand.regler[f.pfad] = f.nach; }
    if (f && f.id !== undefined) setImmediate(() => s.o.vomKern({ adresse: '/q', felder: { id: f.id, quelle: f.quelle, status: 3, ist_sample: 0, ist_beat: 0, grund: '' } }));
    return r;
  };
  for (const [input, kind] of [['alsa_input.usb-S8#1', 'mic'], ['alsa_input.usb-S8#2', 'turntable']]) assert.equal((await s.post('/geraete/neu', { input, kind })).code, 200);
  s.o.stand.regler['deck/1/fader'] = -200;
  const platz = async (body) => { const r = await s.post('/plaetze', { platz: 1, ...body }); assert.equal(r.code, 200, JSON.stringify(r.j)); };
  await platz({ typ: 'input', device: 'Turntable' });
  assert.deepEqual(gate, [], 'a turntable has no gate');
  await platz({ typ: 'input', device: 'Microphone' });
  assert.deepEqual(gate, [['deck/1/gate/an', 1]]);
  await platz({ typ: 'input', device: 'Turntable' });
  assert.deepEqual(gate, [['deck/1/gate/an', 1], ['deck/1/gate/an', 0]]);
  await platz({ typ: 'input', device: 'Microphone' });
  await platz({ typ: 'leer' });
  assert.deepEqual(gate.slice(2), [['deck/1/gate/an', 1], ['deck/1/gate/an', 0]]);
});
