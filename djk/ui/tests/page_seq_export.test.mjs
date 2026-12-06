// The SEQ deck head has the LOOP -> 1 2 3 4 row: it exports the deck into the loop deck (POST /loopdeck/laden { quelle: { von_seq } }).
// DOM stand-in and a fake fetch; never touches a studio port.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installiere } from './helpers/pages_mock.mjs';

const lies = (p) => fs.readFileSync(new URL(`../public/${p}`, import.meta.url), 'utf8');
const HTML = '<body><div id="meldung"></div><section id="platz-loops"><div class="loopdeck" data-deck="1"></div></section></body>';
const ruhe = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
// The stand-in answers at once; the gate holds back the answers of /loopdeck/laden until it is opened.
const haltePosts = () => {
  let frei, n = 0; const tor = new Promise((ok) => { frei = ok; });
  const echt = globalThis.fetch;
  globalThis.fetch = async (url, opt) => { if (opt?.method === 'POST' && url === '/loopdeck/laden') { n++; await tor; } return echt(url, opt); };
  const f = () => frei(); f.gesendet = () => n;
  return f;
};
const posts = (a) => a.anrufe.filter((c) => c.methode === 'POST');
const zelle = (n) => ({
  id: `z${n}`, name: `cell ${n}`, farbe: n, art: 'loop', sha256: `sha${n}`, beats: 8, bpm: 128, gain_db: 0, frames: 1000,
});
const lauf0 = () => ({ zelle: null, verwaist: false, ab_beat: 0, versatz_beats: 0, wartend: null, zuletzt: null });
const spur = (g, nr) => ({
  spur_id: `s${g}${nr}`, nr, name: `L${g}.${nr}`, fader_db: 0, mute: false, filter: 0,
  zellen: [zelle(1), null, null, null, null, null, null, null], lauf: lauf0(),
});
const deck = (g) => ({ gruppe_id: `g${g}`, platz: g, raster: '1', spuren: [1, 2, 3, 4].map((n) => spur(g, n)) });

async function start({ decks = { 1: deck(1), 2: deck(2) }, laden = () => ({ j: { ok: true, spur: 3, zelle: 1 } }) } = {}) {
  const a = installiere({ html: HTML, antworten: { 'GET /loopdeck/stand': () => ({ j: { decks, beat: 16, bpm: 120 } }), 'POST /loopdeck/laden': laden } });
  const ld = await import('../public/loopdeck/view.js');
  const se = await import('../public/seq_export.js');
  ld.zuruecksetzen();
  ld.zeigeLoopdecks(); await ruhe();
  return { a, ld, se };
}

test('the SEQ head has one hook line that appends the export row', () => {
  const src = lies('seq_view.js');
  assert.match(src, /import \{ baueSeqExport \} from '\.\/seq_export\.js';/);
  assert.equal(src.split('baueSeqExport(n)').length - 1, 1);
});

test('the row has the LOOP -> label, the target button and data-seqnach 1..4', async () => {
  const { se } = await start();
  const row = se.baueSeqExport(2);
  assert.match(row.textContent, /LOOP →/);
  assert.deepEqual([...row.querySelectorAll('[data-seqnach]')].map((b) => b.dataset.seqnach), ['1', '2', '3', '4']);
  assert.ok(row.querySelector('[data-nachdeck]'));
  assert.equal(row.querySelector('[data-nachdeck]').hidden, false);   // two loop decks exist
});

