// Audit DJ-2: Delete / Backspace must clear a loop player cell only while the person sees the selection: not from another view, not under the pop-up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';
import { PLAYER_HTML, ruhe, zelle, leereZellen, lauf0, player, standVon, posts, view, zk } from './helpers/player_fixture.mjs';

const stand = standVon(player(() => ({ zellen: leereZellen().map((_, i) => (i === 0 ? zelle(1) : null)), lauf: lauf0() })));
const a = installiere({ html: '<body><div id="meldung"></div>' + PLAYER_HTML + '</body>',
  antworten: { 'GET /loopdeck/stand': () => ({ j: stand }), 'POST /loopdeck/zelle': { j: { ok: true } } } });
const m = await import('../public/loopdeck/view.js');
m.zuruecksetzen(); m.zeigeLoopPlayer(); await ruhe();
zk(1, 1).querySelector('.nm').click(); await ruhe();

const taste = async () => {
  const r = m.loescheTaste({ key: 'Delete', target: { tagName: 'BODY' }, preventDefault() {} });
  await ruhe();
  return r;
};

test('the view is hidden by an attribute: Delete does nothing', async () => {
  view().parent.hidden = true;
  assert.equal(await taste(), false);
  view().parent.hidden = false;
  assert.deepEqual(posts(a), []);
});

test('the view is hidden by CSS (another view of the page): Delete does nothing', async () => {
  view().offsetParent = null;
  assert.equal(await taste(), false);
  delete view().offsetParent;
  assert.deepEqual(posts(a), []);
});

test('the large pop-up is open: Delete does not clear the selection under it', async () => {
  const pop = document.createElement('div'); pop.className = 'ldg-overlay';
  document.body.append(pop);
  assert.equal(await taste(), false);
  pop.remove();
  assert.deepEqual(posts(a), []);
});

for (const klasse of ['ma-overlay', 'b-dialog-huelle', 'hb-huelle', 'w-frage-huelle']) {
  test(`another pop-up or dialog (.${klasse}) lies over the page: Delete does not clear the selection under it`, async () => {
    const pop = document.createElement('div'); pop.className = klasse;
    document.body.append(pop);
    const r = await taste();
    pop.remove();
    assert.equal(r, false);
    assert.deepEqual(posts(a), []);
  });
}

test('control: with the player in view Delete clears the selected cell', async () => {
  assert.equal(await taste(), true);
  assert.deepEqual(posts(a).map((p) => p.koerper), [{ track: 1, zelle: 1, leeren: true }]);
});
