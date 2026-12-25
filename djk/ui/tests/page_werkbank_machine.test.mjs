// Workbench P1: the MACHINE region, the grid in cell mode, NEW MACHINE and TO DECK, through bindeWerkbank against the DOM stand-in.
// The pure grid adapter is tested in werkbank_zelle_grid.test.mjs. Elements are compared with `a === b`, never with assert.equal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

installiere();
const { bindeWerkbank } = await import('../public/werkbank/werkbank.js');
const { maschineZuDeck, maschinenGruppe } = await import('../public/werkbank/machine.js');

const post = (w, k) => fetch(w, { method: 'POST', body: JSON.stringify(k) });
const ruhe = async () => { for (let i = 0; i < 16; i++) await new Promise((ok) => setImmediate(ok)); };
const POSTS = (weg) => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === weg);
const URLS = () => attrappe.anrufe.filter((a) => a.methode === 'POST').map((a) => a.url);

const NOTE = { id: 'n1', beat: 0, laenge: 0.25, ton: 48, vel: 100, bed: '1:2', retrig: 3 };
const ZELLE = { id: 'z1', name: 'bass', farbe: 3, art: 'midi', laenge_beats: 4, tempo_faktor: 2, noten: [NOTE], huellkurven: [{ ziel: 'geraet.k1', punkte: [{ beat: 0, wert: 0.5 }] }], regler: { k1: 0.25 } };
const modul = (rev = 3, zellen = [ZELLE, ...Array(15).fill(null)]) => ({
  name: 'Mach', rev, werkbank: { schema: 1 }, tempo_bpm: 130, taktart: [4, 4], loop: { an: true, von_beat: 0, bis_beat: 16 },
  gruppen: [{ id: 'g1', name: 'RB-338 Mach', maschine: { typ: 'rb338', raster: 'takt' } }],
  spuren: [{ id: 'm1', nr: 1, name: 'M1.1', farbe: '#2fd6c3', art: 'instrument', ausgang: { art: 'gruppe', id: 'g1' }, geraet: { art: 'intern', name: 'bk', graph: 'rb338', parameter: {} }, clips: [], mzellen: zellen }],
});
const ohneMaschine = () => ({ name: 'Plain', rev: 1, werkbank: { schema: 1 }, tempo_bpm: 130, taktart: [4, 4], loop: { an: true, von_beat: 0, bis_beat: 16 },
  spuren: [{ id: 's1', nr: 1, name: 'Drums', art: 'instrument', clips: [] }] });
const stand = (extra = {}) => ({ 1: { gruppe_id: 'g1', typ: 'rb338', raster: 'takt', swing: 0, perform: false, laenge_steps: 16, fill: 0,
  lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: null }, spuren: [{ spur_id: 'm1', name: 'M1.1', zellen: [{ id: 'z1', name: 'bass', farbe: 3, laenge_beats: 4 }, ...Array(15).fill(null)] }], ...extra },
  2: null, 3: null, 4: null, modul: true });

let wurzel, w, frageAntw;
const $w = (n) => wurzel.querySelector(`[data-w="${n}"]`);
const alle = (n) => wurzel.querySelectorAll(`[data-w="${n}"]`);
function aufbau(p, extra = {}) {
  installiere({
    antworten: {
      'GET /proj/aktuell': { j: p ? { slug: 'mach', projekt: p } : { slug: null } }, 'GET /proj/liste': { j: [] }, 'GET /proj/werkbank/vorlagen': { j: { vorlagen: [] } },
      'GET /seq/geraet': { j: { art: 'bk', regler: [], klaenge: [] } }, 'GET /geraete/panel': { j: {} },
      'GET /maschine/stand': { j: stand() },
      'POST /maschine/start': { j: { ok: true } }, 'POST /maschine/zelle': { j: { ok: true } },
      'POST /live/oeffnen': { j: { ok: true } },
      ...extra,
    },
  });
  wurzel = document.createElement('section');
  frageAntw = () => true;
  w = bindeWerkbank({ post, wurzel, frage: (t) => frageAntw(t) });
}
const zeigen = async () => { w.zeige(); await ruhe(); };

