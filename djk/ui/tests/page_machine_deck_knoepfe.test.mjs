// Live knob row of a machine place (deck_knoepfe.js): RAWLINE / LOWLINE knobs, the TAKT-16 master strip, hidden rows. Real page on the DOM stand-in;
// fake fetch, no studio port. Elements are compared with `a === b`, never with assert.equal.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';
import { RAWLINE_GRAPH } from '../project/model_types.ts';
import { neuesProjekt } from '../project/model.ts';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const warte = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const naehe = (a, b, text) => assert.ok(Math.abs(a - b) < 1e-6, `${text ?? ''} ${a} vs ${b}`);
let D, baue, stand, lives, aenderungen, reihe, proj;
const alle = (s) => reihe.knoten.querySelectorAll(s);
const posts = (url) => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === url);

const panel = { panel: { controls: [] }, regler: {} };
function neu(typ, extra = {}) {
  reihe?.schliesse();
  proj = { spuren: [{ id: 's1', nr: 1, ausgang: { art: 'gruppe', id: 'g1' }, mzellen: Array(16).fill(null), geraet: { art: 'intern', name: 'bk', graph: RAWLINE_GRAPH } }] };
  stand = { gruppe_id: 'g1', typ, raster: 'takt', lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: 0 },
    spuren: [{ spur_id: 's1', name: 'M1.1', zellen: [], werte: {} }], kanal: { 1: {}, master: { fader_db: 0, pan: 0, mute: false } }, ...extra };
  lives = []; aenderungen = 0; attrappe.anrufe.length = 0;
  const slot = new attrappe.body.constructor('div');
  reihe = baue(slot, { platz: 1, sende: async (u, k) => { attrappe.anrufe.push({ methode: 'POST', url: u, koerper: k }); return { ok: true }; },
    live: (p, s, key, w) => lives.push([p, s, key, w]), stand: () => stand, projekt: () => proj, editMuster: () => 1, seite: { gewaehlt: null, spur: 1 },
    beiAenderung: () => { aenderungen++; reihe.zeichne({ da: true, typ, kanal: stand.kanal }); }, melde: () => {} });
  reihe.zeichne({ da: true, typ, kanal: stand.kanal });
}

before(async () => {
  installiere({
    html: fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8'),
    antworten: { 'GET /bestand': { j: [] }, 'GET /loops': { j: [] }, 'GET /lage': { j: { plaetze: [], container: [] } }, 'GET /maschine/stand': { j: {} },
      'POST /maschine/zelle': { j: { ok: true } }, 'POST /maschine/live': { j: { ok: true } }, 'POST /maschine/kanal': { j: { ok: true } } },
  });
  const El = attrappe.body.constructor;
  if (!('cells' in El.prototype)) Object.defineProperty(El.prototype, 'cells', { get() { return this.children.filter((c) => typeof c !== 'string'); } });
  await import('../public/app.js');
  D = await import('../public/maschine/deck_knoepfe.js');
  baue = D.baueDeckKnoepfe;
});

test('RAWLINE: six labelled knobs in the table order, hidden for an empty place and for an RB-338', () => {
  neu('rawline');
  assert.equal(reihe.knoten.hidden, false);
  assert.deepEqual(alle('.dk-box').map((b) => b.dataset.regler), D.RAWLINE_DECK.map((r) => r[0]));
  assert.deepEqual(alle('.dk-name').map((n) => n.textContent), ['CUTOFF', 'RESO', 'ENV MOD', 'DECAY', 'ACCENT', 'VOLUME']);
  assert.equal(alle('.dk-box .knopf').length, 6, 'the master knob of session/strip.js');
  for (const typ of ['rb338', null]) { reihe.zeichne(typ ? { da: true, typ } : { da: false }); assert.equal(reihe.knoten.hidden, true, String(typ)); }
});

test('RAWLINE: the knob shows the sounding value; a turn goes live and writes the cell once at the end; double click is neutral', async () => {
  neu('rawline'); stand.spuren[0].werte = { k9: 0.8 }; reihe.zeichne({ da: true, typ: 'rawline' });
  assert.equal(alle('[data-regler="k9"] .dk-wert')[0].textContent, '80 %');
  const k = alle('[data-regler="k9"] .knopf')[0];
  k.dispatch('pointerdown', { clientY: 200, pointerId: 1 }); k.dispatch('pointermove', { clientY: 170, pointerId: 1 });
  assert.deepEqual(lives.at(-1).slice(0, 3), [1, 1, 'k9']); assert.ok(lives.at(-1)[3] > 0.8);
  assert.equal(posts('/maschine/zelle').length, 0, 'nothing is written while turning');
  stand.spuren[0].werte.k9 = 0.1; reihe.zeichne({ da: true, typ: 'rawline' });
  assert.notEqual(alle('[data-regler="k9"] .dk-wert')[0].textContent, '10 %', 'a knob in the hand is not overwritten');
  k.dispatch('pointerup', { pointerId: 1 }); await warte();
  assert.equal(posts('/maschine/zelle').length, 1);
  naehe(posts('/maschine/zelle')[0].koerper.zelle.regler.k9, lives.at(-1)[3]);
  stand.spuren[0].werte.k9 = 0.1; reihe.zeichne({ da: true, typ: 'rawline' });
  assert.equal(alle('[data-regler="k9"] .dk-wert')[0].textContent, '10 %', 'after the gesture it follows the sounding value again');
  k.dispatch('dblclick'); await warte();
  naehe(lives.at(-1)[3], 0.15, 'default of Cutoff'); naehe(posts('/maschine/zelle').at(-1).koerper.zelle.regler.k9, 0.15);
});

test('TAKT-16 / free box: the master strip with DIST, PCF FREQ/RES, COMP, DELAY; a drag writes /maschine/kanal for the master', async () => {
  for (const typ of ['takt16', 'frei']) {
    neu(typ);
    assert.equal(reihe.knoten.hidden, false, typ);
    assert.equal(alle('.dk-kopf')[0].textContent, 'MASTER');
    for (const f of ['dist', 'pcf-freq', 'pcf-reso', 'komp', 'delay', 'delay_fb']) assert.equal(alle(`[data-kz="${f}"]`).length, 1, f);
  }
  neu('takt16');
  const k = alle('.dk-master [data-kz="dist"]')[0];
  assert.ok(k, 'a master knob');
  k.dispatch('pointerdown', { clientY: 200, pointerId: 1 }); k.dispatch('pointermove', { clientY: 170, pointerId: 1 }); k.dispatch('pointerup', { pointerId: 1 });
  await warte();
  const p = posts('/maschine/kanal');
  assert.ok(p.length >= 1, 'a kanal write'); assert.equal(p.at(-1).koerper.ziel, 'master');
  assert.equal(posts('/maschine/zelle').length, 0, 'no cell write for the master');
});
