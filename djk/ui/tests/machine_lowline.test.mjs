// LOWLINE task 14: the machine type `lowline` (one Cypher Modular track, graph lowline-stimme) and the track kind `bass`:
// knobs and lock lanes like a graph track (bk), overlap kept like the RB-338 (late end). Pure model, unroller and command tests; no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeProjekt, MAX_BK_SPUREN, MASCHINEN_TYPEN } from '../project/model.ts';
import { livePlayer } from './support/project.mjs';
import { LOWLINE_GRAPH } from '../project/model_types.ts';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { rolleZeileAus, rolleZeileAusTreffer, pruefeMaschinenZeile } from '../project/machine_ausrollen.ts';
import { spurArt, artenVon, artVonTyp, hatKnoepfe, haeltUeberlappung, SPUR_ART_WORT } from '../project/machine_kind.ts';
import { kanalAnlegenBefehle } from '../project/machine_channel_anlegen.ts';
import { ketteZuAbschnitten, fensterNoten, maschineZuArrangement, TYP_WORT } from '../project/machine_arrangement.ts';
import { maschineInsLive, maschineAlsModul } from '../project/machine_module.ts';
import { leseMaschinenText, maschinenTextBefehle, schreibeMusterText } from '../project/machine_text.ts';

const lowline = { typ: 'lowline', raster: 'takt' };
const takt = { typ: 'takt16', raster: 'takt' };
const rb = { typ: 'rb338', raster: 'takt' };
const frei = { typ: 'frei', raster: 'takt' };
const LATCHED = [24, 25, 26, 27, 28, 29, 30];     // k25..k31, the latched knobs of the voice (indices 0..63)
const info = (rast = LATCHED) => ({ rastend: () => new Set(rast) });
let nr = 0;
const note = (beat, laenge, ton, vel = 100, extra = {}) => ({ id: `n${++nr}`, beat, laenge, ton, vel, ...extra });
const zelle = (noten, extra = {}) => ({ id: `c${++nr}`, name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, noten, ...extra });
const liste = (m, z, i = info()) => rolleZeileAus(m, [z], i).strom[0].einlauf.n;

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

test('maschine_neu lowline on place 2: group MACHINE B, one track B.1 with the voice graph, kind bass, 16 empty cells', () => {
  const p = lauf(live(), { befehl: 'maschine_neu', platz: 2, typ: 'lowline' });
  valide(p);
  const g = gruppeAn(p, 2);
  assert.equal(g.name, 'MACHINE B');
  assert.deepEqual(g.maschine, { typ: 'lowline', raster: 'takt' });
  const sp = spurenVon(p, g);
  assert.equal(sp.length, 1);
  assert.equal(sp[0].name, 'B.1');
  assert.equal(sp[0].geraet.art, 'intern');
  assert.equal(sp[0].geraet.name, 'bk');
  assert.equal(sp[0].geraet.graph, 'lowline-stimme');
  assert.equal(LOWLINE_GRAPH, 'lowline-stimme');
  assert.equal(spurArt(sp[0]), 'bass');
  assert.deepEqual(artenVon(g.maschine, sp), ['bass']);
  assert.equal(sp[0].mzellen.length, 16);
  assert.ok(sp[0].mzellen.every((z) => z === null));
  assert.ok(MASCHINEN_TYPEN.includes('lowline'));
});

test('a lowline machine takes no track list, and a typ outside the list is refused with the new text', () => {
  assert.equal(grund(() => lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'lowline', spuren: ['rb338'] })).grund, 'argument_ungueltig');
  const e = grund(() => lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'bassgrid' }));
  assert.equal(e.grund, 'argument_ungueltig');
  assert.match(e.detail, /'rb338', 'takt16', 'lowline', 'rawline' or 'frei' expected/);
});

