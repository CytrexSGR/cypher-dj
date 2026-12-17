// djk-hand jam (studio jam stage 1, task D1): every call goes to the routes of I-S (GET /proj/jam, POST /proj/jam/*) or to the existing
// project routes (/proj/neu, /proj/aendern, /proj/transport), with the cypher header; track n is the n-th track of GET /proj/jam by nr.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { HAND_KLASSEN, klasseVon } from '../../ui/http/hand_klassen.ts';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

const spur = (nr, extra = {}) => ({ spur_id: `s${nr}`, nr, name: `T${nr}`, instrument: 'rb338', quelle: 'leer', ruht: false, noten_zahl: 0, loop_takte: 4, ...extra });
const lage = (spuren, extra = {}) => ({ modul: { slug: 'm', name: 'M' }, tempo_bpm: 130, laenge_takte: 4, laeuft: false, take: null, takt: null, spuren, szenen: [], ...extra });
const ACHT = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => spur(n));

// `antworten(methode, url, koerper)` returns [code, json] or null (200 {ok: true}); GET /proj/jam answers `jam` unless the handler says otherwise
async function aufbau(t, antworten0, jam = lage([spur(1), spur(2), spur(3)])) {
  const antworten = antworten0 ?? (() => null);
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      const koerper = b ? JSON.parse(b) : null;
      gesehen.push({ methode: q.method, pfad: q.url, quelle: q.headers['x-djk-quelle'], aktion: q.headers['x-djk-aktion'], werkzeug: q.headers['x-djk-werkzeug'], koerper });
      const x = antworten(q.method, q.url, koerper) ?? (q.method === 'GET' && q.url === '/proj/jam' ? [200, jam] : q.url.startsWith('/proj/aktuell') ? [200, { rev: 7 }] : [200, { ok: true }]);
      a.writeHead(x[0], { 'content-type': 'application/json' }); a.end(JSON.stringify(x[1]));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.closeAllConnections(); s.close(); });
  const ruf = (args) => c.callTool({ name: 'jam', arguments: args });
  const posts = () => gesehen.filter((x) => x.methode === 'POST');
  return { c, ruf, gesehen, posts };
}
const text = (r) => r.content[0].text;
const NEU_HINWEIS = /jam \{neu: "<name>"\}/;   // the texts are JSON: compare the decoded field, not the escaped string

test('jam {} reads GET /proj/jam and answers the lage as it is', async (t) => {
  const { c, ruf, gesehen } = await aufbau(t);
  const w = (await c.listTools()).tools.find((x) => x.name === 'jam');
  assert.ok(w, 'the tool exists');
  assert.match(voll(w), /song/i);
  assert.match(voll(w), /strudel/);
  const r = await ruf({});
  assert.ok(!r.isError, text(r));
  assert.deepEqual(gesehen, [{ methode: 'GET', pfad: '/proj/jam', quelle: 'cypher', aktion: undefined, werkzeug: 'jam', koerper: null }]);
  assert.deepEqual(JSON.parse(text(r)), lage([spur(1), spur(2), spur(3)]));
});

test('jam {} without a module says so and names neu', async (t) => {
  const { ruf } = await aufbau(t, null, lage([], { modul: null }));
  const r = await ruf({});
  assert.ok(!r.isError, text(r));
  assert.match(JSON.parse(text(r)).hinweis, NEU_HINWEIS);
});

test('muster sends the spur_id of track n (by nr order) and the bezeichnung', async (t) => {
  const { ruf, posts } = await aufbau(t, null, lage([spur(5), spur(2), spur(9)]));
  const r = await ruf({ spur: 2, muster: 's("bd*4")', bezeichnung: 'four on the floor' });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(posts().map((x) => [x.pfad, x.quelle, x.koerper]), [['/proj/jam/muster', 'cypher', { spur_id: 's5', code: 's("bd*4")', bezeichnung: 'four on the floor' }]]);
  await ruf({ spur: 3, muster: 'note("c3")', ueberschreiben: true });
  assert.deepEqual(posts().at(-1).koerper, { spur_id: 's9', code: 'note("c3")', ueberschreiben: true });
});

