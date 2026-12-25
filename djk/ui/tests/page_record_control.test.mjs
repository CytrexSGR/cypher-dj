// The record control of the channel strips of the places, the loop player and the master (public/record_control.js, plan L-P4 / R-P6), with the DOM
// stand-in and a fake fetch. The markup is cut from the real index.html; no studio port is touched. It replaces the export row "->L 1 2 3 4"; every
// behaviour of that row has a test here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installiere } from './helpers/pages_mock.mjs';
import { PLAYER_HTML, ruhe, player, standVon } from './helpers/player_fixture.mjs';
import { pultContainerPfad } from '../public/pult.js';
import { loopRecErlaubt } from '../project/taktart_live.ts';

const index = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const vorlage = /<template id="zug-vorlage">[\s\S]*?<\/template>/.exec(index)[0];
const masterRec = /<div class="recctl masterexport" data-rec="master"><\/div>/.exec(index)[0];
const HTML = `<body><div id="meldung"></div>${vorlage}${pultContainerPfad.map((z) => `<div class="zug" data-kanalzug="${z}"></div>`).join('')}<div class="zug" data-kanalzug="erz/1"></div>
<div class="mitte">${masterRec}</div>${PLAYER_HTML}</body>`;
let id = 100;
const auftrag = (o) => ({ id: ++id, quelle: 'container/2', track: 2, beats: 4, name: 'k', zustand: 'wartet', ...o });
const posts = (a, url = '/loopdeck/mitschnitt') => a.anrufe.filter((c) => c.methode === 'POST' && c.url === url);

async function start({ liste = { auftraege: [], belegt: false }, post = () => ({ j: { ok: true, auftrag: { id: 1, zustand: 'wartet' } } }), ende = { j: { ok: true } }, vorher = () => {} } = {}) {
  const a = installiere({ html: HTML, antworten: {
    'GET /loopdeck/stand': () => ({ j: standVon(player()) }),
    'GET /loopdeck/mitschnitt': () => ({ j: liste }), 'POST /loopdeck/mitschnitt': post, 'POST /loopdeck/mitschnitt_ende': ende } });
  vorher();
  const horcher = [];
  globalThis.addEventListener = (art, f) => { if (art === 'djk:ereignis') horcher.push(f); };
  const ld = await import('../public/loopdeck/view.js');
  const dk = await import('../public/deck_view.js');
  const rc = await import('../public/record_control.js');
  const lr = await import('../public/loop_rec_view.js');
  const tl = await import('../public/bar_live.js');
  ld.zuruecksetzen(); rc.reset(); tl.setzeProTakt(4); lr.setzeLetzterBeat(null);
  for (const z of pultContainerPfad) dk.baueZug(zug(z), z);
  dk.baueZug(zug('erz/1'), 'erz/1');
  ld.zeigeLoopPlayer(); await ruhe();
  rc.buildRecordControls(); await ruhe();
  const sende = (art, f) => horcher.forEach((h) => h({ detail: { a: art, f } }));
  return { a, ld, rc, lr, tl, sende };
}
const zug = (z) => document.querySelector(`.zug[data-kanalzug="${z}"]`);
const ctl = (z) => (z === 'master' ? document.querySelector('[data-rec="master"]') : zug(z).querySelector('[data-rec]'));
const key = (z) => ctl(z).querySelector('.rec-key');
const ziel = (z) => ctl(z).querySelector('.rec-target');
const tap = (z, t) => ctl(z).querySelector(`[data-rec-tap="${t}"]`);
const status = (z) => ctl(z).querySelector('.rec-status').textContent;
const menue = () => document.body.querySelector('.rec-menu');
const waehle = async (z, n) => { ziel(z).click(); menue().querySelector(`[data-rec-track="${n}"]`).click(); await ruhe(); };

test('every strip of the places, the loop player and the master carries REC, the target key and PRE / POST; a Strudel strip does not', async () => {
  await start();
  for (const z of [...pultContainerPfad, 'master']) {
    assert.equal(key(z).textContent, '● REC', z);
    assert.ok(ziel(z), z);
    assert.ok(tap(z, 'vor_fader') && tap(z, 'hinter_fader'), z);
    assert.ok([key(z), ziel(z), tap(z, 'vor_fader')].every((b) => b.classList.contains('tb') && b.classList.contains('tb-klein')), `${z}: master keys`);
    assert.equal(ctl(z).dataset.state, 'idle');
    assert.equal(status(z), '');
  }
  assert.equal(ctl('erz/1').children.length, 0, 'only container strips and the master are wired');
  assert.equal(document.querySelectorAll('[data-kx-spur]').length, 0, 'the old row is gone');
});

