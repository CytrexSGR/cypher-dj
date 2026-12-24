// Setting up an audio input once, by name (spec 2026-12-23 I2, plan slice 2), the pure part: the devices file (kind, short and long lists), the free inputs a
// card offers, the choice of a core pair for a new device, the recording offset and what the agent may not do with an unreleased device.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FORMAT, GeraeteSpeicher, standard } from '../areas/devices/store.ts';
import { setzeEingang } from '../areas/devices/change.ts';
import { cableSockets, freeInputs, freeSlots, defaultNames, masterInputs, setUpDevice, voicePairs } from '../areas/devices/setup.ts';
import { MIDI_OUT, STUDIO } from './helpers/studio_devices.mjs';
import { findInput, lockedRaise, lockedTap, recordingOffset } from '../areas/devices/place_input.ts';
import { liesDump } from '../areas/devices/pwdump.ts';
import { pultContainerPfad, pultInputPairs, pultPlaces } from '../../contract/pult.ts';

const grund = (f) => { try { f(); return null; } catch (e) { return `${e.grund}/${e.code}`; } };
const ordner = () => fs.mkdtempSync(path.join(os.tmpdir(), 'djk-setup-'));

const S8 = 'Traktor Kontrol S8';
const S8_PORTS = Array.from({ length: 10 }, (_, i) => `${S8}:capture_AUX${i}`);
const PC = 'HD Audio Controller';
const ERK = { midi: [], audio: [
  { knoten: 'alsa_input.usb-S8', beschreibung: S8, zustand: 'idle', kanaele: 10, ports: S8_PORTS, usb: { vendor: '0x17cc', produkt: '0x1370' }, positions: Array.from({ length: 10 }, (_, i) => `AUX${i}`) },
  { knoten: 'alsa_input.pci-0000_16_00.6.analog-stereo', beschreibung: PC, zustand: 'idle', kanaele: 2, ports: [`${PC}:capture_FL`, `${PC}:capture_FR`], usb: null },
  { knoten: 'cypherdj-own', beschreibung: 'own', zustand: 'idle', kanaele: 2, ports: ['own:a', 'own:b'], usb: null },
  { knoten: 'alsa_input.ambiguous', beschreibung: 'two of a name', zustand: 'idle', kanaele: 2, ports: [], usb: null },
] };

// ---------- the devices file ----------
test('an old file reads unchanged; a short list is filled up, entries behind the last pair are kept and written back', () => {
  const pfad = path.join(ordner(), 'geraete.json'), s = new GeraeteSpeicher(pfad);
  const old = standard();
  fs.writeFileSync(pfad, JSON.stringify(old));
  assert.deepEqual(s.lies(), old, 'an old file, no kind: read as it is');
  fs.writeFileSync(pfad, JSON.stringify({ ...old, eingaenge: old.eingaenge.slice(0, 2) }));
  assert.deepEqual(s.lies().eingaenge, old.eingaenge, 'two entries: the others are filled up');
  const extra = { k: pultInputPairs + 1, name: 'Later', profil: 'usb-audio', audio: { knoten: 'x', ports: ['x:a'] }, frei_fuer_cypher: false, latenz: null };
  fs.writeFileSync(pfad, JSON.stringify({ ...old, eingaenge: [...old.eingaenge, extra] }));
  const k = s.lies();
  assert.equal(k.eingaenge.length, pultInputPairs, 'only the pairs of this build are used');
  s.schreibe(setzeEingang(k, 'andreas', { k: 1, name: 'Turntable' }, ERK));
  const file = JSON.parse(fs.readFileSync(pfad, 'utf8'));
  assert.equal(file.format, FORMAT);
  assert.deepEqual(file.eingaenge[pultInputPairs], extra, 'the entry behind the last pair is still in the file');
  assert.equal(file.eingaenge[0].name, 'Turntable');
  assert.equal('weitere' in file, false);
  fs.writeFileSync(pfad, JSON.stringify({ ...old, weitere: [] }));
  assert.equal(grund(() => s.lies()), 'konfig_defekt/500', 'an unknown key stays a defect');
  fs.writeFileSync(pfad, JSON.stringify({ ...old, eingaenge: [old.eingaenge[1]] }));
  assert.equal(grund(() => s.lies()), 'konfig_defekt/500', 'a list that does not count 1, 2, 3 is a defect');
});

