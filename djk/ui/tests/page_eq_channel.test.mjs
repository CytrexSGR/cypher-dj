// The EQ and filter picture in the real public/app.js on the DOM stand-in: every channel strip of the pult table has the door. The stand-in has no sample
// tap (no visibility observer), so the picture takes its second source: opening borrows the spectrum selector (one /regler), switching the channel sends
// no restore in between, closing puts the old value back. When the picture uses the tap instead: face_eq_channel.test.mjs (spectrumSource).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installiere, attrappe, sendeStrom } from './helpers/pages_mock.mjs';
import { CONTAINER } from '../public/kanaele.js';

const HIER = new URL('..', import.meta.url);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const door = (pfad) => attrappe.body.querySelector(`.zug[data-kanalzug="${pfad}"] .zugname`);
const face = () => attrappe.body.querySelector('.p-face');
const writes = (from) => attrappe.anrufe.slice(from).filter((a) => a.url === '/regler').map((a) => a.koerper.nach);

before(async () => {
  installiere({ html: fs.readFileSync(new URL('public/index.html', HIER), 'utf8'), speicher: {},
    antworten: { 'GET /bestand': { j: [] }, 'GET /loops': { j: [] }, 'GET /konfig': { j: { filter_guete: 0.707 } } } });
  globalThis.IntersectionObserver = undefined;   // the observer of the stand-in never reports: without one the page knows there is no tap
  await import('../public/app.js');
  await pause(40);
});

test('every strip of the pult table (places and loop player) carries the door', () => {
  for (const { pfad, id } of CONTAINER) {
    assert.equal(door(pfad)?.getAttribute('role'), 'button', `${pfad}`);
    assert.equal(door(pfad).getAttribute('title'), `Show EQ and filter of channel ${id}`);
  }
});

test('open borrows the selector, a second strip switches without a restore in between, closing gives the old value back', async () => {
  let from = attrappe.anrufe.length;
  door('deck/1').click();
  await pause(20);
  assert.equal(face()?.dataset.face, 'eq:deck/1');
  assert.deepEqual(writes(from), [1]);
  sendeStrom('/e/regler', { pfad: 'spektrum/kanal', wert: 1 });
  from = attrappe.anrufe.length;
  door('deck/2').click();
  await pause(20);
  assert.equal(face().dataset.face, 'eq:deck/2');
  assert.equal(attrappe.body.querySelectorAll('.p-face').length, 1);
  assert.deepEqual(writes(from), [2]);
  sendeStrom('/e/regler', { pfad: 'spektrum/kanal', wert: 2 });
  from = attrappe.anrufe.length;
  door('deck/2').click();   // the same strip closes
  await pause(20);
  assert.equal(face(), null);
  assert.deepEqual(writes(from), [0]);
});

test('a new core while a picture is open: the page asks for its source again, and after a cold start it forgets the old rows', async () => {
  const { zustand } = await import('../public/page_state.js');
  const wahl = attrappe.body.querySelector('#spektrum-quelle');
  sendeStrom('/e/regler', { pfad: 'spektrum/kanal', wert: 0 });
  door('deck/1').click();
  await pause(20);
  sendeStrom('/e/regler', { pfad: 'spektrum/kanal', wert: 1 });
  sendeStrom('/e/regler', { pfad: 'deck/1/eq/tief', wert: -6 });
  sendeStrom('/k/willkommen', { generation: 3, sample: 900000 });
  let from = attrappe.anrufe.length;
  sendeStrom('/e/neustart', { generation: 4 });   // continued: the core restores its rows itself
  await pause(20);
  assert.deepEqual(writes(from), [1]);
  assert.equal(zustand.regler['deck/1/eq/tief'], -6);
  from = attrappe.anrufe.length;
  sendeStrom('/k/willkommen', { generation: 0, sample: 100 });   // no continuation: a core at its defaults
  await pause(20);
  assert.deepEqual(writes(from), [1]);
  assert.equal('deck/1/eq/tief' in zustand.regler, false);
  assert.equal(wahl.value, '0', 'the new core has not reported the selector yet');
  sendeStrom('/e/regler', { pfad: 'spektrum/kanal', wert: 1 });
  assert.equal(wahl.value, '1');
  door('deck/1').click();
  await pause(20);
  from = attrappe.anrufe.length;
  sendeStrom('/k/willkommen', { generation: 0, sample: 5 });   // and again with no picture open: nothing is asked for
  await pause(20);
  assert.deepEqual(writes(from), []);
  assert.equal(wahl.value, '0');
});

test('the SPECTRUM window asks for the channel the picture shows: closing the picture leaves it on', async () => {
  const { spektrumFenster } = await import('../public/live_dock/master.js');
  sendeStrom('/e/regler', { pfad: 'spektrum/kanal', wert: 0 });
  door('deck/1').click();
  await pause(20);
  sendeStrom('/e/regler', { pfad: 'spektrum/kanal', wert: 1 });
  let from = attrappe.anrufe.length;
  spektrumFenster({ karte: () => null }, 'deck/1');   // the chip menu entry of the card
  await pause(20);
  sendeStrom('/e/regler', { pfad: 'spektrum/kanal', wert: 1 });
  door('deck/1').click();
  await pause(20);
  assert.equal(face(), null);
  assert.ok(!writes(from).includes(0), `nothing is put back: ${writes(from)}`);
});

test('the same for a choice in the selector of the window: it stays when the picture that had borrowed the row closes', async () => {
  const wahl = attrappe.body.querySelector('#spektrum-quelle');
  sendeStrom('/e/regler', { pfad: 'spektrum/kanal', wert: 0 });
  door('deck/1').click();
  await pause(20);
  sendeStrom('/e/regler', { pfad: 'spektrum/kanal', wert: 1 });
  const from = attrappe.anrufe.length;
  for (const v of ['2', '1']) {   // away and back to the channel of the picture: the last choice counts, not the value before the picture
    wahl.value = v; wahl.dispatch('change');
    await pause(20);
    sendeStrom('/e/regler', { pfad: 'spektrum/kanal', wert: Number(v) });
  }
  door('deck/1').click();
  await pause(20);
  assert.ok(!writes(from).includes(0), `nothing is put back: ${writes(from)}`);
});
