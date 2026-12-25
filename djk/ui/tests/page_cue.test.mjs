// CUE on the page (public/cue.js): the CUE key of a head latches preview mode, a click on a cell or pattern then asks POST /cue instead of starting,
// and the state of the one running CUE (event `cue`, GET /cue) marks the key and the cell. DOM stand-in and fake fetch, never touches a studio port.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';
import { PLAYER_HTML, ruhe, zelle, player, standVon, posts, zk } from './helpers/player_fixture.mjs';

const HTML = `<body><div id="meldung"></div>${PLAYER_HTML}</body>`;
const fixture = () => standVon(player(() => ({ zellen: [zelle(1), null, zelle(3), null, null, null, null, null] })));
const laeuft = (ziel, phase = 'playing') => ({ ziel, name: 'x', phase, bpm: 120, beats: 8 });
const echo = (koerper) => ({ j: { ok: true, cue: koerper.aus ? null : laeuft(koerper, 'waiting') } });

async function start(antworten = {}) {
  const a = installiere({ html: HTML, antworten: { 'GET /loopdeck/stand': () => ({ j: fixture() }), 'POST /cue': echo, ...antworten } });
  const cue = await import('../public/cue.js');
  const m = await import('../public/loopdeck/view.js');
  cue.cueZuruecksetzen(); m.zuruecksetzen(); m.zeigeLoopPlayer(); await ruhe();
  return { a, cue };
}
const taste = () => document.querySelector('[data-cue-taste="loop"]');
const cuePosts = (a) => posts(a).filter((c) => c.url === '/cue');

test('the CUE key of the loop player latches: aria-pressed and the an class follow, nothing is sent', async () => {
  const { a } = await start();
  assert.ok(taste(), 'the head has a CUE key');
  assert.equal(taste().getAttribute('aria-pressed'), 'false');
  taste().click();
  assert.equal(taste().getAttribute('aria-pressed'), 'true');
  assert.ok(taste().classList.contains('an'));
  taste().click();
  assert.equal(taste().getAttribute('aria-pressed'), 'false');
  assert.equal(posts(a).length, 0);
});

test('with CUE latched a click on a filled cell asks /cue and starts nothing; an empty cell is still selected', async () => {
  const { a } = await start();
  taste().click();
  zk(2, 3).querySelector('.go').click(); await ruhe();
  assert.deepEqual(cuePosts(a).map((c) => c.koerper), [{ loop: { track: 2, zelle: 3 } }]);
  assert.equal(posts(a).filter((c) => c.url === '/loopdeck/start').length, 0);
  zk(2, 2).click(); await ruhe();
  assert.ok(zk(2, 2).classList.contains('gewaehlt'));
  assert.equal(cuePosts(a).length, 1);
});

test('without the latch a click starts the cell as before', async () => {
  const { a } = await start();
  zk(2, 3).querySelector('.go').click(); await ruhe();
  assert.deepEqual(posts(a).map((c) => c.url), ['/loopdeck/start']);
});

test('the cued cell is marked by phase, the key blinks while it is computed, a second click stops it', async () => {
  const { a, cue } = await start();
  taste().click();
  cue.cueEreignis(laeuft({ loop: { track: 1, zelle: 1 } }, 'rendering'));
  assert.equal(zk(1, 1).getAttribute('data-cue'), 'rendering');
  assert.ok(taste().classList.contains('wartend'), 'the key blinks while the audio is computed');
  assert.equal(zk(1, 3).getAttribute('data-cue'), null);
  cue.cueEreignis(laeuft({ loop: { track: 1, zelle: 1 } }, 'waiting'));
  assert.equal(zk(1, 1).getAttribute('data-cue'), 'waiting');
  assert.ok(!taste().classList.contains('wartend'));
  cue.cueEreignis(laeuft({ loop: { track: 1, zelle: 1 } }, 'playing'));
  assert.equal(zk(1, 1).getAttribute('data-cue'), 'playing');
  zk(1, 1).querySelector('.go').click(); await ruhe();
  assert.deepEqual(cuePosts(a).at(-1).koerper, { aus: true });
  assert.equal(zk(1, 1).getAttribute('data-cue'), null);
});

// a second window, a reload or a CUE of the agent: without this the first click on the key only latched and a click on the orange cell started it on master
test('a CUE started elsewhere latches the CUE key of its area: one click on the key or on the cell stops it, nothing starts', async () => {
  const { a, cue } = await start();
  const an = () => [taste().classList.contains('an'), taste().getAttribute('aria-pressed')];
  cue.cueEreignis(laeuft({ loop: { track: 3, zelle: 3 } }));
  assert.deepEqual(an(), [true, 'true']);
  zk(3, 3).querySelector('.go').click(); await ruhe();
  assert.deepEqual(posts(a).map((c) => [c.url, c.koerper]), [['/cue', { aus: true }]]);
  assert.deepEqual(an(), [false, 'false'], 'the CUE is over: the key is as this page left it');
  cue.cueEreignis(laeuft({ loop: { track: 3, zelle: 3 } }));
  taste().click(); await ruhe();
  assert.deepEqual(posts(a).map((c) => c.koerper), [{ aus: true }, { aus: true }], 'one click on the key stops');
  assert.deepEqual(an(), [false, 'false']);
  zk(3, 3).querySelector('.go').click(); await ruhe();
  assert.equal(posts(a).at(-1).url, '/loopdeck/start', 'without a CUE a click starts again');
});

