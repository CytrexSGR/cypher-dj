// Scene heads of the loop deck pop-up (loopdeck/szenen.js): name, colour, tempo, bars and follow action per row, a scene start key (grid start and the
// scene tempo ramp), + SCENE, CAPTURE, DUPLICATE and DELETE (with a confirmation). DOM stand-in and fake fetch; never touches a studio port.
// Live rule under test: nothing that plays is stopped by accident (a start that would stop a playing track because a cell still loads is not sent; a
// delete asks first and says what plays).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const HTML = '<body><div id="meldung"></div><section id="platz-loops"><div class="loopdeck" data-deck="1"></div></section><section id="platz-loops2"><div class="loopdeck" data-deck="2"></div></section></body>';
const ruhe = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const lauf0 = () => ({ zelle: null, verwaist: false, ab_beat: 0, versatz_beats: 0, wartend: null, zuletzt: null });
const zelle = (n, frames = 1000) => ({ id: `z${n}`, name: `cell ${n}`, farbe: n, art: 'loop', sha256: `sha${n}`, beats: 8, bpm: 128, gain_db: 0, frames });
// rows 1 and 3 are filled in every column
const zellen = (frames = 1000) => [zelle(1, frames), null, zelle(3, frames), null, null, null, null, null];
const sSpalte = (nr, deck = 1, extra = {}) => ({ spur_id: `s${deck}${nr}`, kurz: `C${nr}`, name: `Loop ${deck}.${nr}`, art: 'audio', deck, spur: nr, zellen: zellen(), lauf: lauf0(), ...extra });
const szenen = (extra = {}) => Array.from({ length: 8 }, (_, i) => ({ id: `sz${i + 1}`, name: '', farbe: 0, ...(extra[i] ?? {}) }));
const sStand = (opt = {}) => ({ raster: 'takt', szenen: szenen(opt.szenen), beat: 17.5, bpm: 128,
  container: [
    { buchstabe: 'A', typ: 'loops', name: 'Loop deck 1', spalten: [1, 2, 3, 4].map((n) => sSpalte(n, 1, opt.spalte?.[`1${n}`] ?? {})) },
    { buchstabe: 'B', typ: 'loops', name: 'Loop deck 2', spalten: [1, 2].map((n) => sSpalte(n, 2, opt.spalte?.[`2${n}`] ?? {})) },
  ], geparkt: [] });
const ldStand = () => ({ decks: { 1: { gruppe_id: 'g1', platz: 1, raster: 'takt', spuren: [1, 2, 3, 4].map((nr) => ({ spur_id: `s1${nr}`, nr, name: `L1.${nr}`, fader_db: 0, mute: false, filter: 0, zellen: zellen(), lauf: lauf0() })) }, 2: null }, beat: 16, bpm: 120 });
const spielt = (zelleNr) => ({ ...lauf0(), zelle: zelleNr, ab_beat: 16 });

const posts = (url) => attrappe.anrufe.filter((c) => c.url === url && c.methode === 'POST');
const ok = { j: { ok: true } };
const sicht = () => document.body.querySelectorAll('.ldg-overlay');
const meldung = () => document.body.querySelector('#meldung');

function zaehlDokument() {
  const liste = new Set();
  return { liste, addEventListener: (art, f) => { if (art === 'keydown') liste.add(f); }, removeEventListener: (art, f) => { if (art === 'keydown') liste.delete(f); },
    taste: (key, ziel = document.body) => { for (const f of [...liste]) f({ key, target: ziel, preventDefault() {}, stopPropagation() {} }); } };
}

