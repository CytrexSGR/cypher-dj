// The SEQ deck head has the LOOP -> row: the target key of the loop player track and EXPORT, which renders the deck into that track
// (POST /loopdeck/laden { track, quelle: { von_seq } }). DOM stand-in and a fake fetch; never touches a studio port.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installiere } from './helpers/pages_mock.mjs';
import { PLAYER_HTML, ruhe, posts, player, standVon } from './helpers/player_fixture.mjs';

const lies = (p) => fs.readFileSync(new URL(`../public/${p}`, import.meta.url), 'utf8');
const HTML = `<body><div id="meldung"></div>${PLAYER_HTML}</body>`;
// The stand-in answers at once; the gate holds back the answers of /loopdeck/laden until it is opened.
const haltePosts = () => {
  let frei, n = 0; const tor = new Promise((ok) => { frei = ok; });
  const echt = globalThis.fetch;
  globalThis.fetch = async (url, opt) => { if (opt?.method === 'POST' && url === '/loopdeck/laden') { n++; await tor; } return echt(url, opt); };
  const f = () => frei(); f.gesendet = () => n;
  return f;
};

async function start({ laden = () => ({ j: { ok: true, track: 3, zelle: 1 } }) } = {}) {
  const a = installiere({ html: HTML, antworten: { 'GET /loopdeck/stand': () => ({ j: standVon(player()) }), 'POST /loopdeck/laden': laden } });
  const ld = await import('../public/loopdeck/view.js');
  const se = await import('../public/seq_export.js');
  const rc = await import('../public/record_control.js');
  ld.zuruecksetzen(); rc.reset();
  ld.zeigeLoopPlayer(); await ruhe();
  return { a, ld, se };
}

test('the SEQ head has one hook line that appends the export row', () => {
  const src = lies('seq_view.js');
  assert.match(src, /import \{ baueSeqExport \} from '\.\/seq_export\.js';/);
  assert.equal(src.split('baueSeqExport(n)').length - 1, 1);
});

test('the row has the LOOP -> label, the target key of the place and EXPORT', async () => {
  const { se } = await start();
  const row = se.baueSeqExport(2);
  assert.match(row.textContent, /LOOP →/);
  assert.equal(row.querySelector('.rec-target').textContent, '→L2');
  assert.equal(row.querySelector('[data-seqexport="2"]').textContent, 'EXPORT');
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
  assert.deepEqual(posts(a)[0].koerper, { track: 3, quelle: { von_seq: 2 } });
  assert.equal(ld.exportBusy('seq2'), false);
  assert.equal(document.querySelector('#meldung').textContent, 'SEQ B exported to loop player, track 3, row 1');
  await ld.exportiereVonDeck(1, 2);
  assert.deepEqual(posts(a).at(-1).koerper, { track: 2, quelle: { von_deck: 1 } });
});

test('EXPORT sends the track of the target key, is off while it renders and says so; it comes back after success and after a refusal', async () => {
  let nr = 0;
  const refused = { code: 409, j: { ok: false, grund: 'seq_leer', text: 'empty' } };
  const { a, se } = await start({ laden: () => (++nr === 1 ? { j: { ok: true, track: 3, zelle: 1 } } : refused) });
  const frei = haltePosts();
  const row = se.baueSeqExport(3);
  document.body.append(row);
  const b = () => row.querySelector('[data-seqexport="3"]');
  b().click(); await ruhe();
  assert.equal(b().textContent, 'rendering…');
  assert.equal(b().disabled, true);
  b().click(); await ruhe();   // disabled: nothing more is sent
  assert.equal(frei.gesendet(), 1);
  frei(); await ruhe();
  assert.equal(b().textContent, 'EXPORT');
  assert.equal(b().disabled, false);
  assert.deepEqual(posts(a)[0].koerper, { track: 3, quelle: { von_seq: 3 } });
  b().click(); await ruhe();   // the second answer is a refusal
  assert.equal(b().textContent, 'EXPORT');
  assert.equal(b().disabled, false);
});

test('a server hinweis is shown with the export message in the error style; without one the message stays plain', async () => {
  let nr = 0;
  const { ld } = await start({ laden: () => (++nr === 1 ? { j: { ok: true, track: 2, zelle: 1, hinweis: 'Capped to 12 beats.' } } : { j: { ok: true, track: 2, zelle: 2 } }) });
  await ld.exportiereVonSeq(1, 2);
  const m = document.querySelector('#meldung');
  assert.match(m.textContent, /SEQ A exported to loop player, track 2, row 1\. Capped to 12 beats\./);
  assert.equal(m.className, 'fehler');
  await ld.exportiereVonSeq(1, 2);
  assert.equal(m.textContent, 'SEQ A exported to loop player, track 2, row 2');
  assert.equal(m.className, 'ok');
});
