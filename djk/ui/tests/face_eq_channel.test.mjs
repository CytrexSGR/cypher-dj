// EQ and filter picture of a channel: the curve is pinned to the REAL core DSP (tests/support/eq_channel_reference.cpp runs Isolator and DjFilter on an
// impulse; the JSON next to it is its output), the spectrum moves softly, the picture is honest about taken or missing sources, and the one spectrum
// selector of the core is borrowed and given back without two pages fighting over it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { eqMagnitudeDb, stateFromControls, filterText, SpectrumMotion, baueEqBild, spectrumSource, EQ_FILTER_Q_DEFAULT } from '../public/face/eq_channel.js';
import { SpektrumLeihe, SPEKTRUM_MIN_DB } from '../public/spectrum.js';
import { CONTAINER } from '../public/kanaele.js';
import { neuesDokument } from './support/face_dom.mjs';

const REF = JSON.parse(fs.readFileSync(new URL('support/eq_channel_reference.json', import.meta.url), 'utf8'));

test('the curve equals the response of the core DSP (Isolator + DjFilter) for every case of the reference', () => {
  assert.ok(REF.length >= 10);
  for (const c of REF) {
    for (const [hz, db] of c.db) {
      const mine = eqMagnitudeDb(hz, c);
      if (db < -60) assert.ok(mine < -58, `${JSON.stringify([c.low, c.mid, c.high, c.k, c.q])} @${hz}: core ${db}, curve ${mine}`);
      else assert.ok(Math.abs(mine - db) < 0.05, `${JSON.stringify([c.low, c.mid, c.high, c.k, c.q])} @${hz}: core ${db}, curve ${mine}`);
    }
  }
});

test('controls to state: dB to linear gain, kill wins, silent is zero, filter clamped, another COLOR art leaves the filter out', () => {
  const v = { 'eq/tief': -200, 'eq/mitte': 6, 'eq/hoch': 0, 'kill/hoch': 1, filter: -0.4 };
  const s = stateFromControls((t) => v[t], { q: 2, colorArt: 0 });
  assert.equal(s.low, 0);
  assert.ok(Math.abs(s.mid - 10 ** (6 / 20)) < 1e-9);
  assert.equal(s.high, 0);
  assert.equal(s.k, -0.4);
  assert.equal(s.q, 2);
  assert.equal(stateFromControls((t) => v[t], { q: null, colorArt: 2 }).k, 0);
  assert.equal(stateFromControls(() => undefined, { q: null, colorArt: 0 }).q, EQ_FILTER_Q_DEFAULT);
  assert.deepEqual(stateFromControls(() => undefined, {}), { low: 1, mid: 1, high: 1, k: 0, q: EQ_FILTER_Q_DEFAULT });
});

test('filterText names the corner frequency of the side that moves', () => {
  assert.equal(filterText(0), 'OFF');
  assert.equal(filterText(-1), 'LP 60 Hz');
  assert.equal(filterText(1), 'HP 8.0 kHz');
  assert.equal(filterText(-0.5), 'LP 1.1 kHz');
});

test('spectrum motion: fast rise, slow fall, a peak line that holds and then falls; no target clears at once', () => {
  const m = new SpectrumMotion();
  const loud = Array(29).fill(-10), quiet = Array(29).fill(-90);
  assert.ok(m.step(loud, 33));
  assert.ok(m.db[0] > -40, 'rises fast');
  for (let i = 0; i < 20; i++) m.step(loud, 33);
  assert.ok(Math.abs(m.db[0] - -10) < 0.5);
  m.step(quiet, 100);
  assert.ok(m.db[0] < -10 && m.db[0] > -20, `falls softly, ${m.db[0]}`);
  assert.ok(Math.abs(m.peak[0] - -10) < 0.5, 'peak holds');
  for (let i = 0; i < 60; i++) m.step(quiet, 100);
  assert.equal(m.db[0], SPEKTRUM_MIN_DB);
  assert.ok(m.peak[0] < -30, 'peak fell');
  m.step(loud, 33);
  m.step(null, 33);
  assert.equal(m.db[0], SPEKTRUM_MIN_DB);
  assert.equal(m.peak[0], SPEKTRUM_MIN_DB);
  assert.equal(m.step(null, 33), false, 'an empty picture does not move');
});

const fakeCanvasDoc = () => {
  const dok = neuesDokument(), calls = { paint: 0 };
  const create = dok.createElement;
  dok.createElement = (tag) => {
    const e = create(tag);
    if (tag === 'canvas') {
      const ctx = new Proxy({ measureText: () => ({ width: 20 }), createLinearGradient: () => ({ addColorStop() {} }) }, {
        get: (t, k) => (k in t ? t[k] : () => { if (k === 'clearRect') calls.paint++; }), set: () => true,
      });
      e.getContext = () => ctx;
    }
    return e;
  };
  return { dok, calls };
};

