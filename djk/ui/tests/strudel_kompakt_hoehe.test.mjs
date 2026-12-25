// The compact Strudel deck in a real Chrome (the DOM stand-in has no layout): at 1366 x 768 the box is 212 px high with the library open and 265 px with it closed.
// In both, and at 1920 x 1080, every stream (1 drums, 2 and 3 with an instrument) must show chips, code, transport, the sound card and the strip without any
// scrolling of the box (rule 4 of bedien/README.md: no live control behind a scroll), the transport in ONE row and the stream chips in ONE row.
// The page runs against the project stub (check/page_mock.mjs); a script answers /graphen and /strudel. Without a project the strip has no PAN, sends and M
// (the slot row is built from the track), which does not change a height. Without google-chrome the test is skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { starteSeite, bis } from '../check/page_mock.mjs';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const GRAPHEN = [{ name: 'keys-bell', art: 'instrument', kategorie: 'keys', prinzip: 'fm', regler_namen: { 1: 'Index', 2: 'Decay', 3: 'Hall mix', 4: 'Delay time' } }];
const MUSTER = { 1: 's("bd*4, ~ sd ~ sd, hh*8").bank("RolandTR909").gain(.9)', 2: 'note("c2 [c2 eb2] g1 bb1").s("sawtooth").lpf(sine.range(300,1200).slow(4)).gain(.8)', 3: 'n("0 2 4 7 4 2").scale("c:minor").s("triangle").delay(.4).room(.5).slow(2)' };
const VORHER = `(() => {
  const f = window.fetch.bind(window);
  const json = (j) => Promise.resolve(new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } }));
  const muster = ${JSON.stringify(MUSTER)};
  window.fetch = (u, o = {}) => {
    const w = String(u).replace(location.origin, '');
    if (w === '/graphen') return json({ graphen: ${JSON.stringify(GRAPHEN)}, geladen: { 'erz/2': 'keys-bell', 'erz/3': 'keys-bell' } });
    const m = /^\\/strudel\\?strom=(\\d)/.exec(w);
    if (m && muster[m[1]]) return json({ text: muster[m[1]], von: 'cypher', zeit: Date.now() - 60000, bezeichnung: null, status: { nr: 4, ab_beat: 40592, fehler: null, taub: [], taub_muster: 4, taub_gruende: {}, noten: 'kit', zeit: Date.now() }, autonom: true });
    return f(u, o);
  };
})();`;

// what the page shows of the chosen stream, measured in the page
const MESSEN = `(() => {
  const d = document.querySelector('#deck-c'), dr = d.getBoundingClientRect(), box = d.querySelector('.instanzen'), z = d.querySelector('.instanz:not([hidden]):not(.sb-weg)');   // the chosen stream: a wide module keeps every row
  const r = (e) => { const b = e.getBoundingClientRect(); return { y: b.y, h: b.height, x: b.x, w: b.width, b: b.bottom, r: b.right }; };
  const sichtbar = (e) => e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().width > 0;
  const bedienung = [...z.querySelectorAll('.knopf, .pfl, .fxzuweisung button, .regler.senkrecht, .graphplatz *, [data-synth-oeffnen], .musterzeile button, .muster-feld')].filter(sichtbar);
  const raus = bedienung.filter((e) => { const b = e.getBoundingClientRect(); return b.bottom > dr.bottom - 1 || b.right > dr.right || b.y < dr.y; }).map((e) => String(e.className).slice(0, 30));
  const hscroll = [d, box, z, ...z.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(e).overflowX)).map((e) => String(e.className).slice(0, 30));
  const knoepfe = [...z.querySelectorAll('.zug .knopf, .sound-knopf .knopf')].filter(sichtbar).length;
  const tasten = [...z.querySelectorAll('.musterzeile .muster-auto, .musterzeile .muster-senden, .musterzeile .muster-stopp, .musterzeile .muster-zurueck, .musterzeile .muster-sichern')].filter(sichtbar).map((e) => Math.round(e.getBoundingClientRect().y));
  const chips = [...d.querySelectorAll('.strom-reiter-tab')].map((e) => Math.round(e.getBoundingClientRect().y));
  const code = z.querySelector('.muster-feld');
  return { box: dr.height, vscroll: box.scrollHeight - box.clientHeight, raus, hscroll, knoepfe, tasten, chips, codeH: code.getBoundingClientRect().height, codeZeile: parseFloat(getComputedStyle(code).lineHeight),
    chipH: r(d.querySelector('.strom-reiter-tab')).h, transport: r(z.querySelector('.musterzeile')), sound: r(z.querySelector('.sound-stimme')), zug: r(z.querySelector('.zug')),
    menu: z.querySelector('.sound-stimme .graphplatz') ? sichtbar(z.querySelector('.sound-stimme .graphplatz')) : null,
    hiddenRack: [...z.querySelectorAll('.rack-kompakt[hidden]')].filter(sichtbar).length };
})()`;

