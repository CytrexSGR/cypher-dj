// External instruments, the page server's model (spec 2026-12-23 I2, I5, I6, I7, I9; plan slices 3 and 4): the MIDI cable and the lead in geraete.json,
// the device port a cable gets, the edge file for the core, the offset of a recording and the delay of the faster of two instruments on one cable.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GeraeteFehler, pruefeKonfig, standard } from '../areas/devices/store.ts';
import { setzeEingang, setzeLead, setzeMidiOut } from '../areas/devices/change.ts';
import { setUpDevice } from '../areas/devices/setup.ts';
import { baueKantenText } from '../areas/devices/edges.ts';
import { liesDump } from '../areas/devices/pwdump.ts';
import { findInput, inputDelay, recordingOffset } from '../areas/devices/place_input.ts';
import { pultDevicePorts } from '../../contract/pult.ts';

const [P1, P2] = pultDevicePorts;
const S8 = 'Midi-Bridge:Traktor Kontrol S8 MIDI 1 (playback)', USB = 'Midi-Bridge:UM-ONE MIDI 1 (playback)', THIRD = 'Midi-Bridge:Other MIDI 1 (playback)';
const ERK = { midi: [], midi_out: [{ port: S8, alias: 's8' }, { port: USB, alias: 'um' }, { port: THIRD, alias: 'x' }],
  audio: [{ knoten: 'alsa_input.usb-S8', beschreibung: 'Traktor Kontrol S8', zustand: 'idle', kanaele: 8, usb: { vendor: '0x17cc', produkt: '0x1370' },
    ports: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => `S8:capture_AUX${i}`) }] };
const wirft = (grund, f) => assert.throws(f, (e) => e instanceof GeraeteFehler && e.grund === grund, grund);
// a studio with `n` instruments on the first n input pairs
function mit(n, kind = 'instrument') {
  let k = standard();
  for (let i = 1; i <= n; i++) k = setUpDevice(k, 'andreas', { input: `alsa_input.usb-S8#${i}`, kind, name: `Box ${i}` }, ERK, [], true).konfig;
  return k;
}
const lead = (samples, quantum = 256) => ({ samples, quantum, by: 'align', measured_at: '2026-12-23T00:00:00.000Z' });

test('the MIDI cable of an instrument: only the owner, a device port per cable, channel 1 by default', () => {
  let k = mit(3);
  wirft('nur_andreas', () => setzeMidiOut(k, 'cypher', { k: 1, to: S8 }));
  wirft('eingang_leer', () => setzeMidiOut(k, 'andreas', { k: 4, to: S8 }));
  wirft('argument_ungueltig', () => setzeMidiOut(k, 'andreas', { k: 1, to: 'a\tb' }));
  wirft('argument_ungueltig', () => setzeMidiOut(k, 'andreas', { k: 1, to: S8, channel: 17 }));
  k = setzeMidiOut(k, 'andreas', { k: 1, to: S8 });
  assert.deepEqual(k.eingaenge[0].midi_out, { to: S8, channel: 1, port: P1 });
  k = setzeMidiOut(k, 'andreas', { k: 2, to: USB, channel: 10 });
  assert.deepEqual(k.eingaenge[1].midi_out, { to: USB, channel: 10, port: P2 });
  wirft('midi_port_taken', () => setzeMidiOut(k, 'andreas', { k: 3, to: THIRD }));   // two device ports, two cables
  assert.deepEqual(setzeMidiOut(k, 'andreas', { k: 3, to: S8 }).eingaenge[2].midi_out, { to: S8, channel: 1, port: P1 }, 'the same cable, the same port (MIDI Thru)');
  assert.deepEqual(setzeMidiOut(k, 'andreas', { k: 2, to: THIRD }).eingaenge[1].midi_out, { to: THIRD, channel: 10, port: P2 }, 'another cable for the one device keeps its port and channel');
  assert.equal(setzeMidiOut(k, 'andreas', { k: 2, to: null }).eingaenge[1].midi_out, undefined);
});

test('the lead belongs to the device and its cable', () => {
  let k = setzeMidiOut(mit(1), 'andreas', { k: 1, to: S8 });
  wirft('nur_andreas', () => setzeLead(k, 'cypher', 1, lead(300)));
  k = setzeLead(k, 'andreas', 1, lead(300));
  assert.deepEqual(k.eingaenge[0].lead, lead(300));
  assert.equal(setzeMidiOut(k, 'andreas', { k: 1, to: S8, channel: 3 }).eingaenge[0].lead.samples, 300, 'another channel on the same cable keeps it');
  assert.equal(setzeMidiOut(k, 'andreas', { k: 1, to: USB }).eingaenge[0].lead, undefined, 'another cable, measured again');
  assert.equal(setzeMidiOut(k, 'andreas', { k: 1, to: null }).eingaenge[0].lead, undefined);
  wirft('argument_ungueltig', () => setzeLead(mit(1), 'andreas', 1, lead(300)));   // no cable, nothing to send early
  wirft('argument_ungueltig', () => setzeLead(k, 'andreas', 1, lead(24001)));
  for (const profil of [null]) {
    const weg = setzeEingang(k, 'andreas', { k: 1, profil }, ERK).eingaenge[0];
    assert.deepEqual([weg.midi_out, weg.lead], [undefined, undefined]);
  }
});

