// Removing time (delete section, shorter section, zeit_entfernen) keeps the automation curve before and after the cut.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeFehler } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { laneWert } from '../project/lane.ts';
import { kopie } from './support/project.mjs';

const lauf = (p, ...b) => fuehreListeAus(kopie(p), b).projekt;
// four sections of 16 beats on one audio track, with one fader lane
const projekt = (punkte, ziel = 'fader') => lauf(neuesProjekt('x'), { befehl: 'spur_neu', art: 'audio', name: 'Bass' },
  ...[1, 2, 3].map(() => ({ befehl: 'abschnitt_neu' })), { befehl: 'auto_neu', spur_id: 's1', ziel, punkte });
const lane = (p) => p.spuren[0].automation[0].punkte;
const werte = (p, beats) => beats.map((b) => Math.round(laneWert(lane(p), b, p.spuren[0].automation[0].ziel) * 1000) / 1000);

test('deleting a section does not turn a held level before it into a long ramp', () => {
  const p = lauf(projekt([{ beat: 0, wert: 0 }, { beat: 32, wert: -200, form: 'sprung' }]), { befehl: 'abschnitt_loeschen', id: 'a3' });
  assert.deepEqual(werte(p, [0, 8, 16, 24, 31.9]), [0, 0, 0, 0, 0]);
  assert.deepEqual(werte(p, [32, 40]), [-200, -200]);
  assert.equal(pruefeFehler(p), null);
});

test('a point right at the end of the removed range: the stretch before keeps its level', () => {
  const p = lauf(projekt([{ beat: 0, wert: 0 }, { beat: 16, wert: -6, form: 'sprung' }, { beat: 32, wert: -12, form: 'sprung' }]),
    { befehl: 'abschnitt_loeschen', id: 'a2' });
  assert.deepEqual(werte(p, [0, 8, 15.9, 16, 30]), [0, 0, 0, -12, -12]);
});

test('a ramp that crosses the removed range keeps its slope on both sides', () => {
  const vor = projekt([{ beat: 0, wert: -1 }, { beat: 64, wert: 1 }], 'pan');
  const p = lauf(vor, { befehl: 'abschnitt_loeschen', id: 'a2' });
  assert.deepEqual(werte(p, [0, 8, 15.999999]), werte(vor, [0, 8, 15.999999]));
  assert.deepEqual(werte(p, [16, 24, 47]), werte(vor, [32, 40, 63]));
  assert.equal(pruefeFehler(p), null);
});

test('a shorter section and a mute lane: the cut keeps the states, mute points stay steps', () => {
  const p = lauf(projekt([{ beat: 0, wert: 0 }, { beat: 30, wert: 1 }], 'mute'), { befehl: 'abschnitt_laenge', id: 'a2', zeilen: 32 });
  assert.deepEqual(werte(p, [0, 16, 23.9, 24, 30]), [0, 0, 0, 1, 1]);
  assert.ok(lane(p).every((q) => q.form === 'sprung'));
  assert.equal(pruefeFehler(p), null);
});
