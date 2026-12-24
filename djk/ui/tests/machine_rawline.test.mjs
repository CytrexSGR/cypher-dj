// RAWLINE task 14: the machine type `rawline` (one Cypher Modular track, graph rawline-stimme), track kind `bass` with the two-lane profile.
// Pure model, unroller and command tests; no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { neuesProjekt, pruefeProjekt, MAX_BK_SPUREN, MASCHINEN_TYPEN } from '../project/model.ts';
import { livePlayer } from './support/project.mjs';
import { RAWLINE_GRAPH } from '../project/model_types.ts';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { pruefeMaschinenZeile } from '../project/machine_ausrollen.ts';
import { spurArt, artenVon, artVonTyp } from '../project/machine_kind.ts';
import { kanalAnlegenBefehle } from '../project/machine_channel_anlegen.ts';
import { TYP_WORT } from '../project/machine_arrangement.ts';
import { maschineInsLive, maschineAlsModul } from '../project/machine_module.ts';

const rawline = { typ: 'rawline', raster: 'takt' };
// the knobs the shipped voice graph latches per note (indices 0..63: k17, k25, k26); k31 is no knob of this voice. Latched in the graph is not the same as
// a lock lane target: only the profile lanes (acc k25, slide k26) are lanes, k17 stays a plain sound knob in the sequencer (test below)
const RAWLINE_DEMO = JSON.parse(fs.readFileSync(new URL('../../instruments/modular_dsp/demos/rawline-stimme.json', import.meta.url), 'utf8'));
const RASTEND = RAWLINE_DEMO.knoten.filter((k) => k.art === 'regler' && k.rastet === 1).map((k) => k.nr - 1);
assert.deepEqual(RASTEND, [16, 24, 25]);
const info = () => ({ rastend: () => new Set(RASTEND), graphen: [RAWLINE_GRAPH] });
const zelle = (noten, extra = {}) => ({ id: 'c1', name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, noten, ...extra });
const note = (beat, laenge, ton) => ({ id: `n${beat}`, beat, laenge, ton, vel: 100 });

const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const live = () => {
  const p = livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }], 'live');
  return p;
};
const valide = (p) => { const u = pruefeProjekt(JSON.parse(JSON.stringify(p))); assert.ok('projekt' in u, JSON.stringify(u)); };
const fehler = (p) => { const u = pruefeProjekt(JSON.parse(JSON.stringify(p))); return 'fehler' in u ? JSON.stringify(u.fehler) : null; };
const grund = (f) => { try { f(); } catch (e) { assert.ok(e instanceof BefehlFehler, String(e)); return e; } return assert.fail('no refusal'); };
const gruppeAn = (p, platz) => p.gruppen.find((g) => g.id === p.plaetze[platz - 1].gruppe);
const spurenVon = (p, g) => p.spuren.filter((s) => s.ausgang?.id === g.id);
const bkSpuren = (p) => p.spuren.filter((s) => s.geraet?.art === 'intern' && s.geraet.name === 'bk').length;

test('maschine_neu rawline on place 2: group MACHINE B, one track B.1 with the voice graph, kind bass, 16 empty cells', () => {
  const p = lauf(live(), { befehl: 'maschine_neu', platz: 2, typ: 'rawline' });
  valide(p);
  const g = gruppeAn(p, 2);
  assert.equal(g.name, 'MACHINE B');
  assert.deepEqual(g.maschine, { typ: 'rawline', raster: 'takt' });
  const sp = spurenVon(p, g);
  assert.equal(sp.length, 1);
  assert.equal(sp[0].name, 'B.1');
  assert.deepEqual([sp[0].geraet.art, sp[0].geraet.name, sp[0].geraet.graph], ['intern', 'bk', 'rawline-stimme']);
  assert.equal(RAWLINE_GRAPH, 'rawline-stimme');
  assert.equal(spurArt(sp[0]), 'bass');
  assert.equal(artVonTyp(rawline), 'bass');
  assert.deepEqual(artenVon(g.maschine, sp), ['bass']);
  assert.equal(sp[0].mzellen.length, 16);
  assert.ok(sp[0].mzellen.every((z) => z === null));
  assert.ok(MASCHINEN_TYPEN.includes('rawline'));
});

test('a rawline machine takes no track list; the type list text names rawline', () => {
  assert.equal(grund(() => lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'rawline', spuren: ['rb338'] })).grund, 'argument_ungueltig');
  const e = grund(() => lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'bassgrid' }));
  assert.match(e.detail, /'rb338', 'takt16', 'lowline', 'rawline' or 'frei' expected/);
});

test('four rawline machines count four against MAX_BK_SPUREN (32); at 32 the text names the machine', () => {
  let p = live();
  for (const platz of [1, 2, 3, 4]) p = lauf(p, { befehl: 'maschine_neu', platz, typ: 'rawline' });
  valide(p);
  assert.equal(bkSpuren(p), 4);
  assert.equal(MAX_BK_SPUREN, 32);
  const box = (n) => ({ typ: 'frei', spuren: Array(n).fill('bk:takt-stimme') });
  const voll = lauf(live(), { befehl: 'maschine_neu', platz: 1, ...box(16) }, { befehl: 'maschine_neu', platz: 2, ...box(16) });
  const e = grund(() => lauf(voll, { befehl: 'maschine_neu', platz: 3, typ: 'rawline' }));
  assert.equal(e.grund, 'zu_viele_bk');
  assert.match(e.detail, /a rawline machine takes 1 Cypher Modular track; 32 of 32 are used/);
});

