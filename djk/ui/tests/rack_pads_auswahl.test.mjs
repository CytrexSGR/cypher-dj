// Which pad the player means: the page store of the rack (public/rack/rack_store.js) against the real rack routes, without a browser. A controller hit
// while a learned knob turns, a second load of the page, the target of RESAMPLE and the empty cells. Temp kits only, no core.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { rackBereich } from '../areas/rack/area.ts';
import { zaehleSchritte } from '../project/kit_history.ts';
import { schreibeKit, tmpOrdner } from './support/kit_build.mjs';

const CUTOFF = 'strom/1/rack/cutoff';
const warte = (ms) => new Promise((ok) => setTimeout(ok, ms));
let ladung = 0;

/** The rack of stream 1 on a temp kit, its routes called without an http server. */
function server(t, { noten = [36, 38] } = {}) {
  const d = tmpOrdner(t, 'rack-aw-');
  const kits = path.join(d, 'kits'), muster = path.join(d, 'muster');
  for (const x of [kits, muster]) fs.mkdirSync(x);
  fs.writeFileSync(path.join(muster, 'kit_ziel'), 'kit:techno\n');
  schreibeKit(path.join(kits, 'techno'), { noten, frames: 480 });
  const rack = rackBereich({ log: () => {}, quelle: () => 'andreas', kiGestoppt: () => false, sende: () => 1, verteile: () => {} }, { kitsOrdner: kits, musterOrdner: () => muster });
  const posts = [];
  const ruf = async (url, o = {}) => {
    const u = new URL(url, 'http://x');
    const r = rack.routen().find((x) => x.pfad === u.pathname);
    if (!r) return new Response('{"ok":false}', { status: 404 });
    const q = Readable.from(o.body ? [Buffer.from(o.body)] : []);
    q.headers = {};
    if (o.method === 'POST') posts.push([u.pathname, JSON.parse(o.body)]);
    let code, aus;
    const a = { writeHead: (c) => { code = c; return a; }, setHeader: () => {}, end: (s) => { aus = s; } };
    await r.handler(q, a, u);
    return new Response(aus, { status: code });
  };
  const pad = (note) => JSON.parse(fs.readFileSync(path.join(kits, 'techno', 'kit.json'), 'utf8')).klaenge.find((k) => k.note === note);
  return { rack, kits, ruf, posts, pad, schritte: () => zaehleSchritte(path.join(kits, 'techno')) };
}

/** A fresh load of the page: its own window and store module; `treffer` is a controller hit as stream.js hands it on. */
async function seite(s) {
  const fenster = new EventTarget(), offen = new Set();
  globalThis.window = fenster;
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  globalThis.fetch = (u, o) => { const p = s.ruf(u, o); offen.add(p); p.finally(() => offen.delete(p)); return p; };
  const { rackSpeicher } = await import(`../public/rack/rack_store.js?ladung=${++ladung}`);
  const ruhe = async () => { do { await Promise.allSettled([...offen]); await warte(5); } while (offen.size > 0); };
  const sp = rackSpeicher(1);
  await sp.hole(); await ruhe();
  return { sp, ruhe, treffer: async (note) => { fenster.dispatchEvent(new CustomEvent('djk:ereignis', { detail: { a: 'rack_pad', f: { strom: 1, note } } })); await ruhe(); } };
}

test('turning a learned knob while drumming changes only the pad the movement began on, as ONE undo step; the marking does not jump', async (t) => {
  const s = server(t);
  const p = await seite(s);
  p.sp.waehlePad(38); await p.ruhe();
  const markiert = [];
  p.sp.abonniere((sp) => markiert.push(sp.auswahl));
  for (const wert of [100, 90, 80]) {
    s.rack.lernen.greife(CUTOFF, wert);
    await p.treffer(38);
    await p.treffer(36);   // the last hit before the next value is the kick
    await warte(300);   // past the throttle of the knob write
  }
  await s.rack.lernen.leer();
  assert.equal(s.pad(36).cutoff, undefined, 'the kick is untouched');
  assert.equal(typeof s.pad(38).cutoff, 'number', 'the snare got the filter');
  assert.equal(s.schritte(), 1, 'one knob movement, one undo step');
  assert.equal(p.sp.auswahl, 38);
  assert.deepEqual([...new Set(markiert)].filter((n) => n !== 38), [], 'the marking never left the pad');
});

test('a second load of the page takes over the pad the server holds instead of moving it to the first pad', async (t) => {
  const s = server(t);
  const erste = await seite(s);
  erste.sp.waehlePad(38); await erste.ruhe();
  const zweite = await seite(s);
  assert.equal(zweite.sp.auswahl, 38);
  assert.equal(s.rack.lernen.auswahl(1), 38, 'the learned knobs still act on the pad of the player');
});

test('the pad the server holds is on a later page of the grid: the reload shows that page', async (t) => {
  const noten = Array.from({ length: 20 }, (_, i) => 36 + i);
  const s = server(t, { noten });
  const erste = await seite(s);
  erste.sp.waehlePad(54); await erste.ruhe();
  const zweite = await seite(s);
  assert.deepEqual([zweite.sp.auswahl, zweite.sp.seite], [54, 1]);
});