const view = (over = {}) => {
  const { dok, calls } = fakeCanvasDoc();
  const host = dok.createElement('div');
  const st = { taken: false, regler: {}, q: 0.707, colorArt: 0, takeBack: 0, wahl: 1 };
  const v = baueEqBild(host, { kanal: 'deck/1', regler: (t) => st.regler[t], q: () => st.q, colorArt: () => st.colorArt, taken: () => st.taken, wahl: () => st.wahl,
    takeBack: () => { st.takeBack++; st.taken = false; }, hidden: () => false, ...over });
  const all = () => host.alles();
  const text = (cls) => all().find((e) => e.klassen.has(cls))?.textContent ?? '';
  return { v, st, calls, all, text };
};
const frame = (db, kanal = 'deck/1') => ({ kanal, rahmen: 1, pegel: Array(29).fill(Math.round(db * 10)).join(',') });

test('view: names the spectrum as the result, waits, shows silence, and takes only its own channel', () => {
  const { v, text } = view();
  v.live(1000);
  assert.match(text('eq-status'), /waiting/i);
  assert.equal(v.aufnehmen(frame(-20, 'deck/2')), false);
  assert.equal(v.aufnehmen(frame(-200)), true);
  v.live(1100);
  assert.match(text('eq-status'), /no signal/i);
  v.aufnehmen(frame(-20));
  v.live(1200);
  assert.match(text('eq-status'), /live/i);
  assert.match(text('eq-legend'), /after EQ and filter/i);
});

test('view: with a sample tap the spectrum is the fine one, the borrowed source does not matter; without it the 29 bands', () => {
  const hz = Array.from({ length: 120 }, (_, i) => 20.6 * 2 ** (i / 12));
  let snap = null;
  const { v, st, text } = view({ fine: () => snap });
  st.taken = true;   // the one source is somebody else's: a tapped picture does not care
  snap = { state: 'live', silent: false, spectrum: { hz, db: hz.map((_, i) => (i === 60 ? -10 : -50)) } };
  v.live(1000); v.live(1500);
  assert.match(text('eq-status'), /live.*1\/12 octave.*loudest near/i);
  assert.ok(v.fineMotion.db[60] > -20);
  snap = { state: 'live', silent: true, spectrum: null };
  v.live(1600);
  assert.match(text('eq-status'), /no signal/i);
  assert.equal(v.fineMotion.db[60], SPEKTRUM_MIN_DB, 'no old data');
  snap = { state: 'busy', taps: ['deck/2'] };
  st.taken = false;
  v.aufnehmen(frame(-20));
  v.live(1700);
  assert.match(text('eq-status'), /live · loudest/i);
});

test('the source of the picture: the sample tap; the shared 29 bands only while no tap is to be had, given back when it comes', () => {
  const calls = [];
  const s = spectrumSource({ leihe: { oeffnen: (p, w) => calls.push(['borrow', p, w]), schliessen: (w) => calls.push(['back', w]) }, pfad: 'deck/1', wer: 'picture:deck/1' });
  s.draw({ state: 'connecting' });
  assert.deepEqual(calls, []);
  s.draw({ state: 'busy', taps: [] });
  s.draw({ state: 'busy', taps: [] });
  assert.deepEqual(calls, [['borrow', 'deck/1', 'picture:deck/1']]);
  assert.equal(s.borrowed(), true);
  s.draw({ state: 'live', silent: true });
  assert.deepEqual(calls.at(-1), ['back', 'picture:deck/1']);
  assert.equal(s.latest().state, 'live');
  s.draw({ state: 'unavailable' });
  s.close();
  assert.deepEqual(calls.slice(-2), [['borrow', 'deck/1', 'picture:deck/1'], ['back', 'picture:deck/1']]);
});

test('view: a taken source is said, the old spectrum is gone, one button takes it back', async () => {
  const { v, st, text, all } = view();
  v.aufnehmen(frame(-20));
  v.live(1000);
  st.taken = true; st.wahl = 2;
  v.live(1050);
  v.live(1500);
  assert.match(text('eq-status'), /taken.*CONTAINER B/i);
  assert.equal(v.motion.db[0], SPEKTRUM_MIN_DB, 'no old data');
  const b = all().find((e) => e.klassen.has('eq-take'));
  assert.equal(b.hidden, false);
  b.feuere('click');
  assert.equal(st.takeBack, 1);
});

