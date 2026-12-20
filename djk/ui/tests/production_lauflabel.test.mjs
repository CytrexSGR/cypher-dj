// t_b81cdd39: the run label of the PRODUCTION transport bar ("Analysing · n s") floats outside the row, so it coming and going neither changes the height of the bar
// nor moves a key to another row. Seen at 1501 px (119 px high idle, 110 px while running), at 1600 px the other way round. The run is a real one for the page: the stand-in
// reports it as ausgabe_lauf, the page polls it and writes the label itself (no text pushed into the element). 1366 only has to stay as it was (no jump there either).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { starteSeite, neuesProjekt } from '../check/page_mock.mjs';

const KLEIN = { skip: !fs.existsSync('/usr/bin/google-chrome') && 'no google-chrome' };
const LANG = 'A very long project name for a set that nobody can remember fully';

for (const breite of [1366, 1500, 1501, 1600, 1920]) {
  test(`page ${breite} px: the transport bar keeps its height and its keys while the run label comes and goes`, KLEIN, async (t) => {
    const s = await starteSeite({ breite, hoehe: 900 });
    t.after(() => s.stoppe());
    await s.oeffne(); await s.saat(neuesProjekt(LANG.slice(0, 60)));
    const stand = () => s.w(`(() => { const bar = document.querySelector('.p-transport'); const r = bar.getBoundingClientRect();
      const tasten = [...bar.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => { const q = b.getBoundingClientRect(); return b.textContent.trim() + '@' + Math.round(q.y); });   // name and row (a few px of x drift come from other texts of the bar, e.g. the core status)
      const o = document.querySelector('.p-ausgabe-text');
      return { hoehe: Math.round(r.height), tasten, text: o.textContent, schwebt: getComputedStyle(o).position === 'absolute' }; })()`);
    const kernSteht = async (was) => assert.ok(await s.bis(async () => (await s.w(`document.querySelector('.p-kern').textContent`)) !== '', 8000), `the core status text stands before the ${was} snapshot`);
    // the core status (.p-kern) is filled by the page after its first poll and widens the bar's content: take a snapshot only once it stands (after the reload too),
    // else a slow machine records it empty on one side and the other snapshot wraps a key (t_b81cdd39 review: 1366 px failed 3 of 4 runs under load)
    await kernSteht('idle');
    const ruhe = await stand();
    assert.equal(ruhe.text, '', 'idle: no label');
    await s.post('/attrappe/lauf', { art: 'analyse' });
    await s.oeffne();   // a reload in the middle of a run: the page reads ausgabe_lauf from /proj/aktuell and polls it until it ends
    assert.ok(await s.bis(async () => /^Analysing/.test((await stand()).text), 8000), 'the page shows the run label of the stand-in run');
    await kernSteht('run');
    const lauf = await stand();
    assert.equal(lauf.hoehe, ruhe.hoehe, 'same bar height while the label shows');
    assert.deepEqual(lauf.tasten, ruhe.tasten, 'every key of the bar stays in its row');
    // the label is readable: it lies inside the page and has width
    const q = await s.w(`(() => { const r = document.querySelector('.p-ausgabe-text').getBoundingClientRect(); return { w: r.width, rechts: r.right <= innerWidth, unten: r.bottom <= innerHeight }; })()`);
    assert.ok(q.w > 40 && q.rechts && q.unten, `the label is on screen: ${JSON.stringify(q)}`);
    assert.equal(lauf.schwebt, true, 'the run label floats');
    await s.post('/attrappe/lauf', { art: null });
    assert.ok(await s.bis(async () => (await stand()).text === '', 8000), 'the label goes with the run');
    assert.deepEqual(await stand(), ruhe, 'and the bar is as before the run');
  });
}
