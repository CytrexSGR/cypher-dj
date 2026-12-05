// graphen {name}: what a graph brings with it. Built-in delays and reverbs with their mix knob and whether the time follows the tempo (G1),
// and an amplitude envelope whose default attack makes short notes soft (G2). Read from the graph file only; two factory graphs are pinned.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eingebautVon } from '../graphs_eingebaut.ts';

const REZEPTE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'instruments', 'modular_dsp', 'demos', 'recipes');
const lies = (n) => JSON.parse(fs.readFileSync(path.join(REZEPTE, `${n}.json`), 'utf8'));
const G = (knoten, kanten, namen = {}) => ({ format: 'baukasten/2', name: 'g', stimmen: 1, regler_namen: namen, knoten: [{ id: 'note', art: 'note' }, ...knoten, { id: 'aus', art: 'ausgang' }], kanten });

test('lead-fm: the delay follows the tempo (takt 0.5 beats), the mix knob is named; the reverb is listed without a tempo field', () => {
  const r = eingebautVon(lies('lead-fm'));
  const d = r.eingebaut.find((e) => e.art === 'delay');
  assert.equal(d.tempo_gebunden, true);
  assert.equal(d.takt_schlaege, 0.5);
  assert.equal(d.zeit_s, undefined, 'a tempo bound delay has no fixed time');
  assert.deepEqual(d.mix_knopf, { nr: 4, name: 'Delay mix', vorgabe: 0.15 });
  const h = r.eingebaut.find((e) => e.art === 'hall');
  assert.equal('tempo_gebunden' in h, false);
  assert.deepEqual(h.mix_knopf, { nr: 5, name: 'Hall mix', vorgabe: 0.2 });
  assert.equal(r.leise_vorgaben, undefined, 'lead-fm attack is 1 ms: nothing to say');
});

test('a graph without delay or reverb carries neither field', () => {
  const g = G([{ id: 'o', art: 'saege' }, { id: 'e', art: 'adsr', a: 0.01, d: 0.2, s: 0.5, r: 0.2 }, { id: 'v', art: 'mul' }],
    [{ von: 'note.hz', nach: 'o.hz' }, { von: 'note.gate', nach: 'e.gate' }, { von: 'o.aus', nach: 'v.a' }, { von: 'e.aus', nach: 'v.b' }, { von: 'v.aus', nach: 'aus.l' }]);
  assert.deepEqual(eingebautVon(g), {});
  assert.deepEqual(eingebautVon(lies('bass-sub')).eingebaut, undefined);
});

test('a delay with a fixed time or a time knob is not tied to the tempo and says so', () => {
  const fest = G([{ id: 'd', art: 'delay', zeit: 300, fb: 0.4, mix: 0.25 }], [{ von: 'note.hz', nach: 'd.x' }]);
  const e = eingebautVon(fest).eingebaut;
  assert.deepEqual(e, [{ art: 'delay', baustein: 'delay', block: 'd', tempo_gebunden: false, zeit_s: 0.3, mix_fest: 0.25 }]);
  const def = eingebautVon(G([{ id: 'd', art: 'delay' }], [])).eingebaut[0];
  assert.equal(def.zeit_s, 0.375, 'engine default time 375 ms'); assert.equal(def.mix_fest, 0.3);
  const knopf = G([{ id: 'kz', art: 'regler', nr: 2, min: 100, max: 900 }, { id: 'km', art: 'regler', nr: 1, min: 0.1, max: 0.8 }, { id: 'd', art: 'delay' }],
    [{ von: 'kz.aus', nach: 'd.zeit' }, { von: 'km.aus', nach: 'd.mix' }], { 1: 'Echo mix', 2: 'Echo time' });
  const k = eingebautVon(knopf).eingebaut[0];
  assert.equal(k.tempo_gebunden, false);
  assert.deepEqual(k.zeit_knopf, { nr: 2, name: 'Echo time', vorgabe: 500, einheit: 'ms' });
  assert.equal(k.zeit_s, 0.5);
  assert.deepEqual(k.mix_knopf, { nr: 1, name: 'Echo mix', vorgabe: 0.45, min: 0.1 }, 'a mix knob that cannot reach 0 names its minimum');
});

