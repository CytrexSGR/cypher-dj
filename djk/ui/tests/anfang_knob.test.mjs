// The `anfang` map of a graph (knob name -> position): what a graph takes when a person or a tool puts it FRESH on a channel, a SEQ or a project track, and
// never when something stored is loaded (scene, preset, sound snapshot of a project, the graph memory of a restart). The knob it is made for, Velocity, starts
// at 0 in the graph, so that whatever was saved sounds as it did.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as startwerte from '../graph_startwerte.ts';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { Projekte } from '../project/storage.ts';
import { bkSetzen, pruefeBkListe } from '../project/modular.ts';
import { ProjBk } from '../areas/proj/modular.ts';
import { planeAnwendung } from '../presets/apply.ts';
import { GraphenGedaechtnis } from '../graphs_gedaechtnis.ts';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { pruefKontext, sitzung } from './support/proj_context.mjs';

belegeTestInstanz();
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const bis = async (f, ms = 5000) => { const t0 = Date.now(); while (!(await f())) { if (Date.now() - t0 > ms) return false; await warte(10); } return true; };

// knob 1 starts at 0.2, knob 2 (Velocity) at 0 in the graph and at 1 when the graph is put on fresh
const graph = (name) => ({ format: 'baukasten/2', name, stimmen: 1, regler_namen: { 1: 'Rate', 2: 'Velocity' }, anfang: { Velocity: 1 },
  knoten: [{ id: 'n', art: 'note' }, { id: 'o', art: 'ausgang' }, { id: 'k1', art: 'regler', nr: 1, min: 0, max: 1, vorgabe: 0.2 }, { id: 'k2', art: 'regler', nr: 2, min: 0, max: 1, vorgabe: 0 }], kanten: [] });
const GRAPHEN = [graph('vel-inst'), graph('vel-other')];
const legeGraphen = (ordner) => { for (const g of GRAPHEN) fs.writeFileSync(path.join(ordner, `${g.name}.json`), JSON.stringify(g)); };
const ORDNER = fs.mkdtempSync(path.join(os.tmpdir(), 'anfang-'));
legeGraphen(ORDNER);
process.env.CYPHERDJ_BK_ORDNER = ORDNER;
process.on('exit', () => { try { fs.rmSync(ORDNER, { recursive: true, force: true }); } catch { /* gone */ } });

const BK = (name, extra = {}) => ({ art: 'intern', name: 'bk', graph: name, ...extra });

test('start values stay as the graph says; a fresh graph takes its anfang map', () => {
  assert.deepEqual(startwerte.startwerteVon('vel-inst').slice(0, 2), [0.2, 0]);
  assert.deepEqual(startwerte.frischwerteVon('vel-inst').slice(0, 2), [0.2, 1]);
  assert.deepEqual(startwerte.anfangParameter('vel-inst'), { k2: 1 });
  assert.deepEqual(startwerte.anfangParameter('not-there'), {});
  assert.deepEqual(startwerte.anfangZeilen({ 'erz/3': 'vel-inst', 'deck/1': 'not-there' }), [{ pfad: 'strom/3/bk/2', alias: 'erz/3/bk/2', vorgabe: 0 }]);
});

// ---- project commands ----
function spur(befehle, mitAnfang, projekt = neuesProjekt('T')) {
  return fuehreListeAus(projekt, befehle, { quelle: 'andreas', ...(mitAnfang ? { anfang: (g) => startwerte.anfangParameter(g) } : {}) }).projekt;
}
const NEU = { befehl: 'spur_neu', art: 'instrument', name: 'A', geraet: BK('vel-inst') };

test('commands: a gesture that places a device sets the anfang knobs, a list without the flag does not', () => {
  assert.equal(spur([NEU], true).spuren[0].geraet.parameter.k2, 1);
  assert.equal(spur([NEU], false).spuren[0].geraet.parameter.k2, undefined, 'a stored device is read: the knob stays at the graph value');
  assert.equal(spur([{ ...NEU, geraet: BK('vel-inst', { parameter: { k2: 0.25 } }) }], true).spuren[0].geraet.parameter.k2, 0.25, 'a value given with the device wins');
});

test('commands: another graph on the track is fresh, the same graph and a preset device are not', () => {
  const p = spur([NEU], false);
  const tausch = (geraet) => spur([{ befehl: 'spur_aendern', spur_id: 's1', geraet }], true, p).spuren[0].geraet.parameter;
  assert.equal(tausch(BK('vel-other')).k2, 1);
  assert.equal(tausch(BK('vel-inst', { parameter: { k1: 0.4 } })).k2, undefined, 'the same graph keeps what it has');
  assert.equal(tausch(BK('vel-other', { preset: 'nutzer:baukasten/x' })).k2, undefined, 'a preset sounds as it was saved');
});

