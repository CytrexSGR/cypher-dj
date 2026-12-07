// Bug 2026-12-06: the kit pads 0..23 (kick, hi-hat of kit techno) lay below C-0 and could not be typed in the tracker.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { liesBereich, schreibeBereich } from '../project/tracker_text.ts';
import { noteSchreiben } from '../public/tracker/eingabe.js';
import { kopie } from './support/project.mjs';

const lauf = (p, b) => fuehreListeAus(kopie(p), b).projekt;
function bau(geraet, noten = [{ beat: 8, laenge: 0.25, ton: 60, vel: 100 }]) {
  let p = neuesProjekt('x');
  p = lauf(p, [{ befehl: 'spur_neu', art: 'instrument', name: 'T', geraet }]);
  return lauf(p, [{ befehl: 'clip_neu', spur_id: p.spuren[0].id, art: 'midi', start_beat: 0, laenge_beats: 16, noten }]);
}
const KIT = { art: 'intern', name: 'kit', kit: 'techno' };
const BK = { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} };
const ort = (p, zeile = 0) => ({ abschnitt_id: 'a1', spur_id: p.spuren[0].id, zeile, spalte: 0, unterspalte: 'note' });

test('kit track: pads 0..23 can be typed with noteSchreiben', () => {
  const p = bau(KIT);
  for (const ton of [0, 1, 23]) {
    const r = noteSchreiben(p, ort(p), ton, {});
    assert.equal(r.fehler, undefined, `pad ${ton}: ${r.fehler}`);
    assert.equal(fuehreListeAus(kopie(p), r.befehle).projekt.spuren[0].clips[0].noten.some((n) => n.ton === ton), true);
  }
});

test('kit track: text round trip shows pad names and writes them back', () => {
  const p = bau(KIT, [{ beat: 0, laenge: 0.25, ton: 0, vel: 100 }, { beat: 0.25, laenge: 0.25, ton: 9, vel: 100 }, { beat: 8, laenge: 0.25, ton: 60, vel: 100 }]);
  const text = liesBereich(p, { abschnitt_id: 'a1', von: 0, bis: 1 });
  assert.match(text, /00 {2}\| P00 64/);
  assert.match(text, /01 {2}\| P09 64/);
  assert.deepEqual(schreibeBereich(p, text).befehle, []);
  const neu = text.replace('P00 64', 'P05 64');
  const r = schreibeBereich(p, neu);
  assert.equal(fuehreListeAus(kopie(p), r.befehle).projekt.spuren[0].clips[0].noten.some((n) => n.ton === 5), true);
});

test('melodic track keeps the range rule: below C-0 is refused', () => {
  const p = bau(BK);
  assert.match(noteSchreiben(p, ort(p), 5, {}).fehler, /out of range/);
});
