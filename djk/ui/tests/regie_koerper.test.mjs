// Broadcast page: machine and loop deck routes read their body with areas/proj/area.ts leseKoerper. The regie tap
// (areas/server/anfrage.ts) only sees bodies kept by http/transport.ts; without it every machine move reached the page without its place.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { leseKoerper } from './../areas/proj/area.ts';
import { gelesenerKoerper } from './../http/transport.ts';
import { klassiere } from './../areas/live/regie.ts';

test('regie: a body read by the project reader is kept for the tap, so a machine move carries its place', async () => {
  const q = Readable.from([Buffer.from(JSON.stringify({ platz: 2, spur: 1, param: 'cutoff', wert: 0.7 }))]);
  const d = await leseKoerper(q);
  assert.deepEqual(gelesenerKoerper(q), d);
  const W = { stromName: () => null, maschinenName: (p) => (p === 2 ? 'LOWLINE' : null), reglerAlt: () => null };
  const e = klassiere({ methode: 'POST', pfad: '/maschine/live', status: 200, quelle: 'cypher', koerper: gelesenerKoerper(q), antwort: { ok: true }, t: 1 }, W);
  assert.deepEqual(e.ziel, { platz: 2, spur: 1 });
  assert.match(e.label, /^Machine B \(LOWLINE\)/);
});
