// Modulation view, pure part: names of ports and knobs, the slots of a knob, the ring range, edits (public/production/modulation_model.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { knopfName, quelleName, zielName, slotsFuerKnopf, zaehlerJeKnopf, slotListe, ringBereich, wendeAn, setzeFeld, loescheSlot, hinzuSlot, neuerSlot, MOD_MAX } from '../public/production/modulation_model.js';
import { katalogVon } from '../modulation_catalog.ts';
import { MOD_MAX_SLOTS } from '../modulation_slots.ts';

const G = { knoten: [{ id: 'note', art: 'note' }, { id: 'k_cut', art: 'regler', nr: 1, min: 100, max: 10000, log: 1 }, { id: 'k_res', art: 'regler', nr: 2, min: 0, max: 1 },
  { id: 'lfo1', art: 'lfo' }, { id: 'env', art: 'adsr' }, { id: 'f', art: 'svf' }, { id: 'o', art: 'ausgang' }],
kanten: [{ von: 'k_cut.aus', nach: 'f.cutoff' }, { von: 'k_res.aus', nach: 'f.reso' }], regler_namen: { 1: 'Cutoff' } };
const kat = katalogVon('g', G);
const namen = { k2: 'Resonance panel' };

test('the slot limit equals the server rule', () => assert.equal(MOD_MAX, MOD_MAX_SLOTS));

test('a target port fed by a knob shows the knob name, others block.port', () => {
  assert.equal(zielName('f.cutoff', kat, namen), 'Cutoff');            // graph regler_namen
  assert.equal(zielName('f.reso', kat, namen), 'Resonance panel');     // the panel's own label wins
  assert.equal(zielName('lfo1.rate', kat, namen), 'lfo1.rate');        // not fed by a knob
  assert.equal(quelleName('regler:k1', kat, namen), 'Cutoff');
  assert.equal(quelleName('lfo1.aus', kat, namen), 'lfo1.aus');
  assert.equal(quelleName('note.velocity', kat, namen), 'Note velocity');
  assert.equal(knopfName(9, kat, {}), 'Knob 9');
});

test('the catalog offers sources and engine targets, with the feeding knob', () => {
  const ids = kat.quellen.map((q) => q.id);
  for (const w of ['note.velocity', 'note.gate', 'note.hz', 'regler:k1', 'regler:k2', 'lfo1.aus', 'env.aus']) assert.ok(ids.includes(w), w);
  assert.equal(kat.quellen.find((q) => q.id === 'lfo1.aus').bipolar, true);
  assert.equal(kat.quellen.find((q) => q.id === 'env.aus').bipolar, false);
  const z = Object.fromEntries(kat.ziele.map((x) => [x.id, x]));
  assert.equal(z['f.cutoff'].knopf, 1); assert.equal(z['f.reso'].knopf, 2); assert.equal(z['lfo1.rate'].knopf, null);
  assert.ok(z['env.a'] && z['env.s']); assert.equal(z['f.x'], undefined);   // an audio input is no target
});

test('slots of a knob and the counter', () => {
  const slots = [{ quelle: 'lfo1.aus', ziel: 'f.cutoff', tiefe: 0.5 }, { quelle: 'env.aus', ziel: 'f.cutoff', tiefe: 0.2 }, { quelle: 'env.aus', ziel: 'lfo1.rate', tiefe: 0.2 }];
  assert.deepEqual(slotsFuerKnopf(slots, kat, 1).map((x) => x.index), [0, 1]);
  assert.deepEqual([...zaehlerJeKnopf(slots, kat)], [[1, 2]]);
});

test('factory vs track list', () => {
  const werk = [{ quelle: 'lfo1.aus', ziel: 'f.cutoff', tiefe: 0.1 }];
  assert.deepEqual(slotListe({ art: 'intern' }, werk), { art: 'factory', slots: werk });
  assert.deepEqual(slotListe({ modulation: [] }, werk), { art: 'track', slots: [] });
});

test('ring: the range of a linear knob follows depth and source polarity', () => {
  const b = { min: 0, max: 1, log: false };
  const lfo = [{ quelle: 'lfo1.aus', ziel: 'f.reso', tiefe: 0.3 }];   // reso: Linear, range 1, bipolar lfo -> +-0.3
  const r = ringBereich(lfo, kat, 2, 0.5, b);
  assert.ok(Math.abs(r.von - 0.2) < 1e-9 && Math.abs(r.bis - 0.8) < 1e-9, JSON.stringify(r));
  const env = [{ quelle: 'env.aus', ziel: 'f.reso', tiefe: 0.3 }];   // 0..1 source -> only upwards
  const r2 = ringBereich(env, kat, 2, 0.5, b);
  assert.ok(Math.abs(r2.von - 0.5) < 1e-9 && Math.abs(r2.bis - 0.8) < 1e-9);
  const inv = [{ quelle: 'env.aus', ziel: 'f.reso', tiefe: 0.3, polaritaet: 'invertiert' }];
  assert.ok(Math.abs(ringBereich(inv, kat, 2, 0.5, b).von - 0.2) < 1e-9);
  assert.equal(ringBereich([{ ...lfo[0], bypass: 1 }], kat, 2, 0.5, b), null);   // bypassed: no ring
  assert.equal(ringBereich(lfo, kat, 1, 0.5, b), null);                           // another knob
  assert.equal(ringBereich(lfo, kat, 2, 0.5, undefined), null);                   // no range known
});

