// Hand tool `rack` W4-C, page side: the descriptors of a sound (peak, short loudness, spectral centroid, crest of the first 30 ms, decay time) and GET /rack/messung
// on the real Router with temp kits (no studio, no core, no real decoder).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Router } from '../http/router.ts';
import { json, quelleAusKopf } from '../http/transport.ts';
import { rackBereich } from '../areas/rack/area.ts';
import { messe, spieleWieGespielt } from '../areas/rack/measure.ts';
import { tmpOrdner } from './support/kit_build.mjs';

const RATE = 48000;
/** A stereo interleaved sound: the sum of sines (Hz) times exp(-t / tau) seconds, `sek` long, peak scaled to `amp`. */
function ton(freqs, { sek = 0.5, tau = 0.05, amp = 0.5 } = {}) {
  const n = Math.round(RATE * sek), d = new Float32Array(n * 2);
  let top = 0;
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (const f of freqs) v += Math.sin(2 * Math.PI * f * i / RATE);
    v *= Math.exp(-i / RATE / tau);
    d[2 * i] = d[2 * i + 1] = v;
    top = Math.max(top, Math.abs(v));
  }
  for (let i = 0; i < d.length; i++) d[i] *= amp / top;
  return d;
}
const naeher = (ist, soll, tol, was) => assert.ok(Math.abs(ist - soll) <= tol, `${was}: ${ist} not within ${tol} of ${soll}`);

test('messe: the centroid of a sine is its frequency, the peak is the sample peak in dB', () => {
  const m1 = messe(ton([1000], { amp: 0.5, tau: 1 })), m4 = messe(ton([4000], { amp: 0.5, tau: 1 }));
  naeher(m1.zentroid_hz, 1000, 60, 'centroid 1 kHz');
  naeher(m4.zentroid_hz, 4000, 150, 'centroid 4 kHz');
  naeher(m1.spitze_db, -6.02, 0.05, 'peak of 0.5');
  naeher(m1.sekunden, 0.5, 0.001, 'seconds');
  assert.ok(m4.lufs_kurz > -40 && m4.lufs_kurz < 0, `short loudness ${m4.lufs_kurz}`);
});

test('messe: the decay time is the time from the envelope peak to -30 dB', () => {
  naeher(messe(ton([200], { tau: 0.05, sek: 1 })).abkling_ms, 50 * 3.45, 25, 'decay tau 50 ms');
  naeher(messe(ton([200], { tau: 0.2, sek: 2 })).abkling_ms, 200 * 3.45, 60, 'decay tau 200 ms');
});

test('messe: a click before a quiet tail has a higher crest in the first 30 ms than a plain sine', () => {
  const n = RATE >> 1, klick = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { const v = i < 96 ? (i % 2 ? 0.9 : -0.9) : 0.04 * Math.sin(2 * Math.PI * 90 * i / RATE); klick[2 * i] = klick[2 * i + 1] = v; }
  const sinus = messe(ton([200], { tau: 10, sek: 0.5 }));
  naeher(sinus.crest_30ms_db, 3.01, 0.3, 'crest of a sine');
  assert.ok(messe(klick).crest_30ms_db > sinus.crest_30ms_db + 6, `click crest ${messe(klick).crest_30ms_db}`);
});

test('messe: silence has seconds and nothing else', () => {
  const m = messe(new Float32Array(9600));
  assert.deepEqual(m, { sekunden: 0.1, spitze_db: null, lufs_kurz: null, zentroid_hz: null, crest_30ms_db: null, abkling_ms: null });
  assert.equal(messe(new Float32Array(0)).sekunden, 0);
});

test('spieleWieGespielt: window, a shift of an octave halves the length, gain scales the peak', () => {
  const roh = ton([300], { sek: 0.4, tau: 1 });
  assert.equal(spieleWieGespielt(roh, {}, 1).length, roh.length);
  naeher(spieleWieGespielt(roh, { halbton: 12 }, 1).length, roh.length / 2, 4, 'octave up');
  naeher(spieleWieGespielt(roh, { halbton: -12 }, 1).length, roh.length * 2, 4, 'octave down');
  const f = spieleWieGespielt(roh, { start: 4800, ende: 9600 }, 1);
  assert.equal(f.length, 2 * 4800);
  naeher(messe(spieleWieGespielt(roh, { gain: 0.5 }, 1)).spitze_db - messe(roh).spitze_db, -6.02, 0.05, 'gain 0.5');
  naeher(messe(spieleWieGespielt(roh, {}, 2)).spitze_db - messe(roh).spitze_db, 6.02, 0.05, 'kit level factor 2');
  assert.deepEqual(Array.from(spieleWieGespielt(roh, { start: 100, ende: 100 }, 1)), [], 'an empty window is silent');
});

