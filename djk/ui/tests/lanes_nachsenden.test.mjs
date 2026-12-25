// The lane player against the host manager: a value counts as sent only when the host got it, a modulator that leaves gives the parameter back to its
// base, and a hand value on a modulated parameter moves the centre of the swing. Wired here the way areas/proj/session.ts wires the two.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PluginLanenSpieler } from '../plugins/lanes_player.ts';
import { HostVerwaltung } from '../plugins/hostverwaltung.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { alleInserts } from '../project/model.ts';
import { basisProjekt } from './support/inserts_scenario.mjs';
import { tmpOrdner } from './support/project.mjs';
import { hostAttrappe, ZEITEN, warteBis, schlaf } from './support/host_mock.mjs';

const lane = (p, id, index, wert) => fuehreListeAus(p, [{ befehl: 'auto_neu', strang_id: 's1', ziel: `plugin.${id}.${index}`, punkte: [{ beat: 0, wert, form: 'linear' }] }]).projekt;
const mitMod = (p, id, index) => fuehreListeAus(p, [{ befehl: 'mod_neu', art: 'lfo', ziele: [{ strang_id: 's1', ziel: `plugin.${id}.${index}`, tiefe: 0.2 }] }]).projekt;
const nahe = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

function aufbau(t) {
  const d = tmpOrdner(t, 'djk-nachsenden-');
  const pfad = path.join(d, 'Fake EQ.vst3');
  fs.mkdirSync(pfad);
  const A = hostAttrappe({ ordner: path.join(d, 'project') });
  fs.mkdirSync(A.ordner, { recursive: true });
  const offen = { projekt: null, slug: 'a', spieler: null, start: { 0: 0.5 } };
  const verw = new HostVerwaltung(A.abhaengig({
    verworfen: (id, indizes) => offen.spieler.vergiss(id, indizes),
    onParam: (id, werte, abbildung) => offen.spieler.handGriff(id, werte, abbildung),
    vorParam: (id, werte, abbildung) => offen.spieler.griffKommt(id, werte, abbildung),
  }), { ...ZEITEN });
  A.verw = verw;
  offen.spieler = new PluginLanenSpieler({ projekt: () => offen.projekt, beatsProSekunde: () => 2, senden: (id, w) => verw.automation(id, w),
    kennung: () => offen.slug, parameterWert: async (_id, i) => offen.start[i] });
  t.after(() => { offen.spieler.halt(); verw.halt(); });
  const plugin = { format: 'vst3', pfad, uid: 'ABCDEF0123456789ABCDEF0123456789' };
  offen.projekt = fuehreListeAus(basisProjekt(), [{ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'host', plugin }]).projekt;
  const id = alleInserts(offen.projekt).find((x) => x.insert.art === 'host').insert.id;
  const bereit = () => warteBis(() => verw.lage().find((x) => x.h === 1)?.status === 'bereit');
  return { A, verw, id, offen, s: offen.spieler, bereit };
}
const tick = (s, beat, status = 2) => s.zustand({ status, projekt_beat: beat });
const gesendet = (A) => A.aufrufe('sock', 'params_setzen').map((z) => z.werte);

test('a held lane value that met a starting host reaches it once the host is ready', async (t) => {
  const { A, verw, id, offen, s, bereit } = aufbau(t);
  A.startMs = 80;
  verw.abgleich(offen.projekt);
  offen.projekt = lane(offen.projekt, id, 0, 0.2);
  tick(s, 0); tick(s, 0.04);
  assert.ok(await bereit());
  tick(s, 0.08);
  assert.ok(await warteBis(() => A.hosts.get(1).werte[0] === 0.2, 1000), `plugin has ${A.hosts.get(1).werte[0]}`);
});

test('a held lane value whose params_setzen failed is sent again', async (t) => {
  const { A, verw, id, offen, s, bereit } = aufbau(t);
  verw.abgleich(offen.projekt);
  assert.ok(await bereit());
  const echt = A.sock;
  let einmal = true;
  A.sock = async (p, befehl, ms) => {
    if (befehl.befehl === 'params_setzen' && einmal) { einmal = false; throw new Error('sock_timeout'); }
    return echt(p, befehl, ms);
  };
  offen.projekt = lane(offen.projekt, id, 0, 0.2);
  let beat = 0;
  const takt = setInterval(() => tick(s, beat += 0.001), 20);
  t.after(() => clearInterval(takt));
  assert.ok(await warteBis(() => A.hosts.get(1).werte[0] === 0.2, 1500), `plugin has ${A.hosts.get(1).werte[0]}`);
});

