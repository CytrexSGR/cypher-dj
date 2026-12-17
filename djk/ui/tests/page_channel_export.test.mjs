// Channel export row "→L 1 2 3 4" on the mixer strips A..D and the master (public/channel_export_view.js), with the DOM stand-in and a fake fetch.
// The markup is cut from the real index.html; no studio port is touched.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installiere } from './helpers/pages_mock.mjs';

const index = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const vorlage = /<template id="zug-vorlage">[\s\S]*?<\/template>/.exec(index)[0];
const masterReihe = /<div class="kanalexport masterexport" data-kanal-export="master">[\s\S]*?<\/div><\/div>/.exec(index)[0];
const ZUEGE = ['deck/1', 'deck/2', 'pad/1', 'pad/2'];
const HTML = `<body><div id="meldung"></div>${vorlage}${ZUEGE.map((z) => `<div class="zug" data-kanalzug="${z}"></div>`).join('')}<div class="zug" data-kanalzug="erz/1"></div>
<div class="mitte">${masterReihe}</div><div class="loopdeck" data-deck="1"></div><div class="loopdeck" data-deck="2"></div></body>`;
const ruhe = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const zelle = (n) => ({ id: `z${n}`, name: `cell ${n}`, farbe: n, art: 'loop', sha256: `sha${n}`, beats: 8, bpm: 128, gain_db: 0, frames: 1000 });
const lauf0 = () => ({ zelle: null, verwaist: false, ab_beat: 0, versatz_beats: 0, wartend: null, zuletzt: null });
const spur = (g, nr) => ({ spur_id: `s${g}${nr}`, nr, name: `L${g}.${nr}`, fader_db: 0, mute: false, filter: 0, zellen: [zelle(1), null, null, null, null, null, null, null], lauf: lauf0() });
const deck = (g) => ({ gruppe_id: `g${g}`, platz: g, raster: '1', spuren: [1, 2, 3, 4].map((n) => spur(g, n)) });
const posts = (a) => a.anrufe.filter((c) => c.methode === 'POST' && c.url === '/loopdeck/mitschnitt');
const zug = (z) => document.querySelector(`.zug[data-kanalzug="${z}"]`);
const taste = (z, s) => zug(z).querySelector(`[data-kx-spur="${s}"]`);
const master = (s) => document.querySelector('.mitte [data-kx-spur="' + s + '"]');
let id = 100;
const auftrag = (o) => ({ id: ++id, quelle: 'container/2', deck: 1, spur: 1, beats: 4, name: 'k', zustand: 'wartet', ...o });

async function start({ liste = { auftraege: [], belegt: false }, post = () => ({ j: { ok: true, auftrag: { id: 1, zustand: 'wartet' } } }) } = {}) {
  const a = installiere({ html: HTML, antworten: {
    'GET /loopdeck/stand': () => ({ j: { decks: { 1: deck(1), 2: deck(2) }, beat: 16, bpm: 120 } }),
    'GET /loopdeck/mitschnitt': () => ({ j: liste }), 'POST /loopdeck/mitschnitt': post } });
  const horcher = [];
  globalThis.addEventListener = (art, f) => { if (art === 'djk:ereignis') horcher.push(f); };
  const ld = await import('../public/loopdeck/view.js');
  const dk = await import('../public/deck_view.js');
  const ka = await import('../public/channel_export_view.js');
  const lr = await import('../public/loop_rec_view.js');
  const tl = await import('../public/bar_live.js');
  ld.zuruecksetzen(); ka.zuruecksetzen(); tl.setzeProTakt(4); lr.setzeLetzterBeat(null);
  for (const z of ZUEGE) dk.baueZug(zug(z), z);
  dk.baueZug(zug('erz/1'), 'erz/1');
  ld.zeigeLoopdecks(); await ruhe();
  ka.baueKanalExport(); await ruhe();
  const sende = (art, f) => horcher.forEach((h) => h({ detail: { a: art, f } }));
  return { a, ld, ka, lr, tl, sende };
}

test('every strip A..D has four buttons and the master one row; a Strudel strip shows no row', async () => {
  await start();
  for (const z of ZUEGE) assert.equal(zug(z).querySelectorAll('[data-kx-spur]').length, 4, z);
  assert.equal(document.querySelectorAll('.mitte [data-kanal-export]').length, 1);
  assert.equal(document.querySelectorAll('.mitte [data-kx-spur]').length, 4);
  assert.equal(zug('erz/1').querySelector('[data-kanal-export]').dataset.kxQuelle, undefined, 'only container strips are wired (CSS hides the rest)');
  for (const z of ZUEGE) assert.ok(zug(z).querySelector('[data-kanal-export]').dataset.kxQuelle);
});

