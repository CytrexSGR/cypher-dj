// The resolved desk map: erz/<n>/<suffix> entries of pult.json / apc20.json become spur/<nr>/<suffix> rows of the strom tracks and are loaded
// into the core (/k/mapping) while the strudel module sits in a container (ADR 043, hand MIDI of the APC20 strips 5..7).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stromSpur } from '../project/model.ts';
import { livePlayer } from './support/project.mjs';
import { fuehreListeAus } from '../project/commands.ts';
import { loeseKarte, PultKarte, AUFGELOEST } from '../areas/controller/pult_map.ts';

const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const live = () => livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]);
const keinGraph = () => null;
const mitModul = () => lauf(live(), { befehl: 'platz_setzen', platz: 3, typ: 'strudel' }, { befehl: 'strom_spur_neu', strom: 1 }, { befehl: 'strom_spur_neu', strom: 2 });
const karteDatei = () => ({
  version: 1, geraet: 'pult', quelle_port: 'a', ziel_port: 'b',
  eintraege: [
    { nachricht: { typ: 'cc', kanal: 5, nr: 7 }, ziel: 'erz/1/fader', art: 'absolut', kurve: { typ: 'fader_db', min: -200, max: 0 } },
    { nachricht: { typ: 'note', kanal: 5, nr: 49 }, ziel: 'erz/1/pfl', art: 'taste' },
    { nachricht: { typ: 'cc', kanal: 6, nr: 7 }, ziel: 'erz/2/fader', art: 'absolut' },
    { nachricht: { typ: 'cc', kanal: 7, nr: 7 }, ziel: 'erz/3/fader', art: 'absolut' },
    { nachricht: { typ: 'cc', kanal: 1, nr: 7 }, ziel: 'deck/1/fader', art: 'absolut' },
  ],
  leds: [{ name: 'deck1_loop', nachricht: { typ: 'note', kanal: 1, nr: 57 }, werte: { aus: 0, an: 1, blinkt: 2 } }],
});

test('loeseKarte: erz rows become spur rows, unresolvable ones are dropped, the rest stays', () => {
  const p = mitModul();
  const r = loeseKarte(karteDatei(), p, keinGraph);
  const ziele = r.karte.eintraege.map((e) => e.ziel);
  assert.deepEqual(ziele, [`spur/${stromSpur(p, 1).nr}/fader`, `spur/${stromSpur(p, 1).nr}/pfl`, `spur/${stromSpur(p, 2).nr}/fader`, 'deck/1/fader']);
  assert.ok(r.aufgeloest === 3);
  assert.ok(r.verworfen === 1);   // stream 3 has no strom track yet
  assert.deepEqual(r.karte.leds, karteDatei().leds);
  assert.ok(r.karte.eintraege[0].kurve.min === -200);   // everything but the target is kept
});

test('loeseKarte: a map without erz rows has nothing to resolve', () => {
  const k = karteDatei(); k.eintraege = k.eintraege.filter((e) => !e.ziel.startsWith('erz/'));
  const r = loeseKarte(k, mitModul(), keinGraph);
  assert.ok(r.aufgeloest === 0 && r.verworfen === 0);
});

test('loeseKarte: no module in a container drops every erz row', () => {
  const r = loeseKarte(karteDatei(), live(), keinGraph);
  assert.ok(r.aufgeloest === 0);
  assert.ok(r.verworfen === 4);
});

// a fake page-server context: records /k/mapping, answers with status 3
function kontext(projekt, status = 3) {
  const k = { projekt, gesendet: [], status };
  k.ctx = { projekt: () => k.projekt, sende: (a, f) => { k.gesendet.push([a, f.geraet]); return k.gesendet.length; }, warteQuittung: async () => ({ status: k.status, grund: '' }), log: () => {}, verteile: () => {} };
  return k;
}
function lauf2(projekt) {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'pultkarte-'));
  fs.writeFileSync(path.join(ordner, 'pult.json'), JSON.stringify(karteDatei()));
  const k = kontext(projekt);
  const pk = new PultKarte(k.ctx, { ordner, pult: () => 'pult', graphArt: keinGraph });
  return { ordner, k, pk, ende: () => fs.rmSync(ordner, { recursive: true, force: true }) };
}

test('PultKarte: no module placed, nothing to do (the kern holds the plain map)', async () => {
  const t = lauf2(live());
  try {
    await t.pk.abgleich();
    assert.deepEqual(t.k.gesendet, []);
  } finally { t.ende(); }
});