async function seite(t, breite, hoehe) {
  const s = await starteSeite({ breite, hoehe });
  t.after(() => s.stoppe());
  await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: VORHER });
  await s.b.oeffne(s.url);
  await bis(s, `!!document.querySelector('#deck-c .strom-reiter-tab[data-strom-reiter="3"]')`);
  return s;
}
async function pruefe(s, name, mindestCode) {
  for (const n of [1, 2, 3]) {
    await s.w(`document.querySelector('.strom-reiter-tab[data-strom-reiter="${n}"]').click()`);
    await bis(s, `document.querySelector('#deck-c .instanz:not([hidden]):not(.sb-weg)')?.dataset.strom === '${n}' && document.querySelector('.instanz:not([hidden]):not(.sb-weg) .muster-feld').value.length > 0`);
    if (n > 1) await bis(s, `document.querySelectorAll('.instanz:not([hidden]):not(.sb-weg) .sound-knopf .knopf').length === 4`);
    await new Promise((r) => setTimeout(r, 120));
    const m = await s.w(MESSEN);
    const wo = `${name}, stream ${n} (box ${Math.round(m.box)} px)`;
    assert.equal(m.vscroll, 0, `${wo}: the body scrolls by ${m.vscroll} px, so live controls lie behind a scroll`);
    assert.deepEqual(m.raus, [], `${wo}: controls outside the box`);
    assert.deepEqual(m.hscroll, [], `${wo}: horizontal scrolling`);
    assert.ok(m.knoepfe >= (n === 1 ? 5 : 9), `${wo}: ${m.knoepfe} knobs visible`);
    assert.equal(m.tasten.length, 5, `${wo}: AUTO PLAY STOP REVERT SAVE all visible`);
    assert.ok(Math.max(...m.tasten) - Math.min(...m.tasten) <= 2, `${wo}: the transport is not one row: ${m.tasten}`);
    assert.ok(Math.max(...m.chips) - Math.min(...m.chips) <= 2, `${wo}: the stream chips wrap: ${m.chips}`);
    assert.ok(m.chipH <= 24, `${wo}: chip ${m.chipH} px high`);
    assert.ok(m.codeH >= mindestCode, `${wo}: the code field is ${m.codeH} px high, wanted ${mindestCode}`);
    if (n > 1) assert.ok(m.menu, `${wo}: the instrument menu is visible`);
    assert.equal(m.hiddenRack, 0, `${wo}: a hidden drum rack strip still draws over the instrument heading`);
    assert.ok(Math.abs(m.sound.h - m.zug.h) <= 3, `${wo}: sound card ${m.sound.h} px, strip ${m.zug.h} px: the band is two heights`);
  }
}

test('1366 x 768, library open (box 212 px): every stream shows its controls without scrolling, code of 2 lines', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const s = await seite(t, 1366, 768);
  await bis(s, `document.body.classList.contains('lib-zu') || !!document.querySelector('#schublade')`);
  if (await s.w(`document.body.classList.contains('lib-zu')`)) await s.w(`document.querySelector('#schublade').click()`);
  await bis(s, `!document.body.classList.contains('lib-zu')`);
  await new Promise((r) => setTimeout(r, 200));
  await pruefe(s, '1366 library open', 40);
});

test('1366 x 768, library closed (box 265 px): the same, code of 4 lines', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const s = await seite(t, 1366, 768);
  if (!(await s.w(`document.body.classList.contains('lib-zu')`))) await s.w(`document.querySelector('#schublade').click()`);
  await bis(s, `document.body.classList.contains('lib-zu')`);
  await new Promise((r) => setTimeout(r, 200));
  await pruefe(s, '1366 library closed', 80);
});

// At 1920 the module is wide enough for the strip bank: every stream's strip stands below the code (no knob behind a tab), and the code keeps two lines.
// The large view is where a longer pattern is written.
test('1920 x 1080: the same, with the strips of all streams below a code field of two lines', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const s = await seite(t, 1920, 1080);
  await pruefe(s, '1920', 36);
  const offen = await s.w(`[...document.querySelectorAll('#deck-c .instanz:not([hidden]) .zug .knopf')].filter((k) => k.getBoundingClientRect().height > 0).length`);
  assert.ok(offen >= 15, `${offen} strip knobs of three streams in view`);
  // the names under the sound knobs are read in full, in the chosen row and in the others
  const cut = await s.w(`[...document.querySelectorAll('#deck-c .instanz .sound-knopf span')].filter((n) => n.offsetParent && n.scrollWidth > n.clientWidth).map((n) => n.closest('.sound-stimme').dataset.sound + ' ' + n.textContent)`);
  assert.deepEqual(cut, [], 'cut names of sound knobs');
});
