// The rows a controller knob drives for an effect stage in front (areas/controller/vorn_lines.ts): pure, the project and the panel loader are passed in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { zeilenVonZiel, liveMasterZeilen, spurStreifenZeilen } from '../areas/controller/vorn_lines.ts';

const stufe = (id, art, slot, extra = {}) => ({ id, art, slot, an: true, werte: {}, ...extra });
const projekt = (inserts, extra = {}) => ({ spuren: [{ id: 's1', nr: 1, name: 'Lead', art: 'instrument', inserts, ...extra }], gruppen: [], returns: [] });
const keinPanel = () => null;

test('compressor: the continuous fields in table order, none of the switches, at most 8, named kind and strip', () => {
  const r = zeilenVonZiel(projekt([stufe('i1', 'komp', 3)]), 'ins:i1', keinPanel);
  assert.equal(r.zeilen[0], 'ins/komp/3/schwelle');
  assert.ok(r.zeilen.length <= 8 && r.zeilen.length >= 6);
  for (const z of r.zeilen) assert.match(z, /^ins\/komp\/3\/[a-z]+$/);
  for (const nein of ['an', 'sc', 'glue', 'auto']) assert.ok(!r.zeilen.includes(`ins/komp/3/${nein}`), nein);
  assert.deepEqual([r.ziel, r.basis, r.schluessel], ['ins:i1', 'ins/komp/3/', 'stufe:komp']);
  assert.equal(r.name, 'Compressor · Lead');
});

test('compressor: a field the rack of the strip maps or a lane drives is left out', () => {
  const leer = { ziel: [] };
  const rack = { slot: 1, werte: [0, 0, 0, 0], makros: [{ ziel: [{ insert: 'i1', param: 'ratio', von: 1, bis: 8 }] }, leer, leer, leer] };
  const a = zeilenVonZiel(projekt([stufe('i1', 'komp', 3)], { rack }), 'ins:i1', keinPanel);
  assert.ok(!a.zeilen.includes('ins/komp/3/ratio'));
  assert.ok(a.zeilen.includes('ins/komp/3/schwelle'));
  const b = zeilenVonZiel(projekt([stufe('i1', 'komp', 3)], { automation: [{ ziel: 'insert.i1.knie', punkte: [] }] }), 'ins:i1', keinPanel);
  assert.ok(!b.zeilen.includes('ins/komp/3/knie'));
  const c = zeilenVonZiel(projekt([stufe('i1', 'komp', 3)], { automation: [{ ziel: 'insert.i2.knie', punkte: [] }] }), 'ins:i1', keinPanel);
  assert.ok(c.zeilen.includes('ins/komp/3/knie'), 'a lane on another stage does not count');
});

test('EQ: the band gains first', () => {
  const r = zeilenVonZiel(projekt([stufe('e1', 'eq', 4)]), 'ins:e1', keinPanel);
  assert.equal(r.zeilen[0], 'ins/eq/4/b1/gain');
  assert.equal(r.zeilen.length, 8);
  assert.equal(r.zeilen[7], 'ins/eq/4/b8/gain');
  assert.equal(r.schluessel, 'stufe:eq');
});

test('Baukasten stage: the front list of the panel in its order, else the knob controls in section order, else k1..k8', () => {
  const p = projekt([stufe('b1', 'bk', 2, { graph: 'fx-x' })]);
  const knopf = (n) => ({ type: 'knob', bind: { param: `k${n}` } });
  const mitFront = { front: ['k5', 'k2'], sections: [{ id: 'a', controls: [knopf(2), knopf(5)] }] };
  assert.deepEqual(zeilenVonZiel(p, 'ins:b1', () => mitFront).zeilen, ['ins/bk/2/k5', 'ins/bk/2/k2']);
  const ohneFront = { sections: [{ id: 'a', controls: [knopf(7), { type: 'switch', bind: { param: 'k9' } }, knopf(3)] }, { id: 'b', controls: [knopf(1)] }] };
  const r = zeilenVonZiel(p, 'ins:b1', () => ohneFront);
  assert.deepEqual(r.zeilen, ['ins/bk/2/k7', 'ins/bk/2/k3', 'ins/bk/2/k1']);
  assert.deepEqual([r.basis, r.schluessel, r.name], ['ins/bk/2/k', 'fx-x', 'fx-x · Lead']);
  assert.deepEqual(zeilenVonZiel(p, 'ins:b1', keinPanel).zeilen, Array.from({ length: 8 }, (_, i) => `ins/bk/2/k${i + 1}`));
});

