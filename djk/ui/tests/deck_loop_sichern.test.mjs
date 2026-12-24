// SAVE LOOP key (public/deck_loop_sichern.js): the request, the words for the answers, the key that is off without a loop and works once at a time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

installiere({});
const { sichernText, sichereDeckLoop, sichernTaste, zeigeSichern } = await import('../public/deck_loop_sichern.js');
const fertig = () => new Promise((ok) => setImmediate(ok));

test('sichernText: the saved name on success, plain words per refusal, the reason of a write failure', () => {
  assert.equal(sichernText({ status: 200, j: { ok: true, name: 'a-120000-4b', titel: 'A TRACK 4 beats' } }), 'Loop saved to the library as “A TRACK 4 beats”',
    'the name the LOOPS list shows, not the technical one');
  assert.equal(sichernText({ status: 200, j: { ok: true, name: 'a-120000-4b', titel: null } }), 'Loop saved to the library as “a-120000-4b”', 'no title written');
  assert.match(sichernText({ status: 409, j: { fehler: 'kein_loop' } }), /No loop is running/);
  assert.match(sichernText({ status: 409, j: { fehler: 'kein_kernstand' } }), /load a track first/);
  assert.match(sichernText({ status: 500, j: { fehler: 'schreiben', text: 'disk full' } }), /could not be written: disk full/);
  assert.match(sichernText({ status: 0, j: { fehler: 'netz', text: 'page server unreachable: x' } }), /unreachable/);
});

test('sichereDeckLoop posts the deck and reports through melde, an error flagged', async () => {
  const aufrufe = [], meldungen = [];
  const melde = (t, f) => meldungen.push([t, !!f]);
  assert.equal(await sichereDeckLoop(2, async (p, b) => { aufrufe.push([p, b]); return { status: 200, j: { ok: true, name: 'b-1-4b' } }; }, melde), true);
  assert.equal(await sichereDeckLoop(1, async () => ({ status: 409, j: { fehler: 'kein_loop' } }), melde), false);
  assert.deepEqual(aufrufe, [['/deck/loop/sichern', { deck: 2 }]]);
  assert.deepEqual(meldungen.map((m) => m[1]), [false, true]);
});

test('the key is off until a loop runs, sends one request per press and goes back to the loop state afterwards', async () => {
  let frei; const aufrufe = [];
  const b = sichernTaste(1, (p, d) => { aufrufe.push(d); return new Promise((ok) => { frei = () => ok({ status: 200, j: { ok: true, name: 'a-1-4b' } }); }); }, () => {});
  assert.equal(b.disabled, true);
  b.click(); await fertig();
  assert.equal(aufrufe.length, 0, 'off: no request');
  zeigeSichern([b], true);
  assert.equal(b.disabled, false);
  b.click(); b.click(); await fertig();
  assert.equal(aufrufe.length, 1, 'a second press while the first runs sends nothing');
  frei(); await fertig();
  assert.equal(b.disabled, false);
  zeigeSichern([b], false);
  assert.equal(b.disabled, true);
});
