// The project command behind the sounds of a TAKT-16: maschine_klang swaps the graph of one track and nothing else; the model takes the sample
// graphs `tk-<cut>` on a takt16; maschine_neu can start a machine on sixteen sample graphs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pruefeProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { TAKT_KICK_PARAMETER } from '../project/model_types.ts';
import { livePlayer } from './support/project.mjs';

const live = () => livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]);
const lauf = (p, ...befehle) => fuehreListeAus(p, befehle).projekt;
const spuren = (p) => { const g = p.gruppen.find((x) => x.maschine); return p.spuren.filter((s) => s.ausgang?.id === g.id); };
const takt = () => lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'takt16' });

test('maschine_klang changes the graph of one track, keeps the rest and drops only the untouched placeholder kick knobs', () => {
  let p = takt();
  const [a] = spuren(p);
  p = lauf(p, { befehl: 'maschine_klang', spur_id: a.id, graph: 'tk-kick-12345678' });
  const s = spuren(p)[0];
  assert.equal(s.geraet.graph, 'tk-kick-12345678');
  assert.deepEqual(s.geraet.parameter, {});
  assert.deepEqual(s.mzellen, a.mzellen);
  assert.equal(spuren(p)[1].geraet.graph, 'takt-stimme');
  assert.doesNotThrow(() => pruefeProjekt(p));
  p = lauf(p, { befehl: 'maschine_klang', spur_id: a.id, graph: 'takt-stimme' });
  assert.equal(spuren(p)[0].geraet.graph, 'takt-stimme', 'back to the placeholder');
  assert.notDeepEqual(spuren(p)[0].geraet.parameter, { ...TAKT_KICK_PARAMETER });
});

test('maschine_klang refuses a graph that is no TAKT sound, a track that is no TAKT voice and a track outside a machine', () => {
  const p = takt();
  const [a] = spuren(p);
  const grund = (b) => { try { lauf(p, b); } catch (e) { return e.grund; } return 'ok'; };
  assert.equal(grund({ befehl: 'maschine_klang', spur_id: a.id, graph: 'drums-909' }), 'argument_ungueltig');
  assert.equal(grund({ befehl: 'maschine_klang', spur_id: a.id }), 'argument_ungueltig');
  const q = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'frei', spuren: ['bk:drums-909'] });
  assert.throws(() => lauf(q, { befehl: 'maschine_klang', spur_id: spuren(q)[0].id, graph: 'tk-x-12345678' }), (e) => e.grund === 'argument_ungueltig');
  const r = lauf(q, { befehl: 'spur_neu', art: 'instrument', name: 'Solo', geraet: { art: 'intern', name: 'bk', graph: 'takt-stimme' } });
  assert.throws(() => lauf(r, { befehl: 'maschine_klang', spur_id: r.spuren.at(-1).id, graph: 'tk-x-12345678' }), (e) => e.grund === 'maschine_fehlt');
});

test('maschine_neu takes sixteen sample graphs for a takt16 and refuses anything else', () => {
  const graphen = Array.from({ length: 16 }, (_, i) => `tk-s${i}-12345678`);
  const p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'takt16', klaenge: graphen });
  assert.deepEqual(spuren(p).map((s) => s.geraet.graph), graphen);
  assert.ok(spuren(p).every((s) => Object.keys(s.geraet.parameter ?? {}).length === 0));
  for (const b of [{ typ: 'takt16', klaenge: graphen.slice(0, 15) }, { typ: 'takt16', klaenge: graphen.map(() => 'synth-poly') }, { typ: 'rb338', klaenge: graphen }]) {
    assert.throws(() => lauf(live(), { befehl: 'maschine_neu', platz: 1, ...b }), (e) => e.grund === 'argument_ungueltig', JSON.stringify(b.typ));
  }
});
