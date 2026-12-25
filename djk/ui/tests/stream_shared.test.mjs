// The one event stream of all windows: public/stream_source.js (the window side) and public/stream_worker.js (the SharedWorker that holds the only EventSource).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { oeffneStrom, STROM_VERSION } from '../public/stream_source.js';

const WORKER = new URL('../public/stream_worker.js', import.meta.url);

// The worker script in its own context, with a counted EventSource and timers driven by the test.
function arbeiter() {
  const quellen = [], timer = new Map();
  let nr = 0;
  class Quelle {
    constructor(adresse) { this.adresse = adresse; this.readyState = 1; this.zu = false; quellen.push(this); }
    close() { this.zu = true; }
  }
  const ctx = vm.createContext({ EventSource: Quelle, setTimeout: (f) => { timer.set(++nr, f); return nr; }, clearTimeout: (n) => timer.delete(n) });
  vm.runInContext(fs.readFileSync(WORKER, 'utf8'), ctx);
  const laufe = () => { const offen = [...timer.values()]; timer.clear(); for (const f of offen) f(); };
  const fenster = () => {
    // the window is done with a bundle at once, unless `beschaeftigt`
    const port = { bekam: [], beschaeftigt: false, postMessage(n) { this.bekam.push(n); if (!this.beschaeftigt) this.sag({ weiter: true }); } };
    ctx.onconnect({ ports: [port] });
    port.sag = (n) => port.onmessage({ data: n });
    return port;
  };
  return { quellen, laufe, fenster, offen: () => quellen.filter((q) => !q.zu) };
}

test('worker: one EventSource for all windows, every window gets every line', () => {
  const w = arbeiter(), a = w.fenster(), b = w.fenster();
  a.sag({ an: true }); b.sag({ an: true }); w.laufe();
  assert.equal(w.offen().length, 1);
  assert.equal(w.offen()[0].adresse, '/strom');
  w.offen()[0].onmessage({ data: '{"a":"/uhr"}' });
  assert.deepEqual(daten(a), ['{"a":"/uhr"}']);
  assert.deepEqual(daten(b), ['{"a":"/uhr"}']);
});

const daten = (p) => p.bekam.flatMap((m) => [...m.satz]);
const zeile = (a, f) => JSON.stringify({ a, f });
// One window listens, a second joins: the old stream, the new one and both windows.
function zweiFenster() {
  const w = arbeiter(), a = w.fenster();
  a.sag({ an: true }); w.laufe();
  const alt = w.offen()[0];
  const b = w.fenster(); b.sag({ an: true }); w.laufe();
  return { w, a, b, alt, neu: w.quellen.at(-1) };
}

test('worker: the old stream serves until the new one speaks, so no line falls between them; the newcomer starts with the whole state', () => {
  const { w, a, b, alt, neu } = zweiFenster();
  assert.notEqual(neu, alt);
  assert.equal(alt.zu, false, 'the old stream stays while the new one connects');
  alt.onmessage({ data: 'between' });
  assert.equal(b.bekam.length, 0, 'the newcomer waits for the new stream');
  neu.onmessage({ data: 'stand' });
  assert.equal(alt.zu, true);
  assert.deepEqual(w.offen(), [neu]);
  neu.onmessage({ data: 'next' });
  assert.deepEqual(daten(a), ['between', 'next'], 'the window that was there had every line: the state is not loaded again');
  assert.deepEqual(daten(b), ['stand', 'next']);
});

test('worker: what the old stream already delivered is not delivered a second time', () => {
  const { w, a, b, alt, neu } = zweiFenster();
  for (const x of ['x', 'y']) alt.onmessage({ data: x });   // sent to both connections, the old one was first
  for (const x of ['stand', 'x', 'y', 'z', 'x']) neu.onmessage({ data: x });
  assert.deepEqual(daten(a), ['x', 'y', 'z', 'x']);
  assert.deepEqual(daten(b), ['stand', 'x', 'y', 'z', 'x']);
  w.laufe();   // the overlap is over: equal lines are events of their own again
  neu.onmessage({ data: 'y' });
  assert.equal(daten(a).at(-1), 'y');
});

test('worker: when the old stream was interrupted, every window takes the new state', () => {
  const { a, b, alt, neu } = zweiFenster();
  alt.onerror();
  neu.onmessage({ data: 'stand' });
  assert.deepEqual(daten(a), [null, 'stand']);
  assert.deepEqual(daten(b), ['stand']);
});

