// QN2: a page server that comes back within the core's 5 s window is still a known subscriber; its hello counts as a heartbeat and the core replays
// nothing (no control rows, no states). It says goodbye first, so the hello is a fresh one.
import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz, K } from './support/instance.mjs';
import { liesUndDekodiere } from '../../conductor/src/addresses.ts';

belegeTestInstanz();

test('the page server says /k/tschuess once before its first /k/hallo', async (t) => {
  const kern = dgram.createSocket('udp4');
  const gesehen = [];
  kern.on('message', (b) => { const m = liesUndDekodiere(b); gesehen.push([m.adresse, m.felder.name]); });
  await new Promise((ok) => kern.bind(47160 + K + 26, '127.0.0.1', ok));   // the port echterServer gives the server as its core
  t.after(() => kern.close());
  await echterServer(t, 'kfa', 26);
  const abo = () => gesehen.filter(([a]) => a === '/k/hallo' || a === '/k/tschuess');
  for (let i = 0; i < 500 && abo().filter(([a]) => a === '/k/hallo').length < 2; i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(abo().slice(0, 3), [['/k/tschuess', 'oberflaeche'], ['/k/hallo', 'oberflaeche'], ['/k/hallo', 'oberflaeche']]);
});