test('ring: cutoff is in semitones on a log knob, clamped at the knob end', () => {
  const b = { min: 100, max: 10000, log: true };
  const s = [{ quelle: 'lfo1.aus', ziel: 'f.cutoff', tiefe: 0.1 }];   // +-6 semitones
  const r = ringBereich(s, kat, 1, 0.5, b);
  assert.ok(r.von < 0.5 && r.bis > 0.5);
  assert.ok(Math.abs((0.5 - r.von) - (r.bis - 0.5)) < 1e-9);          // symmetric on a log knob
  assert.equal(ringBereich([{ ...s[0], tiefe: 1 }], kat, 1, 0.9, b).bis, 1);
  assert.ok(Math.abs(wendeAn({ einheit: 'Halbton', bereich: 60, lo: 5, hi: 22000 }, 1000, 0.2) / (1000 * 2 ** 1) - 1) < 1e-12);
});

test('edits return new lists; via_tiefe follows via', () => {
  const a = [{ quelle: 'lfo1.aus', ziel: 'f.cutoff', tiefe: 0.5 }];
  const b = setzeFeld(a, 0, 'tiefe', -0.25);
  assert.equal(a[0].tiefe, 0.5); assert.equal(b[0].tiefe, -0.25);
  const c = setzeFeld(a, 0, 'via', 'regler:k2');
  assert.equal(c[0].via_tiefe, 1);
  assert.equal('via_tiefe' in setzeFeld(c, 0, 'via', ''), false);
  assert.deepEqual(loescheSlot(c, 0), []);
  const n = hinzuSlot([], kat);
  assert.equal(n.length, 1); assert.equal(n[0].ziel, 'f.cutoff'); assert.equal(neuerSlot({ quellen: [], ziele: [] }), null);
  assert.equal(hinzuSlot(Array.from({ length: MOD_MAX }, () => a[0]), kat).length, MOD_MAX);
});

test('the engine table in the JSON is the Rust table', () => {
  const rust = fs.readFileSync(new URL('../../instruments/modular_dsp/src/modmatrix.rs', import.meta.url), 'utf8');
  const arten = fs.readFileSync(new URL('../../instruments/modular_dsp/src/uebersetzen/arten.rs', import.meta.url), 'utf8');
  const json = JSON.parse(fs.readFileSync(new URL('../../instruments/modular_dsp/modulation_katalog.json', import.meta.url), 'utf8'));
  const zahl = (s) => (s.includes('/') ? Number(s.split('/')[0]) / Number(s.split('/')[1]) : Number(s.trim().replace(/_/g, '')));
  const z = [...rust.matchAll(/^\s*z\("(\w+)", "(\w+)", (\w+), ([^,]+), ([^,]+), ([^,]+), (true|false), (true|false)\),/gm)].map((x) => ({ art: x[1], port: x[2], einheit: x[3], bereich: zahl(x[4]), lo: zahl(x[5]), hi: zahl(x[6]), audio: x[7] === 'true', szene: x[8] === 'true' }));
  assert.equal((rust.match(/^\s*z\("/gm) ?? []).length, z.length, 'every ZIELE row is parsed');
  assert.deepEqual(json.ziele, z);
  assert.deepEqual(json.bipolar, /const BIPOLAR: \[&str; \d+\] = \[([^\]]*)\]/.exec(rust)[1].split(',').map((s) => s.trim().replace(/"/g, '')));
  for (const [art, aus] of Object.entries(json.quellen_arten)) {
    const r = new RegExp(`ArtDef \\{ art: "${art}", ein: &\\[[^\\]]*\\], aus: &\\[([^\\]]*)\\]`).exec(arten);
    assert.ok(r, art);
    assert.deepEqual(r[1].split(',').map((s) => s.trim().replace(/"/g, '')).filter(Boolean), aus, art);
  }
});

test('review R7: a takt source is bipolar (-1..1) although it is not in kat.quellen, so the ring shows the full swing', () => {
  const b = { min: 0, max: 1, log: false };
  const r = ringBereich([{ quelle: 'takt:1', ziel: 'f.reso', tiefe: 0.3 }], kat, 2, 0.5, b);
  assert.ok(r && Math.abs(r.von - 0.2) < 1e-9 && Math.abs(r.bis - 0.8) < 1e-9, JSON.stringify(r));
  const inv = ringBereich([{ quelle: 'takt:4:saege', ziel: 'f.reso', tiefe: 0.3, polaritaet: 'invertiert' }], kat, 2, 0.5, b);
  assert.ok(Math.abs(inv.von - 0.2) < 1e-9 && Math.abs(inv.bis - 0.8) < 1e-9);
});
