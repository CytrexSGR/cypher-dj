// The sequence block of a compact machine place in a real Chrome (the DOM stand-in has no layout). Andreas: the block looked clearly bigger than the head,
// the knob row and the play-in bar. Budget: the block must not fill the rest of the place; cells and the roll have a height cap, the controls keep their size,
// nothing scrolls. Measured before the change at 1920 x 1080 (place 307 px): RB cells 55 px, TAKT rows 18 px, LOWLINE block 202 px; at 2560 x 1440 (428 px):
// 116 px, 34 px, 323 px. The page runs against the stub of four places (check/deck_sequenz_stub.mjs). Without google-chrome the test is skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { starteSeite, bis } from '../check/page_mock.mjs';
import { bauStub, vorherSkript } from '../check/deck_sequenz_stub.mjs';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const MESSEN = `(() => [...document.querySelectorAll('.maschplatz')].filter((p) => p.getClientRects().length).map((p) => {   // the places on the screen (U3: not those of the other bank)
  const h = (e) => (e ? e.getBoundingClientRect().height : 0);
  const kopf = p.querySelector('.ma-kopf'), seq = p.querySelector('.ma-seq'), sz = seq.querySelector('.sz'), rolle = seq.querySelector('.ma-rolle');
  return { n: p.dataset.maschine, box: h(p), kopf: h(kopf), seq: h(seq), zelle: h(sz), rolle: h(rolle), scroll: p.scrollHeight - p.clientHeight,
    vorn: seq.getBoundingClientRect().bottom <= p.getBoundingClientRect().bottom + 1 };
}))()`;

async function messe(t, breite, hoehe) {
  const s = await starteSeite({ breite, hoehe });
  t.after(() => s.stoppe());
  await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: vorherSkript(bauStub()) });
  await s.b.oeffne(s.url);
  await bis(s, `document.querySelectorAll('.maschplatz:not([hidden]) .ma-seq:not([hidden]) :is(.sz, .ma-rolle-note)').length`, (v) => v >= 4);
  await new Promise((r) => setTimeout(r, 400));
  return { s, plaetze: await s.w(MESSEN) };
}

for (const [breite, hoehe] of [[1920, 1080], [2560, 1440]]) {
  test(`deck sequence block stays light against the controls at ${breite} x ${hoehe}`, { skip: !CHROME && 'no google-chrome' }, async (t) => {
    const { plaetze } = await messe(t, breite, hoehe);
    const von = (n) => plaetze.find((p) => p.n === String(n));
    for (const p of plaetze) {
      assert.ok(p.seq <= p.box * 0.5, `place ${p.n}: the sequence block takes ${Math.round((100 * p.seq) / p.box)} % of the place (${p.seq} of ${p.box} px), the cap is 50 %`);
      assert.ok(p.scroll <= 0, `place ${p.n}: the place scrolls by ${p.scroll} px`);
    }
    assert.ok(von(1).zelle <= 38, `RB cell ${von(1).zelle} px, the cap is 38 px`);
    assert.ok(von(2).zelle <= 16, `TAKT row ${von(2).zelle} px, the cap is 16 px`);
    assert.ok(von(3).rolle <= 120 && von(3).rolle >= 64, `LOWLINE roll ${von(3).rolle} px, wanted 64 to 120 px`);
    assert.ok(von(4).rolle <= 120 && von(4).rolle >= 64, `RAWLINE roll ${von(4).rolle} px, wanted 64 to 120 px`);
  });
}

// 1366 x 768 is not optimised but must not break: the TAKT place is low there, so it may scroll inside itself, but its track labels must stay legible (a row is at
// least 12 px, no label reaches into the next row and none is clipped in its own row). At 1366 the labels KICK / SNARE / CHAT overlapped before.
const ZEILEN = `(() => [...document.querySelectorAll('.maschplatz[data-maschine="2"] .ma-seq .sz-zeile')].map((z) => { const e = z.querySelector('.sz-kopf'), k = e.getBoundingClientRect(), c = z.querySelector('.sz').getBoundingClientRect(); return { k0: k.top, k1: k.bottom, c: c.height, t: e.textContent, schnitt: e.scrollHeight - e.clientHeight }; }))()`;
test('the small laptop screen 1366 x 768 does not break: the block shrinks, the track labels do not overlap', { skip: !CHROME && 'no google-chrome' }, async (t) => {
  const { s, plaetze } = await messe(t, 1366, 768);
  assert.equal(plaetze.length, 4, 'the four machine places of the stub show');
  for (const p of plaetze) assert.ok(p.seq > 0 && p.vorn, `place ${p.n}: the block (${p.seq} px) must lie inside the place`);
  const z = await s.w(ZEILEN);
  assert.ok(z.length >= 8, `${z.length} TAKT rows`);
  z.forEach((r, i) => {
    assert.ok(r.c >= 12, `TAKT row ${i + 1} is ${r.c} px high, the floor is 12 px`);
    assert.ok(r.schnitt <= 0, `label ${r.t} is cut off by ${r.schnitt} px at the bottom (the glyphs must fit the ${r.c} px row)`);
    if (i > 0) assert.ok(z[i - 1].k1 <= r.k0 + 0.5, `label ${i} reaches into label ${i + 1} (${z[i - 1].k1} > ${r.k0})`);
  });
});