test('preset on the same graph: the anfang knob goes back to its start value unless the preset carries it', () => {
  const p = spur([{ ...NEU, geraet: BK('vel-inst', { parameter: { k1: 0.9, k2: 1 } }) }], false);
  const preset = (werte) => ({ id: 'nutzer:baukasten/x', name: 'X', geraet: 'baukasten', graph: 'vel-inst', werte });
  const nach = (werte) => planeAnwendung(preset(werte), { art: 'spur', spur_id: 's1' }, p).befehle[0].geraet.parameter;
  assert.deepEqual(nach({ knob1: 0.3 }), { k1: 0.3 });
  assert.deepEqual(nach({ knob2: 0.5 }), { k1: 0.9, k2: 0.5 });
});

// ---- the graph memory of a restart ----
async function wiederhergestellt(t, eintrag) {
  const datei = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'anfang-gg-')), 'graphen_gedaechtnis.json');
  fs.writeFileSync(datei, JSON.stringify({ v: 1, kanaele: { 'erz/3': eintrag } }));
  const zeilen = {};
  const g = new GraphenGedaechtnis({ kanaele: ['erz/3'], datei: () => datei, geladen: () => ({}), regler: () => ({}), besitzer: () => undefined,
    kiGestoppt: () => false, angefasst: () => false, projektKanaele: () => [], projektBereit: async () => {}, kernAntwort: () => true,
    setzeRegler: async (z) => { for (const x of z) zeilen[x.pfad] = x.wert; }, graphSetzen: async () => ({ code: 200, j: {} }), log: () => {} });
  t.after(() => g.schliesse());
  g.lade();
  await g.stelleWieder();
  return zeilen;
}

test('restart: a memory from before the knob does not turn it on; a value saved as its own comes back', async (t) => {
  const alt = await wiederhergestellt(t, { name: 'vel-inst', besitzer: 'andreas', regler: { 1: 0.8, 2: 0.5 } });
  assert.deepEqual(alt, { 'strom/3/bk/1': 0.8, 'strom/3/bk/2': 0 });
  const neu = await wiederhergestellt(t, { name: 'vel-inst', besitzer: 'andreas', regler: { 1: 0.8, 2: 1 }, anfang: { 2: 1 } });
  assert.deepEqual(neu, { 'strom/3/bk/1': 0.8, 'strom/3/bk/2': 1 });
});

