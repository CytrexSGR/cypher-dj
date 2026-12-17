// Master meter (public/bedien/meter.js + meter.css): the level fraction, the bar of a vertical and a horizontal meter, the hold marker, the builder,
// and the contract that the mixer meter is drawn by the master only (no second .meter rule in style.css, meter.css loaded before style.css).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { installiere } from './helpers/pages_mock.mjs';

installiere({});
const { pegelAnteil, setzeBalken, setzeMeter, setzeHalt, neuerMeter } = await import('../public/bedien/meter.js');
const PUBLIC = path.join(import.meta.dirname, '..', 'public');
const lies = (n) => fs.readFileSync(path.join(PUBLIC, n), 'utf8');

// a node that records what the master writes (style props and hold variable), enough for the three functions
const knoten = (klassen, mitMarke = false) => {
  const stil = { setProperty(k, v) { this[k] = v; } }, marke = { hidden: true, style: { setProperty(k, v) { this[k] = v; } } };
  const i = { style: stil, parentElement: null };
  const meter = { classList: { contains: (c) => klassen.includes(c) }, querySelector: (s) => (s === 'i' ? i : s === 'u' && mitMarke ? marke : null) };
  i.parentElement = meter;
  return { meter, i, marke };
};

test('pegelAnteil: -60..0 dB onto 0..1, the old mixer scale, silence and garbage give 0', () => {
  assert.equal(pegelAnteil(-60), 0);
  assert.equal(pegelAnteil(-199), 0);
  assert.equal(pegelAnteil(-30), 0.5);
  assert.equal(pegelAnteil(0), 1);
  assert.equal(pegelAnteil(6), 1);
  assert.equal(pegelAnteil(Number.NaN), 0);
  assert.equal(pegelAnteil(-12, -24, 0), 0.5, 'another scale: the range is a parameter');
});

test('setzeBalken: the height of a vertical meter, the width of a horizontal one, clamped to 0..100 %', () => {
  const v = knoten(['meter', 'senkrecht']); setzeBalken(v.i, 0.5); assert.equal(v.i.style.height, '50%'); assert.equal(v.i.style.width, undefined);
  const h = knoten(['meter', 'waagrecht']); setzeBalken(h.i, 1.7); assert.equal(h.i.style.width, '100%'); assert.equal(h.i.style.height, undefined);
  setzeBalken(h.i, -1); assert.equal(h.i.style.width, '0%');
});

test('setzeMeter: bar and hold marker; without a marker the hold value is ignored; null hides the marker', () => {
  const m = knoten(['meter', 'senkrecht'], true);
  setzeMeter(m.meter, 0.25, 0.8);
  assert.equal(m.i.style.height, '25%'); assert.equal(m.marke.hidden, false); assert.equal(m.marke.style['--halt'], '0.8');
  setzeMeter(m.meter, 0.25, null); assert.equal(m.marke.hidden, true);
  const ohne = knoten(['meter', 'waagrecht']); setzeMeter(ohne.meter, 0.4, 0.9); assert.equal(ohne.i.style.width, '40%');
});

test('neuerMeter: div.meter.<richtung> with data-kanal and the bar i, as the static mixer markup; modifiers and hold marker on request', () => {
  const m = neuerMeter({ kanal: 'erz/2', richtung: 'waagrecht' });
  assert.equal(m.knoten.className, 'meter waagrecht');
  assert.equal(m.knoten.getAttribute('data-kanal'), 'erz/2');
  assert.equal(m.knoten.children.length, 1); assert.equal(m.knoten.children[0].tagName, 'I'); assert.equal(m.marke, null);
  const g = neuerMeter({ richtung: 'senkrecht', halter: true, einfarbig: true, haengend: true, klasse: 'w-karte-gr' });
  assert.equal(g.knoten.className, 'meter senkrecht einfarbig haengend w-karte-gr');
  assert.equal(g.knoten.getAttribute('data-kanal'), null);
  assert.equal(g.knoten.children[1].tagName, 'U'); assert.equal(g.marke.hidden, true);
});

test('the mixer meter is drawn by the master: meter.css before style.css, no .meter drawing rule left in style.css', () => {
  const html = lies('index.html');
  const iMeter = html.indexOf('bedien/meter.css'), iStil = html.indexOf('href="style.css"');
  assert.ok(iMeter > 0 && iMeter < iStil, 'meter.css is linked, and before style.css (the place rules there are as heavy and must come later)');
  const stil = lies('style.css');
  assert.doesNotMatch(stil, /^\.meter(\.\w+)?( i)? \{[^}]*(gradient|position: relative|background)/m, 'style.css draws no meter of its own any more');
  const css = lies('bedien/meter.css');
  for (const t of ['--meter-grund', '--meter-gut', '--meter-warn', '--meter-kill', '--meter-breite', '--meter-hoehe']) assert.ok(css.includes(t), `token ${t} in meter.css`);
  assert.match(css, /linear-gradient\(0deg/); assert.match(css, /linear-gradient\(90deg/);
});

test('setzeHalt: the hold marker alone (production target mark): a fraction shows it, null or garbage hides it', () => {
  const { marke } = knoten(['meter', 'waagrecht'], true);
  setzeHalt(marke, 0.25); assert.equal(marke.hidden, false); assert.equal(marke.style['--halt'], '0.25');
  setzeHalt(marke, 3); assert.equal(marke.style['--halt'], '1');
  setzeHalt(marke, null); assert.equal(marke.hidden, true);
  setzeHalt(marke, 0.5); setzeHalt(marke, Number.NaN); assert.equal(marke.hidden, true);
});

test('gain-reduction bars (.gr of the bus strips, gate, limiter) and the production master meter are the master meter, with no drawing rule of their own', () => {
  const effekte = lies('effects.js');
  assert.match(effekte, /<div class="gr meter waagrecht haengend einfarbig"><i data-messer/, 'the .gr bar is a hanging one-colour master meter');
  assert.match(lies('production/production.js'), /class="p-mm-balken meter waagrecht einfarbig" data-mm="balken"[^>]*><i><\/i><u data-mm="ziel" hidden>/, 'the production meter is a one-colour master meter with a hold marker');
  for (const datei of ['style.css', 'live_dock/tool.css', 'production/production.css']) {
    const css = lies(datei);
    assert.doesNotMatch(css, /\.(gr|p-mm-balken) (i|u)\b[^{]*\{/, `${datei}: no own bar rule for .gr / .p-mm-balken`);
    assert.doesNotMatch(css, /\.(gr|p-mm-balken)\s*\{[^}]*(background|position|border-radius|overflow)/, `${datei}: no own track look for .gr / .p-mm-balken`);
  }
  for (const datei of ['effects_view.js', 'live_dock/master.js', 'live_dock/tool.js', 'production/master_meter.js']) assert.match(lies(datei), /bedien\/meter\.js/, `${datei} drives the bar through the master`);
});