test('the kind of a device: stored, refused when unknown, gone with the device', () => {
  const pfad = path.join(ordner(), 'geraete.json'), s = new GeraeteSpeicher(pfad);
  const r = setUpDevice(standard(), 'andreas', { input: 'alsa_input.usb-S8#2', kind: 'mic' }, ERK, [], true);
  s.schreibe(r.konfig);
  assert.equal(s.lies().eingaenge[r.k - 1].kind, 'mic');
  const bad = standard(); bad.eingaenge[0].kind = 'drum';
  assert.equal(grund(() => s.schreibe(bad)), 'konfig_defekt/500');
  assert.equal(setzeEingang(r.konfig, 'andreas', { k: r.k, profil: null }, ERK).eingaenge[r.k - 1].kind, undefined);
});

// ---------- the free inputs of the cards ----------
test('every capture pair that carries no device, with its channels in its node; own nodes and nodes without port names are left out', () => {
  const free = freeInputs(ERK, standard(), true);
  // the S8 with ten channels: its back panel inputs by letter, the channel numbers beside them; the fifth pair is no fourth row and gets none
  assert.deepEqual(free.map((f) => [f.label, f.pair]), [['S8 input A', 'channels 1 + 2'], ['S8 input B', 'channels 3 + 4'], ['S8 input C', 'channels 5 + 6'],
    ['S8 input D', 'channels 7 + 8'], ['S8 mic (probably)', 'channels 9 + 10'], [PC, '']]);
  assert.deepEqual(free[1], { id: 'alsa_input.usb-S8#2', node: 'alsa_input.usb-S8', card: S8, label: 'S8 input B', pair: 'channels 3 + 4', s8: true, ports: S8_PORTS.slice(2, 4), channels: [2, 3] });
  // another number of channels, or another maker's card: the card and its channel numbers, no jack is claimed
  const names = (audio) => freeInputs({ midi: [], audio: [audio] }, standard(), true).map((f) => [f.label, f.pair]);
  assert.deepEqual(names({ ...ERK.audio[0], ports: S8_PORTS.slice(0, 4) }), [[S8, 'channels 1 + 2'], [S8, 'channels 3 + 4']]);
  assert.deepEqual(names({ ...ERK.audio[0], beschreibung: 'Some Interface', ports: S8_PORTS.slice(0, 3) }), [['Some Interface', 'channels 1 + 2'], ['Some Interface', 'channels 3']]);
  const used = standard();
  Object.assign(used.eingaenge[0], { profil: 'usb-audio', audio: { knoten: 'alsa_input.usb-S8', ports: S8_PORTS.slice(2, 4) } });
  assert.deepEqual(freeInputs(ERK, used, true).map((f) => f.id).includes('alsa_input.usb-S8#2'), false, 'the used pair is not offered');
  assert.equal(freeInputs(ERK, used, true).length, 5);
});

test('a test instance is never offered a real sound card', () => {
  const virtual = { knoten: 'fake_s8', beschreibung: 'fake', zustand: 'idle', kanaele: 2, ports: ['fake:a', 'fake:b'], usb: null };
  assert.deepEqual(freeInputs({ midi: [], audio: [...ERK.audio, virtual] }, standard(), false).map((f) => f.node), ['fake_s8']);
});

