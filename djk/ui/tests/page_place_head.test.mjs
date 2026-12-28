// The head of a Track place: an open channel adds "A is open: close it to switch"; the track name must stay readable beside it, and the hint
// must not be left as a stray first letter.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { starteSeite, bis } from '../check/page_mock.mjs';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const HINT = 'A is open: close it to switch';
const MEASURE = `(() => { const k = document.querySelector('.platzkopf[data-platz-kopf="1"]'), n = k.querySelector('[data-platz-text]'), h = k.querySelector('[data-platz-hinweis]');
  n.textContent = 'TRACK A · Tour Track One · 8A · 128'; h.textContent = '${HINT}';
  const text = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
  const hb = h.getBoundingClientRect(), ht = text(h), shown = ht.top < hb.bottom - 1 && hb.width > 0;
  const chips = [...k.querySelectorAll('[data-platz-typ]')].map((b) => b.getBoundingClientRect()).filter((r) => r.width > 0);
  const dot = getComputedStyle(h).fontSize === '0px';   // a narrow head: the sentence is the tooltip, a dot stands for it
  return { cut: text(n).width - n.getBoundingClientRect().width, hint: dot ? 'dot' : shown ? (ht.width <= hb.width + 0.5 ? 'whole' : 'cut') : 'none', hintWidth: hb.width, head: k.getBoundingClientRect().width,
    inside: chips.every((r) => r.right <= k.getBoundingClientRect().right + 1), chips: chips.length }; })()`;

// GRAB stands in the head of a place that holds a SEQ deck, a module or a machine. A track head has no room left for it (measured at 1920: the name was
// cut by 46 px), so a track deck carries the key beside BEAT
test('place head: GRAB on a SEQ and a module place opens the menu of that place; a track deck has its GRAB key beside BEAT', { skip: !CHROME && 'no google-chrome' }, async (t) => {
  const s = await starteSeite({ breite: 1920, hoehe: 1080 });
  t.after(() => s.stoppe());
  await s.b.oeffne(s.url);
  await bis(s, `document.querySelector('[data-platz-grab="2"]')?.hidden === false`, (v) => v === true);
  assert.deepEqual(await s.w(`[1, 2, 3].map((n) => document.querySelector('[data-platz-grab="' + n + '"]').hidden)`), [true, false, false]);
  assert.deepEqual(await s.w(`(() => { const g = document.querySelector('.grabknopf[data-grab="1"]'), n = g?.previousElementSibling; return [n?.previousElementSibling?.textContent, n?.textContent]; })()`), ['BEAT', 'NOTES']);
  await s.b.klick('.grabknopf[data-grab="1"]');   // no track on deck A: a sentence, no menu
  assert.equal(await s.w(`document.querySelectorAll('.grab-menue').length`), 0);
  await s.b.klick('[data-platz-grab="2"]');
  assert.equal(await bis(s, `document.querySelector('.grab-menue .menue-gruppe:nth-of-type(2)')?.textContent ?? [...document.querySelectorAll('.grab-menue .menue-gruppe')].at(-1)?.textContent`,
    (v) => !!v), 'Grab B into a groove box');
});

for (const [width, height, hints] of [[1920, 1080, ['dot']], [2560, 1440, ['whole', 'none']], [3840, 1600, ['whole']]]) {
  test(`place head at ${width}: the track name is whole, the lock hint whole, absent or a dot`, { skip: !CHROME && 'no google-chrome' }, async (t) => {
    const s = await starteSeite({ breite: width, hoehe: height });
    t.after(() => s.stoppe());
    await s.b.oeffne(s.url);
    await bis(s, `!!document.querySelector('.platzkopf[data-platz-kopf="1"] [data-platz-typ="track"]')?.offsetParent`, (v) => v === true);
    const head = await s.w(MEASURE);
    assert.ok(head.chips >= 7, `the type keys are shown (${head.chips})`);
    assert.ok(head.cut <= 0.05, `the name is cut by ${head.cut} px`);
    assert.ok(hints.includes(head.hint), `the hint is ${head.hint} (${head.hintWidth} px in a head of ${head.head} px)`);
    assert.ok(head.inside, 'the type keys stay inside the head');
  });
}