test('the MACHINE region appears only when the module holds a machine', async () => {
  aufbau(ohneMaschine());
  await zeigen();
  assert.equal($w('maschine').hidden, true);
  assert.equal($w('zu-deck').hidden, true, 'no TO DECK without a machine');
  assert.ok(!attrappe.anrufe.some((a) => a.url === '/maschine/stand'), 'the stand is not read for a plain module');
  aufbau(modul());
  await zeigen();
  assert.equal($w('maschine').hidden, false);
  assert.equal($w('zu-deck').hidden, false);
  assert.equal(wurzel.querySelectorAll('.ma-bank').length, 1);
  assert.equal(wurzel.querySelectorAll('.ma-wort')[0].textContent, 'RB-338');
  assert.equal(wurzel.querySelectorAll('.rb-face').length, 1, 'the RB-338 face stands in the face slot');
  assert.equal(maschinenGruppe(modul()).id, 'g1');
});

test('a bank click on a filled pattern starts it on place 1', async () => {
  aufbau(modul());
  await zeigen();
  const taste = wurzel.querySelectorAll('button.ma-muster').find((b) => b.dataset.muster === '1');
  taste.dispatch('click'); await ruhe();
  assert.deepEqual(POSTS('/maschine/start').at(-1).koerper, { platz: 1, muster: 1 });
});

test('cell mode: the pattern row and one whole-cell write per gesture, untouched fields stay', async () => {
  aufbau(modul());
  await zeigen();
  assert.ok($w('r-text').textContent.includes('MACHINE CELL'), 'the grid shows the cell');
  assert.equal(alle('r-zmuster').length, 16);
  assert.equal(alle('zeilenname').length > 0, true);
  assert.equal(alle('zeile-laenge').length, 0, 'no row settings on a cell');
  assert.equal($w('bereich'), null, 'no loop range on a cell');
  const zelle = (ton, s) => alle('zelle').find((z) => Number(z.dataset.ton) === ton && Number(z.dataset.schritt) === s);
  assert.ok(zelle(48, 0).classList.contains('an'), 'the note of the cell is drawn');
  zelle(48, 4).dispatch('click'); await ruhe();
  const l = POSTS('/maschine/zelle');
  assert.equal(l.length, 1, 'one gesture, one write');
  assert.equal(POSTS('/proj/aendern').length, 0, 'nothing goes through the project writer');
  const k = l[0].koerper;
  assert.equal(k.platz, 1); assert.equal(k.spur, 1); assert.equal(k.slot, 1);
  assert.equal(k.zelle.id, 'z1');
  assert.equal(k.zelle.noten.length, 2);
  assert.deepEqual(k.zelle.noten[0], NOTE, 'the old note is byte-equal');
  assert.equal(k.zelle.noten[1].id, undefined, 'a new note carries no id');
  assert.equal(k.zelle.noten[1].ton, 48); assert.equal(k.zelle.noten[1].beat, 1);
  assert.equal(k.zelle.tempo_faktor, 2); assert.deepEqual(k.zelle.regler, { k1: 0.25 }); assert.deepEqual(k.zelle.huellkurven, ZELLE.huellkurven);
});

test('cell mode: an empty slot writes a new cell for that slot; the pattern row switches the slot', async () => {
  aufbau(modul());
  await zeigen();
  alle('r-zmuster').find((b) => b.dataset.n === '3').dispatch('click'); await ruhe();
  assert.equal(alle('zelle').filter((z) => z.classList.contains('an')).length, 0, 'slot 3 is empty');
  const zelle = (ton, s) => alle('zelle').find((z) => Number(z.dataset.ton) === ton && Number(z.dataset.schritt) === s);
  const t = alle('zelle')[0];
  t.dispatch('click'); await ruhe();
  const k = POSTS('/maschine/zelle').at(-1).koerper;
  assert.equal(k.slot, 3);
  assert.equal(k.zelle.laenge_beats, 4);
  assert.equal(k.zelle.noten.length, 1);
  assert.equal(k.zelle.id, undefined, 'the server numbers a new cell');
});

