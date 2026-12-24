// Strudel large view, task 4: only one large view at a time. The SEQ place (place 1) and the Strudel deck (place 3) close each other.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';
import { voll } from './helpers/places.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const warte = () => new Promise((r) => setTimeout(r, 30));
let lagePlaetze = null, ansicht, live;
const q = (w, s) => w.querySelectorAll(s)[0];
const seqKnoten = () => q(attrappe.body, 'section.seqplatz[data-seq="1"]');
const deckC = () => q(attrappe.body, '#deck-c');
const gross = (k) => k.classList.contains('gross');

before(async () => {
  installiere({
    html,
    antworten: {
      'GET /bestand': { j: [] }, 'GET /loops': { j: [] }, 'GET /strudel': { j: { text: '', status: null, autonom: true } },
      'GET /lage': () => ({ j: { plaetze: voll(lagePlaetze), container: [{ art: 'leer' }, { art: 'leer' }, { art: 'leer' }, { art: 'leer' }] } }),
    },
  });
  const El = attrappe.body.constructor;
  if (!('cells' in El.prototype)) Object.defineProperty(El.prototype, 'cells', { get() { return this.children.filter((c) => typeof c !== 'string'); } });
  El.prototype.setPointerCapture ??= function setPointerCapture() {};
  El.prototype.hasPointerCapture ??= function hasPointerCapture() { return true; };
  El.prototype.releasePointerCapture ??= function releasePointerCapture() {};
  Object.defineProperty(El.prototype, 'clientHeight', { get() { return 100; }, configurable: true });
  await import('../public/app.js');
  ansicht = await import('../public/slots_view.js');
  live = (await import('../public/live_view.js')).live;
  await warte();
});

test('two large views never lie on top of each other: SEQ and Strudel close each other', async () => {
  lagePlaetze = [{ typ: 'seq' }, { typ: 'leer' }, { typ: 'strudel', gruppe: 'g2' }, { typ: 'leer' }];
  live.projekt = { live: true, rev: 1, plaetze: [], spuren: [], returns: [], gruppen: [{ id: 'g2', name: 'STRUDEL', strudel: {} }] };
  await ansicht.holeLage(); await warte();
  const seq = seqKnoten(), knopfSeq = q(seq, '[data-sq-gross]'), knopfStrudel = q(deckC(), '[data-strudel-gross]');
  assert.ok(knopfSeq && knopfStrudel, 'both buttons exist');
  knopfSeq.click();
  assert.equal(gross(seq), true, 'SEQ is large');
  knopfStrudel.click();
  assert.equal(gross(deckC()), true, 'Strudel is large');
  assert.equal(gross(seq), false, 'SEQ lost its large view');
  assert.equal(knopfSeq.getAttribute('aria-pressed'), 'false');
  knopfSeq.click();
  assert.equal(gross(seq), true, 'SEQ is large again');
  assert.equal(gross(deckC()), false, 'Strudel closed');
  assert.equal(knopfStrudel.getAttribute('aria-pressed'), 'false');
  knopfSeq.click();   // closing SEQ opens nothing and announces nothing
  assert.equal(gross(seq), false); assert.equal(gross(deckC()), false);
});
