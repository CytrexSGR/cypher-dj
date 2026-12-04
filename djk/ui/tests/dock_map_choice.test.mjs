// A click on a track card (host.wahl.setze -> ctx.waehleSpur in PRODUCTION) must not collapse a multi selection of tracks made for Ctrl+G.
import test from 'node:test';
import assert from 'node:assert/strict';
import { element } from './support/dom_mock.mjs';
import { karteKlickAendert, bindeSpuren } from '../public/production/track_heads.js';
import { vornKlick } from '../public/dock/karten.js';
import { fokus } from '../public/controller_fokus.js';

test('karteKlickAendert: only a track that is not in the selection changes it', () => {
  assert.equal(karteKlickAendert(new Set(), 's1'), true);
  assert.equal(karteKlickAendert(new Set(['s1']), 's1'), false, 'the only selected track: nothing to do');
  assert.equal(karteKlickAendert(new Set(['s1', 's2']), 's2'), false, 'a member of a multi selection');
  assert.equal(karteKlickAendert(new Set(['s1', 's2']), 's3'), true, 'a track outside the selection takes it over');
});

test('ctx.waehleSpur keeps a multi selection on a click on one of its cards and replaces it on a click on another card', () => {
  globalThis.document = { createElement: (t) => Object.assign(element(t), { style: { setProperty() {} }, value: '', querySelector: () => Object.assign(element(), { style: { setProperty() {} }, value: '' }), querySelectorAll: () => [] }) };
  try {
    const els = { koepfe: Object.assign(element(), { children: [], insertBefore(el) { this.children.push(el); } }) }; const $ = (k) => (els[k] ??= element());
    const ctx = { st: {}, $, aendere() {}, aendereAus() {}, beimProjekt: [], beimBild: [], beimEreignis: [], beiWahl: [] };
    bindeSpuren(ctx);
    ctx.st.spurWahl.add('s1'); ctx.st.spurWahl.add('s2');
    ctx.waehleSpur('s2');
    assert.deepEqual([...ctx.st.spurWahl].sort(), ['s1', 's2'], 'a click on a member leaves the selection');
    ctx.waehleSpur('s3');
    assert.deepEqual([...ctx.st.spurWahl], ['s3'], 'a click on another card selects only that track');
  } finally { delete globalThis.document; }
});

// Dock stage 3 task 11: a free spot of a group, return or master card puts it in front of the controller (PRODUCTION: the switch stufenFokus).
function klickKarte(art, id, schalter, ziel) {
  const gesendet = [];
  fokus.vomServer(null);
  fokus.verbinde(async (d) => { gesendet.push(d); return { status: 200 }; });
  let h = null;
  const e = { addEventListener: (_t, f) => { h = f; } };
  const werk = { host: { schalter, ansicht: 'production' }, vorn: null, setzeVorn() {} };
  vornKlick(werk, e, id, art);
  h({ target: { closest: (sel) => (ziel === 'knopf' && /button/.test(sel) ? {} : null) } });
  return { werk, gesendet };
}

test('vornKlick: a click on a free spot of a return card sends { ziel: "ret:<id>" }, a click on its knob nothing', async () => {
  const frei = klickKarte('ret', 'r1', { mischer: true, stufenFokus: true }, null);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(frei.gesendet, [{ ziel: 'ret:r1' }]);
  assert.equal(frei.werk.vorn, 'r1');
  const knopf = klickKarte('ret', 'r1', { mischer: true, stufenFokus: true }, 'knopf');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(knopf.gesendet, []);
});

test('vornKlick: group and master report too; without the switch nothing is sent (dock state still moves)', async () => {
  const g = klickKarte('grp', 'g1', { mischer: true, stufenFokus: true }, null);
  await new Promise((r) => setImmediate(r));   // the shared sender is reconnected by every klickKarte: let each send go out first
  const m = klickKarte('master', 'master', { mischer: true, stufenFokus: true }, null);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(g.gesendet, [{ ziel: 'grp:g1' }]);
  assert.deepEqual(m.gesendet, [{ ziel: 'master' }]);
  const aus = klickKarte('ret', 'r1', { mischer: true }, null);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(aus.gesendet, []);
  assert.equal(aus.werk.vorn, 'r1');
});

test('window focus: after a click on a strip card the controller stays on that strip (source dock-streifen), not on the selected track', async () => {
  const gesendet = [];
  fokus.vomServer(null);
  fokus.verbinde(async (d) => { gesendet.push(d); return { status: 200 }; });
  fokus.registriere('production', () => ({ spur_id: 's9' }));
  let h = null;
  const werk = { host: { schalter: { mischer: true, stufenFokus: true }, ansicht: 'production' }, vorn: null, setzeVorn() {} };
  vornKlick(werk, { addEventListener: (_t, f) => { h = f; } }, 'r2', 'ret');
  h({ target: { closest: () => null } });
  await new Promise((r) => setImmediate(r));
  gesendet.length = 0;
  fokus.erneut();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(gesendet, [{ ziel: 'ret:r2' }]);
  werk.modell = { effekte: [] };   // the card is gone: the next source answers
  fokus.erneut();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(gesendet.at(-1), { spur_id: 's9' });
});
