// BREED on the page: while the server computes, the message line and the key say so and how long it has been; a run that brings nothing or stops says why,
// and that line stays. The line yields to other messages (a refusal or an alarm is never written over).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as zucht from '../public/browser/zucht.js';
import { standardHost } from '../public/browser/host.js';
import { BREED_KILL_MS } from '../presets/zucht.ts';

const { baueZucht } = zucht;
const el = () => ({ value: '', textContent: '', options: [], l: {}, get selectedOptions() { return this.options.filter((o) => o.value === this.value); }, addEventListener(e, f) { this.l[e] = f; }, setAttribute() {}, append(x) { this.options.push(x); } });
const doc = { createElement: el };

function stage(answer) {
  const said = [];
  let line = '', clock = 0, tick = null, done;
  const reply = new Promise((r) => { done = r; });
  const z = baueZucht({ holen: async () => ({ code: 200, j: { mindestens: 8, graphen: [{ graph: 'eq', titel: 'Cypher EQ', eltern: 1, bereit: true, fx: true, vary: true }] } }),
    senden: () => reply }, {
    doc, melde: (text, fehler = false, stays = false) => { line = text; said.push({ text, fehler, stays }); }, line: () => line, oeffne: () => {},
    jetzt: () => clock, takt: (f) => { tick = f; return 1; }, stopp: () => { tick = null; },
  });
  return { z, said, say: (text) => { line = text; }, lineNow: () => line, pass: (s) => { clock += s * 1000; tick?.(); }, ticking: () => tick !== null, answer: () => done(answer) };
}

test('the page knows the time limit of the server', () => { assert.equal(zucht.ZUCHT_LIMIT_S, BREED_KILL_MS / 1000); });

test('computing is visible with the time so far; nothing found because time ran out is said and stays', async () => {
  const s = stage({ code: 200, j: { ok: true, zucht: { entwuerfe: { angelegt: [] }, probiert: 0, short: 'time', weise: 'vary' } } });
  await s.z.lade();
  const run = s.z.starte();
  assert.equal(s.z.knopf.textContent, 'BREEDING…');
  s.pass(75);
  assert.match(s.lineNow(), /^Breeding FX Cypher EQ: computing, 1:15 of at most 4:00$/);
  assert.equal(s.z.knopf.textContent, 'BREEDING… 1:15');
  s.say('Refused: the deck is audible');
  s.pass(1);
  assert.equal(s.lineNow(), 'Refused: the deck is audible', 'another message is not written over');
  s.say('');
  s.pass(1);
  assert.match(s.lineNow(), /computing, 1:17/);
  s.answer();
  await run;
  assert.equal(s.ticking(), false);
  assert.equal(s.z.knopf.textContent, 'BREED');
  const last = s.said.at(-1);
  assert.match(last.text, /No new sound for FX Cypher EQ this time: time ran out before one variation was finished/);
  assert.equal(last.stays, 'stays');
});

test('a stopped run says why', async () => {
  for (const [answer, why] of [
    [{ code: 500, j: { fehler: 'programm_fehler', text: 'preset_breed did not finish within 240 s' } }, /^Breeding FX Cypher EQ stopped: preset_breed did not finish within 240 s$/],
    [{ code: 0, j: { fehler: 'netz', text: 'Failed to fetch' } }, /^Breeding FX Cypher EQ stopped: the page server did not answer \(Failed to fetch\)$/],
  ]) {
    const s = stage(answer);
    await s.z.lade();
    const run = s.z.starte();
    s.answer();
    await run;
    const last = s.said.at(-1);
    assert.match(last.text, why);
    assert.deepEqual([last.fehler, last.stays], [true, 'stays']);
  }
});

test('the message line of the browser outside PRODUCTION shows a second message again', () => {
  const calls = [];
  const line = { textContent: 'Preset imported', className: 'ok', style: {}, offsetWidth: 0, removeAttribute: (a) => calls.push(`-${a}`), setAttribute: (a) => calls.push(`+${a}`) };
  const before = globalThis.document;
  globalThis.document = { querySelector: () => line };
  try {
    standardHost('dj').melde('Breeding stopped: no program', true, 'stays');
  } finally { globalThis.document = before; }
  assert.equal(line.textContent, 'Breeding stopped: no program');
  assert.ok(calls.includes('-data-weg') && calls.includes('+data-dauer'), `shown and standing: ${calls}`);
  assert.equal(line.style.animation, '', 'the fade starts again');
});
