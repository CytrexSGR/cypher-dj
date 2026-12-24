// Setting up an input on the real in-process server (plan slice 2): the levels of the free inputs, one call that sets a device up by name, the device is still
// there after a restart, and the agent can open or record an unreleased input by no route: /regler, /spur, /loopdeck/mitschnitt, /loop rec, /plaetze.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Listener } from '../areas/devices/listen.ts';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer, hol } from './support/echter_server.mjs';

belegeTestInstanz();
const T = { timeout: 60000 };
const CYPHER = { 'x-djk-quelle': 'cypher' };

const S8 = 'Traktor Kontrol S8';
const ERK = { midi: [], audio: [{ knoten: 'alsa_input.usb-S8', beschreibung: S8, zustand: 'idle', kanaele: 6, usb: { vendor: '0x17cc', produkt: '0x1370' },
  ports: [0, 1, 2, 3, 4, 5].map((i) => `${S8}:capture_AUX${i}`), positions: [0, 1, 2, 3, 4, 5].map((i) => `AUX${i}`) }] };
// the listener double: what was asked, and levels per channel (socket pair 3 + 4 moves)
function lauscher() {
  const asked = [];
  return { asked, levels(sources) { asked.push(sources); return new Map(sources.map((s) => [s.node, Array.from({ length: s.channels }, (_, c) => (c === 2 ? { now_db: -12, max_db: -6 } : { now_db: -95, max_db: -92 }))])); }, stop() {}, running: () => [] };
}
async function server(t, praefix, versatz, extra = {}) {
  const l = lauscher();
  const s = await echterServer(t, praefix, versatz, { erkenne: async () => ERK, echteGeraete: true, lauscher: l, ...extra });
  await s.o.proj.sitzung.liveOeffnen('andreas');
  return { ...s, l };
}

