// A free box on the page (free_tracks.js in the TAKT housing): an empty box offers the starting sets and + TRACK; the picker offers instruments, the
// RB-338 and sounds; SWAP and REMOVE work on the selected track; a refusal stays readable and UNDO takes the last change back.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

let baueFreiSpuren, baueTaktGehaeuse, passtSuche;
const warte = async () => { for (let i = 0; i < 30; i++) await new Promise((ok) => setImmediate(ok)); };
const GRAPHEN = [{ name: 'synth-poly', art: 'instrument' }, { name: 'fx-delay', art: 'effekt' }];
const SETS = [{ id: 'acid', name: 'Acid', text: 'A figure and a filter.' }, { id: 'break', name: 'Break', text: 'A cut break.' }];
const KITS = [{ slug: 'techno', name: 'Techno', sounds: [{ role: 'closed_hat', name: 'Closed hat' }] }];
// GET /maschine/kits `breaks`: what the server read from breaks.json
const BREAKS = [
  { factory: 'breaks/two-step-170.flac', label: 'Two Step', name: 'Two Step', bpm: 170, slices: 32, genre: 'dnb', part: 'A', feel: 'Straight and dry.' },
  { factory: 'breaks/dust-b.flac', label: 'Dust Step B', name: 'Dust Step', bpm: 172, slices: 16, genre: 'jungle', part: 'B', feel: 'The fill.' },
];
let kitsAnswer = { kits: KITS, breaks: BREAKS };

before(async () => {
  installiere({ html: '', antworten: {
    'GET /graphen': { j: { graphen: GRAPHEN } }, 'GET /maschine/kits': { j: kitsAnswer }, 'GET /maschine/saetze': { j: { sets: SETS } },
    'GET /bestand': { j: [] }, 'GET /loops': { j: [] }, 'GET /maschine/boxen': { j: { boxen: [] } } } });
  ({ baueFreiSpuren } = await import('../public/maschine/free_tracks.js'));
  ({ baueTaktGehaeuse } = await import('../public/maschine/bar_gehaeuse.js'));
  ({ passtSuche } = await import('../public/instrument_groups.js'));
});

function aufbau(spuren = [], antwort = () => ({ ok: true, j: { ok: true, rev: 7, spur: spuren.length + 1 } })) {
  const post = [], gewaehlt = [], wahlen = [];
  const stand = { typ: 'frei', spuren };
  const teil = baueFreiSpuren({ platz: 2, stand: () => stand, spur: () => 1, waehle: (n) => gewaehlt.push(n), graphVon: () => 'synth-poly',
    sende: (pfad, daten) => { post.push([pfad, daten]); return Promise.resolve(antwort(pfad, daten)); }, oeffneWahl: (o) => wahlen.push(o) });
  teil.zeichne();
  const taste = (s, n = 0) => teil.fuss.querySelectorAll(s)[n] ?? teil.leer.querySelectorAll(s)[n];
  return { teil, post, gewaehlt, wahlen, stand, taste };
}

test('an empty box offers the starting sets as one click each, with UNDO after it', async () => {
  const z = aufbau([]);
  await warte();
  const saetze = z.teil.leer.querySelectorAll('button.tg-satz');
  assert.deepEqual([...saetze].map((b) => b.dataset.satz), ['acid', 'break']);
  saetze[1].click(); await warte();
  assert.deepEqual(z.post, [['/maschine/satz', { platz: 2, satz: 'break' }]]);
  assert.deepEqual(z.gewaehlt, [1]);
  const undo = z.taste('button.tg-spur-undo');
  assert.ok(!undo.hidden);
  undo.click(); await warte();
  assert.deepEqual(z.post.at(-1), ['/proj/undo', { rev: 7 }]);
});

test('after UNDO the key offers REDO, after REDO it offers UNDO again', async () => {
  let rev = 6;
  const z = aufbau([], () => ({ ok: true, j: { ok: true, rev: ++rev, spur: 1 } }));
  await warte();
  z.teil.leer.querySelectorAll('button.tg-satz')[0].click(); await warte();
  const key = z.taste('button.tg-spur-undo');
  assert.equal(key.textContent, 'UNDO');
  key.click(); await warte();
  assert.deepEqual([key.textContent, key.hidden], ['REDO', false]);
  key.click(); await warte();
  assert.deepEqual(z.post.at(-1), ['/proj/redo', { rev: 8 }]);
  assert.deepEqual([key.textContent, key.hidden], ['UNDO', false]);
});