// state: what GET /session/stand answers next (a function, so a test can change it between calls)
async function start(zustand = { stand: sStand() }, extra = {}) {
  const a = installiere({ html: HTML, antworten: {
    'GET /loopdeck/stand': () => ({ j: ldStand() }), 'GET /session/stand': () => ({ j: zustand.stand }),
    'POST /session/start': ok, 'POST /session/stopp': ok, 'POST /loopdeck/szene': ok, 'POST /loopdeck/raster': ok, 'POST /loopdeck/stopp': ok,
    'POST /session/szene': { j: { ok: true, ab_beat: 20, gestartet: ['s11'], gestoppt: [], gehalten: [] } },
    'POST /session/szene_aendern': ok, 'POST /session/szene_neu': { j: { ok: true, zeile: 4 } }, 'POST /session/szene_fangen': { j: { ok: true, zeile: 4 } },
    'POST /session/szene_doppeln': ok, 'POST /session/szene_loeschen': ok, ...extra } });
  const place = await import('../public/loopdeck/view.js');
  const gm = await import('../public/loopdeck/gross.js');
  place.zuruecksetzen();
  place.zeigeLoopdecks();
  await ruhe();
  const dok = zaehlDokument();
  const gross = gm.bindeLoopdeckGross({ dokument: dok, aendere: async () => true, spurAendern() {}, projekt: () => null, holeJson: async () => ({ status: 0, j: null }), beatVon: () => null });
  place.setzeGrossHaken((nr, anker) => gross.oeffne(nr, anker));
  document.querySelector('.loopdeck[data-deck="1"] .ld-gross').click();
  await ruhe();
  return { a, place, gross, dok, zustand };
}
const zeile = (n) => document.body.querySelector(`.ldg-szenen .sn[data-zeile="${n}"]`);
const taste = (n, k) => zeile(n).querySelector(k);
const kopfTaste = (k) => document.body.querySelector(`.ldg-szenen .sn-kopf ${k}`);
const frageKnopf = (w) => document.body.querySelector(`[data-frage="${w}"]`);
const tippe = (feld, wert) => { feld.value = wert; feld.dispatch('change'); };

// ---- pure helpers ----------------------------------------------------------------------------------------------------------------------------

test('zeilenWirkung counts what a scene start does per row: starts, stops of playing tracks, hold slots, cells that still load', async () => {
  const { zeilenWirkung } = await import('../public/loopdeck/szenen.js');
  const sp = [
    { zellen: zellen(), lauf: spielt(1) },                                    // row 1 filled; plays cell 1
    { zellen: zellen(), lauf: lauf0() },                                      // idle
    { zellen: [null, null, { halten: true }, null, null, null, null, null].map((z, i) => (i === 0 ? zelle(1) : z)), lauf: spielt(1) },   // row 2 empty, row 3 hold
    { zellen: [null, null, null, null, null, null, null, null], lauf: spielt(2) },   // no cell at all: unknown to the launcher
    { zellen: zellen(null), lauf: spielt(3) },                                // cells decoding
  ];
  const w2 = zeilenWirkung(sp, 2);
  assert.deepEqual({ starten: w2.starten, stoppen: w2.stoppen, halten: w2.halten, laedt: w2.laedt }, { starten: 0, stoppen: 3, halten: 0, laedt: 0 }, 'row 2: the three playing tracks with cells elsewhere stop; the idle one and the cell-less one do not');
  const w3 = zeilenWirkung(sp, 3);
  assert.equal(w3.halten, 1);
  assert.equal(w3.starten, 2, 'two filled and decoded cells start');
  assert.equal(w3.laedt, 1);
  assert.equal(w3.laedtSpielt, 1, 'the loading cell sits on a track that plays: the server would stop it');
  assert.equal(zeilenWirkung(sp, 1).starten, 3);
});

test('zeilenWirkung counts orphaned voices (cell deleted or replaced, the voice keeps playing) as playing: the route stops them too', async () => {
  const { zeilenWirkung } = await import('../public/loopdeck/szenen.js');
  const verwaist = (n) => ({ ...lauf0(), zelle: n, verwaist: true });
  const sp = [
    { zellen: zellen(), lauf: verwaist(1) },                                    // orphan on a track with cells: row 2 start stops it
    { zellen: zellen(null), lauf: verwaist(3) },                                // orphan, cells in row 1 and 3 still decoding
    { zellen: [null, null, null, null, null, null, null, null], lauf: verwaist(2) },   // no cell at all: the route leaves it alone
    { zellen: zellen(), lauf: lauf0() },
  ];
  const w2 = zeilenWirkung(sp, 2);
  assert.equal(w2.stoppen, 2, 'two orphaned voices stop, the one without any cell and the idle one do not');
  assert.equal(w2.spielend, 0, 'an orphan plays no cell of the row (the delete question counts cells)');
  const w1 = zeilenWirkung(sp, 1);
  assert.equal(w1.laedtSpielt, 1, 'a cell that loads on a track with an orphaned voice: the start would stop that voice');
  assert.equal(w1.stoppen, 1);
});

