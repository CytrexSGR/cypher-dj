// The page script public/app.js itself, on a minimal stand-in DOM: keys in, the requests it sends out, the server side is
// the real store.ts. Covers what a test of speichere() alone cannot see: what the page really puts into the PUT body,
// and what the frame loop does with a loop that was just left.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { lade, speichere } from '../store.ts';
import { tmpOrdner } from './helpers.mjs';

const REL = 'ordner/Loop_Track.mp3';
const DAUER = 60;

// Element stand-in: any property the page asks for exists
function element() {
  const hoerer = {};
  // children[n] exists when the page asks for it
  const kinder = new Proxy([], { get: (a, k) => (typeof k === 'string' && /^\d+$/.test(k) ? (a[k] ??= element()) : a[k]) });
  const el = {
    hoerer, value: '', textContent: '', innerHTML: '', className: '', hidden: true, checked: false, dataset: {}, width: 0, height: 0,
    offsetHeight: 0, firstChild: null, children: kinder,
    style: { setProperty() {} }, classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(art, f) { (hoerer[art] ??= []).push(f); },
    append() {}, replaceChildren() {}, add() {}, focus() {}, blur() {}, select() {}, scrollIntoView() {},
    querySelector() { el.kind ??= element(); return el.kind; }, querySelectorAll() { return []; },
    getBoundingClientRect() { return { width: 0, height: 0, left: 0, top: 0 }; },
    getContext() { return new Proxy({}, { get: (o, k) => (k === 'measureText' ? () => ({ width: 0 }) : o[k] ?? (() => {})), set: (o, k, v) => { o[k] = v; return true; } }); },
  };
  el.firstChild = { textContent: '' };
  return el;
}

// Silent 60 s waveform in the server's format: 32 byte header, then 6 bytes per frame
function welle() {
  const rahmen = 600;
  const b = new ArrayBuffer(32 + rahmen * 6);
  const v = new DataView(b);
  v.setUint32(8, rahmen, true); v.setUint32(12, 48000, true); v.setUint32(16, 4800, true); v.setFloat32(20, DAUER, true);
  return b;
}

const warte = (ms = 20) => new Promise((r) => setTimeout(r, ms));
async function bis(f) { for (let i = 0; i < 200 && !f(); i++) await warte(10); assert.ok(f(), 'timed out'); }