test('worker: a new stream that the server closes is tried again, the old one serves meanwhile', () => {
  const { w, a, b, alt, neu } = zweiFenster();
  neu.readyState = 2; neu.onerror();
  alt.onmessage({ data: 'x' });
  assert.deepEqual(daten(a), ['x']);
  w.laufe();
  const dritte = w.quellen.at(-1);
  assert.notEqual(dritte, neu);
  dritte.onmessage({ data: 'stand' });
  assert.deepEqual(daten(b), ['stand']);
  assert.deepEqual(w.offen(), [dritte]);
});

test('worker: the last window that leaves closes both streams', () => {
  const { w, a, b } = zweiFenster();
  a.sag({ an: false }); b.sag({ an: false });
  assert.deepEqual(w.offen(), []);
});

test('worker: a window that leaves gets nothing more; the last one to leave closes the stream', () => {
  const w = arbeiter(), a = w.fenster(), b = w.fenster();
  a.sag({ an: true }); b.sag({ an: true }); w.laufe();
  a.sag({ an: false });
  w.offen()[0].onmessage({ data: 'x' });
  assert.deepEqual([a.bekam.length, b.bekam.length], [0, 1]);
  b.sag({ an: false });
  assert.equal(w.offen().length, 0);
  a.sag({ an: true }); w.laufe();
  assert.equal(w.offen().length, 1, 'a window that comes back opens it again');
});

test('worker: an interrupted connection is told to every window; a closed one is opened again', () => {
  const w = arbeiter(), a = w.fenster();
  a.sag({ an: true }); w.laufe();
  const q = w.offen()[0];
  q.onerror();
  assert.deepEqual(daten(a), [null]);
  w.laufe();
  assert.equal(w.offen()[0], q, 'the EventSource reconnects by itself');
  q.readyState = 2; q.onerror(); w.laufe();
  assert.notEqual(w.offen().at(-1), q);
});

function einFenster() {
  const w = arbeiter(), a = w.fenster();
  a.sag({ an: true }); w.laufe();
  return { w, a, q: w.offen()[0], sag: (...z) => { for (const x of z) w.offen()[0].onmessage({ data: x }); } };
}

test('worker: meter lines wait for company and travel in one bundle; any other line takes them along at once', () => {
  const { w, a, sag } = einFenster();
  const p1 = zeile('/pegel', { kanal: 'deck/1', spitze_db: -9 }), p2 = zeile('/pegel', { kanal: 'deck/2', spitze_db: -12 }), uhr = zeile('/uhr', { beat: 1 });
  sag(p1, p2);
  assert.equal(a.bekam.length, 0);
  w.laufe();
  assert.deepEqual(a.bekam.map((m) => [...m.satz]), [[p1, p2]]);
  sag(p1, uhr);
  assert.deepEqual([...a.bekam.at(-1).satz], [p1, uhr], 'the clock does not wait');
  w.laufe();
  assert.equal(a.bekam.length, 2, 'the timer of a bundle that left early does nothing');
});

test('worker: a busy window gets one bundle at a time; what it missed waits as the newest of each thing, every other line stays, in order', () => {
  const { w, a, sag } = einFenster();
  a.beschaeftigt = true;
  sag('first');
  const kanal = (n, db) => zeile('/pegel', { kanal: `deck/${n}`, spitze_db: db });
  for (let i = 0; i < 500; i++) sag(kanal(1, -i), kanal(2, -i), zeile('/uhr', { beat: i }), zeile('/e/regler', { pfad: 'xfade', wert: i }));
  sag(zeile('/e/geladen', { deck: 1 }), zeile('/e/geladen', { deck: 1 }), zeile('/e/regler', { pfad: 'xfade', wert: 7 }));
  w.laufe();
  assert.equal(a.bekam.length, 1, 'nothing before it is done with the first');
  a.beschaeftigt = false;
  a.sag({ weiter: true });
  assert.deepEqual([...a.bekam[1].satz], [kanal(1, -499), kanal(2, -499), zeile('/uhr', { beat: 499 }), zeile('/e/geladen', { deck: 1 }), zeile('/e/geladen', { deck: 1 }), zeile('/e/regler', { pfad: 'xfade', wert: 7 })]);
  assert.equal(a.bekam.length, 2);
});

test('worker: a window that never answers is given up; when it speaks again it gets the whole state', () => {
  const { w, a } = einFenster();
  a.beschaeftigt = true;
  const q = w.offen()[0];
  for (let i = 0; i < 20010; i++) q.onmessage({ data: `line ${i}` });
  assert.equal(w.offen().length, 0, 'the stream does not stay open for a window that is gone');
  a.beschaeftigt = false;
  a.sag({ weiter: true }); w.laufe();
  w.offen()[0].onmessage({ data: 'stand' });
  assert.deepEqual([...a.bekam.at(-1).satz], ['stand']);
});