test('every answer field of muster comes through', async (t) => {
  const antwort = { takt_ab: 5, sofort: false, periode_takte: 2, loop_takte: 2, naht: false, ohne_ziel: ['x'], bereich_gesetzt: true };
  const { ruf } = await aufbau(t, (m, u) => (u === '/proj/jam/muster' ? [200, antwort] : null));
  const r = await ruf({ spur: 1, muster: 's("bd")' });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(JSON.parse(text(r)), antwort);
});

test('a refusal of muster is the tool error with its reason and evaluation text', async (t) => {
  const { ruf } = await aufbau(t, (m, u) => (u === '/proj/jam/muster' ? [400, { fehler: 'muster_fehler', text: 'bad token at 3' }] : null));
  const r = await ruf({ spur: 1, muster: 's(' });
  assert.equal(r.isError, true);
  assert.match(text(r), /muster_fehler/);
  assert.match(text(r), /bad token at 3/);
});

test('a pattern answer from a resting track keeps ruht and the hinweis; the tool text names them', async (t) => {
  const hinweis = 'track rests, jam {spur, stumm: false} to hear it';
  const { c, ruf } = await aufbau(t, (m, url) => (url === '/proj/jam/muster' ? [200, { sofort: true, takt_ab: null, ruht: true, hinweis }] : null));
  const r = await ruf({ spur: 1, muster: 's("bd")' });
  assert.ok(!r.isError, text(r));
  const j = JSON.parse(text(r));
  assert.deepEqual([j.ruht, j.hinweis], [true, hinweis]);
  assert.match(voll((await c.listTools()).tools.find((x) => x.name === 'jam')), /ruht true with a hinweis/);
});

test('stumm true and false go to /proj/jam/ruhe', async (t) => {
  const { ruf, posts } = await aufbau(t, (m, u) => (u === '/proj/jam/ruhe' ? [200, { takt_ab: 3, sofort: false }] : null));
  let r = await ruf({ spur: 2, stumm: true });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(JSON.parse(text(r)), { takt_ab: 3, sofort: false });
  await ruf({ spur: 3, stumm: false });
  assert.deepEqual(posts().map((x) => [x.pfad, x.koerper]), [['/proj/jam/ruhe', { spur_id: 's2', ruht: true }], ['/proj/jam/ruhe', { spur_id: 's3', ruht: false }]]);
});

test('szene sichern, starten and loeschen go to /proj/jam/szene', async (t) => {
  const { ruf, posts } = await aufbau(t, (m, u, k) => (u === '/proj/jam/szene' && k.aktion === 'starten' ? [200, { takt_ab: 9, sofort: false, spuren: ['s1'] }] : null));
  assert.ok(!(await ruf({ szene: 'build', sichern: true })).isError);
  const r = await ruf({ szene: 'build' });
  assert.deepEqual(JSON.parse(text(r)), { takt_ab: 9, sofort: false, spuren: ['s1'] });
  assert.ok(!(await ruf({ szene: 'build', loeschen: true })).isError);
  assert.deepEqual(posts().map((x) => [x.pfad, x.koerper]), [
    ['/proj/jam/szene', { aktion: 'sichern', name: 'build' }],
    ['/proj/jam/szene', { aktion: 'starten', name: 'build' }],
    ['/proj/jam/szene', { aktion: 'loeschen', name: 'build' }],
  ]);
});

test('start and stopp go to /proj/transport and the aktion header is stopp for stopp only', async (t) => {
  const { ruf, posts } = await aufbau(t);
  assert.ok(!(await ruf({ start: true })).isError);
  assert.ok(!(await ruf({ stopp: true })).isError);
  assert.deepEqual(posts().map((x) => [x.pfad, x.koerper, x.aktion]), [
    ['/proj/transport', { aktion: 'start' }, undefined],
    ['/proj/transport', { aktion: 'stopp' }, 'stopp'],
  ]);
});

