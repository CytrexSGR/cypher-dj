// The SAMPLE bar of the TAKT face on the DOM stand-in: name and waveform of the selected track, previous and next, trim by dragging an edge,
// LOAD KIT and UNDO LOAD, and drops of sounds on track rows. Elements are compared with `a === b`, never with assert.equal.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

let baueKlangLeiste, bindeKlangAblage, vergissKits, klangZiehbar, El;
const warte = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };

before(async () => {
  installiere({ html: '', antworten: {} });
  ({ baueKlangLeiste, bindeKlangAblage, vergissKits } = await import('../public/maschine/bar_sound.js'));
  ({ klangZiehbar } = await import('../public/maschine/sound_drag.js'));
  El = attrappe.body.constructor;
});

const SAMPLE = { name: 'Kick 909', source: 'factory kit techno', frames: 9600, start: 0, end: 1, peaks: Array(400).fill(0.5), step: { index: 1, count: 3 } };
const KITS = { standard: 'techno', kits: [{ slug: 'techno', name: 'Techno' }, { slug: 'hard', name: 'Hard techno' }] };

function aufbau({ graph = 'tk-kick-1', sample = SAMPLE, ordner = '/music/drums', antwort = { ok: true, j: { rev: 7 } } } = {}) {
  vergissKits();
  const gesendet = [], gemeldet = [], gelesen = [];
  const zustand = { spur: 3, graph };
  const leiste = baueKlangLeiste({
    platz: 1, nr: () => zustand.spur, graph: () => zustand.graph, melde: (t) => gemeldet.push(t),
    sende: async (pfad, daten) => { gesendet.push([pfad, daten]); return antwort; },
    holen: async (pfad) => {
      gelesen.push(pfad);
      return { ok: true, status: 200, json: async () => (pfad === '/maschine/kits' ? KITS : { platz: 1, spur: zustand.spur, takt: true, graph: zustand.graph, sample }) };
    },
    waehleOrdner: async () => ordner,
  });
  const eins = (s) => leiste.knoten.querySelectorAll(s)[0];
  const taste = (text) => leiste.knoten.querySelectorAll('button').find((b) => b.textContent === text);
  return { leiste, gesendet, gemeldet, gelesen, zustand, eins, taste };
}

test('the bar names the sample of the selected track, reads it once per sound and offers the factory kits', async () => {
  const a = aufbau();
  a.leiste.zeichne(); a.leiste.zeichne();
  await warte();
  a.leiste.zeichne();
  assert.equal(a.eins('.tg-klang-name').textContent, 'Kick 909');
  assert.deepEqual(a.gelesen.filter((p) => p.startsWith('/maschine/klang')), ['/maschine/klang?platz=1&spur=3']);
  assert.deepEqual(a.eins('.tg-klang-kit').querySelectorAll('option').map((o) => o.textContent), ['LOAD KIT', 'Techno', 'Hard techno', 'DRUM FOLDER…']);
  a.zustand.spur = 4;
  a.leiste.zeichne();
  await warte();
  assert.equal(a.gelesen.filter((p) => p.startsWith('/maschine/klang')).length, 2);
});

test('the placeholder has a name and nothing to read; another voice hides the bar', async () => {
  const a = aufbau({ graph: 'takt-stimme' });
  a.leiste.zeichne();
  await warte();
  assert.equal(a.eins('.tg-klang-name').textContent, 'noise (no sample)');
  assert.equal(a.gelesen.filter((p) => p.startsWith('/maschine/klang')).length, 0);
  a.zustand.graph = 'lowline-stimme';
  a.leiste.zeichne();
  assert.equal(a.leiste.knoten.hidden, true);
});

test('previous and next step the selected track, and a load can be taken back once', async () => {
  const a = aufbau();
  a.leiste.zeichne();
  assert.equal(a.taste('UNDO LOAD').hidden, true);
  a.taste('◀').click();
  a.taste('▶').click();
  await warte();
  assert.deepEqual(a.gesendet, [['/maschine/klang', { platz: 1, spur: 3, step: -1 }], ['/maschine/klang', { platz: 1, spur: 3, step: 1 }]]);
  assert.equal(a.taste('UNDO LOAD').hidden, false);
  a.taste('UNDO LOAD').click();
  assert.deepEqual(a.gesendet.at(-1), ['/proj/undo', { rev: 7 }]);
  assert.equal(a.taste('UNDO LOAD').hidden, true);
});

