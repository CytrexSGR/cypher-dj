// Modulation on the front plates: the drawn displays (filter, envelope, wavetable) carry a second curve for the modulated value next to the set one,
// knobs get their arc and faders a marker. Nothing is drawn while nothing is modulated, at most 30 pictures a second, none while the plate is not shown.
import test from 'node:test';
import assert from 'node:assert/strict';
import { baueFrontplatte } from '../public/panel.js';
import { normModWert, MOD_STAND } from '../public/mod_display.js';
import { neuesDokument } from './support/face_dom.mjs';

const BEREICHE = { 1: { min: 100, max: 8000, log: true }, 2: { min: 0, max: 1, log: false }, 3: { min: 0.001, max: 4, log: true }, 4: { min: 0, max: 1, log: false } };
const knopf = (id, nr) => ({ id, type: 'knob', label: id, bind: { param: `k${nr}` }, default: 0.5 });
const PANEL = {
  title: 'M',
  sections: [{ id: 's', controls: [
    knopf('cut', 1), knopf('reso', 2), knopf('att', 3), { id: 'sus', type: 'fader', label: 'sus', bind: { param: 'k4' }, default: 0.5 },
    { id: 'filt', type: 'filterkurve', of: { cutoff: 'cut', reso: 'reso' }, typen: [{ art: 'lp', pole: 2 }] },
    { id: 'env', type: 'huelle', of: { a: 'att', d: 'att', s: 'sus', r: 'att' } },
    { id: 'wt', type: 'wavetable', of: { pos: 'reso' }, frames: [[0, 1, 0, -1], [1, 1, -1, -1]] },
  ] }],
};

function aufbau(mods = {}, extra = {}) {
  const dok = neuesDokument(), host = dok.createElement('div'), frames = [], stand = { jetzt: 0, mods: { ...mods }, sichtbar: true };
  const werte = {};
  const fp = baueFrontplatte(host, {
    panel: PANEL, regler: BEREICHE, dokument: dok, adapter: { get: (n) => werte[n], set: (n, v) => { werte[n] = v; } },
    modKnopf: (n) => stand.mods[n], rahmen: (f) => { frames.push(f); return frames.length; }, rahmenAbbrechen() {}, sichtbar: () => stand.sichtbar, jetzt: () => stand.jetzt, ...extra,
  });
  const platte = host.finde('frontplatte')[0];
  const bild = (ms = 40) => { stand.jetzt += ms; const f = frames.splice(0); for (const x of f) x(); return f.length; };
  const d = (klasse) => host.finde(klasse).map((p) => p.attr.d ?? '');
  return { dok, host, platte, fp, stand, frames, bild, d, werte };
}

test('a modulated cutoff draws a second filter curve and leaves the set curve where it was', () => {
  const a = aufbau({ k1: 0.9 });
  const soll = a.d('fp-kurve-linie');
  a.bild();
  const mod = a.d('fp-kurve-mod');
  assert.equal(mod.length, 3, 'filter, envelope and wavetable each have the overlay path');
  assert.ok(mod[0].startsWith('M'), 'the filter overlay is drawn');
  assert.notEqual(mod[0], soll[0]);
  assert.deepEqual(a.d('fp-kurve-linie'), soll, 'the set value stays');
  assert.deepEqual([mod[1], mod[2]], ['', ''], 'envelope and wavetable do not hang on k1');
});

test('envelope and wavetable follow their own modulated inputs (a fader included)', () => {
  const a = aufbau({ k4: 0.9, k2: 0.1 });
  a.bild();
  const [filter, huelle, wt] = a.d('fp-kurve-mod');
  assert.ok(filter && huelle && wt);
  assert.notEqual(huelle, a.d('fp-kurve-linie')[1]);
  const marke = a.host.finde('fp-mod-marke')[0];
  assert.equal(marke.hidden, false);
  assert.equal(marke.style.vars['--m'], '0.900');
});

test('a silent modulator leaves no old curve, no arc and no marker', () => {
  const a = aufbau({ k1: 0.9, k4: 0.9 });
  a.bild();
  a.stand.mods = { k1: null, k4: null };
  a.bild();
  assert.deepEqual(a.d('fp-kurve-mod'), ['', '', '']);
  assert.ok(a.d('fp-mod').every((x) => x === ''));
  assert.equal(a.host.finde('fp-mod-marke')[0].hidden, true);
});

test('nothing modulated: no frame runs at all', () => {
  const a = aufbau({});
  assert.equal(a.frames.length, 0);
});

test('a modulator that goes away clears the picture and stops the loop', () => {
  const a = aufbau({ k1: 0.9 });
  a.bild();
  a.stand.mods = {};
  a.bild();
  assert.deepEqual(a.d('fp-kurve-mod'), ['', '', '']);
  assert.equal(a.frames.length, 0);
});

test('unchanged values are not drawn again', () => {
  const a = aufbau({ k1: 0.9 });
  a.bild();
  let geschrieben = 0;
  for (const e of [...a.host.finde('fp-kurve-mod'), ...a.host.finde('fp-mod')]) {
    const alt = e.setAttribute.bind(e);
    e.setAttribute = (n, v) => { geschrieben++; alt(n, v); };
  }
  a.bild(); a.bild();
  assert.equal(geschrieben, 0);
  a.stand.mods.k1 = 0.2;
  a.bild();
  assert.ok(geschrieben > 0);
});

test('at most 30 pictures a second on a 60 Hz screen', () => {
  const a = aufbau({ k1: 0.9 });
  const bilder = new Set();
  for (let i = 0; i < 60; i++) {
    a.stand.mods.k1 = 0.2 + i / 100;
    a.bild(1000 / 60);
    bilder.add(a.d('fp-kurve-mod')[0]);
  }
  assert.ok(bilder.size <= 31 && bilder.size >= 25, `${bilder.size} pictures in a second`);
});

test('a plate that is not shown is not drawn; it draws again when it is', () => {
  const a = aufbau({ k1: 0.9 });
  a.platte.offsetParent = null;
  a.bild();
  assert.equal(a.d('fp-kurve-mod')[0], '');
  a.platte.offsetParent = a.host;
  a.bild();
  assert.ok(a.d('fp-kurve-mod')[0]);
});

test('back from a hidden tab the loop starts again', () => {
  const a = aufbau({ k1: 0.9 });
  a.stand.sichtbar = false; a.dok.hidden = true;
  a.bild();
  assert.equal(a.frames.length, 0);
  a.stand.sichtbar = true; a.dok.hidden = false;
  for (const h of a.dok.hoerer.filter((x) => x.t === 'visibilitychange')) h.f({});
  assert.equal(a.frames.length, 1);
});

test('normModWert: a knob 0..1 of a track or a stage; undefined without a modulator, null while silent', () => {
  const p = { modulatoren: [{ nr: 7, art: 'lfo', ziele: [{ strang_id: 's', ziel: 'insert.i.k2', tiefe: 0.5 }] }] };
  MOD_STAND.clear();
  assert.equal(normModWert(p, 's', 'insert.i.k3', 0.4, 100), undefined);
  assert.equal(normModWert(p, 's', 'insert.i.k2', 0.4, 100), null);
  MOD_STAND.set(7, { out: 1, t: 100 });
  assert.ok(Math.abs(normModWert(p, 's', 'insert.i.k2', 0.4, 100) - 0.9) < 1e-9);
  assert.equal(normModWert(p, 's', 'insert.i.k2', 0.8, 100), 1);
  MOD_STAND.clear();
});
