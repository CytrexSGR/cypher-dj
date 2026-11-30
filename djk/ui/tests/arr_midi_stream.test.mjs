// Strand 7 task 3.3 follow-up: /zustand/arr/midi (MIDI stage counters, ,iiiii) is passed on to /strom (DURCHREICHEN), so the page sees the counters.
// Mutant: entry out of DURCHREICHEN.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stapel, warte } from './support/media_library.mjs';
import { innen } from './support/inside.mjs';

test('Strom: /zustand/arr/midi reaches the page with the contract fields', async (t) => {
  const { o, url } = await stapel(t);
  const zeilen = [];
  const ac = new AbortController();
  t.after(() => ac.abort());
  (async () => { const s = await fetch(`${url}/strom`, { signal: ac.signal }); for await (const teil of s.body) zeilen.push(new TextDecoder().decode(teil)); })().catch(() => {});
  for (let n = 0; n < 50 && zeilen.length === 0; n++) await warte(20);
  const treffer = () => zeilen.join('').split('\n').filter((z) => z.includes('"a":"/zustand/arr/midi"')).map((z) => JSON.parse(z.slice(6)));
  innen(o).vomKern('/zustand/arr/midi', { spur: 2, gehalten: 3, ein: 10, aus: 7, verloren: 1 });
  for (let n = 0; n < 50 && treffer().length < 1; n++) await warte(20);
  assert.ok(treffer().length === 1);
  assert.deepEqual(treffer()[0].f, { spur: 2, gehalten: 3, ein: 10, aus: 7, verloren: 1 });
});