test('UNDO after REMOVE asks for that track, so later changes do not stand in the way; REDO removes it again', async () => {
  let rev = 6, refuse = false;
  const tracks = [{ spur_id: 's1' }, { spur_id: 's2' }];
  const z = aufbau(tracks, (pfad, d) => (refuse ? { ok: false, j: { text: 'A box holds 16 tracks.' } }
    : { ok: true, j: { ok: true, rev: ++rev, spur: d.aktion === 'zurueck' ? 1 : 0 } }));
  z.taste('button.tg-spur-weg').click(); await warte();
  z.stand.spuren = [{ spur_id: 's2' }];
  const key = z.taste('button.tg-spur-undo');
  refuse = true; key.click(); await warte();
  assert.deepEqual([key.textContent, key.hidden], ['UNDO', false], 'a refused UNDO stays offered');
  refuse = false; key.click(); await warte();
  assert.deepEqual(z.post.at(-1), ['/maschine/spur', { platz: 2, aktion: 'zurueck', rev: 7 }]);
  assert.deepEqual([key.textContent, z.gewaehlt.at(-1)], ['REDO', 1]);
  z.stand.spuren = [{ spur_id: 's1' }, { spur_id: 's2' }];
  key.click(); await warte();
  assert.deepEqual(z.post.at(-1), ['/maschine/spur', { platz: 2, aktion: 'weg', spur: 1 }], 'REDO removes the track that came back');
  assert.equal(key.textContent, 'UNDO');
});

test('in an empty box UNDO / REDO stands beside + TRACK: the track column is not shown there', async () => {
  const z = aufbau([]);
  await warte();
  z.teil.leer.querySelectorAll('button.tg-satz')[0].click(); await warte();
  z.teil.zeichne();
  assert.equal(z.teil.leer.querySelectorAll('button.tg-spur-undo').length, 1);
  z.stand.spuren = [{ spur_id: 's1' }];
  z.teil.zeichne();
  assert.equal(z.teil.leer.querySelectorAll('button.tg-spur-undo').length, 0);
  assert.equal(z.teil.fuss.querySelectorAll('button.tg-spur-undo').length, 1);
});

const pick = async () => {
  const z = aufbau([]);
  z.teil.leer.querySelectorAll('button.tg-spur-neu')[0].click(); await warte();
  return { ...z, w: z.wahlen[0] };
};
const rowsOf = (w, id) => w.zusatz.find((s) => s.id === id).eintraege.map((e) => e.text ?? e.name);   // what the picker writes into a row

test('the picker lists the breaks as their own group, each with name, the tempo it was made for and its feel', async () => {
  const { w } = await pick();
  assert.equal(w.zusatz.find((s) => s.id === 'breaks').name, 'Breaks');
  assert.deepEqual(rowsOf(w, 'breaks'), ['Two Step · 170 BPM · Straight and dry.', 'Dust Step B · 172 BPM · The fill.']);
  assert.deepEqual(rowsOf(w, 'sample'), ['Techno: Closed hat'], 'no break is left among the single sounds');
  const [two, dust] = w.zusatz.find((s) => s.id === 'breaks').eintraege;
  assert.ok(passtSuche(dust, 'jungle') && !passtSuche(two, 'jungle'), 'the search finds a break by its genre');
  assert.ok(passtSuche(two, 'break 170'));
  assert.notEqual(two.name, dust.name, 'the rows are told apart by their name field');
});

test('without a list there is no Breaks group and no break row', async () => {
  attrappe.antworten['GET /maschine/kits'] = { j: { kits: KITS, breaks: [] } };
  try {
    const { w } = await pick();
    assert.deepEqual(w.zusatz.map((s) => s.id), ['rb338', 'sample']);
    assert.deepEqual(rowsOf(w, 'sample'), ['Techno: Closed hat']);
  } finally { attrappe.antworten['GET /maschine/kits'] = { j: kitsAnswer }; }
});

test('+ TRACK selects the new track as soon as the stand holds it, so the next clicks go to it', async () => {
  const stand = { gruppe_id: 'g1', typ: 'frei', raster: 'takt', swing: 50, kanal: {}, lauf: { muster: null, ab_beat: 0, wartend: null },
    spuren: [{ spur_id: 's1', name: 'A.1', zellen: [], werte: {} }] };
  const spur = (id, graph) => ({ id, nr: 1, ausgang: { art: 'gruppe', id: 'g1' }, mzellen: Array(16).fill(null), geraet: { art: 'intern', name: 'bk', graph } });
  const proj = { spuren: [spur('s1', 'drums-909')] };
  const seite = { spur: 1 };
  const wurzel = new attrappe.body.constructor('div');
  attrappe.body.append(wurzel);
  let haus = null;
  const wahlen = [];
  haus = baueTaktGehaeuse(wurzel, { platz: 1, typ: 'frei', projekt: () => proj, stand: () => stand, editMuster: () => 1, spur: () => seite.spur,
    seite, sende: async () => ({ ok: true, j: { ok: true, rev: 3, spur: 2 } }), melde: () => {}, beat: () => 0, bpm: () => 124, fokus: () => {},
    beiAenderung: () => haus?.zeichne(), oeffneWahl: (o) => wahlen.push(o) });
  haus.zeichne(); await warte();
  wurzel.querySelectorAll('button.tg-spur-neu')[0].click(); await warte();
  wahlen[0].beiWahl(wahlen[0].eintraege[0]); await warte();   // the write is answered before the stand is read again
  proj.spuren.push(spur('s2', 'synth-poly'));
  stand.spuren.push({ spur_id: 's2', name: 'A.2', zellen: [], werte: {} });
  haus.zeichne(); await warte();
  assert.equal(seite.spur, 2);
  assert.equal(wurzel.querySelectorAll('.tg-kopf')[0].textContent, 'TRACK 2');
  haus.schliesse(); wurzel.remove();
});

