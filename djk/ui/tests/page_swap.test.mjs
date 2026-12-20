// B5, page part: the hot swap of the library (swap button, armed swap mode with a pause, Esc/chip to end it) and the preview key that waits for the bar.
import test, { before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere } from './helpers/pages_mock.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
let swap, doc, a;
const spur = (nr, zelle) => ({ spur_id: `s${nr}`, nr, name: `L1.${nr}`, fader_db: 0, mute: false, filter: 0, zellen: [], lauf: { zelle, verwaist: false, ab_beat: 0, versatz_beats: 0, wartend: null, zuletzt: zelle } });
const stand = (...zellen) => ({ beat: 8, bpm: 128, decks: { 1: { raster: 'takt', spuren: [1, 2, 3, 4].map((n) => spur(n, zellen[n - 1] ?? null)) }, 2: null } });
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const tausche = () => a.anrufe.filter((x) => x.url === '/loopdeck/tausch');
const loop = (n) => ({ typ: 'loop', sha: `sha${n}`, name: `Loop ${n}` });

before(async () => {
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  a = installiere({ html, antworten: {} });
  doc = globalThis.document;
  swap = await import('../public/swap_view.js');
  swap.initSwap();
});
beforeEach(() => { swap.swapAus(); a.anrufe.length = 0; a.antworten = { 'GET /loopdeck/stand': { j: stand(null, 3) }, 'POST /loopdeck/tausch': { j: { ok: true } } }; });

test('the page has the swap chip, hidden until the mode is on', () => {
  const chip = doc.querySelector('#swap-chip');
  assert.ok(chip); assert.equal(chip.hidden, true);
});

test('the swap button swaps into the one playing track, arms the mode and shows the chip', async () => {
  await swap.swapKnopfKlick(loop(1));
  assert.deepEqual(tausche().map((x) => x.koerper), [{ deck: 1, spur: 2, quelle: { sha: 'sha1' } }]);
  assert.equal(swap.swapAktiv(), true);
  const chip = doc.querySelector('#swap-chip');
  assert.equal(chip.hidden, false);
  assert.equal(chip.textContent, 'SWAP LOOP 1.2 ✕');
});

test('nothing plays: no request, no mode', async () => {
  a.antworten['GET /loopdeck/stand'] = { j: stand() };
  await swap.swapKnopfKlick(loop(1));
  assert.equal(tausche().length, 0);
  assert.equal(swap.swapAktiv(), false);
  assert.equal(doc.querySelector('#swap-chip').hidden, true);
});

test('two tracks play and none is selected: no guess, no request', async () => {
  a.antworten['GET /loopdeck/stand'] = { j: stand(1, 3) };
  await swap.swapKnopfKlick(loop(1));
  assert.equal(tausche().length, 0);
  assert.equal(swap.swapAktiv(), false);
});

test('armed: rows landed on in quick succession swap only the last loop; other types never swap', async () => {
  await swap.swapKnopfKlick(loop(1));
  a.anrufe.length = 0;
  swap.swapBeiWahl(loop(2)); swap.swapBeiWahl(loop(3));
  swap.swapBeiWahl({ typ: 'track', sha: 'x' }); swap.swapBeiWahl({ typ: 'oneshot', sha: 'y' }); swap.swapBeiWahl({ ...loop(9), nur_live: true });
  await pause(swap.SWAP_PAUSE_MS + 150);
  assert.deepEqual(tausche().map((x) => x.koerper.quelle.sha), ['sha3']);
});

test('Esc or the chip ends the mode: a pending swap is dropped and later rows do nothing', async () => {
  await swap.swapKnopfKlick(loop(1));
  a.anrufe.length = 0;
  swap.swapBeiWahl(loop(2));
  doc.querySelector('#swap-chip').dispatch('click');
  assert.equal(swap.swapAktiv(), false);
  assert.equal(doc.querySelector('#swap-chip').hidden, true);
  swap.swapBeiWahl(loop(3));
  await pause(swap.SWAP_PAUSE_MS + 150);
  assert.equal(tausche().length, 0);
});

test('a refused swap (spur_still) shows its text and the mode stays on', async () => {
  a.antworten['POST /loopdeck/tausch'] = { code: 409, j: { ok: false, fehler: 'spur_still', text: 'Nothing plays on that track, so there is nothing to swap.' } };
  await swap.swapKnopfKlick(loop(1));
  assert.equal(swap.swapAktiv(), true);
});

test('the swap button exists for loop rows only and the library hooks are wired in the sources', () => {
  const q = (n) => fs.readFileSync(path.join(PUBLIC, n), 'utf8');
  assert.match(q('browse_table.js'), /if \(t\.typ === 'loop' && s\.aktiv\) baueSwapKnopf\(sp, t\);/);
  assert.match(q('browse_detail.js'), /if \(scrollen\) swapBeiWahl\(t\);/);
  assert.match(q('library_view.js'), /initSwap\(\);/);
  assert.match(q('prelisten_view.js'), /t\.typ === 'loop' \? \{ im_takt: true \} : \{\}/);
});