for (const [wie, status] of [['while the transport stands', 0], ['while it plays', 2]]) {
  test(`a modulator that is removed ${wie} gives the parameter back to its base, once`, async (t) => {
    const { A, verw, id, offen, s, bereit } = aufbau(t);
    verw.abgleich(offen.projekt);
    assert.ok(await bereit());
    const ohne = offen.projekt;
    offen.projekt = mitMod(ohne, id, 0);
    s.basisSetzen(id, { 0: 0.5 });
    tick(s, 0, status);
    s.mod({ nr: 1, wert: 1 });
    if (status === 0) s.modTick(); else tick(s, 0.04);
    assert.ok(await warteBis(() => Math.abs(A.hosts.get(1).werte[0] - 0.7) < 1e-9, 1000), 'the swing reached the plugin');
    offen.projekt = ohne;
    tick(s, 0.08, status);
    assert.ok(await warteBis(() => A.hosts.get(1).werte[0] === 0.5, 1000), `plugin stays at ${A.hosts.get(1).werte[0]}`);
    await schlaf(60);
    const vorher = gesendet(A).length;
    tick(s, 0.12, status); tick(s, 0.16, status);
    await schlaf(60);
    assert.equal(gesendet(A).length, vorher, 'nothing more');
  });
}

test('the base of one project is never sent into the next one', async (t) => {
  const { A, verw, id, offen, s, bereit } = aufbau(t);
  verw.abgleich(offen.projekt);
  assert.ok(await bereit());
  const b = offen.projekt;
  offen.projekt = mitMod(b, id, 0);
  s.basisSetzen(id, { 0: 0.5 });
  s.mod({ nr: 1, wert: 1 }); s.modTick();
  await schlaf(60);
  const vorher = gesendet(A).length;
  offen.projekt = b; offen.slug = 'b';                          // same stage id, another project
  tick(s, 0, 0); s.modTick();
  await schlaf(60);
  assert.equal(gesendet(A).length, vorher);
});

test('a panel value on a modulated parameter moves the centre of the swing', async (t) => {
  const { A, verw, id, offen, s, bereit } = aufbau(t);
  verw.abgleich(offen.projekt);
  assert.ok(await bereit());
  offen.projekt = mitMod(offen.projekt, id, 0);
  s.basisSetzen(id, { 0: 0.5 });
  s.mod({ nr: 1, wert: 1 }); s.modTick();
  await schlaf(60);
  assert.equal((await verw.param(id, { 0: 0.3 })).ok, true);
  s.mod({ nr: 1, wert: 0.5 }); s.modTick();
  await schlaf(60);
  nahe(A.hosts.get(1).werte[0], 0.4);                           // 0.3 + 0.5 * 0.2
});

test('a page knob (second mapping) on a modulated parameter holds the swing, then moves its centre to what the plugin reads', async (t) => {
  const { A, verw, id, offen, s, bereit } = aufbau(t);
  verw.abgleich(offen.projekt);
  assert.ok(await bereit());
  offen.projekt = mitMod(offen.projekt, id, 0);
  s.basisSetzen(id, { 0: 0.5 });
  s.mod({ nr: 1, wert: 1 }); s.modTick();
  await schlaf(60);
  offen.start = { 0: 0.25 };                                    // what the plugin reports for the knob position in the first mapping
  assert.equal((await verw.param(id, { 0: 0.8 }, 1)).ok, true);
  const vorher = gesendet(A).length;
  s.mod({ nr: 1, wert: 0.9 }); s.modTick();
  await schlaf(30);
  assert.equal(gesendet(A).length, vorher, 'held while the knob is being turned');
  assert.ok(await warteBis(() => { s.mod({ nr: 1, wert: 0.5 }); s.modTick(); return Math.abs(A.hosts.get(1).werte[0] - 0.35) < 1e-9; }, 1500),
    `plugin has ${A.hosts.get(1).werte[0]}`);
});