test('RESAMPLE without a pick since the page opened goes to the first free pad, after a click or a hit to that pad', async (t) => {
  const s = server(t);
  const p = await seite(s);
  assert.equal(p.sp.auswahl, 36, 'the first pad is shown');
  assert.equal(p.sp.resampleZiel(), 39, 'but nothing sounding is replaced unasked: the first free cell');
  await p.treffer(38);
  assert.equal(p.sp.resampleZiel(), 38);
  p.sp.waehlePad(36); await p.ruhe();
  assert.equal(p.sp.resampleZiel(), 36);
});

test('a kit without a free pad: RESAMPLE goes to the selected pad', async (t) => {
  const s = server(t, { noten: Array.from({ length: 128 }, (_, i) => i) });
  const p = await seite(s);
  assert.equal(p.sp.resampleZiel(), p.sp.auswahl);
  assert.equal(p.sp.auswahl, 0);
});

test('an empty cell can be chosen: it stays chosen, neither a knob on the page nor a learned knob writes, the take lands there', async (t) => {
  const s = server(t);
  const p = await seite(s);
  p.sp.waehlePad(38); await p.ruhe();
  p.sp.waehlePad(45); await p.ruhe();
  assert.deepEqual([p.sp.auswahl, p.sp.gewaehlt(), p.sp.resampleZiel()], [45, null, 45]);
  assert.equal(s.rack.lernen.auswahl(1), null, 'the server is told that no pad is selected');
  const n = s.posts.length;
  assert.equal(await p.sp.stelleEin(45, { cutoff: 500 }), false);
  assert.equal(s.posts.length, n, 'no request for a knob on an empty cell');
  s.rack.lernen.greife(CUTOFF, 64); await s.rack.lernen.leer();
  assert.deepEqual([s.pad(36).cutoff, s.pad(38).cutoff, s.schritte()], [undefined, undefined, 0], 'a learned knob writes into no pad');
  await p.sp.hole(); await p.ruhe();
  assert.equal(p.sp.auswahl, 45, 'a refresh of the state does not move it');
  await s.rack.legePads({ strom: 1, note: 45, stuecke: [{ daten: new Float32Array(960).fill(0.2), quelle: 'resample:master:1' }] });
  await new Promise((ok) => setTimeout(ok, 950));   // past the refresh pace of the store
  p.sp.brauche(); await p.ruhe();
  assert.equal(p.sp.gewaehlt()?.note, 45);
  assert.equal(s.rack.lernen.auswahl(1), 45, 'now a pad: the learned knobs act on it');
});

test('on an empty cell a pad hit while a learned knob turns stays there; the learned pad knob leaves it and the page follows', async (t) => {
  const s = server(t);
  const p = await seite(s);
  p.sp.waehlePad(45); await p.ruhe();
  s.rack.lernen.greife(CUTOFF, 64);
  await p.treffer(38);
  s.rack.lernen.greife(CUTOFF, 80); await s.rack.lernen.leer();
  assert.deepEqual([p.sp.auswahl, p.sp.resampleZiel(), s.schritte()], [45, 45, 0]);
  s.rack.lernen.greife('strom/1/rack/pad', 127);
  await new Promise((ok) => setTimeout(ok, 950));   // past the refresh pace of the store
  p.sp.brauche(); await p.ruhe();
  assert.deepEqual([p.sp.auswahl, p.sp.resampleZiel()], [38, 38]);
});

test('the pad the server keeps for a turning knob is no pick: RESAMPLE stays on the free cell, not on a pad nobody chose', async (t) => {
  const s = server(t);
  const p = await seite(s);
  assert.equal(p.sp.resampleZiel(), 39);
  s.rack.lernen.greife(CUTOFF, 64);
  await p.treffer(38);   // the server keeps the kick, the pad of the movement
  await s.rack.lernen.leer();
  assert.deepEqual([p.sp.auswahl, p.sp.resampleZiel()], [36, 39]);
  await new Promise((ok) => setTimeout(ok, 950));
  p.sp.brauche(); await p.ruhe();
  assert.equal(p.sp.resampleZiel(), 39, 'the next state does not turn it into a pick either');
  p.sp.waehlePad(38); await p.ruhe();
  assert.equal(p.sp.resampleZiel(), 38, 'a click is one');
});

test('picking another kit forgets the pick: the target is a free cell of the new kit again', async (t) => {
  const s = server(t);
  schreibeKit(path.join(s.kits, 'other'), { noten: [36], frames: 480 });
  const p = await seite(s);
  p.sp.waehlePad(38); await p.ruhe();
  await p.sp.waehleKit('other'); await p.ruhe();
  assert.equal(p.sp.resampleZiel(), 37);
});

test('without a knob movement a controller hit selects its pad, on the page and on the server', async (t) => {
  const s = server(t);
  const p = await seite(s);
  assert.equal(p.sp.auswahl, 36);
  await p.treffer(38);
  assert.equal(p.sp.auswahl, 38);
  assert.equal(s.rack.lernen.auswahl(1), 38);
});