// ---------- a new device ----------
test('a new device takes the first free core pair and a name of its kind; the same name gets a number', () => {
  const a = setUpDevice(standard(), 'andreas', { input: 'alsa_input.usb-S8#1', kind: 'turntable' }, ERK, [], true);
  assert.deepEqual([a.k, a.name], [1, 'Turntable']);
  assert.deepEqual(a.konfig.eingaenge[0], { k: 1, name: 'Turntable', kind: 'turntable', profil: 'usb-audio', audio: { knoten: 'alsa_input.usb-S8', ports: S8_PORTS.slice(0, 2) },
    frei_fuer_cypher: false, latenz: null });
  const b = setUpDevice(a.konfig, 'andreas', { input: 'alsa_input.usb-S8#2', kind: 'turntable' }, ERK, [], true);
  assert.deepEqual([b.k, b.name], [2, 'Turntable 2']);
  assert.equal(defaultNames(b.konfig).turntable, 'Turntable 3');
  assert.equal(defaultNames(b.konfig).instrument, 'Synth');
  const c = setUpDevice(b.konfig, 'andreas', { input: 'alsa_input.pci-0000_16_00.6.analog-stereo#1', kind: 'instrument', name: '  Turntable  ' }, ERK, [], true);
  assert.deepEqual([c.name, c.konfig.eingaenge[2].profil], ['Turntable 3', 'pc-eingang'], 'names stay one of a kind, the profile is the one of the card');
  assert.equal(findInput(c.konfig, 'Turntable 2').pair, 2);
});

test('the pair of the voice player is never taken; all pairs taken is refused; only the human sets a device up', () => {
  assert.deepEqual(voicePairs('# x\nstimme_eingang = 1   # voice\n'), [1]);
  assert.deepEqual(voicePairs('stimme_eingang = 0'), []);
  assert.deepEqual(voicePairs(''), []);
  assert.equal(setUpDevice(standard(), 'andreas', { input: 'alsa_input.usb-S8#1', kind: 'line' }, ERK, [1], true).k, 2);
  assert.equal(freeSlots(standard(), [1]), pultInputPairs - 1);
  let k = standard();
  for (let i = 1; i <= pultInputPairs; i++) k = setUpDevice(k, 'andreas', { input: `alsa_input.usb-S8#${i}`, kind: 'line' }, ERK, [], true).konfig;
  assert.equal(freeSlots(k, []), 0);
  assert.equal(grund(() => setUpDevice(k, 'andreas', { input: `alsa_input.usb-S8#${pultInputPairs + 1}`, kind: 'line' }, ERK, [], true)), 'kein_eingang_frei/409');
  assert.equal(grund(() => setUpDevice(standard(), 'cypher', { input: 'alsa_input.usb-S8#1', kind: 'line' }, ERK, [], true)), 'nur_andreas/403');
  assert.equal(grund(() => setUpDevice(standard(), 'andreas', { input: 'gone#1', kind: 'line' }, ERK, [], true)), 'geraet_nicht_da/409');
  assert.equal(grund(() => setUpDevice(standard(), 'andreas', { input: 'alsa_input.usb-S8#1', kind: 'kazoo' }, ERK, [], true)), 'argument_ungueltig/400');
  assert.equal(grund(() => setUpDevice(standard(), 'andreas', { input: 'alsa_input.usb-S8#1', kind: 'line', name: 'x'.repeat(41) }, ERK, [], true)), 'argument_ungueltig/400');
});

test('pw-dump names the channels of a source with more than two', () => {
  const port = (id, node, name, channel) => ({ id, type: 'PipeWire:Interface:Port', info: { props: { 'node.id': node, 'port.id': id, 'port.direction': 'out', 'port.name': name, 'audio.channel': channel, 'format.dsp': '32 bit float mono audio' } } });
  const e = liesDump([{ id: 1, type: 'PipeWire:Interface:Node', info: { props: { 'media.class': 'Audio/Source', 'node.name': 'n', 'node.description': 'Card' } } },
    ...[0, 1, 2, 3].map((i) => port(10 + i, 1, `capture_AUX${i}`, `AUX${i}`))]);
  assert.deepEqual(e.audio[0].positions, ['AUX0', 'AUX1', 'AUX2', 'AUX3']);
});

// ---------- the MIDI sockets a cable can go to ----------
const shown = (list) => list.filter((c) => c.socket).map((c) => c.label);
const out = (name) => `Midi-Bridge:${name} (playback)`;

