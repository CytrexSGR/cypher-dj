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

// Wave 28 G1: modulation that runs free of the tempo (LFO, sample and hold, chaos, an oscillator used as a modulator) next to the delays and reverbs
const frei = (g) => (eingebautVon(g).eingebaut ?? []).filter((e) => e.art === 'lfo' || e.art === 'sh' || e.art === 'chaos');

test('G1 pad-atmosphere: the 5.5 Hz square pulse on the filter resonance is listed, free of the tempo, with its depth knob', () => {
  const l = frei(lies('pad-atmosphere'));
  assert.deepEqual(l, [{ art: 'lfo', baustein: 'lfo', block: 'ring_lfo', form: 'square', tempo_gebunden: false, rate_hz: 5.5, ziel: 'filter', tiefe: 0.5, tiefe_knopf: { nr: 2, name: 'Ring depth', vorgabe: 0.5 } }]);
});

test('G1 a graph without any LFO lists none (lead-fm, bass-sub)', () => {
  assert.deepEqual(frei(lies('lead-fm')), []);
  assert.deepEqual(frei(lies('bass-sub')), []);
});

test('G1 an LFO with takt is tempo bound and carries its length in beats; a knob in Hz names the knob', () => {
  const g = (lfo) => G([{ id: 'o', art: 'saege' }, { id: 'l', art: 'lfo', ...lfo }, { id: 'f', art: 'svf', reso: 0 }, { id: 'k', art: 'regler', nr: 3, min: 0.5, max: 8, log: 1 }],
    [{ von: 'note.hz', nach: 'o.hz' }, { von: 'o.aus', nach: 'f.x' }, { von: 'l.aus', nach: 'f.cutoff' }, { von: 'f.tp', nach: 'aus.l' }, ...(lfo.knopf ? [{ von: 'k.aus', nach: 'l.rate' }] : [])], { 3: 'Wobble rate' });
  assert.deepEqual(frei(g({ rate: 2 })), [{ art: 'lfo', baustein: 'lfo', block: 'l', form: 'sine', tempo_gebunden: false, rate_hz: 2, ziel: 'filter', tiefe: 1 }]);
  const t = frei(g({ takt: 2, form: 1 }));
  assert.deepEqual(t, [{ art: 'lfo', baustein: 'lfo', block: 'l', form: 'triangle', tempo_gebunden: true, takt_schlaege: 2, ziel: 'filter', tiefe: 1 }]);
  const k = frei(g({ knopf: 1 }))[0];
  assert.equal(k.tempo_gebunden, false);
  assert.deepEqual(k.rate_knopf, { nr: 3, name: 'Wobble rate', vorgabe: 2, einheit: 'Hz' });
  assert.equal(k.rate_hz, 2);
});

test('G1 lfo forms 5..14 carry their names (fall, fall3, mix3, rise3, noise, duck, duck_soft, chop4, chop4_fall, curve); a wired form has no name; a wired ' +
  'takt is not listed', () => {
  const g = (lfo, kanten = []) => G([{ id: 'o', art: 'saege' }, { id: 'l', art: 'lfo', rate: 2, ...lfo }, { id: 'f', art: 'svf', reso: 0 }, { id: 'k', art: 'regler', nr: 3, min: 0, max: 9 }],
    [{ von: 'note.hz', nach: 'o.hz' }, { von: 'o.aus', nach: 'f.x' }, { von: 'l.aus', nach: 'f.cutoff' }, { von: 'f.tp', nach: 'aus.l' }, ...kanten]);
  const namen = ['sine', 'triangle', 'saw', 'square', 'random', 'fall', 'fall3', 'mix3', 'rise3', 'noise', 'duck', 'duck_soft', 'chop4', 'chop4_fall', 'curve'];
  namen.forEach((n, form) => assert.equal(frei(g({ form }))[0].form, n, `form ${form}`));
  assert.equal(frei(g({ form: 15 }))[0].form, 'curve', 'clamped to the last form');
  const verdrahtet = frei(g({}, [{ von: 'k.aus', nach: 'l.form' }]));
  assert.equal(verdrahtet.length, 1);
  assert.equal(verdrahtet[0].form, undefined, 'a wired form is not one name');
  assert.deepEqual(frei(g({}, [{ von: 'k.aus', nach: 'l.takt' }])), [], 'a wired takt may run in beats: not claimed as free running');
});