// P3: the SEQ row and the Strudel row had no CSS of their own and showed 23x24 / 20x17 px keys next to the 31x34 px keys of the track deck row.
// Both rows carry the class nachzeile, and the key size rule is shared with .cuewahl in one selector list.
const regel = (css, wahl) => css.replace(/\/\*[^]*?\*\//g, '').split('}').map((b) => b.split('{')).find(([sel]) => sel && sel.split(',').some((t) => t.trim() === wahl))?.[1] ?? '';
test('the SEQ row has the shared row class and its keys follow the track deck rule', async () => {
  const { se } = await start();
  assert.ok(se.baueSeqExport(1).classList.contains('nachzeile'));
  const css = lies('style.css');
  const deckRegel = regel(css, '.cuewahl button');
  assert.match(deckRegel, /padding:\s*0 10px/);
  assert.match(deckRegel, /min-height:\s*34px/);
  assert.equal(regel(css, '.nachzeile button'), deckRegel, 'one rule for the deck row and the export rows');
  assert.match(regel(css, '.nachzeile'), /display:\s*flex/);
});

test('the target button is hidden while only one loop deck exists', async () => {
  const { se } = await start({ decks: { 1: deck(1), 2: null } });
  assert.equal(se.baueSeqExport(1).querySelector('[data-nachdeck]').hidden, true);
});

test('exportiereVonSeq posts the SEQ place as source; a second call while it runs posts nothing; the track deck still posts von_deck', async () => {
  const { a, ld } = await start();
  const frei = haltePosts();
  const erst = ld.exportiereVonSeq(2, 3);
  const zweit = await ld.exportiereVonSeq(2, 3);
  await ruhe();
  assert.equal(zweit, false);
  assert.equal(frei.gesendet(), 1);
  assert.equal(ld.exportBusy('seq2'), true);
  frei(); assert.equal(await erst, true);
  assert.deepEqual(posts(a)[0].koerper, { deck: 1, spur: 3, quelle: { von_seq: 2 } });
  assert.equal(ld.exportBusy('seq2'), false);
  assert.match(document.querySelector('#meldung').textContent, /SEQ B exported to LOOP 1 track 3, cell 1/);
  await ld.exportiereVonDeck(1, 2);
  assert.deepEqual(posts(a).at(-1).koerper, { deck: 1, spur: 2, quelle: { von_deck: 1 } });
});

test('a click disables the four buttons and shows "rendering…"; the digit returns after success and after a refusal', async () => {
  let nr = 0;
  const refused = { code: 409, j: { ok: false, grund: 'seq_leer', text: 'empty' } };
  const { a, se } = await start({ laden: () => (++nr === 1 ? { j: { ok: true, spur: 2, zelle: 1 } } : refused) });
  const frei = haltePosts();
  const row = se.baueSeqExport(3);
  document.body.append(row);
  const b = (s) => row.querySelector(`[data-seqnach="${s}"]`);
  b(2).click(); await ruhe();
  assert.equal(b(2).textContent, 'rendering…');
  assert.deepEqual([1, 2, 3, 4].map((s) => b(s).disabled), [true, true, true, true]);
  b(1).click(); await ruhe();   // disabled: nothing more is sent
  assert.equal(frei.gesendet(), 1);
  frei(); await ruhe();
  assert.equal(b(2).textContent, '2');
  assert.deepEqual([1, 2, 3, 4].map((s) => b(s).disabled), [false, false, false, false]);
  b(4).click(); await ruhe();   // the second answer is a refusal
  assert.equal(b(4).textContent, '4');
  assert.equal(b(4).disabled, false);
  assert.deepEqual(posts(a).at(-1).koerper, { deck: 1, spur: 4, quelle: { von_seq: 3 } });
});

test('a server hinweis is shown with the export message in the error style; without one the message stays plain', async () => {
  let nr = 0;
  const { ld } = await start({ laden: () => (++nr === 1 ? { j: { ok: true, spur: 2, zelle: 1, hinweis: 'Capped to 12 beats.' } } : { j: { ok: true, spur: 2, zelle: 2 } }) });
  await ld.exportiereVonSeq(1, 2);
  const m = document.querySelector('#meldung');
  assert.match(m.textContent, /SEQ A exported to LOOP 1 track 2, cell 1\. Capped to 12 beats\./);
  assert.equal(m.className, 'fehler');
  await ld.exportiereVonSeq(1, 2);
  assert.equal(m.textContent, 'SEQ A exported to LOOP 1 track 2, cell 2');
  assert.equal(m.className, 'ok');
});
