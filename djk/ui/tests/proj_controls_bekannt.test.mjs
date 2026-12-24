// Wave 30 R1: a project open or a new project sends only the controls the core does not already hold. A control goes out when the value the core
// reported last is unknown or differs (compared as the 32 bit float the core holds), never otherwise. The state the core ends with is the same as when
// every control is sent: the test runs a core model (every /k/teil sets the row and is reported back as /e/regler, like the real core) through
// new, open of a project with tracks and the switch from that project to an empty one, and compares the model with the full table.
import test from 'node:test';
import assert from 'node:assert/strict';
import { arrNr, neustart, pruefKontext, sitzung, warteBis } from './support/proj_context.mjs';
import { alleRegler, startValue } from '../areas/proj/mapping.ts';
import { neuesProjekt } from '../project/model.ts';

const f32 = Math.fround;

// A core model: it holds a value per row, sets it from every /k/teil and reports it back like the real stellwerk does at the end of a part.
// `vorbelegt`: the rows the core already holds and has told the page (the first hello of a generation replays them).
// `frisch`: a core that just started. Every row stands at its start value and it says so: a replay without rows that names 0. `verloren`: paths whose
// report never reaches the page (the receive buffer was full); the write itself is known to the page like in server.ts, which marks every /k/teil it sends.
function kernModell(t, { vorbelegt = true, frisch = false, verloren = [], opt = {} } = {}) {
  const k = pruefKontext();
  const { s, wurzel } = sitzung(t, opt, k);
  const kern = new Map();
  if (vorbelegt || frisch) for (const r of alleRegler(neuesProjekt('x'))) kern.set(r.pfad, f32(r.wert));
  if (vorbelegt) for (const [pfad, wert] of kern) melde(s, pfad, wert);
  if (frisch) replay(s, 0);
  k.regel = (adr, f) => {
    if (adr === '/k/teil') { kern.set(f.pfad, f32(f.nach)); s.lage.wrote(f.pfad); if (!verloren.includes(f.pfad)) melde(s, f.pfad, f32(f.nach)); }
    return { status: 3, grund: '' };
  };
  const schritt = async (f) => { k.leere(); const r = await f(); return { r, gesendet: k.teile().length, pfade: new Set(k.teile().map((x) => x.felder.pfad)) }; };
  return { k, s, kern, schritt, wurzel };
}
const melde = (s, pfad, wert) => s.ereignis('/e/regler', { pfad, wert, halter: 'frei', sample: 0n, beat: 0 });
// the replay of the core: begin, the rows, end with the number of rows the core remembers (`nennt`, otherwise as many as were handed over)
function replay(s, nennt, zeilen = []) {
  s.ereignis('/e/replay', { running: 1, rows: nennt });
  for (const [pfad, wert] of zeilen) melde(s, pfad, wert);
  s.ereignis('/e/replay', { running: 0, rows: nennt });
}
// the rows on which the core model differs from what the project says
const abweichungen = (kern, projekt) => alleRegler(projekt).filter((r) => kern.get(r.pfad) !== f32(r.wert)).map((r) => r.pfad);

// project A: tracks with moved faders, a send, a group, an insert, so that it leaves rows away from the default
async function baueA(s) {
  await s.neu('A', 'andreas');
  const rev = () => s.aktuell().j.projekt.rev;
  await s.aendern({ rev: rev(), label: 'tracks', befehle: [{ befehl: 'spur_neu', art: 'audio' }, { befehl: 'spur_neu', art: 'audio' }, { befehl: 'return_neu' }] }, 'andreas');
  await s.aendern({ rev: rev(), label: 'moves', befehle: [
    { befehl: 'spur_aendern', spur_id: 's1', fader_db: -6.3, pan: 0.3 }, { befehl: 'spur_aendern', spur_id: 's2', mute: true },
    { befehl: 'send_setzen', strang_id: 's1', return_id: 'r1', db: -12.7 }, { befehl: 'master_aendern', fader_db: -1.1 }] }, 'andreas');
}

