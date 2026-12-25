// The windows of the places come back (screens wish 2026-12-23): position, the set to restore, the RESTORE WINDOWS key.
import { meldeFensterAn } from '../public/window_remember.js';   // what a window itself does
import test from 'node:test';
import assert from 'node:assert/strict';
import { bindeFensterMerken, gemerkteFenster, gemerkteLage, merkeLage, naechsteMenge, offeneFenster, oeffneGemerkt, stelleWiederHer, VERGESSEN_MS } from '../public/window_remember.js';

const speicher = (start = {}) => { const s = { ...start }; return { s, getItem: (k) => s[k] ?? null, setItem: (k, v) => { s[k] = String(v); } }; };
const locks = (...namen) => ({ query: async () => ({ held: namen.map((name) => ({ name })) }) });

test('position: corner of the window and size of the page, garbage is no position', () => {
  const s = speicher();
  merkeLage(s, 'E', { screenX: 5120, screenY: 12.4, innerWidth: 2560, innerHeight: 1400 });
  assert.deepEqual(gemerkteLage(s, 'E'), { x: 5120, y: 12, w: 2560, h: 1400 });
  for (const kaputt of ['x', '{}', '{"x":0,"y":0,"w":10,"h":10}', 'null']) assert.equal(gemerkteLage(speicher({ 'djk-window-at-E': kaputt }), 'E'), null, kaputt);
  assert.deepEqual(gemerkteFenster(speicher({ 'djk-windows': '["E","L","no",3]' })), ['E', 'L']);
});

test('the set: open windows join; a closed one leaves after a minute while another stays open; closing all keeps it', () => {
  const t0 = 1000;
  assert.deepEqual(naechsteMenge(['L'], ['E'], new Map(), t0), ['E', 'L'], 'L was open last time and is remembered');
  const zu = new Map([['E', t0]]);
  assert.deepEqual(naechsteMenge(['E', 'F'], ['F'], zu, t0 + VERGESSEN_MS - 1), ['E', 'F']);
  assert.deepEqual(naechsteMenge(['E', 'F'], ['F'], zu, t0 + VERGESSEN_MS), ['F']);
  assert.deepEqual(naechsteMenge(['E', 'F'], [], new Map([['E', t0], ['F', t0]]), t0 + 10 * VERGESSEN_MS), ['E', 'F']);
});

test('open windows are the locks held', async () => {
  assert.deepEqual(await offeneFenster(locks('djk-platz-F', 'djk-loop-window', 'djk-platz-E', 'djk-platz-E')), ['E', 'F']);
  assert.deepEqual(await offeneFenster(null), []);
});

const SCHIRM = { availWidth: 2560, availHeight: 1400 };
// The browser as the opener sees it with noopener: open() answers null either way; a window that came up holds its lock. `erlaubt`: how many may come up.
function browser(erlaubt = Infinity, ...schonOffen) {
  const held = new Set(schonOffen.map((k) => `djk-platz-${k}`)), aufrufe = [];
  return {
    held, aufrufe,
    locks: { query: async () => ({ held: [...held].map((name) => ({ name })) }), request: (name) => held.add(name) },
    fenster: { open: (...a) => { aufrufe.push(a); if (aufrufe.length <= erlaubt) held.add(a[1]); return null; } },
  };
}
// One BroadcastChannel of the browser: a message reaches every other end.
function funk() {
  const enden = [];
  return class Kanal {
    constructor() { enden.push(this); }
    postMessage(data) { for (const k of enden) if (k !== this && !k.zu) k.onmessage?.({ data }); }
    close() { this.zu = true; }
  };
}
const schnell = { frist: 60, takt: 5 };

test('a window opens where it was, else centred', async () => {
  const b = browser();
  const s = speicher({ 'djk-window-at-E': '{"x":5120,"y":0,"w":2560,"h":1400}' });
  await oeffneGemerkt('E', { speicher: s, fenster: b.fenster, locks: b.locks, schirm: SCHIRM, ...schnell });
  await oeffneGemerkt('F', { speicher: s, fenster: b.fenster, locks: b.locks, schirm: SCHIRM, ...schnell });
  assert.equal(b.aufrufe[0][2], 'popup,width=2560,height=1400,left=5120,top=0,noopener');
  assert.equal(b.aufrufe[1][2], 'popup,width=1600,height=1000,left=480,top=200,noopener');
});

