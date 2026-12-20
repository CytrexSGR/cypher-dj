// Riser-Sampler storage and render queue (plan task 5): the cache key, the queue (debounce, one render at a time, a newer batch drops the old one,
// one commit per batch, an error per pad) and the sidecar. The render, the cache and the commit are hooks, so nothing here renders or touches a project.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RISER_VORGABE } from '../riser/model.ts';
import { RUHE_MS, RiserWarteschlange, leseRiser, riserSchluessel, schreibeRiser } from '../riser/storage.ts';

const SHA = 'c'.repeat(64);
const verb = { ...RISER_VORGABE }, echo = { ...RISER_VORGABE, art: 'echo' };
const ton = () => { const d = new Float32Array(2000); d.fill(0.2); return d; };

/** Hooks with spies. `render` may be replaced; every commit lands in `commits`. */
function haken(o = {}) {
  const h = {
    renders: [], schreibt: [], commits: [], laeuft: 0, hoechstens: 0, cache: new Map(), aenderungen: [],
    async rendere(wort, e, bpm) {
      h.laeuft++; h.hoechstens = Math.max(h.hoechstens, h.laeuft);
      try { h.renders.push({ e, bpm, n: wort.length }); return await (o.render ? o.render(wort, e, bpm, h.renders.length) : ton()); } finally { h.laeuft--; }
    },
    vorhanden: (s) => h.cache.get(s) ?? null,
    schreibe: (s, d) => { const w = { sha256: s.slice(0, 64), frames: d.length / 2, hinweis: `loops/riser-${s}.wav` }; h.schreibt.push(s); h.cache.set(s, w); return w; },
    async uebernehmen(deck, ergebnisse) { if (o.uebernehmen) await o.uebernehmen(deck, ergebnisse); h.commits.push({ deck, ergebnisse }); },
    geaendert: (deck, stand) => h.aenderungen.push({ deck, ...stand }),
  };
  return h;
}
const auftrag = (pad, e = verb, bpm = 120) => ({ pad, wortSha: `${pad}`.repeat(64).slice(0, 64), wort: () => new Float32Array(960), einstellung: e, bpm });
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

test('the key is the same for a verb at two tempi and differs for an echo, for a motion verb and for another word or setting', () => {
  assert.match(riserSchluessel(SHA, verb, 120), /^[0-9a-f]{64}$/);
  assert.equal(riserSchluessel(SHA, verb, 120), riserSchluessel(SHA, verb, 90));
  assert.notEqual(riserSchluessel(SHA, echo, 120), riserSchluessel(SHA, echo, 90));
  assert.equal(riserSchluessel(SHA, echo, 120), riserSchluessel(SHA, echo, 120));
  assert.notEqual(riserSchluessel(SHA, { ...verb, bewegung: true }, 120), riserSchluessel(SHA, { ...verb, bewegung: true }, 90), 'a tremolo is on the grid');
  assert.notEqual(riserSchluessel(SHA, verb, 120), riserSchluessel('d'.repeat(64), verb, 120));
  assert.notEqual(riserSchluessel(SHA, verb, 120), riserSchluessel(SHA, { ...verb, menge: 0.6 }, 120));
  const umgestellt = Object.fromEntries(Object.entries(verb).reverse());
  assert.equal(riserSchluessel(SHA, umgestellt, 120), riserSchluessel(SHA, verb, 120), 'the order of the keys does not matter');
});

test('a riser whose key is already in the project is not rendered again (render and write spies stay at 0), the commit still gets it', async () => {
  const h = haken(), q = new RiserWarteschlange(h, { ruheMs: 5 });
  const a = auftrag(1), s = riserSchluessel(a.wortSha, a.einstellung, 120);
  h.cache.set(s, { sha256: 'e'.repeat(64), frames: 1000, hinweis: `loops/riser-${s}.wav` });
  q.stelle('d1', [a], { sofort: true });
  await q.leer();
  assert.equal(h.renders.length, 0); assert.equal(h.schreibt.length, 0);
  assert.equal(h.commits.length, 1);
  assert.deepEqual(h.commits[0].ergebnisse.map((r) => [r.pad, r.schluessel, r.riser.sha256, r.bpm]), [[1, s, 'e'.repeat(64), 120]]);
});

test('three stelle calls inside the quiet time give one batch of the newest settings', async () => {
  const h = haken(), q = new RiserWarteschlange(h, { ruheMs: 40 });
  q.stelle('d1', [auftrag(1, { ...verb, menge: 0.1 }), auftrag(2, { ...verb, menge: 0.1 })]);
  await warte(10);
  q.stelle('d1', [auftrag(1, { ...verb, menge: 0.2 }), auftrag(2, { ...verb, menge: 0.2 })]);
  await warte(10);
  q.stelle('d1', [auftrag(1, { ...verb, menge: 0.3 }), auftrag(2, { ...verb, menge: 0.3 })]);
  assert.equal(q.stand('d1').rendert, 2, 'both pads wait');
  await q.leer();
  assert.equal(h.commits.length, 1);
  assert.equal(h.renders.length, 2);
  assert.deepEqual(h.renders.map((r) => r.e.menge), [0.3, 0.3]);
  assert.equal(RUHE_MS, 400);
});

