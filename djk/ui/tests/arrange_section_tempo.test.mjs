// The section commands keep the tempo of every stretch at the new borders (the tempo map moves with the material, what stays keeps its BPM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt, pruefeFehler } from '../project/model.ts';

const run = (p, ...b) => fuehreListeAus(structuredClone(p), b).projekt;
const at = (p, x) => (p.tempo_karte ?? []).filter((e) => e.beat <= x).at(-1)?.bpm ?? p.tempo_bpm;
// four sections of 16 beats; `entries` is the tempo map (base tempo 128)
const song = (...entries) => {
  const p = run(neuesProjekt('x'), ...[2, 3, 4].map(() => ({ befehl: 'abschnitt_neu', zeilen: 64 })));   // the first is there already
  p.tempo_bpm = 128;
  return entries.length ? run(p, { befehl: 'tempo_karte_setzen', eintraege: entries }) : p;
};
const ids = (p) => p.tracker.abschnitte.map((a) => a.id);
const tempi = (p) => p.tracker.abschnitte.map((_, i) => at(p, p.tracker.abschnitte.slice(0, i).reduce((s, a) => s + a.laenge_beats, 0)));

test('delete: what follows the deleted section keeps its tempo', () => {
  const p = song({ beat: 16, bpm: 174 });
  const q = run(p, { befehl: 'abschnitt_loeschen', id: ids(p)[1] });
  assert.deepEqual(tempi(q), [128, 174, 174]);
  assert.equal(pruefeFehler(q), null);
});

test('delete of the last section writes nothing behind the song', () => {
  const p = song({ beat: 48, bpm: 174 });
  const q = run(p, { befehl: 'abschnitt_loeschen', id: ids(p)[3] });
  assert.equal('tempo_karte' in q, false);
});

test('move: both sections and what follows keep their tempo', () => {
  const p = song({ beat: 16, bpm: 174 });
  const q = run(p, { befehl: 'abschnitt_verschieben', id: ids(p)[1], richtung: -1 });
  assert.deepEqual(tempi(q), [174, 128, 174, 174]);
  assert.equal(pruefeFehler(q), null);
});

test('shorten: what follows keeps its tempo', () => {
  const p = song({ beat: 24, bpm: 174 });
  const q = run(p, { befehl: 'abschnitt_laenge', id: ids(p)[1], zeilen: 16 });
  assert.equal(at(q, 20), 174, 'the next section starts here');
  assert.equal(at(q, 16), 128);
});

test('duplicate: the copy plays the tempi of its section, what follows stays', () => {
  const p = song({ beat: 24, bpm: 174 });
  const q = run(p, { befehl: 'abschnitt_duplizieren', id: ids(p)[1], als: 'kopie' });
  assert.deepEqual([at(q, 16), at(q, 24), at(q, 32), at(q, 40), at(q, 48)], [128, 174, 128, 174, 174]);
  assert.equal(pruefeFehler(q), null);
});

test('no map: no map is written', () => {
  const p = song();
  for (const b of [{ befehl: 'abschnitt_loeschen', id: ids(p)[1] }, { befehl: 'abschnitt_verschieben', id: ids(p)[1], richtung: 1 },
    { befehl: 'abschnitt_duplizieren', id: ids(p)[1], als: 'kopie' }, { befehl: 'abschnitt_laenge', id: ids(p)[1], zeilen: 16 }]) {
    assert.equal('tempo_karte' in run(p, b), false, b.befehl);
  }
});

test('a ramp leaves no room for a step: the command still runs', () => {
  const p = song({ beat: 8, bpm: 174, rampe_beats: 16 });
  const q = run(p, { befehl: 'abschnitt_verschieben', id: ids(p)[2], richtung: 1 });
  assert.equal(pruefeFehler(q), null);
});
