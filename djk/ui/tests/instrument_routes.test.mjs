// External instruments on the real in-process page server (spec 2026-12-23; plan slices 3 and 4): an instrument is set up with its MIDI cable, the cable stands
// in the edge file of the core, a place with it turns the clock of its device port on, /lage says how it runs, and its routes are there.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer, hol } from './support/echter_server.mjs';
import { pultDevicePorts } from '../../contract/pult.ts';

belegeTestInstanz();
const T = { timeout: 60000 };
const [P1] = pultDevicePorts;
const CABLE = 'Midi-Bridge:Traktor Kontrol S8 MIDI 1 (playback)';
const ERK = { midi: [], midi_out: [{ port: 'Midi-Bridge:Midi Through: Port-0 (playback)', alias: 't' }, { port: CABLE, alias: 's8' }],
  audio: [{ knoten: 'alsa_input.usb-S8', beschreibung: 'Traktor Kontrol S8', zustand: 'idle', kanaele: 4, usb: { vendor: '0x17cc', produkt: '0x1370' },
    ports: [0, 1, 2, 3].map((i) => `S8:capture_AUX${i}`), positions: [0, 1, 2, 3].map((i) => `AUX${i}`) }] };
const lauscher = { levels: (sources) => new Map(sources.map((s) => [s.node, Array.from({ length: s.channels }, () => ({ now_db: -95, max_db: -92 }))])), stop() {}, running: () => [] };

async function bis(f, ms = 5000) { const ende = Date.now() + ms; let x; while (!(x = await f()) && Date.now() < ende) await new Promise((r) => setTimeout(r, 20)); return x; }

test('an instrument with its cable: offered at setup, wired, clocked on its place, shown in /lage', T, async (t) => {
  const kanten = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ir1-')), 'kanten');
  const s = await echterServer(t, 'ir1', 9, { erkenne: async () => ERK, echteGeraete: true, lauscher, kantenPfad: kanten });
  await s.o.proj.sitzung.liveOeffnen('andreas');
  let r = await s.post('/geraete/lauschen', {});
  assert.deepEqual(r.j.cables.map((c) => [c.label, c.preset, c.in_use]), [['Midi Through: Port-0', false, false], ['Traktor Kontrol S8 MIDI 1 (DIN out)', true, false]], JSON.stringify(r.j));
  r = await s.post('/geraete/neu', { input: 'alsa_input.usb-S8#2', kind: 'instrument', name: 'Electribe SX', midi_to: CABLE });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(fs.readFileSync(kanten, 'utf8').includes(`midi_aus_${P1}\t${CABLE}\n`));
  assert.deepEqual((await s.post('/geraete/midi_out', { k: 1, to: CABLE, channel: 10 }, { 'x-djk-quelle': 'cypher' })).j.fehler, 'nur_andreas');
  assert.equal((await s.post('/geraete/midi_out', { k: 1, to: CABLE, channel: 10 })).code, 200);
  s.o.stand.regler['deck/1/fader'] = -200;
  assert.equal((await s.post('/plaetze', { platz: 1, typ: 'input', device: 'Electribe SX' })).code, 200);
  const sent = (adresse) => s.log.filter((z) => z.typ === 'an_kern' && z.adresse === adresse).map((z) => z.felder ?? z);
  assert.ok(await bis(() => sent('/k/ext/clock').length), JSON.stringify(s.log.filter((z) => z.typ === 'an_kern').slice(-5)));
  s.o.vomKern({ adresse: '/zustand/kern', felder: { quantum: 256, ki_gestoppt: 0, generation: 0 } });
  s.o.vomKern({ adresse: '/e/ext', felder: { port: P1, uhr: 1, lauf: 2, lead: 0 } });
  const l = await s.lage();
  assert.deepEqual(l.inputs, [{ platz: 1, device: 'Electribe SX', pair: 1, kind: 'instrument', unaligned: true, instrument: { run: 'running', channel: 10, lead_ms: null, by: null, outdated: false } }]);
  r = await s.post('/instrument/lead', { platz: 1, ms: 10 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual((await s.lage()).inputs[0].instrument, { run: 'running', channel: 10, lead_ms: 10, by: 'hand', outdated: false });
  assert.equal((await s.lage()).inputs[0].unaligned, undefined, 'a lead stands for the latency of a clocked instrument');
  r = await s.post('/instrument/run', { platz: 1, an: true });
  assert.deepEqual([r.code, r.j.fehler], [409, 'kern_still'], 'no core in this test');
});