test('G1 the target is read from where the signal ends: level (a vca in the audio path), pitch (oscillator or transpose input), filter; one row per target', () => {
  const basis = (ziel, rest = []) => G([{ id: 'o', art: 'saege' }, { id: 'l', art: 'lfo', rate: 6 }, { id: 'v', art: 'mul' }, ...rest],
    [{ von: 'note.hz', nach: 'o.hz' }, { von: 'o.aus', nach: 'v.a' }, ...ziel]);
  const pegel = frei(basis([{ von: 'l.aus', nach: 'v.b' }, { von: 'v.aus', nach: 'aus.l' }]));
  assert.deepEqual(pegel.map((e) => [e.ziel, e.tiefe]), [['pegel', 1]]);
  const vib = G([{ id: 't', art: 'transponiere' }, { id: 'o', art: 'saege' }, { id: 'l', art: 'lfo', rate: 5 }, { id: 'm', art: 'mul', b: 0.25 }],
    [{ von: 'note.hz', nach: 't.hz' }, { von: 't.aus', nach: 'o.hz' }, { von: 'l.aus', nach: 'm.a' }, { von: 'm.aus', nach: 't.st' }, { von: 'o.aus', nach: 'aus.l' }]);
  assert.deepEqual(frei(vib).map((e) => [e.ziel, e.tiefe, e.tiefe_einheit]), [['tonhoehe', 0.25, 'semitones']]);
  // the same transpose block feeding a cutoff: the target is the filter (semitones of cutoff), and a vibrato of 4.5 cent is not counted
  const cut = G([{ id: 'o', art: 'saege' }, { id: 't', art: 'transponiere', hz: 800 }, { id: 'l', art: 'lfo', rate: 0.3 }, { id: 'm', art: 'mul', b: 6 }, { id: 'f', art: 'ladder' }],
    [{ von: 'note.hz', nach: 'o.hz' }, { von: 'o.aus', nach: 'f.x' }, { von: 'l.aus', nach: 'm.a' }, { von: 'm.aus', nach: 't.st' }, { von: 't.aus', nach: 'f.cutoff' }, { von: 'f.aus', nach: 'aus.l' }]);
  assert.deepEqual(frei(cut).map((e) => [e.ziel, e.tiefe, e.tiefe_einheit]), [['filter', 6, 'semitones']]);
  const leise = JSON.parse(JSON.stringify(vib)); leise.knoten.find((k) => k.id === 'm').b = 0.045; leise.kanten.find((k) => k.nach === 't.st').nach = 't.cent';
  assert.deepEqual(frei(leise), [], '4.5 cent of vibrato is inaudible');
  const hoerbar = JSON.parse(JSON.stringify(leise)); hoerbar.knoten.find((k) => k.id === 'm').b = 20;
  assert.deepEqual(frei(hoerbar).map((e) => [e.ziel, e.tiefe]), [['tonhoehe', 0.2]], '20 cent is 0.2 semitones');
  const beides = G([{ id: 'o', art: 'saege' }, { id: 'l', art: 'lfo', rate: 5 }, { id: 'f', art: 'svf', reso: 0 }, { id: 'v', art: 'mul' }],
    [{ von: 'note.hz', nach: 'o.hz' }, { von: 'o.aus', nach: 'f.x' }, { von: 'l.aus', nach: 'f.cutoff' }, { von: 'f.tp', nach: 'v.a' }, { von: 'l.aus', nach: 'v.b' }, { von: 'v.aus', nach: 'aus.l' }]);
  assert.deepEqual(frei(beides).map((e) => e.ziel).sort(), ['filter', 'pegel']);
});

test('G1 a modulator that reaches nothing audible, has depth 0 at the default, or runs from a note or another block says nothing', () => {
  // goes nowhere
  assert.deepEqual(frei(G([{ id: 'l', art: 'lfo', rate: 3 }], [])), []);
  // depth knob at 0 by default
  const tot = G([{ id: 'o', art: 'saege' }, { id: 'l', art: 'lfo', rate: 3 }, { id: 'k', art: 'regler', nr: 1, min: 0, max: 1, vorgabe: 0 }, { id: 'm', art: 'mul' }, { id: 'f', art: 'svf', reso: 0 }],
    [{ von: 'o.aus', nach: 'f.x' }, { von: 'l.aus', nach: 'm.a' }, { von: 'k.aus', nach: 'm.b' }, { von: 'm.aus', nach: 'f.cutoff' }, { von: 'f.tp', nach: 'aus.l' }]);
  assert.deepEqual(frei(tot), []);
  // rate comes from another block (a key tracked LFO is not a fixed value or a knob)
  const folgt = G([{ id: 'o', art: 'saege' }, { id: 'l', art: 'lfo' }, { id: 'f', art: 'svf', reso: 0 }],
    [{ von: 'note.hz', nach: 'l.rate' }, { von: 'o.aus', nach: 'f.x' }, { von: 'l.aus', nach: 'f.cutoff' }, { von: 'f.tp', nach: 'aus.l' }]);
  assert.deepEqual(frei(folgt), []);
});

