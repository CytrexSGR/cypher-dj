// The head of a Track place at 1920: an open channel adds "A is open: close it to switch"; the track name must stay readable beside it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { starteSeite, bis } from '../check/page_mock.mjs';

const CHROME = fs.existsSync('/usr/bin/google-chrome');

test('the track name of a place head is not cut to make room for the lock hint', { skip: !CHROME && 'no google-chrome' }, async (t) => {
  const s = await starteSeite({ breite: 1920, hoehe: 1080 });
  t.after(() => s.stoppe());
  await s.b.oeffne(s.url);
  await bis(s, `!!document.querySelector('.platzkopf[data-platz-kopf="1"] [data-platz-typ="track"]')?.offsetParent`, (v) => v === true);
  const head = await s.w(`(() => { const k = document.querySelector('.platzkopf[data-platz-kopf="1"]'), n = k.querySelector('[data-platz-text]'), h = k.querySelector('[data-platz-hinweis]');
    n.textContent = 'TRACK A · Tour Track One · 8A · 128'; h.textContent = 'A is open: close it to switch';
    const chips = [...k.querySelectorAll('[data-platz-typ]')].map((b) => b.getBoundingClientRect()).filter((r) => r.width > 0);
    return { cut: n.scrollWidth - n.clientWidth, inside: chips.every((r) => r.right <= k.getBoundingClientRect().right + 1), chips: chips.length }; })()`);
  assert.ok(head.chips >= 7, `the type keys are shown (${head.chips})`);
  assert.ok(head.cut <= 0, `the name is cut by ${head.cut} px`);
  assert.ok(head.inside, 'the type keys stay inside the head');
});