test('B, track 3, LOOP 2, length 8 posts the container of the strip; the master posts master; pad/1 is container/3', async () => {
  const { a, ld } = await start();
  ld.setzeExportDeck(2); await ruhe();
  document.querySelector('[data-kx-beats="8"]').click();
  taste('deck/2', 3).click(); await ruhe();
  assert.deepEqual(posts(a).at(-1).koerper, { deck: 2, spur: 3, quelle: 'container/2', beats: 8 });
  master(1).click(); await ruhe();
  assert.deepEqual(posts(a).at(-1).koerper, { deck: 2, spur: 1, quelle: 'master', beats: 8 });
  taste('pad/1', 2).click(); await ruhe();
  assert.equal(posts(a).at(-1).koerper.quelle, 'container/3');
  taste('pad/2', 4).click(); await ruhe();
  assert.equal(posts(a).at(-1).koerper.quelle, 'container/4');
  taste('deck/1', 1).click(); await ruhe();
  assert.equal(posts(a).at(-1).koerper.quelle, 'container/1');
});

test('the LOOP toggle of the master row is the shared export target', async () => {
  const { a } = await start();
  const t = document.querySelector('[data-kx-deck]');
  assert.equal(t.hidden, false); assert.equal(t.textContent, 'LOOP 1');
  t.click(); await ruhe();
  assert.equal(t.textContent, 'LOOP 2');
  taste('deck/1', 1).click(); await ruhe();
  assert.equal(posts(a).at(-1).koerper.deck, 2);
});

test('a running order before its start counts WAIT n, then REC n; a queued one says WAIT', async () => {
  const { lr, ka, sende } = await start();
  lr.setzeLetzterBeat(100);
  ka.zeigeKanalExport({ auftraege: [auftrag({ quelle: 'container/2', spur: 3, beats: 8, zustand: 'laeuft', ab_beat: 104 }), auftrag({ quelle: 'master', spur: 1, zustand: 'wartet' })], belegt: false });
  assert.equal(taste('deck/2', 3).textContent, 'WAIT 4');
  assert.ok(taste('deck/2', 3).classList.contains('wartet'));
  assert.equal(master(1).textContent, 'WAIT');
  sende('/uhr', { beat: 103 }); assert.equal(taste('deck/2', 3).textContent, 'WAIT 1');
  sende('/uhr', { beat: 105 }); assert.equal(taste('deck/2', 3).textContent, 'REC 2');
  assert.ok(taste('deck/2', 3).classList.contains('an'));
  sende('/uhr', { beat: 109 }); assert.equal(taste('deck/2', 3).textContent, 'REC 1');
});

test('while another recording runs every other button is belegt (and stays clickable); the one with an order is not', async () => {
  const { a, ka } = await start();
  ka.zeigeKanalExport({ auftraege: [], belegt: true });
  const alle = [...document.querySelectorAll('[data-kx-spur]')].filter((b) => b.closest('[data-kx-quelle]'));
  assert.equal(alle.length, 20);
  for (const b of alle) { assert.ok(b.classList.contains('belegt')); assert.equal(b.title, 'Recorder busy: this press waits its turn'); }
  taste('deck/1', 2).click(); await ruhe();
  assert.equal(posts(a).length, 1, 'a busy button still posts');
  ka.zeigeKanalExport({ auftraege: [auftrag({ quelle: 'container/1', spur: 2, zustand: 'laeuft', ab_beat: 4 })], belegt: false });
  assert.ok(!taste('deck/1', 2).classList.contains('belegt'));
  assert.ok(taste('deck/2', 2).classList.contains('belegt'), 'an own running order makes the others busy too');
  ka.zeigeKanalExport({ auftraege: [], belegt: false });
  assert.ok(![...document.querySelectorAll('[data-kx-spur]')].some((b) => b.classList.contains('belegt')));
});

test('409 deck_voll says which track is full and leaves the button as it was', async () => {
  const { a } = await start({ post: () => ({ code: 409, j: { ok: false, fehler: 'deck_voll', text: 'x' } }) });
  taste('pad/2', 3).click(); await ruhe();
  assert.equal(posts(a).length, 1);
  assert.equal(document.querySelector('#meldung').textContent, 'Track 3 of LOOP 1 is full');
  assert.equal(taste('pad/2', 3).textContent, '3');
  assert.ok(!taste('pad/2', 3).classList.contains('wartet'));
});

