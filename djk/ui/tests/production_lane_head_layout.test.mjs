// The head of an automation lane in a real headless Chrome: the target name has the first row while no modulator is open, and an open modulator has
// the whole second row, so that its rate and depth can be reached (acceptance finding: they had moved out of sight).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';
import { starteSeite } from '../check/page_mock.mjs';
import { befehlNeu } from '../public/production/mod_line.js';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const BOX = `(() => { const head = document.querySelector('.p-lanenkopf'), r = (q) => { const e = head.querySelector(q), b = e.getBoundingClientRect(); return e.getClientRects().length ? { l: b.left, r: b.right, t: b.top, w: b.width } : null; };
  const h = head.getBoundingClientRect(), row = head.querySelector('.p-modzeile'), rb = row.getBoundingClientRect();
  return { h: h.height, inner: head.clientWidth, name: r('.p-lanenwahl'), row: { w: rb.width, r: rb.right, t: rb.top }, rate: r('.p-mod-rate'), depth: r('.p-mod-tiefe'), draw: r('.p-lane-zeichnen') }; })()`;

test('lane head: a long target name has the first row; an open modulator shows shape, rate and depth in the second', { skip: !CHROME && 'no google-chrome', timeout: 90000 }, async (t) => {
  const run = (p, list, rev) => JSON.parse(JSON.stringify({ ...fuehreListeAus(p, list, { quelle: 'andreas' }).projekt, rev, wiedergabe_rev: rev }));
  const lane = run(neuesProjekt('Lanes'), [{ befehl: 'spur_neu', art: 'audio', name: 'Kick' }, { befehl: 'auto_neu', strang_id: 's1', ziel: 'fader' }], 1);
  const s = await starteSeite();
  t.after(() => s.stoppe());
  await s.oeffne();
  await s.saat(lane);
  await s.w(`document.querySelector('.p-kopf .p-lane').click()`);
  assert.ok(await s.bis(async () => s.w(`!!document.querySelector('.p-lanenkopf .p-lanenwahl:not([hidden])')`)));
  const shut = await s.w(BOX);
  assert.equal(shut.h, 48);
  assert.ok(shut.name.w > shut.inner * 0.55, `the name takes the first row: ${shut.name.w} of ${shut.inner} px`);
  await s.saat(run(lane, [befehlNeu('s1', 'fader')], 2));   // + Mod (the project stub knows no modulator command)
  assert.ok(await s.bis(async () => s.w(`document.querySelector('.p-lanenkopf .p-modsteuer')?.hidden === false`)));
  const open = await s.w(BOX);
  assert.equal(open.h, 48, 'the head keeps the height of the lane');
  assert.ok(open.row.w > open.inner * 0.9, `the modulator has the second row: ${open.row.w} of ${open.inner} px`);
  assert.ok(open.row.t > open.draw.t, 'below the keys');
  for (const k of ['rate', 'depth']) assert.ok(open[k].r <= open.row.r + 1, `${k} is in sight: ends at ${open[k].r}, the row at ${open.row.r}`);
  const seen = await s.w(`(() => { const row = document.querySelector('.p-modzeile'), key = row.querySelector('.p-mod-weg'), gap = () => key.getBoundingClientRect().right - row.getBoundingClientRect().right;
    const before = gap(); for (let i = 0; i < 6; i++) row.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true })); return [before, gap()]; })()`);
  assert.ok(seen[0] > 1 && seen[1] <= 1, `the wheel brings the last key into sight: ${seen}`);
});
