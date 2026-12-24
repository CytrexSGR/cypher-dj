// Writes of one kit folder run one after the other (project/kit_reihe.ts): a sound onto a pad, a knob edit, UNDO and an append that arrive at the same time
// must all land, and kit.json must never name a file that is gone. Real rack bereich and kit store, temp folders only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { rackBereich } from '../areas/rack/area.ts';
import { haengeDateienAn } from '../project/kit_anhaengen.ts';
import { bearbeitePad } from '../project/kit_pad.ts';
import { schreibeKit, tmpOrdner } from './support/kit_build.mjs';

const ton = (frames = 48000) => new Float32Array(frames * 2).fill(0.2);
const RUNDEN = 5;

function stapel(t) {
  const d = tmpOrdner(t, 'rack-reihe-');
  const kits = path.join(d, 'kits'), muster = path.join(d, 'muster');
  for (const x of [kits, muster]) fs.mkdirSync(x);
  fs.writeFileSync(path.join(muster, 'kit_ziel'), 'kit:techno\n');
  schreibeKit(path.join(kits, 'techno'), { noten: [36, 38], frames: 48000 });
  const quelle = path.join(d, 'q.wav');
  fs.writeFileSync(quelle, 'x');
  const ctx = { log: () => {}, quelle: () => 'andreas', kiGestoppt: () => false, sende: () => 1, verteile: () => {} };
  const rack = rackBereich(ctx, { kitsOrdner: kits, musterOrdner: () => muster });
  const kit = () => JSON.parse(fs.readFileSync(path.join(kits, 'techno', 'kit.json'), 'utf8'));
  const pad = (note) => kit().klaenge.find((k) => k.note === note);
  const fehlend = () => kit().klaenge.filter((k) => !fs.existsSync(path.join(kits, 'techno', k.datei))).map((k) => k.note);
  const lege = (note) => rack.legePads({ strom: 1, note, stuecke: [{ daten: ton(), quelle: `test:${note}` }] });
  // a route of the rack without an http server: the body goes in as a stream, the answer comes out of a fake response
  const post = async (weg, body) => {
    const r = rack.routen().find((x) => x.pfad === weg);
    const q = (async function* () { yield Buffer.from(JSON.stringify(body)); })();
    const { Readable } = await import('node:stream');
    const req = Readable.from(q);
    req.headers = {};
    let code, aus;
    const a = { writeHead: (c) => { code = c; return a; }, setHeader: () => {}, end: (s) => { aus = s; } };
    await r.handler(req, a, new URL(`http://x${weg}`));
    return { code, j: JSON.parse(aus) };
  };
  return { d, kits, quelle, rack, post, kit, pad, fehlend, lege };
}

test('two sounds written at once on two pads of one kit: both land, no file is missing', async (t) => {
  for (let i = 0; i < RUNDEN; i++) {
    const s = stapel(t);
    await Promise.all([s.lege(36), s.lege(38)]);
    assert.deepEqual(s.fehlend(), [], `round ${i}: kit.json names a missing file`);
    assert.deepEqual([s.pad(36).quelle, s.pad(38).quelle], ['test:36', 'test:38']);
  }
});

test('a knob edit that arrives while a sound is being written is not lost', async (t) => {
  for (let i = 0; i < RUNDEN; i++) {
    const s = stapel(t);
    const schreibt = s.lege(36);
    const r = await s.post('/rack/pad_einstellen', { note: 38, halbton: 5 });
    await schreibt;
    assert.equal(r.code, 200, JSON.stringify(r.j));
    assert.equal(s.pad(38).halbton, 5, `round ${i}: the value is gone`);
    assert.equal(s.pad(36).quelle, 'test:36', `round ${i}: the sound is gone`);
    assert.deepEqual(s.fehlend(), []);
  }
});

test('UNDO that arrives while a sound is being written takes back that sound, nothing else', async (t) => {
  for (let i = 0; i < RUNDEN; i++) {
    const s = stapel(t);
    await s.post('/rack/pad_einstellen', { note: 38, halbton: 5 });
    const schreibt = s.lege(36);
    const r = await s.post('/rack/rueckgaengig', {});
    await schreibt;
    assert.equal(r.code, 200, JSON.stringify(r.j));
    assert.equal(s.pad(36).datei, '36.f32', `round ${i}: the sound just written is back to the old one`);
    assert.equal(s.pad(38).halbton, 5, `round ${i}: the knob edit before stays`);
    assert.deepEqual(s.fehlend(), []);
  }
});

test('append and trim of a pad go through the same queue as a pad write', async (t) => {
  for (let i = 0; i < RUNDEN; i++) {
    const s = stapel(t);
    const o = { kitsOrdner: s.kits, erlaubt: () => [{ name: 'x', pfad: fs.realpathSync(s.d) }], dekodiere: async () => ton(4800) };
    await Promise.all([
      s.lege(36),
      haengeDateienAn({ an: 'techno', dateien: [s.quelle] }, o),
      bearbeitePad({ name: 'techno', pad: 38, gain_db: -6 }, { kitsOrdner: s.kits }),
    ]);
    assert.deepEqual(s.fehlend(), [], `round ${i}`);
    assert.equal(s.kit().klaenge.length, 3, `round ${i}: the appended sound is there`);
    assert.equal(s.pad(36).quelle, 'test:36', `round ${i}`);
    assert.notEqual(s.pad(38).datei, '38.f32', `round ${i}: the trim is there`);
  }
});