test('unknown stage: ziel_weg; host stage and a kind not handled yet: keine_zeilen', () => {
  const p = projekt([stufe('h1', 'host', 1)]);
  assert.deepEqual(zeilenVonZiel(p, 'ins:nope', keinPanel), { grund: 'ziel_weg' });
  assert.deepEqual(zeilenVonZiel(null, 'ins:h1', keinPanel), { grund: 'ziel_weg' });
  assert.deepEqual(zeilenVonZiel(p, 'ins:h1', keinPanel), { grund: 'keine_zeilen' });
  assert.deepEqual(zeilenVonZiel(p, 'fx:3', keinPanel), { grund: 'keine_zeilen' });
});

// ---- stage 3 task 8: group, return and master cards ----
const streifen = (extra = {}) => ({
  spuren: [], master: { fader_db: 0 },
  gruppen: [{ id: 'g1', nr: 2, name: 'Drums' }],
  returns: [{ id: 'r2', nr: 2, name: 'Delay', hall: { an: false }, inserts: [{ id: 'b9', art: 'bk', slot: 5, an: true, werte: {}, graph: 'fx-x' }] },
    { id: 'r1', nr: 1, name: 'Rev A', hall: { an: true } }],
  ...extra,
});

test('return with Hall: the four Hall front values then its level; name, prefix and key', () => {
  const r = zeilenVonZiel(streifen(), 'ret:r1', keinPanel);
  assert.deepEqual(r.zeilen, ['ret/1/hall/groesse', 'ret/1/hall/decay', 'ret/1/hall/highcut', 'ret/1/hall/pre', 'ret/1/fader']);
  assert.deepEqual([r.ziel, r.name, r.basis, r.schluessel], ['ret:r1', 'Return Rev A', 'ret/1/', 'strip:ret:hall']);
});

test('return without Hall: the first four front knobs of its Baukasten stage then its level; none without a stage', () => {
  const knopf = (n) => ({ type: 'knob', bind: { param: `k${n}` } });
  const panel = { front: ['k6', 'k2', 'k3', 'k4', 'k5'], sections: [{ id: 'a', controls: [2, 3, 4, 5, 6].map(knopf) }] };
  assert.deepEqual(zeilenVonZiel(streifen(), 'ret:r2', () => panel).zeilen, ['ins/bk/5/k6', 'ins/bk/5/k2', 'ins/bk/5/k3', 'ins/bk/5/k4', 'ret/2/fader']);
  const leer = streifen(); leer.returns[0].inserts = [];
  assert.deepEqual(zeilenVonZiel(leer, 'ret:r2', keinPanel).zeilen, ['ret/2/fader']);
});

test('group: a send per return in card order, then the fader', () => {
  const r = zeilenVonZiel(streifen(), 'grp:g1', keinPanel);
  assert.deepEqual(r.zeilen, ['grp/2/send/1', 'grp/2/send/2', 'grp/2/fader']);
  assert.deepEqual([r.name, r.basis, r.schluessel], ['Group Drums', 'grp/2/', 'strip:grp:3']);
  const acht = streifen({ returns: Array.from({ length: 8 }, (_, i) => ({ id: `q${i}`, nr: i + 1, name: 'x', hall: { an: true } })) });
  const z = zeilenVonZiel(acht, 'grp:g1', keinPanel).zeilen;
  assert.equal(z.length, 8);
  assert.equal(z[7], 'grp/2/fader', 'the level always stays on the last knob');
});

test('master: the front of its first Baukasten stage (4) then pm/fader; without a stage only the level', () => {
  const m = streifen(); m.master.inserts = [{ id: 'b1', art: 'bk', slot: 1, an: true, werte: {}, graph: 'fx-x' }];
  const r = zeilenVonZiel(m, 'master', keinPanel);
  assert.deepEqual(r.zeilen, ['ins/bk/1/k1', 'ins/bk/1/k2', 'ins/bk/1/k3', 'ins/bk/1/k4', 'pm/fader']);
  assert.deepEqual([r.name, r.basis, r.schluessel], ['Master', 'pm/', 'strip:master:fx-x:4']);
  assert.deepEqual(zeilenVonZiel(streifen(), 'master', keinPanel).zeilen, ['pm/fader']);
});

test('strip targets that are gone: ziel_weg', () => {
  assert.deepEqual(zeilenVonZiel(streifen(), 'grp:nope', keinPanel), { grund: 'ziel_weg' });
  assert.deepEqual(zeilenVonZiel(streifen(), 'ret:nope', keinPanel), { grund: 'ziel_weg' });
  assert.deepEqual(zeilenVonZiel(null, 'master', keinPanel), { grund: 'ziel_weg' });
});

