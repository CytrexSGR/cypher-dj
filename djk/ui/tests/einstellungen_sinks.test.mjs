// Task 10: the audio output list of the settings page (GET /einstellungen/senken), with a stub pactl runner; nothing real is called.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json } from '../http/transport.ts';
import { senkenLesen, senkenBereich, headphonesLesen, headphoneValues } from '../areas/einstellungen/sinks.ts';

// recorded shape of `pactl list short sinks` (tab separated: id, name, driver, sample spec, state)
const SINKS = [
  '51\talsa_output.pci-0000_00_1f.3.analog-stereo\tPipeWire\ts32le 2ch 48000Hz\tSUSPENDED',
  '52\talsa_output.usb-Dac-00.analog-stereo\tPipeWire\ts32le 2ch 44100Hz\tRUNNING',
  '53\tcypher_stumm\tPipeWire\tfloat32le 2ch 48000Hz\tIDLE',
  '54\tcypher_stumm-b\tPipeWire\tfloat32le 2ch 48000Hz\tIDLE',
  '55\tcypherdj-pruef-b-1\tPipeWire\tfloat32le 2ch 48000Hz\tIDLE',
  '',
].join('\n');

const lauf = (antworten) => async (programm, args) => {
  const k = args.join(' ');
  if (!(k in antworten)) throw new Error(`unexpected ${programm} ${k}`);
  const a = antworten[k];
  if (a instanceof Error) throw a;
  return a;
};

test('senken: real sinks, the default marked, the silent sink last, own virtual sinks hidden', async () => {
  const s = await senkenLesen(lauf({ 'list short sinks': SINKS, 'get-default-sink': 'alsa_output.usb-Dac-00.analog-stereo\n' }));
  assert.deepEqual(s.map((x) => x.name), ['alsa_output.pci-0000_00_1f.3.analog-stereo', 'alsa_output.usb-Dac-00.analog-stereo', 'cypher_stumm']);
  assert.deepEqual(s.map((x) => x.standard), [false, true, false]);
  assert.equal(s[2].titel, 'Silent (no sound reaches your speakers)');
  for (const x of s) assert.equal(typeof x.titel, 'string');
});

test('senken: no default sink answer still lists the sinks, none marked', async () => {
  const s = await senkenLesen(lauf({ 'list short sinks': SINKS, 'get-default-sink': new Error('no') }));
  assert.equal(s.length, 3);
  assert.ok(s.every((x) => x.standard === false));
});

test('senken: pactl missing or failing gives only the silent sink', async () => {
  const s = await senkenLesen(lauf({ 'list short sinks': new Error('ENOENT'), 'get-default-sink': new Error('ENOENT') }));
  assert.deepEqual(s.map((x) => x.name), ['cypher_stumm']);
});

test('route GET /einstellungen/senken answers {senken}', async (t) => {
  const router = new Router();
  router.melde(senkenBereich({ log: () => {} }, { lauf: lauf({ 'list short sinks': SINKS, 'get-default-sink': 'alsa_output.pci-0000_00_1f.3.analog-stereo' }) }));
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const r = await fetch(`http://127.0.0.1:${server.address().port}/einstellungen/senken`);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.senken.length, 3);
  assert.equal(j.senken[0].standard, true);
});

// ---- headphones (audio.cue) ----
// recorded shape of `pactl list sinks` (pactl 16.1). The text form, because its JSON form writes "(null)" for every description with a non-ASCII letter.
const sink = (name, description, map) => [`Sink #${name.length}`, '\tState: SUSPENDED', `\tName: ${name}`, `\tDescription: ${description}`, '\tDriver: PipeWire',
  '\tSample Specification: float32le 2ch 48000Hz', `\tChannel Map: ${map}`, '\tMute: no', '\tVolume: front-left: 65536 / 100% / 0.00 dB', '\t        balance 0.00',
  '\tProperties:', `\t\tnode.name = "${name}"`, `\t\tdevice.description = "${description}"`, '\tFormats:', '\t\tpcm', ''].join('\n');
