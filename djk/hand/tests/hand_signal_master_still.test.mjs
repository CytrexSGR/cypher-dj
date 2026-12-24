// W28 S4: the master is silent but a group carries level. `pegel` and the "nothing heard" case of `mischung` name the likely cause (a closed container
// fader) with the strip, resolved from the place that holds the group. Pure function plus the two tools against a fake page server.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { masterStillSatz } from '../hand_signal.ts';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const kan = (o) => Object.fromEntries(Object.entries(o).map(([k, db]) => [k, { n: 9, max_db: db, median_db: db <= -90 ? null : db }]));
// place C (index 2, strip pad/1) holds the group with id g-b and number 3
const projekt = { plaetze: [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'strudel', gruppe: 'g-b' }, { typ: 'leer' }], gruppen: [{ id: 'g-a', nr: 1 }, { id: 'g-b', nr: 3 }] };

test('master silent, grp/3 loud: the sentence names the group and the strip of the place that holds it', () => {
  assert.equal(masterStillSatz(kan({ master: -200, 'grp/3': -14 }), projekt),
    'the master is silent but grp/3 carries level: a container fader is closed (read lage pad/1/fader)');
});

test('every strip has its name: place A deck/1 to H place/8 and L loops/1', () => {
  for (const [i, strip] of ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'place/5', 'place/6', 'place/7', 'place/8', 'loops/1'].entries()) {
    const p = { plaetze: [0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => (k === i ? { typ: 'strudel', gruppe: 'g' } : { typ: 'leer' })), gruppen: [{ id: 'g', nr: 7 }] };
    assert.match(masterStillSatz(kan({ master: -200, 'grp/7': -20 }), p), new RegExp(`\\(read lage ${strip}/fader\\)$`));
  }
});

test('several loud groups are all named, a group that is not in a place is named without a strip', () => {
  const s = masterStillSatz(kan({ master: -95, 'grp/3': -14, 'grp/1': -30 }), projekt);
  assert.match(s, /^the master is silent but grp\/3 and grp\/1 carry level: /);
  assert.match(s, /pad\/1\/fader/);
  assert.match(s, /grp\/1 sits in no container/);
});

test('no project to resolve the place: every strip is named instead of a guess', () => {
  assert.equal(masterStillSatz(kan({ master: -200, 'grp/3': -14 }), null),
    'the master is silent but grp/3 carries level: a container fader is closed (read lage deck/1, deck/2, pad/1, pad/2, place/5, place/6, place/7, place/8 or loops/1 fader)');
});

test('nothing to say: the master sounds, no group carries level, a silent group, or no master reading', () => {
  assert.equal(masterStillSatz(kan({ master: -12, 'grp/3': -14 }), projekt), null);
  assert.equal(masterStillSatz(kan({ master: -200, 'grp/3': -200 }), projekt), null);
  assert.equal(masterStillSatz(kan({ master: -200, 'strom/1': -10, 'spur/2': -10 }), projekt), null, 'a stream before its fader is not a group');
  assert.equal(masterStillSatz(kan({ 'grp/3': -14 }), projekt), null, 'no master channel reported: unknown, not silent');
  assert.equal(masterStillSatz({}, projekt), null);
});

async function verbinde(t, routen) {
  const s = http.createServer((q, a) => {
    q.resume();
    const pfad = q.url.split('?')[0];
    const r = routen[pfad];
    a.writeHead(r ? r.code ?? 200 : 200, { 'content-type': 'application/json' });
    a.end(JSON.stringify(r ? r.j : { ok: true }));
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return c;
}
const rufe = async (c, name, args = {}) => { const r = await c.callTool({ name, arguments: args }); return { fehler: r.isError === true, text: r.content[0].text }; };
const stumm = { '/pegel': { j: { sek: 3, kanaele: kan({ master: -200, 'grp/3': -14, 'strom/1': -20 }) } }, '/proj/aktuell': { j: { projekt } } };

test('pegel: the sentence stands in text next to the page server channels, with and without nur_hoerbar', async (t) => {
  const c = await verbinde(t, stumm);
  for (const args of [{}, { nur_hoerbar: true }]) {
    const j = JSON.parse((await rufe(c, 'pegel', args)).text);
    assert.equal(j.text, 'the master is silent but grp/3 carries level: a container fader is closed (read lage pad/1/fader)');
    assert.ok(!('still' in j), 'the studio is not silent');
    assert.ok('grp/3' in j.kanaele);
  }
});

test('pegel: a sounding master adds no text, and the all-silent studio keeps its own text', async (t) => {
  const laut = await verbinde(t, { '/pegel': { j: { sek: 3, kanaele: kan({ master: -10, 'grp/3': -14 }) } } });
  assert.ok(!('text' in JSON.parse((await rufe(laut, 'pegel', { nur_hoerbar: true })).text)));
  const leise = await verbinde(t, { '/pegel': { j: { sek: 3, kanaele: kan({ master: -200, 'grp/3': -200 }) } } });
  assert.equal(JSON.parse((await rufe(leise, 'pegel', { nur_hoerbar: true })).text).text, 'all 2 channels are silent: the studio runs, nothing plays');
});

test('mischung: the nothing-heard error says the same sentence when a group carries level', async (t) => {
  const c = await verbinde(t, {
    ...stumm,
    '/lage': { j: { uhr: { bpm: 240, beat: 3 }, taktart: 4, regler: {} } },
    '/analyse/live': { j: { leer: false, steht: false, stumm: true } },
  });
  const r = await rufe(c, 'mischung', { takte: 1 });
  assert.equal(r.fehler, true);
  assert.match(r.text, /nichts_gehoert|no usable sample/);
  assert.match(r.text, /the master is silent but grp\/3 carries level: a container fader is closed \(read lage pad\/1\/fader\)/);
});

test('mischung: without a loud group the error stays as it was', async (t) => {
  const c = await verbinde(t, {
    '/pegel': { j: { sek: 3, kanaele: kan({ master: -200, 'grp/3': -200 }) } },
    '/lage': { j: { uhr: { bpm: 240, beat: 3 }, taktart: 4, regler: {} } },
    '/analyse/live': { j: { leer: false, steht: false, stumm: true } },
  });
  const r = await rufe(c, 'mischung', { takte: 1 });
  assert.equal(r.fehler, true);
  assert.ok(!/carries level/.test(r.text));
});