test('takt wins over a time edge; a time from another block is named, not guessed; mix 0 fixed is silent and left out', () => {
  const t = G([{ id: 'kz', art: 'regler', nr: 1, min: 100, max: 900 }, { id: 'd', art: 'delay', takt: 1 }], [{ von: 'kz.aus', nach: 'd.zeit' }]);
  const e = eingebautVon(t).eingebaut[0];
  assert.equal(e.tempo_gebunden, true); assert.equal(e.zeit_knopf, undefined);
  const q = G([{ id: 'l', art: 'lfo' }, { id: 'd', art: 'delay' }], [{ von: 'l.aus', nach: 'd.zeit' }]);
  const f = eingebautVon(q).eingebaut[0];
  assert.equal(f.zeit_quelle, 'lfo'); assert.equal(f.zeit_s, undefined);
  assert.deepEqual(eingebautVon(G([{ id: 'd', art: 'delay', mix: 0 }], [])), {});
});

test('multitap and reverse delay are delays without tempo binding; fdn and spring are reverbs', () => {
  const g = G([{ id: 'm', art: 'multitap', laenge: 600 }, { id: 'r', art: 'rueckwaerts' }, { id: 'f', art: 'fdn' }, { id: 's', art: 'feder', mix: 0.4 }], []);
  const e = eingebautVon(g).eingebaut;
  assert.deepEqual(e.map((x) => [x.baustein, x.art]), [['multitap', 'delay'], ['rueckwaerts', 'delay'], ['fdn', 'hall'], ['feder', 'hall']]);
  assert.equal(e[0].zeit_s, 0.6); assert.equal(e[0].tempo_gebunden, false);
  assert.equal(e[1].zeit_s, 0.5);
  assert.equal(e[3].mix_fest, 0.4); assert.equal('zeit_s' in e[3], false);
});

test('faltung (convolution reverb) is a reverb with the engine default mix 1.0; fx-texture names its spring reverb behind knob 6', () => {
  const e = eingebautVon(G([{ id: 'c', art: 'faltung' }], [])).eingebaut;
  assert.deepEqual(e.map((x) => [x.baustein, x.art, x.mix_fest]), [['faltung', 'hall', 1]]);
  const t = eingebautVon(lies('fx-texture')).eingebaut;
  const f = t.find((x) => x.baustein === 'faltung');
  assert.equal(f.mix_knopf.nr, 6);
});

test('keys-organ: the amplitude attack is a knob from 0.15 s to 2.4 s (never 0), default 0.6 s: a 0.125 s note reaches 0.21 of the level', () => {
  const r = eingebautVon(lies('keys-organ'));
  assert.equal(r.leise_vorgaben.length, 1);
  const a = r.leise_vorgaben[0];
  assert.equal(a.was, 'attack');
  assert.deepEqual(a.knopf, { nr: 1, name: 'Attack', vorgabe: 0.6, min: 0.15, max: 2.4, einheit: 's' });
  assert.equal(a.attack_s, 0.6); assert.equal(a.kurze_note_s, 0.125); assert.equal(a.spitze_db, -13.6);
  assert.match(a.text, /0\.6 s/); assert.match(a.text, /regler/);
});

test('only the amplitude envelope counts: a slow modulation envelope and a fast amplitude envelope give nothing', () => {
  const g = G([{ id: 'o', art: 'saege' }, { id: 'fe', art: 'adsr', a: 2, d: 1, s: 0.5, r: 1 }, { id: 'ae', art: 'adsr', a: 0.01, d: 1, s: 1, r: 0.2 }, { id: 'f', art: 'svf', cutoff: 800, reso: 0 }, { id: 'v', art: 'mul' }],
    [{ von: 'note.hz', nach: 'o.hz' }, { von: 'note.gate', nach: 'fe.gate' }, { von: 'note.gate', nach: 'ae.gate' }, { von: 'fe.aus', nach: 'f.cutoff' }, { von: 'o.aus', nach: 'f.x' },
      { von: 'f.tp', nach: 'v.a' }, { von: 'ae.aus', nach: 'v.b' }, { von: 'v.aus', nach: 'aus.l' }]);
  assert.equal(eingebautVon(g).leise_vorgaben, undefined);
  const lang = JSON.parse(JSON.stringify(g)); lang.knoten.find((k) => k.id === 'ae').a = 1.5;
  const r = eingebautVon(lang).leise_vorgaben[0];
  assert.equal(r.attack_s, 1.5); assert.equal(r.spitze_db, -21.6); assert.equal(r.knopf, undefined, 'a fixed attack has no knob');
});

test('a broken graph answers {} and never throws', () => {
  for (const x of [null, 3, {}, { knoten: 'x' }, { knoten: [null, { art: 'delay' }], kanten: 'x' }]) assert.doesNotThrow(() => eingebautVon(x));
  assert.deepEqual(eingebautVon(null), {});
});
