// Rack play-in, live side (areas/live/rack_recording.ts): pad hits of a stream collected per pass, written once near the pass end as a rack-take block, with
// ODUB / REPL, latency, LOOP / COUNT-IN start, UNDO PASS and QUANT LAST. A host double holds the pattern text in memory; no studio, no core, no clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json, quelleAusKopf } from '../http/transport.ts';
import { RackAufnahme, rackAufnahmeBereich, standardTreffer } from '../areas/live/rack_recording.ts';
import { leseText } from '../project/rack_take.ts';

const PADS = [{ note: 36, name: 'bd', variante: 0 }, { note: 38, name: 'sd', variante: 0 }, { note: 42, name: 'hh', variante: 0 }, { note: 43, name: 'hh', variante: 1 }];

function bau(o = {}) {
  const w = { text: (o.text ?? '').replace(/\n$/, ''), schreibt: [], klicks: [], latenz: o.latenz ?? null, ms: 1000, ablehnen: null, log: [] };
  // like the real host: the pattern file is `text.trim() + "\n"` (generator/src/pattern_storage.mjs) and the reader takes one closing newline off (pattern_state.mjs)
  const host = {
    lese: () => w.text,
    schreibe: async (strom, text, quelle) => { if (w.ablehnen) return { ok: false, fehler: w.ablehnen }; w.schreibt.push({ strom, text, quelle }); w.text = text.trim(); return { ok: true }; },
    pads: () => PADS, proTakt: () => o.proTakt ?? 4, latenz: () => w.latenz, klick: (a, q) => w.klicks.push({ ...a, quelle: q }),
    jetzt: () => w.ms, log: (z) => w.log.push(z),
  };
  const r = new RackAufnahme(host);
  // the core clock: beat b at wall time `ms`; 120 BPM = 2 beats per second, so 1000 ms = 2 beats
  const uhr = (beat) => { r.ereignis('/uhr', { beat, bpm: 120 }); };
  const treffer = (beat, ton = 36, vel = 100) => r.treffer({ strom: 1, ton, vel, beat });
  return { r, w, uhr, treffer, host };
}
// a pad hit of a kit stream as the core reports it (INTERFACES 5.8 /e/pad; W3-C: spur 129..144 = the kit of stream 1..16, ton_ziel = the pad note of the kit)
const padEreignis = (strom, tonZiel, vel, beat) => ({ quelle: 4, kanal: 10, ton: 44, vel, spur: 128 + strom, ton_ziel: tonZiel, sample: 0n, beat });
const reihe = (text, ton) => leseText(text).gitter?.reihen.find((x) => x.ton === ton)?.vel ?? [];
const schritte = (text, ton) => reihe(text, ton).flatMap((v, i) => (v > 0 ? [i] : []));