// ---- stage 3 task 14: the full row list of a kind, so knob n = row n of any stage of that kind ----
test('full rows: a compressor lists every continuous field in table order whatever is mapped or automated; `frei` drops those', () => {
  const leer = { ziel: [] };
  const rack = { slot: 1, werte: [0, 0, 0, 0], makros: [{ ziel: [{ insert: 'i1', param: 'ratio', von: 1, bis: 8 }] }, leer, leer, leer] };
  const r = zeilenVonZiel(projekt([stufe('i1', 'komp', 3)], { rack, automation: [{ ziel: 'insert.i1.knie', punkte: [] }] }), 'ins:i1', keinPanel);
  assert.deepEqual(r.alle, ['schwelle', 'ratio', 'knie', 'attack', 'release', 'makeup', 'mix', 'schp'].map((f) => `ins/komp/3/${f}`));
  assert.ok(!r.frei.includes('ins/komp/3/ratio') && !r.frei.includes('ins/komp/3/knie') && r.frei.includes('ins/komp/3/makeup'));
  assert.ok(r.zeilen.every((z) => r.frei.includes(z)));
  const b = zeilenVonZiel(projekt([stufe('i2', 'komp', 5)]), 'ins:i2', keinPanel);
  assert.deepEqual(b.alle.map((z) => z.replace('/5/', '/3/')), r.alle, 'the same order on another slot');
});

test('full rows: a Baukasten stage lists k1..k64, a strip lists what its card lists', () => {
  const b = zeilenVonZiel(projekt([stufe('b1', 'bk', 2, { graph: 'fx-x' })]), 'ins:b1', keinPanel);
  assert.equal(b.alle.length, 64);
  assert.deepEqual([b.alle[0], b.alle[63]], ['ins/bk/2/k1', 'ins/bk/2/k64']);
  assert.deepEqual(b.frei, b.alle);
  const p = { ...projekt([]), master: {}, gruppen: [{ id: 'g1', nr: 2, name: 'Drums' }], returns: [{ id: 'r1', nr: 1, name: 'Rev A', hall: { an: true } }] };
  const g = zeilenVonZiel(p, 'grp:g1', keinPanel);
  assert.deepEqual([g.alle, g.frei], [g.zeilen, g.zeilen]);
});

test('strip keys carry what shapes the row list, so knob n is the same row under one key', () => {
  const knopf = (n) => ({ type: 'knob', bind: { param: `k${n}` } });
  const panel = { sections: [{ id: 'a', controls: [1, 2, 3, 4, 5].map(knopf) }] };
  const hall = zeilenVonZiel(streifen(), 'ret:r1', keinPanel), bk = zeilenVonZiel(streifen(), 'ret:r2', () => panel);
  assert.notEqual(hall.schluessel, bk.schluessel, 'a Hall return and a Baukasten return are different kinds');
  const leer = streifen(); leer.returns[0].inserts = [];
  assert.notEqual(zeilenVonZiel(leer, 'ret:r2', keinPanel).schluessel, bk.schluessel, 'no stage: fewer rows, another key');
  const eins = streifen({ returns: [{ id: 'r1', nr: 1, name: 'A', hall: { an: true } }] });
  assert.notEqual(zeilenVonZiel(eins, 'grp:g1', keinPanel).schluessel, zeilenVonZiel(streifen(), 'grp:g1', keinPanel).schluessel, 'a new return changes the group list');
  assert.notEqual(liveMasterZeilen(null, keinPanel).schluessel, liveMasterZeilen('fx-x', () => panel).schluessel);
  const a = zeilenVonZiel(streifen(), 'ret:r1', keinPanel), b = zeilenVonZiel(streifen({ returns: [...streifen().returns.reverse()] }), 'ret:r1', keinPanel);
  assert.deepEqual([a.schluessel, a.alle.length], [b.schluessel, b.alle.length]);
});

// ---- a project track without instrument pages: its mixer strip (same rule as a group: a send per return, then the level) ----
const mitSpuren = (extra = {}) => streifen({ spuren: [
  { id: 'a1', nr: 21, name: 'Vocals', art: 'audio', clips: [] },
  { id: 'k1', nr: 3, name: 'Kit', art: 'instrument', geraet: { art: 'intern', name: 'kit', kit: 'k' } },
], ...extra });

test('track strip: a send per return in card order, then the fader; named by the track, keyed by its length, rows of Spur.nr', () => {
  const r = spurStreifenZeilen(mitSpuren(), 'a1');
  assert.deepEqual(r.zeilen, ['spur/21/send/1', 'spur/21/send/2', 'spur/21/fader']);
  assert.deepEqual([r.name, r.basis, r.schluessel, r.etikett], ['Track Vocals', 'spur/21/', 'strip:spur:3', 'Track']);
  assert.deepEqual([r.alle, r.frei], [r.zeilen, r.zeilen]);
  assert.deepEqual(spurStreifenZeilen(mitSpuren(), 'k1').zeilen, ['spur/3/send/1', 'spur/3/send/2', 'spur/3/fader'], 'the number of the track, not its place in the list');
});