test('one render at a time, also across two decks, in the order of the batch', async () => {
  const h = haken({ render: async () => { await warte(8); return ton(); } }), q = new RiserWarteschlange(h, { ruheMs: 1 });
  q.stelle('d1', [auftrag(1), auftrag(2), auftrag(3)], { sofort: true });
  q.stelle('d2', [auftrag(4), auftrag(5)], { sofort: true });
  await q.leer();
  assert.equal(h.hoechstens, 1);
  assert.equal(h.renders.length, 5);
  assert.equal(h.commits.length, 2);
  assert.deepEqual(h.commits.map((c) => c.ergebnisse.map((r) => r.pad)), [[1, 2, 3], [4, 5]]);
});

test('a batch of old settings that ends after a newer stelle commits nothing, the new batch lands', async () => {
  let freigabe;
  const tor = new Promise((r) => { freigabe = r; });
  const h = haken({ render: async (w, e) => { if (e.menge === 0.1) await tor; return ton(); } }), q = new RiserWarteschlange(h, { ruheMs: 1 });
  q.stelle('d1', [auftrag(1, { ...verb, menge: 0.1 }), auftrag(2, { ...verb, menge: 0.1 })], { sofort: true });
  await warte(10);   // the first render of the old batch is under way
  q.stelle('d1', [auftrag(1, { ...verb, menge: 0.9 })], { sofort: true });
  assert.equal(q.stand('d1').rendert, 1, 'the old batch is dropped from the count');
  freigabe();
  await q.leer();
  assert.equal(h.commits.length, 1, 'nothing of the old batch was committed');
  assert.deepEqual(h.commits[0].ergebnisse.map((r) => r.pad), [1]);
  assert.equal(h.renders.filter((r) => r.e.menge === 0.1).length, 1, 'the second pad of the old batch was never rendered');
  assert.equal(h.commits[0].ergebnisse[0].schluessel, riserSchluessel(auftrag(1).wortSha, { ...verb, menge: 0.9 }, 120));
});

test('a render error of one pad lands in the state with its reason, the other pads land', async () => {
  const h = haken({ render: async (w, e, bpm, n) => { if (n === 2) throw Object.assign(new Error('x'), { grund: 'hall_render_fehlt' }); return ton(); } });
  const q = new RiserWarteschlange(h, { ruheMs: 1 });
  q.stelle('d1', [auftrag(1), auftrag(2), auftrag(3)], { sofort: true });
  await q.leer();
  assert.deepEqual(h.commits[0].ergebnisse.map((r) => r.pad), [1, 3]);
  assert.deepEqual(q.stand('d1'), { rendert: 0, fehler: [{ pad: 2, grund: 'hall_render_fehlt' }] });
  assert.deepEqual(q.padStand('d1', 2), { lage: 'fehler', grund: 'hall_render_fehlt' });
  assert.equal(q.padStand('d1', 1), null);
  q.stelle('d1', [auftrag(2)], { sofort: true });
  assert.deepEqual(q.padStand('d1', 2), { lage: 'rendert' }, 'a new batch clears the error of its pads');
  await q.leer();
});

test('a failed commit puts every pad of the batch into the state', async () => {
  const h = haken({ uebernehmen: async () => { throw Object.assign(new Error('x'), { grund: 'projekt_gewechselt' }); } });
  const q = new RiserWarteschlange(h, { ruheMs: 1 });
  q.stelle('d1', [auftrag(1), auftrag(2)], { sofort: true });
  await q.leer();
  assert.deepEqual(q.stand('d1').fehler, [{ pad: 1, grund: 'projekt_gewechselt' }, { pad: 2, grund: 'projekt_gewechselt' }]);
  assert.equal(q.stand('d1').rendert, 0);
});

test('a silent or too short result is a result without a riser (riser null), nothing is written', async () => {
  const h = haken({ render: async (w, e, bpm, n) => (n === 1 ? null : new Float32Array(400)) }), q = new RiserWarteschlange(h, { ruheMs: 1 });
  q.stelle('d1', [auftrag(1), auftrag(2)], { sofort: true });
  await q.leer();
  assert.deepEqual(h.commits[0].ergebnisse.map((r) => r.riser), [null, null]);
  assert.equal(h.schreibt.length, 0);
});

test('the state is announced on every change of the queue', async () => {
  const h = haken(), q = new RiserWarteschlange(h, { ruheMs: 1 });
  q.stelle('d1', [auftrag(1), auftrag(2)], { sofort: true });
  await q.leer();
  assert.equal(h.aenderungen[0].rendert, 2);
  assert.equal(h.aenderungen.at(-1).rendert, 0);
});

test('the sidecar of a project is read back, and a damaged file is riser_defekt', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'riser-ablage-'));
  try {
    assert.deepEqual(leseRiser(dir), { v: 1, decks: {} });
    const d = { v: 1, decks: { 1: { einstellung: { ...echo, menge: 0.3 }, pads: { 1: { name: 'A', quelle_sha: SHA, von: 0, bis: 4000, wort_sha: SHA, schluessel: 'k', bpm: 120 } } } } };
    schreibeRiser(dir, d);
    assert.deepEqual(leseRiser(dir), JSON.parse(JSON.stringify(d)));
    fs.writeFileSync(path.join(dir, 'riser', 'riser.json'), '{"v":2}');
    assert.throws(() => leseRiser(dir), (e) => e.grund === 'riser_defekt');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