test('+ TRACK offers instruments, the RB-338 and sounds (no effects, no kits) and adds the choice', async () => {
  const z = aufbau([]);
  z.teil.leer.querySelectorAll('button.tg-spur-neu')[0].click(); await warte();
  const w = z.wahlen[0];
  assert.deepEqual(w.eintraege.map((e) => e.name), ['synth-poly']);
  assert.deepEqual(w.zusatz.map((s) => s.id), ['rb338', 'breaks', 'sample']);
  const klaenge = w.zusatz[2].eintraege;
  assert.equal(klaenge.at(-1).factory, 'techno/closed-hat.flac');
  w.beiWahl(w.eintraege[0]); await warte();
  w.beiWahl(w.zusatz[0].eintraege[0]); await warte();
  w.beiWahl(w.zusatz[1].eintraege[0]); await warte();
  w.beiWahl(w.zusatz[1].eintraege[1]); await warte();
  w.beiWahl(klaenge[0]); await warte();
  assert.deepEqual(z.post.map((p) => p[1]), [
    { platz: 2, aktion: 'neu', geraet: 'bk:synth-poly' }, { platz: 2, aktion: 'neu', geraet: 'rb338' },
    { platz: 2, aktion: 'neu', factory: 'breaks/two-step-170.flac', slices: 32 }, { platz: 2, aktion: 'neu', factory: 'breaks/dust-b.flac', slices: 16 },
    { platz: 2, aktion: 'neu', factory: 'techno/closed-hat.flac' }]);
});

test('SWAP and REMOVE work on the selected track; the sentence of a refusal stays under the keys', async () => {
  let nein = false;
  const z = aufbau([{ spur_id: 's1' }, { spur_id: 's2' }], () => (nein ? { ok: false, j: { fehler: 'maschine_voll', text: 'A box holds 16 tracks.' } }
    : { ok: true, j: { rev: 3 } }));
  z.taste('button.tg-spur-tausch').click(); await warte();
  z.wahlen[0].beiWahl(z.wahlen[0].eintraege[0]); await warte();
  assert.deepEqual(z.post[0], ['/maschine/spur', { platz: 2, aktion: 'tauschen', spur: 1, geraet: 'bk:synth-poly' }]);
  z.taste('button.tg-spur-weg').click(); await warte();
  assert.deepEqual(z.post[1], ['/maschine/spur', { platz: 2, aktion: 'weg', spur: 1 }]);
  assert.deepEqual(z.gewaehlt, [1]);
  nein = true;
  z.taste('button.tg-spur-weg').click(); await warte();
  const meldung = z.teil.fuss.querySelectorAll('.tg-spur-meldung')[0];
  assert.ok(!meldung.hidden);
  assert.equal(meldung.textContent, 'A box holds 16 tracks.');
});

test('the housing of an empty free box shows the sets instead of the columns; with tracks it shows the columns', async () => {
  const stand = { gruppe_id: 'g1', typ: 'frei', raster: 'takt', swing: 50, spuren: [], kanal: {}, lauf: { muster: null, ab_beat: 0, wartend: null } };
  const proj = { spuren: [] };
  const wurzel = new attrappe.body.constructor('div');
  attrappe.body.append(wurzel);
  const haus = baueTaktGehaeuse(wurzel, { platz: 1, typ: 'frei', projekt: () => proj, stand: () => stand, editMuster: () => 1, spur: () => 1,
    seite: { spur: 1 }, sende: async () => ({ ok: true, j: {} }), melde: () => {}, beat: () => 0, bpm: () => 124, fokus: () => {} });
  haus.zeichne(); await warte();
  const eins = (s) => wurzel.querySelectorAll(s)[0];
  assert.ok(!eins('.tg-leer').hidden);
  assert.ok(eins('.tg-mitte').hidden && eins('.tg-links').hidden && eins('.tg-rechts').hidden);
  assert.equal(wurzel.querySelectorAll('button.tg-satz').length, 2);
  proj.spuren = [{ id: 's1', nr: 1, ausgang: { art: 'gruppe', id: 'g1' }, mzellen: Array(16).fill(null), geraet: { art: 'intern', name: 'bk', graph: 'synth-poly' } }];
  stand.spuren = [{ spur_id: 's1', name: 'A.1', zellen: [], werte: {} }];
  haus.zeichne(); await warte();
  assert.ok(eins('.tg-leer').hidden && !eins('.tg-mitte').hidden);
  assert.equal(eins('.ma-spur-klang').textContent, 'synth-poly', 'the row names its instrument');
  haus.schliesse(); wurzel.remove();
});
