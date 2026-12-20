// B5: the preview starts on the bar line. taktZiel is the pure arithmetic (core clock line -> CLOCK_MONOTONIC ns of the next bar);
// Vorhoeren.spiele takes it as a function evaluated after the load; POST /vorhoeren {im_takt: true} wires it to the core clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Vorhoeren, taktZiel } from '../prelisten.ts';
import { stapel, post } from './support/media_library.mjs';
import { standardKatalog, ksha } from './support/catalog.mjs';

const NS = 1e9;
function attrappe({ dauer = 8 } = {}) {
  const k = new EventEmitter(); k.befehle = []; k.spielt = false;
  k.starte = async () => {};
  k.laden = (p) => { setImmediate(() => k.emit('geladen', { pfad: p, dauer_s: dauer })); };
  k.play = () => { k.spielt = true; k.befehle.push('play'); };
  k.playUm = (ns) => { k.spielt = true; k.befehle.push(`play_um ${ns}`); };
  k.pause = () => { k.spielt = false; k.befehle.push('pause'); };
  k.springe = (s) => k.befehle.push(`springe ${s}`);
  k.loop = (a, b) => k.befehle.push(`loop ${a} ${b}`);
  k.loopAus = () => k.befehle.push('loop_aus');
  k.geschaetztePosition = () => 0;
  return k;
}
const neu = () => { const k = attrappe(); const kd = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vhb-')), 'kanten');
  return { k, v: new Vorhoeren({ kopfhoererDa: async () => true, kernNurCue: () => true, klient: () => k, kantenDatei: kd, instanz: '' }) }; };

test('taktZiel: the next bar line after the lead, as CLOCK_MONOTONIC ns on the core clock line', () => {
  const jetzt = 5_000 * NS;
  // 120 bpm = 2 beats/s: beat 16 at "now", bar = 4 beats, so the next bar line (beat 20) is 2 s away
  const z = taktZiel({ beat: 16.0, bpm: 120, mono_ns: jetzt }, 4, jetzt);
  assert.equal(z, jetzt + 2 * NS);
  // half a beat later (0.25 s): beat 17.0 on the line, the bar is still beat 20, now 1.75 s away
  assert.equal(taktZiel({ beat: 16.0, bpm: 120, mono_ns: jetzt }, 4, jetzt + 0.25 * NS), jetzt + 2 * NS);
  // the lead: 30 ms before a bar line is too close, so the line after it
  const nah = jetzt + 1.97 * NS;   // beat 19.94, 0.03 s from beat 20
  assert.equal(taktZiel({ beat: 16.0, bpm: 120, mono_ns: jetzt }, 4, nah), jetzt + 4 * NS);
  // exactly on a bar line now: 80 ms lead is not there, the next one
  assert.equal(taktZiel({ beat: 20.0, bpm: 120, mono_ns: jetzt }, 4, jetzt), jetzt + 2 * NS);
  // 3/4: bar = 3 beats
  assert.equal(taktZiel({ beat: 0, bpm: 120, mono_ns: jetzt }, 3, jetzt), jetzt + 1.5 * NS);
});

test('taktZiel: no clock, a stale clock or an absurd tempo give null (the caller then starts at once)', () => {
  const jetzt = 5_000 * NS;
  assert.equal(taktZiel(null, 4, jetzt), null);
  assert.equal(taktZiel({ beat: 16, bpm: 0, mono_ns: jetzt }, 4, jetzt), null);
  assert.equal(taktZiel({ beat: 16, bpm: NaN, mono_ns: jetzt }, 4, jetzt), null);
  assert.equal(taktZiel({ beat: 16, bpm: 120, mono_ns: jetzt - 10 * NS }, 4, jetzt), null, 'the last /uhr is 10 s old');
  assert.equal(taktZiel({ beat: 16, bpm: 20, mono_ns: jetzt }, 4, jetzt), null, 'a bar longer than the previewer takes (10 s)');
  assert.equal(taktZiel({ beat: 16, bpm: 120, mono_ns: undefined }, 4, jetzt), null);
});