test('szenenLage lights the row all playing cells share, and the row all pending starts point at', async () => {
  const { szenenLage } = await import('../public/loopdeck/szenen.js');
  assert.deepEqual(szenenLage([{ lauf: spielt(3) }, { lauf: spielt(3) }, { lauf: lauf0() }]), { spielt: 3, wartet: null });
  assert.deepEqual(szenenLage([{ lauf: spielt(3) }, { lauf: spielt(1) }]), { spielt: null, wartet: null }, 'mixed rows light none');
  assert.deepEqual(szenenLage([{ lauf: { ...lauf0(), wartend: { zelle: 2 } } }, { lauf: lauf0() }]), { spielt: null, wartet: 2 });
  assert.deepEqual(szenenLage([{ lauf: { ...lauf0(), zelle: 3, verwaist: true } }]), { spielt: null, wartet: null }, 'an orphaned voice is not a row');
});

test('follow action values map both ways: a list value and the wire form', async () => {
  const { folgeWert, folgeDaten } = await import('../public/loopdeck/szenen.js');
  assert.equal(folgeWert(undefined), '');
  assert.equal(folgeWert('weiter'), 'weiter');
  assert.equal(folgeWert({ sprung: 5 }), 'sprung5');
  assert.equal(folgeDaten(''), null);
  assert.equal(folgeDaten('stopp'), 'stopp');
  assert.deepEqual(folgeDaten('sprung2'), { sprung: 2 });
});

// ---- the heads in the pop-up -----------------------------------------------------------------------------------------------------------------

test('the scene column has a head per row with the number key, start key, colour, name and tempo, filled from the stand; BARS and the follow action are not offered', async () => {
  const st = sStand({ szenen: { 2: { name: 'Drop', farbe: 9, bpm: 126.5, takte: 16, folge: { sprung: 1 } }, 4: { folge: 'loop' } } });
  await start({ stand: st });
  const w = document.body.querySelector('.ldg-overlay');
  assert.equal(w.querySelectorAll('.ldg-szenen .sn').length, 8);
  assert.equal(w.querySelectorAll('.ldg-szenen .ld-szene').length, 8, 'the deck number keys stay');
  const z = zeile(3);
  assert.equal(z.querySelector('.sn-name').value, 'Drop');
  assert.equal(z.querySelector('.sn-bpm').value, '126.5');
  assert.equal(w.querySelectorAll('.ldg-szenen .sn-takte').length + w.querySelectorAll('.ldg-szenen .sn-folge').length, 0, 'slice S5 is not built: no dead controls');
  assert.equal(zeile(1).querySelector('.sn-name').value, '');
  assert.equal(zeile(1).querySelector('.sn-name').getAttribute('placeholder'), 'Scene 1');
  assert.equal(zeile(1).querySelector('.sn-bpm').value, '');
  assert.deepEqual(w.querySelectorAll('.ldg-szenen .sn-kopf .tb').map((b) => b.textContent), ['+ SCENE', 'CAPTURE', 'DUPLICATE', 'DELETE']);
});

test('the heads sit on the master elements: keys .tb, fields field.css (no class of their own look), chips are not needed', async () => {
  await start();
  const z = zeile(1);
  for (const k of ['.sn-start', '.ld-szene']) assert.ok(z.querySelector(k).classList.contains('tb'), k);
  assert.equal(z.querySelector('.sn-name').tagName, 'INPUT');
  assert.equal(z.querySelector('.sn-bpm').getAttribute('type'), 'number');
  for (const b of document.body.querySelectorAll('.ldg-szenen .sn-kopf button')) assert.ok(b.classList.contains('tb'), b.textContent);
});

