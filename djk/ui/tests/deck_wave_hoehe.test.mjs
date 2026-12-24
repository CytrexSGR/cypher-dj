// The oscilloscope of a machine place in a real Chrome (the DOM stand-in has no layout): with WAVE on, no place may scroll and the sequence window keeps
// its floor, the picture says its full height, and no line of it is cut off, compact and in the pop-up. The page runs against the stub of four places
// (check/deck_sequenz_stub.mjs) with a standing signal at /scope/samples. Without google-chrome the test is skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { starteSeite, bis, warte } from '../check/page_mock.mjs';
import { bauStub, vorherSkript } from '../check/deck_sequenz_stub.mjs';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
// every point is a mono sine at -5 dB: the stereo line reads "+1.00" and an empty width, the longest it gets
const SIGNAL = `(() => {
  for (const n of [1, 2, 3, 4]) localStorage.setItem('djk-wave-' + n, '1');
  const wave = btoa(String.fromCharCode(...new Uint8Array(Int16Array.from({ length: 512 }, (_, i) => Math.round(32767 * Math.sin(i / 40))).buffer)));
  const below = window.fetch.bind(window);
  let w = 0;
  window.fetch = (u, o) => {
    if (!String(u).includes('/scope/samples')) return below(u, o);
    const scope = { hz: 110, note: 'A1', cents: 0, periods: 2, span_ms: 18.2, scale: 0.55, l: wave, r: wave };
    return Promise.resolve(new Response(JSON.stringify({ state: 'live', w: ++w, silent: false, peak_db: -5.2, rms_db: -9, scope,
      stereo: { correlation: 1, width_db: -200, vector: '' }, spectrum: null }), { status: 200, headers: { 'content-type': 'application/json' } }));
  };
})();`;

const PICTURE = `const picture = (wv) => {
  const cut = (e) => e.scrollWidth > e.parentElement.clientWidth || e.offsetWidth > e.parentElement.clientWidth;
  const box = (cls) => wv.querySelector(cls);
  const r = (cls) => box(cls).getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(box('.wv-corr'));
  const text = range.getBoundingClientRect(), side = r('.wv-side');
  const scale = r('.wv-scale'), read = r('.wv-read'), name = r('.wv-name'), main = r('.wv-main');
  const meet = (a, b) => a.width > 0 && b.width > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  return { height: main.height, corr: box('.wv-corr').textContent, corrIn: text.left >= side.left && text.right <= side.right, corrCut: cut(box('.wv-corr')),
    scale: box('.wv-scale').textContent, scaleShown: scale.width > 0 && scale.height > 0, scaleMeets: meet(scale, read) || meet(scale, name),
    namesMeet: meet(name, read),
    readIn: read.left >= main.left && read.right <= main.right };
};`;
const PLACES = `(() => { ${PICTURE} return [...document.querySelectorAll('.maschplatz')].filter((p) => p.getClientRects().length).map((p) => {
  const roll = p.querySelector('.ma-seq .ma-rolle'), wv = p.querySelector('.ma-wave .wv');
  return { n: p.dataset.maschine, scroll: p.scrollHeight - p.clientHeight, roll: roll ? roll.getBoundingClientRect().height : null,
    wave: wv && wv.getClientRects().length ? picture(wv) : null };
}); })()`;

async function page(t, width, height) {
  const s = await starteSeite({ breite: width, hoehe: height });
  t.after(() => s.stoppe());
  await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: vorherSkript(bauStub()) + SIGNAL });
  await s.b.oeffne(s.url);
  await bis(s, `[...document.querySelectorAll('.maschplatz:not([hidden]) .ma-wave .wv-corr')].filter((e) => e.textContent).length`, (v) => v >= 2);
  await warte(600);
  return s;
}

for (const [width, height] of [[1920, 1080], [2560, 1440]]) {
  test(`WAVE on in every machine place at ${width} x ${height}: nothing scrolls, nothing is cut off`, { skip: !CHROME && 'no google-chrome' }, async (t) => {
    const s = await page(t, width, height);
    const places = await s.w(PLACES);
    assert.equal(places.length, 4);
    for (const p of places) {
      assert.ok(p.scroll <= 0, `place ${p.n}: the place scrolls by ${p.scroll} px`);
      if (p.roll !== null) assert.ok(p.roll >= 64, `place ${p.n}: the note roll is ${p.roll} px, the floor is 64 px`);
      assert.ok(p.wave && p.wave.height >= 34, `place ${p.n}: the picture is ${p.wave?.height} px high`);   // 36 px minus its border
    }
    const live = places.filter((p) => p.wave.corr);
    assert.equal(live.length, 2, 'two points are live at a time');
    for (const p of live) {
      assert.ok(p.wave.corrIn && !p.wave.corrCut, `place ${p.n}: the stereo line "${p.wave.corr}" is cut off`);
      assert.ok(p.wave.scaleShown && /dB/.test(p.wave.scale), `place ${p.n}: the full height is not said (${p.wave.scale})`);
      assert.ok(!p.wave.scaleMeets && p.wave.readIn, `place ${p.n}: the words of the picture lie on each other`);
    }
  });
}

test('the narrow places of 1366 x 768 do not break: the words of a picture stay apart', { skip: !CHROME && 'no google-chrome' }, async (t) => {
  const s = await page(t, 1366, 768);
  for (const p of (await s.w(PLACES)).filter((x) => x.wave.corr)) {
    assert.ok(!p.wave.scaleMeets && p.wave.corrIn && !p.wave.namesMeet, `place ${p.n}: name, full height, readout and stereo line lie on each other`);
  }
});

test('the large picture of the pop-up shows its whole stereo line', { skip: !CHROME && 'no google-chrome' }, async (t) => {
  const s = await page(t, 1920, 1080);
  await s.b.klick('.maschplatz[data-maschine="3"] .ma-gross');
  await bis(s, `document.querySelector('.ma-wave-large .wv-corr')?.textContent`);
  await warte(400);
  const p = await s.w(`(() => { ${PICTURE} return picture(document.querySelector('.ma-wave-large .wv')); })()`);
  assert.match(p.corr, /WIDTH/);
  assert.ok(p.corrIn && !p.corrCut, `the stereo line "${p.corr}" is cut off`);
  assert.ok(p.scaleShown && !p.scaleMeets);
});
