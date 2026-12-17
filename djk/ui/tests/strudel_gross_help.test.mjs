// Strudel large view, task 7: kit chips and saved patterns of a column. Pure part: chipNamen, gespeicherte. DOM part: against the stand-in, in the
// large view a chip click inserts the name at the cursor and the column becomes CHANGED; a saved entry click fills the editor and sends no POST.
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
const TREFFER = [
  { id: 'eigen:a', quelle: 'eigen', name: 'a', strom: 1, gespeichert: '2026-12-01T10:00:00Z', text: 's("a")' },
  { id: 'eigen:b', quelle: 'eigen', name: 'b', strom: 1, gespeichert: '2026-12-03T10:00:00Z', text: 's("b")' },
  { id: 'eigen:c', quelle: 'eigen', name: 'c', strom: 2, gespeichert: '2026-12-02T10:00:00Z', text: 's("c")' },
  { id: 'starter:d', quelle: 'starter', name: 'd', text: 's("d")' },
  { id: 'eigen:e', quelle: 'eigen', name: 'e', text: 's("e")' },
];
let chipNamen, gespeicherte, hilfe, ansicht, modul;

before(async () => {
  installiere({
    html,
    antworten: {
      'GET /bestand': { j: [] }, 'GET /loops': { j: [] },
      'GET /strudel': () => ({ j: { text: 's("bd*4")', status: { nr: 1 }, autonom: true,
        ziel: attrappe.anrufe.at(-1).url.includes('strom=1') ? 'kit:battery+rec' : null } }),
      'GET /kits': { j: { kits: [{ name: 'battery', quelle: 'global' }, { name: 'rec', quelle: 'projekt' }] } },
      'GET /kits/klaenge': { j: { name: 'battery', klaenge: [
        { note: 36, name: 'bd:0' },
        { note: 37, name: 'bd:1' },
        { note: 42, name: 'hh:0' }] } },
      'GET /stoebern': { j: { typ: 'strudel', treffer: TREFFER } },
      'POST /strudel': { j: { ok: true } }, 'POST /strudel/autonom': { j: { ok: true } },
      'GET /lage': () => ({ j: { plaetze: [LEER, LEER, T('strudel', 'g2'), LEER], container: [LEER, LEER, LEER, LEER].map(() => ({ art: 'leer' })) } }),
    },
  });
  const El = attrappe.body.constructor;
  El.prototype.dispatchEvent ??= function dispatchEvent(e) { this.dispatch(e.type); return true; };
  El.prototype.setRangeText ??= function setRangeText(t, a, b) { this.value = this.value.slice(0, a) + t + this.value.slice(b); };
  await import('../public/app.js');
  ansicht = await import('../public/slots_view.js');
  hilfe = await import('../public/strudel_gross_help.js');
  ({ chipNamen, gespeicherte } = hilfe);
  modul = await import('../public/strudel_module.js');
  await warte();
});

// W1-E: a chip keeps the variant (bd:0, bd:1); a name with one sound stays bare (details in strudel_chips_variant.test.mjs)
test('chipNamen: kit order, variants kept, a single sound bare', () => {
  assert.deepEqual(chipNamen([{ name: 'bd:0' }, { name: 'bd:1' }, { name: 'hh:0' }]), ['bd:0', 'bd:1', 'hh']);
  assert.deepEqual(chipNamen(undefined), []);
  assert.deepEqual(chipNamen([{ name: 'snare' }, { name: ':3' }, {}]), ['snare']);
});

test('gespeicherte: own entries of that stream, newest first, at most 12', () => {
  assert.deepEqual(gespeicherte(TREFFER, 1).map((e) => e.name), ['b', 'a']);
  assert.deepEqual(gespeicherte(TREFFER, 2).map((e) => e.name), ['c']);
  assert.deepEqual(gespeicherte(TREFFER, 3), []);
  const viele = Array.from({ length: 20 }, (_, i) => ({ quelle: 'eigen', strom: 1, name: `n${i}`,
    gespeichert: `2026-12-01T10:${String(i).padStart(2, '0')}:00Z` }));
  const g = gespeicherte(viele, 1);
  assert.equal(g.length, 12);
  assert.equal(g[0].name, 'n19');
});