test('R1 a new project over a core that holds the defaults sends no control; a core that reports nothing gets the whole table', async (t) => {
  const { s, kern, schritt } = kernModell(t);
  const neu = await schritt(() => s.neu('Leer', 'andreas'));
  assert.equal(neu.r.code, 200);
  assert.equal(neu.gesendet, 0, 'every row is known and equal: nothing is sent');
  assert.equal(neu.r.j.kern.regler, 0, 'the answer counts what was sent');
  assert.equal(neu.r.j.kern.regler_nicht_gesendet, 0);
  assert.deepEqual(abweichungen(kern, s.aktuell().j.projekt), []);
  // negative control: a core that reported nothing (a fresh instance) is sent the whole table, as before
  const frisch = kernModell(t, { vorbelegt: false });
  const voll = await frisch.schritt(() => frisch.s.neu('Leer', 'andreas'));
  assert.equal(voll.gesendet, alleRegler(neuesProjekt('x')).length, 'unknown rows are all sent');
  assert.deepEqual(abweichungen(frisch.kern, frisch.s.aktuell().j.projekt), []);
});

test('R1 open and switch: the core ends in the same state as with the full table; a row a project left away from the default is reset by the next one', async (t) => {
  const { s, kern, schritt } = kernModell(t);
  await baueA(s);
  const pA = s.aktuell().j.projekt;
  const vorgabe = new Map(alleRegler(neuesProjekt('x')).map((r) => [r.pfad, f32(r.wert)]));
  const nichtStandard = alleRegler(pA).filter((r) => f32(r.wert) !== vorgabe.get(r.pfad)).map((r) => r.pfad);
  assert.ok(nichtStandard.length >= 5, `project A leaves rows away from the default (${nichtStandard.length})`);
  // switch from A to an empty project: exactly the rows the core holds away from the default are sent
  const zuLeer = await schritt(() => s.neu('B', 'andreas'));
  assert.equal(zuLeer.gesendet, nichtStandard.length, 'the switch to an empty project sends exactly the rows project A left away from the default');
  assert.deepEqual([...zuLeer.pfade].sort(), [...nichtStandard].sort(), 'and these are the rows');
  assert.deepEqual(abweichungen(kern, s.aktuell().j.projekt), [], 'the core holds the empty project after the switch');
  // open A again: only the rows A names differently from the empty project
  const auf = await schritt(() => s.oeffnen('a', 'andreas'));
  assert.equal(auf.r.code, 200);
  assert.ok(auf.gesendet > 0 && auf.gesendet < 40, `open sends only the moved rows (${auf.gesendet})`);
  assert.deepEqual(abweichungen(kern, s.aktuell().j.projekt), [], 'the core holds project A after the open');
  // the same open once more: the core holds everything, nothing is sent
  const nochmal = await schritt(() => s.oeffnen('b', 'andreas'));
  const wieder = await schritt(() => s.oeffnen('a', 'andreas'));
  assert.ok(nochmal.gesendet > 0);
  assert.deepEqual(abweichungen(kern, s.aktuell().j.projekt), []);
  assert.equal(wieder.gesendet, auf.gesendet, 'the same open sends the same rows');
});

test('R1 the final core state equals the one a full send leaves (same sequence on a core that reports nothing)', async (t) => {
  const bekannt = kernModell(t);
  const voll = kernModell(t, { vorbelegt: false });
  for (const m of [bekannt, voll]) {
    await baueA(m.s);
    await m.s.neu('B', 'andreas');
    await m.s.oeffnen('a', 'andreas');
  }
  const alle = alleRegler(bekannt.s.aktuell().j.projekt);
  for (const r of alle) assert.equal(bekannt.kern.get(r.pfad), voll.kern.get(r.pfad), r.pfad);
  assert.deepEqual(abweichungen(bekannt.kern, bekannt.s.aktuell().j.projekt), []);
  assert.deepEqual(abweichungen(voll.kern, voll.s.aktuell().j.projekt), []);
});