test('a second press on WINDOW: no second window, the open one is called and it is said', async () => {
  const b = browser(), Kanal = funk(), gesagt = [], gerufen = [];
  const f = { addEventListener: () => {}, screenX: 0, screenY: 0, innerWidth: 800, innerHeight: 600 };
  const ende = meldeFensterAn('E', f, speicher(), b.locks, { Kanal, beiRuf: () => gerufen.push('E') });
  const endeF = meldeFensterAn('F', f, speicher(), b.locks, { Kanal, beiRuf: () => gerufen.push('F') });
  try {
    await oeffneGemerkt('E', { speicher: speicher(), fenster: b.fenster, locks: b.locks, Kanal, melde: (t, fehler) => gesagt.push([t, !!fehler]), ...schnell });
  } finally { ende(); endeF(); }
  assert.deepEqual(b.aufrufe, []);
  assert.deepEqual(gerufen, ['E']);
  assert.equal(gesagt.length, 1);
  assert.match(gesagt[0][0], /already has a window/);
  assert.equal(gesagt[0][1], false);
});

test('a window that does not come up is said as an error; one that does is not', async () => {
  const gesagt = [], melde = (t, f) => gesagt.push([t, f]);
  const gut = browser();
  await oeffneGemerkt('E', { speicher: speicher(), fenster: gut.fenster, locks: gut.locks, melde, schirm: SCHIRM, ...schnell });
  assert.deepEqual(gesagt, []);
  const zu = browser(0);
  await oeffneGemerkt('E', { speicher: speicher(), fenster: zu.fenster, locks: zu.locks, melde, schirm: SCHIRM, ...schnell });
  assert.equal(gesagt.length, 1);
  assert.match(gesagt[0][0], /pop-ups/);
  assert.equal(gesagt[0][1], true);
});

test('a press while the window is still coming up opens no second one', async () => {
  const b = browser(0), gesagt = [];
  const o = { speicher: speicher(), fenster: b.fenster, locks: b.locks, melde: (t) => gesagt.push(t), schirm: SCHIRM, ...schnell };
  await Promise.all([oeffneGemerkt('G', o), oeffneGemerkt('G', o)]);
  assert.equal(b.aufrufe.length, 1);
  await oeffneGemerkt('G', o);
  assert.equal(b.aufrufe.length, 2, 'after the wait it may be tried again');
});

test('RESTORE WINDOWS: opens the missing ones, says what did not come up', async () => {
  const gesagt = [];
  const melde = (t) => gesagt.push(t);
  const leer = browser();
  await stelleWiederHer(melde, { fenster: leer.fenster, speicher: speicher(), locks: leer.locks, ...schnell });
  assert.match(gesagt.pop(), /No window to restore/);
  const s = speicher({ 'djk-windows': '["E","F","L"]' });
  const b = browser(1, 'E');   // E is open; the browser lets one more come up
  await stelleWiederHer(melde, { fenster: b.fenster, speicher: s, locks: b.locks, ...schnell });
  assert.deepEqual(b.aufrufe.map((a) => a[0]), ['/#platz=F', '/#platz=L']);
  assert.match(gesagt.pop(), /1 of 2 windows did not come up.*allow pop-ups.*each press opens one more/, 'a browser that blocks pop-ups lets one through per press');
  const alle = browser(0, 'E', 'F', 'L');
  await stelleWiederHer(melde, { fenster: alle.fenster, speicher: s, locks: alle.locks, ...schnell });
  assert.match(gesagt.pop(), /open already/);
});

test('RESTORE WINDOWS before the screen permission was asked: it asks and waits for the next press', async () => {
  const gesagt = [], offen = [];
  let zustand = 'prompt';
  const fenster = { navigator: { permissions: { query: async () => ({ state: zustand }) } }, getScreenDetails: async () => { zustand = 'granted'; return {}; } };
  const b = browser();
  const o = { speicher: speicher({ 'djk-windows': '["E"]' }), locks: b.locks, fenster, oeffne: (k) => { offen.push(k); b.held.add(`djk-platz-${k}`); }, ...schnell };
  await stelleWiederHer((t) => gesagt.push(t), o);
  assert.deepEqual(offen, []);
  assert.match(gesagt[0], /once more/);
  await stelleWiederHer((t) => gesagt.push(t), o);
  assert.deepEqual(offen, ['E']);
});

test('the key shows only while a window of the set is missing: not on a studio without windows, not while all are open', async () => {
  const button = () => ({ hidden: true, addEventListener() {} });
  const look = async (set, open) => {
    const knopf = button(), stored = speicher(set ? { 'djk-windows': set } : {});
    const stop = bindeFensterMerken({ knopf, melde() {}, speicher: stored, locks: locks(...open.map((k) => `djk-platz-${k}`)) });
    await new Promise((ok) => setTimeout(ok, 5)); stop();
    return knopf.hidden;
  };
  assert.equal(await look(null, []), true, 'no window was ever opened');
  assert.equal(await look('["E"]', []), false, 'the window of E is missing');
  assert.equal(await look('["E"]', ['E']), true, 'it is open');
  assert.equal(await look('["E","F"]', ['E']), false, 'one of two is missing');
});
