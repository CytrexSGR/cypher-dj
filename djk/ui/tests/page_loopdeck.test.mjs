// Loop deck view on the page (loop deck P2), with the DOM stand-in, a fake fetch and a fake event stream. Never touches a studio port.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

import { PLAYER_HTML, ruhe, zelle, lauf0, player, track, standVon, posts, view, spurKnoten, zk } from './helpers/player_fixture.mjs';

const HTML = `<body><div id="meldung"></div>${PLAYER_HTML}</body>`;
async function start(stand = standVon(player()), extra = {}) {
  const a = installiere({ html: HTML, antworten: { 'GET /loopdeck/stand': () => ({ j: stand }), 'GET /proj/aktuell': { j: { slug: 'live', rev: 1 } }, ...extra } });
  const m = await import('../public/loopdeck/view.js');
  m.zuruecksetzen();
  m.zeigeLoopPlayer();
  await ruhe();
  return { a, m };
}
const trk = (n, extra) => player((k) => (k === n ? extra : {}));

test('the view builds head, scene column at the right and eight tracks of eight cells', async () => {
  await start();
  const d = view();
  assert.equal(d.querySelector('.ld-deckname').textContent, 'LOOP PLAYER');
  assert.deepEqual(d.querySelectorAll('.ld-r').map((b) => b.textContent), ['1/4', '1/2', '1', 'BAR', '4']);
  assert.equal(d.querySelectorAll('.ld-szene').length, 8);
  assert.equal(d.querySelectorAll('.ld-spur').length, 8);
  assert.equal(d.querySelectorAll('.zelle').length, 64);
  assert.ok(zk(1, 1).classList.contains('voll')); assert.ok(zk(1, 2).classList.contains('leer'));
  assert.ok(d.querySelector('.ld-r[data-raster="1"]').classList.contains('an'));
  const rumpf = d.querySelector('.ld-rumpf');
  assert.deepEqual(rumpf.elemente.map((e) => e.className.split(' ')[0]), ['ld-spuren', 'ld-szenen'], 'the scene column is at the right');
  assert.equal(d.querySelector('.ld-zu').hidden, true);
  assert.equal(d.querySelector('.ld-neu'), null, 'the player always exists: nothing to create');
});

test('each track has its own colour of the cell table and reads L1 to L8, never the project track number', async () => {
  await start();
  const { spurFarbe } = await import('../public/loopdeck/model.js');
  for (let n = 1; n <= 8; n++) assert.equal(spurKnoten(n).querySelector('.kurz').textContent, `L${n}`);
  assert.equal(new Set([1, 2, 3, 4, 5, 6, 7, 8].map(spurFarbe)).size, 8);
});

test('the loop player renders eight .spalte[data-variante=kompakt] with eight .zelle each and a .jetzt strip per column', async () => {
  await start();
  const spalten = view().querySelectorAll('.spalte[data-variante="kompakt"]');
  assert.equal(spalten.length, 8);
  for (const sp of spalten) {
    assert.equal(sp.querySelectorAll('.zelle').length, 8);
    assert.equal(sp.querySelectorAll('.jetzt').length, 1);
  }
  assert.equal(spurKnoten(8).querySelector('.zug-slot .ld-strip') !== null, true, 'the strip row sits in the zug-slot');
});

test('without an open live project the band shows one line and OPEN LIVE SET, which opens it and reads the stand again', async () => {
  let offen = false;
  const { a, m } = await start(standVon(null), { 'POST /live/oeffnen': { j: { ok: true } } });
  assert.equal(view().querySelector('.ld-zu').hidden, false);
  assert.ok(view().classList.contains('leer'));
  assert.match(view().querySelector('.ld-zu .ld-hinweis').textContent, /live set is not open/i);
  m.setzeLiveHaken({ oeffneLive: async () => { offen = true; a.antworten['GET /loopdeck/stand'] = { j: standVon(player()) }; return { ok: true }; } });
  view().querySelector('.ld-oeffnen').click(); await ruhe();
  assert.equal(offen, true);
  assert.equal(view().querySelector('.ld-zu').hidden, true);
  assert.equal(posts(a).length, 0, 'no write on its own: nothing is created');
});