const QUAD = 'front-left,front-right,rear-left,rear-right', PAIR = 'front-left,front-right';
const TEXT_SINKS = [
  sink('alsa_output.usb-Controller-00.analog-surround-40', 'DJ Controller Analog Surround 4.0', QUAD),
  sink('alsa_output.pci-0000_00_1f.3.analog-stereo', 'Eingebautes Tongerät Analog Stereo', PAIR),
  sink('alsa_output.usb-Card-00.pro-output-0', 'Some card Pro', 'aux0,aux1,aux2,aux3'),
  sink('bluez_output.headset', 'Headset', 'mono'),
  sink('cypher_stumm', 'cypher_stumm', QUAD),
  sink('cypherdj-pruef-b-1', 'x', PAIR),
].join('\n');

test('headphones: every usable sink with a readable name, plus the rear pair of cards that have one', async () => {
  const h = await headphonesLesen(lauf({ 'list sinks': TEXT_SINKS }));
  assert.deepEqual(h, [
    { name: 'alsa_output.usb-Controller-00.analog-surround-40', titel: 'DJ Controller Analog Surround 4.0, outputs 1 and 2' },
    { name: 'alsa_output.usb-Controller-00.analog-surround-40:rear', titel: 'DJ Controller Analog Surround 4.0, outputs 3 and 4' },
    { name: 'alsa_output.pci-0000_00_1f.3.analog-stereo', titel: 'Eingebautes Tongerät Analog Stereo' },
  ]);   // Pro Audio (aux ports) and mono sinks have no left/right pair; the studio's own sinks reach nobody
});

test('headphones: pactl failing or answering nonsense gives none', async () => {
  assert.deepEqual(await headphonesLesen(lauf({ 'list sinks': new Error('ENOENT') })), []);
  assert.deepEqual(await headphonesLesen(lauf({ 'list sinks': 'nonsense' })), []);
});

test('headphones: a description pactl itself has no text for falls back to the sink name', async () => {
  assert.deepEqual(await headphonesLesen(lauf({ 'list sinks': sink('odd', '(null)', PAIR) })), [{ name: 'odd', titel: 'odd' }]);
});

test('headphones: what the start would refuse is shown as such and is no value of audio.cue', async () => {
  const sinks = lauf({ 'list sinks': [
    sink('twin_a', 'USB Audio Device Analog Stereo', PAIR), sink('twin_b', 'USB Audio Device Analog Stereo', PAIR),
    sink('dol', 'Cash $HOME Phones', PAIR), sink('apo', "Anna's Headphones", PAIR), sink('br', 'Headset [USB]: Büro', PAIR),
  ].join('\n') });
  const h = await headphonesLesen(sinks);
  assert.deepEqual(h.map((k) => [k.name, Boolean(k.unusable)]), [['twin_a', true], ['twin_b', true], ['dol', true], ['apo', false], ['br', false]]);
  assert.equal(h[0].titel, 'USB Audio Device Analog Stereo (cannot be used: two outputs have this name)');
  assert.equal(h[2].titel, 'Cash $HOME Phones (cannot be used: a character in its name)');
  assert.deepEqual(await headphoneValues(sinks), ['apo', 'br']);
});

test('route GET /einstellungen/senken carries the headphone choices beside the outputs', async (t) => {
  const router = new Router();
  router.melde(senkenBereich({ log: () => {} }, { lauf: lauf({ 'list short sinks': SINKS, 'get-default-sink': 'x', 'list sinks': TEXT_SINKS }) }));
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    await router.finde(q.method ?? '', url.pathname).handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const j = await (await fetch(`http://127.0.0.1:${server.address().port}/einstellungen/senken`)).json();
  assert.equal(j.senken.length, 3);
  assert.equal(j.headphones.length, 3);
});
