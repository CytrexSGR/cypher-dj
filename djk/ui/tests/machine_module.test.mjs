// Machine to deck and to studio as pure copies (plan S6.4).
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeProjekt, MAX_BK_SPUREN } from '../project/model.ts';
import { livePlayer } from './support/project.mjs';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { maschineInsLive, maschineAlsModul } from '../project/machine_module.ts';
import { pultPlaces } from '../../contract/pult.ts';

const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const live = () => livePlayer([{ typ: 'track' }, { typ: 'track' }, { typ: 'leer' }, { typ: 'track' }], 'live');
const modul = () => { const p = neuesProjekt('mod'); p.werkbank = { schema: 1 }; return p; };
const valide = (p) => { const u = pruefeProjekt(JSON.parse(JSON.stringify(p))); assert.ok('projekt' in u, JSON.stringify(u)); };
const grund = (f) => { try { f(); } catch (e) { assert.ok(e instanceof BefehlFehler, String(e)); return e.grund; } return assert.fail('no refusal'); };
const gruppe = (p) => p.gruppen.find((g) => g.maschine);
const spuren = (p) => p.spuren.filter((s) => s.ausgang?.id === gruppe(p).id);
const Z = (extra = {}) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4,
  noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }, { beat: 1, laenge: 0.5, ton: 38, vel: 90, chance: 50 }], ...extra });
const ohneIds = (z) => z && { ...JSON.parse(JSON.stringify(z)), id: undefined, noten: z.noten.map(({ id, ...n }) => n) };

function takt(p, platz = 1) {
  p = lauf(p, { befehl: 'maschine_neu', platz, typ: 'takt16' });
  p = lauf(p, { befehl: 'maschine_aendern', platz, swing: 60, laenge_steps: 32 });
  const s = spuren(p);
  p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: s[0].id, slot: 1, zelle: Z() },
    { befehl: 'maschine_zelle_setzen', spur_id: s[3].id, slot: 1, zelle: Z({ name: 'A01', noten: [{ beat: 2, laenge: 1, ton: 40, vel: 80 }] }) },
    { befehl: 'maschine_zelle_setzen', spur_id: s[3].id, slot: 5, zelle: Z({ name: 'E', laenge_beats: 8 }) });
  return lauf(p, { befehl: 'spur_aendern', spur_id: s[0].id, geraet: { ...s[0].geraet, parameter: { k3: 0.7 } } });
}

test('TO DECK: machine, group fields, devices and cells copied; ids renumbered; module unchanged; model passes', () => {
  const m = takt(modul());
  const vorher = JSON.stringify(m);
  const { projekt, bericht } = maschineInsLive(live(), m, 3);
  valide(projekt);
  assert.equal(JSON.stringify(m), vorher);
  assert.equal(projekt.plaetze[2].typ, 'maschine');
  assert.equal(bericht.zellen, 3);
  assert.equal(bericht.gruppe_id, gruppe(projekt).id);
  assert.deepEqual(spuren(projekt).map((s) => s.name), Array.from({ length: 16 }, (_, i) => `C.${i + 1}`));
  const g = gruppe(projekt).maschine;
  assert.equal(g.swing, 60); assert.equal(g.laenge_steps, 32);
  const a = spuren(m), b = spuren(projekt);
  assert.deepEqual(b[0].geraet, a[0].geraet);
  assert.equal(b[0].geraet.parameter.k3, 0.7);
  a.forEach((s, k) => s.mzellen.forEach((z, i) => assert.deepEqual(ohneIds(b[k].mzellen[i]), ohneIds(z))));
  assert.ok(b[0].mzellen[0].id);
  b[0].mzellen[0].noten.forEach((n) => assert.ok(typeof n.id === 'string' && n.id.length > 0));
});