test('a cell without beats keeps its play head: the length comes from frames and the clock tempo', async () => {
  const p = trk(1, { zellen: [{ ...zelle(1), beats: undefined, bpm: undefined, frames: 96000 }, null, null, null, null, null, null, null], lauf: { ...lauf0(), zelle: 1, ab_beat: 16 } });   // 2 s = 4 beats at 120 bpm
  const { m } = await start(standVon(p, 18, 120));
  m.zeichnePositionen(performance.now());
  const kopf = view().querySelectorAll('.kopf-ph')[0];
  assert.equal(kopf.hidden, false);
  assert.ok(Math.abs(parseFloat(kopf.style.left) - 50) < 3, `head at ${kopf.style.left}`);
});

test('click on a filled cell posts start with track and cell', async () => {
  const { a } = await start();
  zk(2, 3).click(); await ruhe();
  assert.deepEqual(posts(a).at(-1), { url: '/loopdeck/start', methode: 'POST', koerper: { track: 2, zelle: 3 } });
  zk(7, 1).click(); await ruhe();
  assert.deepEqual(posts(a).at(-1).koerper, { track: 7, zelle: 1 });
});

test('click on an empty cell selects it as the load target, one in the whole player', async () => {
  const { a, m } = await start();
  zk(1, 2).click(); await ruhe();
  assert.ok(zk(1, 2).classList.contains('gewaehlt'));
  assert.deepEqual(m.zielWahl(), { track: 1, zelle: 2 });
  zk(6, 4).click(); await ruhe();
  assert.ok(!zk(1, 2).classList.contains('gewaehlt')); assert.ok(zk(6, 4).classList.contains('gewaehlt'));
  assert.equal(view().querySelectorAll('.gewaehlt').length, 1);
  assert.equal(posts(a).filter((c) => c.url === '/loopdeck/start').length, 0);   // selecting does not launch
});

test('scene button posts szene with the row', async () => {
  const { a } = await start();
  view().querySelectorAll('.ld-szene')[4].click(); await ruhe();
  assert.deepEqual(posts(a).at(-1).koerper, { zeile: 5 }); assert.equal(posts(a).at(-1).url, '/loopdeck/szene');
});

test('an SSE with wartend makes the cell blink, one with zelle lights it', async () => {
  await start();
  // stream.js hands the stream's events to playerEreignis; the test calls that entry point
  const m = await import('../public/loopdeck/view.js');
  m.playerEreignis('loopdeck', { track: 1, lauf: { ...lauf0(), wartend: { zelle: 3, ab_beat: 20 } } });
  assert.ok(zk(1, 3).classList.contains('wartet'));
  assert.ok(!zk(2, 3).classList.contains('wartet'));   // only that track
  m.playerEreignis('loopdeck', { track: 1, lauf: { ...lauf0(), zelle: 3, ab_beat: 20 } });
  assert.ok(zk(1, 3).classList.contains('spielt')); assert.ok(!zk(1, 3).classList.contains('wartet'));
  assert.equal(spurKnoten(1).querySelector('.tname').textContent, 'cell 3');
});

test('an orphaned track shows playing with no cell lit', async () => {
  const { m } = await start();
  m.playerEreignis('loopdeck', { track: 8, lauf: { ...lauf0(), zelle: 1, verwaist: true } });
  const s = spurKnoten(8);
  assert.ok(s.classList.contains('spielt')); assert.ok(s.classList.contains('verwaist'));
  assert.equal(s.querySelectorAll('.spielt').length, 0);
});

test('the play head follows the beat clock', async () => {
  const { m } = await start();
  m.playerEreignis('/uhr', { beat: 20, bpm: 120 });
  m.playerEreignis('loopdeck', { track: 1, lauf: { ...lauf0(), zelle: 1, ab_beat: 16 } });
  const kopf = view().querySelectorAll('.kopf-ph')[0];
  const t0 = performance.now();
  m.zeichnePositionen(t0);   // 4 beats into an 8 beat cell, up to the few ms since the event
  assert.equal(kopf.hidden, false);
  assert.ok(Math.abs(parseFloat(kopf.style.left) - 50) < 2, `head at ${kopf.style.left}`);
});

test('foot row: stop, mute and volume post their bodies', async () => {
  const { a } = await start();
  const s = spurKnoten(6);
  s.querySelector('.stopp').click(); await ruhe();
  assert.deepEqual(posts(a).at(-1), { url: '/loopdeck/stopp', methode: 'POST', koerper: { track: 6 } });
  s.querySelector('.ld-mute').click(); await ruhe();
  assert.deepEqual(posts(a).at(-1), { url: '/loopdeck/spur', methode: 'POST', koerper: { track: 6, mute: true } });
  assert.ok(s.querySelector('.ld-mute').classList.contains('an'));
  const f = s.querySelector('input.live-regler');
  f.value = '-6'; f.dispatch('input'); await ruhe();
  assert.deepEqual(posts(a).at(-1).koerper, { track: 6, fader_db: -6 });
  // COLOR is no longer in the foot (it lives in the STRIP row; its call is tested in seite_loopdeck_kanalzug)
  assert.equal(s.querySelector('.ld-fuss').querySelectorAll('.knopf').length, 0);
});

