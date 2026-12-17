// Task 10: the audio output list of the settings page (GET /einstellungen/senken), with a stub pactl runner; nothing real is called.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json } from '../http/transport.ts';
import { senkenLesen, senkenBereich } from '../areas/einstellungen/sinks.ts';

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