test('only a socket an instrument can hang on is shown: a known controller, a controller in use and a software port are not', () => {
  const list = cableSockets(STUDIO, standard());
  assert.equal(list.length, MIDI_OUT.length, 'nothing is dropped, the rest is folded away');
  assert.deepEqual(shown(list), ['LC3 1: To DIN Out', 'LC3 1: To DIN Out 2', 'Traktor Kontrol S8: MIDI 1 (DIN out)']);
  assert.deepEqual(list.filter((c) => c.preset).map((c) => c.label), ['Traktor Kontrol S8: MIDI 1 (DIN out)'], 'the DIN output of the S8 is chosen already');
});

test('one socket left is chosen; no socket chooses nothing', () => {
  const only = (...names) => ({ midi: [], audio: [], midi_out: names.map((n) => ({ port: out(n), alias: n })) });
  assert.deepEqual(cableSockets(only('LPD8: MIDI 1', 'UM-ONE MIDI 1'), standard()).map((c) => [c.label, c.socket, c.preset]),
    [['LPD8: MIDI 1', false, false], ['UM-ONE MIDI 1', true, true]]);
  assert.deepEqual(cableSockets(only('LPD8: MIDI 1', 'Midi Through: Port-0'), standard()).map((c) => [c.socket, c.preset]), [[false, false], [false, false]]);
});

test('a port the studio uses as a controller is folded away; a cable an instrument hangs on is always shown', () => {
  const erk = { midi: [], audio: [], midi_out: ['Some Keyboard MIDI 1', 'UM-ONE MIDI 1', 'LPD8: MIDI 1'].map((n) => ({ port: out(n), alias: n })) };
  const k = standard();
  k.controller = [{ platz: 2, port: 'Midi-Bridge:Some Keyboard MIDI 1 (capture)' }];
  assert.deepEqual(shown(cableSockets(erk, k)), ['UM-ONE MIDI 1']);
  k.eingaenge[0].midi_out = { to: out('LPD8: MIDI 1'), channel: 1, port: 5 };
  assert.deepEqual(cableSockets(erk, k).map((c) => [c.label, c.socket, c.in_use]), [['Some Keyboard MIDI 1', false, false], ['UM-ONE MIDI 1', true, false], ['LPD8: MIDI 1', true, true]]);
});

const S8_DIN = out('Traktor Kontrol S8: MIDI 1');
const cabled = (...cables) => {
  const k = standard();
  cables.forEach(([to, port], i) => { k.eingaenge[i].midi_out = { to, channel: 1, port }; });
  return k;
};
const picks = (list) => list.filter((c) => c.preset).map((c) => c.to);

test('a cable that carries an instrument is not chosen again: the next free socket is', () => {
  const list = cableSockets(STUDIO, cabled([S8_DIN, 5]));
  assert.deepEqual(picks(list), [out('LC3 1: To DIN Out')]);
  assert.deepEqual(list.filter((c) => c.in_use).map((c) => c.to), [S8_DIN]);
  assert.deepEqual(list.filter((c) => c.full), [], 'one device port of the core is still free');
  const only = { midi: [], audio: [], midi_out: [{ port: S8_DIN, alias: '' }] };
  assert.deepEqual(picks(cableSockets(only, cabled([S8_DIN, 5]))), [], 'sharing a cable over MIDI Thru is a choice, never the default');
});

test('with both device ports of the core taken no other cable is offered or chosen', () => {
  const taken = [out('LC3 1: To DIN Out'), out('LC3 1: To DIN Out 2')];
  const list = cableSockets(STUDIO, cabled([taken[0], 5], [taken[1], 6]));
  assert.deepEqual(picks(list), []);
  assert.deepEqual(list.filter((c) => !c.full).map((c) => c.to), taken, 'only the cables in use can be shared');
});

test('the DIN output of the S8 says that it is one', () => {
  const labels = Object.fromEntries(cableSockets(STUDIO, standard()).map((c) => [c.to, c.label]));
  assert.equal(labels[S8_DIN], 'Traktor Kontrol S8: MIDI 1 (DIN out)');
  assert.equal(labels[out('LC3 1: To DIN Out')], 'LC3 1: To DIN Out', 'a port that names it already is left as it is');
});

