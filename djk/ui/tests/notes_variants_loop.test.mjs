// Note proposals on looped clips: the project loop range is folded by the clip loop, so a later pass of the loop counts too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { notenVarianten, aktiveNotenZahl } from '../project/notes_variants.ts';
import { kopie } from './support/project.mjs';

const GERAET = { art: 'intern', name: 'bk', graph: 'fm-bass', parameter: {} };
const N = (beat, ton = 57, laenge = 0.5) => ({ beat, laenge, ton, vel: 100 });
const lauf = (p, ...b) => fuehreListeAus(kopie(p), b).projekt;
function projekt(noten, loopBeats, von, bis) {
  let p = lauf(neuesProjekt('x'), { befehl: 'spur_neu', art: 'instrument', name: 'Bass', geraet: GERAET },
    { befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: 0, laenge_beats: 128, noten });
  p = lauf(p, { befehl: 'clip_aendern', clip_id: p.spuren[0].clips[0].id, loop_beats: loopBeats });
  return lauf(p, { befehl: 'loop_setzen', an: true, von_beat: von, bis_beat: bis });
}
const zahl = (p) => aktiveNotenZahl(p, p.spuren[0]);

test('a loop range behind the first pass of a looped clip still finds the notes', () => {
  const p = projekt([N(0), N(1), N(2.5)], 4, 16, 32);
  assert.equal(zahl(p), 3);
  assert.ok(notenVarianten(p, p.spuren[0], { arten: ['legato'] }).length > 0);
});

test('a range longer than the rest of one pass covers the whole loop; a range inside a later pass takes just that part', () => {
  const noten = [N(1), N(5), N(9), N(13)];
  assert.equal(zahl(projekt(noten, 16, 8, 24)), 4, 'the pass wraps: 8..16 and 0..8 sound');
  assert.equal(zahl(projekt(noten, 16, 20, 24)), 1, 'beats 4..8 of the loop');
});

test('a linked pattern is taken from its first member inside the range, not dropped with the one outside it', () => {
  let p = lauf(neuesProjekt('x'), { befehl: 'spur_neu', art: 'instrument', name: 'Bass', geraet: GERAET },
    { befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: 0, laenge_beats: 16, noten: [N(0), N(1)] },
    { befehl: 'abschnitt_duplizieren', id: 'a1', als: 'verknuepft' });
  p = lauf(p, { befehl: 'loop_setzen', an: true, von_beat: 16, bis_beat: 32 });
  assert.equal(zahl(p), 2);
});

test('a later pass of a looped clip reads the harmony where the loop range lies, not at the first pass', () => {
  let p = projekt([N(0), N(4), N(8), N(12)], 16, 64, 80);
  p = lauf(p, { befehl: 'harmonie_setzen', eintraege: [{ beat: 0, grundton: 0, skala: 'major' }, { beat: 64, grundton: 6, skala: 'major' }] });
  const [antwort] = notenVarianten(p, p.spuren[0], { arten: ['antwort'] });
  assert.deepEqual(antwort.befehle[0].noten.map((n) => n.ton), [54]);
});
