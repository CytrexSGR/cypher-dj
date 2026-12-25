// Hand work on the zoomed deck wave: Shift+drag moves the beat grid (shown live, one request on release, Esc cancels), the IN and OUT flags of a
// loop can be dragged, and the IN / OUT keys of the loop row.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const ANSWERS = {
  'POST /deck/raster': { j: { ok: true, versatz_frames: 4800, gespeichert_frames: 0 } },
  'POST /deck/scrub': { j: {} },
  'POST /deck/loop': { j: { ok: true, in: 8 } },
};
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const page = () => {
  installiere({ antworten: ANSWERS, html });
  // the stub document has no listeners of its own: the Esc listener of a drag lands here
  const keys = new Set();
  document.addEventListener = (kind, f) => { if (kind === 'keydown') keys.add(f); };
  document.removeEventListener = (kind, f) => { if (kind === 'keydown') keys.delete(f); };
  return keys;
};
page();
const { bindeDeckBedienung, hotcueMarken } = await import('../public/deck_griffe.js');
const { deckAnsicht, zustand } = await import('../public/page_state.js');

const FPB = 22500;   // 128 BPM
const calls = (url) => attrappe.anrufe.filter((x) => x.methode === 'POST' && x.url === url).map((x) => x.koerper);
const quiet = async () => { for (let i = 0; i < 8; i++) await new Promise((ok) => setImmediate(ok)); };

// A deck with a 2-bar zoom on a lane 1000 px wide: 180 frames per pixel.
function deck({ status = 1, beat = 8, loop = null } = {}) {
  const keys = page();
  deckAnsicht[1] = { raster: { basisSchlag: 0, ersterSchlagFrame: 0, framesProBeat: FPB, eins: 0 }, lauf: { w: {}, takte: 2, setzeWelle() {} },
    ueber: { w: null, setzeWelle() {} }, kopf: { beat: () => beat }, ziehMarke: 0 };
  zustand.decks[1] = { status };
  // a deck section as baueDecks builds it: the template inside .deck[data-deck="1"]
  const section = document.querySelector('.deck[data-deck="1"]');
  section.replaceChildren(document.querySelector('#deck-vorlage').content.cloneNode(true));
  bindeDeckBedienung(1, section);
  const a = deckAnsicht[1], lane = section.querySelector('[data-lauf]');
  a.loop = loop;
  a.rasterWahl = 4;
  lane.setPointerCapture = () => {}; lane.releasePointerCapture = () => {};
  lane.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 60, right: 1000, bottom: 60 });
  const fire = async (kind, ev = {}) => { for (const f of lane.listeners[kind] ?? []) await f({ pointerId: 1, button: 0, preventDefault() {}, ...ev }); };
  const key = (k) => { for (const f of [...keys]) f({ key: k, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} }); };
  // the frame the wave shows in its middle, as the frame loop computes it
  const shown = () => (a.ziehBasis ?? a.raster.ersterSchlagFrame + a.kopf.beat(0) * FPB) + (a.zieh ?? 0);
  return { a, lane, fire, key, shown };
}

test('Shift+drag moves the grid under a still wave and sends one step on release', async () => {
  const { a, fire, shown } = deck();
  const before = shown();
  await fire('pointerdown', { clientX: 500, shiftKey: true });
  await fire('pointermove', { clientX: 510, shiftKey: true });
  assert.equal(a.raster.ersterSchlagFrame, 225, '2 bars: an eighth of the 180 frames a pixel shows');
  assert.equal(shown(), before, 'the wave itself stands still');
  const label = document.querySelector('.wave-drag');
  assert.match(label.textContent, /\+4\.7 ms/);
  await fire('pointermove', { clientX: 520, shiftKey: true });
  assert.deepEqual(calls('/deck/raster'), [], 'nothing is sent while dragging');
  assert.deepEqual(calls('/deck/scrub'), [], 'Shift+drag does not scrub');
  await fire('pointerup', { clientX: 520, shiftKey: true });
  await quiet();
  assert.deepEqual(calls('/deck/raster'), [{ deck: 1, versatz_frames: 450 }]);
  assert.equal(a.zieh, 0);
  assert.equal(a.raster.ersterSchlagFrame, 4800, 'the answer of the page server counts');
  assert.equal(document.querySelectorAll('.wave-drag').length, 0, 'the label is gone');
});

