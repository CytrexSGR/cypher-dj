// Session access of the mix round: probe, union load, row writes (areas/proj/session_mix.ts, ProjZugang probe, ladeUnion, hoereZeilen, wiedergabeRev).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { projBereich } from '../areas/proj/area.ts';
import { wiedergabeDatei } from '../project/playback.ts';
import { pruefKontext } from './support/proj_context.mjs';
import { tmpOrdner } from './support/project.mjs';

async function mit(t, k = pruefKontext()) {
  const d = tmpOrdner(t, 'djk-mixzug-');
  const b = projBereich(k, { wurzel: path.join(d, 'projekte'), arbeitsordner: path.join(d, 'arr'), arrFristMs: 30 });
  t.after(() => b.sitzung.schliesse());
  await b.sitzung.neu('M', 'andreas');
  await b.sitzung.aendern({ rev: 0, label: 'Strip', befehle: [{ befehl: 'spur_neu', art: 'audio' }] }, 'andreas');
  k.leere();
  return { b, s: b.sitzung, z: b.zugang, k, arr: path.join(d, 'arr'), ordner: path.join(d, 'projekte', 'm') };
}
const datei = (ordner) => fs.readFileSync(path.join(ordner, 'project.json'), 'utf8');
const fehlerVon = async (p) => { try { await p; } catch (e) { return e; } return null; };

test('probe: the model carries the stage, the open project keeps its rev and its file', async (t) => {
  const { z, ordner } = await mit(t);
  const o = z.offen().projekt, rev = o.rev, vorher = datei(ordner), sj = JSON.stringify(o);
  const m = z.probe([{ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq' }]);
  assert.ok(m.spuren[0].inserts.length === 1);
  assert.equal(z.offen().projekt.rev, rev);
  assert.equal(JSON.stringify(z.offen().projekt), sj, 'the open model is untouched');
  assert.equal(datei(ordner), vorher);
  assert.equal(z.offen().projekt.spuren[0].inserts?.length ?? 0, 0);
});

test('probe: the reducer refusal keeps grund and index', async (t) => {
  const { z } = await mit(t);
  let e = null;
  try { z.probe([{ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq' }, { befehl: 'insert_param_setzen', insert_id: 'i99', param: 'gain', wert: 1 }]); } catch (x) { e = x; }
  assert.ok(e, 'it throws');
  assert.equal(e.grund, 'insert_unbekannt');
  assert.equal(e.index, 1);
});

test('ladeUnion(u): one /k/arr/laden with a new number, the project file is unchanged; ladeUnion(null) loads wiedergabe_rev again', async (t) => {
  const { z, k, arr, ordner } = await mit(t);
  const rev = z.wiedergabeRev();
  assert.ok(rev > 0);
  assert.ok(fs.existsSync(wiedergabeDatei(arr, rev)));
  const vorher = datei(ordner);
  const u = z.probe([{ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq' }]);
  await z.ladeUnion(u, 'cypher');
  const l = k.an('/k/arr/laden');
  assert.equal(l.length, 1);
  assert.ok(l[0].felder.nr > rev, 'a new number');
  assert.equal(datei(ordner), vorher);
  assert.equal(z.wiedergabeRev(), rev, 'the preview does not become the playback of the project');
  k.leere();
  await z.ladeUnion(null, 'cypher');
  const l2 = k.an('/k/arr/laden');
  assert.equal(l2.length, 1);
  assert.equal(l2[0].felder.nr, rev);
});

test('ladeUnion: under a lock it is 409 beschaeftigt and sends nothing', async (t) => {
  const { s, z, k } = await mit(t);
  const frei = s.sperreLaden();
  t.after(() => { try { frei(); } catch { /* released below */ } });
  const e = await fehlerVon(z.ladeUnion(null, 'cypher'));
  assert.ok(e);
  assert.equal(e.code ?? e.status, 409);
  assert.equal(e.grund ?? e.message, 'beschaeftigt');
  assert.equal(k.an('/k/arr/laden').length, 0);
});

test('hoereZeilen: exactly the rows given go out with the source, values are not clamped', async (t) => {
  const { z, k } = await mit(t);
  await z.hoereZeilen([{ pfad: 'ins/eq/1/an', wert: 1 }, { pfad: 'spur/1/fader', wert: -3.5 }, { pfad: 'pm/fader', wert: -250 }, { pfad: 'ret/1/fader', wert: 0 }], 'cypher');
  const r = k.teile();
  assert.deepEqual(r.map((x) => [x.felder.pfad, x.felder.nach, x.felder.quelle]),
    [['ins/eq/1/an', 1, 'cypher'], ['spur/1/fader', -3.5, 'cypher'], ['pm/fader', -250, 'cypher'], ['ret/1/fader', 0, 'cypher']]);
});

test('hoereZeilen: a refused row is 409 regler_abgelehnt', async (t) => {
  const k = pruefKontext({ quittung: (a, f) => (a === '/k/teil' && f.pfad === 'ins/eq/1/an' ? { status: 7, grund: 'unbekannt' } : { status: 3, grund: '' }) });
  const { z } = await mit(t, k);
  const e = await fehlerVon(z.hoereZeilen([{ pfad: 'spur/1/pan', wert: 0.2 }, { pfad: 'ins/eq/1/an', wert: 1 }], 'cypher'));
  assert.ok(e);
  assert.equal(e.code ?? e.status, 409);
  assert.equal(e.grund ?? e.message, 'regler_abgelehnt');
});

test('hoereZeilen: another path (deck/1/fader, spur/1/arm) is 400 argument_ungueltig and nothing goes out', async (t) => {
  const { z, k } = await mit(t);
  for (const pfad of ['deck/1/fader', 'spur/1/arm', 'transport/play']) {
    const e = await fehlerVon(z.hoereZeilen([{ pfad: 'spur/1/fader', wert: 0 }, { pfad, wert: 1 }], 'cypher'));
    assert.ok(e, pfad);
    assert.equal(e.code ?? e.status, 400);
    assert.equal(e.grund ?? e.message, 'argument_ungueltig');
  }
  assert.equal(k.teile().length, 0);
});

test('ladeUnion(null) under a lock keeps the owed load (merk.laden) for the release', async (t) => {
  const { s, z } = await mit(t);
  const frei = s.sperreLaden();
  t.after(() => { try { frei(); } catch { /* released */ } });
  s.offen.merk.laden = false;
  assert.ok(await fehlerVon(z.ladeUnion(null, 'cypher')));
  assert.equal(s.offen.merk.laden, true);
});
