// TO TRACK while a module is being created: the server answers POST /proj/neu only after it closed the project that was open (it waits for
// the plugin state of that project, up to a few seconds). The shelf must not be dead meanwhile: TO TRACK is clickable as soon as the creation
// started, the click waits for the module and then runs once; if no module comes, nothing is sent and the usual text says why.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

installiere();
const { bindeWerkbank } = await import('../public/werkbank/werkbank.js');

const ruhe = async () => { for (let i = 0; i < 12; i++) await new Promise((ok) => setImmediate(ok)); };
const POSTS = (weg) => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === weg);
const modul = (name, extra = {}) => ({ name, rev: 3, werkbank: { schema: 1 }, tempo_bpm: 130, taktart: [4, 4], loop: { an: true, von_beat: 0, bis_beat: 16 },
  spuren: [{ id: 's1', name: 'Drums', art: 'instrument', clips: [] }], ...extra });
const TREFFER = { gesamt: 1, seite: 0, limit: 100,
  treffer: [{ sha: 'aaa', name: 'aaa.wav', instrument: 'kick', pack: 'P', dauer_s: 0.7, ordner: 'K', pfad_da: true, nur_live: false }] };
const ORDNER = { wurzel: 'Battery 4', ordner: '', ordner_liste: [], dateien: [{ name: 'a.wav', rel: 'a.wav', bytes: 2048 }] };
const NEU = { slug: 'neu', projekt: modul('Neu') };
const SPUR = (id) => ({ id, name: id, art: 'instrument', clips: [] });
const MIT_SPUR = { rev: 4, projekt: modul('Neu', { rev: 4, spuren: [SPUR('s1'), SPUR('s2')] }), spur_id: 's2', text: 'Tone aaa' };

let wurzel, w, halte;
// POST /proj/neu and /proj/oeffnen are held until the test lets it go (like the server closing the old project); everything else is answered at once
const senden = (weg, k) => fetch(weg, { method: 'POST', body: JSON.stringify(k) });
const post = (weg, k) => (weg === '/proj/neu' || weg === '/proj/oeffnen' ? new Promise((ok) => { halte = () => ok(senden(weg, k)); }) : senden(weg, k));
function aufbau({ tab = 'samples', modus = 'katalog', aktuell = { slug: null }, antworten = {} } = {}) {
  const speicher = { 'djk-wb-regal-tab': tab, 'djk-wb-regal-katalog': modus === 'ordner' ? '{"modus":"ordner"}' : '{}' };
  installiere({ speicher, antworten: {
    'GET /proj/aktuell': { j: aktuell }, 'GET /proj/liste': { j: [] }, 'GET /proj/werkbank/vorlagen': { j: { vorlagen: [] } },
    'GET /stoebern': { j: TREFFER }, 'GET /stoebern/baum': { j: { facetten: { instrument: [] } } }, 'GET /stoebern/quellen': { j: { quellen: [] } },
    'GET /sampler/dateien': () => ({ j: /wurzel=/.test(attrappe.anrufe.at(-1).url) ? ORDNER : { wurzeln: [{ name: 'Battery 4' }] } }),
    ...antworten } });
  wurzel = document.createElement('section');
  w = bindeWerkbank({ post, wurzel, frage: () => true });
  w.ctx.suchMs = 5;
}
const wd = (n) => wurzel.querySelector('[data-w="regal"]').querySelectorAll(`[data-w="${n}"]`);
const meldung = () => wurzel.querySelector('[data-w="meldung"]').textContent;
const loslassen = async () => { halte(); await ruhe(); };

for (const [modus, knopf] of [['katalog', 'katalog-spur'], ['ordner', 'samples-spur']]) {
  test(`${modus}: TO TRACK is dead without a module, usable while one is being created, and the click runs once when the module stands`, async () => {
    aufbau({ modus, antworten: { 'POST /sampler/datei/spur': { j: MIT_SPUR }, 'POST /proj/neu': { j: NEU } } });
    w.zeige(); await ruhe();
    assert.equal(wd(knopf)[0].disabled, true, 'no module, nothing coming');
    assert.equal(wd(knopf)[0].getAttribute('title'), 'Open a module first.');
    const fertig = w.ctx.neuesModul({ name: 'Neu' }); await ruhe();
    assert.equal(w.ctx.st.projekt, null, 'the page shows no module until the answer is there');
    assert.equal(wd(knopf)[0].disabled, false, 'usable while the module is being created');
    assert.match(wd(knopf)[0].getAttribute('title'), /being created/);
    wd(knopf)[0].dispatch('click'); await ruhe();
    assert.equal(POSTS('/sampler/datei/spur').length, 0, 'nothing is sent before the module stands');
    assert.equal(wd(knopf)[0].disabled, true, 'the waiting click is not repeated');
    wd(knopf)[0].dispatch('click'); await ruhe();
    await loslassen(); assert.equal(await fertig, true);
    assert.equal(POSTS('/sampler/datei/spur').length, 1, 'one request after the module stood');
    assert.equal(w.ctx.st.slug, 'neu');
    assert.equal(w.ctx.st.wahl, 's2');
    assert.ok(meldung().includes('Tone aaa'));
    assert.equal(wd(knopf)[0].disabled, false);
    assert.equal(wd(knopf)[0].getAttribute('title').includes('being created'), false);
  });

  test(`${modus}: when the creation fails the waiting click sends nothing and the failure stays the message`, async () => {
    aufbau({ modus, antworten: { 'POST /sampler/datei/spur': { j: MIT_SPUR }, 'POST /proj/neu': { code: 500, j: {} } } });
    w.zeige(); await ruhe();
    const fertig = w.ctx.neuesModul({ name: 'Neu' }); await ruhe();
    wd(knopf)[0].dispatch('click'); await ruhe();
    await loslassen(); assert.equal(await fertig, false);
    assert.equal(POSTS('/sampler/datei/spur').length, 0);
    assert.equal(w.ctx.st.projekt, null);
    assert.ok(meldung().length > 0);
    assert.equal(wd(knopf)[0].disabled, true, 'back to dead: there is no module');
  });
}