test('geraete.json: cable and lead are read back and checked strictly', () => {
  const k = setzeLead(setzeMidiOut(mit(2), 'andreas', { k: 1, to: S8 }), 'andreas', 1, lead(300));
  assert.deepEqual(pruefeKonfig(JSON.parse(JSON.stringify(k))).eingaenge[0].midi_out, { to: S8, channel: 1, port: P1 });
  const kaputt = (f) => { const j = structuredClone(k); f(j.eingaenge); wirft('konfig_defekt', () => pruefeKonfig(j)); };
  kaputt((e) => { e[0].midi_out.channel = 0; });
  kaputt((e) => { e[0].midi_out.port = 1; });
  kaputt((e) => { e[1].midi_out = { to: USB, channel: 1, port: P1 }; });   // one port, two cables
  kaputt((e) => { e[1].midi_out = { to: S8, channel: 1, port: P2 }; });    // one cable, two ports
  kaputt((e) => { delete e[0].midi_out; });                                // a lead without a cable
  kaputt((e) => { e[0].lead.samples = -1; });
  kaputt((e) => { e[0].lead.by = 'guess'; });
  kaputt((e) => { e[2].midi_out = { to: S8, channel: 1, port: P1 }; });    // a cable without a device
});

test('setting an instrument up names the cable in the same call', () => {
  const r = setUpDevice(standard(), 'andreas', { input: 'alsa_input.usb-S8#1', kind: 'instrument', midi_to: S8, midi_channel: 4 }, ERK, [], true);
  assert.deepEqual(r.konfig.eingaenge[0].midi_out, { to: S8, channel: 4, port: P1 });
  wirft('argument_ungueltig', () => setUpDevice(standard(), 'andreas', { input: 'alsa_input.usb-S8#1', kind: 'mic', midi_to: S8 }, ERK, [], true));
});

test('the edge file wires each device port to its cable once; a test instance wires no real device', () => {
  let k = setzeMidiOut(setzeMidiOut(mit(2), 'andreas', { k: 1, to: S8 }), 'andreas', { k: 2, to: S8 });
  const zeilen = (t) => t.split('\n').filter((z) => z.startsWith('midi_aus_'));
  assert.deepEqual(zeilen(baueKantenText(k, true)), [`midi_aus_${P1}\t${S8}`]);
  assert.deepEqual(zeilen(baueKantenText(k, false)), []);
  k = setzeMidiOut(k, 'andreas', { k: 2, to: 'cypherdj-pruef:midi_in' });
  assert.deepEqual(zeilen(baueKantenText(k, false)), [`midi_aus_${P2}\tcypherdj-pruef:midi_in`], 'what a test put up itself is wired');
});

test('detection lists the MIDI sockets a cable can go to', () => {
  const port = (id, node, name, direction) => ({ id, type: 'PipeWire:Interface:Port', info: { props: { 'node.id': node, 'port.name': name, 'port.direction': direction, 'format.dsp': '8 bit raw midi', 'port.physical': true } } });
  const knoten = (id, name) => ({ id, type: 'PipeWire:Interface:Node', info: { props: { 'node.name': name } } });
  const e = liesDump([knoten(1, 'Midi-Bridge'), knoten(2, 'cypherdj-kern'), port(10, 1, 'S8 MIDI 1 (playback)', 'in'), port(11, 1, 'S8 MIDI 1 (capture)', 'out'), port(12, 2, 'midi_ein_1', 'in')]);
  assert.deepEqual(e.midi_out.map((m) => m.port), ['Midi-Bridge:S8 MIDI 1 (playback)']);
  assert.deepEqual(e.midi.map((m) => m.port), ['Midi-Bridge:S8 MIDI 1 (capture)']);
});

test('a clocked instrument is recorded without an offset, one played by hand with its round trip', () => {
  let k = setzeMidiOut(mit(1), 'andreas', { k: 1, to: S8, channel: 2 });
  k.eingaenge[0].latenz = { samples: 700, streuung: 1, min: 699, max: 701, laeufe: 50, quantum: 256, rate: 48000, art: 'kabel', gemessen_am: 'x' };
  k = setzeLead(k, 'andreas', 1, lead(900));
  const i = findInput(k, 'Box 1');
  assert.deepEqual([i.midi, i.lead], [{ port: P1, channel: 2, to: S8 }, lead(900)]);
  assert.equal(recordingOffset(i, 84), 784);
  assert.equal(recordingOffset({ ...i, clocked: true }, 84), 0);
});

test('two instruments on one cable: the faster input waits for the slower one, at most 100 ms', () => {
  let k = setzeMidiOut(setzeMidiOut(mit(2), 'andreas', { k: 1, to: S8 }), 'andreas', { k: 2, to: S8 });
  const places = [{ typ: 'input', device: 'Box 1', pair: 1 }, { typ: 'empty' }, { typ: 'input', device: 'Box 2', pair: 2 }];
  const of = (c) => (d, h) => findInput(c, d, h);
  const delays = (c) => places.map((_, i) => inputDelay(places, i + 1, of(c)));
  assert.deepEqual(delays(k), [0, 0, 0], 'nothing measured');
  k = setzeLead(k, 'andreas', 1, lead(1000));
  assert.deepEqual(delays(k), [0, 0, 0], 'one of the two measured: nothing to compare with');
  k = setzeLead(k, 'andreas', 2, lead(1400));
  assert.deepEqual(delays(k), [400, 0, 0]);
  assert.deepEqual(delays(setzeLead(k, 'andreas', 2, lead(9000))), [4800, 0, 0]);
  const apart = setzeLead(setzeMidiOut(k, 'andreas', { k: 2, to: USB }), 'andreas', 2, lead(1400));
  assert.deepEqual(delays(apart), [0, 0, 0], 'a cable each needs no delay');
});