test('a load that changed nothing offers no UNDO LOAD: it would take back the edit before it', async () => {
  const a = aufbau({ antwort: { ok: true, j: { rev: 7, changed: false } } });
  a.leiste.zeichne();
  a.taste('▶').click();
  await warte();
  assert.equal(a.taste('UNDO LOAD').hidden, true);
});

test('after a load that changed nothing an older UNDO LOAD goes when something else moved on since', async () => {
  const antwort = { ok: true, j: { rev: 7, changed: true } };
  const a = aufbau({ antwort });
  a.leiste.zeichne();
  a.taste('▶').click();
  await warte();
  antwort.j = { rev: 7, changed: false };
  a.taste('▶').click();
  await warte();
  assert.equal(a.taste('UNDO LOAD').hidden, false, 'nothing happened in between: the last load can still be taken back');
  antwort.j = { rev: 9, changed: false };
  a.taste('▶').click();
  await warte();
  assert.equal(a.taste('UNDO LOAD').hidden, true);
});

test('a trim the server refuses or does not take is read again, the handles do not keep what did not happen', async () => {
  for (const antwort of [{ ok: false, j: { text: 'no' } }, { ok: true, j: { rev: 7, changed: false } }]) {
    const a = aufbau({ antwort });
    a.leiste.zeichne();
    await warte();
    const welle = a.eins('.tg-klang-welle');
    welle.dispatch('pointerdown', { offsetX: 396 });
    welle.dispatch('pointermove', { offsetX: 200 });
    welle.dispatch('pointerup', {});
    await warte();
    assert.equal(a.gelesen.filter((p) => p.startsWith('/maschine/klang')).length, 2, JSON.stringify(antwort));
    // the end handle is back at 1: a press beside it grabs the end again, and moving it to the middle is a change
    welle.dispatch('pointerdown', { offsetX: 396 });
    welle.dispatch('pointermove', { offsetX: 200 });
    welle.dispatch('pointerup', {});
    assert.deepEqual(a.gesendet.at(-1), ['/maschine/klang', { platz: 1, spur: 3, end: 0.5 }]);
    assert.equal(a.gesendet.length, 2);
  }
});

test('a note of the server about the loaded sound is shown', async () => {
  const a = aufbau({ antwort: { ok: true, j: { rev: 7, changed: true, note: 'only the first 30 s play' } } });
  a.leiste.zeichne();
  a.taste('▶').click();
  await warte();
  assert.equal(a.gemeldet.at(-1), 'only the first 30 s play');
});

test('LOAD KIT loads a factory kit or a chosen drum folder and says which tracks kept their sound', async () => {
  const a = aufbau({ antwort: { ok: true, j: { rev: 8, missing: ['ride', 'fx'] } } });
  await warte();
  const wahl = a.eins('.tg-klang-kit');
  wahl.value = 'kit:hard'; wahl.dispatch('change');
  await warte();
  assert.deepEqual(a.gesendet.at(-1), ['/maschine/kit', { platz: 1, kit: 'hard' }]);
  assert.match(a.gemeldet.at(-1), /ride, fx/);
  wahl.value = 'ordner'; wahl.dispatch('change');
  await warte();
  assert.deepEqual(a.gesendet.at(-1), ['/maschine/kit', { platz: 1, folder: '/music/drums' }]);
});

