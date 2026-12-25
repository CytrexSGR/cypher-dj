// Holding a Beat FX knob on screen: the hand wins for THAT knob only. What the controller or the agent changes meanwhile (ON, type, length, another knob)
// is taken over from /e/fx, so the next mouse move does not send the old state back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

const attrappe = installiere({});
const unit = (n) => `<div id="fx-${n}"><button data-fx-art></button><span data-fx-param1-name></span><button data-fx-beat-minus></button>`
  + '<span data-fx-beat></span><button data-fx-beat-plus></button><button data-fx-an></button><button data-fx-reset></button>'
  + '<div class="knopf fxknopf" data-fx="wet"></div><div class="knopf fxknopf" data-fx="param1"></div></div>';
document.body.innerHTML = unit(1) + unit(2);
const { bindeFx, fxVomKern, fxState } = await import('../public/beat_fx_view.js');
bindeFx();
const sent = () => new Promise((r) => setTimeout(r, 60));   // the page sends at most every 30 ms
const lastPost = () => attrappe.anrufe.filter((a) => a.url === '/fx').at(-1).koerper;
const f32 = Math.fround;
const echo = (more) => {   // as the core sends it: net_loop.cpp casts the values to float, so 0.736 comes back as 0.7360000014305115
  const e = { art: 1, beats: 1, wet: 0.5, param1: 0.5, param2: 0.5, param3: 0.5, an: 0, ...more };
  return { ...e, wet: f32(e.wet), param1: f32(e.param1), param2: f32(e.param2), param3: f32(e.param3) };
};

test('ON from the controller while WET is held survives the next mouse move; the held knob keeps the hand value', async () => {
  const wet = document.querySelector('#fx-1 .fxknopf[data-fx="wet"]');
  wet.setPointerCapture = () => {};
  wet.dispatch('pointerdown', { button: 0, pointerId: 1, clientY: 200 });
  wet.dispatch('pointermove', { pointerId: 1, clientY: 178 });
  await sent();
  fxVomKern(0, echo({ an: 1, art: 2, beats: 2, param1: 0.8, wet: 0.2 }));   // the controller: ON, other type and length, P1; an older WET
  assert.equal(fxState(0).an, true, 'the screen shows ON');
  assert.equal(fxState(0).beats, 2);
  assert.equal(fxState(0).param1, f32(0.8));
  assert.ok(Math.abs(fxState(0).wet - 0.6) < 1e-9, `the hand wins on the held knob: ${fxState(0).wet}`);
  wet.dispatch('pointermove', { pointerId: 1, clientY: 156 });
  await sent();
  const post = lastPost();
  assert.deepEqual([post.an, post.art, post.beats, post.param1, post.wet], [true, 2, 2, 0.8, 0.7]);
  wet.dispatch('pointerup', { pointerId: 1 });
  fxVomKern(0, echo({ an: 1, wet: 0.3 }));
  assert.equal(fxState(0).wet, f32(0.3), 'released: the echo sets the knob again');
});

test('a slow round trip: the late echoes of our own posts do not switch the effect back and forth', async () => {
  const wet = document.querySelectorAll('.fxknopf[data-fx="wet"]')[1];   // the second unit
  wet.setPointerCapture = () => {};
  const posts = () => attrappe.anrufe.filter((a) => a.url === '/fx' && a.koerper.einheit === 2).map((a) => a.koerper);
  const echoOf = (p) => echo({ ...p, an: p.an ? 1 : 0 });
  wet.dispatch('pointerdown', { button: 0, pointerId: 1, clientY: 200 });
  wet.dispatch('pointermove', { pointerId: 1, clientY: 178 });
  await sent();
  wet.dispatch('pointermove', { pointerId: 1, clientY: 156 });
  await sent();
  const [first, second] = posts();
  // the core's order: our first post, ON from the controller, our second post (sent before the page knew of ON)
  fxVomKern(1, echoOf(first));
  assert.ok(Math.abs(fxState(1).wet - 0.7) < 1e-9, 'an old echo of our own does not move the screen back');
  fxVomKern(1, echoOf({ ...first, an: true }));
  fxVomKern(1, echoOf(second));
  assert.equal(fxState(1).an, true, 'the late echo of our own post does not take ON back');
  await sent();   // no mouse move: the page puts the core right on its own, the second post had switched it off
  assert.equal(posts().length, 3);
  assert.deepEqual([posts()[2].an, posts()[2].wet], [true, 0.7]);
  fxVomKern(1, echoOf(posts()[2]));
  await sent();
  assert.equal(posts().length, 3, 'and then it is quiet');
  assert.equal(fxState(1).an, true);
  fxVomKern(1, echoOf({ ...second, an: false }));   // the controller switches OFF again: the same values as a post long answered
  assert.equal(fxState(1).an, false);
  wet.dispatch('pointerup', { pointerId: 1 });
});

test('a held knob at rest: the page answers its own echo with nothing, and ON from the controller stays', async () => {
  const wet = document.querySelector('#fx-1 .fxknopf[data-fx="wet"]');
  const posts = () => attrappe.anrufe.filter((a) => a.url === '/fx' && a.koerper.einheit === 1).map((a) => a.koerper);
  wet.setPointerCapture = () => {};
  fxVomKern(0, echo({ an: 0 }));
  wet.dispatch('pointerdown', { button: 0, pointerId: 1, clientY: 200 });
  wet.dispatch('pointermove', { pointerId: 1, clientY: 148 });
  await sent();
  const n = posts().length, last = posts().at(-1);
  assert.notEqual(f32(last.wet), last.wet, `a position that a 32-bit float cannot hold, as nearly every one: ${last.wet}`);
  fxVomKern(0, echo({ ...last, an: 0 }));
  await sent();
  assert.equal(posts().length, n, 'our own echo is not news');
  fxVomKern(0, echo({ ...last, an: 1 }));   // ON from the controller, the mouse rests
  await sent();
  assert.equal(posts().length, n, 'nothing of ours was on the way: nothing to put right');
  assert.equal(fxState(0).an, true);
  wet.dispatch('pointerup', { pointerId: 1 });
});