test('four lowline machines count four against MAX_BK_SPUREN (32), not sixteen each', () => {
  let p = live();
  for (const platz of [1, 2, 3, 4]) p = lauf(p, { befehl: 'maschine_neu', platz, typ: 'lowline' });
  valide(p);
  assert.equal(bkSpuren(p), 4);
  assert.equal(MAX_BK_SPUREN, 32);
  // 31 used by two free boxes: one more lowline machine fits; at 32 it is refused zu_viele_bk and the text names the one track
  const box = (n) => ({ typ: 'frei', spuren: Array(n).fill('bk:takt-stimme') });
  const q = lauf(live(), { befehl: 'maschine_neu', platz: 1, ...box(16) }, { befehl: 'maschine_neu', platz: 2, ...box(15) });
  assert.equal(bkSpuren(q), 31);
  assert.equal(bkSpuren(lauf(q, { befehl: 'maschine_neu', platz: 3, typ: 'lowline' })), 32);
  const voll = lauf(live(), { befehl: 'maschine_neu', platz: 1, ...box(16) }, { befehl: 'maschine_neu', platz: 2, ...box(16) });
  const e = grund(() => lauf(voll, { befehl: 'maschine_neu', platz: 3, typ: 'lowline' }));
  assert.equal(e.grund, 'zu_viele_bk');
  assert.match(e.detail, /a lowline machine takes 1 Cypher Modular track; 32 of 32 are used/);
});

test('kinds and predicates: bass has the knobs of a graph track and the overlap of an RB-338 unit', () => {
  assert.equal(spurArt({ geraet: { art: 'intern', name: 'bk', graph: 'lowline-stimme' } }), 'bass');
  assert.equal(spurArt({ geraet: { art: 'intern', name: 'bk', graph: 'takt-stimme' } }), 'bk');
  assert.equal(spurArt({ geraet: { art: 'intern', name: 'rb338' } }), 'rb');
  assert.equal(artVonTyp({ typ: 'lowline' }), 'bass');
  assert.equal(artVonTyp({ typ: 'takt16' }), 'bk');
  assert.equal(artVonTyp({ typ: 'rb338' }), 'rb');
  assert.deepEqual(['rb', 'bk', 'bass'].map(hatKnoepfe), [false, true, true]);
  assert.deepEqual(['rb', 'bk', 'bass'].map(haeltUeberlappung), [true, false, true]);
  assert.equal(SPUR_ART_WORT.bass, 'LOWLINE or RAWLINE bass track');
  // a track of a free box that plays the voice graph is bass as well; a track without a device follows the old rule of its machine type
  const spuren = [{ geraet: { art: 'intern', name: 'bk', graph: 'lowline-stimme' } }, { geraet: { art: 'intern', name: 'bk', graph: 'x' } }, {}];
  assert.deepEqual(artenVon(frei, spuren), ['bass', 'bk', 'bk']);
  assert.deepEqual(artenVon(lowline, [{}]), ['bass']);
  assert.deepEqual(artenVon(rb, [{}, {}]), ['rb', 'rb']);
  const p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'frei', spuren: ['bk:lowline-stimme', 'bk:takt-stimme', 'rb338'] });
  valide(p);
  const g = gruppeAn(p, 1);
  assert.deepEqual(artenVon(g.maschine, spurenVon(p, g)), ['bass', 'bk', 'rb']);
});

test('a bass track keeps an overlapping note: late end (art 2) into another pitch like the RB-338, a TAKT track cuts', () => {
  const z = () => zelle([note(0, 1.5, 36), note(1, 0.5, 43)]);
  const bass = liste(lowline, z());
  // the bass track carries the derived slide-time point (k31, Task 17) on each note-on; without it the events are those of an RB-338 unit
  assert.deepEqual(bass, [[0, 36, 100, 1, [[30, 0.075, 0]]], [1, 43, 100, 1, [[30, 0.225, 0]]], [1, 36, 0, 2], [1.5, 43, 0, 0]]);
  assert.deepEqual(bass.map((e) => e.slice(0, 4)), liste(rb, z()), 'the same events as an RB-338 unit');
  assert.deepEqual(liste(takt, z()), [[0, 36, 100, 1], [1, 36, 0, 0], [1, 43, 100, 1], [1.5, 43, 0, 0]], 'bk: cut with a plain off, unchanged');
  // the hit lists (arrangement and playback of the hits) keep the length too
  const hits = (m) => rolleZeileAusTreffer(m, [z()], info()).spuren[0].einlauf.n.map((h) => [h.beat, h.laenge]);
  assert.deepEqual(hits(lowline), [[0, 1.5], [1, 0.5]]);
  assert.deepEqual(hits(takt), [[0, 1], [1, 0.5]]);
  // the same pitch at the next start is a retrigger on the RB-338; bass follows it (off before on)
  const gleich = zelle([note(0, 0.5, 60), note(0.25, 0.5, 60)]);
  assert.deepEqual(liste(lowline, gleich).filter((e) => e[0] === 0.25).map((e) => e[3]), [0, 1]);
});

