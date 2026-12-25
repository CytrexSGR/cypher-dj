// Stems take over what the source track does to the sound: sends and the fader, pan, mute and send lanes. What cannot be split (inserts, modulators)
// is named.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt, pruefeFehler, MAX_GRUPPEN } from '../project/model.ts';
import { stemsPlan, baueStemsProjekt, STEMS } from '../project/stems.ts';
import { stemsEndeMeldung } from '../public/production/stems.js';

const SHA = 'c'.repeat(64);
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const dat = () => Object.fromEntries(STEMS.map((s) => [s, { sha256: 'e'.repeat(64), pfad: `/p/${s}.wav` }]));
const projekt = () => lauf(neuesProjekt('T'), { befehl: 'spur_neu', art: 'audio', name: 'Loop' },
  { befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 0, laenge_beats: 16, sha256: SHA, name: 'Groove' });
const stems = (p) => baueStemsProjekt(p, stemsPlan(p, { clip_id: p.spuren[0].clips[0].id }), dat(), 'andreas');

test('stem tracks get the sends and the fader, pan, mute and send lanes of the source', () => {
  let p = lauf(projekt(), { befehl: 'return_neu', name: 'Verb' });
  const ret = p.returns[0].id;
  p = lauf(p, { befehl: 'send_setzen', strang_id: 's1', return_id: ret, db: -9 },
    { befehl: 'auto_neu', spur_id: 's1', ziel: 'fader', punkte: [{ beat: 0, wert: -12 }] },
    { befehl: 'auto_neu', spur_id: 's1', ziel: 'pan', punkte: [{ beat: 0, wert: -0.5 }, { beat: 8, wert: 0.5 }] },
    { befehl: 'auto_neu', spur_id: 's1', ziel: `send.${ret}`, punkte: [{ beat: 0, wert: -20 }, { beat: 16, wert: 0 }] });
  p = lauf(p, { befehl: 'auto_aendern', lane_id: p.spuren[0].automation[0].id, gesperrt: true });
  const r = stems(p);
  assert.equal(pruefeFehler(r.projekt), null);
  const q = r.projekt.spuren[0];
  const sicht = (s) => (s.automation ?? []).map((l) => ({ ziel: l.ziel, punkte: l.punkte, gesperrt: l.gesperrt }));
  for (const id of r.spuren) {
    const s = r.projekt.spuren.find((x) => x.id === id);
    assert.deepEqual(s.sends, q.sends);
    assert.deepEqual(sicht(s), sicht(q));
  }
  assert.equal(r.hinweis, undefined);
});

test('inserts and modulators stay on the source: the answer names them and the page shows the sentence', () => {
  const p = lauf(projekt(), { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq' },
    { befehl: 'mod_neu', art: 'lfo', ziele: [{ strang_id: 's1', ziel: 'fader', tiefe: -6 }] });
  const r = stems(p);
  assert.equal(r.hinweis, 'stems_ohne_kette');
  assert.match(r.hinweisText, /insert.*modulator/);
  assert.match(stemsEndeMeldung({ zustand: 'fertig', hinweis: r.hinweis, hinweis_text: r.hinweisText }).text, /insert.*modulator/);
});

test('no free group as well: both things are said', () => {
  let p = lauf(projekt(), { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq' });
  p = lauf(p, ...Array.from({ length: MAX_GRUPPEN }, (_, i) => ({ befehl: 'gruppenspur_neu', name: `G${i}` })));
  const r = stems(p);
  assert.equal(r.hinweis, 'stems_ohne_gruppe');
  const text = stemsEndeMeldung({ zustand: 'fertig', hinweis: r.hinweis, hinweis_text: r.hinweisText }).text;
  assert.match(text, /no free group/);
  assert.match(text, /insert/);
});