// ---- the sound snapshot of a project ----
const HASH = 'b'.repeat(64);
async function geoeffnet(t, hashImProjekt, extra = {}) {
  const k = pruefKontext({ baukasten: true });
  const e = sitzung(t, { arrFristMs: 30 }, k);
  const pr = new Projekte(e.wurzel);
  const { slug, projekt } = pr.lege('Snap');
  projekt.baukasten = [{ id: 'erz2', graph: 'vel-inst', regler: [0.8, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5], sha256: hashImProjekt, ...extra }];
  pr.speichere(slug, projekt);
  k.bk.hash['vel-inst'] = HASH;
  const r = await e.s.oeffnen(slug, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  return k.teile(/^strom\/2\/bk\/2$/).map((x) => x.felder.nach);
}

test('project open: a snapshot saved with an older graph file leaves the new knob at its start value', async (t) => {
  assert.deepEqual(await geoeffnet(t, 'a'.repeat(64)), [0]);
});

test('project open: a snapshot of this graph file brings the saved value back', async (t) => {
  assert.deepEqual(await geoeffnet(t, HASH), [0.5]);
});

test('project open: a value saved as the knob\'s own survives an edit of the graph file', async (t) => {
  assert.deepEqual(await geoeffnet(t, 'a'.repeat(64), { regler: [0.8, 0.8, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5], anfang: [2] }), [0.8]);
});

// remember with the knob at `velocity`, edit the graph file, restore: what the two calls stored and sent
async function gemerktUndZurueck(velocity, alt) {
  let hash = HASH, gesendet = [];
  const b = { graphHash: () => hash, geladen: () => ({ 'erz/2': 'vel-inst' }), entleert: () => new Set(), kernDa: () => true, autoAus: () => false,
    setzeGraph: async () => ({ code: 200, j: { quittung: { status: 2, grund: '' } } }) };
  const lage = { reglerWert: (p) => (p === 'strom/2/bk/1' ? 0.3 : p === 'strom/2/bk/2' ? velocity : null), replayComplete: false };
  const kern = { setzeRegler: async (soll) => { gesendet = soll; return soll.map(() => ({ quittung: { status: 2 } })); } };
  const bk = new ProjBk({ baukasten: b, log: () => {} }, lage, kern, 2000);
  const projekt = fuehreListeAus(neuesProjekt('T'), bk.befehleZumMerken({ baukasten: alt }, ['erz/2']).befehle, { quelle: 'andreas' }).projekt;
  hash = 'c'.repeat(64);
  await bk.wiederherstellen(projekt, 'andreas', { schonGeladenUeberspringen: false });
  return { eintrag: projekt.baukasten[0], restored: gesendet.find((x) => x.pfad === 'strom/2/bk/2').wert, projekt };
}

test('remember: a turned up knob is marked as its own and comes back after the graph file changed', async () => {
  const r = await gemerktUndZurueck(0.8);
  assert.deepEqual(r.eintrag.anfang, [2]);
  assert.equal(r.restored, 0.8);
  assert.equal(pruefeBkListe(r.projekt.baukasten), null);
});

test('remember: a knob left at its start value adds no field, so older builds still read the file', async () => {
  const r = await gemerktUndZurueck(0);
  assert.equal('anfang' in r.eintrag, false);
  assert.equal(r.restored, 0);
});

test('bk_setzen: the mark stays with its graph and goes with another one; a bad list is refused', () => {
  const erz = (liste, a) => bkSetzen(liste, { kanal: 'erz/2', ...a });
  const a = erz([], { graph: 'vel-inst', regler: [0.3, 0.8, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5], anfang: [2] }).liste;
  assert.deepEqual(erz(a, { graph: 'vel-inst' }).liste[0].anfang, [2]);
  assert.equal('anfang' in erz(a, { graph: 'vel-other' }).liste[0], false);
  for (const anfang of [[], [0], [65], [2, 2], 2]) {
    assert.equal(erz(a, { graph: 'vel-inst', anfang }).grund, 'argument_ungueltig', JSON.stringify(anfang));
    assert.equal(pruefeBkListe([{ ...a[0], anfang }])?.wo, 'baukasten[0].anfang', JSON.stringify(anfang));
  }
});

// ---- the page server ----
async function server(t, versatz) {
  const s = await echterServer(t, 'anfang', 60 + versatz);
  legeGraphen(process.env.CYPHERDJ_BK_ORDNER);
  Object.defineProperty(s.o.kern, 'zustand', { get: () => 'verbunden', configurable: true });
  s.o.warteQuittung = async () => ({ status: 3, grund: '' });
  const clock = (beat) => { s.o.kern.uhr = { beat, bpm: 120, mono_ns: 0 }; };
  clock(16);
  const ok = async (pfad, d, kopf) => { const r = await s.post(pfad, d, kopf); assert.equal(r.code, 200, `${pfad} ${JSON.stringify(r.j)}`); return r.j; };
  const gesendet = (pfad) => s.log.filter((z) => z.typ === 'an_kern' && z.felder?.pfad === pfad).map((z) => z.felder.nach);
  return { ...s, clock, ok, gesendet };
}

test('POST /graph: a graph put on fresh starts with its anfang map; a load that brings its own rows gets none', async (t) => {
  const s = await server(t, 0);
  s.o.graphSetzen = s.o.graphSetzen.bind(s.o);
  await s.post('/graph', { kanal: 'erz/3', name: 'vel-inst' });
  assert.ok(await bis(() => s.gesendet('strom/3/bk/2').length > 0), 'the start rows go out');
  assert.deepEqual([s.gesendet('strom/3/bk/1'), s.gesendet('strom/3/bk/2')], [[0.2], [1]]);
  await s.post('/graph', { kanal: 'erz/5', name: 'vel-inst', vorgaben: false });
  await warte(100);
  assert.deepEqual(s.gesendet('strom/5/bk/2'), []);
});

test('POST /proj/aendern places a device with its anfang map', async (t) => {
  const s = await server(t, 1);
  await s.ok('/proj/neu', { name: 'Anfang' });
  await s.ok('/proj/aendern', { rev: s.projekt().rev, label: 'add', befehle: [NEU] });
  assert.equal(s.projekt().spuren.at(-1).geraet.parameter.k2, 1);
});

test('scene: what was saved before the knob existed loads with the knob off; a scene saved now keeps it', async (t) => {
  const s = await server(t, 2);
  await s.ok('/live/oeffnen', {});
  s.o.stand.graphen_geladen = { 'erz/3': 'vel-inst' };
  s.o.stand.regler['strom/3/bk/2'] = 1;
  const CYPHER = { 'x-djk-quelle': 'cypher' };
  await s.ok('/szene', { aktion: 'sichern', name: 'jetzt' }, CYPHER);
  const datei = (name) => path.join(s.o.proj.zugang.offen().ordner, 'szenen', `${name}.json`);
  const gesichert = JSON.parse(fs.readFileSync(datei('jetzt'), 'utf8'));
  assert.deepEqual(gesichert.anfang, { 'strom/3/bk/2': 1 });
  // the same scene as a studio without the knob wrote it: no `anfang`, and the row holds what the channel carried
  const alt = { ...gesichert, regler: { ...gesichert.regler, 'strom/3/bk/2': 0.5 } };
  delete alt.anfang;
  fs.writeFileSync(datei('alt'), JSON.stringify(alt));
  const ladeWerte = async (name) => {
    s.o.stand.regler['strom/3/bk/2'] = name === 'alt' ? 1 : 0;
    s.log.length = 0;
    await s.ok('/szene', { aktion: 'laden', name }, CYPHER);
    s.clock(18.5); await warte(150); s.clock(20.2); await warte(150);
    s.clock(16);
    return s.gesendet('strom/3/bk/2');
  };
  assert.equal((await ladeWerte('alt')).at(-1), 0);
  assert.equal((await ladeWerte('jetzt')).at(-1), 1);
});