test('a grid drag is never coarser than 1 ms a pixel, and a Shift+click that wobbles moves nothing', async () => {
  const wide = deck();
  wide.a.lauf.takte = 16;   // the zoom a deck starts with: a pixel shows 30 ms of the track
  await wide.fire('pointerdown', { clientX: 500, shiftKey: true });
  await wide.fire('pointermove', { clientX: 510, shiftKey: true });
  assert.equal(wide.a.raster.ersterSchlagFrame, 480, '10 px are 10 ms');
  await wide.fire('pointerup', { clientX: 510, shiftKey: true });
  await quiet();
  assert.deepEqual(calls('/deck/raster'), [{ deck: 1, versatz_frames: 480 }]);
  const click = deck();
  await click.fire('pointerdown', { clientX: 500, shiftKey: true });
  await click.fire('pointermove', { clientX: 502, shiftKey: true });
  assert.equal(click.a.raster.ersterSchlagFrame, 0);
  await click.fire('pointerup', { clientX: 502, shiftKey: true });
  await quiet();
  assert.deepEqual(calls('/deck/raster'), []);
  assert.deepEqual(calls('/deck/scrub'), []);
});

test('the flags of a running loop move: a grab just beside one still takes it instead of scrubbing the loop away', async () => {
  const running = deck({ status: 3, loop: { start: 8, laenge: 4 } });
  await running.fire('pointerdown', { clientX: 973 });   // OUT stands at 1000: 27 px beside it
  await running.fire('pointermove', { clientX: 723 });   // 250 px = 2 beats
  assert.deepEqual(running.a.loop, { start: 8, laenge: 2 }, 'the flag moves by the way of the hand, no jump to the pointer');
  await running.fire('pointerup', { clientX: 723 });
  await quiet();
  assert.deepEqual(calls('/deck/loop'), [{ deck: 1, edge: 'out', quell_beat: 10, raster: 4 }]);
  assert.deepEqual(calls('/deck/scrub'), []);
  assert.deepEqual(calls('/deck/sprung'), []);
  const still = deck({ status: 1, loop: { start: 8, laenge: 4 } });
  await still.fire('pointerdown', { clientX: 973 });     // a standing wave: the flag stays put, beside it is the wave
  await still.fire('pointermove', { clientX: 923 });
  await still.fire('pointerup', { clientX: 923 });
  await quiet();
  assert.ok(calls('/deck/scrub').length > 0);
  assert.deepEqual(calls('/deck/loop'), []);
});

test('a press on the IN or OUT label takes its flag, also on a stopped deck; below the label it is the wave', async () => {
  // loop from beat 8, 2 beats, head on 8: IN stands at x 500, OUT at x 750, each with its label to the right at the top of the wave
  for (const [edge, x, sent] of [['out', 768, 11], ['in', 510, 9]]) {
    const { fire } = deck({ loop: { start: 8, laenge: 2 } });
    await fire('pointerdown', { clientX: x, clientY: 7 });
    await fire('pointermove', { clientX: x + 125, clientY: 7 });   // 125 px = 1 beat
    await fire('pointerup', { clientX: x + 125, clientY: 7 });
    await quiet();
    assert.deepEqual(calls('/deck/loop'), [{ deck: 1, edge, quell_beat: sent, raster: 4 }]);
    assert.deepEqual(calls('/deck/scrub'), []);
    assert.deepEqual(calls('/deck/sprung'), []);
  }
  const below = deck({ loop: { start: 8, laenge: 2 } });
  await below.fire('pointerdown', { clientX: 768, clientY: 40 });
  await below.fire('pointermove', { clientX: 893, clientY: 40 });
  await below.fire('pointerup', { clientX: 893, clientY: 40 });
  await quiet();
  assert.deepEqual(calls('/deck/loop'), []);
  assert.ok(calls('/deck/scrub').length > 0);
  // a short loop: the IN label covers the OUT line, the line that is drawn on top keeps its grab
  const short = deck({ loop: { start: 8, laenge: 0.125 } });
  await short.fire('pointerdown', { clientX: 516, clientY: 7 });   // OUT line at 515.6, inside the IN label
  await short.fire('pointermove', { clientX: 641, clientY: 7 });
  await short.fire('pointerup', { clientX: 641, clientY: 7 });
  await quiet();
  assert.equal(calls('/deck/loop')[0]?.edge, 'out');
});

