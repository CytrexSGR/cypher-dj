// PRODUCTION: the comment flags in the marker strip (kommentar.js), tested with the DOM stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere, El } from './helpers/pages_mock.mjs';
import { bindeMarker } from '../public/production/marker_operation.js';
import { kommentarBeschriftung, KOMMENTAR_LIVE_TEXT } from '../public/production/kommentar.js';

const K = [{ id: 'k1', beat: 8, text: 'bass too loud', zeit: '2026-12-01T10:00:00.000Z', quelle: 'andreas' },
  { id: 'k2', beat: 32, text: 'nice break', zeit: '2026-12-01T10:01:00.000Z', quelle: 'andreas', erledigt: true }];
const projekt = (kommentare = K, extra = {}) => ({ tempo_bpm: 120, taktart: [4, 4], loop: { an: false, von_beat: 0, bis_beat: 16 }, rev: 1,
  spuren: [{ id: 's1', clips: [{ id: 'c1', start_beat: 0, laenge_beats: 64 }] }], ...(kommentare.length ? { kommentare } : {}), ...extra });

function baue(p = projekt()) {
  installiere();
  const leiste = new El('div'), neu = new El('button');
  const z = { aend: [], melde: [], springe: [] };
  const ctx = {
    st: { projekt: p, slug: 'p', ansicht: { beat0: 0, pxProBeat: 10 }, raster: 'beat', start: 0, sichtbar: true },
    $: (n) => ({ 'marker-leiste': leiste, 'marker-neu': neu })[n],
    melde: (t, f) => z.melde.push([t, f]),
    aendere: async (label, befehle) => { z.aend.push({ label, befehle }); return true; },
    springeZu: (beat, o) => z.springe.push([beat, o]), breite: () => 800, beimBild: [], beimProjekt: [],
  };
  bindeMarker(ctx);
  const bild = () => { for (const f of ctx.beimProjekt) f(ctx.st.projekt, false); for (const f of ctx.beimBild) f(0); };
  bild();
  const flaggen = () => leiste.querySelectorAll('[data-p="kommentar"]');
  return { ctx, leiste, z, bild, flaggen, flagge: (id) => flaggen().find((f) => f.dataset.id === id) };
}

test('flags: one button per comment at the pixel of its beat, text as content, a done comment is marked', () => {
  const b = baue();
  assert.deepEqual(b.flaggen().map((f) => [f.dataset.id, f.style.left]), [['k1', '80px'], ['k2', '320px']]);
  assert.equal(b.flagge('k1').textContent, 'bass too loud');
  assert.equal(b.flagge('k2').textContent, '✓ nice break');
  assert.equal(kommentarBeschriftung(K[0]), 'bass too loud');
  assert.equal(b.flagge('k2').style.opacity, '0.45');
});

test('a project without comments and the live container show no flags', () => {
  assert.equal(baue(projekt([])).flaggen().length, 0);
  assert.equal(baue(projekt(K, { live: true })).flaggen().length, 0);
});

test('Alt + click on the empty strip opens a field; Enter sends kommentar_setzen {beat, text} at the snapped beat', () => {
  const b = baue();
  b.leiste.dispatch('click', { altKey: true, offsetX: 123 });   // 12.3 beats, grid beat: 12
  const f = b.leiste.querySelector('input');
  assert.ok(f, 'a text field');
  f.value = '  hi-hats thin  ';
  f.dispatch('keydown', { key: 'Enter' });
  assert.deepEqual(b.z.aend.map((a) => a.befehle), [[{ befehl: 'kommentar_setzen', beat: 12, text: 'hi-hats thin' }]]);
  assert.equal(b.leiste.querySelector('input'), null);
});

test('a plain click on the strip, Escape and an empty text send nothing', () => {
  const b = baue();
  b.leiste.dispatch('click', { altKey: false, offsetX: 50 });
  assert.equal(b.leiste.querySelector('input'), null);
  b.leiste.dispatch('click', { altKey: true, offsetX: 50 });
  const f = b.leiste.querySelector('input');
  f.value = '   ';
  f.dispatch('keydown', { key: 'Enter' });
  assert.equal(b.z.aend.length, 0);
  assert.ok(b.leiste.querySelector('input'), 'stays open');
  f.dispatch('keydown', { key: 'Escape' });
  assert.equal(b.leiste.querySelector('input'), null);
  assert.equal(b.z.aend.length, 0);
});

test('Alt + click on the live container says so; click on a flag jumps; Enter toggles done; Delete deletes', () => {
  const l = baue(projekt([], { live: true }));
  l.leiste.dispatch('click', { altKey: true, offsetX: 50 });
  assert.deepEqual(l.z.melde, [[KOMMENTAR_LIVE_TEXT, true]]);
  const b = baue();
  b.flagge('k1').dispatch('click', { altKey: true });
  assert.deepEqual(b.z.springe, [[8, { exakt: true }]]);
  assert.equal(b.leiste.querySelector('input'), null, 'a click on a flag adds nothing');
  b.flagge('k1').dispatch('keydown', { key: 'Enter' });
  b.flagge('k2').dispatch('keydown', { key: 'Enter' });
  b.flagge('k1').dispatch('keydown', { key: 'Delete' });
  assert.deepEqual(b.z.aend.map((a) => a.befehle[0]), [{ befehl: 'kommentar_erledigt', id: 'k1', erledigt: true },
    { befehl: 'kommentar_erledigt', id: 'k2', erledigt: false }, { befehl: 'kommentar_loeschen', id: 'k1' }]);
});

test('a changed list is drawn again, a removed comment loses its flag', () => {
  const b = baue();
  b.ctx.st.projekt = projekt([K[1]]);
  b.bild();
  assert.deepEqual(b.flaggen().map((f) => f.dataset.id), ['k2']);
});