test('spiele with a target: play_um after the load, the target taken after the load, a loop still looped', async () => {
  const { k, v } = neu();
  let aufrufe = 0;
  const r = await v.spiele({ pfad: '/l.wav', typ: 'loop', sha: 'l' }, undefined, () => { aufrufe++; return 123_456_789; });
  assert.deepEqual(k.befehle, ['loop 0 8', 'play_um 123456789']);
  assert.equal(aufrufe, 1);
  assert.equal(r.ziel_ns, 123_456_789);
  assert.equal((await v.stand()).spielt, true);
});

test('spiele with a target that is null (no clock): plain play, ziel_ns null', async () => {
  const { k, v } = neu();
  const r = await v.spiele({ pfad: '/l.wav', typ: 'loop', sha: 'l' }, undefined, () => null);
  assert.deepEqual(k.befehle, ['loop 0 8', 'play']);
  assert.equal(r.ziel_ns, null);
  const o = await v.spiele({ pfad: '/l2.wav', typ: 'loop', sha: 'l2' });
  assert.equal(o.ziel_ns, null, 'no target function: unchanged behaviour');
});

test('spiele: a request overtaken during the load never evaluates its target', async () => {
  const { k, v } = neu();
  let aufrufe = 0;
  const a = v.spiele({ pfad: '/a.wav', typ: 'loop', sha: 'a' }, undefined, () => { aufrufe++; return 1; });
  const b = v.spiele({ pfad: '/b.wav', typ: 'loop', sha: 'b' });
  await assert.rejects(a, (e) => e.code === 409 && e.fehler === 'ueberholt');
  await b;
  assert.equal(aufrufe, 0);
  assert.deepEqual(k.befehle.filter((x) => x.startsWith('play')), ['play']);
});

async function mitServer(t) {
  const kat = standardKatalog(t);
  const { k, v } = neu();
  const s = await stapel(t, { katalog: kat.datei, vorhoeren: v });
  return { s, k };
}
const jetztNs = () => Number(process.hrtime.bigint());
// the stand-in core ticks its own /uhr all the time: pin the clock the page sees to the line the test wants
const uhrFest = (s, u) => Object.defineProperty(s.o.kern, 'uhr', { configurable: true, get: () => u, set: () => {} });

test('POST /vorhoeren {im_takt: true}: starts on the next bar line of the core clock and says in how many ms', async (t) => {
  const { s, k } = await mitServer(t);
  const n = jetztNs();
  uhrFest(s, { beat: 16, bpm: 120, mono_ns: n, sample: 0 });   // bar line (beat 20) 2 s ahead
  const r = await post(s.url, '/vorhoeren', { sha: ksha(21), im_takt: true });
  assert.equal(r.code, 200); assert.equal(r.j.ok, true);
  const um = k.befehle.find((x) => x.startsWith('play_um '));
  assert.ok(um, `play_um sent: ${k.befehle}`);
  const ziel = Number(um.slice(8));
  assert.ok(Math.abs(ziel - (n + 2 * NS)) < 1, 'exactly the bar line of the clock line');
  assert.ok(r.j.im_takt.in_ms > 1000 && r.j.im_takt.in_ms <= 2000, `in_ms ${r.j.im_takt.in_ms}`);
  assert.equal(k.befehle.includes('play'), false);
});

test('POST /vorhoeren {im_takt: true} without a core clock: starts at once, im_takt null', async (t) => {
  const { s, k } = await mitServer(t);
  uhrFest(s, null);
  const r = await post(s.url, '/vorhoeren', { sha: ksha(21), im_takt: true });
  assert.equal(r.code, 200);
  assert.equal(r.j.im_takt, null);
  assert.ok(k.befehle.includes('play'));
});

test('POST /vorhoeren without im_takt: unchanged, no im_takt field; a non-boolean im_takt is a 400', async (t) => {
  const { s, k } = await mitServer(t);
  uhrFest(s, { beat: 16, bpm: 120, mono_ns: jetztNs(), sample: 0 });
  const r = await post(s.url, '/vorhoeren', { sha: ksha(21) });
  assert.equal(r.code, 200); assert.equal('im_takt' in r.j, false);
  assert.ok(k.befehle.includes('play'));
  const f = await post(s.url, '/vorhoeren', { sha: ksha(21), im_takt: 'ja' });
  assert.equal(f.code, 400); assert.equal(f.j.fehler, 'im_takt');
});