test('a refused IN or OUT is told in words, and the IN key shows what the page server still holds', async () => {
  deck();
  const [keyIn, keyOut] = ['in', 'out'].map((e) => document.querySelector(`[data-loopedge="${e}"]`));
  keyIn.click();
  await quiet();
  assert.equal(keyIn.classList.contains('an'), true);
  attrappe.antworten = { ...ANSWERS, 'GET /deck/loop': { j: {} },   // e.g. the page server was restarted: it no longer has the IN
    'POST /deck/loop': { code: 409, j: { fehler: 'kein_loop_in', text: 'press IN first, then OUT' } } };
  keyOut.click();
  await quiet();
  assert.equal(document.querySelector('#meldung').textContent, 'Loop OUT: press IN first, then OUT');
  assert.equal(keyIn.classList.contains('an'), false);
});

test('after a reload of the page a waiting IN is lit again', async () => {
  deck();
  const fassung = { material_id: 'abc', basis_bpm: 128, fassung: 1 };
  zustand.decks[1] = { status: 1, quell_beat: 8, ...fassung };
  deckAnsicht[1].sektion = document.querySelector('.deck[data-deck="1"]');
  const wave = new ArrayBuffer(16);
  new Uint8Array(wave).set([...'DJKW'].map((c) => c.charCodeAt(0)));
  new DataView(wave).setUint32(4, 1, true);
  const plain = globalThis.fetch;
  globalThis.fetch = async (url, opt) => {
    if (String(url).startsWith('/welle')) return { ok: true, status: 200, arrayBuffer: async () => wave };
    return plain(url, opt);
  };
  attrappe.antworten = { ...ANSWERS, 'GET /fassung': { j: { erster_schlag_frame: 0, erste_eins_quell_beat: 0 } }, 'GET /deck/loop': { j: { in: 8 } } };
  const { zeigeDeck } = await import('../public/deck_view.js');
  zeigeDeck(1);
  await quiet(); await quiet();
  assert.deepEqual(deckAnsicht[1].loop, { in: 8 });
  assert.equal(document.querySelector('[data-loopedge="in"]').classList.contains('an'), true);
  globalThis.fetch = plain;
});

test('Esc cancels a grid drag: the grid is back and nothing is sent', async () => {
  const { a, fire, key, shown } = deck();
  const before = shown();
  await fire('pointerdown', { clientX: 500, shiftKey: true });
  await fire('pointermove', { clientX: 300, shiftKey: true });
  assert.notEqual(a.raster.ersterSchlagFrame, 0);
  key('Escape');
  assert.equal(a.raster.ersterSchlagFrame, 0);
  assert.equal(shown(), before);
  await fire('pointermove', { clientX: 100 });
  await fire('pointerup', { clientX: 100 });
  await quiet();
  assert.deepEqual(calls('/deck/raster'), []);
  assert.deepEqual(calls('/deck/scrub'), [], 'the rest of the drag does nothing');
  assert.deepEqual(calls('/deck/sprung'), []);
});

test('a plain drag still scrubs', async () => {
  const { fire } = deck();
  await fire('pointerdown', { clientX: 500 });
  await fire('pointermove', { clientX: 540 });
  await fire('pointerup', { clientX: 540 });
  await quiet();
  assert.ok(calls('/deck/scrub').length > 0);
  assert.deepEqual(calls('/deck/raster'), []);
});