test('a name is written with szene_aendern on change; an unnamed scene is not renamed to "" twice', async () => {
  await start();
  tippe(taste(2, '.sn-name'), '  Break  '); await ruhe();
  assert.deepEqual(posts('/session/szene_aendern').at(-1).koerper, { zeile: 2, name: 'Break' });
  const vor = posts('/session/szene_aendern').length;
  tippe(taste(1, '.sn-name'), ''); await ruhe();
  assert.equal(posts('/session/szene_aendern').length, vor, 'the field already read empty: nothing to write');
});

test('tempo: a number is written, empty removes it (null), a value outside 60..200 or not a number is refused on the page with a text and nothing is sent', async () => {
  await start({ stand: sStand({ szenen: { 0: { bpm: 140 } } }) });
  tippe(taste(2, '.sn-bpm'), '128,5'); await ruhe();
  assert.deepEqual(posts('/session/szene_aendern').at(-1).koerper, { zeile: 2, bpm: 128.5 });
  tippe(taste(1, '.sn-bpm'), ''); await ruhe();
  assert.deepEqual(posts('/session/szene_aendern').at(-1).koerper, { zeile: 1, bpm: null });
  const vor = posts('/session/szene_aendern').length;
  tippe(taste(3, '.sn-bpm'), '20'); await ruhe();
  assert.equal(posts('/session/szene_aendern').length, vor);
  assert.match(meldung().textContent, /60 and 200/);
  tippe(taste(3, '.sn-bpm'), 'fast'); await ruhe();
  assert.equal(posts('/session/szene_aendern').length, vor);
  assert.equal(taste(3, '.sn-bpm').value, '', 'the field is put back to the stored value');
});

// BARS and the follow action are hidden until the engine acts on them (slice S5); the head still builds them with `mitFolge`, so the data model and the
// writes stay tested.
async function direkt(stand, opt = {}) {
  installiere({ html: HTML, antworten: {} });
  const { baueSzenen } = await import('../public/loopdeck/szenen.js');
  const wurzel = document.createElement('div');
  const gesendet = [];
  const k = baueSzenen(wurzel, { senden: async (pfad, d) => { gesendet.push({ pfad, d }); return { ok: true }; }, ...opt });
  k.zeichne(stand);
  return { wurzel, gesendet, k, feld: (n, sel) => wurzel.querySelector(`.sn[data-zeile="${n}"] ${sel}`) };
}

test('bars: an integer 1..256 is written, empty removes it; follow action: a list value is written, the dash removes it (head built with mitFolge)', async () => {
  const { gesendet, feld } = await direkt(sStand({ szenen: { 3: { takte: 8, folge: 'weiter' } } }), { mitFolge: true });
  const zuletzt = () => gesendet.at(-1).d;
  assert.equal(feld(4, '.sn-takte').value, '8');
  assert.equal(feld(4, '.sn-folge').value, 'weiter');
  tippe(feld(1, '.sn-takte'), '32'); await ruhe();
  assert.deepEqual(zuletzt(), { zeile: 1, takte: 32 });
  tippe(feld(4, '.sn-takte'), ''); await ruhe();
  assert.deepEqual(zuletzt(), { zeile: 4, takte: null });
  const vor = gesendet.length;
  tippe(feld(1, '.sn-takte'), '2.5'); await ruhe();
  tippe(feld(1, '.sn-takte'), '300'); await ruhe();
  assert.equal(gesendet.length, vor, 'a fraction and a value over 256 are not sent');
  tippe(feld(2, '.sn-folge'), 'sprung3'); await ruhe();
  assert.deepEqual(zuletzt(), { zeile: 2, folge: { sprung: 3 } });
  tippe(feld(2, '.sn-folge'), 'stopp'); await ruhe();
  assert.deepEqual(zuletzt(), { zeile: 2, folge: 'stopp' });
  tippe(feld(4, '.sn-folge'), ''); await ruhe();
  assert.deepEqual(zuletzt(), { zeile: 4, folge: null });
});

