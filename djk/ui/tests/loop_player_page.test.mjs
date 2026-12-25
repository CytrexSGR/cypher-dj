// The loop player on the page at the moment M8 (plan L-P5, task 1): four tracks play, one waits, one records. Cell sizes with the library closed and open,
// the playing cells stay visible while the rows scroll, nothing overlaps at 1366 px. Headless Chrome against the page mock. Screenshots: set LP5_BILDER.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { starteSeite, bis, sei } from '../check/page_mock.mjs';
import { momentSkript } from '../check/page_moments.mjs';
import { pultFencedLoopTracks } from '../public/pult.js';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const bilder = process.env.LP5_BILDER ?? null;
const PRUEFUNG = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'check', 'layout_check.js'), 'utf8');
const bild = async (s, name) => { if (bilder) await s.b.bild(path.join(bilder, `${name}.png`)); };
const ruhe = (ms = 400) => new Promise((r) => setTimeout(r, ms));
const libZu = async (s, zu) => { if ((await s.w(`document.body.classList.contains('lib-zu')`)) !== zu) await s.b.klick('#schublade'); await sei(s, `document.body.classList.contains('lib-zu')`, zu, 'library'); };

async function mitSeite(f, { breite = 2560, hoehe = 1440 } = {}) {
  const s = await starteSeite({ breite, hoehe });
  try {
    await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: momentSkript('M8') });
    await s.b.oeffne(s.url);
    assert.equal(await bis(s, `document.querySelectorAll('.ld-spur .zelle.spielt').length`, (v) => v === 4, 20000), 4, 'four cells play');
    await ruhe();
    await f(s);
  } finally { await s.stoppe(); }
}

// every row of every track: its height, and for a playing or waiting cell whether it lies inside its scrolling box
const ROWS = `(() => [...document.querySelectorAll('.ld-spur .zellen')].flatMap((box) => { const b = box.getBoundingClientRect();
  return [...box.querySelectorAll('.zelle')].map((z) => { const r = z.getBoundingClientRect(); return { h: r.height, live: z.matches('.spielt, .wartet'),
    inside: r.top >= b.top - 1 && r.bottom <= b.bottom + 1 }; }); }))()`;
const SCENES = `[...document.querySelectorAll('.ld-szene')].map((k) => k.getBoundingClientRect().height)`;

test('the moment shows eight tracks, one waiting cell and the recording on channel C', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(async (s) => {
    assert.equal(await s.w(`document.querySelectorAll('.ld-spur').length`), pultFencedLoopTracks);
    assert.equal(await s.w(`document.querySelectorAll('.ld-spur .zelle.wartet').length`), 1);
    assert.equal(await bis(s, `document.querySelector('.zug[data-kanalzug="pad/1"] .rec-status')?.textContent`, (v) => v === '2 / 4 BARS'), '2 / 4 BARS');
    await sei(s, `[...document.querySelectorAll('.ld-spur')].map((e, i) => (e.dataset.nimmtAuf ? i + 1 : null)).filter(Boolean)`, [5], 'the track the recording runs into is marked');
    assert.deepEqual(s.b.konsole.filter((k) => k.typ === 'exception').map((k) => k.text), []);
  });
});

for (const zu of [true, false]) {
  test(`at 2560 x 1440 with the library ${zu ? 'closed' : 'open'} every cell is at least 14 px high and what plays is in view`, { skip: !CHROME && 'no Chrome' }, async () => {
    await mitSeite(async (s) => {
      await libZu(s, zu);
      await ruhe();
      await bild(s, `lp-2560-lib-${zu ? 'closed' : 'open'}`);
      const rows = await s.w(ROWS);
      assert.deepEqual(rows.filter((r) => r.h < 13.9), [], 'cells under 14 px');
      assert.deepEqual(rows.filter((r) => r.live && !r.inside), [], 'a playing or waiting cell out of view');
      assert.deepEqual((await s.w(SCENES)).filter((h) => h < 13.9), [], 'scene keys under 14 px');
    });
  });
}

// The library is open on both target screens (the state the page starts in): the player keeps enough rows and is on the screen without scrolling.
const PLAYER = `(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(), p = document.querySelector('#pult'), box = document.querySelector('.ld-spur .zellen'), b = box.getBoundingClientRect();
  return { bottom: r('#loop-player').bottom, top: r('#loop-player').top, pult: r('#pult').bottom, lib: r('#bestand').top, libHeight: r('#bestand').height, scroll: p.scrollHeight - p.clientHeight,
    rows: [...box.querySelectorAll('.zelle')].filter((z) => { const x = z.getBoundingClientRect(); return x.top >= b.top - 1 && x.bottom <= b.bottom + 1; }).length,
    zugCut: [...document.querySelectorAll('#mischer > .zug, #mischer-unten > .zug, #fxmitte')].filter((z) => z.getClientRects().length && z.scrollHeight > z.clientHeight + 1).length }; })()`;