test('NEW MACHINE: a new module, then its machine on place 1', async () => {
  aufbau(null, { 'POST /proj/neu': { j: { slug: 'mach', projekt: ohneMaschine() } }, 'POST /maschine/neu': { j: { ok: true } } });
  await zeigen();
  const karte = alle('leer-neue-maschine').find((b) => b.dataset.typ === 'takt16');
  assert.ok(karte, 'the empty state offers NEW MACHINE TAKT-16');
  assert.equal(karte.textContent, 'NEW MACHINE TAKT-16');
  karte.dispatch('click'); await ruhe();
  assert.deepEqual(URLS().filter((u) => u === '/proj/neu' || u === '/maschine/neu'), ['/proj/neu', '/maschine/neu']);
  assert.deepEqual(POSTS('/proj/neu')[0].koerper, { name: 'TAKT-16 Machine', werkbank: true });
  assert.deepEqual(POSTS('/maschine/neu')[0].koerper, { platz: 1, typ: 'takt16' });
});

test('NEW MACHINE with a module open: the machine goes into that module, no second module, no live-container question', async () => {
  aufbau(ohneMaschine(), { 'POST /maschine/neu': { j: { ok: true } } });
  await zeigen();
  const karte = alle('neue-maschine').find((b) => b.dataset.typ === 'takt16');
  assert.ok(karte, 'the shelf offers NEW MACHINE TAKT-16');
  assert.match(karte.getAttribute('title'), /open module/, 'the card says it adds to the open module');
  assert.match(karte.textContent, /in Plain/, 'the card names the module it goes into');
  const fragen0 = [];
  frageAntw = (t) => { fragen0.push(t); return true; };
  karte.dispatch('click'); await ruhe();
  assert.deepEqual(POSTS('/maschine/neu').map((a) => a.koerper), [{ platz: 1, typ: 'takt16' }]);
  assert.equal(POSTS('/proj/neu').length, 0, 'no new module');
  assert.equal(POSTS('/live/oeffnen').length, 0, 'the live container is not touched');
  assert.deepEqual(fragen0, [], 'nothing to confirm on a module without a machine');
});

test('NEW MACHINE into a module that has a machine asks before it replaces it (one undo step, ersetzen)', async () => {
  aufbau(modul(), { 'POST /maschine/neu': { j: { ok: true } } });
  await zeigen();
  const fragen0 = [];
  frageAntw = (t) => { fragen0.push(t); return false; };
  const karte = () => alle('neue-maschine').find((b) => b.dataset.typ === 'lowline');
  karte().dispatch('click'); await ruhe();
  assert.equal(fragen0.length, 1);
  assert.match(fragen0[0], /Replace the RB-338 machine of "Mach" with a new LOWLINE machine\?/);
  assert.equal(POSTS('/maschine/neu').length, 0, '"no" sends nothing');
  frageAntw = () => true;
  karte().dispatch('click'); await ruhe();
  assert.deepEqual(POSTS('/maschine/neu').map((a) => a.koerper), [{ platz: 1, typ: 'lowline', ersetzen: true }]);
  assert.equal(POSTS('/proj/neu').length, 0);
});

test('NEW MACHINE into the open module: a refusal of the server is shown and nothing else happens', async () => {
  aufbau(ohneMaschine(), { 'POST /maschine/neu': { code: 409, j: { fehler: 'deck_laeuft', text: 'a deck is playing' } } });
  await zeigen();
  alle('neue-maschine').find((b) => b.dataset.typ === 'rb338').dispatch('click'); await ruhe();
  assert.match($w('meldung').textContent, /New machine refused: a deck is playing/);
  assert.ok($w('meldung').classList.contains('fehler'));
});