test('default target: the number of the place (A 1 to H 8), the loop player and the master the last track; default tap PRE on places, POST on the master', async () => {
  await start();
  assert.deepEqual(pultContainerPfad.map((z) => ziel(z).textContent), ['→L1', '→L2', '→L3', '→L4', '→L5', '→L6', '→L7', '→L8', '→L8']);
  assert.equal(ziel('master').textContent, '→L8');
  for (const z of pultContainerPfad) assert.ok(tap(z, 'vor_fader').classList.contains('an') && !tap(z, 'hinter_fader').classList.contains('an'), z);
  assert.ok(tap('master', 'hinter_fader').classList.contains('an'));
  assert.equal(tap('master', 'vor_fader').disabled, true, 'the master is recorded behind the limiter only');
});

test('a press posts the container of the strip with its target track, the chosen length and tap; the master posts master', async () => {
  const { a } = await start();
  key('deck/2').click(); await ruhe();
  assert.deepEqual(posts(a).at(-1).koerper, { track: 2, quelle: 'container/2', beats: 4, abgriff: 'vor_fader' });
  await waehle('deck/2', 7);
  tap('deck/2', 'hinter_fader').click();
  document.querySelector('[data-rec-bars="4"]').click();
  key('deck/2').click(); await ruhe();
  assert.deepEqual(posts(a).at(-1).koerper, { track: 7, quelle: 'container/2', beats: 16, abgriff: 'hinter_fader' });
  key('master').click(); await ruhe();
  assert.deepEqual(posts(a).at(-1).koerper, { track: 8, quelle: 'master', beats: 16, abgriff: 'hinter_fader' });
  key(pultContainerPfad.at(-1)).click(); await ruhe();
  assert.equal(posts(a).at(-1).koerper.quelle, `container/${pultContainerPfad.length}`);
  document.querySelector('[data-rec-bars="open"]').click();
  key('pad/1').click(); await ruhe();
  assert.deepEqual(posts(a).at(-1).koerper, { track: 3, quelle: 'container/3', beats: 0, abgriff: 'vor_fader' });
});

test('the lengths 1 2 4 8 16 and OPEN sit in the head of the player view, one choice for all strips', async () => {
  await start();
  const laengen = () => [...document.querySelectorAll('.loopdeck [data-rec-bars]')];
  assert.deepEqual(laengen().map((b) => b.textContent), ['1', '2', '4', '8', '16', 'OPEN']);
  assert.ok(laengen()[0].classList.contains('an'));
  laengen()[2].click();
  assert.deepEqual(laengen().filter((b) => b.classList.contains('an')).map((b) => b.textContent), ['4']);
});

test('the lengths follow the meter and are all ones the server takes', async () => {
  const { rc, tl } = await start();
  const beats = () => [...document.querySelectorAll('.loopdeck [data-rec-bars]')].map((b) => Number(b.dataset.recBeats));
  assert.deepEqual(beats(), [4, 8, 16, 32, 64, 0]);
  for (const n of [2, 3, 4, 5, 6, 7]) {
    tl.setzeProTakt(n); rc.drawRecordLengths();
    for (const b of beats().filter((x) => x > 0)) assert.ok(loopRecErlaubt(n).includes(b), `${b} beats at ${n}`);
    assert.ok(beats().includes(n), `one bar at ${n}`);
  }
  tl.setzeProTakt(4);
});

test('the target key opens a menu of the eight tracks; the choice is remembered per strip in this browser', async () => {
  const { rc } = await start();
  ziel('deck/1').click();
  assert.deepEqual([...menue().querySelectorAll('[data-rec-track]')].map((b) => b.textContent), ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8']);
  assert.ok(menue().querySelector('[data-rec-track="1"]').classList.contains('an'));
  menue().querySelector('[data-rec-track="6"]').click();
  assert.equal(menue(), null, 'the menu closes');
  assert.equal(ziel('deck/1').textContent, '→L6');
  assert.equal(ziel('deck/2').textContent, '→L2', 'only that strip');
  assert.equal(globalThis.localStorage.getItem('rec.target.container/1'), '6');
  assert.equal(rc.targetOf('container/1'), 6);
  ziel('deck/1').click(); ziel('deck/1').click();
  assert.equal(menue(), null, 'the key again closes the menu');
});

test('the stored target and tap come back; blocked storage gives the defaults and nothing throws', async () => {
  await start({ vorher: () => { globalThis.localStorage.setItem('rec.target.container/2', '5'); globalThis.localStorage.setItem('rec.tap.container/2', 'hinter_fader'); } });
  assert.equal(ziel('deck/2').textContent, '→L5');
  assert.ok(tap('deck/2', 'hinter_fader').classList.contains('an'));
  await start({ vorher: () => { globalThis.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } }; } });
  await waehle('deck/2', 4);
  assert.equal(ziel('deck/2').textContent, '→L4');
});

