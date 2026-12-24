// Groove machines S4: the translator writes the machine tracks of a live project into the playback (cypherdj-arr/4, contract C1).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { uebersetze, WiedergabeFehler, containerQuellen } from '../project/playback.ts';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { rastendeKnoepfe } from '../graphs.ts';
import { pultPlaceKinds } from '../../contract/pult.ts';
import { tmpOrdner, livePlayer } from './support/project.mjs';

const FIXTURE = JSON.parse(fs.readFileSync(new URL('../../contract/maschine_strom_beispiel.json', import.meta.url), 'utf8'));
const opt = (extra = {}) => ({ nr: 1, audioOrdner: '/arbeit/arr/audio', ...extra });
const live = () => livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]);
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const gruppeVon = (p) => p.gruppen.find((g) => g.maschine);
const spuren = (p) => p.spuren.filter((s) => s.ausgang?.id === gruppeVon(p).id);
const TON = [36, 43, 39, 48];
// stream A of the fixture: 16 sixteenth positions, eighth-length notes, the last one reaches over the seam
const noten16 = () => Array.from({ length: 16 }, (_, i) => ({ beat: i / 4, laenge: 0.5, ton: TON[i % 4], vel: i % 4 === 0 ? 127 : 100 }));
const Z = (extra = {}) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: noten16(), ...extra });
const rb = (zelle) => {
  const p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  return lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: spuren(p)[0].id, slot: 1, zelle });
};

// the machine's part of the playback: without the loop player's audio tracks and its group
const spielen = (p) => {
  const w = uebersetze(p, opt()), kanal = pultPlaceKinds.indexOf('loops') + 1;
  return { ...w, spuren: w.spuren.filter((s) => s.art !== 'audio'), gruppen: (w.gruppen ?? []).filter((g) => g.ausgang?.nr !== kanal) };
};

test('the machine track carries id, maschine and mzellen (trailing nulls trimmed); stream A matches the fixture', () => {
  const w = spielen(rb(Z({ regler: { cutoff: 0.4, decay: 0.3 } })));
  const f = FIXTURE.spuren[0];
  assert.equal(w.format, 'cypherdj-arr/4');
  assert.equal(w.spuren.length, 2, 'two units');
  const s = w.spuren[0];
  assert.deepEqual([s.id, s.maschine, s.art, s.geraet, s.parameter, s.noten], [spuren(rb(Z()))[0].id, 1, f.art, f.geraet, f.parameter, f.noten]);
  assert.equal(s.mzellen.length, 1);
  const a = s.mzellen[0], fa = f.mzellen[0];
  assert.deepEqual([a.pass_beats, a.regler], [fa.pass_beats, fa.regler]);
  assert.deepEqual(a.schleife, [a.einlauf]);
  // the fixture writes the overlapping offs of stream A as art 0; the unroller turns them into slides (art 2), so compare the note-ons and the seam
  assert.deepEqual(a.einlauf.n.filter((e) => e[3] === 1), fa.einlauf.n.filter((e) => e[3] === 1));
  assert.deepEqual(a.einlauf.n.at(-1), fa.einlauf.n.at(-1));
  assert.equal(a.einlauf.n.length, fa.einlauf.n.length);
  // no clips and no group envelope keys on a machine track; routing to the place's container
  assert.deepEqual(w.gruppen[0].ausgang, { art: 'dj', nr: 1 });
  assert.deepEqual(s.ausgang, { art: 'gruppe', nr: w.gruppen[0].nr });
  assert.equal(containerQuellen(rb(Z()))[0], 2);
});

test('trailing nulls are trimmed but at least one entry stays; a middle null stays', () => {
  const p0 = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  const sid = spuren(p0)[0].id;
  const leer = spielen(p0).spuren[0];
  assert.deepEqual(leer.mzellen, [null]);
  const p = lauf(p0, { befehl: 'maschine_zelle_setzen', spur_id: sid, slot: 3, zelle: Z() });
  const m = spielen(p).spuren[0].mzellen;
  assert.equal(m.length, 3);
  assert.deepEqual([m[0], m[1], m[2].pass_beats], [null, null, 4]);
});

test('a parked machine leaves no track in the playback and no mzellen anywhere', () => {
  const p = rb(Z());
  const geparkt = JSON.parse(JSON.stringify(p)); geparkt.plaetze[0] = { typ: 'leer' };   // parked as a project from before the fix holds it
  const w = spielen(geparkt);
  assert.deepEqual(w.spuren, []);
  assert.ok(!JSON.stringify(w).includes('mzellen'));
  assert.ok(!JSON.stringify(w).includes('"maschine"'));
});

test('perform drops the kit (regler) of every stream', () => {
  const p = rb(Z({ regler: { cutoff: 0.4 } }));
  assert.ok(spielen(p).spuren[0].mzellen[0].regler);
  const q = lauf(p, { befehl: 'maschine_aendern', platz: 1, perform: true });
  assert.ok(!('regler' in spielen(q).spuren[0].mzellen[0]));
});

