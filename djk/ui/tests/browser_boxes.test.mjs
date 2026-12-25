// BOXES section (groovebox plan 1 task 9): the rows from GET /maschine/boxen and LOAD A..D against a stand-in host.
import test from 'node:test';
import assert from 'node:assert/strict';
import { kollektionenHtml, loesePosten, bindeKollektionen } from '../public/collections.js';
import { zeigeKollektionsMenue } from '../public/browser/kollektion_menue.js';
import { boxenZeilen, ladeBoxen, ladeBox, ladeGenres, LADE_PLAETZE, werkboxenText, legeWerkboxen } from '../public/browser/sektion_boxes.js';
import { neuerSchreiber } from '../public/maschine/write.js';

const host = (antworten = {}) => {
  const g = { posts: [], meldungen: [], gets: [] };
  g.holeGet = async (url) => { g.gets.push(url); return antworten[url] ?? { status: 200, j: { boxen: [] } }; };
  g.holeJson = async (url, body) => { g.posts.push([url, body]); return antworten[url] ?? { status: 200, j: { ok: true } }; };
  g.melde = (t, f) => g.meldungen.push([t, f === true]);
  return g;
};
const BOXEN = { boxen: [{ slug: 'acid', name: 'Acid box', typ: 'rb338', einheiten: 2, geaendert: '2026-12-03T10:00:00.000Z' }] };

test('rows: name, unit count; the keys are LOAD A..D', () => {
  assert.deepEqual(boxenZeilen(BOXEN).map((z) => [z.slug, z.text]), [['acid', 'Acid box, 2 units']]);
  assert.deepEqual(boxenZeilen({ boxen: [{ slug: 'x', name: 'X', typ: 'rb338', einheiten: 1 }] }).map((z) => z.text), ['X, 1 unit']);
  assert.deepEqual(boxenZeilen(null), []);
  assert.deepEqual(LADE_PLAETZE.map((p) => p.text), ['LOAD A', 'LOAD B', 'LOAD C', 'LOAD D', 'LOAD E', 'LOAD F', 'LOAD G', 'LOAD H']   /* U3: a box goes to any place but the loop player's */);
});

test('LOAD C posts the place; a 409 answer shows its text', async () => {
  let h = host();
  const r = await ladeBox(h, { slug: 'acid', name: 'Acid box' }, 3);
  assert.equal(r.status, 'ok');
  assert.deepEqual(h.posts, [['/maschine/modul', { slug: 'acid', platz: 3, ersetzen: true }]]);
  h = host({ '/maschine/modul': { status: 409, j: { fehler: 'platz_belegt', text: 'place 3 is occupied' } } });
  const f = await ladeBox(h, { slug: 'acid', name: 'Acid box' }, 3);
  assert.equal(f.status, 'fehler');
  assert.deepEqual(h.meldungen, [['place 3 is occupied', true]]);
});

test('LOAD shows the specific routing_grenze text of the server, not the generic reason', async () => {
  const text = 'Machine 3, unit 1: the box carries a DELAY that needs a return, but all 8 returns of the target are in use (0 free). Free a return first.';
  const h = host({ '/maschine/modul': { status: 409, j: { fehler: 'routing_grenze', text, detail: text } } });
  const f = await ladeBox(h, { slug: 'acid', name: 'Acid box' }, 3);
  assert.deepEqual([f.status, f.grund], ['fehler', 'routing_grenze']);
  assert.deepEqual(h.meldungen, [[text, true]]);
});

test('ladeBoxen sorts the answer into states', async () => {
  assert.equal((await ladeBoxen(host({ '/maschine/boxen': { status: 200, j: BOXEN } }))).zeilen.length, 1);
  assert.equal((await ladeBoxen(host({ '/maschine/boxen': { status: 404 } }))).status, 'nicht_da');
});

// ---- task 10: boxes in collections ----
test('a box item resolves against the box list; a deleted module shows as missing, draggable never', async () => {
  const q = { holeGet: async () => ({ status: 200, j: BOXEN }), katalog: null, boxen: BOXEN.boxen };
  const da = await loesePosten({ art: 'box', slug: 'acid' }, q);
  assert.deepEqual([da.text, da.fehlt, da.typ, da.box?.slug], ['Acid box, 2 units', false, null, 'acid']);
  const weg = await loesePosten({ art: 'box', slug: 'gone' }, q);
  assert.deepEqual([weg.text, weg.fehlt, weg.typ], ['gone (missing)', true, null]);
});

