// Groovebox plan 2 task 9: copy and clear commands of patterns (pure). A copied cell has fresh ids, a clear keeps the cell.
import test from 'node:test';
import assert from 'node:assert/strict';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { musterBefehle } from '../project/machine_pattern.ts';

const live = () => { const p = neuesProjekt('x'); p.live = true; p.plaetze = [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]; return p; };
const spuren = (p) => { const g = p.gruppen.find((x) => x.maschine); return p.spuren.filter((s) => s.ausgang?.id === g.id); };
const Z = (extra = {}) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 8, tempo_faktor: 2, swing: 60, regler: { cutoff: 0.4 },
  noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }, { beat: 1, laenge: 0.5, ton: 38, vel: 127 }],
  zeilen: { 36: { euklid: { p1: 3, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or' } } }, ...extra });
function aufbau(t) {
  maschinenGraphen(t);
  let p = fuehreListeAus(live(), [{ befehl: 'maschine_neu', platz: 1, typ: 'rb338' }]).projekt;
  const s = spuren(p);
  p = fuehreListeAus(p, [{ befehl: 'maschine_zelle_setzen', spur_id: s[0].id, slot: 2, zelle: Z() },
    { befehl: 'maschine_zelle_setzen', spur_id: s[1].id, slot: 2, zelle: Z({ name: 'B', laenge_beats: 4, noten: [] }) },
    { befehl: 'maschine_zelle_setzen', spur_id: s[1].id, slot: 5, zelle: Z() }]).projekt;
  return p;
}
const refused = (f) => { try { f(); } catch (e) { assert.ok(e instanceof BefehlFehler, String(e)); return e; } return assert.fail('not refused'); };

test('copy a unit cell gets fresh ids', (t) => {
  const p = aufbau(t);
  const b = musterBefehle(p, 1, { aktion: 'kopieren', muster: 2, nach: 7, spur: 1 });
  assert.equal(b.length, 1);
  const z = b[0].zelle;
  assert.deepEqual([b[0].befehl, b[0].spur_id, b[0].slot, z.name, z.farbe, 'id' in z], ['maschine_zelle_setzen', spuren(p)[0].id, 7, 'P7', 6, false]);
  assert.ok(z.noten.length === 2 && z.noten.every((n) => !('id' in n)));
  assert.deepEqual([z.laenge_beats, z.tempo_faktor, z.swing, z.regler], [8, 2, 60, { cutoff: 0.4 }]);
  assert.deepEqual(z.zeilen, spuren(p)[0].mzellen[1].zeilen);
  const q = fuehreListeAus(p, b).projekt;
  const neu = spuren(q)[0].mzellen[6], alt = spuren(q)[0].mzellen[1];
  assert.notEqual(neu.id, alt.id);
  assert.ok(neu.noten.every((n) => !alt.noten.some((a) => a.id === n.id)), 'every note id is fresh');
  const nach = musterBefehle(p, 1, { aktion: 'kopieren', muster: 2, nach: 3, spur: 1, nach_spur: 2 });
  assert.equal(nach[0].spur_id, spuren(p)[1].id);
});

test('copy a row copies every track, an empty source empties the target', (t) => {
  const p = aufbau(t);
  const b = musterBefehle(p, 1, { aktion: 'kopieren', muster: 2, nach: 5 });
  assert.deepEqual(b.map((x) => [x.spur_id, x.slot, x.zelle === null]), [[spuren(p)[0].id, 5, false], [spuren(p)[1].id, 5, false]]);
  const leer = musterBefehle(p, 1, { aktion: 'kopieren', muster: 3, nach: 5 });
  assert.deepEqual(leer.map((x) => [x.spur_id, x.zelle]), [[spuren(p)[1].id, null]], 'unit 1 slot 5 is empty already: no command');
  const q = fuehreListeAus(p, leer).projekt;
  assert.equal(spuren(q)[1].mzellen[4], null);
});

test('copy needs nach, and source = target is no change', (t) => {
  const p = aufbau(t);
  assert.equal(refused(() => musterBefehle(p, 1, { aktion: 'kopieren', muster: 2 })).grund, 'argument_ungueltig');
  assert.deepEqual(musterBefehle(p, 1, { aktion: 'kopieren', muster: 2, nach: 2 }), []);
  assert.deepEqual(musterBefehle(p, 1, { aktion: 'kopieren', muster: 2, nach: 2, spur: 1 }), []);
});

test('clear keeps length, kit and swing', (t) => {
  const p = aufbau(t);
  spuren(p)[0].mzellen[1].huellkurven = [{ ziel: 'geraet.k1', punkte: [{ beat: 0, wert: 0.5 }] }];   // a takt16 lock lane (not writable on an rb338)
  const b = musterBefehle(p, 1, { aktion: 'leeren', muster: 2, spur: 1 });
  assert.equal(b.length, 1);
  const z = b[0].zelle, alt = spuren(p)[0].mzellen[1];
  assert.deepEqual([z.id, z.name, z.laenge_beats, z.tempo_faktor, z.swing, z.regler, z.noten], [alt.id, 'A01', 8, 2, 60, { cutoff: 0.4 }, []]);
  assert.ok(!('huellkurven' in z) && !('zeilen' in z));
  assert.equal(musterBefehle(p, 1, { aktion: 'leeren', muster: 2 }).length, 2, 'a row clears every filled cell');
  delete spuren(p)[0].mzellen[1].huellkurven;
  assert.deepEqual(spuren(fuehreListeAus(p, musterBefehle(p, 1, { aktion: 'leeren', muster: 2, spur: 1 })).projekt)[0].mzellen[1].noten, []);
});

test('clear on an empty slot gives no command', (t) => {
  const p = aufbau(t);
  assert.deepEqual(musterBefehle(p, 1, { aktion: 'leeren', muster: 9, spur: 1 }), []);
  assert.deepEqual(musterBefehle(p, 1, { aktion: 'leeren', muster: 9 }), []);
});

test('unit 3 on an rb338 is refused', (t) => {
  const p = aufbau(t);
  for (const a of [{ aktion: 'leeren', muster: 2, spur: 3 }, { aktion: 'kopieren', muster: 2, nach: 3, spur: 3 },
    { aktion: 'kopieren', muster: 2, nach: 3, spur: 1, nach_spur: 3 }]) {
    assert.equal(refused(() => musterBefehle(p, 1, a)).grund, 'argument_ungueltig', JSON.stringify(a));
  }
  assert.equal(refused(() => musterBefehle(p, 1, { aktion: 'leeren', muster: 17 })).grund, 'argument_ungueltig');
  assert.equal(refused(() => musterBefehle(p, 2, { aktion: 'leeren', muster: 1 })).grund, 'maschine_fehlt');
});
