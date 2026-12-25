// Moving a section up or down takes its automation with it: no state runs over into the neighbour or the rest of the song.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeFehler } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { laneWert } from '../project/lane.ts';
import { kopie } from './support/project.mjs';

const lauf = (p, ...b) => fuehreListeAus(kopie(p), b).projekt;
const projekt = (punkte, ziel = 'fader') => lauf(neuesProjekt('x'), { befehl: 'spur_neu', art: 'audio', name: 'Kick' },
  ...[1, 2, 3].map(() => ({ befehl: 'abschnitt_neu' })), { befehl: 'auto_neu', spur_id: 's1', ziel, punkte });
const lane = (p) => p.spuren[0].automation[0];
// the curve at 64 places, one inside every beat
const kurve = (p) => Array.from({ length: 64 }, (_, i) => Math.round(laneWert(lane(p).punkte, i + 0.25, lane(p).ziel) * 1000) / 1000);
const getauscht = (k) => [...k.slice(0, 16), ...k.slice(32, 48), ...k.slice(16, 32), ...k.slice(48)];

test('a mute in section 2 only moves with it and ends with it', () => {
  const vor = projekt([{ beat: 0, wert: 0 }, { beat: 16, wert: 1 }, { beat: 32, wert: 0 }], 'mute');
  const p = lauf(vor, { befehl: 'abschnitt_verschieben', id: 'a2', richtung: 1 });
  assert.deepEqual(kurve(p), getauscht(kurve(vor)));
  assert.ok(lane(p).punkte.every((q) => q.form === 'sprung'));
  assert.equal(pruefeFehler(p), null);
  assert.deepEqual(kurve(lauf(p, { befehl: 'abschnitt_verschieben', id: 'a2', richtung: -1 })), kurve(vor));
});

test('fader rides: steps, ramps across the borders and sections without a point of their own keep their values', () => {
  const faelle = [
    [{ beat: 0, wert: 0 }, { beat: 40, wert: -6, form: 'sprung' }],
    [{ beat: 4, wert: -12 }, { beat: 20, wert: 0 }, { beat: 36, wert: -6 }, { beat: 60, wert: -3 }],
    [{ beat: 16, wert: -3 }, { beat: 16, wert: -9, form: 'sprung' }, { beat: 32, wert: -9 }, { beat: 32, wert: 0, form: 'sprung' }],
  ];
  for (const punkte of faelle) {
    const vor = projekt(punkte);
    const p = lauf(vor, { befehl: 'abschnitt_verschieben', id: 'a2', richtung: 1 });
    assert.deepEqual(kurve(p), getauscht(kurve(vor)), JSON.stringify(punkte));
    assert.equal(pruefeFehler(p), null);
  }
});
