// The effect hosts and their state files: a hung host comes back with off and on, a host adopted after a server restart keeps its live sound when it
// is in step with the project's file, and a queued save writes into the folder of the project that owned the host.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { HostVerwaltung } from '../plugins/hostverwaltung.ts';
import { zustandDatei } from '../plugins/state.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { basisProjekt } from './support/inserts_scenario.mjs';
import { tmpOrdner } from './support/project.mjs';
import { hostAttrappe, ZEITEN, warteBis, schlaf } from './support/host_mock.mjs';

function aufbau(t) {
  const d = tmpOrdner(t, 'djk-hostz-');
  const pfad = path.join(d, 'Fake EQ.vst3');
  fs.mkdirSync(pfad);
  const A = hostAttrappe({ ordner: path.join(d, 'project') });
  fs.mkdirSync(A.ordner, { recursive: true });
  const neu = () => { const v = new HostVerwaltung(A.abhaengig(), { ...ZEITEN }); A.verw = v; t.after(() => v.halt()); return v; };
  const verw = neu();
  const plugin = { format: 'vst3', pfad, uid: 'ABCDEF0123456789ABCDEF0123456789' };
  const projekt = fuehreListeAus(basisProjekt(), [{ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'host', plugin }]).projekt;
  const insert = projekt.spuren.flatMap((s) => s.inserts ?? []).find((i) => i.art === 'host');
  const bereit = (v = verw) => warteBis(() => v.lage()[0]?.status === 'bereit');
  return { d, A, verw, neu, projekt, insert, bereit };
}

test('a hung host: switching the insert off and on starts a fresh one', async (t) => {
  const e = aufbau(t);
  e.verw.abgleich(e.projekt);
  assert.ok(await e.bereit());
  e.A.hosts.get(1).haengt = true;
  assert.ok(await warteBis(() => e.verw.lage()[0]?.grund === 'haengt', 3000), JSON.stringify(e.verw.lage()));
  const an = (wert) => fuehreListeAus(e.projekt, [{ befehl: 'insert_an', insert_id: e.insert.id, an: wert }]).projekt;
  e.verw.abgleich(an(false));
  e.verw.abgleich(an(true));
  assert.ok(await e.bereit(), JSON.stringify(e.verw.lage()));
});

test('after a server restart an adopted host that is in step with the project file keeps its live sound and is saved', async (t) => {
  const e = aufbau(t);
  e.verw.abgleich(e.projekt);
  assert.ok(await e.bereit());
  await e.verw.zustandSichern('export');
  e.verw.halt();                                               // the server dies; the host keeps playing
  e.A.hosts.get(1).werte[0] = 0.9;                             // turned in the plugin window after the last save
  const zwei = e.neu();
  const holen = e.A.hosts.get(1).zustandAnzahl;
  zwei.abgleich(e.projekt);
  assert.ok(await e.bereit(zwei), JSON.stringify(zwei.lage()));
  assert.equal(e.A.hosts.get(1).zustandSetzen, 0, 'the older file is not loaded over the live sound');
  const datei = zustandDatei(e.A.ordner, e.insert.zustand);
  assert.ok(await warteBis(() => e.A.hosts.get(1).zustandAnzahl > holen && fs.readFileSync(datei, 'utf8').includes('0.9')), 'the file catches up');
});

test('a queued save of a removed host goes into the folder of the project that owned it', async (t) => {
  const e = aufbau(t);
  e.verw.abgleich(e.projekt);
  assert.ok(await e.bereit());
  const eigen = e.A.ordner, anderes = path.join(e.d, 'other');
  const ohne = fuehreListeAus(e.projekt, [{ befehl: 'insert_entfernen', insert_id: e.insert.id }]).projekt;
  e.verw.abgleich(ohne);
  e.A.ordner = anderes;                                        // another project is opened before the queued save runs
  assert.ok(await warteBis(() => !e.A.hosts.has(1)));
  await schlaf(20);
  assert.ok(fs.existsSync(zustandDatei(eigen, e.insert.zustand)), 'written into its own project');
  assert.equal(fs.existsSync(zustandDatei(anderes, e.insert.zustand)), false, 'nothing in the other project');
});
