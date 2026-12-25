// Placing a module keeps the note ids of its clips (linked patterns share them), so the note counter of the project has to stand behind them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeFehler } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { speichereModul, liesModul, setzeModulEin } from '../project/module_storage.ts';
import { kopie, tmpOrdner } from './support/project.mjs';

const GERAET = { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} };
const lauf = (p, ...b) => fuehreListeAus(kopie(p), b).projekt;

test('inserting a module raises the note counter: a note can be added to its linked pattern', (t) => {
  const p = lauf(neuesProjekt('n'), { befehl: 'spur_neu', art: 'instrument', name: 'K', geraet: GERAET },
    { befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: 0, laenge_beats: 16, noten: [0, 1, 2, 3].map((b) => ({ beat: b, laenge: 0.5, ton: 60, vel: 90 })) },
    { befehl: 'abschnitt_duplizieren', id: 'a1', als: 'verknuepft' }, { befehl: 'gruppenspur_neu', name: 'G', mitglieder: ['s1'] });
  const basis = tmpOrdner(t);
  const j = liesModul(speichereModul(p, p.gruppen[0].id, { basis }).id, basis);
  const q = setzeModulEin(neuesProjekt('z'), j, { modulOrdner: tmpOrdner(t), audioZiel: tmpOrdner(t), quelle: 'andreas' }).projekt;
  const r = lauf(q, { befehl: 'noten_neu', clip_id: q.spuren[0].clips[0].id, noten: [{ beat: 8, laenge: 1, ton: 62, vel: 90 }] });
  assert.equal(new Set(r.spuren[0].clips[0].noten.map((n) => n.id)).size, 5);
  assert.equal(pruefeFehler(r), null);
});