test('head: STOP ALL and the grid selector post for the whole player', async () => {
  const { a } = await start();
  view().querySelector('.ld-stopall').click(); await ruhe();
  assert.deepEqual(posts(a).at(-1), { url: '/loopdeck/stopp', methode: 'POST', koerper: {} });
  view().querySelectorAll('.ld-r')[3].click(); await ruhe();
  assert.deepEqual(posts(a).at(-1), { url: '/loopdeck/raster', methode: 'POST', koerper: { raster: 'takt' } });
  assert.ok(view().querySelectorAll('.ld-r')[3].classList.contains('an'));
});

test('a proj event reads the stand again', async () => {
  const { a, m } = await start();
  const vorher = a.anrufe.filter((c) => c.url === '/loopdeck/stand').length;
  m.playerEreignis('proj', { rev: 5 }); await ruhe();
  assert.equal(a.anrufe.filter((c) => c.url === '/loopdeck/stand').length, vorher + 1);
});

test('a view that is not shown is not read', async () => {
  const a = installiere({ html: HTML.replace('<section id="loop-player">', '<section id="loop-player" class="platz-aus">'),
    antworten: { 'GET /loopdeck/stand': { j: standVon(player()) } } });
  const m = await import('../public/loopdeck/view.js');
  m.zuruecksetzen(); m.zeigeLoopPlayer(); await ruhe();
  assert.equal(a.anrufe.filter((c) => c.url === '/loopdeck/stand').length, 0);
});

test('a refusal is shown, not swallowed', async () => {
  const { a } = await start(undefined, { 'POST /loopdeck/start': { code: 409, j: { ok: false, grund: 'zelle_leer', text: 'cell is empty' } } });
  zk(1, 1).click(); await ruhe();
  assert.match(document.querySelector('#meldung').textContent, /cell is empty/);
  assert.equal(document.querySelector('#meldung').className, 'fehler');
});

// ---- loop deck X1: a click in the waveform strip jumps to a slice ----
const streifen = (s = 1) => spurKnoten(s).querySelector('.jetzt');

test('a click in the strip posts sprung with the slice under the pointer (x = 0, w/8 - 1, w - 1)', async () => {
  const { a } = await start();
  const w = streifen().getBoundingClientRect().width;
  for (const [x, slice] of [[0, 1], [w / 8 - 1, 1], [w / 8, 2], [w - 1, 8]]) {
    streifen().dispatch('click', { clientX: x }); await ruhe();
    assert.deepEqual(posts(a).at(-1), { url: '/loopdeck/sprung', methode: 'POST', koerper: { track: 1, slice } }, `x ${x}`);
  }
});

test('a click in the strip of a one-shot cell posts nothing; a refusal shows its text', async () => {
  const p = player((n) => (n === 1 ? { zellen: [zelle(1, { art: 'einmal' }), null, null, null, null, null, null, null], lauf: { ...lauf0(), zelle: 1 } } : {}));
  const { a } = await start(standVon(p), { 'POST /loopdeck/sprung': { code: 409, j: { ok: false, grund: 'nichts_gespielt' } } });
  streifen().dispatch('click', { clientX: 10 }); await ruhe();
  assert.equal(posts(a).filter((c) => c.url === '/loopdeck/sprung').length, 0);
  streifen(2).dispatch('click', { clientX: 10 }); await ruhe();
  assert.equal(posts(a).filter((c) => c.url === '/loopdeck/sprung').length, 1);
  assert.match(document.querySelector('#meldung').textContent, /Nothing played on that track yet/);
});

test('a click at 40 % of the strip of a playing loop sends /loopdeck/sprung { slice: 4 } (through beiWelleKlick)', async () => {
  const { a } = await start(standVon(trk(1, { lauf: { ...lauf0(), zelle: 1, ab_beat: 16 } })));
  streifen().dispatch('click', { clientX: 40 }); await ruhe();
  assert.deepEqual(posts(a).at(-1), { url: '/loopdeck/sprung', methode: 'POST', koerper: { track: 1, slice: 4 } });
  assert.equal(streifen().querySelectorAll('.marke').length, 7);
});