test('R1 a row whose last report came from an envelope mirror counts as unknown (the knob holds another value)', async (t) => {
  const { s, kern, schritt } = kernModell(t);
  const pfad = 'spur/1/fader';
  // the cell envelope drives the field: the report carries halter huelle and the value of the envelope, not the knob's
  s.ereignis('/e/regler', { pfad, wert: 0, halter: 'huelle', sample: 0n, beat: 0 });
  const r = await schritt(() => s.neu('Leer', 'andreas'));
  assert.equal(r.gesendet, 1, 'only the mirrored row is sent');
  assert.ok(r.pfade.has(pfad));
  assert.equal(kern.get(pfad), 0);
});

test('R1 a core restart forgets what was known: the next open sends the whole table', async (t) => {
  const { s, schritt } = kernModell(t);
  s.ereignis('/e/neustart', { generation: 1, sample: 0n, beat: 0 });
  s.ereignis('/e/neustart', { generation: 2, sample: 0n, beat: 0 });
  const r = await schritt(() => s.neu('Leer', 'andreas'));
  assert.equal(r.gesendet, alleRegler(neuesProjekt('x')).length);
});

test('R1 a hello of a new generation (no restart event first) forgets as well: the next open sends the whole table', async (t) => {
  const { s, schritt } = kernModell(t);
  s.ereignis('/k/willkommen', { generation: 1 });
  s.ereignis('/k/willkommen', { generation: 2 });   // the page registered again at a restarted core
  s.ereignis('/e/neustart', { generation: 2, sample: 0n, beat: 0 });
  const r = await schritt(() => s.neu('Leer', 'andreas'));
  assert.equal(r.gesendet, alleRegler(neuesProjekt('x')).length);
});

// A fresh core (after switching on, and after every stop and start): it reports nothing, and until 2026-12-24 every open wrote the whole table of 20,481 rows
// to it. On a machine with the receive buffer Ubuntu sets the page lost receipts in that flood and waited for each of them: 31 s for the first open.
test('R2 a fresh core gets only the rows the project names differently from the start values, and ends with the project', async (t) => {
  const vor = kernModell(t);
  await baueA(vor.s);
  const pA = vor.s.aktuell().j.projekt;
  const anders = alleRegler(pA).filter((r) => f32(r.wert) !== startValue(r.pfad)).map((r) => r.pfad);
  vor.s.schliesse();
  const { s, kern, schritt } = kernModell(t, { vorbelegt: false, frisch: true, opt: { wurzel: vor.wurzel } });
  const auf = await schritt(() => s.oeffnen('a', 'andreas'));
  assert.equal(auf.r.code, 200);
  assert.deepEqual([...auf.pfade].sort(), [...anders].sort());
  assert.ok(anders.length >= 5 && anders.length < 60, `${anders.length} rows`);
  assert.deepEqual(abweichungen(kern, s.aktuell().j.projekt), [], 'the core holds the project');
  const leer = await schritt(() => s.neu('B', 'andreas'));
  assert.equal(leer.gesendet, anders.length, 'the next project puts exactly these back');
  assert.deepEqual(abweichungen(kern, s.aktuell().j.projekt), []);
});

