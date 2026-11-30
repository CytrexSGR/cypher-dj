// The resolved desk map: erz/<n>/<suffix> entries of pult.json / apc20.json become spur/<nr>/<suffix> rows of the strom tracks and are loaded
// into the core (/k/mapping) while the strudel module sits in a container (ADR 043, hand MIDI of the APC20 strips 5..7).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { neuesProjekt, stromSpur } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { loeseKarte, PultKarte, AUFGELOEST } from '../areas/controller/pult_map.ts';

const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const live = () => { const p = neuesProjekt('x'); p.live = true; p.plaetze = [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]; return p; };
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