test('the card behind a sink name, also with the number PipeWire appends to a name taken twice', () => {
  const card = 'alsa_input.usb-Native_Instruments_Traktor_Kontrol_S8-00.';
  const sink = 'alsa_output.usb-Native_Instruments_Traktor_Kontrol_S8-00.analog-surround-40';
  for (const name of [`${sink}:playback_F`, `${sink}.2:playback_F`, `${sink}.3`]) assert.equal(masterInputs(name), card, name);
  assert.equal(masterInputs('alsa_output.pci-0000_16_00.6.iec958-stereo:playback_FL'), 'alsa_input.pci-0000_16_00.6.');
  assert.equal(masterInputs('cypher_stumm:playback_F'), null);
});

// ---------- the recording offset (spec I9) ----------
test('the recording offset is the measured latency of the input plus what the core delays its master; zero without a measurement', () => {
  assert.equal(recordingOffset({ pair: 1, released: false, latency: 300 }, 144), 444);
  assert.equal(recordingOffset({ pair: 1, released: false, latency: 300 }, null), 300);
  assert.equal(recordingOffset({ pair: 1, released: false, latency: null }, 144), 0);
  assert.equal(recordingOffset(null, 144), 0);
  assert.equal(recordingOffset({ pair: 1, released: false, latency: 48000 }, 500), 48000, 'the range of /k/container/input');
});

// ---------- the agent and an unreleased device (spec I12) ----------
const [STRIP, FREE, NO_INPUT] = pultContainerPfad;
const project = { live: true, plaetze: Array.from({ length: pultPlaces }, (_, i) => (i === 0 ? { typ: 'input', device: 'Mic' } : i === 1 ? { typ: 'input', device: 'Deck' } : { typ: 'leer' })) };
const inputOf = (name) => (name === 'Mic' ? { pair: 1, released: false, latency: null } : name === 'Deck' ? { pair: 2, released: true, latency: null } : null);

test('the agent may turn an unreleased input down, never up: fader, trim and PFL', () => {
  const at = { [`${STRIP}/fader`]: -200 };
  for (const [pfad, nach] of [[`${STRIP}/fader`, 0], [`${STRIP}/fader`, -60], [`${STRIP}/trim`, 6], [`${STRIP}/trim_auto`, 3], [`${STRIP}/pfl`, 1]]) assert.equal(lockedRaise(project, inputOf, at, pfad, nach), 1, `${pfad} ${nach}`);
  assert.equal(lockedRaise(project, inputOf, {}, `${STRIP}/fader`, 0), 1, 'a fader never reported stands at its closed default');
  assert.equal(lockedRaise(project, inputOf, { [`${STRIP}/fader`]: 0 }, `${STRIP}/fader`, -12), null, 'down is free');
  assert.equal(lockedRaise(project, inputOf, { [`${STRIP}/pfl`]: 1 }, `${STRIP}/pfl`, 0), null);
  assert.equal(lockedRaise(project, inputOf, at, `${STRIP}/eq/hoch`, 6), null, 'an EQ opens nothing');
  assert.equal(lockedRaise(project, inputOf, at, `${FREE}/fader`, 0), null, 'a released device is free');
  assert.equal(lockedRaise(project, inputOf, at, `${NO_INPUT}/fader`, 0), null, 'no input on that place');
  assert.equal(lockedRaise({ ...project, live: false }, inputOf, at, `${STRIP}/fader`, 0), null);
  assert.equal(lockedRaise(project, () => null, at, `${STRIP}/fader`, 0), 1, 'a device that is not set up is not released');
});

test('the agent may not record an unreleased input', () => {
  assert.equal(lockedTap(project, inputOf, 'container/1'), 1);
  assert.equal(lockedTap(project, inputOf, 'container/1/vor_fader'), 1);
  assert.equal(lockedTap(project, inputOf, 'container/2'), null);
  assert.equal(lockedTap(project, inputOf, 'master'), null);
});