test('track strip: the same rule as the group strip (rows, order, cap), only the base differs', () => {
  const p = mitSpuren();
  const g = zeilenVonZiel(p, 'grp:g1', keinPanel), t = spurStreifenZeilen(p, 'a1');
  assert.deepEqual(t.zeilen.map((z) => z.replace('spur/21/', 'X/')), g.zeilen.map((z) => z.replace('grp/2/', 'X/')));
  const acht = mitSpuren({ returns: Array.from({ length: 8 }, (_, i) => ({ id: `q${i}`, nr: i + 1, name: 'x', hall: { an: true } })) });
  const z = spurStreifenZeilen(acht, 'a1').zeilen;
  assert.equal(z.length, 8);
  assert.deepEqual([z[0], z[6], z[7]], ['spur/21/send/1', 'spur/21/send/7', 'spur/21/fader'], 'the level stays on the last knob, the eighth send is cut');
  assert.deepEqual(spurStreifenZeilen(mitSpuren({ returns: [] }), 'a1').zeilen, ['spur/21/fader'], 'no return: the level only');
});

// a live project: a return belongs to a module (its top group); the playback refuses a send into another module's return (send_ausser_modul) and leaves out
// the returns of a parked module, so the strip must not offer a knob for either
const liveProjekt = () => ({
  live: true, master: {}, plaetze: [{ gruppe: 'gA' }, { gruppe: 'gB' }, { typ: 'leer' }, { typ: 'leer' }],
  gruppen: [{ id: 'gA', nr: 1, name: 'A' }, { id: 'gB', nr: 2, name: 'B' }, { id: 'gP', nr: 3, name: 'Parked' }, { id: 'gA2', nr: 4, name: 'A sub', ausgang: { id: 'gA' } }],
  returns: [{ id: 'r1', nr: 1, name: 'RevA', gruppe: 'gA', hall: { an: true } }, { id: 'r2', nr: 2, name: 'RevB', gruppe: 'gB', hall: { an: true } },
    { id: 'r3', nr: 3, name: 'Shared', hall: { an: true } }, { id: 'r4', nr: 4, name: 'RevP', gruppe: 'gP', hall: { an: true } }],
  spuren: [{ id: 'a1', nr: 7, name: 'In A', art: 'audio', ausgang: { id: 'gA' } }, { id: 'a2', nr: 8, name: 'In sub', art: 'audio', ausgang: { id: 'gA2' } },
    { id: 'a3', nr: 9, name: 'Loose', art: 'audio' }],
});

test('track strip, live project: sends only into the returns of its own module and the unowned ones, never a parked module or another module', () => {
  const p = liveProjekt();
  assert.deepEqual(spurStreifenZeilen(p, 'a1').zeilen, ['spur/7/send/1', 'spur/7/send/3', 'spur/7/fader'], 'module A: its return and the shared one, not B and not the parked one');
  assert.deepEqual(spurStreifenZeilen(p, 'a2').zeilen, ['spur/8/send/1', 'spur/8/send/3', 'spur/8/fader'], 'a nested group walks up to its top group');
  assert.deepEqual(spurStreifenZeilen(p, 'a3').zeilen, ['spur/9/send/1', 'spur/9/send/2', 'spur/9/send/3', 'spur/9/fader'], 'a track without a group is not checked, only the parked module is left out');
});

test('group strip, live project: the same rule as the track strip', () => {
  const p = liveProjekt();
  assert.deepEqual(zeilenVonZiel(p, 'grp:gA', keinPanel).zeilen, ['grp/1/send/1', 'grp/1/send/3', 'grp/1/fader']);
  assert.deepEqual(zeilenVonZiel(p, 'grp:gA2', keinPanel).zeilen, ['grp/4/send/1', 'grp/4/send/3', 'grp/4/fader']);
  assert.deepEqual(zeilenVonZiel({ ...p, live: false }, 'grp:gA', keinPanel).zeilen, ['grp/1/send/1', 'grp/1/send/2', 'grp/1/send/3', 'grp/1/send/4', 'grp/1/fader'], 'a production project has no modules');
});

test('track strip: no track of that id is ziel_weg', () => {
  assert.deepEqual(spurStreifenZeilen(mitSpuren(), 'nope'), { grund: 'ziel_weg' });
  assert.deepEqual(spurStreifenZeilen(null, 'a1'), { grund: 'ziel_weg' });
});
