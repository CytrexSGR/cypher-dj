// Duplicating a section copies its automation too, and neither neighbour of the copy changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeFehler } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { laneWert } from '../project/lane.ts';
import { kopie } from './support/project.mjs';

const lauf = (p, ...b) => fuehreListeAus(kopie(p), b).projekt;
const projekt = (punkte, ziel = 'fader') => lauf(neuesProjekt('x'), { befehl: 'spur_neu', art: 'audio', name: 'Kick' },
  ...[1, 2].map(() => ({ befehl: 'abschnitt_neu' })), { befehl: 'auto_neu', spur_id: 's1', ziel, punkte });
const lane = (p) => p.spuren[0].automation[0];
const kurve = (p, n) => Array.from({ length: n }, (_, i) => Math.round(laneWert(lane(p).punkte, i + 0.25, lane(p).ziel) * 1000) / 1000);
const doppelt = (k) => [...k.slice(0, 32), ...k.slice(16, 32), ...k.slice(32)];

test('a break made with a mute lane is in the copy of its section', () => {
  const vor = projekt([{ beat: 0, wert: 0 }, { beat: 16, wert: 1 }, { beat: 24, wert: 0 }], 'mute');
  const p = lauf(vor, { befehl: 'abschnitt_duplizieren', id: 'a2', als: 'kopie' });
  assert.deepEqual(kurve(p, 64), doppelt(kurve(vor, 48)));
  assert.ok(lane(p).punkte.every((q) => q.form === 'sprung'));
  assert.equal(pruefeFehler(p), null);
});

test('sweeps: a ramp crossing the section end is not stretched over the copy', () => {
  const faelle = [
    [{ beat: 0, wert: -20 }, { beat: 48, wert: 0 }],
    [{ beat: 18, wert: -12 }, { beat: 28, wert: 0 }, { beat: 40, wert: -6 }],
    [{ beat: 0, wert: -3 }, { beat: 32, wert: -9, form: 'sprung' }],
  ];
  for (const punkte of faelle) {
    const vor = projekt(punkte);
    const p = lauf(vor, { befehl: 'abschnitt_duplizieren', id: 'a2', als: 'verknuepft' });
    const soll = doppelt(kurve(vor, 48));          // within the rounding of kurve(): a value on a half step rounds either way
    assert.deepEqual(kurve(p, 64).filter((w, i) => Math.abs(w - soll[i]) > 0.0011), [], JSON.stringify(punkte));
    assert.equal(pruefeFehler(p), null);
  }
});

test('a lane that only holds a level gets no new points', () => {
  const vor = projekt([{ beat: 0, wert: -6 }]);
  const p = lauf(vor, { befehl: 'abschnitt_duplizieren', id: 'a2', als: 'kopie' });
  assert.deepEqual(lane(p).punkte, lane(vor).punkte);
});