test('view: at most 30 pictures per second, nothing while hidden, nothing while nothing moves', () => {
  let hidden = false;
  const { v, st, calls } = view({ hidden: () => hidden });
  const n0 = calls.paint;
  for (let t = 0; t <= 1000; t += 16) { st.regler['eq/tief'] = -t / 100; v.live(2000 + t); }
  assert.ok(calls.paint - n0 <= 31, `${calls.paint - n0} pictures in one second`);
  assert.ok(calls.paint - n0 >= 20);
  const n1 = calls.paint;
  for (let t = 0; t < 500; t += 16) v.live(4000 + t);
  assert.ok(calls.paint - n1 <= 2, 'still controls, no signal: no repaint');
  hidden = true;
  const n2 = calls.paint;
  st.regler['eq/tief'] = -3; v.live(6000);
  assert.equal(calls.paint, n2);
});

test('view: readout of kills, the other COLOR art and an unknown Q are said', () => {
  const { v, st, text } = view();
  st.regler['kill/tief'] = 1; st.regler['eq/hoch'] = -6; st.regler.filter = 0.5;
  v.live(1000);
  assert.match(text('eq-low'), /KILL/);
  assert.match(text('eq-high'), /-6\.0 dB/);
  assert.match(text('eq-filter'), /^HP /);
  assert.equal(text('eq-note'), '');
  st.colorArt = 2; v.live(1100);
  assert.match(text('eq-note'), /DUB ECHO/);
  st.colorArt = 0; st.q = null; v.live(1200);
  assert.match(text('eq-note'), /approximat/i);
});

// ---- the shared lease of the selector spektrum/kanal ----
const lease = (start = 0) => {
  const value = { v: start }, sent = [];
  const m = new Map();
  const l = new SpektrumLeihe({ speicher: { getItem: (k) => m.get(k) ?? null, setItem: (k, x) => m.set(k, x), removeItem: (k) => m.delete(k) },
    kanaele: CONTAINER.map((c) => c.pfad), aktuell: () => value.v, sende: (_p, n) => { sent.push(n); value.v = n; } });
  return { l, sent, value };
};

test('lease: a picture that lost the source to another hand or browser does not fight and does not restore over it', () => {
  const { l, sent } = lease(14);
  l.oeffnen('deck/1', 'picture');
  l.beiEcho(1);
  assert.equal(l.genommen, false);
  l.beiEcho(2);
  assert.equal(l.genommen, true);
  l.beiStand(2);
  assert.deepEqual(sent, [1], 'a snapshot does not set the source again for a picture');
  l.schliessen('picture');
  assert.deepEqual(sent, [1], 'somebody else holds it now: nothing is put back');
});

test('lease: taking back claims the source again, closing restores the value from before', () => {
  const { l, sent } = lease(14);
  l.oeffnen('deck/1', 'picture'); l.beiEcho(1); l.beiEcho(2);
  l.oeffnen('deck/1', 'picture');
  assert.equal(l.genommen, false);
  l.schliessen('picture');
  assert.deepEqual(sent, [1, 1, 14]);
});

test('lease: device page and picture share one lease; the picture closing gives the channel of the page back, the last one the old value', () => {
  const { l, sent } = lease(14);
  l.oeffnen('deck/2');
  l.oeffnen('pad/1', 'picture');
  l.schliessen('picture');
  assert.deepEqual(sent, [2, 3, 2]);
  l.schliessen();
  assert.deepEqual(sent, [2, 3, 2, 14]);
});

test('lease: a second picture opened right after the first closed remembers the original value, not the first channel', () => {
  const sent = [];
  const m = new Map();
  let v = 14;   // the page's knowledge lags: no echo arrives between close and open
  const l = new SpektrumLeihe({ speicher: { getItem: (k) => m.get(k) ?? null, setItem: (k, x) => m.set(k, x), removeItem: (k) => m.delete(k) },
    kanaele: CONTAINER.map((c) => c.pfad), aktuell: () => v, sende: (_p, n) => { sent.push(n); } });
  l.oeffnen('deck/1', 'picture'); v = 1; l.beiEcho(1);
  l.schliessen('picture');
  l.oeffnen('deck/2', 'picture');
  l.schliessen('picture');
  assert.deepEqual(sent, [1, 14, 2, 14]);
});

test('lease: switching the picture claims first, so no restore overtakes the new selection', () => {
  const { l, sent } = lease(14);
  l.oeffnen('deck/1', 'picture:deck/1'); l.beiEcho(1);
  l.oeffnen('deck/2', 'picture:deck/2');
  l.schliessen('picture:deck/1');
  assert.deepEqual(sent, [1, 2]);
  l.schliessen('picture:deck/2');
  assert.deepEqual(sent, [1, 2, 14]);
});