test('PultKarte: module placed, the resolved map is written next to the plain one and loaded once; unchanged project = no second load', async () => {
  const t = lauf2(mitModul());
  try {
    await t.pk.abgleich();
    assert.deepEqual(t.k.gesendet, [['/k/mapping', `pult${AUFGELOEST}`]]);
    const datei = JSON.parse(fs.readFileSync(path.join(t.ordner, `pult${AUFGELOEST}.json`), 'utf8'));
    assert.ok(datei.eintraege.every((e) => !e.ziel.startsWith('erz/')));
    assert.ok(JSON.parse(fs.readFileSync(path.join(t.ordner, 'pult.json'), 'utf8')).eintraege[0].ziel === 'erz/1/fader');   // the source stays
    await t.pk.abgleich();
    assert.ok(t.k.gesendet.length === 1);
  } finally { t.ende(); }
});

test('PultKarte: a strom track that appears or moves loads the map again; removing the module loads the plain map', async () => {
  const t = lauf2(mitModul());
  try {
    await t.pk.abgleich();
    t.k.projekt = lauf(t.k.projekt, { befehl: 'strom_spur_neu', strom: 3 });   // stream 3 gets its track
    await t.pk.abgleich();
    assert.deepEqual(t.k.gesendet.map((g) => g[1]), [`pult${AUFGELOEST}`, `pult${AUFGELOEST}`]);
    assert.ok(JSON.parse(fs.readFileSync(path.join(t.ordner, `pult${AUFGELOEST}.json`), 'utf8')).eintraege.length === 5);
    t.k.projekt = live();   // module gone
    await t.pk.abgleich();
    assert.ok(t.k.gesendet.at(-1)[1] === 'pult');
    await t.pk.abgleich();
    assert.ok(t.k.gesendet.length === 3);
  } finally { t.ende(); }
});

test('PultKarte: a refused load is tried again at the next change; a core restart forgets what was loaded', async () => {
  const t = lauf2(mitModul());
  try {
    t.k.status = 6;
    await t.pk.abgleich();
    t.k.status = 3;
    await t.pk.abgleich();
    assert.ok(t.k.gesendet.length === 2);
    t.pk.ereignis('/e/neustart', {});   // the fresh core holds the plain map again
    await t.pk.abgleich();
    assert.ok(t.k.gesendet.length === 3);
  } finally { t.ende(); }
});

test('PultKarte: laden() sends the current map again (POST /controller/pult/laden)', async () => {
  const t = lauf2(mitModul());
  try {
    await t.pk.abgleich();
    const q = await t.pk.laden();
    assert.ok(t.k.gesendet.length === 2);
    assert.ok(q !== null && q.status === 3);
  } finally { t.ende(); }
});

// The owner's desk map was copied once and is his own since: an update never writes it, so the practice key is added to what the core is given.
const hisDesk = () => ({ ...karteDatei(), quelle_port: 'Midi-Bridge:cypherdj-pult:hand (capture)' });
const KEY = { typ: 'note', kanal: 1, nr: 86 };
function deskFolder(extra = {}) {
  const t = lauf2(live());
  fs.writeFileSync(path.join(t.ordner, 'pult.json'), JSON.stringify(hisDesk()));
  for (const [name, table] of Object.entries(extra)) fs.writeFileSync(path.join(t.ordner, name), JSON.stringify(table));
  return t;
}

test('PultKarte: a desk map without the practice key is loaded with it, the file stays as he has it', async () => {
  const t = deskFolder();
  try {
    await t.pk.abgleich();
    assert.deepEqual(t.k.gesendet, [['/k/mapping', `pult${AUFGELOEST}`]]);
    const loaded = JSON.parse(fs.readFileSync(path.join(t.ordner, `pult${AUFGELOEST}.json`), 'utf8'));
    assert.deepEqual(loaded.eintraege.at(-1), { nachricht: KEY, ziel: 'modul/practice/key', art: 'taste' });
    assert.equal(fs.readFileSync(path.join(t.ordner, 'pult.json'), 'utf8'), JSON.stringify(hisDesk()));
    await t.pk.abgleich();
    assert.equal(t.k.gesendet.length, 1);
  } finally { t.ende(); }
});

test('PultKarte: a key that already does something, in the desk map or learned, is not taken', async () => {
  const taken = { nachricht: KEY, ziel: 'deck/1/pfl', art: 'taste' };
  for (const extra of [{ 'pult.json': { ...hisDesk(), eintraege: [taken] } }, { 'lernen.json': { eintraege: [taken] } }]) {
    const t = deskFolder(extra);
    try {
      await t.pk.abgleich();
      assert.ok(t.k.gesendet.every((g) => g[1] !== `pult${AUFGELOEST}`), Object.keys(extra)[0]);
    } finally { t.ende(); }
  }
});

