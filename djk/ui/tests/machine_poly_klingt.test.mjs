// A note on a polyphonic instrument (a graph with several voices that is no drum kit) rings for its own length on a machine track: a held chord
// stays under the notes that start later, and only the same pitch ends it. Mono instruments, drum kits, TAKT tracks, RB-338 and bass voices keep
// the old rule (a hit is cut at the next start of the track).
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { livePlayer } from './support/project.mjs';
import { fuehreListeAus } from '../project/commands.ts';
import { maschinenStroeme } from '../project/playback.ts';
import { fensterNoten, ketteZuAbschnitten } from '../project/machine_arrangement.ts';
import { klingtAus } from '../graphs.ts';

const ALLE = new Set(Array.from({ length: 64 }, (_, i) => i));
const GRAPHEN = ['synth-poly', 'synth-mono', 'drums-909', 'takt-stimme'];
function ordner(t) {
  const bk = maschinenGraphen(t);
  for (const g of GRAPHEN) fs.copyFileSync(new URL(`../../instruments/modular_dsp/demos/${g}.json`, import.meta.url), path.join(bk, `${g}.json`));
  return bk;
}
const note = (beat, laenge, ton) => ({ beat, laenge, ton, vel: 100 });
// a chord held for two beats, a single note in the middle of it, then the lowest chord note again
const NOTEN = [note(0, 2, 60), note(0, 2, 64), note(0, 2, 67), note(0.5, 0.25, 72), note(1, 0.25, 60)];
const zelle = () => ({ name: 'P1', farbe: 0, art: 'midi', laenge_beats: 4, noten: structuredClone(NOTEN) });

function box() {
  let p = livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }], 'live');
  p = fuehreListeAus(p, [{ befehl: 'maschine_neu', platz: 1, typ: 'frei', spuren: ['bk:synth-poly', 'bk:synth-mono', 'bk:drums-909', 'bk:takt-stimme'] }]).projekt;
  const g = p.gruppen.find((x) => x.maschine);
  const spuren = () => p.spuren.filter((s) => s.ausgang?.id === g.id);
  for (const s of spuren()) p = fuehreListeAus(p, [{ befehl: 'maschine_zelle_setzen', spur_id: s.id, slot: 1, zelle: zelle() }]).projekt;
  return { p, g: p.gruppen.find((x) => x.maschine), spuren: spuren() };
}
/** [beat, ton] of every note-off of a pass */
const aus = (strom) => strom.einlauf.n.filter((e) => e[3] !== 1).map((e) => [e[0], e[1]]);

test('a graph with several voices that is no drum kit rings, every other graph does not', (t) => {
  ordner(t);
  assert.equal(klingtAus('synth-poly'), true);
  assert.equal(klingtAus('synth-mono'), false);
  assert.equal(klingtAus('drums-909'), false, 'a drum kit has many voices and stays a drum kit');
  assert.equal(klingtAus('takt-stimme'), false);
  assert.equal(klingtAus('gibt-es-nicht'), false, 'an unknown graph keeps the old rule');
});

test('playback: the held chord of the poly track lasts its own length, the same pitch ends it; the other tracks are cut as before', (t) => {
  ordner(t);
  const { p, g, spuren } = box();
  const s = maschinenStroeme(p, g, () => ALLE);
  const [poly, mono, drums, takt] = spuren.map((x) => s.get(x.id)[0]);
  assert.deepEqual(aus(poly), [[0.75, 72], [1, 60], [1.25, 60], [2, 64], [2, 67]]);
  // the old rule: every hit ends where the next start is
  for (const m of [mono, drums, takt]) assert.deepEqual(aus(m), [[0.5, 60], [0.5, 64], [0.5, 67], [0.75, 72], [1.25, 60]]);
  assert.deepEqual(mono, drums);
  assert.deepEqual(mono, takt);
});

test('+MACHINE (arrangement): the same lengths as live', (t) => {
  ordner(t);
  const { p, g, spuren } = box();
  const tracks = p.spuren.filter((x) => x.ausgang?.id === g.id);
  const fen = fensterNoten(g.maschine, tracks, ketteZuAbschnitten(g.maschine, tracks, [1]), { rastend: () => ALLE });
  const laengen = (i) => fen[i].fenster[0].noten.map((n) => [n.beat, n.ton, n.laenge]);
  assert.deepEqual(laengen(0), [[0, 60, 1], [0, 64, 2], [0, 67, 2], [0.5, 72, 0.25], [1, 60, 0.25]]);
  assert.deepEqual(laengen(1), [[0, 60, 0.5], [0, 64, 0.5], [0, 67, 0.5], [0.5, 72, 0.25], [1, 60, 0.25]]);
  assert.equal(spuren.length, 4);
});