test('BARS and the follow action are not built by default (no dead controls); with mitFolge their titles say the action does not run yet', async () => {
  const aus = await direkt(sStand({ szenen: { 0: { takte: 4, folge: 'loop' } } }));
  assert.equal(aus.wurzel.querySelectorAll('.sn-takte').length + aus.wurzel.querySelectorAll('.sn-folge').length, 0);
  assert.equal(aus.wurzel.querySelectorAll('.sn-s5').length, 0);
  const an = await direkt(sStand(), { mitFolge: true });
  assert.match(an.feld(1, '.sn-folge').title, /does not run yet/);
  assert.match(an.feld(1, '.sn-takte').title, /does not run yet/);
  assert.equal(an.wurzel.querySelectorAll('.sn.sn-s5').length, 8);
});

test('colour: the swatch opens a palette of 16, a pick writes farbe and closes it; a second click on the swatch closes it', async () => {
  await start();
  taste(3, '.sn-farbe').click();
  const pal = zeile(3).querySelectorAll('.sn-palette .sn-swatch');
  assert.equal(pal.length, 16);
  pal[9].click(); await ruhe();
  assert.deepEqual(posts('/session/szene_aendern').at(-1).koerper, { zeile: 3, farbe: 9 });
  assert.equal(document.body.querySelectorAll('.sn-palette').length, 0, 'the pick closes it');
  taste(2, '.sn-farbe').click();
  assert.equal(document.body.querySelectorAll('.sn-palette').length, 1);
  taste(2, '.sn-farbe').click();
  assert.equal(document.body.querySelectorAll('.sn-palette').length, 0);
});

test('a scene start posts /session/szene with the row only (grid and tempo ramp are the route\'s), and does not select the row', async () => {
  await start();
  taste(3, '.sn-start').click(); await ruhe();
  assert.deepEqual(posts('/session/szene').at(-1).koerper, { zeile: 3 });
  assert.equal(posts('/loopdeck/szene').length, 0, 'the deck key was not used');
  assert.equal(zeile(3).classList.contains('sn-gewaehlt'), false);
});

test('the deck number key keeps posting /loopdeck/szene for this deck only', async () => {
  await start();
  taste(5, '.ld-szene').click(); await ruhe();
  assert.deepEqual(posts('/loopdeck/szene').at(-1).koerper, { deck: 1, zeile: 5 });
  assert.equal(posts('/session/szene').length, 0);
});

test('a scene start with a tempo says so, and a refused ramp is told in the message (the cells started anyway)', async () => {
  await start({ stand: sStand({ szenen: { 0: { bpm: 126 } } }) }, { 'POST /session/szene': { j: { ok: true, ab_beat: 20, gestartet: ['s11'], gestoppt: [], gehalten: [], tempo: 126, tempo_abgelehnt: 'tempo_karte', tempo_text: 'The tempo map has points: clear it first.' } } });
  assert.match(taste(1, '.sn-start').title, /126/);
  taste(1, '.sn-start').click(); await ruhe();
  assert.match(meldung().textContent, /tempo map/);
  assert.equal(meldung().className, 'fehler');
});

test('a scene start tells how many cells were still loading (their tracks were skipped by the route)', async () => {
  await start({ stand: sStand() }, { 'POST /session/szene': { j: { ok: true, ab_beat: 20, gestartet: ['s11'], gestoppt: [], gehalten: [], laedt: ['s12', 's13'] } } });
  taste(1, '.sn-start').click(); await ruhe();
  assert.match(meldung().textContent, /2 cells still loading/);
});

test('LIVE RULE: a start is not sent when a cell of the row still loads on a track that plays (the route would stop that track)', async () => {
  const st = sStand({ spalte: { 13: { zellen: zellen(null), lauf: spielt(1) } } });   // track 3 of deck 1: cells decoding, plays cell 1
  await start({ stand: st });
  const z = taste(1, '.sn-start');
  assert.ok(z.classList.contains('sn-laedt'), 'the key shows it');
  assert.match(z.title, /still loading/);
  z.click(); await ruhe();
  assert.equal(posts('/session/szene').length, 0, 'nothing was sent');
  assert.match(meldung().textContent, /still loading/);
  assert.equal(meldung().className, 'fehler');
});