test('NEW MACHINE: "no" to the live-container confirmation sends nothing more', async () => {
  aufbau(null, { 'POST /proj/neu': { code: 409, j: { fehler: 'live_laeuft', text: 'live' } } });
  await zeigen();
  frageAntw = () => false;
  alle('leer-neue-maschine').find((b) => b.dataset.typ === 'rb338').dispatch('click'); await ruhe();
  assert.equal(POSTS('/maschine/neu').length, 0);
});

test('TO DECK opens the live container, then copies the machine with the chosen place', async () => {
  aufbau(modul(), { 'POST /maschine/modul': { j: { ok: true, typ: 'rb338' } } });
  let zeigeDj = 0;
  w = bindeWerkbank({ post, wurzel, frage: () => true, zeigeDj: () => { zeigeDj++; } });
  await zeigen();
  $w('zu-deck-platz').value = '3';
  $w('zu-deck').dispatch('click'); await ruhe();
  assert.deepEqual(URLS().filter((u) => u === '/live/oeffnen' || u === '/maschine/modul'), ['/live/oeffnen', '/maschine/modul']);
  assert.deepEqual(POSTS('/maschine/modul')[0].koerper, { slug: 'mach', platz: 3 });
  assert.equal(zeigeDj, 1, 'the DJ view is shown');
});

test('TO DECK: a route that does not answer yet is told in one line; a refusal is readable', async () => {
  const holeJson = (antworten) => async (weg) => antworten[weg] ?? { status: 200, j: {} };
  const r1 = await maschineZuDeck('m', 2, holeJson({ '/maschine/modul': { status: 404, j: null } }), () => true);
  assert.deepEqual([r1.ok, r1.fehlt, r1.text], [false, true, 'TO DECK is not available in this build yet']);
  const r2 = await maschineZuDeck('m', 2, holeJson({ '/maschine/modul': { status: 409, j: { fehler: 'platz_belegt', text: 'place 2 holds a player' } } }), () => true);
  assert.deepEqual([r2.ok, r2.text], [false, 'TO DECK refused: place 2 holds a player']);
  const r3 = await maschineZuDeck('m', 2, holeJson({ '/live/oeffnen': { status: 409, j: { fehler: 'live_laeuft' } } }), () => false);
  assert.equal(r3.abgelehnt, true);
  const r4 = await maschineZuDeck('m', 2, holeJson({ '/maschine/modul': { status: 200, j: { ok: true, rev: 5, gruppe_id: 'g9', bericht: { gruppe_id: 'g9', zellen: 3, uebrige_spuren: 2 } } } }), () => true);
  assert.deepEqual([r4.ok, r4.text], [true, 'Machine copied onto place B (3 cells); 2 other tracks stayed in the module']);
});

// ---------- RAWLINE (Task 22) ----------
const rawlineModul = () => ({ ...modul(), gruppen: [{ id: 'g1', name: 'RAWLINE Mach', maschine: { typ: 'rawline', raster: 'takt' } }],
  spuren: [{ ...modul().spuren[0], geraet: { art: 'intern', name: 'bk', graph: 'rawline-stimme', parameter: {} } }] });
const rawlineStand = () => { const s = stand(); s[1] = { ...s[1], typ: 'rawline' }; return s; };

