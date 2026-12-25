// The XY pad field in a real Chrome with real touch events (the wiring of public/xy_pad.js): a second finger changes nothing, and the pad says its
// release only when the first one lifts. The page server is stood in by a fetch in the page that notes every POST /xy-pad. Without google-chrome skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { starteSeite, bis, warte } from '../check/page_mock.mjs';

const skip = fs.existsSync('/usr/bin/google-chrome') ? false : 'no Chrome on this machine';
const BEFORE = `(() => {
  localStorage.setItem('djk-xy-mitte', 'pad');
  const f = window.fetch.bind(window);
  const state = { ok: true, target: 'fx1', targets: [{ id: 'fx1', label: 'FX1 ECHO' }], params: [{ key: 'beats', label: 'TIME' }, { key: 'param1', label: 'FEEDBACK' }],
    x: 'beats', y: 'param1', pos: { x: 0.5, y: 0.5 }, phase: 'idle', held: false };
  window.posts = [];
  window.lifts = [];   // the fingers that left the screen
  document.addEventListener('pointerup', (e) => window.lifts.push(e.pointerId), true);
  document.addEventListener('pointerdown', (e) => { window.firstFinger ??= e.pointerId; }, true);
  window.fetch = (u, o = {}) => {
    if (String(u).replace(location.origin, '') !== '/xy-pad') return f(u, o);
    if (o.method === 'POST') window.posts.push(JSON.parse(o.body));
    return Promise.resolve(new Response(JSON.stringify(state), { status: 200, headers: { 'content-type': 'application/json' } }));
  };
})();`;

test('a second finger on the field neither ends the grip of the first one nor moves its point', { skip }, async (t) => {
  const s = await starteSeite({ breite: 1920, hoehe: 1080 });
  t.after(() => s.stoppe());
  await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: BEFORE });
  await s.b.sende('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await s.b.oeffne(s.url);
  await bis(s, `(document.querySelector('#xypad .xy-feld')?.getBoundingClientRect().height ?? 0) > 0 && document.querySelectorAll('[data-xy-ziel]').length > 0`);
  const r = await s.w(`(() => { const b = document.querySelector('#xypad .xy-feld').getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; })()`);
  const at = (id, fx) => ({ id, x: r.x + r.w * fx, y: r.y + r.h / 2 });
  const touch = async (type, points) => { await s.b.sende('Input.dispatchTouchEvent', { type, touchPoints: points }); await warte(80); };
  const posts = () => s.w('window.posts');
  const released = async () => (await posts()).filter((p) => p.release).length;

  await touch('touchStart', [at(1, 0.2)]);
  await touch('touchStart', [at(1, 0.2), at(2, 0.9)]);
  await touch('touchMove', [at(1, 0.2), at(2, 0.8)]);
  await touch('touchEnd', [at(2, 0.8)]);   // Chrome lifts the named point only: the second finger goes, the first one still lies
  assert.equal((await s.w('window.lifts')).length, 1, 'one finger left the screen');
  assert.notEqual((await s.w('window.lifts'))[0], await s.w('window.firstFinger'), 'and it was the second one');
  assert.equal(await released(), 0, 'no release while the first finger lies');
  assert.ok((await posts()).every((p) => p.touch.x < 0.3), `the point is the first finger's: ${JSON.stringify(await posts())}`);
  await touch('touchMove', [at(1, 0.6)]);
  assert.ok((await posts()).some((p) => p.touch?.x > 0.5), 'the first finger still moves the pad');
  await touch('touchEnd', []);
  await bis(s, `window.posts.some((p) => p.release)`);
  assert.equal(await released(), 1);
  assert.deepEqual((await posts()).at(-1), { release: true });
});
