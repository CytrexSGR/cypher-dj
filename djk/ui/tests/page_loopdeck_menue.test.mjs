// Loop deck cell menu and library buttons (loop deck P3), with the DOM stand-in and a fake fetch. Never touches a studio port.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

import { PLAYER_HTML, ruhe, zelle, player, standVon, posts, view, zk } from './helpers/player_fixture.mjs';

const HTML = `<body><div id="meldung"></div>${PLAYER_HTML}</body>`;
const fixture = () => standVon(player(() => ({ zellen: [zelle(1, { gain_db: -3 }), null, zelle(3, { art: 'einmal', gain_db: -3 }), null, null, null, null, null] })));

async function start(extra = {}) {
  const a = installiere({ html: HTML, antworten: { 'GET /loopdeck/stand': () => ({ j: fixture() }), ...extra } });
  const m = await import('../public/loopdeck/view.js');
  m.zuruecksetzen(); m.zeigeLoopPlayer(); await ruhe();
  return { a, m };
}
const menue = () => view().querySelector('.ld-zellmenue');
const eintrag = (art) => menue().querySelector(`[data-eintrag="${art}"]`);

test('right click on a filled cell opens the menu with its values; an empty cell has none', async () => {
  const { a } = await start();
  assert.equal(menue().hidden, true);
  zk(1, 2).dispatch('contextmenu'); await ruhe();
  assert.equal(menue().hidden, true);
  zk(2, 1).dispatch('contextmenu'); await ruhe();
  assert.equal(menue().hidden, false);
  assert.equal(menue().querySelector('.ld-mtitel').textContent, 'cell 1');
  assert.equal(eintrag('name').querySelector('input').value, 'cell 1');
  assert.equal(eintrag('gain').querySelector('input').value, '-3');
  assert.equal(eintrag('beats').querySelector('input').value, '8');
  assert.equal(menue().querySelectorAll('.ld-farbe').length, 16);
  assert.ok(menue().querySelector('.ld-farbe[data-farbe="1"]').classList.contains('an'));
  assert.equal(posts(a).length, 0);   // opening sends nothing
});

test('the handle opens the menu, only on filled cells', async () => {
  await start();
  assert.equal(zk(1, 1).querySelector('.griff').hidden, false);
  assert.equal(zk(1, 2).querySelector('.griff').hidden, true);
  zk(1, 1).querySelector('.griff').click(); await ruhe();
  assert.equal(menue().hidden, false);
});

test('every entry posts /loopdeck/zelle with track, cell and its field', async () => {
  const { a } = await start();
  const sende = async (oeffnen, tue, erwartet) => {
    oeffnen(); await ruhe();
    tue(); await ruhe();
    assert.deepEqual(posts(a).at(-1), { url: '/loopdeck/zelle', methode: 'POST', koerper: erwartet });
    assert.equal(menue().hidden, true);   // the menu closes after an entry
  };
  const auf = () => zk(2, 1).dispatch('contextmenu');
  await sende(auf, () => { const f = eintrag('name').querySelector('input'); f.value = ' kick '; f.dispatch('change'); }, { track: 2, zelle: 1, name: 'kick' });
  await sende(auf, () => menue().querySelector('.ld-farbe[data-farbe="11"]').click(), { track: 2, zelle: 1, farbe: 11 });
  await sende(auf, () => eintrag('art').querySelector('[data-art="einmal"]').click(), { track: 2, zelle: 1, art: 'einmal' });
  await sende(auf, () => { const f = eintrag('gain').querySelector('input'); f.value = '-4,5'; f.dispatch('change'); }, { track: 2, zelle: 1, gain_db: -4.5 });
  await sende(auf, () => { const f = eintrag('beats').querySelector('input'); f.value = '16'; f.dispatch('change'); }, { track: 2, zelle: 1, beats: 16 });
});

test('Clear sends leeren: true', async () => {
  const { a } = await start();
  zk(4, 3).dispatch('contextmenu'); await ruhe();
  eintrag('leeren').click(); await ruhe();
  assert.deepEqual(posts(a).at(-1), { url: '/loopdeck/zelle', methode: 'POST', koerper: { track: 4, zelle: 3, leeren: true } });
});

test('the length field is hidden for a one-shot; bad numbers send nothing', async () => {
  const { a } = await start();
  zk(1, 3).dispatch('contextmenu'); await ruhe();   // cell 3 is a one-shot
  assert.equal(eintrag('beats').hidden, true);
  const g = eintrag('gain').querySelector('input'); g.value = 'abc'; g.dispatch('change'); await ruhe();
  assert.equal(posts(a).length, 0);
  assert.equal(menue().hidden, false);
});

test('a refusal shows its reason in the message line and keeps the menu closed', async () => {
  const { a } = await start({ 'POST /loopdeck/zelle': { code: 409, j: { ok: false, grund: 'ki_gestoppt', text: 'Cypher is stopped' } } });
  zk(1, 1).dispatch('contextmenu'); await ruhe();
  eintrag('leeren').click(); await ruhe();
  assert.match(document.querySelector('#meldung').textContent, /Cypher is stopped/);
  assert.equal(document.querySelector('#meldung').className, 'fehler');
  assert.equal(posts(a).length, 1);
});

test('a successful change reads the stand again', async () => {
  const { a } = await start();
  const vorher = a.anrufe.filter((c) => c.url === '/loopdeck/stand').length;
  zk(1, 1).dispatch('contextmenu'); await ruhe();
  eintrag('leeren').click(); await ruhe();
  assert.equal(a.anrufe.filter((c) => c.url === '/loopdeck/stand').length, vorher + 1);
});

test('exportZiel: the selected cell, else none (the server takes the first empty cell)', async () => {
  const { m } = await start();
  assert.deepEqual(m.exportZiel(), { track: null, zelle: null });
  zk(7, 4).click(); await ruhe();
  assert.deepEqual(m.exportZiel(), { track: 7, zelle: 4 });
  zk(1, 2).click(); await ruhe();
  assert.deepEqual(m.exportZiel(), { track: 1, zelle: 2 });
});

test('library load: with a selected target it sends the target, without none', async () => {
  const { a, m } = await start({ 'POST /loopdeck/laden': { j: { ok: true, track: 7, zelle: 4, zelle_id: 'x' } } });
  zk(7, 4).click(); await ruhe();
  assert.equal(await m.ladeInPlayer({ sha: 'abc' }), true);
  assert.deepEqual(posts(a).at(-1), { url: '/loopdeck/laden', methode: 'POST', koerper: { track: 7, zelle: 4, quelle: { sha: 'abc' } } });
  assert.equal(m.zielWahl(), null);   // the selection is used up
  await m.ladeInPlayer({ sha: 'def' });
  assert.deepEqual(posts(a).at(-1).koerper, { quelle: { sha: 'def' } });
});

test('library load refused with 409 shows the reason and keeps the selection', async () => {
  const { m } = await start({ 'POST /loopdeck/laden': { code: 409, j: { ok: false, grund: 'deck_voll', text: 'no empty cell in the loop player' } } });
  zk(1, 2).click(); await ruhe();
  assert.equal(await m.ladeInPlayer({ sha: 'abc' }), false);
  assert.match(document.querySelector('#meldung').textContent, /no empty cell in the loop player/);
  assert.deepEqual(m.zielWahl(), { track: 1, zelle: 2 });
});