test('RAWLINE: the shelf offers NEW MACHINE RAWLINE and a module with it shows the frame and the registered face', async () => {
  const { setzeRawlineGesicht } = await import('../public/maschine/rawline_gesicht.js');
  const { MASCHINEN_TYPEN } = await import('../public/werkbank/machine.js');
  assert.ok(MASCHINEN_TYPEN.includes('rawline'));
  aufbau(null, { 'POST /proj/neu': { j: { slug: 'mach', projekt: ohneMaschine() } }, 'POST /maschine/neu': { j: { ok: true } } });
  await zeigen();
  const karte = alle('leer-neue-maschine').find((b) => b.dataset.typ === 'rawline');
  assert.ok(karte, 'the empty state offers NEW MACHINE RAWLINE');
  assert.equal(karte.textContent, 'NEW MACHINE RAWLINE');
  karte.dispatch('click'); await ruhe();
  assert.deepEqual(POSTS('/proj/neu')[0].koerper, { name: 'RAWLINE Machine', werkbank: true });
  assert.deepEqual(POSTS('/maschine/neu')[0].koerper, { platz: 1, typ: 'rawline' });
  // without a registered face the slot says so; with one it holds the face of the housing
  aufbau(rawlineModul(), { 'GET /maschine/stand': { j: rawlineStand() } });
  setzeRawlineGesicht(null);
  await zeigen();
  assert.equal(wurzel.querySelectorAll('.ma-wort')[0].textContent, 'RAWLINE');
  assert.match(wurzel.querySelectorAll('.ma-face-text')[0]?.textContent ?? '', /RAWLINE comes next/);
  let gebaut = 0, geschlossen = 0;
  setzeRawlineGesicht((slot) => { gebaut++; const k = document.createElement('div'); k.className = 'rl-stand-in'; slot.append(k); return { zeichne() {},
    schliesse() { geschlossen++; } }; });
  aufbau(rawlineModul(), { 'GET /maschine/stand': { j: rawlineStand() } });
  await zeigen();
  assert.equal(gebaut, 1);
  assert.equal(wurzel.querySelectorAll('.rl-stand-in').length, 1, 'the face of RAWLINE stands in the face slot');
  assert.equal(wurzel.querySelectorAll('.ma-bank').length, 1, 'the frame stays: bank and PLAY');
  assert.equal(geschlossen, 0);
  setzeRawlineGesicht(null);
});

// ---------- STOP of the page ----------
// The transport stop does not end a machine run: machine patterns are launcher cells (/k/arr/zelle_start), independent of the arrangement transport.
// The STOP key of the module top bar therefore stops the machine of the module too (POST /maschine/stopp, place 1), for every machine type.
for (const typ of MASCHINEN_TYPEN_TEST()) {
  test(`STOP of the top bar stops the running ${typ} machine of the module, besides the transport`, async () => {
    const m = modul();
    m.gruppen = [{ id: 'g1', name: typ, maschine: { typ, raster: 'takt' } }];
    const s = stand(); s[1] = { ...s[1], typ };
    aufbau(m, { 'GET /maschine/stand': { j: s }, 'POST /proj/transport': { j: { ok: true, quittung: { status: 3 } } }, 'POST /maschine/stopp': { j: { ok: true } } });
    await zeigen();
    $w('stopp').dispatch('click'); await ruhe();
    assert.deepEqual(POSTS('/proj/transport').at(-1).koerper, { aktion: 'stopp' });
    assert.deepEqual(POSTS('/maschine/stopp').at(-1)?.koerper, { platz: 1, raster: '1/4' });
  });
}

test('STOP of the top bar sends no machine stop for a module without a machine', async () => {
  aufbau(ohneMaschine(), { 'POST /proj/transport': { j: { ok: true, quittung: { status: 3 } } } });
  await zeigen();
  $w('stopp').dispatch('click'); await ruhe();
  assert.equal(POSTS('/proj/transport').length, 1);
  assert.equal(POSTS('/maschine/stopp').length, 0);
});

function MASCHINEN_TYPEN_TEST() { return ['rb338', 'takt16', 'lowline', 'rawline', 'frei']; }