test('an open collection renders LOAD A..D on a box row only; a missing box has none', () => {
  const zeilen = [
    { posten: { art: 'box', slug: 'acid' }, text: 'Acid box, 2 units', typ: null, nutzlast: null, fehlt: false, box: { slug: 'acid', name: 'Acid box' } },
    { posten: { art: 'box', slug: 'gone' }, text: 'gone (missing)', typ: null, nutzlast: null, fehlt: true }];
  const h = kollektionenHtml({ liste: [], offen: { slug: 'k', name: 'K', geaendert: 'g', zeilen } });
  for (const l of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']) assert.match(h, new RegExp(`>LOAD ${l}<`));
  assert.equal((h.match(/data-koll-aktion="box-laden"/g) ?? []).length, 8);
  assert.equal((h.match(/data-koll-aktion="weg"/g) ?? []).length, 2);
  assert.match(h, /<span class="koll-art">Box<\/span>/);
});

test('LOAD C on a collection row posts /maschine/modul with place 3', async () => {
  const posts = [];
  const posten = [{ art: 'box', slug: 'acid' }, { art: 'box', slug: 'gone' }];
  const get = { '/kollektionen/k': { status: 200, j: { slug: 'k', name: 'K', geaendert: 'g', posten } },
    '/maschine/boxen': { status: 200, j: BOXEN }, '/presets/katalog': { status: 404 } };
  const w = { innerHTML: '', h: {}, addEventListener(n, f) { (this.h[n] ??= []).push(f); } };
  const ctx = { holeGet: async (u) => get[u] ?? { status: 404 }, holeJson: async (u, b) => { posts.push([u, b]); return { status: 200, j: { ok: true } }; },
    melde: () => {} };
  const k = bindeKollektionen(ctx, { wurzel: w });
  await k.oeffne('k');
  assert.match(w.innerHTML, /Acid box, 2 units/);
  assert.match(w.innerHTML, /gone \(missing\)/);
  const knopf = { dataset: { kollAktion: 'box-laden', kollI: '0', kollPlatz: '3' }, disabled: false };
  for (const f of w.h.click) f({ target: { closest: (q) => (q === '[data-koll-aktion]' ? knopf : null) } });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(posts, [['/maschine/modul', { slug: 'acid', platz: 3, ersetzen: true }]]);
});

test('right click on a box adds {art: box, slug}; a collection that holds it is disabled', async () => {
  const get = { '/kollektionen': { status: 200, j: [{ slug: 'a', name: 'A' }, { slug: 'b', name: 'B' }] },
    '/kollektionen/a': { status: 200, j: { posten: [{ art: 'box', slug: 'acid' }] } }, '/kollektionen/b': { status: 200, j: { posten: [] } } };
  const h = host(get);
  let punkte;
  await zeigeKollektionsMenue(h, { art: 'box', slug: 'acid' }, 1, 2, { menue: (p) => { punkte = p; } });
  assert.deepEqual(punkte.slice(0, 2).map((p) => [p.text, p.aus]), [['Add to A', true], ['Add to B', false]]);
  await punkte[1].aktion();
  assert.deepEqual(h.posts.at(-1), ['/kollektionen/b/posten', { hinzu: [{ art: 'box', slug: 'acid' }] }]);
});

// ---- factory boxes (POST /maschine/werkboxen) ----
test('werkboxenText: made, there already, nothing', () => {
  assert.equal(werkboxenText({ angelegt: [{}, {}], vorhanden: [{}] }), 'Made 2 factory boxes, 1 were there already');
  assert.equal(werkboxenText({ angelegt: [{}], vorhanden: [] }), 'Made 1 factory box');
  assert.equal(werkboxenText({ angelegt: [], vorhanden: [{}, {}] }), 'All 2 factory boxes are there already');
  assert.equal(werkboxenText({ angelegt: [], vorhanden: [] }), 'No factory boxes found for RAWLINE');
});

test('factory boxes come grouped by genre and LOAD names the box by werk', async () => {
  const h = host({ '/maschine/werkboxen': { status: 200, j: { boxes: [{ id: 'a-1', name: 'One', genre: 'techno', bpm: 138, typ: 'takt16' },
    { id: 'b-2', name: 'Two', genre: 'acid', bpm: 136, typ: 'frei' }, { id: 'c-3', name: 'Three', genre: 'techno', bpm: null, typ: 'frei' }] } } });
  const genres = await ladeGenres(h);
  assert.deepEqual(genres.map(([g, z]) => [g, z.map((b) => b.text)]), [['techno', ['One, 138 BPM, TAKT-16', 'Three']], ['acid', ['Two, 136 BPM']]]);
  await ladeBox(h, genres[0][1][0], 2);
  assert.deepEqual(h.posts.at(-1), ['/maschine/modul', { werk: 'a-1', platz: 2, ersetzen: true }]);
  assert.deepEqual(await ladeGenres(host({ '/maschine/werkboxen': { status: 404 } })), []);
});

test('a box made for another tempo says so behind the line of LOAD, and the writer of a place says it too', async (t) => {
  const note = 'One is made for 138 BPM, the studio runs at 120';
  const h = host({ '/maschine/modul': { status: 200, j: { ok: true, tempo_note: note } } });
  await ladeBox(h, { werk: 'a-1', name: 'One' }, 3);
  assert.equal(h.meldungen.at(-1)[0], `Loaded One onto place C. ${note}`);
  const lines = [], alt = globalThis.fetch;
  t.after(() => { globalThis.fetch = alt; });
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true, tempo_note: note }) });
  await neuerSchreiber({ melde: (...x) => lines.push(x) }).sende('/maschine/modul', { werk: 'a-1', platz: 3 });
  assert.deepEqual(lines, [[note]]);
});

test('legeWerkboxen posts the voice type and tells the result; a refusal shows its text', async () => {
  let h = host({ '/maschine/werkboxen': { status: 200, j: { angelegt: [{ slug: 'a', name: 'A' }], vorhanden: [] } } });
  const r = await legeWerkboxen(h);
  assert.deepEqual([r.status, r.angelegt], ['ok', 1]);
  assert.deepEqual(h.posts, [['/maschine/werkboxen', { typ: 'rawline' }]]);
  assert.deepEqual(h.meldungen, [['Made 1 factory box', false]]);
  h = host({ '/maschine/werkboxen': { status: 409, j: { fehler: 'ki_gestoppt', text: 'the agent is stopped' } } });
  assert.equal((await legeWerkboxen(h)).status, 'fehler');
  assert.deepEqual(h.meldungen, [['the agent is stopped', true]]);
});