test('a base given back once is not sent again over a later turn in the plugin window when the host reports ready again', async (t) => {
  const { A, verw, id, offen, s, bereit } = aufbau(t);
  verw.abgleich(offen.projekt);
  assert.ok(await bereit());
  const ohne = offen.projekt;
  offen.projekt = mitMod(ohne, id, 0);
  s.basisSetzen(id, { 0: 0.5 });
  s.mod({ nr: 1, wert: 1 }); s.modTick();
  await schlaf(60);
  offen.projekt = ohne;
  tick(s, 0, 0);
  assert.ok(await warteBis(() => A.hosts.get(1).werte[0] === 0.5, 1000), 'the base came back');
  A.hosts.get(1).werte[0] = 0.9;                                // turned in the plugin window
  s.vergiss(id);                                                // what onBereit does after a restart or a latency recycle
  tick(s, 0, 0); tick(s, 0, 0);
  await schlaf(60);
  assert.equal(A.hosts.get(1).werte[0], 0.9);
});

test('a panel value on an unmodulated parameter is no base for later: a modulator asks the plugin', async (t) => {
  const { A, verw, id, offen, s, bereit } = aufbau(t);
  verw.abgleich(offen.projekt);
  assert.ok(await bereit());
  assert.equal((await verw.param(id, { 0: 0.2 })).ok, true);
  A.hosts.get(1).werte[0] = 0.8;                                // turned in the plugin window
  offen.start = { 0: 0.8 };
  offen.projekt = mitMod(offen.projekt, id, 0);
  assert.ok(await warteBis(() => { s.mod({ nr: 1, wert: 0.5 }); s.modTick(); return A.hosts.get(1).werte[0] !== 0.8; }, 1000), 'the swing started');
  await schlaf(30);
  nahe(A.hosts.get(1).werte[0], 0.9);                           // 0.8 + 0.5 * 0.2
});

/** a modulated parameter at rest (base 0.5, swung to 0.7) on a host that answers params_setzen late */
async function langsam(t) {
  const x = aufbau(t);
  const { A, verw, id, offen, s, bereit } = x;
  verw.abgleich(offen.projekt);
  assert.ok(await bereit());
  offen.projekt = mitMod(offen.projekt, id, 0);
  s.basisSetzen(id, { 0: 0.5 });
  s.mod({ nr: 1, wert: 1 }); s.modTick();
  await schlaf(60);
  A.sockMs.params_setzen = 40;
  return x;
}
const schwinge = (s, wert) => { s.mod({ nr: 1, wert }); s.modTick(); };

test('a swing value does not overwrite a page knob whose answer is still on its way', async (t) => {
  const { A, verw, id, s } = await langsam(t);
  const hand = verw.param(id, { 0: 0.8 }, 1);
  await schlaf(5);
  schwinge(s, 0.9);
  assert.equal((await hand).ok, true);
  await schlaf(60);
  assert.equal(A.hosts.get(1).werte[0], 0.8);
});

test('a swing value still waiting behind a slow call does not overwrite a page knob either', async (t) => {
  const { A, verw, id, s } = await langsam(t);
  schwinge(s, 0.9);                                             // on its way
  schwinge(s, 0.8);                                             // waits behind it
  assert.equal((await verw.param(id, { 0: 0.8 }, 1)).ok, true);
  await schlaf(60);
  assert.equal(A.hosts.get(1).werte[0], 0.8);
});

test('a page knob that does not arrive lets the swing go on around the old centre', async (t) => {
  const { A, verw, id, offen, s } = await langsam(t);
  A.sockMs.params_setzen = 0;
  offen.start = { 0: 0.1 };                                     // must not be asked: nothing reached the plugin
  const echt = A.sock;
  A.sock = async (p, befehl, ms) => (befehl.abbildung === 1 ? { ok: false, fehler: 'wert_ungueltig' } : echt(p, befehl, ms));
  assert.equal((await verw.param(id, { 0: 0.8 }, 1)).ok, false);
  schwinge(s, 0.5);
  await schlaf(30);
  nahe(A.hosts.get(1).werte[0], 0.6);                           // 0.5 + 0.5 * 0.2
});
