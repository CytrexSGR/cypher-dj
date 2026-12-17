// Master chip (public/bedien/chip.js, chip.css): the group keeps .an and aria-pressed/aria-selected in step, a switch keeps its own state,
// the "bars 1 2 4 all" chips of a machine are master chips, and the master look is loaded and replaces the old sq-chip base rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere } from './helpers/pages_mock.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const lies = (p) => fs.readFileSync(path.join(PUBLIC, p), 'utf8');
installiere({});
const { chipGruppe } = await import('../public/bedien/chip.js');
const { baueBereichWahl } = await import('../public/maschine/area_choice.js');
const an = (g) => g.chips.map((b) => b.classList.contains('an'));

test('auswahl: one chip is active, a click moves it and reports the value after the state changed', () => {
  const gesehen = [];
  const g = chipGruppe([1, 2, 4, 'all'], { wert: 'all', datenName: 'wahl', beiWahl: (w) => gesehen.push([w, an(g)]) });
  assert.deepEqual(g.chips.map((b) => b.textContent), ['1', '2', '4', 'all']);
  assert.deepEqual(an(g), [false, false, false, true]);
  assert.equal(g.chips[3].getAttribute('aria-pressed'), 'true');
  assert.equal(g.chips[1].dataset.wahl, '2');
  g.chips[1].click();
  assert.deepEqual(gesehen, [[2, [false, true, false, false]]]);
  assert.equal(g.wert(), 2);
  g.setze(4);
  assert.deepEqual(an(g), [false, false, true, false]);
  assert.equal(gesehen.length, 1, 'setze never calls beiWahl');
});

test('schalter: each chip is on or off on its own; reiter: tabs carry role and aria-selected', () => {
  const s = chipGruppe([{ wert: 'a', text: 'hide empty' }, 'b'], { art: 'schalter', wert: ['b'] });
  assert.ok(s.chips.every((b) => b.classList.contains('chip-schalter')));
  s.chips[0].click(); s.chips[1].click();
  assert.deepEqual(an(s), [true, false]);
  assert.deepEqual(s.wert(), ['a']);
  const r = chipGruppe(['patterns', 'pages'], { art: 'reiter', wert: 'pages' });
  assert.equal(r.knoten.getAttribute('role'), 'tablist');
  assert.ok(r.chips.every((b) => b.classList.contains('chip-tab') && b.getAttribute('role') === 'tab'));
  assert.deepEqual(r.chips.map((b) => b.getAttribute('aria-selected')), ['false', 'true']);
});

test('reiter: one tab stop, arrow keys and Home/End select and focus, aria-controls from the option', () => {
  const gesehen = [];
  const r = chipGruppe([{ wert: 'a', tafel: 'tafel-a' }, 'b', 'c'], { art: 'reiter', wert: 'b', beiWahl: (w) => gesehen.push(w) });
  const tab = () => r.chips.map((b) => b.getAttribute('tabindex'));
  assert.deepEqual(tab(), ['-1', '0', '-1']);
  assert.equal(r.chips[0].getAttribute('aria-controls'), 'tafel-a');
  r.chips[1].dispatch('keydown', { key: 'ArrowRight' });
  assert.deepEqual(gesehen, ['c']); assert.deepEqual(tab(), ['-1', '-1', '0']);
  r.chips[2].dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(r.wert(), 'a', 'wraps around');
  r.chips[0].dispatch('keydown', { key: 'End' });
  assert.equal(r.wert(), 'c');
  r.chips[2].dispatch('keydown', { key: 'Home' });
  assert.equal(r.wert(), 'a');
  r.chips[0].dispatch('keydown', { key: 'x' });
  assert.equal(gesehen.length, 4, 'other keys do nothing');
  const leer = chipGruppe(['x', 'y'], { art: 'reiter' });
  assert.deepEqual(leer.chips.map((b) => b.getAttribute('tabindex')), ['0', '-1'], 'without a selection the first tab is reachable');
});

test('the bars chips of a machine are master chips and keep the range in the page state', () => {
  const seite = {}; let n = 0;
  const w = baueBereichWahl(null, { seite, beiAenderung: () => n++ });
  const chips = w.knoten.querySelectorAll('button.chip');
  assert.deepEqual(chips.map((b) => b.dataset.maBereich), ['1', '2', '4', 'all']);
  assert.ok(chips[3].classList.contains('an'), 'all is the default');
  chips[1].click();
  assert.equal(seite.bereich, 2); assert.equal(n, 1);
  assert.deepEqual(chips.map((b) => b.classList.contains('an')), [false, true, false, false]);
  seite.bereich = 4; w.zeichne();
  assert.deepEqual(chips.map((b) => b.getAttribute('aria-pressed')), ['false', 'false', 'true', 'false']);
});

test('one look: chip.css is loaded, fills the active chip with the colour of the area, and no component draws its own range chip', () => {
  assert.match(lies('index.html'), /<link rel="stylesheet" href="bedien\/chip\.css">/);
  const css = lies('bedien/chip.css');
  assert.match(css, /\.chip\.an \{[^}]*background: var\(--chip-farbe\)/);
  assert.match(css, /--chip-farbe: var\(--farbe, /);
  assert.doesNotMatch(lies('style.css'), /^\.sq-chip/m, 'no sq-chip rule is left: the SEQ deck wears the master .chip');
  // chip.css loads after style.css: a component rule that changes a chip needs two classes (cascade, not tested by a regex alone: see the browser check in the commit)
  assert.match(lies('style.css'), /^\.chip\.sq-geraet \{/m);
  assert.match(lies('style.css'), /^\.chip\.sq-zu \{/m);
  assert.match(lies('bedien/chip.css'), /\.chip-gruppe\[hidden\]/);
  assert.doesNotMatch(lies('bedien/chip.css'), /color: #fff/, 'no fixed colour in the master');
  assert.doesNotMatch(lies('maschine/gross_sequenz.css'), /\.ma-bereich \.sq-chip/, 'the machine chips are no longer drawn in the housing css');
});