test('a 3/4 meter offers the lengths of loopRecBeats(3)', async () => {
  const { ka, tl } = await start();
  const text = () => [...document.querySelectorAll('.mitte [data-kx-beats]')].map((b) => Number(b.dataset.kxBeats));
  assert.deepEqual(text(), tl.loopRecBeats(4));
  tl.setzeProTakt(3); ka.baueLaengen(3);
  assert.deepEqual(text(), tl.loopRecBeats(3));
  assert.deepEqual(text(), [1, 3, 6, 12, 24]);
  assert.ok(document.querySelector('.mitte [data-kx-beats="3"]').classList.contains('an'), 'one bar is chosen when the length is no longer offered');
});

test('fertig shows a tick and gescheitert FAILED with the reason, both back to the number after 4 s', async (t) => {
  const { ka } = await start();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  ka.zeigeKanalExport({ auftraege: [auftrag({ quelle: 'container/1', spur: 1, zustand: 'fertig', zelle: 2 }), auftrag({ quelle: 'container/2', spur: 2, zustand: 'gescheitert', grund: 'neustart' })], belegt: false });
  assert.equal(taste('deck/1', 1).textContent, '✓');
  assert.equal(taste('deck/2', 2).textContent, 'FAILED');
  assert.equal(taste('deck/2', 2).title, 'neustart');
  t.mock.timers.tick(3900);
  assert.equal(taste('deck/2', 2).textContent, 'FAILED');
  t.mock.timers.tick(200);
  assert.equal(taste('deck/1', 1).textContent, '1');
  assert.equal(taste('deck/2', 2).textContent, '2');
  assert.ok(!taste('deck/2', 2).classList.contains('gescheitert'));
  t.mock.timers.reset();
});

test('after a server restart the list is read again: no WAIT is left hanging', async () => {
  const { a, ka, lr, sende } = await start();
  lr.setzeLetzterBeat(10);
  ka.zeigeKanalExport({ auftraege: [auftrag({ quelle: 'container/1', spur: 1, zustand: 'laeuft', ab_beat: 120 })], belegt: false });
  assert.equal(taste('deck/1', 1).textContent, 'WAIT 110');
  const gets = () => a.anrufe.filter((c) => c.url === '/loopdeck/mitschnitt' && c.methode === 'GET').length;
  const vorher = gets();
  sende('/uhr', { beat: 10 }); await ruhe();   // the start is further away than any wait can be: the list is asked for again (the server answers empty)
  assert.equal(gets(), vorher + 1);
  assert.equal(taste('deck/1', 1).textContent, '1');
  ka.zeigeKanalExport({ auftraege: [auftrag({ quelle: 'container/1', spur: 2, zustand: 'laeuft', ab_beat: 120 })], belegt: false });
  const g2 = gets();
  sende('kern', { zustand: 'verbunden' }); await ruhe();   // the kern announces itself again
  assert.equal(gets(), g2 + 1);
  assert.equal(taste('deck/1', 2).textContent, '2');
});

test('the row is a labs feature: the table names [data-kanal-export]', async () => {
  const { LAB_ZEILEN } = await import('../public/lab_marken_table.js');
  const z = LAB_ZEILEN.find((x) => x.zeile === 'Record a mixer channel or the master into a loop deck track');
  assert.deepEqual(z?.seite, ['[data-kanal-export]']);
});

test('the label "→L" is on every strip and the master row, the keys are master keys, and no style hides the label or squeezes the keys', async () => {
  await start();
  for (const z of ZUEGE) {
    const reihe = zug(z).querySelector('[data-kanal-export]');
    assert.equal(reihe.querySelector('label')?.textContent, '→L', z);
    for (const b of reihe.querySelectorAll('[data-kx-spur]')) assert.ok(b.classList.contains('tb') && b.classList.contains('tb-klein'), `${z}: master key`);
  }
  const m = document.querySelector('.mitte [data-kanal-export]');
  assert.equal(m.querySelector('label')?.textContent, '→L');
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  const kx = css.split('\n').filter((l) => /\.kanalexport/.test(l));
  assert.ok(!kx.some((l) => /label[^{]*\{[^}]*display:\s*none/.test(l)), 'no rule hides the label');
  assert.ok(!kx.some((l) => /grid-template-columns:\s*20px 20px/.test(l) || /height:\s*27px/.test(l)), 'the 2 x 2 block of 20 x 11 px is gone');
  assert.ok(kx.some((l) => /#pult \.zug \.kanalexport button\.tb \{[^}]*height: 22px/.test(l)), 'strip keys are 22 px high');
});
