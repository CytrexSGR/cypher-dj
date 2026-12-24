// The box backup of a removed machine: every command list that takes a machine out of the live container leaves a workbench module (box) with a copy of
// it, so a swap or a cleanup never loses patterns. The session hook is the one the server wires (areas/server/areas.ts).
import { pultPlaces } from '../../contract/pult.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';

const Z = (extra = {}) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [0, 1, 2, 3].map((b) => ({ beat: b, laenge: 0.5, ton: 36, vel: 100 })), ...extra });

async function aufbau(t, boxGrenze) {
  maschinenGraphen(t);
  const z = await liveAufbau(t);
  const kern = { id: 1000 };
  const ctx = { ...z.ctx, sende() { return ++kern.id; }, async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas' };
  ctx.verteile = () => {};
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false, boxGrenze });
  for (const n of ['neu', 'zelle']) {
    const orig = bereich[n].bind(bereich);
    bereich[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  z.s.maschinenSichern = (alt, neu, q) => bereich.sichereEntfernte(alt, neu, q);
  z.s.maschinenSichernVerwerfen = (h) => bereich.verwirfBoxen(h);
  const neu = async (platz) => { const a = await bereich.neu({ platz, typ: 'rb338' }, 'andreas'); assert.equal(a.code, 200, JSON.stringify(a.j)); };
  const zelle = async (platz, slot) => { const a = await bereich.zelle({ platz, spur: 1, slot, zelle: Z() }, 'andreas'); assert.equal(a.code, 200, JSON.stringify(a.j)); };
  return { ...z, bereich, neu, zelle };
}
const hinweise = (a) => (a.j.hinweise ?? []).filter((h) => h.hinweis === 'maschine_gesichert' || h.hinweis === 'maschine_nicht_gesichert');

test('a place swap that removes a machine with patterns leaves a box with them and says so in one hint', async (t) => {
  const z = await aufbau(t);
  await z.neu(1);
  await z.zelle(1, 1);
  await z.zelle(1, 5);
  const a = await z.s.aendern({ rev: z.projekt().rev, label: 'swap', befehle: [{ befehl: 'platz_setzen', platz: 1, typ: 'leer' }] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const h = hinweise(a);
  assert.equal(h.length, 1, JSON.stringify(a.j.hinweise));
  assert.equal(h[0].hinweis, 'maschine_gesichert');
  const boxen = z.bereich.boxen().j.boxen;
  assert.equal(boxen.length, 1);
  assert.equal(boxen[0].slug, h[0].box);
  assert.match(boxen[0].name, /\(removed\)$/);
  const modul = z.zugang.liesProjekt(h[0].box);
  const g = modul.gruppen.find((x) => x.maschine);
  const sp = modul.spuren.find((s) => s.ausgang?.id === g.id);
  assert.deepEqual(sp.mzellen.map((c, i) => (c ? i + 1 : 0)).filter(Boolean), [1, 5], 'the patterns are in the box');
  assert.equal(z.projekt().gruppen?.some((x) => x.maschine) ?? false, false, 'the live container no longer holds the machine');
});

test('a machine without patterns is removed without a box and without a hint', async (t) => {
  const z = await aufbau(t);
  await z.neu(1);
  const a = await z.s.aendern({ rev: z.projekt().rev, label: 'swap', befehle: [{ befehl: 'platz_setzen', platz: 1, typ: 'leer' }] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(hinweise(a), []);
  assert.deepEqual(z.bereich.boxen().j.boxen, []);
});

test('a change that keeps the machine, and a refused change, leave no box', async (t) => {
  const z = await aufbau(t);
  await z.neu(1);
  await z.zelle(1, 1);
  const a = await z.s.aendern({ rev: z.projekt().rev, label: 'other place', befehle: [{ befehl: 'platz_setzen', platz: 2, typ: 'leer' }] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(hinweise(a), []);
  const refused = async () => z.s.aendern({ rev: z.projekt().rev, label: 'refused', befehle: [{ befehl: 'platz_setzen', platz: 1, typ: 'leer' }, { befehl: 'platz_setzen', platz: pultPlaces + 1, typ: 'leer' }] }, 'andreas');
  await assert.rejects(refused, /argument_ungueltig/);
  assert.ok(z.projekt().gruppen.some((x) => x.maschine), 'the machine is still there');
  assert.deepEqual(z.bereich.boxen().j.boxen, []);
});

test('a machine that was parked earlier (no place) is backed up when the cleanup removes it', async (t) => {
  const z = await aufbau(t);
  await z.neu(1);
  await z.zelle(1, 2);
  // the old behaviour: the place was set to empty and the machine stayed as a leftover (a project from before this fix); the open project is changed
  // in place, which is what loading such a project gives
  z.projekt().plaetze[0] = { typ: 'leer' };
  const gid = z.projekt().gruppen.find((g) => g.maschine).id;
  const a = await z.s.aendern({ rev: z.projekt().rev, label: 'cleanup', befehle: [{ befehl: 'verwaist_raeumen' }] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const h = hinweise(a);
  assert.equal(h.length, 1);
  assert.equal(h[0].gruppe_id, gid);
  assert.equal(z.bereich.boxen().j.boxen.length, 1);
});

test('a change that is refused or fails AFTER the backup takes its boxes back; a retry then makes exactly one', async (t) => {
  const z = await aufbau(t);
  await z.neu(1);
  await z.zelle(1, 1);
  const tausch = () => z.s.aendern({ rev: z.projekt().rev, label: 'swap', befehle: [{ befehl: 'platz_setzen', platz: 1, typ: 'leer' }] }, 'andreas');
  const echt = z.s.vollziehe.bind(z.s);
  z.s.vollziehe = async () => ({ code: 409, j: { ok: false, fehler: 'rev_veraltet' } });
  assert.equal((await tausch()).code, 409);
  assert.deepEqual(z.bereich.boxen().j.boxen, [], 'a refusal after the backup leaves no box');
  z.s.vollziehe = async () => { throw new Error('boom'); };
  await assert.rejects(tausch, /boom/);
  assert.deepEqual(z.bereich.boxen().j.boxen, [], 'a failure after the backup leaves no box');
  assert.ok(z.projekt().gruppen.some((x) => x.maschine), 'the machine is still there');
  z.s.vollziehe = echt;
  const a = await tausch();
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(hinweise(a).length, 1);
  assert.equal(z.bereich.boxen().j.boxen.length, 1, 'exactly one box after the retry');
});

// Two machines with the same name that a change removes one after the other: every box has a name of its own (the folder slugs were always unique,
// the names shown in the box list were not), and the box list stays readable.
async function tauscheAus(z, platz) {
  const a = await z.s.aendern({ rev: z.projekt().rev, label: 'swap', befehle: [{ befehl: 'platz_setzen', platz, typ: 'leer' }] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  return a;
}

test('removed machines with the same name get boxes with different names: (removed), (removed 2), (removed 3)', async (t) => {
  const z = await aufbau(t);
  const namen = [];
  for (let i = 0; i < 3; i++) {
    await z.neu(1);
    await z.zelle(1, 1);
    const a = await tauscheAus(z, 1);
    const h = hinweise(a);
    assert.equal(h.length, 1, JSON.stringify(a.j.hinweise));
    assert.equal(h[0].hinweis, 'maschine_gesichert');
    namen.push(h[0].name);
  }
  assert.equal(new Set(namen).size, 3, JSON.stringify(namen));
  assert.match(namen[0], / \(removed\)$/);
  assert.match(namen[1], / \(removed 2\)$/);
  assert.match(namen[2], / \(removed 3\)$/);
  assert.equal(z.bereich.boxen().j.boxen.length, 3);
});

test('a long machine name is cut before the suffix, never the suffix itself', async (t) => {
  const z = await aufbau(t);
  for (let i = 0; i < 2; i++) {
    await z.neu(1);
    z.projekt().gruppen.find((g) => g.maschine).name = 'N'.repeat(70);
    await z.zelle(1, 1);
    const h = hinweise(await tauscheAus(z, 1));
    assert.ok(h[0].name.length <= 64, h[0].name);
    assert.match(h[0].name, i === 0 ? / \(removed\)$/ : / \(removed 2\)$/);
  }
});

test('at the cap no further box is made: hint maschine_nicht_gesichert (box_grenze), the change goes on, nothing is deleted', async (t) => {
  const grenze = 3;
  const z = await aufbau(t, grenze);
  for (let i = 0; i < grenze; i++) {
    await z.neu(1);
    await z.zelle(1, 1);
    assert.equal(hinweise(await tauscheAus(z, 1))[0].hinweis, 'maschine_gesichert');
  }
  const vorher = z.bereich.boxen().j.boxen.map((b) => b.slug).sort();
  assert.equal(vorher.length, grenze);
  await z.neu(1);
  await z.zelle(1, 1);
  const a = await tauscheAus(z, 1);
  const h = hinweise(a);
  assert.equal(h.length, 1, JSON.stringify(a.j.hinweise));
  assert.equal(h[0].hinweis, 'maschine_nicht_gesichert');
  assert.equal(h[0].grund, 'box_grenze');
  assert.match(h[0].text, /undo/);
  assert.deepEqual(z.bereich.boxen().j.boxen.map((b) => b.slug).sort(), vorher, 'no box was added and none was removed');
  assert.equal(z.projekt().gruppen?.some((x) => x.maschine) ?? false, false, 'the change went on');
});

test('boxes made by TO STUDIO or by hand under another name do not count against the cap', async (t) => {
  const z = await aufbau(t, 1);
  await z.neu(1);
  await z.zelle(1, 1);
  const s = await z.bereich.insStudio({ platz: 1, name: 'My copy' }, 'andreas');
  assert.equal(s.code, 200, JSON.stringify(s.j));
  const h = hinweise(await tauscheAus(z, 1));
  assert.equal(h[0].hinweis, 'maschine_gesichert', JSON.stringify(h));
});

test('a change that removes no machine does not read the project list at all', async (t) => {
  const z = await aufbau(t);
  await z.neu(1);
  await z.zelle(1, 1);
  let gelesen = 0;
  const orig = z.zugang.projektListe.bind(z.zugang);
  z.zugang.projektListe = (...a) => { gelesen++; return orig(...a); };
  const a = await z.s.aendern({ rev: z.projekt().rev, label: 'other place', befehle: [{ befehl: 'platz_setzen', platz: 2, typ: 'leer' }] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(gelesen, 0, 'no machine is removed, so no listing of the project folder is needed');
});

test('a failing project listing does not fail the change: the removed machine gets maschine_nicht_gesichert', async (t) => {
  const z = await aufbau(t);
  await z.neu(1);
  await z.zelle(1, 1);
  z.zugang.projektListe = () => { throw new Error('readdir failed'); };
  const a = await tauscheAus(z, 1);
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const h = hinweise(a);
  assert.equal(h.length, 1, JSON.stringify(a.j.hinweise));
  assert.equal(h[0].hinweis, 'maschine_nicht_gesichert');
  assert.match(h[0].text, /readdir failed/);
  assert.equal(z.projekt().gruppen?.some((x) => x.maschine) ?? false, false, 'the change went on');
});
