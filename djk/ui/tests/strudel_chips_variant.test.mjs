// W1-E: the kit chips of the large Strudel view keep the variant (`sd:0` .. `sd:k`) and follow the rack's kit change event instead of being read once per opening.
// Pure part: chipNamen. DOM part: against the page stand-in; the event is delivered by the test through the listener the module registered on the document.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const warte = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const q = (w, s) => w.querySelectorAll(s)[0];
const T = (typ, gruppe) => (gruppe ? { typ, gruppe } : { typ });
const LEER = T('leer');
const BATTERY = [{ note: 36, name: 'bd:0' }, { note: 37, name: 'bd:1' }, { note: 38, name: 'sd:0' }, { note: 39, name: 'sd:1' }, { note: 40, name: 'sd:2' }, { note: 42, name: 'hh:0' }];
let klaenge = BATTERY;
const empfaenger = [];   // what the module registered on `document.addEventListener`
let hilfe, ansicht, rack;

before(async () => {
  installiere({
    html,
    antworten: {
      'GET /bestand': { j: [] }, 'GET /loops': { j: [] },
      'GET /strudel': () => ({ j: { text: 's("bd*4")', status: { nr: 1 }, autonom: true, ziel: attrappe.anrufe.at(-1).url.includes('strom=1') ? 'kit:battery+rec' : null } }),
      'GET /kits': { j: { kits: [{ name: 'battery', quelle: 'global' }, { name: 'rec', quelle: 'projekt' }] } },
      'GET /kits/klaenge': () => ({ j: { name: 'battery', klaenge } }),
      'GET /stoebern': { j: { typ: 'strudel', treffer: [] } },
      'POST /strudel': { j: { ok: true } }, 'POST /strudel/autonom': { j: { ok: true } },
      'GET /lage': () => ({ j: { plaetze: [LEER, LEER, T('strudel', 'g2'), LEER], container: [LEER, LEER, LEER, LEER].map(() => ({ art: 'leer' })) } }),
    },
  });
  globalThis.document.addEventListener = (art, f) => { empfaenger.push({ art, f }); };
  const El = attrappe.body.constructor;
  El.prototype.dispatchEvent ??= function dispatchEvent(e) { this.dispatch(e.type); return true; };
  El.prototype.setRangeText ??= function setRangeText(t, a, b) { this.value = this.value.slice(0, a) + t + this.value.slice(b); };
  await import('../public/app.js');
  ansicht = await import('../public/slots_view.js');
  hilfe = await import('../public/strudel_gross_help.js');
  rack = await import('../public/rack/rack_storage.js');
  await import('../public/strudel_module.js');
  await warte();
});

test('chipNamen: a bank with several variants gives sd:0 .. sd:k, a bank with one sound keeps its bare name', () => {
  const { chipNamen } = hilfe;
  assert.deepEqual(chipNamen(BATTERY), ['bd:0', 'bd:1', 'sd:0', 'sd:1', 'sd:2', 'hh']);
  assert.deepEqual(chipNamen([{ name: 'hh:0' }]), ['hh']);
  assert.deepEqual(chipNamen([{ name: 'sd:2' }, { name: 'sd:0' }, { name: 'sd:10' }, { name: 'sd:1' }]), ['sd:0', 'sd:1', 'sd:2', 'sd:10'], 'variants in numeric order, not as text');
  assert.deepEqual(chipNamen(undefined), []);
  assert.deepEqual(chipNamen([{ name: 'snare' }, { name: ':3' }, {}]), ['snare'], 'a name without a variant stays as it is; nameless entries are skipped');
});

test('chipNamen: the same sound name twice (base kit and the extra kit of kit:a+b) is one chip, other variants of the bank add up', () => {
  const { chipNamen } = hilfe;
  assert.deepEqual(chipNamen([...BATTERY, { name: 'hh:0' }, { name: 'rec:0' }]), ['bd:0', 'bd:1', 'sd:0', 'sd:1', 'sd:2', 'hh', 'rec']);
  assert.deepEqual(chipNamen([{ name: 'hh:0' }, { name: 'hh:1' }, { name: 'hh:2' }, { name: 'hh:3' }]), ['hh:0', 'hh:1', 'hh:2', 'hh:3']);
});

test('chipNamen: a bank is cut at 16 variants (a recordings kit can hold hundreds)', () => {
  const { chipNamen } = hilfe;
  const viele = Array.from({ length: 300 }, (_, i) => ({ name: `rec:${i}` }));
  const c = chipNamen(viele);
  assert.equal(c.length, 16);
  assert.equal(c[15], 'rec:15');
});

test('large view: the chips show the variants, a click inserts `sd:2`; the rack kit event refetches the kit once and the new variant shows without reopening', async () => {
  await ansicht.holeLage(); await warte();
  const deck = q(attrappe.body, '#deck-c');
  const zeile = attrappe.body.querySelectorAll('#deck-c .instanz').find((z) => z.dataset.strom === '1');
  await warte(300);
  deck.classList.add('gross');
  hilfe.auffrischeGrossHilfe(); await warte(60);
  hilfe.auffrischeGrossHilfe();
  const text = () => q(zeile, '.sg-chips').querySelectorAll('.sg-chip').map((c) => c.textContent);
  assert.deepEqual(text(), ['bd:0', 'bd:1', 'sd:0', 'sd:1', 'sd:2', 'hh']);
  const f = q(zeile, '.muster-feld');
  f.value = 's("")'; f.selectionStart = 3; f.selectionEnd = 3;
  q(zeile, '.sg-chips').querySelectorAll('.sg-chip')[4].click(); await warte(20);
  assert.equal(f.value, 's("sd:2")', 'the chip text is the variant');
  const gefragt = () => attrappe.anrufe.filter((a) => a.url.startsWith('/kits/klaenge')).length;
  const vor = gefragt();
  for (let i = 0; i < 3; i++) { hilfe.auffrischeGrossHilfe(); await warte(20); }
  assert.equal(gefragt(), vor, 'without an event the kit is not asked again');

  assert.equal(typeof rack.KIT_EREIGNIS, 'string');
  const hoerer = empfaenger.filter((e) => e.art === rack.KIT_EREIGNIS);
  assert.equal(hoerer.length, 1, 'the module listens for the rack kit event on the document, once');
  klaenge = [...BATTERY, { note: 43, name: 'hh:1' }, { note: 44, name: 'hh:2' }, { note: 45, name: 'hh:3' }];   // the rack dropped a hat: hh:3 exists now
  hoerer[0].f({ type: rack.KIT_EREIGNIS, detail: { strom: 1 } });
  await warte(60);
  hilfe.auffrischeGrossHilfe();
  assert.equal(text().includes('hh:3'), true, 'the chip hh:3 is there without reopening the view');
  assert.deepEqual(text().slice(0, 5), ['bd:0', 'bd:1', 'sd:0', 'sd:1', 'sd:2'], 'the old chips did not vanish in between');
  assert.equal(gefragt(), vor + 1, 'one refetch of the one global kit');
  deck.classList.remove('gross');
});