test('(1) four bars of pad hits are written once, before the pass ends, as a rack-take block', async () => {
  const { r, w, uhr, treffer } = bau();
  await r.schalte(1, true, { takte: 4, raster: '1/16' });
  uhr(0);
  const gemeint = [[0.02, 36], [4.01, 38], [8.0, 36], [12.51, 42], [15.0, 43]];
  for (const [b, ton] of gemeint) assert.ok(treffer(b + 0.0, ton));
  uhr(8);
  await r.ruhe();
  assert.equal(w.schreibt.length, 0, 'nothing is written before the flush point of the pass');
  uhr(15.0);   // one beat before the pass end at 16
  await r.ruhe();
  assert.equal(w.schreibt.length, 1);
  const g = leseText(w.text).gitter;
  assert.equal(g.takte, 4);
  assert.deepEqual(schritte(w.text, 36), [0, 32]);
  assert.deepEqual(schritte(w.text, 38), [16]);
  assert.deepEqual(schritte(w.text, 42), [50]);
  assert.deepEqual(schritte(w.text, 43), [60]);
  assert.match(w.text, /hh:1/, 'a bank with two variants is written with its variant');
  assert.match(w.text, /s\("bd /, 'a single-variant bank is written plain');
  assert.match(w.text, /\.slow\(4\)/);
  uhr(15.5);   // the flush point of this pass went by: nothing new
  await r.ruhe();
  assert.equal(w.schreibt.length, 1);
});

test('(2) a hit behind the flush point waits for the next flush', async () => {
  const { r, w, uhr, treffer } = bau();
  await r.schalte(1, true, { takte: 1 });
  uhr(0); treffer(0.0);
  uhr(3.1); await r.ruhe();
  assert.equal(w.schreibt.length, 1);
  treffer(3.6, 42);   // after the flush point of pass 0
  uhr(7.1); await r.ruhe();
  assert.equal(w.schreibt.length, 2);
  assert.deepEqual(schritte(w.text, 36), [0]);
  assert.deepEqual(schritte(w.text, 42), [14]);
});

test('(3) UNDO PASS puts the block of before back byte for byte, the code in front stays', async () => {
  const { r, w, uhr, treffer } = bau({ text: 's("sd*2")\n' });
  await r.schalte(1, true, { takte: 1 });
  uhr(0); treffer(0.0); uhr(3.2); await r.ruhe();
  const t1 = w.text;
  uhr(4); treffer(5.0, 42); uhr(7.2); await r.ruhe();
  assert.notEqual(w.text, t1);
  assert.equal(r.stand(1).schritte, 2);
  await r.zurueck(1);
  assert.equal(w.text, t1);
  await r.zurueck(1);
  assert.equal(w.text, 's("sd*2")');
  await assert.rejects(() => r.zurueck(1), (e) => e.grund === 'nichts_zurueck');
});

test('(4) REPL replaces per pass only the played range; an empty pass removes nothing', async () => {
  const { r, w, uhr, treffer } = bau();
  await r.schalte(1, true, { takte: 1, art: 'odub' });
  uhr(0); for (const b of [0, 1, 2, 3]) treffer(b); uhr(3.1); await r.ruhe();
  assert.deepEqual(schritte(w.text, 36), [0, 4, 8, 12]);
  await r.einstellen(1, { art: 'repl' });
  uhr(4); treffer(4 + 1.0, 38); uhr(7.1); await r.ruhe();   // plays step 4 only: replaces step 4, keeps the rest
  assert.deepEqual(schritte(w.text, 36), [0, 8, 12]);
  assert.deepEqual(schritte(w.text, 38), [4]);
  const vorher = w.text, n = w.schreibt.length;
  uhr(8); uhr(11.1); await r.ruhe();   // a pass without a hit
  assert.equal(w.text, vorher);
  assert.equal(w.schreibt.length, n);
});

test('(5) latency: the player plays to what he hears, so the hit is moved back by ausgang_vorhalt plus the device offset', async () => {
  // 4800 + 4800 samples at 48 kHz = 0.2 s = 0.4 beat at 120 BPM
  const { r, w, uhr, treffer } = bau({ latenz: { rate: 48000, bpm: 120, vorhalt_samples: 4800, versatz_samples: 4800 } });
  await r.schalte(1, true, { takte: 1, raster: '1/16' });
  uhr(0); treffer(1.4); uhr(3.1); await r.ruhe();
  assert.deepEqual(schritte(w.text, 36), [4]);
});

test('(6) LOOP waits for the next pass start; a hit before it is not recorded', async () => {
  const { r, w, uhr, treffer } = bau();
  uhr(5.0);
  await r.schalte(1, true, { takte: 1, start: 'loop' });
  assert.equal(r.stand(1).ab_beat, 8);
  assert.equal(treffer(6.0), false);
  assert.equal(treffer(8.5), true);
  uhr(11.1); await r.ruhe();
  assert.deepEqual(schritte(w.text, 36), [2]);
});

test('(7) COUNT-IN: at least one bar over /k/live/klick, then the next pass start', async () => {
  const { r, w, uhr } = bau();
  uhr(5.0);
  const s = await r.schalte(1, true, { takte: 2, start: 'vorz' }, 'cypher');
  assert.equal(s.ab_beat, 16);
  assert.deepEqual(w.klicks, [{ an: 1, ab_beat: 16, takte: 3, quelle: 'cypher' }]);
  uhr(13.2);
  assert.equal(r.stand(1).einzaehl, 3);
  await assert.rejects(() => bau().r.schalte(1, true, { start: 'loop' }), (e) => e.grund === 'keine_uhr');
});

test('(8) QUANT LAST quantises the last written pass again with the setting now in force, as the same undo level', async () => {
  const { r, w, uhr, treffer } = bau();
  await r.schalte(1, true, { takte: 1, raster: '1/16' });
  uhr(0); treffer(0.1); treffer(1.3, 42); uhr(3.1); await r.ruhe();
  assert.deepEqual(schritte(w.text, 36), [0]);
  assert.deepEqual(schritte(w.text, 42), [5]);
  r.einstellen(1, { raster: '1/4' });
  await r.nachquant(1);
  assert.deepEqual(schritte(w.text, 36), [0]);
  assert.deepEqual(schritte(w.text, 42), [1]);   // the grid of this pass is the 1/4 raster now: one step per beat
  assert.equal(leseText(w.text).gitter.teilung, 1);
  assert.equal(r.stand(1).schritte, 1);
  await r.zurueck(1);
  assert.equal(w.text, '');
});

test('(9) a write the stream refuses keeps the hits for the next flush and shows the reason', async () => {
  const { r, w, uhr, treffer } = bau();
  await r.schalte(1, true, { takte: 1 });
  uhr(0); treffer(0.0);
  w.ablehnen = 'Line 1: auto is off';
  uhr(3.1); await r.ruhe();
  assert.equal(r.stand(1).fehler, 'Line 1: auto is off');
  assert.equal(r.stand(1).offen, 1);
  w.ablehnen = null;
  uhr(7.1); await r.ruhe();
  assert.deepEqual(schritte(w.text, 36), [0]);
  assert.equal(r.stand(1).fehler, null);
});

test('(10) code before the block that ends in ";" is reported, nothing is written', async () => {
  const { r, w, uhr, treffer } = bau({ text: 's("bd*4");\n' });
  await r.schalte(1, true, { takte: 1 });
  uhr(0); treffer(0.0); uhr(3.1); await r.ruhe();
  assert.equal(w.text, 's("bd*4");');
  assert.match(r.stand(1).fehler, /";"/);
});

test('(11) stopping writes what is pending; a hit of a stream that is not armed or of an unknown pad is dropped', async () => {
  const { r, w, uhr, treffer } = bau();
  assert.equal(treffer(0.0), false);
  await r.schalte(1, true, { takte: 1 });
  uhr(0); treffer(0.0); treffer(1.0, 99);
  await r.schalte(1, false);
  assert.deepEqual(schritte(w.text, 36), [0]);
  assert.deepEqual(leseText(w.text).gitter.reihen.map((x) => x.ton), [36]);
  assert.equal(r.stand(1).an, false);
});

test('(12) /e/pad as the core reports it: spur 129..144 is the kit of stream spur - 128, ton_ziel its pad note; a note-off or a project track is none', () => {
  // the event has exactly the fields of the contract (osc.json), so the test builds it from them and not from an invented one
  const felder = JSON.parse(fs.readFileSync(new URL('../../contract/osc.json', import.meta.url), 'utf8')).adressen.find((m) => m.adresse === '/e/pad').felder;
  const ev = padEreignis(1, 38, 90, 3);
  assert.deepEqual(Object.keys(ev).sort(), felder.map((f) => f.name).sort(), 'the test event has the fields of /e/pad');
  assert.deepEqual(standardTreffer(ev), { strom: 1, ton: 38, vel: 90, beat: 3 });
  assert.deepEqual(standardTreffer(padEreignis(3, 40, 64, 1.5)), { strom: 3, ton: 40, vel: 64, beat: 1.5 });
  assert.deepEqual(standardTreffer(padEreignis(16, 255, 1, 0)), { strom: 16, ton: 255, vel: 1, beat: 0 });
  assert.equal(standardTreffer(padEreignis(1, 38, 0, 3)), null, 'a note off');
  assert.equal(standardTreffer({ ...ev, spur: 5 }), null, 'a pad hit of a project track is no kit hit');
  assert.equal(standardTreffer({ ...ev, spur: 145 }), null);
  assert.equal(standardTreffer({ ...ev, spur: 128 }), null);
  assert.equal(standardTreffer({ ...ev, ton_ziel: undefined }), null);
  assert.equal(standardTreffer({ ...ev, ton_ziel: 256 }), null);
});

test('(13) the hook feeds the recorder: /uhr and /e/pad of the core', async () => {
  const { r, w } = bau();
  await r.schalte(1, true, { takte: 1 });
  r.ereignis('/uhr', { beat: 0, bpm: 120 });
  r.ereignis('/e/pad', padEreignis(1, 36, 100, 0.5));
  r.ereignis('/uhr', { beat: 3.2, bpm: 120 });
  await r.ruhe();
  assert.deepEqual(schritte(w.text, 36), [2]);
  // a new core generation drops what was heard
  r.ereignis('/k/willkommen', { generation: 1 });
  r.ereignis('/e/pad', padEreignis(1, 36, 100, 4.5));
  r.ereignis('/e/neustart', { generation: 2 });
  assert.equal(r.stand(1).offen, 0);
});

test('S2: a click on a pad of the page enters the take with the clock of now, without the device offset, and only while armed', async () => {
  const { r, w, uhr } = bau({ latenz: { rate: 48000, bpm: 120, vorhalt_samples: 0, versatz_samples: 24000 } });   // 24000 samples = one beat of device offset
  uhr(0);
  assert.equal(r.klick(1, 36, 100), false, 'not armed: nothing');
  await r.schalte(1, true, { takte: 1, raster: '1/16' });
  w.ms += 500;   // the clock ran one beat on since the last /uhr
  assert.equal(r.klick(1, 36, 100), true);
  uhr(3.2); await r.ruhe();
  assert.deepEqual(schritte(w.text, 36), [4], 'beat 1: the device offset does not apply to a mouse click');
});

async function mitServer(t, o = {}) {
  const b = bau(o), quelle = { v: 'andreas' }, ki = { v: false };
  const ctx = { log: (z) => b.w.log.push(z), quelle: () => quelle.v, kiGestoppt: () => ki.v };
  const router = new Router();
  const bereich = rackAufnahmeBereich(ctx, { ...b.host });
  router.melde(bereich);
  const server = http.createServer(async (q, a) => {
    quelleAusKopf(q);
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const rt = router.finde(q.method ?? '', url.pathname);
    if (!rt) return json(a, 404, { fehler: 'keine_route' });
    await rt.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  return { ...b, bereich, quelle, ki, hole: async (p) => { const r = await fetch(base + p); return { code: r.status, j: await r.json() }; },
    post: async (body) => { const r = await fetch(`${base}/rack/aufnahme`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { code: r.status, j: await r.json() }; } };
}

test('(14) the routes: arm, hit, state, undo, refusals', async (t) => {
  const s = await mitServer(t);
  const a = await s.post({ aktion: 'start', takte: 1, raster: '1/8', art: 'repl' });
  assert.equal(a.code, 200); assert.equal(a.j.an, true); assert.equal(a.j.art, 'repl'); assert.equal(a.j.raster, '1/8');
  s.bereich.ereignis('/uhr', { beat: 0, bpm: 120 });
  s.bereich.ereignis('/e/pad', padEreignis(1, 36, 100, 1.1));
  assert.equal((await s.hole('/rack/aufnahme?strom=1')).j.offen, 1);
  s.bereich.ereignis('/uhr', { beat: 3.2, bpm: 120 });
  await s.r.ruhe();
  const z = await s.post({ aktion: 'zurueck' });
  assert.equal(z.code, 200); assert.equal(s.w.text, '');
  assert.equal((await s.post({ aktion: 'zurueck' })).j.grund, 'nichts_zurueck');
  assert.equal((await s.post({ aktion: 'start', raster: 'zelle' })).code, 400);
  assert.equal((await s.post({ aktion: 'start', takte: 3 })).code, 400);
  assert.equal((await s.post({ aktion: 'tanzen' })).code, 400);
  assert.equal((await s.post({ aktion: 'einstellen', strom: 9 })).code, 400);
  s.quelle.v = 'cypher'; s.ki.v = true;
  assert.equal((await s.post({ aktion: 'start' })).j.grund, 'ki_gestoppt');
  assert.equal((await s.hole('/rack/aufnahme?strom=7')).code, 400);
});

test('(16) without a host reading, the latency is built from /zustand/rec, the clock and the device offset', async () => {
  const { host } = bau();
  const { latenz, ...ohne } = host;
  const w = { text: '' };
  const r2 = new RackAufnahme({ ...ohne, lese: () => w.text, schreibe: async (_s, t) => { w.text = t; return { ok: true }; }, geraeteVersatz: () => 4800 });
  await r2.schalte(1, true, { takte: 1, raster: '1/16' });
  r2.ereignis('/uhr', { beat: 0, bpm: 120 });
  r2.ereignis('/zustand/rec', { ausgang_vorhalt: 4800 });   // 0.1 s + the device 0.1 s = 0.2 s = 0.4 beat at 120 BPM
  r2.treffer({ strom: 1, ton: 36, vel: 100, beat: 1.4 });
  r2.ereignis('/uhr', { beat: 3.1, bpm: 120 }); await r2.ruhe();
  assert.deepEqual(schritte(w.text, 36), [4]);
});

test('(17) review fix: UNDO and QUANT LAST leave a block alone that was changed since the last write', async () => {
  const { r, w, uhr, treffer } = bau({ text: 's("sd*2")\n' });
  await r.schalte(1, true, { takte: 1 });
  uhr(0); treffer(0.0); treffer(1.0, 42); uhr(3.2); await r.ruhe();
  const geschrieben = w.text;
  // (a) the block no longer reads (two names in one row)
  w.text = geschrieben.replace('s("bd', 's("sd');
  await assert.rejects(() => r.zurueck(1), (e) => e.grund === 'block_veraendert');
  await assert.rejects(() => r.nachquant(1), (e) => e.grund === 'block_veraendert');
  // (b) the block still reads but is not what the rack wrote
  w.text = geschrieben.replace('0.79', '0.5');
  assert.notEqual(w.text, geschrieben);
  await assert.rejects(() => r.zurueck(1), (e) => e.grund === 'block_veraendert');
  await assert.rejects(() => r.nachquant(1), (e) => e.grund === 'block_veraendert');
  assert.equal(r.stand(1).schritte, 1, 'the undo level is kept');
  // edits above the block do not count, the undo still works
  w.text = geschrieben.replace('s("sd*2")', 's("sd*4")');
  await r.zurueck(1);
  assert.equal(w.text, 's("sd*4")');
});

test('(18) review fix: hits of a stream without a kit pad are dropped and the status line says why', async () => {
  const { r, w, uhr, treffer, host } = bau();
  const PADS_ALT = host.pads;
  host.pads = () => [];
  await r.schalte(1, true, { takte: 1 });
  uhr(0); treffer(0.0); uhr(3.1); await r.ruhe();
  assert.equal(w.text, '');
  assert.match(r.stand(1).fehler, /no pad|kit/);
  host.pads = PADS_ALT;   // a kit that has other notes only
  treffer(5.0, 99); uhr(7.1); await r.ruhe();
  assert.match(r.stand(1).fehler, /99/);
  treffer(5.0, 36); uhr(11.1); await r.ruhe();
  assert.equal(r.stand(1).fehler, null);
  assert.deepEqual(schritte(w.text, 36), [4]);
});

test('(19) review fix: a start the clock refuses changes neither the arming nor the click', async () => {
  const { r, w } = bau();
  await assert.rejects(() => r.schalte(1, true, { start: 'loop', klick: true }), (e) => e.grund === 'keine_uhr');
  assert.equal(r.stand(1).an, false);
  assert.equal(r.stand(1).klick, false);
  assert.deepEqual(w.klicks, [], 'a refused start never reached the core: the click was not switched on for it');
});

test('(20) the host strips the closing newline of the block: QUANT LAST and UNDO PASS still find the block unchanged (false alarm block_veraendert, 2026-12-17)', async () => {
  const { r, w, uhr, treffer } = bau();
  await r.schalte(1, true, { takte: 1, raster: '1/8' });
  uhr(0); treffer(0.1); treffer(1.1, 38); uhr(3.2); await r.ruhe();
  assert.ok(w.schreibt[0].text.endsWith('// rack-take end\n'), 'the rack writes the block with its closing newline');
  assert.ok(!w.text.endsWith('\n'), 'the host reads it back without');
  await r.einstellen(1, { raster: '1/16' });
  await r.nachquant(1);
  await r.nachquant(1);   // twice: the block the rack wrote last is still the block
  assert.equal(r.stand(1).fehler, null);
  await r.zurueck(1);
  assert.equal(w.text, '');
});

test('(21) a write that changes nothing is no write and no undo level, also when the host strips the closing newline', async () => {
  const { r, w, uhr, treffer } = bau();
  await r.schalte(1, true, { takte: 1 });
  uhr(0); treffer(0.0); uhr(3.2); await r.ruhe();
  assert.equal(w.schreibt.length, 1);
  uhr(4); treffer(4.0); uhr(7.2); await r.ruhe();   // the same hit again: the grid does not change
  assert.equal(w.schreibt.length, 1);
  assert.equal(r.stand(1).schritte, 1);
});

test('(22) the CLICK setting sounds while a stream is armed, not before and not after the take (the click kept running after a take, 2026-12-17)', async () => {
  const { r, w, uhr } = bau();
  uhr(0);
  const an = () => w.klicks.map((k) => `${k.an}/${k.takte}`);
  r.einstellen(1, { klick: true });
  assert.equal(r.stand(1).klick, true, 'the chip shows the setting');
  assert.deepEqual(an(), [], 'nothing sounds while no stream is armed');
  await r.schalte(1, true, { takte: 1 });
  assert.deepEqual(an(), ['1/0'], 'REC on: the continuous click starts');
  await r.schalte(1, false);
  assert.deepEqual(an(), ['1/0', '0/0'], 'REC off: the click stops with the take');
  assert.equal(r.stand(1).klick, true, 'the setting is kept for the next take');
  await r.schalte(1, true);
  assert.deepEqual(an(), ['1/0', '0/0', '1/0']);
  r.einstellen(1, { klick: false });
  assert.deepEqual(an(), ['1/0', '0/0', '1/0', '0/0'], 'switched off while armed: stops at once');
  await r.schalte(1, false);
  assert.equal(w.klicks.length, 4, 'a click that is off stays unsent');
});

test('(23) two armed streams share the one click: it stops with the last of them', async () => {
  const { r, w, uhr } = bau();
  uhr(0);
  await r.schalte(1, true, { klick: true }); await r.schalte(2, true);
  assert.deepEqual(w.klicks.map((k) => k.an), [1], 'one start for both');
  await r.schalte(1, false);
  assert.deepEqual(w.klicks.map((k) => k.an), [1], 'stream 2 still records');
  await r.schalte(2, false);
  assert.deepEqual(w.klicks.map((k) => k.an), [1, 0]);
});

test('(24) a new core generation forgets the click: the next REC sends it again', async () => {
  const { r, w, uhr } = bau();
  uhr(0);
  await r.schalte(1, true, { klick: true });
  r.vergiss();
  await r.schalte(1, false); await r.schalte(1, true);
  assert.deepEqual(w.klicks.map((k) => k.an), [1, 1]);
});

test('(25) a take armed by Cypher is written as the player: AUTO off refuses the agent, not the hands that play (2026-12-17); UNDO and QUANT LAST are the caller\'s writes', async () => {
  const { r, w, uhr, treffer } = bau();
  await r.schalte(1, true, { takte: 1 }, 'cypher');
  uhr(0); treffer(0.0); uhr(3.2); await r.ruhe();
  assert.deepEqual(w.schreibt.map((x) => x.quelle), ['andreas'], 'the flush is the human play-in');
  await r.nachquant(1, 'cypher');
  await r.zurueck(1, 'cypher');
  assert.deepEqual(w.schreibt.map((x) => x.quelle), ['andreas', 'cypher', 'cypher'], 'an agent call is an agent write (AUTO decides there)');
  uhr(4); treffer(4.0); uhr(7.2); await r.ruhe();
  await r.zurueck(1);
  assert.equal(w.schreibt.at(-1).quelle, 'andreas', 'no source given: the player');
});