test('a touch on the unit of the workbench machine makes its track the controller focus (source maschine)', async () => {
  const { fokus } = await import('../public/controller_fokus.js');
  const { maschinenFokus } = await import('../public/maschine/fokus_source.js');
  const gesendet = [];
  fokus.verbinde(async (b) => { gesendet.push(b); return { status: 200 }; });
  fokus.vomServer({ fokus: null });
  aufbau(modul());
  await zeigen();
  gesendet.length = 0; fokus.vomServer({ fokus: null });   // what the module view itself reported on opening is not the point here
  wurzel.querySelectorAll('.rb-einheit')[0].dispatch('pointerdown', { pointerId: 1 }); await ruhe();
  assert.deepEqual(gesendet, [{ spur_id: 'm1' }]);
  assert.deepEqual(maschinenFokus.quelle(), { spur_id: 'm1' }, 'remembered for the window focus while the region shows and the track is in the stand');
});

test('a touch on the head of the workbench machine frame reports the chosen track (source maschine)', async () => {
  const { fokus } = await import('../public/controller_fokus.js');
  const gesendet = [];
  fokus.verbinde(async (b) => { gesendet.push(b); return { status: 200 }; });
  fokus.vomServer({ fokus: null });
  aufbau(modul());
  await zeigen();
  gesendet.length = 0; fokus.vomServer({ fokus: null });
  wurzel.querySelectorAll('.ma-kopf')[0].dispatch('pointerdown', { pointerId: 1 }); await ruhe();
  assert.deepEqual(gesendet, [{ spur_id: 'm1' }]);
});

// a server that keeps the written cell; its project answers take 60 ms, so the reload planned by the 'proj' event (30 ms) overtakes the writer's own load
function langsamerServer() {
  let p = modul();
  const antworten = {
    'POST /maschine/zelle': (k) => {
      const zellen = p.spuren[0].mzellen.slice(); zellen[k.slot - 1] = { id: 'z1', ...k.zelle, noten: k.zelle.noten.map((n, i) => ({ id: `n${i + 1}`, ...n })) };
      p = { ...p, rev: p.rev + 1, spuren: [{ ...p.spuren[0], mzellen: zellen }] };
      setTimeout(() => w.ereignis('proj', { slug: 'mach', rev: p.rev }), 0);
      return { j: { ok: true } };
    },
  };
  const holen = () => { const jetzt = p; return { j: new Promise((ok) => setTimeout(() => ok({ slug: 'mach', projekt: jetzt }), 60)) }; };
  return { antworten, holen, noten: () => p.spuren[0].mzellen[0].noten };
}
const warte = (ms) => new Promise((ok) => setTimeout(ok, ms));
const bis = async (da) => { for (let i = 0; i < 160 && !da(); i++) await warte(50); };   // a loaded machine is slow: wait for the writes, at most 8 s

test('cell mode: two quick step clicks both stay, also when the reload of the server event overtakes the one of the writer', async () => {
  const s = langsamerServer();
  aufbau(modul(), s.antworten);
  await zeigen();
  attrappe.antworten['GET /proj/aktuell'] = s.holen;
  const zelle = (ton, schritt) => alle('zelle').find((z) => Number(z.dataset.ton) === ton && Number(z.dataset.schritt) === schritt);
  zelle(48, 4).dispatch('click');
  zelle(48, 8).dispatch('click');
  await bis(() => s.noten().length === 3);
  assert.deepEqual(s.noten().map((n) => n.beat), [0, 1, 2]);
});

test('cell mode: a drag over the value lane does not queue one write per pointer move', async () => {
  const s = langsamerServer();
  aufbau(modul(), s.antworten);
  await zeigen();
  const z = alle('wert').find((x) => Number(x.dataset.schritt) === 0);
  z.dispatch('pointerdown', { button: 0, clientY: 15 });
  for (const y of [13, 11, 9, 7, 5]) z.dispatch('pointermove', { buttons: 1, clientY: y });
  z.dispatch('pointerup');
  const zuletzt = Math.round(1 + ((20 - 5) / 20) * 126);
  await bis(() => s.noten()[0].vel === zuletzt);
  await warte(200);
  assert.ok(POSTS('/maschine/zelle').length <= 2, `${POSTS('/maschine/zelle').length} writes`);
  assert.equal(s.noten()[0].vel, zuletzt, 'the last position counts');
});