test('a module is open while another one is created: the click waits for the new module, not the old one', async () => {
  aufbau({ aktuell: { slug: 'm', projekt: modul('Old') }, antworten: { 'POST /sampler/datei/spur': { j: MIT_SPUR }, 'POST /proj/neu': { j: NEU } } });
  w.zeige(); await ruhe();
  const fertig = w.ctx.neuesModul({ name: 'Neu' }); await ruhe();
  wd('katalog-spur')[0].dispatch('click'); await ruhe();
  assert.equal(POSTS('/sampler/datei/spur').length, 0, 'the old module gets no track');
  await loslassen(); await fertig;
  assert.equal(POSTS('/sampler/datei/spur').length, 1);
  assert.equal(w.ctx.st.slug, 'neu');
});

test('INSTRUMENTS: TO TRACK waits for the module too', async () => {
  const LISTE = { instrumente: [{ id: 'ins-1', name: 'Grand Piano', noten: 88, zonen: 352, bytes: 3 << 20, erstellt: '2026-11-16T10:00:00Z' }] };
  aufbau({ tab: 'instrumente', antworten: {
    'GET /sampler/instrumente': { j: LISTE }, 'POST /sampler/instrument/spur': { j: MIT_SPUR }, 'POST /proj/neu': { j: NEU } } });
  w.zeige(); await ruhe();
  assert.equal(wd('instrument-spur')[0].disabled, true);
  const fertig = w.ctx.neuesModul({ name: 'Neu' }); await ruhe();
  assert.equal(wd('instrument-spur')[0].disabled, false);
  wd('instrument-spur')[0].dispatch('click'); await ruhe();
  assert.equal(POSTS('/sampler/instrument/spur').length, 0);
  await loslassen(); await fertig;
  assert.deepEqual(POSTS('/sampler/instrument/spur').map((p) => p.koerper), [{ id: 'ins-1' }]);
  assert.equal(w.ctx.st.wahl, 's2');
});

test('opening a module from the shelf is a wait as well (same server wait for the old project)', async () => {
  aufbau({ antworten: { 'POST /sampler/datei/spur': { j: MIT_SPUR }, 'POST /proj/oeffnen': { j: NEU } } });
  w.zeige(); await ruhe();
  const fertig = w.ctx.oeffneModul('x'); await ruhe();
  assert.equal(w.ctx.st.entsteht, true);
  assert.equal(wd('katalog-spur')[0].disabled, false);
  await loslassen(); await fertig;
  assert.equal(w.ctx.st.entsteht, false);
});