test('a bass track takes lock lanes on its latched knobs like bk; a lock on k9, k10, k23 or k24 is refused huellkurve_ziel', () => {
  const lane = (k) => ({ huellkurven: [{ ziel: `geraet.k${k}`, punkte: [{ beat: 0, wert: 1, form: 'sprung' }, { beat: 1, wert: 0, form: 'sprung' }] }] });
  const z = (k) => zelle([note(0, 0.5, 36), note(1, 0.5, 38)], lane(k));
  const ev = liste(lowline, z(25));
  assert.deepEqual(ev[0], [0, 36, 100, 1, [[24, 1, 0], [30, 0.075, 0]]]);              // k31: the derived slide time rides along (Task 17)
  assert.deepEqual(ev.find((e) => e[0] === 1 && e[3] === 1), [1, 38, 100, 1, [[24, 0, 0], [30, 0.075, 0]]]);
  for (const k of [9, 10, 23, 24]) {
    const f = pruefeMaschinenZeile(lowline, [z(k)], info());     // the latched set of the voice does not hold them
    assert.equal(f?.grund, 'huellkurve_ziel', `k${k}`);
    assert.match(f.text, /not a latched knob/);
  }
  // an RB-338 track still refuses every lane, a TAKT track works as before
  assert.equal(pruefeMaschinenZeile(rb, [z(25)], info())?.grund, 'huellkurve_ziel');
  assert.equal(pruefeMaschinenZeile(takt, [z(25)], info()), null);
});

test('a bass track in a free box is bass for the lock check as well (kinds come from the device)', () => {
  const arten = ['bass', 'rb'];
  const mi = { rastend: () => new Set(LATCHED), arten };
  const lane = { huellkurven: [{ ziel: 'geraet.k25', punkte: [{ beat: 0, wert: 0.5, form: 'sprung' }] }] };
  assert.equal(pruefeMaschinenZeile(frei, [zelle([note(0, 1, 36)], lane), null], mi), null);
  assert.equal(pruefeMaschinenZeile(frei, [null, zelle([note(0, 1, 36)], lane)], mi)?.grund, 'huellkurve_ziel');
  const r = rolleZeileAus(frei, [zelle([note(0, 1, 36), note(0.5, 0.25, 38)]), zelle([note(0, 1, 36), note(0.5, 0.25, 38)])], mi);
  const art0 = (s) => s.einlauf.n.filter((e) => e[0] === 0.5 && e[3] !== 1).map((e) => e[3]);
  assert.deepEqual([art0(r.strom[0]), art0(r.strom[1])], [[2], [2]], 'both slide into another pitch');
  // through the machine command: a cell with a lock lane on k25 is accepted on the bass track of a free box and refused on an RB-338 track
  let p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'frei', spuren: ['bk:lowline-stimme', 'rb338'] });
  const sp = spurenVon(p, gruppeAn(p, 1));
  const zeile = { name: 'A', farbe: 1, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 1, ton: 36, vel: 100 }], ...lane };
  p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: sp[0].id, slot: 1, zelle: zeile });
  const e = grund(() => lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: sp[1].id, slot: 1, zelle: zeile }));
  assert.equal(e.grund, 'argument_ungueltig');     // the clip check of an RB-338 track knows no k25 target at all
  assert.match(e.detail, /geraet\.k25 is not an envelope target/);
});