test('R2 the start values count only while nothing is missing: a lost row, an older core and a new core life bring the whole table back', async (t) => {
  const alle = alleRegler(neuesProjekt('x')).length;
  const verlust = kernModell(t, { vorbelegt: false, frisch: true });
  replay(verlust.s, 3, [['spur/9/fader', 0], ['pad/1/fader', -6]]);   // the core names three rows, two arrived
  assert.equal((await verlust.schritt(() => verlust.s.neu('L', 'andreas'))).gesendet, alle - 1, 'all but the one row that is known');
  const alt = kernModell(t, { vorbelegt: false });
  alt.s.ereignis('/e/replay', { running: 1 });
  alt.s.ereignis('/e/replay', { running: 0 });                         // a core before the row number
  assert.equal((await alt.schritt(() => alt.s.neu('L', 'andreas'))).gesendet, alle);
  const neu = kernModell(t, { vorbelegt: false, frisch: true });
  neu.s.ereignis('/k/willkommen', { generation: 1 });
  neu.s.ereignis('/k/willkommen', { generation: 2 });                  // its replay has not come yet
  assert.equal((await neu.schritt(() => neu.s.neu('L', 'andreas'))).gesendet, alle);
});

test('R2 the rows of the replay do not have to be rows of the table, and keylock, which the hello brings on its own, does not count', async (t) => {
  const { s, schritt } = kernModell(t, { vorbelegt: false });
  melde(s, 'keylock', 1);
  replay(s, 2, [['pad/1/fader', -6], ['spur/2/pan', 0.5]]);
  const r = await schritt(() => s.neu('L', 'andreas'));
  assert.deepEqual([...r.pfade], ['spur/2/pan'], 'the one row the core holds away from the start value');
});

test('R2 a row the page wrote is no longer untouched: when its report is lost, the next open writes it again', async (t) => {
  const { s, kern, schritt } = kernModell(t, { vorbelegt: false, frisch: true, verloren: ['spur/1/fader'] });
  await baueA(s);
  assert.equal(kern.get('spur/1/fader'), f32(-6.3));
  const r = await schritt(() => s.neu('B', 'andreas'));
  assert.ok(r.pfade.has('spur/1/fader'), 'unknown, not at its start value');
  assert.deepEqual(abweichungen(kern, s.aktuell().j.projekt), []);
});

test('R2 a restarted page server in front of a running core writes nothing the core never touched and the project leaves at the start value', async (t) => {
  const { z, nr } = neustart(t);
  z.s.ereignis('/k/willkommen', { generation: 0 });
  z.s.ereignis('/zustand/arr', arrNr(nr));
  replay(z.s, 1, [['spur/1/fader', -12]]);
  const r = await z.s.oeffnen('wa', 'andreas');
  assert.equal(r.j.kern.wiederanlauf, true);
  assert.equal(z.k.teile().length, 0);
  assert.equal(r.j.projekt.spuren[0].fader_db, -12, 'the core wins the row it reported');
});

test('R2 after a core restart only what the state of the core does not hold is written, and the mutes always (a load can mute a track by itself)', async (t) => {
  const { s, k, kern } = kernModell(t);
  await baueA(s);
  const p = s.aktuell().j.projekt;
  const mutes = alleRegler(p).filter((r) => r.pfad.endsWith('/mute')).map((r) => r.pfad);
  const neustarten = async (gen, nennt) => {
    k.leere(); k.protokoll.length = 0;
    s.ereignis('/e/neustart', { generation: gen, sample: 0n, beat: 0 });   // the first word of the new core to its old subscribers, then the hello and its replay
    s.ereignis('/k/willkommen', { generation: gen });
    const behalten = [...kern].filter(([pfad, wert]) => wert !== startValue(pfad) && pfad !== 'spur/1/pan');   // the state missed the last move of one control
    kern.set('spur/1/pan', 0);
    replay(s, nennt ?? behalten.length, behalten);
    assert.ok(await warteBis(() => k.protokoll.some((l) => l.typ === 'proj_neustart'), 30000));
    return new Set(k.teile().map((x) => x.felder.pfad));
  };
  s.ereignis('/k/willkommen', { generation: 1 });
  assert.deepEqual([...await neustarten(2)].sort(), [...mutes, 'spur/1/pan'].sort());
  assert.deepEqual(abweichungen(kern, p), []);
  assert.equal((await neustarten(3, 99)).size, alleRegler(p).length, 'negative control: rows are missing, so the whole table goes out');
});
