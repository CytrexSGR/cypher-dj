// INHALT (content lane, C13): drawing into a 2d context stand-in that records its calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { zeichneLane } from '../public/inhalt/zeichnen.js';
import { baueLane } from '../public/inhalt/geometrie.js';
import { sicht } from './inhalt_fixture.mjs';

const aufnahme = () => {
  const rufe = [];
  const g = new Proxy({}, { get: (_, n) => (n === 'measureText' ? (t) => ({ width: 5 * String(t).length }) : (...a) => { rufe.push([n, ...a]); }), set: (_, n, v) => { rufe.push(['set:' + n, v]); return true; } });
  return { g, rufe };
};
// marks in call order: 'fill' or 'stroke' after each arc
function marken(rufe) {
  const aus = [];
  for (let i = 0; i < rufe.length; i++) if (rufe[i][0] === 'arc') { const f = rufe.slice(i + 1).find((r) => r[0] === 'fill' || r[0] === 'stroke'); aus.push({ x: rufe[i][1], art: f[0] }); }
  return aus;
}

test('one mark per bar line, segment, chord and the tuning; hollow below justiert, filled from justiert', () => {
  const { g, rufe } = aufnahme();
  zeichneLane(g, baueLane(sicht()), {});
  const m = marken(rufe).map((x) => x.art);
  // 2 bars (erkannt), 2 keys (erkannt, justiert), 2 chords (erkannt, bestaetigt), tuning (erkannt)
  assert.deepEqual(m, ['stroke', 'stroke', 'stroke', 'fill', 'stroke', 'fill', 'stroke']);
});

test('names, bar numbers and tuning are written; the chord gap writes nothing', () => {
  const { g, rufe } = aufnahme();
  zeichneLane(g, baueLane(sicht()), {});
  const t = rufe.filter((r) => r[0] === 'fillText').map((r) => r[1]);
  assert.deepEqual(t.sort(), ['+12 ct', '1', '2', 'C', 'C major', 'D major', 'G'].sort());
});

test('bar lines are drawn as one stroked path each for beats and bars; the background comes first', () => {
  const { g, rufe } = aufnahme();
  zeichneLane(g, baueLane(sicht()), {});
  assert.deepEqual(rufe[0].slice(0, 1), ['set:fillStyle']);
  assert.deepEqual(rufe[1], ['fillRect', 0, 0, 320, 90]);
  assert.equal(rufe.filter((r) => r[0] === 'moveTo').length, 8, 'one line per tick');
});

test('the tuning sits on its own background box drawn after the bar numbers, so a bar number under it never shows through (seen 2026-12-02)', () => {
  const { g, rufe } = aufnahme();
  zeichneLane(g, baueLane(sicht()), {});
  const text = rufe.findIndex((r) => r[0] === 'fillText' && r[1] === '+12 ct');
  const letzteZahl = rufe.findLastIndex((r) => r[0] === 'fillText' && /^\d+$/.test(r[1]));
  const box = rufe.slice(0, text).findLastIndex((r) => r[0] === 'fillRect');
  assert.ok(box > letzteZahl, 'a box between the last bar number and the tuning text');
  const tx = rufe[text][2];
  assert.ok(rufe[box][1] < tx && rufe[box][1] + rufe[box][3] >= 320, 'the box covers from before the text to the right edge');
});

test('a dense lane labels every 2nd, 4th, 8th ... bar so numbers never overlap; lines stay for every bar; no number runs under the tuning (seen 2026-12-02)', () => {
  const basis = baueLane(sicht());
  const dicht = { ...basis, breite: 1000, ticks: Array.from({ length: 150 }, (_, k) => ({ art: 'takt', x: k * (1000 / 150), nr: k + 1, grad: 'erkannt' })) };
  const { g, rufe } = aufnahme();
  zeichneLane(g, dicht, {});
  const zahlen = rufe.filter((r) => r[0] === 'fillText' && /^\d+$/.test(r[1]));
  const nr = zahlen.map((r) => Number(r[1]));
  assert.ok(nr.length >= 10 && nr.length < 75, `${nr.length} numbers`);
  const schritt = nr[1] - nr[0];
  assert.ok([2, 4, 8, 16].includes(schritt), `step ${schritt}`);
  assert.ok(nr.every((n) => (n - 1) % schritt === 0), 'always bar 1, 1 + step, ...');
  for (let i = 1; i < zahlen.length; i++) assert.ok(zahlen[i][2] - zahlen[i - 1][2] >= 5 * String(nr[i - 1]).length + 2 * 3 + 3, 'no overlap');
  assert.equal(rufe.filter((r) => r[0] === 'moveTo').length, 150, 'one line per bar');
  assert.equal(marken(rufe).length, nr.length + basis.tonarten.length + basis.akkorde.length + 1, 'a mark beside every number only');
  const st = rufe.find((r) => r[0] === 'fillText' && r[1] === '+12 ct')[2];
  assert.ok(zahlen.every((r) => r[2] + 5 * String(r[1]).length < st - 4), 'numbers end before the tuning box');
});

test('a style overrides colours; an empty lane draws only the rows and never throws', () => {
  const { g, rufe } = aufnahme();
  zeichneLane(g, baueLane(sicht()), { hintergrund: '#123456' });
  assert.ok(rufe.some((r) => r[0] === 'set:fillStyle' && r[1] === '#123456'));
  const e = aufnahme();
  zeichneLane(e.g, baueLane({ arten: {}, von_beat: 0, bis_beat: 4, px_je_beat: 10, hoehe: 60 }));
  assert.equal(marken(e.rufe).length, 0);
});

test('an unsure chord is an outline with a greyed name; a name that does not fit its segment is not written', () => {
  const s = sicht();
  s.arten.akkorde.eintraege[0].konf = -0.05;
  const { g, rufe } = aufnahme();
  zeichneLane(g, baueLane(s), {});
  const i = rufe.findIndex((r) => r[0] === 'fillText' && r[1] === 'C');
  assert.ok(i > 0);
  const farbe = rufe.slice(0, i).reverse().find((r) => r[0] === 'set:fillStyle')[1];
  assert.equal(farbe, 'rgba(217, 220, 226, 0.45)');
  assert.ok(rufe.some((r) => r[0] === 'strokeRect' && r[1] === 0.5));
  const eng = aufnahme();
  zeichneLane(eng.g, baueLane(sicht({ px_je_beat: 4 })), {});   // chord C is 8 px wide: no room for mark + name
  assert.equal(eng.rufe.some((r) => r[0] === 'fillText' && r[1] === 'C'), false);
});
