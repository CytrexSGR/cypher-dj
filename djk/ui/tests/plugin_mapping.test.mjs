// ADR 049: the described mapping of a plugin parameter (stage list, integer step, log curve) is opt-in per call (`abbildung: 1`). Everything stored (lanes, modulators,
// learned knobs, agent calls) means positions of the older mapping and never sends the flag; a panel or a controller page sends it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fuehreAus } from '../project/commands.ts';
import { alleInserts } from '../project/model.ts';
import { ReglerWeiterleitung } from '../plugins/controls_weiterleitung.ts';
import { HostVerwaltung } from '../plugins/hostverwaltung.ts';
import { parameterZeilen } from '../plugins/parameter_lines.ts';
import { hostAttrappe, ZEITEN, warteBis } from './support/host_mock.mjs';
import { tmpOrdner } from './support/project.mjs';
import { basisProjekt } from './support/inserts_scenario.mjs';

const PLUGIN = { format: 'vst3', pfad: '/opt/plugins/Fake EQ.vst3', uid: 'ABCDEF0123456789ABCDEF0123456789' };
const ok = (p, b) => fuehreAus(p, b).projekt;
const hand = (pfad, wert) => ['/e/hand', { pfad, wert }];

function szenario(mitHand = true) {
  let p = basisProjekt();
  p = ok(p, { befehl: 'insert_setzen', strang_id: p.spuren[0].id, pos: 0, art: 'host', plugin: PLUGIN });
  const x = alleInserts(p).find((i) => i.insert.art === 'host');
  if (mitHand) p = ok(p, { befehl: 'plugin_regler_setzen', insert_id: x.insert.id, knopf: 3, index: 7 });
  return { p, id: x.insert.id, slot: x.insert.slot };
}
const bau = (p) => {
  const aufrufe = [], gesetzt = [];
  const w = new ReglerWeiterleitung({
    projekt: () => p, param: (id, werte, abb) => { aufrufe.push([id, werte, abb]); return Promise.resolve({ ok: true }); },
    parameter: async () => ({ ok: true, parameter: [{ index: 7, wert: 0.25 }, { index: 9, wert: 0.5, position: 4 / 9 }] }),
    setzeRegler: async (pfad, wert) => { gesetzt.push([pfad, wert]); return true; }, spielt: () => false, log: () => {},
  });
  return { w, aufrufe, gesetzt };
};

test('a knob the hand learned keeps the older mapping, a knob of a page sends the described one', async () => {
  const { p, id, slot } = szenario();
  const t = bau(p);
  t.w.setzeSeitenbelegung(slot, [null, null, 9, 9]);   // the page puts parameter 9 on rows 3 and 4; row 3 is learned (index 7)
  t.w.ereignis(...hand(`plug/${slot}/k3`, 0.5));
  t.w.ereignis(...hand(`plug/${slot}/k4`, 0.6));
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(t.aufrufe, [[id, { 7: 0.5 }, 0], [id, { 9: 0.6 }, 1]]);
});

test('the pickup of a page row shows the position of the described mapping, a learned row the older value', async () => {
  const { p, id, slot } = szenario();
  const t = bau(p);
  t.w.setzeSeitenbelegung(slot, [null, null, 9, 9]);
  await t.w.pickup(id);
  assert.deepEqual(t.gesetzt.sort(), [[`plug/${slot}/k3`, 0.25], [`plug/${slot}/k4`, 4 / 9]]);
});

test('a row whose position differs from its value carries both; a plain row only the value', () => {
  const info = [{ index: 0, name: 'Time' }, { index: 1, name: 'Mix' }, { index: 2, name: 'Div' }];
  const r = parameterZeilen(info, undefined, { 0: 0.5, 1: 0.5, 2: 0.5 }, { 0: 0.5, 1: 0.5, 2: 4 / 9 });
  assert.deepEqual(r.map((q) => [q.wert, q.position]), [[0.5, undefined], [0.5, undefined], [0.5, 4 / 9]]);
  assert.equal(parameterZeilen(info, undefined, { 0: 0.5 }, null)[0].position, undefined);
});

test('HostVerwaltung.param sends the flag only when asked: the default call is the older mapping', async (t) => {
  const d = tmpOrdner(t, 'djk-abb-');
  const pfad = path.join(d, 'Fake EQ.vst3');
  fs.mkdirSync(pfad);
  const A = hostAttrappe({ ordner: path.join(d, 'project') });
  fs.mkdirSync(A.ordner, { recursive: true });
  let p = basisProjekt();
  p = ok(p, { befehl: 'insert_setzen', strang_id: p.spuren[0].id, pos: 0, art: 'host', plugin: { format: 'vst3', pfad, uid: 'ABCDEF0123456789ABCDEF0123456789' } });
  const id = alleInserts(p).find((x) => x.insert.art === 'host').insert.id;
  const verw = new HostVerwaltung({ ...A.abhaengig() }, ZEITEN);
  A.verw = verw;
  t.after(() => verw.halt());
  verw.abgleich(p);
  assert.ok(await warteBis(() => verw.lage()[0]?.status === 'bereit'), JSON.stringify(verw.lage()));
  assert.ok((await verw.param(id, { 0: 0.4 })).ok);
  assert.ok((await verw.param(id, { 1: 0.6 }, 1)).ok);
  const s = A.aufrufe('sock', 'params_setzen').map((z) => [z.werte, z.abbildung]);
  assert.deepEqual(s, [[{ 0: 0.4 }, undefined], [{ 1: 0.6 }, 1]]);
});

test('guard: of the two views of an effect stage only the panel asks for the described mapping (source check, the popover needs a browser)', async () => {
  const fs = await import('node:fs');
  const q = fs.readFileSync(new URL('../public/production/insert_popover.js', import.meta.url), 'utf8');
  const posts = [...q.matchAll(/holeJson\(`\$\{pfad\}\/param`, (\{[^}]*\})\)/g)].map((m) => m[1]);
  assert.deepEqual(posts.sort(), ['{ werte: w }', '{ werte: w, abbildung: 1 }']);
  assert.match(q, /zeigePluginPanel\(platteEl/, 'the panel view exists on an effect stage');
});