for (const [breite, hoehe, reihen] of [[2560, 1440, 5], [1920, 1080, 2]]) {
  test(`at ${breite} x ${hoehe}, library open: the player is on the screen without scrolling, at least ${reihen} rows, library and strips usable`, { skip: !CHROME && 'no Chrome' }, async () => {
    await mitSeite(async (s) => {
      await libZu(s, false);
      await ruhe();
      await bild(s, `lp-${breite}-open`);
      const m = await s.w(PLAYER);
      assert.ok(m.bottom <= m.pult + 1 && m.bottom <= m.lib && m.top >= 0, `player inside its grid and above the library: ${JSON.stringify(m)}`);
      assert.equal(m.scroll, 0, 'the place grid does not scroll');
      assert.ok(m.rows >= reihen, `rows in view: ${m.rows}`);
      assert.ok(m.libHeight >= 140, `the library keeps its room: ${m.libHeight}`);
      assert.equal(m.zugCut, 0, 'no channel strip is cut off');
    }, { breite, hoehe });
  });
}

// STRIP adds a row to the flat player. On a high screen it fits into the band, on a low one the band grows; the middle of the mixer is never cut for it.
for (const [breite, hoehe, zu] of [[2560, 1390, false], [2560, 1440, false], [2560, 1300, true], [1920, 1080, true]]) {
  test(`at ${breite} x ${hoehe}, library ${zu ? 'closed' : 'open'}: STRIP leaves clip rows in view and the mixer as it was`, { skip: !CHROME && 'no Chrome' }, async () => {
    await mitSeite(async (s) => {
      await libZu(s, zu);
      await ruhe();
      const before = await s.w(PLAYER);
      await s.w(`[...document.querySelectorAll('.loopdeck button')].find((b) => b.textContent === 'STRIP').click(), 0`);
      await ruhe();
      await bild(s, `lp-${breite}-${hoehe}-strip`);
      const m = await s.w(PLAYER);
      assert.ok(m.rows >= 1, `rows in view: ${m.rows}`);
      assert.ok(m.zugCut <= before.zugCut, `strips or the mixer's middle cut off: ${before.zugCut} before, ${m.zugCut} with STRIP`);
    }, { breite, hoehe });
  });
}

test('STRIP opens the track strips and the large view shows the eight tracks',{ skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(async (s) => {
    await libZu(s, true);
    await s.w(`[...document.querySelectorAll('.loopdeck button')].find((b) => b.textContent === 'STRIP').click(), 0`);
    await ruhe();
    await bild(s, 'lp-2560-strip');
    await s.w(`document.querySelector('.loopdeck .ld-gross').click(), 0`);
    assert.equal(await bis(s, `document.querySelectorAll('.ldg-spalten > *').length`, (v) => v === pultFencedLoopTracks), pultFencedLoopTracks);
    await ruhe();
    await bild(s, 'lp-2560-large');
  });
});

for (const [breite, hoehe] of [[1920, 1080], [1366, 768]]) {
  test(`at ${breite} x ${hoehe} the player overlaps nothing and its head is not cut off`, { skip: !CHROME && 'no Chrome' }, async () => {
    await mitSeite(async (s) => {
      for (const zu of [true, false]) {
        await libZu(s, zu);
        await s.w(`document.querySelector('#loop-player').scrollIntoView({ block: 'center' }), 0`);
        await ruhe();
        await bild(s, `lp-${breite}-lib-${zu ? 'closed' : 'open'}`);
        const inside = `(() => { const p = document.querySelector('#loop-player').getBoundingClientRect(); return [...document.querySelectorAll('.ld-kopfzeile button, .ld-fuss button, .ld-spur .stopp')]
          .filter((k) => k.getClientRects().length).filter((k) => { const r = k.getBoundingClientRect(); return r.left < p.left - 1 || r.right > p.right + 1 || r.top < p.top - 1 || r.bottom > p.bottom + 1; })
          .map((k) => k.className + ' ' + k.textContent); })()`;
        assert.deepEqual(await s.w(inside), [], `cut off, library ${zu ? 'closed' : 'open'}`);
        assert.deepEqual((await s.w(`(() => { ${PRUEFUNG}; return layoutPruefung(document, {}); })()`)).ueberlappt, [], `overlap, library ${zu ? 'closed' : 'open'}`);
      }
    }, { breite, hoehe });
  });
}