// --- the route -----------------------------------------------------------------------------------------------------------------------------------------

const schreibe = (datei, daten) => fs.writeFileSync(datei, Buffer.from(daten.buffer, daten.byteOffset, daten.byteLength));

async function stapel(t, { kit = 'techno', pads, aendere, tonart = 9 }) {
  const d = tmpOrdner(t, 'rack-m-');
  const kits = path.join(d, 'kits'), muster = path.join(d, 'muster'), quellen = path.join(d, 'quellen');
  for (const x of [kits, muster, quellen]) fs.mkdirSync(x);
  fs.writeFileSync(path.join(muster, 'kit_ziel'), `kit:${kit}\n`);
  const ordner = path.join(kits, kit);
  fs.mkdirSync(ordner);
  const klaenge = pads.map(({ note, name, daten, ...rest }) => {
    schreibe(path.join(ordner, `${note}.f32`), daten);
    return { note, name, datei: `${note}.f32`, frames: daten.length >> 1, ...rest };
  });
  const j = { schema: 1, name: kit, klaenge };
  aendere?.(j);
  fs.writeFileSync(path.join(ordner, 'kit.json'), JSON.stringify(j));
  const lib = { aaa: ton([1500], { tau: 0.03 }), bbb: ton([3000], { tau: 0.03 }), ccc: ton([9000], { tau: 0.03 }) };
  for (const [sha, daten] of Object.entries(lib)) schreibe(path.join(quellen, `${sha}.raw`), daten);
  const ctx = { log: () => {}, quelle: () => 'cypher', kiGestoppt: () => false, sende: () => 1 };
  const router = new Router();
  router.melde(rackBereich(ctx, {
    kitsOrdner: kits, musterOrdner: () => muster, tonart: () => tonart,
    quellPfad: (sha) => (lib[sha] ? path.join(quellen, `${sha}.raw`) : sha === 'kaputt' ? path.join(quellen, 'kaputt.raw') : null),
    ausOrdner: {
      erlaubt: () => [{ name: 'quellen', pfad: fs.realpathSync(quellen) }],
      dekodiere: async (p) => { if (p.endsWith('kaputt.raw')) throw new Error('no audio'); return new Float32Array(fs.readFileSync(p).buffer.slice(0)); },
    },
  }));
  const server = http.createServer(async (q, a) => {
    quelleAusKopf(q);
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const hole = async (pfad) => { const r = await fetch(base + pfad); return { code: r.status, j: await r.json() }; };
  return { hole, kits };
}

test('GET /rack/messung: a pad is measured as played, a candidate by its sha, an unknown or unreadable sha says why', async (t) => {
  const s = await stapel(t, { pads: [
    { note: 42, name: 'hh:0', daten: ton([6000], { tau: 0.03 }) },
    { note: 44, name: 'hh:1', daten: ton([6000], { tau: 0.03 }), halbton: 12, gain: 0.5 },
  ] });
  const r = await s.hole('/rack/messung?strom=1&note=42&sha=aaa,ccc,nope,kaputt');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.ok, true);
  assert.equal(r.j.pad.note, 42);
  assert.equal(r.j.pad.name, 'hh:0');
  assert.equal(r.j.pad.quelle, null);
  naeher(r.j.pad.messung.zentroid_hz, 6000, 250, 'hat centroid');
  assert.deepEqual(r.j.kandidaten.map((k) => k.sha), ['aaa', 'ccc', 'nope', 'kaputt']);
  naeher(r.j.kandidaten[0].messung.zentroid_hz, 1500, 80, 'dark candidate');
  naeher(r.j.kandidaten[1].messung.zentroid_hz, 9000, 300, 'bright candidate');
  assert.deepEqual([r.j.kandidaten[2].messung, r.j.kandidaten[2].grund], [null, 'quelle_unbekannt']);
  assert.deepEqual([r.j.kandidaten[3].messung, r.j.kandidaten[3].grund], [null, 'quelle_unlesbar']);
  const h = await s.hole('/rack/messung?strom=1&note=44');
  naeher(h.j.pad.messung.sekunden, 0.25, 0.002, 'an octave up plays half as long');
  naeher(h.j.pad.messung.spitze_db, -6.02 - 6.02, 0.1, 'gain 0.5 on a peak of 0.5');
  assert.deepEqual(h.j.pad.params, { halbton: 12, gain: 0.5 });
  assert.equal(h.j.kandidaten, undefined);
});

test('GET /rack/messung: only sha works without a pad; a pad that is not there is 404, a bad query 400', async (t) => {
  const s = await stapel(t, { pads: [{ note: 42, name: 'hh:0', daten: ton([6000]) }] });
  const nur = await s.hole('/rack/messung?sha=bbb');
  assert.equal(nur.j.pad, undefined);
  assert.equal(nur.j.kandidaten.length, 1);
  const kein = await s.hole('/rack/messung?note=50');
  assert.deepEqual([kein.code, kein.j.grund], [404, 'pad_unbekannt']);
  assert.equal((await s.hole('/rack/messung')).code, 400);
  assert.equal((await s.hole('/rack/messung?note=999')).code, 400);
  assert.equal((await s.hole('/rack/messung?note=42&strom=9')).code, 400);
  const viele = Array.from({ length: 25 }, (_, i) => `s${i}`).join(',');
  assert.deepEqual([(await s.hole(`/rack/messung?sha=${viele}`)).code, (await s.hole(`/rack/messung?sha=${viele}`)).j.grund], [400, 'argument_ungueltig']);
});

test('GET /rack/messung: the kit level and the pad window count; the quelle of a library sound comes back', async (t) => {
  const s = await stapel(t, {
    pads: [{ note: 42, name: 'hh:0', daten: ton([6000], { sek: 0.5, tau: 1 }), start: 12000, ende: 24000, quelle: 'datei:aaa' }],
    aendere: (j) => { j.gain_db = -6.0206; j.schema = 2; },
  });
  const r = await s.hole('/rack/messung?note=42');
  naeher(r.j.pad.messung.sekunden, 0.25, 0.002, 'window of 12000 frames');
  // the window starts 0.25 s into a decay of tau 1 s (peak 0.5 * exp(-0.25)), the kit level takes 6 dB off
  naeher(r.j.pad.messung.spitze_db, 20 * Math.log10(0.5 * Math.exp(-0.25)) - 6.02, 0.15, 'window and kit level -6 dB');
  assert.equal(r.j.pad.quelle, 'datei:aaa');
});

test('GET /rack/messung: with a key the tonal pad gets the shift to the tonic, a noise pad is left alone', async (t) => {
  const s = await stapel(t, { pads: [
    { note: 36, name: 'bd:0', daten: ton([60], { sek: 0.6, tau: 0.3, amp: 0.8 }) },
    { note: 42, name: 'hh:0', daten: ton([6000], { tau: 0.03 }) },
  ] });
  const kick = await s.hole('/rack/messung?note=36&tonart=a');
  assert.equal(kick.j.stimmung.tonika, 9);
  assert.equal(kick.j.stimmung.ziel, 'tonika');
  naeher(kick.j.stimmung.halbton, -1.5, 0.15, 'shift of a 60 Hz sine to A1');
  naeher(kick.j.pad.messung_gestimmt.zentroid_hz, kick.j.pad.messung.zentroid_hz * 2 ** (kick.j.stimmung.halbton / 12), 6, 'centroid of the tuned play');
  assert.ok(kick.j.pad.messung_gestimmt.sekunden > kick.j.pad.messung.sekunden, 'a downward shift plays longer');
  const projekt = await s.hole('/rack/messung?note=36&tonart=projekt');   // the test project key is A (9)
  assert.equal(projekt.j.stimmung.tonika, 9);
  const hat = await s.hole('/rack/messung?note=42&tonart=a');
  assert.equal(hat.j.stimmung.ziel, null);
  assert.match(hat.j.stimmung.grund, /noise/);
  assert.equal(hat.j.pad.messung_gestimmt, undefined);
  assert.equal((await s.hole('/rack/messung?note=36&tonart=h9')).code, 400);
  assert.equal((await s.hole('/rack/messung?note=36')).j.stimmung, undefined);
});