test('a start whose empty cells would stop playing tracks says it in the title and marks the key; a row that stops nothing does not', async () => {
  const st = sStand({ spalte: { 11: { lauf: spielt(1) }, 22: { lauf: spielt(3) } } });
  await start({ stand: st });
  assert.ok(taste(2, '.sn-start').classList.contains('sn-stoppt'));
  assert.match(taste(2, '.sn-start').title, /stops 2 playing tracks/);
  assert.equal(taste(1, '.sn-start').classList.contains('sn-stoppt'), false, 'row 1 has a cell in every column: nothing stops');
  assert.doesNotMatch(taste(1, '.sn-start').title, /stops/);
});

test('the stop warning is the master STOP role on the start key, only on rows that really stop a playing track; orphaned voices count', async () => {
  const st = sStand({ spalte: { 11: { lauf: spielt(1) }, 22: { lauf: { ...lauf0(), zelle: 3, verwaist: true } } } });
  await start({ stand: st });
  for (const n of [2, 4, 5, 6, 7, 8]) {
    const k = taste(n, '.sn-start');
    assert.ok(k.classList.contains('tb-stop'), `row ${n} stops playing tracks: STOP role`);
    assert.equal(k.classList.contains('tb-play'), false, `row ${n}`);
    assert.match(k.title, /stops 2 playing tracks/, 'the orphaned voice counts');
  }
  for (const n of [1, 3]) {
    const k = taste(n, '.sn-start');
    assert.ok(k.classList.contains('tb-play') && !k.classList.contains('tb-stop'), `row ${n} has a cell in every column: stops nothing`);
  }
});

test('nothing plays: every start key is a plain PLAY key, no stop warning anywhere', async () => {
  await start({ stand: sStand() });
  for (let n = 1; n <= 8; n++) assert.ok(taste(n, '.sn-start').classList.contains('tb-play') && !taste(n, '.sn-start').classList.contains('tb-stop'), `row ${n}`);
});

test('a start that would stop an orphaned voice because a cell loads is held back, like one that stops a playing track', async () => {
  const st = sStand({ spalte: { 13: { zellen: zellen(null), lauf: { ...lauf0(), zelle: 1, verwaist: true } } } });
  await start({ stand: st });
  taste(1, '.sn-start').click(); await ruhe();
  assert.equal(posts('/session/szene').length, 0);
  assert.match(meldung().textContent, /still loading/);
});

test('the row of the playing cells is lit, the row of the pending starts blinks', async () => {
  const st = sStand({ spalte: { 11: { lauf: spielt(3) }, 12: { lauf: spielt(3) }, 21: { lauf: { ...lauf0(), wartend: { zelle: 1, ab_beat: 20 } } } } });
  await start({ stand: st });
  assert.ok(zeile(3).classList.contains('sn-spielt'));
  assert.equal(zeile(1).classList.contains('sn-spielt'), false);
  assert.ok(zeile(1).classList.contains('sn-wartet'));
});

test('+ SCENE inserts at the end by default and after the selected row; the new row is selected', async () => {
  await start();
  kopfTaste('[data-aktion="neu"]').click(); await ruhe();
  assert.deepEqual(posts('/session/szene_neu').at(-1).koerper, {});
  assert.ok(zeile(4).classList.contains('sn-gewaehlt'), 'the answer names row 4');
  taste(2, '.sn-name').dispatch('click');   // a click into a field selects its row
  assert.ok(zeile(2).classList.contains('sn-gewaehlt'));
  kopfTaste('[data-aktion="neu"]').click(); await ruhe();
  assert.deepEqual(posts('/session/szene_neu').at(-1).koerper, { nach: 2 });
});