// the search view of the shelf: its rows belong to binders that are not the active tab, yet they take the same state
test('search view, MODULES tab, no module: TO TRACK is usable while a module is being created and the click runs once', async () => {
  const T = (sha) => ({ sha, name: `${sha}.wav`, instrument: 'kick', pack: 'Pack A', dauer_s: 0.7, ordner: 'Kicks', pfad_da: true, nur_live: false });
  const G = (art, zahl, treffer) => ({ art, name: art, zahl, treffer });
  const ANTWORT = { q: 'kick', passt: null, gruppen: [
    G('samples', 1, [T('aaa')]),
    G('instrumente', 1, [{ id: 'ins-1', name: 'Piano kick', noten: 3, zonen: 3, bytes: 1000, erstellt: '2026-11-01T10:00:00Z' }]),
    G('schnitte', 1, [{ id: 'c1', name: 'Kick cut', scheiben: 8, beats: 4 }]),
  ] };
  aufbau({ tab: 'module', antworten: {
    'GET /suche': { j: ANTWORT }, 'GET /sampler/quellen': { j: { loops: [], module: [] } }, 'GET /sampler/liste': { j: { schnitte: [] } },
    'GET /sampler/instrumente': { j: { instrumente: [] } },
    'POST /sampler/datei/spur': { j: MIT_SPUR }, 'POST /sampler/instrument/spur': { j: MIT_SPUR }, 'POST /proj/neu': { j: NEU } } });
  w.zeige(); await ruhe();
  const feld = wd('suche-feld')[0]; feld.value = 'kick'; feld.dispatch('input'); await new Promise((ok) => setTimeout(ok, 40)); await ruhe();
  const namen = ['katalog-spur', 'instrument-spur', 'schnitt-spur'];
  for (const n of namen) assert.equal(wd(n).length > 0 && wd(n).every((b) => b.disabled), true, `${n}: drawn and dead without a module`);
  const fertig = w.ctx.neuesModul({ name: 'Neu' }); await ruhe();
  assert.equal(w.ctx.st.entsteht, true);
  for (const n of namen) assert.deepEqual(wd(n).map((b) => b.disabled), wd(n).map(() => false), `${n}: usable while the module is being created`);
  wd('katalog-spur')[0].dispatch('click'); await ruhe();
  assert.equal(POSTS('/sampler/datei/spur').length, 0, 'nothing is sent before the module stands');
  await loslassen(); assert.equal(await fertig, true);
  assert.equal(POSTS('/sampler/datei/spur').length, 1, 'one request after the module stood');
  assert.equal(w.ctx.st.slug, 'neu');
});

test('SAMPLES instrument bar: INSTRUMENT TO TRACK waits for the module too, then builds once and puts the track on it', async () => {
  const INSTR = { noten: 88, lagen: 4, takes: 1, dateien: 352 };
  const LISTING = { wurzel: 'Battery 4', ordner: 'Grand Piano', ordner_liste: [], instrument: INSTR,
    dateien: [{ name: 'a C3.wav', rel: 'Grand Piano/a C3.wav', bytes: 10 }] };
  aufbau({ modus: 'ordner', antworten: {
    'GET /sampler/dateien': () => ({ j: /wurzel=/.test(attrappe.anrufe.at(-1).url) ? LISTING : { wurzeln: [{ name: 'Battery 4' }] } }),
    'GET /sampler/instrument/lauf': { j: { laeuft: false } },
    'POST /sampler/instrument': { j: { instrument: { id: 'i1' }, text: 'Instrument Grand Piano on a new track', ...MIT_SPUR } },
    'POST /proj/neu': { j: NEU } } });
  w.zeige(); await ruhe();
  const knopf = () => wd('samples-instrument-spur')[0];
  assert.equal(knopf().disabled, true, 'no module, nothing coming');
  const fertig = w.ctx.neuesModul({ name: 'Neu' }); await ruhe();
  assert.equal(knopf().disabled, false, 'usable while the module is being created');
  assert.match(knopf().getAttribute('title'), /being created/);
  knopf().dispatch('click'); await ruhe();
  assert.equal(POSTS('/sampler/instrument').length, 0, 'the build does not start before the module stands');
  assert.equal(knopf().disabled, true, 'the waiting click is not repeated');
  await loslassen(); assert.equal(await fertig, true);
  assert.deepEqual(POSTS('/sampler/instrument').map((p) => p.koerper), [{ wurzel: 'Battery 4', ordner: '', spur: true }]);
  assert.equal(w.ctx.st.slug, 'neu');
  assert.equal(w.ctx.st.wahl, 's2');
  assert.equal(knopf().disabled, false);
});

test('SAMPLES instrument bar: when the creation fails the waiting click builds nothing', async () => {
  const LISTING = { wurzel: 'Battery 4', ordner: 'Grand Piano', ordner_liste: [], dateien: [{ name: 'a C3.wav', rel: 'Grand Piano/a C3.wav', bytes: 10 }],
    instrument: { noten: 88, lagen: 4, takes: 1, dateien: 352 } };
  aufbau({ modus: 'ordner', antworten: {
    'GET /sampler/dateien': () => ({ j: /wurzel=/.test(attrappe.anrufe.at(-1).url) ? LISTING : { wurzeln: [{ name: 'Battery 4' }] } }),
    'GET /sampler/instrument/lauf': { j: { laeuft: false } }, 'POST /sampler/instrument': { j: MIT_SPUR }, 'POST /proj/neu': { code: 500, j: {} } } });
  w.zeige(); await ruhe();
  const fertig = w.ctx.neuesModul({ name: 'Neu' }); await ruhe();
  wd('samples-instrument-spur')[0].dispatch('click'); await ruhe();
  await loslassen(); assert.equal(await fertig, false);
  assert.equal(POSTS('/sampler/instrument').length, 0);
  assert.equal(wd('samples-instrument-spur')[0].disabled, true, 'back to dead: there is no module');
});