test('state waiting: WAIT n before the start, WAIT while queued', async () => {
  const { lr, rc, sende } = await start();
  lr.setzeLetzterBeat(100);
  rc.showRecordOrders({ auftraege: [auftrag({ quelle: 'container/2', beats: 8, zustand: 'laeuft', ab_beat: 104 }), auftrag({ quelle: 'master', track: 8, zustand: 'wartet' })], belegt: false });
  assert.equal(key('deck/2').textContent, 'WAIT 4');
  assert.equal(ctl('deck/2').dataset.state, 'waiting');
  assert.equal(key('master').textContent, 'WAIT');
  assert.equal(ctl('master').dataset.state, 'waiting');
  sende('/uhr', { beat: 103 }); assert.equal(key('deck/2').textContent, 'WAIT 1');
});

test('the track of the loop player that a recording runs into says so, and stops saying it when the order ended', async () => {
  const { rc } = await start();
  const tracks = () => document.querySelectorAll('.loopdeck[data-player] .ld-spur').map((s) => !!s.dataset.nimmtAuf);
  rc.showRecordOrders({ auftraege: [auftrag({ quelle: 'container/3', track: 5, zustand: 'laeuft', ab_beat: 0 }), auftrag({ quelle: 'master', track: 8, zustand: 'wartet' })], belegt: false });
  assert.deepEqual(tracks(), [false, false, false, false, true, false, false, true]);
  rc.showRecordOrders({ auftraege: [auftrag({ quelle: 'container/3', track: 5, zustand: 'fertig', zelle: 1 })], belegt: false });
  assert.deepEqual(tracks(), [false, false, false, false, false, false, false, false]);
});

test('state recording: the strip shows "2 / 4 BARS"; another target than the key is named', async () => {
  const { lr, rc, sende } = await start();
  lr.setzeLetzterBeat(100);
  rc.showRecordOrders({ auftraege: [auftrag({ quelle: 'container/2', beats: 16, zustand: 'laeuft', ab_beat: 100 })], belegt: false });
  assert.equal(ctl('deck/2').dataset.state, 'recording');
  assert.equal(status('deck/2'), '1 / 4 BARS');
  sende('/uhr', { beat: 105 }); assert.equal(status('deck/2'), '2 / 4 BARS');
  sende('/uhr', { beat: 130 }); assert.equal(status('deck/2'), '4 / 4 BARS');
  rc.showRecordOrders({ auftraege: [auftrag({ quelle: 'container/2', track: 5, beats: 16, zustand: 'laeuft', ab_beat: 100 })], belegt: false });
  assert.match(status('deck/2'), /^L5 · /);
});

test('state open: the bars count up and a second press ends the recording on the bar line', async () => {
  const { a, lr, rc } = await start();
  lr.setzeLetzterBeat(110);
  const o = auftrag({ quelle: 'container/2', beats: 0, zustand: 'laeuft', ab_beat: 100 });
  rc.showRecordOrders({ auftraege: [o], belegt: false });
  assert.equal(ctl('deck/2').dataset.state, 'open');
  assert.equal(key('deck/2').textContent, '■ END');
  assert.equal(status('deck/2'), '3 BARS · OPEN');
  key('deck/2').click(); await ruhe();
  assert.deepEqual(posts(a, '/loopdeck/mitschnitt_ende').at(-1).koerper, { id: o.id });
  assert.equal(posts(a).length, 0);
});