test('dragging an edge of the waveform trims; a click that moves nothing sends nothing', async () => {
  const a = aufbau();
  a.leiste.zeichne();
  await warte();
  const welle = a.eins('.tg-klang-welle');
  welle.dispatch('pointerdown', { offsetX: 4 });
  welle.dispatch('pointermove', { offsetX: 100 });
  welle.dispatch('pointerup', {});
  assert.deepEqual(a.gesendet, [['/maschine/klang', { platz: 1, spur: 3, start: 0.25 }]]);
  welle.dispatch('pointerdown', { offsetX: 396 });
  welle.dispatch('pointermove', { offsetX: 300 });
  welle.dispatch('pointerup', {});
  assert.deepEqual(a.gesendet.at(-1), ['/maschine/klang', { platz: 1, spur: 3, end: 0.75 }]);
  const n = a.gesendet.length;
  welle.dispatch('pointerdown', { offsetX: 300 });
  welle.dispatch('pointerup', {});
  assert.equal(a.gesendet.length, n);
});

const ziehen = (daten) => ({ types: Object.keys(daten), getData: (t) => (daten[t] ? JSON.stringify(daten[t]) : ''), dropEffect: '' });

test('a sound dropped on a track row or the step keys loads it there; a track dropped on itself does nothing', () => {
  const wurzel = new El('div'), zeile = new El('div'), name = new El('span'), tasten = new El('div');
  zeile.className = 'ma-spur-zeile'; zeile.setAttribute('data-spur', '5'); zeile.append(name); tasten.className = 'tk-trigs'; wurzel.append(zeile, tasten);
  const geladen = [];
  bindeKlangAblage(wurzel, { gewaehlt: () => 2, laden: (spur, felder) => geladen.push([spur, felder]) });
  const oneshot = ziehen({ 'djk/oneshot': { sha: 'abc', name: 'Big Kick' } });
  name.dispatch('dragover', { dataTransfer: oneshot });
  assert.equal(zeile.classList.contains('ablage'), true);
  name.dispatch('drop', { dataTransfer: oneshot });
  assert.equal(zeile.classList.contains('ablage'), false);
  tasten.dispatch('drop', { dataTransfer: ziehen({ 'application/x-djk-klang': { pad: { kit: 'club', note: 36 } } }) });
  name.dispatch('drop', { dataTransfer: ziehen({ 'application/x-djk-klang': { from: 5 } }) });
  name.dispatch('drop', { dataTransfer: ziehen({ 'text/plain': { x: 1 } }) });
  assert.deepEqual(geladen, [[5, { sha: 'abc', name: 'Big Kick' }], [2, { pad: { kit: 'club', note: 36 } }]]);
});

test('on the DJ view a sound dropped on a row of the machine window loads that track, only on a drum machine', () => {
  const wurzel = new El('div'), fenster = new El('div'), zeile = new El('div'), kopf = new El('button'), zelle = new El('div'), unit = new El('div');
  fenster.className = 'ma-seq'; zeile.className = 'sz-zeile'; zeile.setAttribute('data-zeile', '7'); kopf.className = 'sz-kopf ma-spur-kachel';
  unit.className = 'sz-zeile'; unit.setAttribute('data-zeile', '1'); zeile.append(kopf, zelle); fenster.append(zeile, unit); wurzel.append(fenster);
  const geladen = [];
  let typ = 'takt16';
  bindeKlangAblage(wurzel, { gewaehlt: () => 1, gilt: () => typ === 'takt16', laden: (spur, felder) => geladen.push([spur, felder]) });
  const cut = ziehen({ 'application/x-djk-klang': { cut: 'amen' } });
  zelle.dispatch('drop', { dataTransfer: cut });
  unit.dispatch('drop', { dataTransfer: cut });
  typ = 'rawline';
  zelle.dispatch('drop', { dataTransfer: cut });
  assert.deepEqual(geladen, [[7, { cut: 'amen' }]]);
});

test('a drag source puts the fields of the load on the drag', () => {
  const knoten = new El('span'), daten = {};
  let feld = { cut: 'amen' };
  klangZiehbar(knoten, () => feld);
  knoten.dispatch('dragstart', { dataTransfer: { setData: (t, v) => { daten[t] = v; }, effectAllowed: 'uninitialized' } });
  assert.deepEqual(JSON.parse(daten['application/x-djk-klang']), { cut: 'amen' });
  feld = null;
  let abgebrochen = false;
  knoten.dispatch('dragstart', { preventDefault: () => { abgebrochen = true; }, dataTransfer: { setData() {} } });
  assert.equal(abgebrochen, true);
});