let lauf = 0;
async function seite(t) {
  const d = tmpOrdner(t);
  const wurzel = path.join(d, 'musik');
  const daten = path.join(d, 'data');
  fs.mkdirSync(path.join(wurzel, 'ordner'), { recursive: true });
  fs.writeFileSync(path.join(wurzel, REL), 'not really an mp3');

  const elemente = new Map();
  const $ = (id) => { if (!elemente.has(id)) elemente.set(id, element()); return elemente.get(id); };
  const tasten = [];
  let bilder = [];
  const audios = [];
  let gespeichert = 0;
  class Audio {
    constructor() { this.paused = true; this.currentTime = 0; audios.push(this); }
    addEventListener() {}
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  const json = (o) => ({ ok: true, json: async () => o });
  const fetchErsatz = async (url, opt = {}) => {
    if (url === '/api/vorhoerer/status') return json({ aktiv: false });
    if (url === '/api/tracks') return json({ tracks: [{ rel: REL, titel: 'Loop', artist: null, bpm: 120, tonart: '8A', energie: 5, cues: 0 }], listen: [] });
    if (url === '/api/status') return json({ vorrechnen: { laeuft: false, gesamt: 0, fertig: 0 } });
    if (url.startsWith('/api/welle')) { const b = welle(); return { ok: true, arrayBuffer: async () => b, headers: { get: () => '0' } }; }
    if (url.startsWith('/api/cues') && opt.method === 'PUT') {
      const datei = speichere(daten, wurzel, REL, { titel: 'Loop', artist: null, tbpm: 120, tkey: '8A' }, JSON.parse(opt.body), DAUER);
      gespeichert++;
      return json({ datei });
    }
    if (url.startsWith('/api/cues')) return json({ datei: lade(daten, REL), traktor: null, schluessel_passt: true });
    throw new Error(`unexpected request ${url}`);
  };
  const alt = {};
  const neu = {
    window: { addEventListener() {}, devicePixelRatio: 1, innerWidth: 1920 },
    document: { getElementById: $, createElement: element, createDocumentFragment: element, querySelector: () => element(), querySelectorAll: () => [], addEventListener: (art, f) => { if (art === 'keydown') tasten.push(f); }, activeElement: null },
    fetch: fetchErsatz, Audio, CSS: { escape: (s) => s }, Option: class {},
    requestAnimationFrame: (f) => { bilder.push(f); return bilder.length; },
  };
  for (const [k, v] of Object.entries(neu)) { alt[k] = globalThis[k]; globalThis[k] = v; }
  t.after(() => { bilder = []; Object.assign(globalThis, alt); });

  await import(`../public/app.js?lauf=${++lauf}`);
  const z = globalThis.window.__cues;
  await bis(() => z.sicht.length === 1);
  const oeffne = async () => {
    const n = z.ladezeiten.length;
    for (const f of $('zeilen').hoerer.click) f({ target: { closest: () => ({ dataset: { rel: REL } }) } });
    await bis(() => z.ladezeiten.length > n);
  };
  const taste = (key, code = key) => { for (const f of tasten) f({ key, code, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, preventDefault() {} }); };
  // one screen frame, with the playhead at `s`
  const bild = (s) => { if (s !== undefined) audios[0].currentTime = s; const jetzt = bilder; bilder = []; for (const f of jetzt) f(); };
  return { z, $, taste, bild, oeffne, daten, audio: () => audios[0], gespeichert: () => gespeichert };
}

test('a loop set in the page still is a loop in the file and after opening the track again', async (t) => {
  const s = await seite(t);
  await s.oeffne();
  s.taste('l', 'KeyL');
  await bis(() => s.gespeichert() === 1);
  assert.equal(lade(s.daten, REL).cues[0].laenge_takte, 4);
  await s.oeffne();
  assert.equal(s.z.cues.get(1).laenge_takte, 4);
  s.taste('2', 'Digit2'); // any further save keeps it
  await bis(() => s.gespeichert() === 2);
  assert.equal(lade(s.daten, REL).cues[0].laenge_takte, 4);
  assert.equal(lade(s.daten, REL).cues[1].laenge_takte, undefined);
});

for (const [name, key, code] of [['L', 'l', 'KeyL'], ['Escape', 'Escape', 'Escape']]) {
  test(`${name} leaves a loop while the track plays, and it arms again only after the playhead was outside`, async (t) => {
    const s = await seite(t);
    await s.oeffne();
    s.taste('l', 'KeyL'); // 4 bars at 120 BPM: 0 to 8 s
    s.taste(' ', 'Space');
    s.bild(2);
    assert.equal(s.z.aktivLoop?.slot, 1);
    s.taste(key, code);
    s.bild(3);
    s.bild(7.9);
    assert.equal(s.z.aktivLoop, null);
    s.bild(9); // out of the range
    s.bild(2); // and back in
    assert.equal(s.z.aktivLoop?.slot, 1);
  });
}

test('after leaving a loop, its pad and a jump back into it arm it again', async (t) => {
  const s = await seite(t);
  await s.oeffne();
  s.taste('l', 'KeyL');
  s.taste(' ', 'Space');
  s.bild(2);
  s.taste('Escape');
  s.taste('1', 'Digit1');
  assert.equal(s.z.aktivLoop?.slot, 1);
  s.taste('Escape');
  s.bild(3);
  s.taste('Home'); // a jump to the first beat, inside the loop
  s.bild();
  assert.equal(s.z.aktivLoop?.slot, 1);
});