test('G1 sample and hold with a clock rate and a pulse oscillator used as a modulator are listed; sh with a trig edge is not', () => {
  const sh = (extra, kanten = []) => G([{ id: 'o', art: 'saege' }, { id: 's', art: 'sh', ...extra }, { id: 'f', art: 'svf', reso: 0 }],
    [{ von: 'note.hz', nach: 'o.hz' }, { von: 'o.aus', nach: 'f.x' }, { von: 's.aus', nach: 'f.cutoff' }, { von: 'f.tp', nach: 'aus.l' }, ...kanten]);
  assert.deepEqual(frei(sh({})), [{ art: 'sh', baustein: 'sh', block: 's', tempo_gebunden: false, rate_hz: 8, ziel: 'filter', tiefe: 1 }]);
  assert.deepEqual(frei(sh({ takt: 0.25 })).map((e) => [e.tempo_gebunden, e.takt_schlaege]), [[true, 0.25]]);
  assert.deepEqual(frei(sh({}, [{ von: 'note.trig', nach: 's.trig' }])), []);
  const puls = G([{ id: 'o', art: 'saege' }, { id: 'p', art: 'puls', hz: 3 }, { id: 'f', art: 'svf', reso: 0 }],
    [{ von: 'note.hz', nach: 'o.hz' }, { von: 'o.aus', nach: 'f.x' }, { von: 'p.aus', nach: 'f.cutoff' }, { von: 'f.tp', nach: 'aus.l' }]);
  assert.deepEqual(frei(puls).map((e) => [e.art, e.baustein, e.block, e.rate_hz, e.ziel]), [['lfo', 'puls', 'p', 3, 'filter']]);
  const ton = G([{ id: 'p', art: 'puls' }], [{ von: 'note.hz', nach: 'p.hz' }, { von: 'p.aus', nach: 'aus.l' }]);
  assert.deepEqual(frei(ton), [], 'an oscillator that carries the sound is not a modulator');
});

test('G1 delays and modulators sit together in one list, delays first; an effect graph lists neither', () => {
  const r = eingebautVon(lies('pad-atmosphere')).eingebaut;
  assert.deepEqual(r.map((e) => e.art), ['hall', 'delay', 'lfo']);
  assert.deepEqual(eingebautVon({ knoten: [{ id: 'e', art: 'eingang' }, { id: 'l', art: 'lfo', rate: 2 }, { id: 'a', art: 'ausgang' }], kanten: [] }), {});
});

test('G1 tremolo: lfo times a depth knob into an adder into the amplifier is a level modulation with the knob factor and the knob; knob 0 says nothing', () => {
  const bau = (vorgabe) => G([{ id: 'o', art: 'saege' }, { id: 'l', art: 'lfo', rate: 5 }, { id: 'k', art: 'regler', nr: 1, min: 0, max: 0.2, vorgabe }, { id: 'm1', art: 'mul' }, { id: 'ad', art: 'add', a: 0.9 }, { id: 'v', art: 'mul' }],
    [{ von: 'o.aus', nach: 'v.a' }, { von: 'l.aus', nach: 'm1.a' }, { von: 'k.aus', nach: 'm1.b' }, { von: 'm1.aus', nach: 'ad.b' }, { von: 'ad.aus', nach: 'v.b' }, { von: 'v.aus', nach: 'aus.l' }], { 1: 'Depth' });
  const r = eingebautVon(bau(0.1)).eingebaut.filter((e) => e.baustein === 'lfo');
  assert.equal(r.length, 1);
  assert.equal(r[0].ziel, 'pegel');
  assert.ok(Math.abs(r[0].tiefe - 0.02) < 1e-6, `depth ${r[0].tiefe}`);
  assert.equal(r[0].tiefe_knopf.nr, 1);
  assert.deepEqual((eingebautVon(bau(0)).eingebaut ?? []).filter((e) => e.baustein === 'lfo'), []);
});

test('G1 an lfo straight into an adder in front of the amplifier is listed as a level modulation', () => {
  const g = G([{ id: 'o', art: 'saege' }, { id: 'l', art: 'lfo', rate: 5 }, { id: 'ad', art: 'add', b: 0.5 }, { id: 'v', art: 'mul' }],
    [{ von: 'o.aus', nach: 'v.a' }, { von: 'l.aus', nach: 'ad.a' }, { von: 'ad.aus', nach: 'v.b' }, { von: 'v.aus', nach: 'aus.l' }]);
  const r = eingebautVon(g).eingebaut.filter((e) => e.baustein === 'lfo');
  assert.equal(r.length, 1);
  assert.equal(r[0].ziel, 'pegel');
});
