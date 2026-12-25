// Audit DJ-1: the master tempo keys count from the value this page ordered only while its own ramp runs. A tempo moved by anyone else
// (agent, scene, project, Link) must be the base of the next - / +.
import test from 'node:test';
import assert from 'node:assert/strict';

const { installiere } = await import('./helpers/pages_mock.mjs');
const a = installiere({ html: '<body><div id="meldung"></div><input id="bpm"><button id="bpm-minus"></button><button id="bpm-plus"></button></body>',
  antworten: { 'POST /tempo': { j: { quittung: { status: 0 } } } } });
window.djkGesendet = [];
let uhrMs = 1000;
performance.now = () => uhrMs;
const { zustand } = await import('../public/page_state.js');
const { bindeTempo } = await import('../public/tempo_view.js');
bindeTempo();

const ruhe = () => new Promise((r) => setTimeout(r, 5));
async function plus() {
  document.querySelector('#bpm-plus').click();
  await ruhe();
  return a.anrufe.filter((c) => c.methode === 'POST').at(-1).koerper.bpm;
}

test('while the own ramp waits or runs, + counts from the ordered target', async () => {
  zustand.bpm = 128;
  assert.equal(await plus(), 129);
  assert.equal(await plus(), 130, 'still waiting for the next bar: from the target, not from the old value');
  zustand.bpm = 129.4;   // mid ramp
  assert.equal(await plus(), 131);
});

test('a tempo moved by someone else is the base of the next +', async () => {
  zustand.bpm = 140;
  assert.equal(await plus(), 141);
});

test('after the own ramp is over, a value back at its start is taken as it is', async () => {
  uhrMs += 60000;
  zustand.bpm = 128;
  assert.equal(await plus(), 129);
  uhrMs += 60000;
  zustand.bpm = 128;   // someone moved it back
  assert.equal(await plus(), 129);
});

// A change of direction while a ramp runs: the tempo is still on the first ramp, above or below start..target of the second order.
test('+, then - during the ramp, then - again during the next: still from the ordered target', async () => {
  const minus = async () => {
    document.querySelector('#bpm-minus').click();
    await ruhe();
    return a.anrufe.filter((c) => c.methode === 'POST').at(-1).koerper.bpm;
  };
  uhrMs += 60000; zustand.bpm = 128;
  assert.equal(await plus(), 129);
  uhrMs += 1500; zustand.bpm = 128.5;   // the first ramp 128 -> 129 runs
  assert.equal(await minus(), 128);     // queued for the next bar: 129 -> 128
  uhrMs += 1500; zustand.bpm = 128.8;   // above the value the second order was given at
  assert.equal(await minus(), 127);
});