test('leseEigene: asks for 200 per page, reads every page the server has (gesamt), so the newest pattern is in even beyond 1000, at most 50 requests', async () => {
  const { leseEigene } = hilfe;
  const aufrufe = [];
  const seiten = (gesamt) => async (seite, limit) => {
    aufrufe.push([seite, limit]);
    const von = seite * 200;
    return { limit: 200, seite, gesamt, treffer: Array.from({ length: Math.max(0, Math.min(200, gesamt - von)) }, (_, k) => ({ id: `e${von + k}` })) };
  };
  assert.equal((await leseEigene(seiten(150))).length, 150);
  assert.deepEqual(aufrufe, [[0, 200]], 'one page is enough: asked with limit 200, not 500');
  aufrufe.length = 0;
  assert.equal((await leseEigene(seiten(450))).length, 450);
  assert.deepEqual(aufrufe, [[0, 200], [1, 200], [2, 200]]);
  aufrufe.length = 0;
  assert.equal((await leseEigene(seiten(2300))).length, 2300, 'more than 1000 own patterns: all pages are read');
  assert.equal(aufrufe.length, 12);
  aufrufe.length = 0;
  assert.equal((await leseEigene(seiten(50000))).length, 10000);
  assert.equal(aufrufe.length, 50, 'bounded');
  assert.equal(await leseEigene(async () => { throw new Error('down'); }), null);
  const teil = await leseEigene(async (seite) => { if (seite === 1) throw new Error('down'); return { limit: 200, gesamt: 450, treffer: [{ id: 'a' }] }; });
  assert.deepEqual(teil, [{ id: 'a' }], 'a failed later page keeps what was read');
});

test('large view: chips of the kit, a chip click inserts at the cursor (CHANGED), a saved entry fills the editor and posts nothing', async () => {
  await ansicht.holeLage(); await warte();
  const deck = q(attrappe.body, '#deck-c');
  const zeile = attrappe.body.querySelectorAll('#deck-c .instanz').find((z) => z.dataset.strom === '1');
  assert.ok(q(zeile, '.sg-hilfe'), 'the row carries a .sg-hilfe');
  await warte(300);   // the first GET /strudel answered
  hilfe.auffrischeGrossHilfe();
  assert.equal(q(zeile, '.sg-chips').querySelectorAll('.sg-chip').length, 0, 'not large: nothing fetched or built');
  deck.classList.add('gross');
  hilfe.auffrischeGrossHilfe(); await warte(60);
  hilfe.auffrischeGrossHilfe();
  const chips = q(zeile, '.sg-chips').querySelectorAll('.sg-chip');
  assert.deepEqual(chips.map((c) => c.textContent), ['bd:0', 'bd:1', 'hh']);
  const ask = attrappe.anrufe.filter((a) => a.url.startsWith('/kits/klaenge')).map((a) => a.url);
  assert.deepEqual(ask, ['/kits/klaenge?name=battery'], 'a kit that is not a global kit (rec) is not asked: no 404 in the console');
  const f = q(zeile, '.muster-feld');
  f.value = 's("")'; f.selectionStart = 3; f.selectionEnd = 3;
  const von = attrappe.anrufe.length;
  chips[2].click(); await warte(20);
  assert.equal(f.value, 's("hh")');
  const { instanzen } = await import('../public/instanzen.js');
  assert.equal(instanzen.get(1).schmutzig, true, 'the input event made the column CHANGED');
  const gesp = q(zeile, '.sg-gespeichert').querySelectorAll('.sg-gesp');
  assert.deepEqual(gesp.map((c) => c.textContent), ['b', 'a']);
  gesp[1].click(); await warte(20);
  assert.equal(f.value, 's("hh")', 'unplayed text: asked first, nothing replaced yet');
  const knopf = (w) => attrappe.body.querySelectorAll('.w-frage-knopf').find((k) => k.dataset.frage === w);
  assert.ok(knopf('nein'), 'the confirm dialog is open');
  knopf('nein').click(); await warte(20);
  assert.equal(f.value, 's("hh")', 'CANCEL keeps the draft');
  gesp[1].click(); await warte(20);
  knopf('ja').click(); await warte(20);
  assert.equal(f.value, 's("a")', 'REPLACE puts the saved pattern in');
  const posts = attrappe.anrufe.slice(von).filter((a) => a.methode === 'POST' && a.url === '/strudel');
  assert.equal(posts.length, 0, 'no pattern was sent');
  const zweite = attrappe.body.querySelectorAll('#deck-c .instanz').find((z) => z.dataset.strom === '2');
  assert.equal(q(zweite, '.sg-chips').querySelectorAll('.sg-chip').length, 0, 'stream 2 has no kit target: no chips');
  assert.deepEqual(q(zweite, '.sg-gespeichert').querySelectorAll('.sg-gesp').map((c) => c.textContent), ['c']);
  deck.classList.remove('gross');
});