test('PultKarte: without a device or a readable map nothing is sent', async () => {
  const t = lauf2(mitModul());
  try {
    const pk = new PultKarte(t.k.ctx, { ordner: t.ordner, pult: () => null, graphArt: keinGraph });
    await pk.abgleich();
    const pk2 = new PultKarte(t.k.ctx, { ordner: t.ordner, pult: () => 'gibtsnicht', graphArt: keinGraph });
    await pk2.abgleich();
    assert.deepEqual(t.k.gesendet, []);
  } finally { t.ende(); }
});

test('PultKarte: learn tables with erz rows are resolved to <name>.aufgeloest and loaded; plain tables and a removed module follow', async () => {
  const t = lauf2(mitModul());
  try {
    fs.writeFileSync(path.join(t.ordner, 'lernen.json'), JSON.stringify(karteDatei()));
    fs.writeFileSync(path.join(t.ordner, 'lernen-3.json'), JSON.stringify(karteDatei()));
    const schlicht = karteDatei(); schlicht.eintraege = schlicht.eintraege.filter((e) => !e.ziel.startsWith('erz/'));
    fs.writeFileSync(path.join(t.ordner, 'lernen-2.json'), JSON.stringify(schlicht));
    await t.pk.abgleich();
    assert.deepEqual(t.k.gesendet.map((g) => g[1]), [`pult${AUFGELOEST}`, `lernen${AUFGELOEST}`, `lernen-3${AUFGELOEST}`]);   // lernen-2 has nothing to resolve
    const l = JSON.parse(fs.readFileSync(path.join(t.ordner, `lernen${AUFGELOEST}.json`), 'utf8'));
    assert.ok(l.eintraege.every((e) => !e.ziel.startsWith('erz/')));
    assert.ok(JSON.parse(fs.readFileSync(path.join(t.ordner, 'lernen.json'), 'utf8')).eintraege[0].ziel === 'erz/1/fader');   // the source stays
    await t.pk.abgleich();
    assert.ok(t.k.gesendet.length === 3);
    t.k.projekt = live();   // module gone: every resolved map is replaced by the plain one
    await t.pk.abgleich();
    assert.deepEqual(t.k.gesendet.slice(3).map((g) => g[1]), ['pult', 'lernen', 'lernen-3']);
  } finally { t.ende(); }
});

test('PultKarte.lernName: resolves the table fresh on every call (a rewritten table is never answered from an old copy); plain name without module or entry', () => {
  const t = lauf2(mitModul());
  try {
    fs.writeFileSync(path.join(t.ordner, 'lernen.json'), JSON.stringify(karteDatei()));
    assert.equal(t.pk.lernName('lernen'), `lernen${AUFGELOEST}`);
    const kopie = path.join(t.ordner, `lernen${AUFGELOEST}.json`);
    const eins = JSON.parse(fs.readFileSync(kopie, 'utf8')).eintraege.length;
    const mehr = karteDatei(); mehr.eintraege = [...mehr.eintraege, { ...mehr.eintraege[0], nr: 99 }];
    fs.writeFileSync(path.join(t.ordner, 'lernen.json'), JSON.stringify(mehr));   // as after a learn write: the table is newer than the copy
    assert.equal(t.pk.lernName('lernen'), `lernen${AUFGELOEST}`);
    assert.equal(JSON.parse(fs.readFileSync(kopie, 'utf8')).eintraege.length, eins + 1);
    const schlicht = karteDatei(); schlicht.eintraege = schlicht.eintraege.filter((e) => !e.ziel.startsWith('erz/'));
    fs.writeFileSync(path.join(t.ordner, 'lernen-2.json'), JSON.stringify(schlicht));
    assert.equal(t.pk.lernName('lernen-2'), 'lernen-2');
    assert.equal(t.pk.lernName('lernen-5'), 'lernen-5');   // no file
    t.k.projekt = live();
    assert.equal(t.pk.lernName('lernen'), 'lernen');
  } finally { t.ende(); }
});

test('loeseKarte: a learned host slot (erz/2/bk/3, no graph) resolves onto strom/2/bk/3 so its CC reaches the page server', () => {
  const k = { version: 1, eintraege: [
    { nachricht: { typ: 'cc', kanal: 1, nr: 20 }, ziel: 'erz/2/bk/3', art: 'absolut' },
    { nachricht: { typ: 'cc', kanal: 1, nr: 21 }, ziel: 'erz/2/bk/4', art: 'absolut' }] };
  const r = loeseKarte(k, mitModul(), keinGraph, (pfad) => pfad === 'erz/2/bk/3');
  assert.deepEqual(r.karte.eintraege.map((e) => e.ziel), ['strom/2/bk/3']);
  assert.ok(r.aufgeloest === 1 && r.verworfen === 1);
});