test('a lock lane on a latched knob becomes knob triples; the latched set comes from opt.rastend by graph name', () => {
  let p = lauf(live(), { befehl: 'maschine_neu', platz: 2, typ: 'takt16' });
  const sid = spuren(p)[0].id;
  p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: sid, slot: 1, zelle: Z({ noten: [{ beat: 0, laenge: 0.25, ton: 36, vel: 100 }],
    huellkurven: [{ ziel: 'geraet.k5', punkte: [{ beat: 0, wert: 0.25 }] }] }) });
  const gefragt = [];
  const w = uebersetze(p, opt({ rastend: (g) => { gefragt.push(g); return new Set([4]); } }));
  const s = w.spuren.find((x) => x.id === sid);
  assert.equal(s.maschine, 2);
  assert.deepEqual(s.mzellen[0].einlauf.n[0], [0, 36, 100, 1, [[4, 0.25, 0]]]);
  assert.deepEqual([...new Set(gefragt)], ['takt-stimme']);
  // the same lane on a knob that is not latched is refused as the playback is built
  assert.throws(() => uebersetze(p, opt({ rastend: () => new Set([7]) })), (e) => e instanceof WiedergabeFehler && e.grund === 'huellkurve_ziel');
});

test('events over the playback cap are refused zu_viele_ereignisse', () => {
  // 257 notes in 33 beats = 514 events per list, einlauf plus schleife = 1028 per cell; 16 tracks x 16 slots = 263168 > 262144 (set as data, not through
  //   commands)
  const dicht = (i) => ({ id: `c${i}`, name: 'D', farbe: 1, art: 'midi', laenge_beats: 33,
    noten: Array.from({ length: 257 }, (_, k) => ({ id: `n${i}.${k}`, beat: k / 8, laenge: 0.0625, ton: 36 + (k % 4), vel: 100 })) });
  const p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'takt16' });
  const rastend = () => new Set();
  assert.doesNotThrow(() => uebersetze(p, opt({ rastend })));
  spuren(p).forEach((s, t) => { s.mzellen = Array.from({ length: 16 }, (_, r) => dicht(t * 16 + r)); });
  assert.throws(() => uebersetze(p, opt({ rastend })), (e) => e instanceof WiedergabeFehler && e.grund === 'zu_viele_ereignisse');
  spuren(p)[15].mzellen[15] = null;   // one cell less: 262140 events, under the cap
  assert.doesNotThrow(() => uebersetze(p, opt({ rastend })));
});

test('rastendeKnoepfe reads rastet 1 from the graph file (index = nr - 1), caches by mtime, null when unknown', (t) => {
  const dir = tmpOrdner(t);
  const reg = (nr, rastet) => ({ id: `r${nr}`, art: 'regler', nr, min: 0, max: 1, log: 0, vorgabe: 0.5, ...(rastet ? { rastet: 1 } : {}) });
  const datei = path.join(dir, 'g1.json');
  fs.writeFileSync(datei, JSON.stringify({ knoten: [reg(1, false), reg(5, true), reg(9, true), reg(9, false), reg(64, true)] }));
  assert.deepEqual([...rastendeKnoepfe('g1', dir)].sort((a, b) => a - b), [4, 63]);   // knob 9 has one node that is not latched: not latched
  assert.equal(rastendeKnoepfe('fehlt', dir), null);
  assert.equal(rastendeKnoepfe('../g1', dir), null);
  fs.writeFileSync(datei, JSON.stringify({ knoten: [reg(2, true)] }));
  fs.utimesSync(datei, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
  assert.deepEqual([...rastendeKnoepfe('g1', dir)], [1]);
});

test('a workbench module with an rb338 machine: the machine track carries id, maschine 1 and mzellen; a module without the machine stays plain', () => {
  const modul = () => { const p = neuesProjekt('m'); p.werkbank = { schema: 1 }; return p; };
  let p = lauf(modul(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: spuren(p)[0].id, slot: 1, zelle: Z() });
  const w = uebersetze(p, opt());
  const s = w.spuren.find((x) => x.id === spuren(p)[0].id);
  assert.equal(s.maschine, 1);
  assert.ok(s.mzellen[0]);
  assert.deepEqual(s.mzellen, spielen(rb(Z())).spuren[0].mzellen);   // same streams as on a place
});

test('machine offline render: a module with a machine is a /4 playback without live, carrying maschine_start', () => {
  const modul = () => { const p = neuesProjekt('m'); p.werkbank = { schema: 1 }; return p; };
  let p = lauf(modul(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: spuren(p)[0].id, slot: 1, zelle: Z() });
  const w = uebersetze(p, opt());
  assert.equal(w.format, 'cypherdj-arr/4');
  assert.equal('live' in w, false);
  assert.deepEqual(w.maschine_start, { laeufe: [[1, 0]], periode: 0 });
  assert.ok(w.gruppen.length > 0);
  assert.deepEqual(uebersetze(p, opt({ maschinenLauf: { muster: 3 } })).maschine_start, { laeufe: [[3, 0]], periode: 0 });
  assert.deepEqual(uebersetze(p, opt({ maschinenLauf: null })).maschine_start, { laeufe: [[1, 0]], periode: 0 });
});

test('machine offline render: no machine module, no maschine_start; production and live projects keep their format', () => {
  const m = neuesProjekt('m'); m.werkbank = { schema: 1 };
  const wm = uebersetze(m, opt());
  assert.equal(wm.format, 'cypherdj-arr/1');
  assert.equal('maschine_start' in wm, false);
  const prod = neuesProjekt('q');
  assert.equal('maschine_start' in uebersetze(prod, opt()), false);
  const wl = uebersetze(rb(Z()), opt());
  assert.equal(wl.live, true);
  assert.equal(wl.format, 'cypherdj-arr/4');
  assert.equal('maschine_start' in wl, false);
});