test('neu creates a workbench module; tempo is set after it with tempo_setzen', async (t) => {
  const { ruf, posts, gesehen } = await aufbau(t, (m, u) => (u === '/proj/neu' ? [200, { slug: 'x', rev: 1 }] : null), lage([], { modul: null }));
  let r = await ruf({ neu: 'My jam' });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(posts().map((x) => [x.pfad, x.koerper]), [['/proj/neu', { name: 'My jam', werkbank: true }]]);
  assert.ok(!gesehen.some((x) => x.pfad === '/proj/jam'), 'no module needed for neu');
  r = await ruf({ neu: 'Two', tempo: 140, vorlage: 'techno-130-start' });
  assert.ok(!r.isError, text(r));
  const p = posts().slice(1);
  assert.deepEqual(p[0].koerper, { name: 'Two', werkbank: true, vorlage: 'techno-130-start' });
  assert.equal(p[1].pfad, '/proj/aendern?antwort=kurz');
  assert.deepEqual(p[1].koerper.befehle, [{ befehl: 'tempo_setzen', bpm: 140 }]);
  assert.equal(p[1].koerper.rev, 1);
});

test('without a module every call but {} and neu answers kein_modul and names neu; nothing is sent', async (t) => {
  const { ruf, posts } = await aufbau(t, null, lage([], { modul: null }));
  for (const args of [{ spur: 1, muster: 's("bd")' }, { spur: 1, stumm: true }, { szene: 'a' }, { start: true }, { spur: 1, instrument: 'rb338' }]) {
    const r = await ruf(args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(JSON.parse(text(r)).fehler, 'kein_modul');
    assert.match(JSON.parse(text(r)).text, NEU_HINWEIS);
  }
  assert.deepEqual(posts(), []);
});

test('the kein_modul refusal of the server gets the same text', async (t) => {
  const { ruf } = await aufbau(t, (m, u) => (u === '/proj/jam' ? [409, { fehler: 'kein_modul', text: 'no module open' }] : null));
  const r = await ruf({ spur: 1, muster: 's("bd")' });
  assert.equal(r.isError, true);
  assert.match(JSON.parse(text(r)).text, NEU_HINWEIS);
});

test('a ninth track is spur_voll', async (t) => {
  const { ruf, posts } = await aufbau(t, null, lage(ACHT));
  for (const n of [9]) {
    const r = await ruf({ spur: n, instrument: 'rb338' });
    assert.equal(r.isError, true);
    assert.match(text(r), /spur_voll/);
  }
  assert.deepEqual(posts(), []);
});

test('instrument: a new track n = count + 1 is a werkbank_spur_neu, an existing one a spur_aendern', async (t) => {
  const { ruf, posts } = await aufbau(t);
  let r = await ruf({ spur: 4, instrument: 'bk:drums-909' });
  assert.ok(!r.isError, text(r));
  assert.equal(posts()[0].pfad, '/proj/aendern?antwort=kurz');
  assert.deepEqual(posts()[0].koerper.befehle, [{ befehl: 'werkbank_spur_neu', name: 'drums-909', geraet: { art: 'intern', name: 'bk', graph: 'drums-909' } }]);
  assert.equal(posts()[0].koerper.rev, 7);
  await ruf({ spur: 5, instrument: 'rb338' });   // not count + 1 (count is still 3)
  r = await ruf({ spur: 2, instrument: 'kit:house' });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(posts().at(-1).koerper.befehle, [{ befehl: 'spur_aendern', spur_id: 's2', geraet: { art: 'intern', name: 'kit', kit: 'house' } }]);
  r = await ruf({ spur: 3, instrument: 'surge:Pads/Warm Pad' });
  assert.deepEqual(posts().at(-1).koerper.befehle, [{ befehl: 'spur_aendern', spur_id: 's3', geraet: { art: 'wirt', name: 'surge', patch: 'Pads/Warm Pad' } }]);
});

test('instrument: n beyond count + 1 and unknown instrument texts are argument_ungueltig, nothing is sent', async (t) => {
  const { ruf, posts } = await aufbau(t);
  for (const args of [{ spur: 5, instrument: 'rb338' }, { spur: 1, instrument: 'moog' }, { spur: 1, instrument: 'bk:' }, { spur: 0, instrument: 'rb338' }]) {
    const r = await ruf(args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.match(text(r), /argument_ungueltig/);
  }
  assert.deepEqual(posts(), []);
});

test('instrument: a Surge track without a host is wirt_fehlt and the text names instrumente produktion', async (t) => {
  const { ruf } = await aufbau(t, (m, u) => (u.startsWith('/proj/aendern') ? [409, { fehler: 'wirt_fehlt', text: 'host not running' }] : null));
  const r = await ruf({ spur: 4, instrument: 'surge:Pads/Warm Pad' });
  assert.equal(r.isError, true);
  assert.match(text(r), /wirt_fehlt/);
  assert.match(text(r), /instrumente \{produktion\}/);
});

test('instrument together with muster: the track is made first, the pattern goes to the new track', async (t) => {
  let n = 0;
  const { ruf, posts } = await aufbau(t, (m, u) => {
    if (m === 'GET' && u === '/proj/jam') { n += 1; return [200, lage(n === 1 ? [spur(1)] : [spur(1), spur(2, { spur_id: 'neu2' })])]; }
    return null;
  });
  const r = await ruf({ spur: 2, instrument: 'rb338', muster: 'note("c2")', bezeichnung: 'bass' });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(posts().map((x) => x.pfad), ['/proj/aendern?antwort=kurz', '/proj/jam/muster']);
  assert.deepEqual(posts()[1].koerper, { spur_id: 'neu2', code: 'note("c2")', bezeichnung: 'bass' });
});

test('conflicting or empty arguments are argument_ungueltig before any request', async (t) => {
  const { ruf, gesehen } = await aufbau(t);
  for (const args of [{ start: true, stopp: true }, { spur: 1 }, { muster: 's("bd")' }, { spur: 1, muster: 'a', stumm: true }, { neu: 'a', spur: 1, stumm: true },
    { szene: 'a', loeschen: true, sichern: true }, { spur: 1, muster: 'a', szene: 'b' }, { bezeichnung: 'x' }, { spur: 'one', muster: 'a' }]) {
    const r = await ruf(args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.match(text(r), /argument_ungueltig/, JSON.stringify(args));
  }
  assert.deepEqual(gesehen, []);
});

test('nach_produktion sends {take} (or {}) to /proj/jam/produktion and answers with the hint', async (t) => {
  const { ruf, posts } = await aufbau(t, (m, u) => (u === '/proj/jam/produktion' ? [200, { slug: 'm-take-2', name: 'M take 2', takte: 16 }] : null));
  let r = await ruf({ nach_produktion: true, take: 2 });
  assert.ok(!r.isError, text(r));
  const j = JSON.parse(text(r));
  assert.deepEqual([j.slug, j.name, j.takte], ['m-take-2', 'M take 2', 16]);
  assert.match(j.hinweis, /proj_oeffnen/);
  assert.match(j.hinweis, /keeps playing/);
  r = await ruf({ nach_produktion: true });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(posts().map((x) => [x.pfad, x.quelle, x.koerper]), [['/proj/jam/produktion', 'cypher', { take: 2 }], ['/proj/jam/produktion', 'cypher', {}]]);
});

test('nach_produktion with szenen sends {szenen, takte}', async (t) => {
  const { ruf, posts } = await aufbau(t, (m, u) => (u === '/proj/jam/produktion' ? [200, { slug: 'm-scenes', name: 'M scenes', takte: 24 }] : null));
  let r = await ruf({ nach_produktion: true, szenen: ['build', 'drop', 'break'], takte: 8 });
  assert.ok(!r.isError, text(r));
  r = await ruf({ nach_produktion: true, szenen: ['build'] });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(posts().map((x) => x.koerper), [{ szenen: ['build', 'drop', 'break'], takte: 8 }, { szenen: ['build'] }]);
});

test('nach_produktion passes {szene, takte} entries through unchanged', async (t) => {
  const { ruf, posts } = await aufbau(t, (m, u) => (u === '/proj/jam/produktion' ? [200, { slug: 'm-scenes', name: 'M scenes', takte: 20 }] : null));
  const szenen = ['intro', { szene: 'build', takte: 16 }, { szene: 'drop', takte: 4 }];
  const r = await ruf({ nach_produktion: true, szenen });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(posts().map((x) => x.koerper), [{ szenen }]);
});

test('bad szenen entries are argument_ungueltig before any request', async (t) => {
  const { ruf, gesehen } = await aufbau(t);
  for (const szenen of [[5], [{ szene: 'a', takte: 4, x: 1 }], [{ szene: 'a', takte: 0 }], [{ szene: 'a', takte: 65 }], [{ takte: 4 }], [{ szene: 'a' }], [{ szene: 'a', takte: 1.5 }]]) {
    const r = await ruf({ nach_produktion: true, szenen });
    assert.equal(r.isError, true, JSON.stringify(szenen));
    assert.match(text(r), /argument_ungueltig/, JSON.stringify(szenen));
  }
  assert.deepEqual(gesehen, []);
});

test('takes reads GET /proj/jam/takes', async (t) => {
  const liste = { takes: [{ take: 1, zeit: 'x', takte: 8, wer: ['cypher'], laeuft: false }] };
  const { ruf, gesehen } = await aufbau(t, (m, u) => (u === '/proj/jam/takes' ? [200, liste] : null));
  const r = await ruf({ takes: true });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(JSON.parse(text(r)), liste);
  assert.deepEqual(gesehen.map((x) => [x.methode, x.pfad]), [['GET', '/proj/jam/takes']]);
});

test('kein_take comes through with its text and names jam start and takes', async (t) => {
  const { ruf } = await aufbau(t, (m, u) => (u === '/proj/jam/produktion' ? [404, { fehler: 'kein_take', text: 'no such take' }] : null));
  const r = await ruf({ nach_produktion: true });
  assert.equal(r.isError, true);
  assert.match(text(r), /kein_take/);
  assert.match(text(r), /no such take/);
  assert.match(text(r), /jam \{start: true\}/);
  assert.match(text(r), /jam \{takes: true\}/);
});

test('other refusals of the draft come through; kein_modul gets the neu text', async (t) => {
  const { ruf } = await aufbau(t, (m, u) => (u === '/proj/jam/produktion' ? [400, { fehler: 'szene_unbekannt', text: 'no scene', detail: 'x' }] : null));
  let r = await ruf({ nach_produktion: true, szenen: ['x'] });
  assert.equal(r.isError, true);
  assert.equal(JSON.parse(text(r)).fehler, 'szene_unbekannt');
  assert.equal(JSON.parse(text(r)).detail, 'x');
  const k = await aufbau(t, (m, u) => (u === '/proj/jam/takes' ? [409, { fehler: 'kein_modul', text: 'none' }] : null));
  r = await k.ruf({ takes: true });
  assert.match(JSON.parse(text(r)).text, NEU_HINWEIS);
});

test('nach_produktion and takes with other arguments are argument_ungueltig before any request', async (t) => {
  const { ruf, gesehen } = await aufbau(t);
  for (const args of [{ nach_produktion: true, spur: 1, stumm: true }, { nach_produktion: true, szene: 'a' }, { nach_produktion: true, start: true }, { nach_produktion: true, stopp: true },
    { nach_produktion: true, neu: 'a' }, { nach_produktion: true, take: 1, szenen: ['a'] }, { nach_produktion: true, take: 0 }, { nach_produktion: true, take: 1.5 },
    { nach_produktion: true, szenen: [] }, { nach_produktion: true, szenen: ['a', ''] }, { nach_produktion: true, szenen: 'a' }, { nach_produktion: true, szenen: ['a'], takte: 0 },
    { nach_produktion: true, szenen: ['a'], takte: 65 }, { nach_produktion: true, takte: 8 }, { nach_produktion: false, take: 1 }, { take: 1 }, { szenen: ['a'] }, { takte: 8 },
    { takes: true, nach_produktion: true }, { takes: true, start: true }, { takes: true, spur: 1, stumm: true }, { takes: false }]) {
    const r = await ruf(args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.match(text(r), /argument_ungueltig/, JSON.stringify(args));
  }
  assert.deepEqual(gesehen, []);
});

test('the class row: schreiben, only stopp is destructive (stops sound)', () => {
  const e = HAND_KLASSEN.jam;
  assert.equal(e.stufe, 'schreiben');
  assert.equal(e.aktionen.stopp.stufe, 'zerstoerend');
  assert.equal(e.aktionen.stopp.art, 'stoppt_klang');
  assert.equal(klasseVon('jam', 'stopp').stufe, 'zerstoerend');
  assert.equal(klasseVon('jam', null).stufe, 'schreiben');
  assert.equal(klasseVon('jam', 'nach_produktion').stufe, 'schreiben');
  assert.equal(klasseVon('jam', 'nach_produktion').art, undefined);
});

test('zurueck sends {takt} to /proj/jam/zurueck and the answer comes through', async (t) => {
  const antwort = { takt_ab: 9, sofort: false, spuren: [{ spur_id: 's1' }], take: 2, takt: 5 };
  const { ruf, posts } = await aufbau(t, (m, u) => (u === '/proj/jam/zurueck' ? [200, antwort] : null));
  const r = await ruf({ zurueck: 5 });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(JSON.parse(text(r)), antwort);
  assert.deepEqual(posts().map((x) => [x.pfad, x.quelle, x.koerper]), [['/proj/jam/zurueck', 'cypher', { takt: 5 }]]);
});

test('zurueck with take sends {takt, take}', async (t) => {
  const { ruf, posts } = await aufbau(t, (m, u) => (u === '/proj/jam/zurueck' ? [200, { takt_ab: 3, sofort: true, spuren: [], take: 1, takt: 2 }] : null));
  const r = await ruf({ zurueck: 2, take: 1 });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(posts().map((x) => x.koerper), [{ takt: 2, take: 1 }]);
});

test('zurueck with spur or other groups is refused locally; bad bar or take too', async (t) => {
  const { ruf, gesehen } = await aufbau(t);
  for (const args of [{ zurueck: 2, spur: 1, stumm: true }, { zurueck: 2, start: true }, { zurueck: 2, szene: 'a' }, { zurueck: 2, nach_produktion: true },
    { zurueck: 0 }, { zurueck: 1.5 }, { zurueck: 'x' }, { zurueck: 2, take: 0 }, { zurueck: 2, szenen: ['a'] }, { zurueck: 2, takte: 8 }]) {
    const r = await ruf(args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.match(text(r), /argument_ungueltig/, JSON.stringify(args));
  }
  assert.deepEqual(gesehen, []);
});

test('takt_ungueltig and muster_fehler of zurueck come through with their text', async (t) => {
  let k = await aufbau(t, (m, u) => (u === '/proj/jam/zurueck' ? [400, { fehler: 'takt_ungueltig', text: 'the bar is not a whole number from 1 to the length of that take' }] : null));
  let r = await k.ruf({ zurueck: 99 });
  assert.equal(r.isError, true);
  assert.match(text(r), /takt_ungueltig/);
  assert.match(text(r), /from 1 to the length of that take/);
  k = await aufbau(t, (m, u) => (u === '/proj/jam/zurueck' ? [400, { fehler: 'muster_fehler', text: 'bad token', spur_id: 's2' }] : null));
  r = await k.ruf({ zurueck: 2 });
  assert.match(JSON.parse(text(r)).text, /bad token \(track 2\); nothing was launched/);
  k = await aufbau(t, (m, u) => (u === '/proj/jam/zurueck' ? [404, { fehler: 'kein_take', text: 'no such take' }] : null));
  r = await k.ruf({ zurueck: 2 });
  assert.match(text(r), /jam \{takes: true\}/);
});

test('nach_produktion prints the hints of thinned, dropped or unrecorded rides', async (t) => {
  const hinweise = ['fader of T1: 3 rides thinned', 'send of T2: not recorded, the track has a lane'];
  const { ruf } = await aufbau(t, (m, u) => (u === '/proj/jam/produktion' ? [200, { slug: 's', name: 'S', takte: 8, hinweise }] : null));
  const j = JSON.parse(text(await ruf({ nach_produktion: true })));
  assert.deepEqual(j.hinweise, hinweise);
  assert.match(j.hinweis, /hinweise/);
  const leer = await aufbau(t, (m, u) => (u === '/proj/jam/produktion' ? [200, { slug: 's', name: 'S', takte: 8, hinweise: [] }] : null));
  const k = JSON.parse(text(await leer.ruf({ nach_produktion: true })));
  assert.deepEqual(k.hinweise, []);
  assert.doesNotMatch(k.hinweis, /hinweise/);
});

test('muster prints the reasons of ignored controls as one sentence per field', async (t) => {
  const antwort = { takt_ab: 5, sofort: false, periode_takte: 2, loop_takte: 2, naht: false, ohne_ziel: ['room', 'cutoff', 'x'], ohne_ziel_gruende: { room: 'kein_send', cutoff: 'kein_filter' } };
  const { ruf } = await aufbau(t, (m, u) => (u === '/proj/jam/muster' ? [200, antwort] : null));
  const j = JSON.parse(text(await ruf({ spur: 1, muster: 's("bd").room(.3)' })));
  assert.deepEqual(j.ohne_ziel_gruende, antwort.ohne_ziel_gruende);
  assert.equal(j.ohne_ziel_saetze.length, 2);
  assert.match(j.ohne_ziel_saetze[0], /^room: .*send.*hall or delay return/);
  assert.match(j.ohne_ziel_saetze[1], /^cutoff: .*filter/);
  assert.ok(!j.ohne_ziel_saetze.some((s) => s.startsWith('x')));
});

test('W29 J1: schritte reads GET /proj/jam/schritte, is a read (class lesen, aktion header schritte); the description tells when to look', async (t) => {
  const karte = { modul: { slug: 'm', name: 'M' }, takt: 1, takte: 4, raster: 16, stroeme: [{ strom: 1, spur: 'T1', stimmen: [] }], hinweise: ['x'] };
  const { c, ruf, gesehen } = await aufbau(t, (m, u) => (u === '/proj/jam/schritte' ? [200, karte] : null));
  const r = await ruf({ schritte: true });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(JSON.parse(text(r)), karte);
  assert.deepEqual(gesehen.map((x) => [x.methode, x.pfad, x.aktion]), [['GET', '/proj/jam/schritte', 'schritte']]);
  assert.equal(klasseVon('jam', 'schritte').stufe, 'lesen');
  const w = (await c.listTools()).tools.find((x) => x.name === 'jam');
  assert.match(voll(w), /\{schritte: true\}.*before a bass or a second percussion layer/s);
});

test('W29 J1: without a module schritte answers kein_modul with the neu text; schritte with other groups or arguments is refused locally', async (t) => {
  const { ruf, gesehen } = await aufbau(t, (m, u) => (u === '/proj/jam/schritte' ? [409, { fehler: 'kein_modul' }] : null));
  const r = await ruf({ schritte: true });
  assert.ok(r.isError);
  assert.match(text(r), /kein_modul/);
  assert.match(JSON.parse(text(r)).text, NEU_HINWEIS);
  const n = gesehen.length;
  for (const args of [{ schritte: true, takes: true }, { schritte: true, spur: 1, muster: 'note("c3")' }, { schritte: 1 }, { schritte: true, pruefen: true }]) {
    const x = await ruf(args);
    assert.ok(x.isError, JSON.stringify(args));
    assert.match(text(x), /argument_ungueltig/, JSON.stringify(args));
  }
  assert.equal(gesehen.length, n, 'nothing was sent');
});

test('W29 J3: pruefen with spur and muster sends pruefen true to the same route and the answer comes through; elsewhere it is refused locally', async (t) => {
  const antwort = { ok: true, pruefen: true, geschrieben: false, hinweise: ['Low hits together on step 1'], karte: { strom: 2, spur: 'T2', stimmen: [] } };
  const { ruf, posts } = await aufbau(t, (m, u) => (u === '/proj/jam/muster' ? [200, antwort] : null));
  const r = await ruf({ spur: 2, muster: 'note("c1")', pruefen: true });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(JSON.parse(text(r)), antwort);
  assert.deepEqual(posts().map((x) => [x.pfad, x.koerper]), [['/proj/jam/muster', { spur_id: 's2', code: 'note("c1")', pruefen: true }]]);
  const n = posts().length;
  for (const args of [{ spur: 2, stumm: true, pruefen: true }, { spur: 2, pruefen: true }, { spur: 4, instrument: 'rb338', muster: 'note("c1")', pruefen: true }, { spur: 2, muster: 'note("c1")', pruefen: 'ja' }, { pruefen: true }]) {
    const x = await ruf(args);
    assert.ok(x.isError, JSON.stringify(args));
    assert.match(text(x), /argument_ungueltig/, JSON.stringify(args));
  }
  assert.equal(posts().length, n);
  await ruf({ spur: 2, muster: 'note("c1")' });
  assert.equal('pruefen' in posts().at(-1).koerper, false, 'a plain write does not carry pruefen');
});