test('a held drone note on a bass track keeps its lock lanes on k25..k30 and is not refused (k31 is derived)', () => {
  const punkte = (w) => [{ beat: 0, wert: w, form: 'sprung' }];
  const huell = LATCHED.slice(0, 6).map((i, n) => ({ ziel: `geraet.k${i + 1}`, punkte: punkte((n + 1) / 10) }));
  const z = zelle([note(0, 4, 33)], { huellkurven: huell });          // one note over the whole cell
  assert.equal(pruefeMaschinenZeile(lowline, [z], info()), null);
  const ev = liste(lowline, z);
  assert.deepEqual(ev.map((e) => e.slice(0, 4)), [[0, 33, 100, 1], [4, 33, 0, 0]]);
  const erwartet = [...LATCHED.slice(0, 6).map((i, n) => [i, (n + 1) / 10, 0]), [30, 0.6, 0]];
  assert.deepEqual(ev[0][4], erwartet, 'six lanes and the derived slide time arrive with the note-on');
  // the same through a free box with the voice as one of its tracks
  assert.equal(pruefeMaschinenZeile(frei, [zelle([note(0, 4, 33)], { huellkurven: huell })], { ...info(), arten: ['bass'] }), null);
  // a drone longer than the cell ends at the cell end with a plain off (the same pitch starts again with the next pass)
  const lang = liste(lowline, zelle([note(0, 6, 33)], { huellkurven: huell }));
  assert.deepEqual(lang.map((e) => e.slice(0, 4)), [[0, 33, 100, 1], [4, 33, 0, 0]]);
});

test('model check: a lowline machine has exactly one member track with the voice graph', () => {
  const p0 = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'lowline' });
  assert.equal(fehler(p0), null);
  const mut = (f) => { const p = JSON.parse(JSON.stringify(p0)); f(p, p.spuren.find((s) => s.mzellen), p.gruppen.find((g) => g.maschine)); return fehler(p); };
  assert.match(mut((p, unit) => { unit.geraet.graph = 'takt-stimme'; }), /lowline-stimme/);
  assert.match(mut((p, unit) => { unit.geraet = { art: 'intern', name: 'rb338', parameter: {} }; }), /lowline-stimme/);
  assert.match(mut((p, unit, machine) => { machine.maschine.typ = 'x'; }), /'rb338', 'takt16', 'lowline', 'rawline' or 'frei' expected/);
  assert.match(mut((p, unit) => {
    const s = JSON.parse(JSON.stringify(unit)); s.id = 's20'; s.nr = 20; s.name = 'M1.2'; s.mzellen[0] = null; p.spuren.push(s);
  }), /exactly 1 member track/);
});

test('strips: a lowline machine gets the master stages and the delay return, no track stages (the voice has its own filter and drive)', () => {
  const p = lauf(live(), { befehl: 'maschine_neu', platz: 3, typ: 'lowline' });
  valide(p);
  const g = gruppeAn(p, 3);
  assert.deepEqual(g.inserts.map((i) => i.art), ['saett', 'eq', 'komp']);
  assert.deepEqual(g.inserts.map((i) => i.an), [false, false, false]);
  assert.deepEqual(p.returns.map((r) => [r.name, r.gruppe === g.id]), [['DELAY 3', true]]);
  assert.ok(spurenVon(p, g).every((s) => !(s.inserts ?? []).length), 'the track has no insert');
  assert.deepEqual(kanalAnlegenBefehle(p, g), [], 'idempotent');
});

test('arrangement: the group word, lock curves on the bass track, and the window keeps the overlap', () => {
  assert.equal(TYP_WORT.lowline, 'LOWLINE');
  const spur = (z, graph) => ({ id: 's1', name: 'M1.1', geraet: { art: 'intern', name: 'bk', graph }, mzellen: [z, ...Array(15).fill(null)] });
  const z = zelle([note(0, 1.5, 36), note(1, 0.5, 43)]);
  const fenster = (m, graph) => {
    const sp = [spur(z, graph)];
    return fensterNoten(m, sp, ketteZuAbschnitten(m, sp, [1]), info())[0].fenster[0].noten.map((n) => [n.beat, n.laenge]);
  };
  assert.deepEqual(fenster(lowline, 'lowline-stimme'), [[0, 1.5], [1, 0.5]], 'bass: the overlap stays (slide)');
  assert.deepEqual(fenster(takt, 'takt-stimme'), [[0, 1], [1, 0.5]], 'bk: cut at the next start');
  // a lock lane becomes a relative envelope on the arrangement track
  const lane = { huellkurven: [{ ziel: 'geraet.k25', punkte: [{ beat: 0, wert: 0.8, form: 'sprung' }] }] };
  let p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'lowline' });
  const sp = spurenVon(p, gruppeAn(p, 1));
  p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: sp[0].id, slot: 1,
    zelle: { name: 'A', farbe: 1, art: 'midi', laenge_beats: 4, ...lane,
      noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }, { beat: 2, laenge: 0.5, ton: 38, vel: 100 }] } });
  const g = gruppeAn(p, 1);
  const q = { maschine: g.maschine, spuren: spurenVon(p, g), name: 'Live A' };
  const r = maschineZuArrangement(neuesProjekt('arr'), q, ketteZuAbschnitten(q.maschine, q.spuren, [1]), { rastend: () => new Set(LATCHED) });
  const ziel = fuehreListeAus(neuesProjekt('arr'), r.befehle).projekt;
  const clip = ziel.spuren.find((s) => s.name === 'T1').clips[0];
  const k = clip.huellkurven.find((h) => h.ziel === 'geraet.k25');
  assert.ok(k, 'the lane reached the clip');
  assert.deepEqual(k.punkte.map((x) => [x.beat, x.wert]), [[0, 0.3], [2, 0.3]]);
  assert.ok(ziel.gruppen.some((x) => x.name.startsWith('LOWLINE ')), JSON.stringify(ziel.gruppen.map((x) => x.name)));
});

