// NEXT TRACK window (public/anschluss/connection_view.js) against a DOM stand-in and a fake studio: opening reads the ranking, the energy chips re-rank,
// LOAD goes to the other deck, a track outside the working set cannot be loaded, refusals come in plain words, the window closes on Escape and outside clicks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

installiere({});
const { bindeAnschluss } = await import('../public/anschluss/connection_view.js');
const fertig = () => new Promise((ok) => setImmediate(ok));

const ANTWORT = {
  lauf: { material_id: 'aaaaaaaaaaaaaaaa', titel: 'Night Drive', bpm: 128, camelot: '8A', energie: 6, genre: 'Techno', keySicher: true },
  treffer: [
    { werk_id: 1, titel: 'Closer', kuenstler: 'Kay', bpm: 130, camelot: '9A', genre: 'Techno', material_id: 'bbbbbbbbbbbbbbbb', im_bestand: true, vorbereitung: null, punkte: 0.91, zug: 'nachbar', gruende: [] },
    { werk_id: 2, titel: 'Slow Burn', kuenstler: null, bpm: 122, camelot: '8A', genre: null, material_id: 'cccccccccccccccc', im_bestand: false, vorbereitung: null, punkte: 0.5, zug: 'gleich', gruende: [] },
  ],
  bewertet: 14,
};

function studio({ deck = 1, antwort = { code: 200, j: ANTWORT }, ladeAntwort = { ok: true, text: '' } } = {}) {
  const anrufe = [], geladen = [];
  const ruf = async (methode, pfad) => { anrufe.push(`${methode} ${pfad}`); return typeof antwort === 'function' ? antwort(pfad) : antwort; };
  const laden = async (ziel, id) => { geladen.push([ziel, id]); return ladeAntwort; };
  const knopf = document.createElement('button'), fenster = document.createElement('div'), huelle = document.createElement('div');
  fenster.hidden = true; huelle.append(knopf, fenster); document.body.append(huelle);
  const ds = {};
  const doc = { addEventListener: (a, f) => { (ds[a] ??= []).push(f); }, ausloesen: (a, ev) => (ds[a] ?? []).forEach((f) => f(ev)) };
  const s = bindeAnschluss({ knopf, fenster, deck, ruf, laden, doc, buchstabe: (d) => 'AB'[d - 1] });
  const zeilen = () => fenster.querySelectorAll('.an-zeile');
  const meldung = () => fenster.querySelector('.an-meldung').textContent;
  const oeffnen = async () => { knopf.click(); await fertig(); };
  return { knopf, fenster, doc, anrufe, geladen, zeilen, meldung, oeffnen, s };
}

test('the key opens the window, reads the ranking for this deck with the KEEP wish and lists the rows under the head', async () => {
  const t = studio();
  assert.equal(t.fenster.hidden, true);
  await t.oeffnen();
  assert.equal(t.fenster.hidden, false);
  assert.equal(t.knopf.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(t.anrufe, ['GET /mediathek/anschluss?deck=1&energie=halten&limit=8']);
  assert.match(t.fenster.querySelector('.an-kopf').textContent, /AFTER Night Drive · 128 BPM · 8A/);
  assert.equal(t.zeilen().length, 2);
  assert.match(t.zeilen()[0].textContent, /Closer — Kay/);
  assert.match(t.zeilen()[0].textContent, /130 BPM · 9A · neighbour key · \+1\.6%/);
});

test('an energy chip reads the ranking again with that wish', async () => {
  const t = studio({ deck: 2 });
  await t.oeffnen();
  t.fenster.querySelector('[data-an-energie="heben"]').click(); await fertig();
  t.fenster.querySelector('[data-an-energie="senken"]').click(); await fertig();
  assert.deepEqual(t.anrufe.map((a) => a.split('&')[1]), ['energie=halten', 'energie=heben', 'energie=senken']);
  assert.ok(t.anrufe.every((a) => a.includes('deck=2')));
});

test('LOAD puts the track on the other deck of the pair; a track outside the working set has LOAD off and a reason', async () => {
  const t = studio();
  await t.oeffnen();
  const [a, b] = [...t.zeilen()].map((z) => z.querySelector('[data-aktion="laden"]'));
  assert.equal(a.disabled, false);
  assert.equal(b.disabled, true);
  assert.match(b.title, /prepare it in the library/);
  a.click(); await fertig();
  assert.deepEqual(t.geladen, [[2, 'bbbbbbbbbbbbbbbb']]);
  assert.equal(t.fenster.hidden, false, 'the window stays open: the next suggestion may be wanted too');
});

test('after a LOAD the LOAD keys of tracks that are not ready stay off', async () => {
  const t = studio();
  await t.oeffnen();
  const [a, b] = [...t.zeilen()].map((z) => z.querySelector('[data-aktion="laden"]'));
  a.click(); await fertig();
  assert.equal(a.disabled, false, 'the ready one can be loaded again');
  assert.equal(b.disabled, true, 'the one outside the working set stays off');
});

test('a load that is refused or answers with text is told in the window', async () => {
  const t = studio({ ladeAntwort: { ok: false, text: 'That track is not in the working set yet.' } });
  await t.oeffnen();
  t.zeilen()[0].querySelector('[data-aktion="laden"]').click(); await fertig();
  assert.equal(t.meldung(), 'That track is not in the working set yet.');
  assert.ok(t.fenster.querySelector('.an-meldung').classList.contains('fehler'));
});

test('refusals of the server are told in plain words and leave no stale rows', async () => {
  const t = studio({ antwort: { code: 409, j: { fehler: 'deck_leer' } } });
  await t.oeffnen();
  assert.match(t.meldung(), /No track on this deck yet/);
  assert.equal(t.zeilen().length, 0);
});

test('an empty ranking says so; a network failure does not throw', async () => {
  const leer = studio({ antwort: { code: 200, j: { lauf: ANTWORT.lauf, treffer: [], bewertet: 0 } } });
  await leer.oeffnen();
  assert.match(leer.fenster.querySelector('.an-leer').textContent, /Nothing in the library fits/);
  const kaputt = studio({ antwort: () => { throw new Error('net'); } });
  await kaputt.oeffnen();
  assert.match(kaputt.meldung(), /could not be read/);
});

test('the key toggles; Escape and a click outside close the window, a click inside does not; closing drops a late answer', async () => {
  const t = studio();
  await t.oeffnen();
  await t.oeffnen();
  assert.equal(t.fenster.hidden, true);
  await t.oeffnen();
  t.doc.ausloesen('click', { target: t.fenster.querySelector('.an-kopf') });
  assert.equal(t.fenster.hidden, false);
  t.doc.ausloesen('keydown', { key: 'Escape' });
  assert.equal(t.fenster.hidden, true);
  assert.equal(t.knopf.getAttribute('aria-expanded'), 'false');
  await t.oeffnen();
  t.doc.ausloesen('click', { target: document.body });
  assert.equal(t.fenster.hidden, true);
  let frei;
  const spaet = studio({ antwort: () => new Promise((ok) => { frei = () => ok({ code: 200, j: ANTWORT }); }) });
  spaet.knopf.click(); await fertig();
  spaet.knopf.click();
  frei(); await fertig();
  assert.equal(spaet.zeilen().length, 0, 'the answer that came after closing is dropped');
});