// Real pointer and key events against the stub that answers like the server (the cell back in the answer). A click writes exactly ONE diff, a vertical drag
// exactly one write at the end of the gesture, and Ctrl+Z right after a click on a step (the focus is wherever the click left it) takes the edit back.
const markiere = (s, platz, regel, id) => s.w(`(() => { const e = [...document.querySelectorAll('.maschplatz[data-maschine="${platz}"] .ma-seq ${regel}')][0]; if (!e) return false; e.id = ${JSON.stringify(id)}; return true; })()`);
const schreiber = (s) => s.w('window.__posts.map((p) => [p[0], p[1].platz, p[1].spur])');
const still = (s, ms = 500) => new Promise((r) => setTimeout(r, ms)).then(() => s.w('window.__posts.length'));   // the number of writes after the page was quiet

test('real Chrome: a click on a compact TAKT cell writes exactly one note diff and the cell lights', { skip: !CHROME && 'no google-chrome' }, async (t) => {
  const { s } = await messe(t, 1920, 1080);
  assert.ok(await markiere(s, 2, '.sz:not(.an)', 'z-leer'), 'an empty TAKT cell');
  await s.b.klick('#z-leer');
  await bis(s, 'window.__posts.length', (v) => v >= 1, 4000);
  assert.equal(await still(s), 1, `one click must write one diff: ${JSON.stringify(await schreiber(s))}`);
  const [pfad, platz] = (await schreiber(s))[0];
  assert.deepEqual([pfad, platz], ['/maschine/noten', 2]);
  assert.ok(await s.w(`document.querySelector('#z-leer').classList.contains('an')`), 'the cell shows the trig');
});

test('real Chrome: a vertical drag on a set TAKT cell writes once, at the end of the gesture', { skip: !CHROME && 'no google-chrome' }, async (t) => {
  const { s } = await messe(t, 1920, 1080);
  assert.ok(await markiere(s, 2, '.sz.an', 'z-an'), 'a set TAKT cell');
  await s.b.ziehe('#z-an', 0, -12);
  await bis(s, 'window.__posts.length', (v) => v >= 1, 4000);
  assert.equal(await still(s), 1, `one drag must write once: ${JSON.stringify(await schreiber(s))}`);
});

test('real Chrome: Ctrl+Z after a click on a step takes the edit back (the click leaves the focus on the place)', { skip: !CHROME && 'no google-chrome' }, async (t) => {
  const { s } = await messe(t, 1920, 1080);
  assert.ok(await markiere(s, 2, '.sz:not(.an)', 'z-leer'), 'an empty TAKT cell');
  const noten = () => s.w(`JSON.stringify(window.__posts.map((p) => [p[1].weg?.length, p[1].dazu?.length]))`);
  await s.b.klick('#z-leer');
  await bis(s, 'window.__posts.length', (v) => v >= 1, 4000);
  await still(s);
  const fokus = await s.w(`(() => { const a = document.activeElement; return a && a.closest ? !!a.closest('.maschplatz[data-maschine="2"]') : false; })()`);
  assert.ok(fokus, 'after a click on a cell the focus lies in its place, not on the body');
  await s.b.taste('z', 'KeyZ', 2);   // ctrl
  await bis(s, 'window.__posts.length', (v) => v >= 2, 4000);
  assert.equal(await still(s), 2, `Ctrl+Z must write exactly one more diff: ${await noten()}`);
  const [, rueck] = await s.w('window.__posts[1]');
  assert.ok(rueck.weg.length === 1 && rueck.dazu.length === 0, `the undo takes the added trig out again: ${JSON.stringify(rueck)}`);
  assert.ok(!(await s.w(`document.querySelector('#z-leer').classList.contains('an')`)), 'the cell is off again');
  // REDO with Ctrl+Shift+Z puts it back
  await s.b.taste('z', 'KeyZ', 2 | 8);
  await bis(s, 'window.__posts.length', (v) => v >= 3, 4000);
  assert.equal(await still(s), 3, 'Ctrl+Shift+Z writes the trig again');
});