test('state done shows a tick and where it landed, state refused FAILED with the reason; both go back after 4 s', async (t) => {
  const { rc } = await start();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  rc.showRecordOrders({ auftraege: [auftrag({ quelle: 'container/1', track: 1, zustand: 'fertig', zelle: 2 }), auftrag({ quelle: 'container/2', zustand: 'gescheitert', grund: 'neustart' })], belegt: false });
  assert.equal(ctl('deck/1').dataset.state, 'done');
  assert.equal(key('deck/1').textContent, '✓');
  assert.equal(status('deck/1'), 'L1 · row 2');
  assert.equal(ctl('deck/2').dataset.state, 'refused');
  assert.equal(key('deck/2').textContent, 'FAILED');
  assert.equal(key('deck/2').title, 'neustart');
  t.mock.timers.tick(3900);
  assert.equal(key('deck/2').textContent, 'FAILED');
  t.mock.timers.tick(200);
  assert.equal(key('deck/1').textContent, '● REC');
  assert.equal(key('deck/2').textContent, '● REC');
  assert.equal(status('deck/2'), '');
  t.mock.timers.reset();
});

test('a full track is refused before the recording starts, with a text on the strip and the message line', async () => {
  const { a } = await start({ post: () => ({ code: 409, j: { ok: false, grund: 'deck_voll', text: 'x' } }) });
  key('pad/2').click(); await ruhe();
  assert.equal(posts(a).length, 1);
  assert.equal(document.querySelector('#meldung').textContent, 'Track 4 of the loop player is full');
  assert.equal(ctl('pad/2').dataset.state, 'refused');
  assert.equal(status('pad/2'), 'L4 is full');
});

test('while another recording runs the other keys are busy and stay clickable; eight strips can record at once', async () => {
  const { a, rc } = await start();
  rc.showRecordOrders({ auftraege: [], belegt: true });
  for (const z of pultContainerPfad) { assert.ok(key(z).classList.contains('belegt')); assert.equal(key(z).title, 'Recorder busy: this press waits its turn'); }
  key('deck/1').click(); await ruhe();
  assert.equal(posts(a).length, 1, 'a busy key still posts');
  rc.showRecordOrders({ auftraege: pultContainerPfad.slice(0, 8).map((_z, i) => auftrag({ quelle: `container/${i + 1}`, track: i + 1, zustand: 'laeuft', ab_beat: 0 })), belegt: false });
  for (const z of pultContainerPfad.slice(0, 8)) assert.ok(['recording', 'waiting'].includes(ctl(z).dataset.state), z);
  assert.ok(!key(pultContainerPfad[0]).classList.contains('belegt'));
});

test('after a server restart the list is read again: no WAIT is left hanging', async () => {
  const { a, rc, lr, sende } = await start();
  lr.setzeLetzterBeat(10);
  rc.showRecordOrders({ auftraege: [auftrag({ quelle: 'container/1', track: 1, zustand: 'laeuft', ab_beat: 120 })], belegt: false });
  assert.equal(key('deck/1').textContent, 'WAIT 110');
  const gets = () => a.anrufe.filter((c) => c.url === '/loopdeck/mitschnitt' && c.methode === 'GET').length;
  const vorher = gets();
  sende('/uhr', { beat: 10 }); await ruhe();   // the start is further away than any wait can be: the list is asked for again (the server answers empty)
  assert.equal(gets(), vorher + 1);
  assert.equal(key('deck/1').textContent, '● REC');
  rc.showRecordOrders({ auftraege: [auftrag({ quelle: 'container/1', track: 2, zustand: 'laeuft', ab_beat: 120 })], belegt: false });
  const g2 = gets();
  sende('kern', { zustand: 'verbunden' }); await ruhe();   // the kern announces itself again
  assert.equal(gets(), g2 + 1);
  assert.equal(key('deck/1').textContent, '● REC');
});

test('the control is a labs feature: the table names [data-rec]; no style hides it', async () => {
  const { LAB_ZEILEN } = await import('../public/lab_marken_table.js');
  const z = LAB_ZEILEN.find((x) => x.zeile === 'Record a mixer channel or the master into a loop player track');
  assert.deepEqual(z?.seite, ['[data-rec]']);
});

test('after a restart of the page server the order ids start at 1 again: the new recordings are still reported', async () => {
  const { rc } = await start();
  rc.showRecordOrders({ auftraege: [auftrag({ id: 1, name: 'loop 120000 1', quelle: 'container/1', track: 1, zustand: 'fertig', zelle: 1 })], belegt: false });
  assert.equal(ctl('deck/1').dataset.state, 'done');
  rc.showRecordOrders({ auftraege: [auftrag({ id: 1, name: 'loop 130000 1', quelle: 'container/2', zustand: 'gescheitert', grund: 'neustart' })], belegt: false });
  assert.equal(ctl('deck/2').dataset.state, 'refused', 'the reused id is a new order');
});