test('with row 8 selected, + SCENE and CAPTURE send nach: 8 (after row 8, not after the last used row); the route answers zeilen_voll when nothing fits', async () => {
  const zu = { stand: sStand({ spalte: { 12: { lauf: spielt(3) } } }) };
  await start(zu, { 'POST /session/szene_neu': { code: 409, j: { ok: false, grund: 'zeilen_voll', text: 'All 8 rows are in use; 16 rows come with the next slice.' } } });
  taste(8, '.sn-name').dispatch('click');
  assert.ok(zeile(8).classList.contains('sn-gewaehlt'));
  kopfTaste('[data-aktion="neu"]').click(); await ruhe();
  assert.deepEqual(posts('/session/szene_neu').at(-1).koerper, { nach: 8 });
  assert.match(meldung().textContent, /All 8 rows are in use/, 'the refusal of the route is shown');
  assert.ok(zeile(8).classList.contains('sn-gewaehlt'), 'a refusal keeps the selection');
  kopfTaste('[data-aktion="fangen"]').click(); await ruhe();
  assert.deepEqual(posts('/session/szene_fangen').at(-1).koerper, { nach: 8 });
});

test('a refused insert (all 8 rows used) shows the text of the route and changes nothing on the page', async () => {
  await start({ stand: sStand() }, { 'POST /session/szene_neu': { code: 409, j: { ok: false, grund: 'zeilen_voll', text: 'All 8 rows are in use; 16 rows come with the next slice.' } } });
  kopfTaste('[data-aktion="neu"]').click(); await ruhe();
  assert.match(meldung().textContent, /All 8 rows are in use/);
  assert.equal(meldung().className, 'fehler');
});

test('CAPTURE needs a playing cell: it is off when nothing plays and on as soon as a column plays', async () => {
  const zu = { stand: sStand() };
  const { gross } = await start(zu);
  const k = kopfTaste('[data-aktion="fangen"]');
  assert.ok(k.disabled, 'nothing plays');
  k.click(); await ruhe();
  assert.equal(posts('/session/szene_fangen').length, 0);
  gross.ereignis('session', { spur_id: 's11', lauf: spielt(1) }); await ruhe();   // the run event of the stream, no new stand needed
  assert.equal(kopfTaste('[data-aktion="fangen"]').disabled, false);
});

test('CAPTURE with a playing cell posts szene_fangen (after the selected row) and selects the new row', async () => {
  const zu = { stand: sStand({ spalte: { 12: { lauf: spielt(3) } } }) };
  await start(zu);
  const k = kopfTaste('[data-aktion="fangen"]');
  assert.equal(k.disabled, false);
  k.click(); await ruhe();
  assert.deepEqual(posts('/session/szene_fangen').at(-1).koerper, {});
  assert.ok(zeile(4).classList.contains('sn-gewaehlt'));
});

test('DUPLICATE and DELETE need a selected row; DUPLICATE posts szene_doppeln and selects the copy', async () => {
  await start();
  assert.ok(kopfTaste('[data-aktion="doppeln"]').disabled);
  assert.ok(kopfTaste('[data-aktion="loeschen"]').disabled);
  taste(3, '.sn-name').dispatch('click');
  assert.equal(kopfTaste('[data-aktion="doppeln"]').disabled, false);
  kopfTaste('[data-aktion="doppeln"]').click(); await ruhe();
  assert.deepEqual(posts('/session/szene_doppeln').at(-1).koerper, { zeile: 3 });
  assert.ok(zeile(4).classList.contains('sn-gewaehlt'), 'the copy sits right below');
});

test('DELETE asks first: CANCEL sends nothing, DELETE posts szene_loeschen and clears the selection', async () => {
  await start({ stand: sStand({ szenen: { 2: { name: 'Drop' } } }) });
  taste(3, '.sn-name').dispatch('click');
  kopfTaste('[data-aktion="loeschen"]').click(); await ruhe();
  const text = document.body.querySelector('.w-frage-text').textContent;
  assert.match(text, /Delete scene 3 "Drop"/);
  assert.match(text, /6 cells/, 'it names how many cells leave with it (six columns of two decks, each with a cell in row 3)');
  frageKnopf('nein').click(); await ruhe();
  assert.equal(posts('/session/szene_loeschen').length, 0);
  kopfTaste('[data-aktion="loeschen"]').click(); await ruhe();
  frageKnopf('ja').click(); await ruhe();
  assert.deepEqual(posts('/session/szene_loeschen').at(-1).koerper, { zeile: 3 });
  assert.equal(zeile(3).classList.contains('sn-gewaehlt'), false);
});