test('a k31 lane on a rawline track is refused huellkurve_ziel (the voice has no such knob); k25 is accepted', () => {
  const lane = (k) => ({ huellkurven: [{ ziel: `geraet.k${k}`, punkte: [{ beat: 0, wert: 1, form: 'sprung' }] }] });
  const z = (k) => zelle([note(0, 0.5, 36)], lane(k));
  const f = pruefeMaschinenZeile(rawline, [z(31)], info());
  assert.equal(f?.grund, 'huellkurve_ziel');
  assert.match(f.text, /a rawline/);
  assert.equal(pruefeMaschinenZeile(rawline, [z(25)], info()), null);
});

test('a k17 lane on a rawline track is refused huellkurve_ziel although the graph latches k17 per note; k25 and k26 stay lanes', () => {
  const lane = (k) => ({ huellkurven: [{ ziel: `geraet.k${k}`, punkte: [{ beat: 0, wert: 1, form: 'sprung' }] }] });
  const z = (k) => zelle([note(0, 0.5, 36)], lane(k));
  const f = pruefeMaschinenZeile(rawline, [z(17)], info());
  assert.equal(f?.grund, 'huellkurve_ziel');
  assert.equal(pruefeMaschinenZeile(rawline, [z(25)], info()), null);
  assert.equal(pruefeMaschinenZeile(rawline, [z(26)], info()), null);
});

test('without graph info the machine type decides: a rawline track refuses a k17 lane, a lowline track still takes any latched knob', () => {
  const z = (k) => zelle([note(0, 0.5, 36)], { huellkurven: [{ ziel: `geraet.k${k}`, punkte: [{ beat: 0, wert: 1, form: 'sprung' }] }] });
  const ohne = { rastend: () => new Set([...RASTEND, 7]) };           // no `graphen`
  assert.equal(pruefeMaschinenZeile(rawline, [z(17)], ohne)?.grund, 'huellkurve_ziel');
  assert.equal(pruefeMaschinenZeile(rawline, [z(25)], ohne), null);
  // lowline keeps "latched = lane": k8 is a lane there as soon as the graph latches it
  assert.equal(pruefeMaschinenZeile({ typ: 'lowline', raster: 'takt' }, [z(8)], ohne), null);
});

test('model check: a rawline machine has exactly one member track with the voice graph', () => {
  const p0 = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'rawline' });
  assert.equal(fehler(p0), null);
  const mut = (f) => { const p = JSON.parse(JSON.stringify(p0)); f(p, p.spuren.find((s) => s.mzellen), p.gruppen.find((g) => g.maschine)); return fehler(p); };
  assert.match(mut((p, unit) => { unit.geraet.graph = 'lowline-stimme'; }), /rawline-stimme/);
  assert.match(mut((p, unit) => { unit.geraet = { art: 'intern', name: 'rb338', parameter: {} }; }), /rawline-stimme/);
  assert.match(mut((p, unit, machine) => { machine.maschine.typ = 'x'; }), /'rb338', 'takt16', 'lowline', 'rawline' or 'frei' expected/);
  assert.match(mut((p, unit) => {
    const s = JSON.parse(JSON.stringify(unit)); s.id = 's20'; s.nr = 20; s.name = 'M1.2'; s.mzellen[0] = null; p.spuren.push(s);
  }), /exactly 1 member track/);
});

test('a lowline machine still refuses the rawline graph (and the reverse)', () => {
  const p0 = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'lowline' });
  const p = JSON.parse(JSON.stringify(p0)); p.spuren.find((s) => s.mzellen).geraet.graph = 'rawline-stimme';
  assert.match(fehler(p), /lowline-stimme/);
});

test('strips: master stages and delay return, no track stages (no stage for the voice)', () => {
  const p = lauf(live(), { befehl: 'maschine_neu', platz: 3, typ: 'rawline' });
  valide(p);
  const g = gruppeAn(p, 3);
  assert.deepEqual(g.inserts.map((i) => i.art), ['saett', 'eq', 'komp']);
  assert.deepEqual(p.returns.map((r) => [r.name, r.gruppe === g.id]), [['DELAY 3', true]]);
  assert.ok(spurenVon(p, g).every((s) => !(s.inserts ?? []).length));
  assert.deepEqual(kanalAnlegenBefehle(p, g), [], 'idempotent');
});

test('arrangement word, and TO DECK / TO STUDIO keep the type', () => {
  assert.equal(TYP_WORT.rawline, 'RAWLINE');
  const modul = neuesProjekt('mod'); modul.werkbank = { schema: 1 };
  let m = lauf(modul, { befehl: 'maschine_neu', platz: 1, typ: 'rawline' });
  const s = m.spuren.find((x) => x.mzellen);
  m = lauf(m, { befehl: 'maschine_zelle_setzen', spur_id: s.id, slot: 1,
    zelle: { name: 'A', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }] } });
  const { projekt, bericht } = maschineInsLive(live(), m, 2);
  valide(projekt);
  assert.equal(bericht.zellen, 1);
  const g = gruppeAn(projekt, 2);
  assert.equal(g.maschine.typ, 'rawline');
  assert.deepEqual(spurenVon(projekt, g).map((x) => [x.name, x.geraet.graph]), [['B.1', 'rawline-stimme']]);
  const zurueck = maschineAlsModul(Object.assign(neuesProjekt('leer'), { werkbank: { schema: 1 } }), projekt, 2);
  valide(zurueck);
  assert.equal(zurueck.gruppen.find((x) => x.maschine).maschine.typ, 'rawline');
});
