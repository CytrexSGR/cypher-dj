// A sound card with more than one capture pair (the Traktor Kontrol S8 records ten channels): the recognition lists the pairs of a source, the assignment
// takes the pair that is asked for (default: the first), and the panel of the devices offers the choice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { liesDump, capturePairs } from '../areas/devices/pwdump.ts';
import { setzeEingang } from '../areas/devices/change.ts';
import { GeraeteFehler, standard } from '../areas/devices/store.ts';
import { zeileHtml } from '../public/production/devices.js';

const S8 = 'alsa_input.usb-Native_Instruments_Traktor_Kontrol_S8.multichannel-input';
const AUX = Array.from({ length: 10 }, (_, i) => `S8:capture_AUX${i}`);
const knoten = { id: 5, type: 'PipeWire:Interface:Node', info: { state: 'idle', props: { 'node.name': S8, 'node.description': 'S8', 'media.class': 'Audio/Source', 'audio.channels': 10 } } };
const DUMP = [knoten, ...AUX.map((_p, i) => ({ id: 20 + i, type: 'PipeWire:Interface:Port',
  info: { props: { 'node.id': 5, 'port.id': i, 'port.name': `capture_AUX${i}`, 'port.direction': 'out', 'format.dsp': '32 bit float mono audio' } } }))];
const ERK = { audio: [{ knoten: S8, beschreibung: 'S8', zustand: 'idle', kanaele: 10, ports: AUX, usb: { vendor: '0x17cc', produkt: '0x1370' } }], midi: [] };
const grund = (f) => { try { f(); } catch (e) { return e instanceof GeraeteFehler ? e.grund : String(e); } return null; };

test('a source of ten channels has five pairs; one channel is one pair of one', () => {
  assert.deepEqual(capturePairs(AUX).map((p) => p.join('+'))[2], 'S8:capture_AUX4+S8:capture_AUX5');
  assert.equal(capturePairs(AUX).length, 5);
  assert.deepEqual(capturePairs(['m:mono']), [['m:mono']]);
  assert.deepEqual(capturePairs([]), []);
  assert.deepEqual(liesDump(DUMP).audio[0].pairs, capturePairs(AUX));
});

test('the assignment takes the first pair unless one is asked for; another pair is another device (release and latency drop)', () => {
  let k = setzeEingang(standard(), 'andreas', { k: 1, profil: 'usb-audio', name: 'Turntable' }, ERK);
  assert.deepEqual(k.eingaenge[0].audio, { knoten: S8, ports: AUX.slice(0, 2) });
  k = setzeEingang(k, 'andreas', { k: 2, profil: 'usb-audio', name: 'Electribe SX', pair: 3 }, ERK);
  assert.deepEqual(k.eingaenge[1].audio, { knoten: S8, ports: ['S8:capture_AUX4', 'S8:capture_AUX5'] });
  k = setzeEingang(k, 'andreas', { k: 2, frei_fuer_cypher: true }, ERK);
  k = setzeEingang(k, 'andreas', { k: 2, profil: 'usb-audio', knoten: S8, pair: 4 }, ERK);
  assert.deepEqual([k.eingaenge[1].audio.ports, k.eingaenge[1].frei_fuer_cypher], [['S8:capture_AUX6', 'S8:capture_AUX7'], false]);
  k = setzeEingang(k, 'andreas', { k: 2, profil: 'usb-audio', knoten: S8 }, ERK);
  assert.deepEqual(k.eingaenge[1].audio.ports, AUX.slice(0, 2), 'without pair the first one, as before');
});

test('a pair the device does not have, or a pair together with explicit ports, is refused', () => {
  for (const pair of [0, 6, 1.5, '2']) assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: 1, profil: 'usb-audio', pair }, ERK)), 'argument_ungueltig', String(pair));
  assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: 1, profil: 'usb-audio', pair: 1, ports: ['a:b'] }, ERK)), 'argument_ungueltig');
  assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: 1, pair: 1 }, ERK)), 'argument_ungueltig', 'only with a profile');
});

test('the panel offers the pair of a card with more than one', () => {
  const zeile = { k: 2, name: 'Electribe SX', profil: 'usb-audio', audio: { knoten: S8, ports: ['S8:capture_AUX4', 'S8:capture_AUX5'] }, da: true, verbunden: true, frei_fuer_cypher: false, latenz: null };
  const html = zeileHtml(zeile, [{ id: 'usb-audio', name: 'USB audio interface', audio: true }], 'ok', 0, [{ knoten: S8, pairs: capturePairs(AUX) }]);
  assert.match(html, /<select data-pair="2"[^>]*>/);
  assert.match(html, /<option value="3" selected>channels 5 \+ 6<\/option>/);
  assert.equal((html.match(/channels \d+ \+ \d+/g) ?? []).length, 5);
  const einzeln = zeileHtml(zeile, [], 'ok', 0, [{ knoten: S8, pairs: [AUX.slice(0, 2)] }]);
  assert.ok(!einzeln.includes('data-pair'), 'one pair is no choice');
});