test('LIVE RULE: the delete question says which tracks play a cell of that row and that they keep playing', async () => {
  const st = sStand({ spalte: { 11: { lauf: spielt(3) }, 21: { lauf: spielt(3) } } });
  await start({ stand: st });
  taste(3, '.sn-name').dispatch('click');
  kopfTaste('[data-aktion="loeschen"]').click(); await ruhe();
  const text = document.body.querySelector('.w-frage-text').textContent;
  assert.match(text, /2 tracks play a cell of this row/);
  assert.match(text, /keep playing/);
  frageKnopf('nein').click(); await ruhe();
});

test('the row actions refuse while the page has no live project (the stand says kein_projekt): no head is drawn, nothing to press', async () => {
  await start({ stand: { ok: false, grund: 'kein_projekt' } }, { 'GET /session/stand': { code: 409, j: { ok: false, grund: 'kein_projekt' } } });
  assert.equal(document.body.querySelectorAll('.ldg-szenen .sn').length > 0, true, 'the heads exist (built once) ...');
  assert.equal(document.body.querySelector('.ldg-szenen').hidden, true, '... but the column is hidden without a project');
});

test('a field being edited is not overwritten by a redraw from a new stand', async () => {
  const zu = { stand: sStand() };
  const { gross } = await start(zu);
  const f = taste(2, '.sn-name');
  f.focus(); f.value = 'typing';
  zu.stand = sStand({ szenen: { 1: { name: 'from the stand' } } });
  gross.ereignis('proj'); await ruhe();
  assert.equal(f.value, 'typing');
  f.blur();
});

test('closing the pop-up removes the heads and the open palette with it', async () => {
  const { gross } = await start();
  taste(1, '.sn-farbe').click();
  gross.schliesse();
  assert.equal(sicht().length, 0);
  assert.equal(document.body.querySelectorAll('.sn-palette').length, 0);
  assert.equal(document.body.querySelectorAll('.ldg-szenen').length, 0);
});

// ---- the route that is not a duplicate of its neighbour -------------------------------------------------------------------------------------

test('/session/raster is marked nurAgent (it does what /loopdeck/raster does) and the head grid chips still post /loopdeck/raster', () => {
  const ts = fs.readFileSync(path.join(PUBLIC, '..', 'areas', 'live', 'session.ts'), 'utf8');
  assert.match(ts, /\.\.\.post\('\/session\/raster', \(d, q\) => this\.raster\(d, q\)\), nurAgent: 'Altpfad: [^']{20,}'/);
  const js = fs.readFileSync(path.join(PUBLIC, 'loopdeck', 'gross.js'), 'utf8');
  assert.match(js, /'\/loopdeck\/raster'/);
  assert.doesNotMatch(js, /'\/session\/raster'/);
});

// ---- styles ---------------------------------------------------------------------------------------------------------------------------------------

test('szenen.css only sizes and places master elements: no own fill, rim or colour on keys and fields', () => {
  const css = fs.readFileSync(path.join(PUBLIC, 'loopdeck', 'szenen.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const [, waehler, rumpf] = m;
    if (/\.sn-(name|bpm|takte|folge|start)\b|\.ld-szene/.test(waehler)) {
      assert.doesNotMatch(rumpf, /(^|[;\s])(background|background-color|border|border-[a-z-]+|outline|outline-[a-z-]+|color|box-shadow)\s*:/, `${waehler.trim()}: ${rumpf.trim()}`);
    }
  }
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  assert.match(html, /<link rel="stylesheet" href="loopdeck\/szenen\.css">/);
  assert.ok(html.indexOf('loopdeck/szenen.css') > html.indexOf('loopdeck/gross.css'), 'after gross.css');
});