test('the free inputs with their running levels; a device is set up by one call, named, and offered by name', T, async (t) => {
  const s = await server(t, 'su1', 4);
  let r = await s.post('/geraete/lauschen', {});
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.inputs.map((i) => [i.id, i.label, i.pair, i.s8, i.now_db, i.max_db]), [['alsa_input.usb-S8#1', S8, 'channels 1 + 2', true, -95, -92],
    ['alsa_input.usb-S8#2', S8, 'channels 3 + 4', true, -12, -6], ['alsa_input.usb-S8#3', S8, 'channels 5 + 6', true, -95, -92]]);
  assert.deepEqual([r.j.devices, r.j.slots, r.j.names.turntable], [[], 4, 'Turntable']);
  assert.deepEqual(s.l.asked.at(-1), [{ node: 'alsa_input.usb-S8', channels: 6, positions: ERK.audio[0].positions }]);
  assert.equal((await s.post('/geraete/lauschen', {}, CYPHER)).code, 403);
  r = await s.post('/geraete/neu', { input: 'alsa_input.usb-S8#2', kind: 'instrument', name: 'Electribe SX' }, CYPHER);
  assert.deepEqual([r.code, r.j.fehler], [403, 'nur_andreas']);
  r = await s.post('/geraete/neu', { input: 'alsa_input.usb-S8#2', kind: 'instrument', name: 'Electribe SX' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.device, r.j.k], ['Electribe SX', 1]);
  const g = await (await hol(`${s.url}/geraete`)).json();
  assert.deepEqual([g.eingaenge[0].name, g.eingaenge[0].kind, g.eingaenge[0].audio.ports], ['Electribe SX', 'instrument', ERK.audio[0].ports.slice(2, 4)]);
  r = await s.post('/geraete/lauschen', {});
  assert.deepEqual(r.j.inputs.map((i) => i.id), ['alsa_input.usb-S8#1', 'alsa_input.usb-S8#3']);
  assert.deepEqual([r.j.devices, r.j.slots], [[{ k: 1, name: 'Electribe SX' }], 3]);
  s.o.stand.regler['deck/1/fader'] = -200;
  r = await s.post('/plaetze', { platz: 1, typ: 'input', device: 'Electribe SX' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
});

test('only an input of the card the studio plays on is picked by itself; a missing card is said', T, async (t) => {
  const mic = { knoten: 'alsa_input.usb-Razer-00.mono', beschreibung: 'Room mic', zustand: 'idle', kanaele: 1, usb: { vendor: '0x1532', produkt: '0x0001' }, ports: ['Room mic:capture_MONO'] };
  const card = { ...ERK.audio[0], knoten: 'alsa_input.usb-S8_Traktor_Kontrol_S8-00.multichannel-input' };
  let erk = { midi: [], audio: [mic, card] };
  const master = 'alsa_output.usb-S8_Traktor_Kontrol_S8-00.analog-surround-40:playback_F';
  const s = await server(t, 'su5', 9, { erkenne: async () => erk, masterSink: () => master });
  // the inputs of the studio's card first; another card is counted, and recorded only while the dialog shows it (a headset would switch to telephony)
  const recorded = () => s.l.asked.at(-1).map((x) => x.node);
  let r = await s.post('/geraete/lauschen', {});
  assert.deepEqual(r.j.inputs.map((i) => [i.label, i.auto]), [[S8, true], [S8, true], [S8, true]], JSON.stringify(r.j));
  assert.deepEqual([r.j.card_missing, r.j.master_s8, r.j.other_inputs, recorded()], [false, true, 1, [card.knoten]]);
  r = await s.post('/geraete/lauschen', { others: true });
  assert.deepEqual(r.j.inputs.map((i) => [i.label, i.auto]), [['Room mic', false], [S8, true], [S8, true], [S8, true]], JSON.stringify(r.j));
  assert.deepEqual([r.j.other_inputs, recorded()], [1, [mic.knoten, card.knoten]]);
  await s.post('/geraete/lauschen', {});
  assert.deepEqual(recorded(), [card.knoten], 'folded again: not recorded any more');
  erk = { midi: [], audio: [mic] };   // the S8 is unplugged, the room mic is still there
  r = await s.post('/geraete/lauschen', {});
  assert.deepEqual([r.j.card_missing, r.j.master_s8, r.j.inputs, r.j.other_inputs, recorded()], [true, true, [], 1, []], JSON.stringify(r.j));
});

test('a studio without a known card: a Bluetooth headset is still not recorded before it is asked for', T, async (t) => {
  const headset = { knoten: 'bluez_input.00:11:22:33:44:55', beschreibung: 'Headset', zustand: 'idle', kanaele: 1, usb: null, ports: ['Headset:capture_MONO'] };
  const s = await server(t, 'su6', 10, { erkenne: async () => ({ midi: [], audio: [headset, ...ERK.audio] }), masterSink: () => null });
  const r = await s.post('/geraete/lauschen', {});
  assert.deepEqual([r.j.inputs.map((i) => i.id.split('#')[0]), r.j.other_inputs, s.l.asked.at(-1).map((x) => x.node)],
    [Array(3).fill('alsa_input.usb-S8'), 1, ['alsa_input.usb-S8']], JSON.stringify(r.j));
});

const S8_OUT = 'alsa_output.usb-S8_Traktor_Kontrol_S8-00.analog-surround-40';
const S8_IN = { ...ERK.audio[0], knoten: 'alsa_input.usb-S8_Traktor_Kontrol_S8-00.multichannel-input' };
const stereo = (knoten, beschreibung) => ({ knoten, beschreibung, zustand: 'idle', kanaele: 2, usb: null, ports: [`${beschreibung}:capture_FL`, `${beschreibung}:capture_FR`] });
const CAM = stereo('alsa_input.usb-Cam-00.analog-stereo', 'Webcam');
const ONBOARD = stereo('alsa_input.pci-0000_16_00.6.analog-stereo', 'Built-in Audio');
// what a folded dialog shows: [node, picked by itself], the number folded away, whether the studio's card is missed, what is recorded
const folded = async (s) => {
  const r = await s.post('/geraete/lauschen', {});
  assert.equal(r.code, 200, JSON.stringify(r.j));
  return { rows: [...new Set(r.j.inputs.map((i) => `${i.id.split('#')[0]} ${i.auto}`))], other: r.j.other_inputs, missing: r.j.card_missing,
    recorded: s.l.asked.at(-1).map((x) => x.node).sort() };
};
const seen = (cards, other = 0) => ({ rows: cards.map((c) => `${c.knoten} true`), other, missing: false, recorded: cards.map((c) => c.knoten).sort() });

test('the S8 stays in front wherever the studio master goes: HDMI, digital out, the silent sink, a headset, no start.env, a name with a number', T, async (t) => {
  let sink = null, audio = [CAM, S8_IN];
  const s = await server(t, 'su7', 11, { erkenne: async () => ({ midi: [], audio }), masterSink: () => sink });
  for (sink of ['alsa_output.pci-0000_01_00.1.hdmi-stereo:playback_F', 'cypher_stumm:playback_F', 'bluez_output.00_11_22_33_44_55.1:playback_F', null,
    `${S8_OUT}.2:playback_F`]) assert.deepEqual(await folded(s), seen([S8_IN], 1), String(sink));
  audio = [CAM, ONBOARD, S8_IN];   // the master is the digital out of the mainboard, whose line-in is its own card
  sink = 'alsa_output.pci-0000_16_00.6.iec958-stereo:playback_F';
  assert.deepEqual((await folded(s)).rows.sort(), [`${ONBOARD.knoten} true`, `${S8_IN.knoten} true`].sort());
});

test('without the S8 and without a known card nothing is picked by itself, unless there is only one card', T, async (t) => {
  let audio = [CAM, ONBOARD];
  const s = await server(t, 'su8', 12, { erkenne: async () => ({ midi: [], audio }), masterSink: () => null });
  assert.deepEqual((await folded(s)).rows.sort(), [`${ONBOARD.knoten} false`, `${CAM.knoten} false`].sort());
  audio = [ONBOARD];
  assert.deepEqual((await folded(s)).rows, [`${ONBOARD.knoten} true`]);
});

test('two cards of one name are named in the answer; if one is the studio card, it is not reported as missing', T, async (t) => {
  const twin = (n) => ({ ...stereo(`alsa_input.usb-Codec-0${n}.analog-stereo`, 'USB Audio CODEC'), ports: [] });   // liesDump gives them no ports
  let audio = [twin(0), twin(1), S8_IN], sink = `${S8_OUT}:playback_F`;
  const s = await server(t, 'su9', 13, { erkenne: async () => ({ midi: [], audio }), masterSink: () => sink });
  let r = await s.post('/geraete/lauschen', {});
  assert.deepEqual([r.j.twins, r.j.card_missing], [['USB Audio CODEC'], false], JSON.stringify(r.j));
  audio = [twin(0), twin(1)];
  sink = 'alsa_output.usb-Codec-00.analog-stereo:playback_F';
  r = await s.post('/geraete/lauschen', {});
  assert.deepEqual([r.j.twins, r.j.card_missing, r.j.inputs, r.j.other_inputs], [['USB Audio CODEC'], false, [], 0], JSON.stringify(r.j));
});

test('folded, only the studio card is recorded; unfolding starts the others and folding stops them (the real listener, a fake pw-record)', T, async (t) => {
  const running = new Set();
  const spawn = (args) => {
    const node = args[args.indexOf('--target') + 1];
    running.add(node);
    return { stdout: { on() {} }, on() {}, kill() { running.delete(node); } };
  };
  const listener = new Listener({ spawn });
  t.after(() => listener.stop());
  const s = await server(t, 'su10', 14, { erkenne: async () => ({ midi: [], audio: [CAM, S8_IN] }), masterSink: () => `${S8_OUT}:playback_F`, lauscher: listener });
  for (const [others, nodes] of [[false, [S8_IN]], [true, [CAM, S8_IN]], [false, [S8_IN]]]) {
    assert.equal((await s.post('/geraete/lauschen', { others })).code, 200);
    assert.deepEqual([...running].sort(), nodes.map((n) => n.knoten).sort(), `others: ${others}`);
  }
});

test('the pair of the voice player is not given away', T, async (t) => {
  const s = await server(t, 'su2', 5, { reserviert: () => [1] });
  const r = await s.post('/geraete/neu', { input: 'alsa_input.usb-S8#1', kind: 'line' });
  assert.deepEqual([r.code, r.j.k], [200, 2], JSON.stringify(r.j));
});

test('a restart of the page server: the device is still there by its name', T, async (t) => {
  const pfad = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'su3-ger-')), 'geraete.json');
  await t.test('set up', async (tt) => {
    const s = await server(tt, 'su3', 6, { konfigPfad: pfad });
    assert.equal((await s.post('/geraete/neu', { input: 'alsa_input.usb-S8#1', kind: 'turntable' })).code, 200);
  });
  await t.test('after the restart', async (tt) => {
    const s = await server(tt, 'su3', 7, { konfigPfad: pfad });
    const g = await (await hol(`${s.url}/geraete`)).json();
    assert.deepEqual(g.eingaenge.filter((e) => e.audio).map((e) => [e.name, e.kind]), [['Turntable', 'turntable']]);
  });
});

