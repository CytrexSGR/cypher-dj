// Loop deck and session column use the masters (bedien/): knob (.knopf), key (.tb with its function role), meter (.meter) and the range input fader.
// Rule 1 of bedien/README.md: a component sizes and places a master element, it never draws its own look. DOM part: the strip of session/strip.js on the DOM stand-in;
// source part: classes of loopdeck/view.js and what the two style files may say about these elements.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { installiere } from './helpers/pages_mock.mjs';

installiere({});
const { baueZug } = await import('../public/session/strip.js');
const PUBLIC = path.join(import.meta.dirname, '..', 'public');
const lies = (n) => fs.readFileSync(path.join(PUBLIC, n), 'utf8');
const regeln = (css, waehler) => css.split('\n').filter((z) => z.startsWith(waehler) || z.includes(`${waehler} {`) || z.includes(`, ${waehler} {`));
const ZEICHNET = /(^|[;{\s])(background|background-color|border|border-color|border-radius|color|fill|stroke|stroke-width|box-shadow|accent-color)\s*:/;

test('session/strip.js: knobs are master knobs, M S 1 2 3 are master keys with their function role, the meter is the master meter', () => {
  const slot = document.createElement('div');
  baueZug(slot, { sende: async () => ({ ok: true }), spurAendern: async () => true }).zeichne({ spur_id: 'a1', deck: 1, spur: 1, nr: 1, name: 'L', zellen: [], kill: {} });
  const alle = (s) => slot.querySelectorAll(s);
  assert.equal(alle('.zug-knopf').length, 6);
  for (const k of alle('.zug-knopf')) assert.ok(k.classList.contains('knopf'), 'a knob of the strip carries the master class .knopf');
  const m = slot.querySelector('.zug-m'), s = slot.querySelector('.zug-s');
  for (const [b, rolle] of [[m, 'tb-mute'], [s, 'tb-solo']]) for (const c of ['tb', 'tb-klein', rolle]) assert.ok(b.classList.contains(c), `${c} on ${b.className}`);
  assert.equal(alle('.zug-fx').length, 3);
  for (const b of alle('.zug-fx')) for (const c of ['tb', 'tb-klein', 'tb-fx']) assert.ok(b.classList.contains(c), `${c} on ${b.className}`);
  assert.equal(alle('.zug-fx').some((b) => b.hasAttribute('data-fxzuweisung')), false, 'beat_fx_view.js wires every [data-fxzuweisung] key: the lane keys must not carry it');
  const meter = slot.querySelector('.meter.senkrecht');
  assert.ok(meter && meter.querySelector('i'), 'the master meter: div.meter.senkrecht > i');
  assert.equal(alle('input.zug-fader').length, 1);
});

test('loopdeck/view.js: the six mini knobs are master knobs, the keys 1 2 3 and M are master keys', () => {
  const js = lies('loopdeck/view.js');
  assert.equal((js.match(/klasse: 'knopf ld-mini'/g) ?? []).length, 3, 'EQ row, COLOR, sends: three call sites');
  assert.doesNotMatch(js, /klasse: 'ld-mini'/);
  assert.match(js, /el\('button', 'ld-fxtaste tb tb-klein tb-fx', u\)/);
  assert.match(js, /el\('button', 'ld-mute tb tb-mute tb-klein', 'M'\)/);
});

test('the loop deck styles only size and place master elements: no own fill, rim, colour or stroke', () => {
  const ld = lies('loopdeck/loopdeck.css'), gr = lies('loopdeck/gross.css');
  const rumpf = (z) => z.slice(z.indexOf('{') + 1, z.lastIndexOf('}'));
  for (const [css, waehler] of [[ld, '.ld-mini'], [ld, '.ld-fxtaste'], [ld, '.ld-fader'], [gr, '.zug .zug-knopf'], [gr, '.zug .zug-m, .zug .zug-s, .zug .zug-fx'], [gr, '.zug .zug-fader'], [gr, '.zug .meter.senkrecht']]) {
    const z = regeln(css, waehler);
    assert.ok(z.length > 0, waehler);
    for (const r of z) assert.doesNotMatch(rumpf(r).replace(/\/\*.*?\*\//g, ''), ZEICHNET, `${waehler}: ${r}`);
  }
  assert.doesNotMatch(ld, /\.ld-mini [.a-z]/, 'no part rules of the knob (.ring, .zeiger, svg): the master draws them');
  assert.doesNotMatch(gr, /\.zug-knopf [.a-z]/);
  assert.doesNotMatch(gr, /\.zug \.meter\.senkrecht i/);
  assert.doesNotMatch(ld + gr, /\.(ld-fxtaste|zug-fx)\[data-einheit="\d"\]\.an/, 'the colours of 1 2 3 come from key.css');
});

test('key.css gives the lane keys 1 2 3 the colours of the mixer keys (light, amber, remix)', () => {
  const t = lies('bedien/key.css');
  assert.match(t, /\.tb-fx\[data-einheit="1"\] \{ --farbe: var\(--text/);
  assert.match(t, /\.tb-fx\[data-einheit="2"\] \{ --farbe: var\(--warn/);
  assert.match(t, /\.tb-fx\[data-einheit="3"\][^{]*\{ --farbe: var\(--l2/);
});