test('TO DECK: rb338 machine; other workbench tracks stay in the module and are counted', () => {
  let m = lauf(modul(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  m = lauf(m, { befehl: 'werkbank_spur_neu', name: 'Pad', geraet: { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} } });
  const { projekt, bericht } = maschineInsLive(live(), m, 1);
  valide(projekt);
  assert.equal(bericht.uebrige_spuren, 1);
  assert.equal(projekt.spuren.filter((s) => s.ausgang?.id !== projekt.loopplayer).length, 2, 'both units come along');
  assert.deepEqual(spuren(projekt).map((x) => x.name), ['A.1', 'A.2']);
});

test('TO DECK refusals: no machine, occupied place, too many bk tracks, bad place; the live project is untouched', () => {
  const l = live();
  assert.equal(grund(() => maschineInsLive(l, modul(), 1)), 'maschine_fehlt');
  const m = takt(modul());
  const besetzt = lauf(l, { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  assert.equal(grund(() => maschineInsLive(besetzt, m, 1)), 'platz_belegt');
  // a takt16 brings 16 bk tracks: fill the live project with bk tracks so that 16 more exceed MAX_BK_SPUREN
  let voll = l;
  for (let i = 0; i < MAX_BK_SPUREN - 15; i++) voll = lauf(voll, { befehl: 'spur_neu', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'x' } });
  assert.equal(grund(() => maschineInsLive(voll, m, 4)), 'zu_viele_bk');
  assert.equal(grund(() => maschineInsLive(l, m, pultPlaces + 1)), 'argument_ungueltig');
  assert.equal(l.gruppen.filter((g) => g.id !== l.loopplayer).length, 0);
});

test('TO STUDIO: new module with live tempo, loop over the master length in whole bars, machine at place 1; live unchanged', () => {
  let l = lauf(takt(live(), 2), { befehl: 'tempo_setzen', bpm: 133 });
  const vorher = JSON.stringify(l);
  const leer = modul();
  const m = maschineAlsModul(leer, l, 2);
  valide(m);
  assert.equal(JSON.stringify(l), vorher);
  assert.equal(JSON.stringify(leer), JSON.stringify(modul()));
  assert.equal(m.tempo_bpm, 133);
  assert.deepEqual(m.loop, { an: true, von_beat: 0, bis_beat: 8 });   // laenge_steps 32 = 8 beats
  assert.equal(m.plaetze, undefined);
  assert.deepEqual(spuren(m).map((s) => s.name).slice(0, 2), ['A.1', 'A.2']);
  assert.equal(spuren(m)[0].geraet.parameter.k3, 0.7);
});

test('TO STUDIO: loop is at least one bar and rounds up (rb338, cell of 6 beats -> 8; 2 beats -> 4); no machine throws maschine_fehlt', () => {
  let l = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  const s = spuren(l)[0];
  l = lauf(l, { befehl: 'maschine_zelle_setzen', spur_id: s.id, slot: 1, zelle: Z({ laenge_beats: 6 }) });
  assert.equal(maschineAlsModul(modul(), l, 1).loop.bis_beat, 8);
  l = lauf(l, { befehl: 'maschine_zelle_setzen', spur_id: s.id, slot: 1, zelle: Z({ laenge_beats: 2 }) });
  assert.equal(maschineAlsModul(modul(), l, 1).loop.bis_beat, 4);
  assert.equal(grund(() => maschineAlsModul(modul(), l, 3)), 'maschine_fehlt');
});

test('round trip live -> module -> live: cells equal except ids', () => {
  const l = takt(live(), 2);
  const m = maschineAlsModul(modul(), l, 2);
  const { projekt } = maschineInsLive(live(), m, 4);
  valide(projekt);
  const a = spuren(l), b = spuren(projekt);
  assert.equal(b.length, a.length);
  a.forEach((s, k) => {
    assert.deepEqual(b[k].geraet, s.geraet);
    s.mzellen.forEach((z, i) => assert.deepEqual(ohneIds(b[k].mzellen[i]), ohneIds(z)));
  });
  const ga = gruppe(l).maschine, gb = gruppe(projekt).maschine;
  assert.deepEqual(gb, ga);
});

test('TO DECK and TO STUDIO: an rb338 box arrives complete (three off stages per strand, the DELAY return), whatever the source had', () => {
  let m = lauf(modul(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  for (const x of [...m.spuren, ...m.gruppen]) delete x.inserts;   // a module saved before the strips were part of a machine
  delete m.returns;
  const { projekt } = maschineInsLive(live(), m, 3);
  valide(projekt);
  for (const x of [...spuren(projekt), gruppe(projekt)]) {
    assert.deepEqual(x.inserts.map((i) => [i.art, i.an]), [['saett', false], ['eq', false], ['komp', false]]);
  }
  assert.deepEqual(projekt.returns.map((r) => [r.name, r.gruppe === gruppe(projekt).id]), [['DELAY 3', true]]);
  const zurueck = maschineAlsModul(modul(), projekt, 3);
  valide(zurueck);
  assert.deepEqual(zurueck.returns.map((r) => [r.name, r.gruppe]), [['DELAY', undefined]]);
  assert.deepEqual(spuren(zurueck).map((s) => s.inserts.length), [3, 3]);
});