test('TO DECK and TO STUDIO copy a lowline machine with its cells', () => {
  const modul = neuesProjekt('mod'); modul.werkbank = { schema: 1 };
  let m = lauf(modul, { befehl: 'maschine_neu', platz: 1, typ: 'lowline' });
  const s = m.spuren.find((x) => x.mzellen);
  m = lauf(m, { befehl: 'maschine_zelle_setzen', spur_id: s.id, slot: 1,
    zelle: { name: 'A', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }] } });
  const { projekt, bericht } = maschineInsLive(live(), m, 2);
  valide(projekt);
  assert.equal(bericht.zellen, 1);
  const g = gruppeAn(projekt, 2);
  assert.equal(g.maschine.typ, 'lowline');
  assert.deepEqual(spurenVon(projekt, g).map((x) => [x.name, x.geraet.graph]), [['B.1', 'lowline-stimme']]);
  const zurueck = maschineAlsModul(Object.assign(neuesProjekt('leer'), { werkbank: { schema: 1 } }), projekt, 2);
  valide(zurueck);
  assert.equal(zurueck.gruppen.find((x) => x.maschine).maschine.typ, 'lowline');
});

test('text round trip: a lock lane k25 (accent) on a lowline cell and on a bass track in a free box is written as werte acc and read back', () => {
  const huell = [{ ziel: 'geraet.k25', punkte: [{ beat: 0, wert: 0, form: 'linear' }, { beat: 1, wert: 1, form: 'sprung' }] }];
  const noten = [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }, { beat: 1, laenge: 0.5, ton: 38, vel: 100 }];
  const rund = (typ, spuren) => {
    let p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ, ...(spuren ? { spuren } : {}) });
    const sp = spurenVon(p, gruppeAn(p, 1))[0];
    p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: sp.id, slot: 1,
      zelle: { name: 'A', farbe: 1, art: 'midi', laenge_beats: 4, noten, huellkurven: huell } });
    const text = schreibeMusterText(p, 1, 1);
    assert.match(text, /^werte acc /m, text);
    const befehle = maschinenTextBefehle(p, 1, text);
    assert.ok(Array.isArray(befehle), JSON.stringify(befehle));
    const k = befehle[0].zelle.huellkurven.find((h) => h.ziel === 'geraet.k25');
    assert.deepEqual(k.punkte.map((x) => [x.beat, x.wert]), [[0, 0], [1, 1]]);
  };
  rund('lowline');
  rund('frei', ['bk:lowline-stimme', 'rb338']);
});

test('text: werte k<n> is still refused on an RB-338 unit, also in a free box, naming the kinds that have lock lanes', () => {
  const t = 'muster 1\nspur 1\nnoten a 1/16 c1\nwerte k3 1/16 .5\n';
  assert.match(leseMaschinenText(t, 'rb338', 1, ['rb']).text, /lock lanes exist on a takt16 only/);
  const f = leseMaschinenText(t, 'frei', 1, ['rb']);
  assert.match(f.text, /lock lanes exist on a Cypher Modular track or a LOWLINE or RAWLINE bass track only/);
  assert.ok(Array.isArray(leseMaschinenText(t, 'frei', 1, ['bass'])));
});