test('the agent can open or record an unreleased input by no route', T, async (t) => {
  const s = await server(t, 'su4', 8);
  assert.equal((await s.post('/geraete/neu', { input: 'alsa_input.usb-S8#1', kind: 'mic' })).code, 200);
  s.o.stand.regler['deck/1/fader'] = -200;
  assert.equal((await s.post('/plaetze', { platz: 1, typ: 'input', device: 'Microphone' })).code, 200);
  const nein = async (weg, daten) => { const r = await s.post(weg, daten, CYPHER); assert.deepEqual([r.code, r.j.fehler ?? r.j.grund], [409, 'eingang_nicht_frei'], `${weg} ${JSON.stringify(daten)}: ${JSON.stringify(r.j)}`); };   // the loop deck names its reason `grund`
  await nein('/plaetze', { platz: 2, typ: 'input', device: 'Microphone' });
  for (const pfad of ['deck/1/fader', 'deck/1/trim', 'deck/1/pfl']) await nein('/regler', { pfad, nach: pfad.endsWith('trim') ? 6 : pfad.endsWith('pfl') ? 1 : -6, takte: 4 });
  await nein('/spur', { spur: { name: 'in-up', fahrten: [{ ziel: 'deck/1/fader', ab_takt: 1, takte: 4, nach: 0 }] } });
  await nein('/loopdeck/mitschnitt', { track: 1, quelle: 'container/1', beats: 4 });
  await nein('/loop', { aktion: 'rec', beats: 4, name: 'mic-take', quelle: 'container/1' });
  const gesendet = () => s.log.filter((z) => z.typ === 'an_kern' && z.felder.quelle === 'cypher' && (z.adresse === '/k/teil' || z.adresse === '/k/loop/rec'));
  assert.deepEqual(gesendet(), [], 'nothing of it went to the core');
  // turning it down stays free, and so does the human
  let r = await s.post('/regler', { pfad: 'deck/1/fader', nach: -200 }, CYPHER);
  assert.notEqual(r.j.fehler, 'eingang_nicht_frei', JSON.stringify(r.j));
  r = await s.post('/regler', { pfad: 'deck/1/fader', nach: -6 });
  assert.notEqual(r.j.fehler, 'eingang_nicht_frei', JSON.stringify(r.j));
  // released: the agent may
  assert.equal((await s.post('/geraete/eingang', { k: 1, frei_fuer_cypher: true })).code, 200);
  s.o.stand.regler['deck/1/fader'] = -200;
  r = await s.post('/regler', { pfad: 'deck/1/fader', nach: -6, takte: 4 }, CYPHER);
  assert.notEqual(r.j.fehler, 'eingang_nicht_frei', JSON.stringify(r.j));
});
