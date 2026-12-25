// Open panel pages in a real Chrome (the DOM stand-in has no layout and no :has): a floating window with such a panel keeps the dock in reach, and the
// CONTROLLER mark stands on the group whose knobs a mapped controller really holds. Without google-chrome the tests are skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { starteSeite } from '../check/page_mock.mjs';
import { starteHarness, oeffneFlaeche } from '../check/panel_surfaces.mjs';

const skip = fs.existsSync('/usr/bin/google-chrome') ? false : 'no Chrome on this machine';

test('a floating window with a paged panel ends above the dock like every other window', { skip }, async (t) => {
  const s = await starteSeite({ breite: 1920, hoehe: 1080 });
  t.after(() => s.stoppe());
  await s.b.oeffne(s.url);
  const heights = await s.w(`(() => ['fp-mit-seiten', ''].map((cls) => {
    const f = document.createElement('div');
    f.className = 'w-fenster';
    f.innerHTML = '<div class="w-fenster-koerper"><div class="frontplatte ' + cls + '" style="height:2000px"></div></div>';
    document.querySelector('#werkbank').append(f);
    return getComputedStyle(f).maxHeight;
  }))()`);
  assert.deepEqual(heights, ['calc(100% - 230px)', 'calc(100% - 230px)']);
});

test('the CONTROLLER mark follows the mapped knobs: a mapping that holds only MOD knobs marks MOD, whatever page is chosen', { skip }, async (t) => {
  const h = await starteHarness({ graphen: '/nonexistent' });
  t.after(() => h.stoppe());
  const f = await oeffneFlaeche(h.url, 1920, 1080);
  t.after(() => f.stoppe());
  await f.messe('wavetable-reese');
  const marked = () => f.b.werte(`[...document.querySelectorAll('.fp-gruppe')].filter((g) => getComputedStyle(g.querySelector('.fp-greift-marke')).display !== 'none').map((g) => g.dataset.seite)`);
  assert.deepEqual(await marked(), ['main'], 'nothing mapped: the chosen page');
  await f.b.werte(`document.querySelector('.fp-gruppe[data-seite="mod"] .fp-zelle').dataset.ctl = 'P1'`);
  assert.deepEqual(await marked(), ['mod']);
  await f.b.werte(`document.querySelector('.fp-gruppe[data-seite="main"] .fp-knopf').dataset.ctl = '1'`);
  assert.deepEqual(await marked(), ['main', 'mod'], 'a mapping over both groups marks both');
});