test('a CUE started elsewhere shows on its cell, and a redraw keeps the mark', async () => {
  const { cue } = await start();
  const { playerEreignis } = await import('../public/loopdeck/view.js');
  cue.cueEreignis(laeuft({ loop: { track: 3, zelle: 3 } }));
  assert.equal(zk(3, 3).getAttribute('data-cue'), 'playing');
  playerEreignis('loopdeck', { track: 3, lauf: { zelle: 1, verwaist: false, ab_beat: 16, versatz_beats: 0, wartend: null, zuletzt: null } });
  assert.equal(zk(3, 3).getAttribute('data-cue'), 'playing');
});

test('no headphones: the sentence of the server is shown and nothing is marked or started', async () => {
  const text = 'No headphone output: the cue of the mixer is not connected to any device. Nothing was started.';
  const { a } = await start({ 'POST /cue': () => ({ code: 409, j: { ok: false, grund: 'kein_kopfhoerer', text } }) });
  taste().click();
  zk(1, 1).querySelector('.go').click(); await ruhe();
  assert.equal(document.querySelector('#meldung').textContent, text);
  assert.equal(zk(1, 1).getAttribute('data-cue'), null);
  assert.equal(posts(a).filter((c) => c.url === '/loopdeck/start').length, 0);
});

test('turning the latch off stops the CUE of its own area only', async () => {
  const { a, cue } = await start();
  taste().click();
  cue.cueEreignis(laeuft({ seq: { platz: 1, spur_id: 'p1' } }));
  taste().click(); await ruhe();
  assert.equal(cuePosts(a).length, 0, 'the SEQ preview is not the loop player\'s');
  taste().click();
  cue.cueEreignis(laeuft({ loop: { track: 1, zelle: 1 } }));
  taste().click(); await ruhe();
  assert.deepEqual(cuePosts(a).map((c) => c.koerper), [{ aus: true }]);
});

test('after a reconnect the running CUE is read from the server', async () => {
  const { cue } = await start({ 'GET /cue': () => ({ j: { cue: laeuft({ loop: { track: 4, zelle: 1 } }) } }) });
  await cue.ladeCue();
  assert.equal(zk(4, 1).getAttribute('data-cue'), 'playing');
});

test('SEQ: with CUE latched a click on a pattern head previews it, its keys and lanes keep their function', async () => {
  const { a, cue } = await start();
  const feld = document.createElement('div');
  feld.innerHTML = '<div class="sq-folge" data-folge="p7"><div class="sq-folgenkopf"><input class="sq-folgenname"><button class="sq-stumm">M</button></div>'
    + '<div class="sq-zeile"><button class="sq-zelle"></button></div></div>';
  cue.bindeCueSeq(feld, 2);
  const taste2 = cue.cueTaste('seq:2');
  document.body.append(taste2, feld);
  feld.querySelector('.sq-folgenname').click(); await ruhe();
  assert.equal(cuePosts(a).length, 0, 'without the latch a click on the head asks for nothing');
  taste2.click();
  feld.querySelector('.sq-stumm').click(); feld.querySelector('.sq-zelle').click(); await ruhe();
  assert.equal(cuePosts(a).length, 0);
  feld.querySelector('.sq-folgenname').click(); await ruhe();
  assert.deepEqual(cuePosts(a).map((c) => c.koerper), [{ seq: { platz: 2, spur_id: 'p7' } }]);
});

test('machine pattern keys: a plain click on a filled key previews in CUE mode; shift, empty keys and the workbench do not', async () => {
  const { a, cue } = await start();
  const ctx = { platz: 3 };
  assert.equal(cue.cueMusterKlick({}, ctx, 4, 'voll', 2), false, 'without the latch the key starts as before');
  document.body.append(cue.cueTaste('maschine:3'));
  document.querySelector('[data-cue-taste="maschine:3"]').click();
  assert.equal(cue.cueMusterKlick({ shiftKey: true }, ctx, 4, 'voll', 2), false);
  assert.equal(cue.cueMusterKlick({}, ctx, 4, 'leer', 2), false);
  assert.equal(cue.cueMusterKlick({}, { platz: 3, keinCue: true }, 4, 'voll', 2), false);
  assert.equal(cue.cueMusterKlick({}, ctx, 4, 'spielt', 2), true);
  await ruhe();
  assert.deepEqual(cuePosts(a).map((c) => c.koerper), [{ maschine: { platz: 3, muster: 4, spur: 2 } }]);
});

test('pattern keys of the machines and SEQ pattern heads match their own preview only', async () => {
  const { cue } = await start();
  const knoten = (ziel) => { const k = document.createElement('button'); document.body.append(k); cue.cueMarke(k, ziel); return k; };
  const reihe = knoten({ maschine: { platz: 2, muster: 5 } });
  const einheit = knoten({ maschine: { platz: 2, muster: 5, spur: 1 } });
  const folge = knoten({ seq: { platz: 2, spur_id: 'p7' } });
  cue.cueEreignis(laeuft({ maschine: { platz: 2, muster: 5, spur: 1 } }));
  assert.deepEqual([reihe, einheit, folge].map((k) => k.getAttribute('data-cue')), [null, 'playing', null]);
  cue.cueEreignis(laeuft({ seq: { platz: 2, spur_id: 'p7' } }));
  assert.deepEqual([reihe, einheit, folge].map((k) => k.getAttribute('data-cue')), [null, null, 'playing']);
  const spaet = knoten({ seq: { platz: 2, spur_id: 'p7' } });
  assert.equal(spaet.getAttribute('data-cue'), 'playing', 'a node built later is marked at once');
  cue.cueEreignis(null);
  assert.equal(folge.getAttribute('data-cue'), null);
});