test('the OUT flag of a loop can be dragged: it snaps to beats, the loop is sent once on release', async () => {
  // loop from beat 8, 4 beats; the head stands on beat 8, so OUT is 4 beats = 90000 frames = 500 px right of the middle
  const { a, fire } = deck({ loop: { start: 8, laenge: 4 } });
  await fire('pointerdown', { clientX: 998 });
  await fire('pointermove', { clientX: 748 });   // 250 px = 45000 frames = 2 beats
  assert.deepEqual(a.loop, { start: 8, laenge: 2 });
  await fire('pointermove', { clientX: 700 });   // 2.4 beats: snaps to 2
  assert.deepEqual(a.loop, { start: 8, laenge: 2 });
  assert.match(document.querySelector('.wave-drag').textContent, /OUT .* 2 beats/);
  assert.deepEqual(calls('/deck/loop'), []);
  await fire('pointerup', { clientX: 700 });
  await quiet();
  assert.deepEqual(calls('/deck/loop'), [{ deck: 1, edge: 'out', quell_beat: 10, raster: 4 }]);
  assert.equal(a.ziehBasis, null, 'the wave follows the head again');
  assert.deepEqual(calls('/deck/scrub'), []);
});

test('the IN flag cannot pass OUT, Esc puts the loop back', async () => {
  const { a, fire, key } = deck({ loop: { start: 8, laenge: 4 } });
  await fire('pointerdown', { clientX: 501 });
  await fire('pointermove', { clientX: 1500 });
  assert.deepEqual(a.loop, { start: 11, laenge: 1 }, 'at least one step stays');
  key('Escape');
  assert.deepEqual(a.loop, { start: 8, laenge: 4 });
  await fire('pointerup', { clientX: 1500 });
  await quiet();
  assert.deepEqual(calls('/deck/loop'), []);
});

test('a click beside a loop flag with a wobble moves no edge: not without SNAP, not off the grid with SNAP', async () => {
  // off: a running loop, SNAP off; on: a loop whose OUT was set off the grid
  for (const [raster, loop, x] of [[0, { start: 8, laenge: 4 }, 973], [4, { start: 8, laenge: 3.7 }, 938]]) {
    const { a, fire } = deck({ status: 3, loop });
    a.rasterWahl = raster;
    await fire('pointerdown', { clientX: x });
    await fire('pointermove', { clientX: x + 2 });
    assert.deepEqual(a.loop, loop, `SNAP ${raster}: the loop keeps its length`);
    await fire('pointerup', { clientX: x + 2 });
    await quiet();
    assert.deepEqual(calls('/deck/loop'), []);
    assert.deepEqual(a.loop, loop);
    assert.deepEqual(calls('/deck/scrub'), []);
  }
});

test('the IN and OUT keys send the place under the head; IN lights until OUT', async () => {
  const { a } = deck({ beat: 8.2 });
  const [keyIn, keyOut] = ['in', 'out'].map((e) => document.querySelector(`[data-loopedge="${e}"]`));
  assert.equal(keyIn.textContent, 'IN'); assert.equal(keyOut.textContent, 'OUT');
  keyIn.click();
  await quiet();
  assert.deepEqual(calls('/deck/loop'), [{ deck: 1, edge: 'in', quell_beat: 8.2, raster: 4 }]);
  assert.equal(keyIn.classList.contains('an'), true);
  assert.deepEqual(a.loop, { in: 8 });
  const marks = hotcueMarken(a);
  assert.deepEqual(marks.map((m) => [m.text, m.frame]), [['IN', 8 * FPB]], 'the IN mark shows in the wave');
  keyOut.click();
  await quiet();
  assert.equal(calls('/deck/loop').at(-1).edge, 'out');
});

test('a loop of an odd length shows its beats beside the keys, its flags are marked IN and OUT', async () => {
  const { a } = deck({ loop: { start: 8, laenge: 6 } });
  const { showLoopKeys } = await import('../public/deck_wave_drag.js');
  showLoopKeys(1);
  const len = document.querySelector('[data-looplen]');
  assert.equal(len.hidden, false);
  assert.equal(len.textContent, '6 beats');
  // the number floats over the OUT key, out of the flow of the row: ROLL and the grid keys never move when it comes and goes
  assert.ok(len.parentElement.querySelector('[data-loopedge="out"]'), 'it sits in the box of the OUT key');
  assert.match(fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8'), /\.loopreihe \.loop-len \{[^}]*position: absolute/);
  assert.deepEqual(hotcueMarken(a).filter((m) => m.text).map((m) => m.text), ['IN', 'OUT']);
  a.loop = { start: 8, laenge: 4 };
  showLoopKeys(1);
  assert.equal(len.hidden, true, 'a length with its own key needs no number');
});