test('worker: the last answer of a window that has left does not bring it back', () => {
  const { w, a, sag } = einFenster();
  a.beschaeftigt = true;
  sag('x');
  a.sag({ an: false });
  a.sag({ weiter: true }); w.laufe();
  assert.equal(w.offen().length, 0);
});

// ---------- the window side ----------
const fensterAttrappe = () => { const h = {}; return { h, addEventListener: (t, f) => { h[t] = f; } }; };

test('window side: without SharedWorker the window opens its own EventSource, as before', () => {
  const offen = [];
  class Quelle { constructor(a) { offen.push(this); this.adresse = a; } }
  const daten = [];
  let fehler = 0;
  oeffneStrom((t) => daten.push(t), () => fehler++, { SharedWorker: undefined, EventSource: Quelle, fenster: fensterAttrappe() });
  assert.equal(offen.length, 1);
  offen[0].onmessage({ data: 'x' }); offen[0].onerror();
  assert.deepEqual([daten, fehler], [['x'], 1]);
});

function arbeiterAttrappe() {
  const gebaut = [];
  class Arbeiter {
    constructor(adresse, o) { this.adresse = adresse; this.name = o.name; this.gesendet = []; this.port = { postMessage: (m) => this.gesendet.push(m) }; gebaut.push(this); }
  }
  return { gebaut, Arbeiter };
}

test('window side: the shared worker carries the version in name and address; leaving the page is announced', () => {
  const { gebaut, Arbeiter } = arbeiterAttrappe(), f = fensterAttrappe(), daten = [];
  let fehler = 0, eigene = 0;
  class Quelle { constructor() { eigene++; } }
  oeffneStrom((t) => daten.push(t), () => fehler++, { SharedWorker: Arbeiter, EventSource: Quelle, fenster: f });
  const [w] = gebaut;
  assert.equal(w.name, `djk-strom-${STROM_VERSION}`);
  assert.equal(w.adresse, `/strom_worker.js?v=${STROM_VERSION}`);
  assert.deepEqual(w.gesendet, [{ an: true }]);
  w.port.onmessage({ data: { satz: ['a', null, 'b'] } });
  assert.deepEqual([daten, fehler, eigene], [['a', 'b'], 1, 0]);
  assert.deepEqual(w.gesendet, [{ an: true }, { weiter: true }], 'it says when it is done with a bundle');
  f.h.pagehide(); f.h.pageshow({ persisted: true }); f.h.pageshow({ persisted: false });
  assert.deepEqual(w.gesendet.slice(2), [{ an: false }, { an: true }]);
});

test('window side: a line that throws does not take the rest of its bundle along', (t) => {
  const { gebaut, Arbeiter } = arbeiterAttrappe(), daten = [], gemeldet = [];
  const vorher = globalThis.reportError;
  globalThis.reportError = (e) => gemeldet.push(e.message);
  t.after(() => { globalThis.reportError = vorher; });
  oeffneStrom((x) => { if (x === 'bad') throw new Error('one view broke'); daten.push(x); }, () => {}, { SharedWorker: Arbeiter, EventSource: class {}, fenster: fensterAttrappe() });
  gebaut[0].port.onmessage({ data: { satz: ['a', 'bad', 'b'] } });
  assert.deepEqual([daten, gemeldet], [['a', 'b'], ['one view broke']]);
  assert.deepEqual(gebaut[0].gesendet.at(-1), { weiter: true });
});

test('window side: a worker that cannot be built or loaded falls back to EventSource', () => {
  let eigene = 0;
  class Quelle { constructor() { eigene++; } }
  class Wirft { constructor() { throw new Error('security'); } }
  oeffneStrom(() => {}, () => {}, { SharedWorker: Wirft, EventSource: Quelle, fenster: fensterAttrappe() });
  assert.equal(eigene, 1);
  const { gebaut, Arbeiter } = arbeiterAttrappe();
  oeffneStrom(() => {}, () => {}, { SharedWorker: Arbeiter, EventSource: Quelle, fenster: fensterAttrappe() });
  gebaut[0].onerror();
  assert.equal(eigene, 2);
  assert.deepEqual(gebaut[0].gesendet.at(-1), { an: false }, 'the worker is told to leave this window out');
});

// The worker outlives a deploy while a window is open: a changed script needs a new name, or the old one keeps running.
test('the version moves with the worker script', () => {
  const summe = crypto.createHash('sha256').update(fs.readFileSync(WORKER)).digest('hex').slice(0, 16);
  assert.equal(`${STROM_VERSION}:${summe}`, GEPINNT, `stream_worker.js changed: raise STROM_VERSION in stream_source.js, then write "<version>:${summe}" here`);
});
const GEPINNT = '3:c7e2934d12dc24cb';
