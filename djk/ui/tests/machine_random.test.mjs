// RAWLINE task 17: random and mutate for bass cells (spec 3.2 / 5, [D20]). The pure module (project/machine_random.ts) and the two commands
// `maschine_zufall` and `maschine_mutiere`. The tables [D20] are compared with rawline_vorgaben.py.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { Verlauf, aendere, rueckgaengig } from '../project/history.ts';
import { MASCHINE_LABEL } from '../project/commands_machine.ts';
import { ZUFALL_D20, ZUFALL_MODI, MOLL_PENTATONIK, zufallsMuster, prng } from '../project/machine_random.ts';
import { rolleZeileAusTreffer } from '../project/machine_ausrollen.ts';
import { tmpOrdner } from './support/project.mjs';

const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const live = () => { const p = neuesProjekt('live'); p.live = true; p.plaetze = [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' },
  { typ: 'leer' }]; return p; };
const neu = (typ = 'rawline') => lauf(live(), { befehl: 'maschine_neu', platz: 1, typ });
const kopie = (x) => JSON.parse(JSON.stringify(x));
const valide = (p) => { const u = pruefeProjekt(kopie(p)); assert.ok('projekt' in u, JSON.stringify(u)); };
const spur1 = (p) => p.spuren.find((s) => s.mzellen);
const zelleVon = (p, slot = 1) => spur1(p).mzellen[slot - 1];
const fehler = (p, ...b) => { try { fuehreListeAus(p, b); } catch (e) { assert.ok(e instanceof BefehlFehler, String(e));
  return e; } return assert.fail('not refused'); };
const setze = (p, z, slot = 1) => lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: spur1(p).id, slot, zelle: z });
const zufall = (p, seed, modus, extra = {}) => lauf(p, { befehl: 'maschine_zufall', spur_id: spur1(p).id, slot: 1, seed, modus, ...extra });
const mutiere = (p, seed, extra = {}) => lauf(p, { befehl: 'maschine_mutiere', spur_id: spur1(p).id, slot: 1, seed, ...extra });
const pc = (t) => ((t % 12) + 12) % 12;
const bahn = (z, k) => (z.huellkurven ?? []).find((h) => h.ziel === `geraet.k${k}`);
const wertBei = (z, k, beat) => bahn(z, k)?.punkte.find((q) => Math.abs(q.beat - beat) < 1e-6)?.wert;
const schrittVon = (z, i, sb = 0.25) => {
  const n = z.noten.find((x) => Math.abs(x.beat - i * sb) < 1e-6);
  return n ? { ton: n.ton, acc: wertBei(z, 25, n.beat) ?? 0, slide: wertBei(z, 26, n.beat) ?? 0, laenge: n.laenge } : null;
};
const alleSchritte = (z, sb = 0.25) => Array.from({ length: Math.round(z.laenge_beats / sb) }, (_, i) => schrittVon(z, i, sb));
const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const basis = (extra = {}) => ({ name: 'A', farbe: 3, art: 'midi', laenge_beats: 4, noten: [], ...extra });
// a 16 step cell with a note on every step (pitch 36 + i % 5), accent on every 4th step, slide on step 2, with the six lanes of lowline or the two of rawline
const volleZelle = (sb = 0.25, n = 16) => {
  const noten = Array.from({ length: n }, (_, i) => ({ beat: i * sb, laenge: sb / 2, ton: 36 + (i % 5), vel: 100 }));
  const lane = (k, f) => ({ ziel: `geraet.k${k}`, punkte: noten.map((x, i) => ({ beat: x.beat, wert: f(i), form: 'sprung' })) });
  return basis({ laenge_beats: n * sb, noten, huellkurven: [lane(25, (i) => (i % 4 === 0 ? 1 : 0)), lane(26, (i) => (i === 2 ? 1 : 0))],
    ...(sb !== 0.25 ? { schritt: sb } : {}) });
};

test('[D20] table agrees with rawline_vorgaben.py', () => {
  const py = readFileSync(path.join(import.meta.dirname, '..', '..', 'instruments', 'modular_dsp', 'rawline_vorgaben.py'), 'utf8');
  const zeile = /^ZUFALL_D20 = \{(.*)\}$/m.exec(py);
  assert.ok(zeile, 'ZUFALL_D20 in rawline_vorgaben.py');
  const pyWerte = Object.fromEntries([...zeile[1].matchAll(/"(\w+)":\s*([0-9.]+)/g)].map((m) => [m[1], Number(m[2])]));
  const modi = /"modi":\s*\(([^)]*)\)/.exec(zeile[1])[1].match(/"(\w+)"/g).map((s) => s.replace(/"/g, ''));
  assert.deepEqual([...ZUFALL_MODI], modi);
  for (const k of Object.keys(pyWerte)) assert.equal(ZUFALL_D20[k], pyWerte[k], k);
  assert.deepEqual(Object.keys(ZUFALL_D20).sort(), Object.keys(pyWerte).sort());
});

test('labels of the two commands', () => {
  assert.equal(MASCHINE_LABEL.maschine_zufall, 'Random pattern');
  assert.equal(MASCHINE_LABEL.maschine_mutiere, 'Mutate pattern');
});

test('same seed, same cell (bytes); another seed, another cell', () => {
  const a = zelleVon(zufall(neu(), 7, 'alles'));
  const b = zelleVon(zufall(neu(), 7, 'alles'));
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.notEqual(JSON.stringify(zelleVon(zufall(neu(), 8, 'alles'))), JSON.stringify(a));
  const m1 = zelleVon(mutiere(zufall(neu(), 7, 'alles'), 3));
  const m2 = zelleVon(mutiere(zufall(neu(), 7, 'alles'), 3));
  assert.equal(JSON.stringify(m1), JSON.stringify(m2));
});

test('an empty slot gets a new cell (16 steps, valid project); the cell fields of an existing cell stay', () => {
  let p = zufall(neu(), 1, 'alles');
  valide(p);
  const z = zelleVon(p);
  assert.equal(z.laenge_beats, 4);
  assert.equal(z.art, 'midi');
  p = setze(neu(), volleZelle(0.5, 8), 1);
  p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: spur1(p).id, slot: 1, zelle: { ...zelleVon(p), richtung: 'bwd', tempo_faktor: 2, swing: 60,
    name: 'keep' } });
  const q = zelleVon(zufall(p, 5, 'alles'));
  assert.deepEqual([q.name, q.richtung, q.tempo_faktor, q.swing, q.schritt, q.laenge_beats], ['keep', 'bwd', 2, 60, 0.5, 4]);
  assert.ok(q.noten.every((n) => Math.abs(n.beat / 0.5 - Math.round(n.beat / 0.5)) < 1e-9), 'notes on the 1/8 grid of the cell');
  valide(zufall(p, 5, 'alles'));
});

test('modes change only their parts', () => {
  const p0 = setze(neu(), volleZelle());
  const vor = zelleVon(p0);
  // akzente: notes (id, beat, ton) untouched, the lanes new
  const a = zelleVon(zufall(p0, 11, 'akzente'));
  assert.deepEqual(a.noten.map((n) => [n.id, n.beat, n.ton]), vor.noten.map((n) => [n.id, n.beat, n.ton]));
  assert.ok(!gleich(bahn(a, 25), bahn(vor, 25)) || !gleich(bahn(a, 26), bahn(vor, 26)), 'the accent or slide lane changed');
  // noten: the lane value of every step that has a note before and after stays; pitches are new
  const n = zelleVon(zufall(p0, 11, 'noten'));
  assert.ok(!gleich(n.noten.map((x) => x.ton), vor.noten.map((x) => x.ton)));
  const wasBleibt = [...Array(16).keys()].filter((i) => schrittVon(n, i));
  assert.ok(wasBleibt.length > 0 && wasBleibt.length < 16, 'some steps rest');
  for (const i of wasBleibt) {
    assert.equal(schrittVon(n, i).acc, schrittVon(vor, i).acc, `accent of step ${i} stays`);
    assert.equal(schrittVon(n, i).slide, schrittVon(vor, i).slide, `slide of step ${i} stays`);
  }
  // alles changes both
  const al = zelleVon(zufall(p0, 11, 'alles'));
  assert.ok(!gleich(al.noten.map((x) => x.ton), vor.noten.map((x) => x.ton)));
  assert.ok(!gleich(alleSchritte(al).map((s) => s && [s.acc, s.slide]), alleSchritte(vor).map((s) => s && [s.acc, s.slide])));
});

test('every note has a lane point in every profile lane (rawline 2, lowline 6) after random and mutate; the project is valid', () => {
  for (const [typ, lanen] of [['rawline', [25, 26]], ['lowline', [25, 26, 27, 28, 29, 30]]]) {
    for (const modus of ['noten', 'akzente', 'alles']) {
      let p = zufall(neu(typ), 21, modus);
      p = mutiere(p, 4);
      valide(p);
      const z = zelleVon(p);
      for (const k of lanen) for (const n of z.noten) assert.notEqual(wertBei(z, k, n.beat), undefined, `${typ} ${modus} k${k} @${n.beat}`);
      for (const k of lanen) assert.equal(bahn(z, k).punkte.length, z.noten.length, `${typ} ${modus} k${k}: no point without a note`);
    }
  }
});

test('densities over 10 000 steps are within +-2 % of [D20]', () => {
  const pool = [36, 39, 41, 43, 46];
  const s = zufallsMuster(12345, 'alles', { schritte: 10000, tonvorrat: pool, wurzelErzwingen: false });
  assert.equal(s.length, 10000);
  const noten = s.filter((x) => x.an);
  const anteil = (x, von) => x / von;
  assert.ok(Math.abs(anteil(s.length - noten.length, s.length) - ZUFALL_D20.pause) < 0.02, `pause ${(s.length - noten.length) / s.length}`);
  assert.ok(Math.abs(anteil(noten.filter((x) => x.acc).length, noten.length) - ZUFALL_D20.accent) < 0.02, 'accent');
  assert.ok(Math.abs(anteil(noten.filter((x) => x.slide).length, noten.length) - ZUFALL_D20.slide) < 0.02, 'slide');
  assert.ok(Math.abs(anteil(noten.filter((x) => x.okt !== 0).length, noten.length) - ZUFALL_D20.oktave) < 0.02, 'octave');
  assert.ok(noten.every((x) => pool.includes(x.ton - 12 * x.okt)));
  assert.ok(noten.some((x) => x.okt === 1) && noten.some((x) => x.okt === -1));
  // all three modes draw the same plan from one seed
  assert.deepEqual(zufallsMuster(5, 'noten', { schritte: 16, tonvorrat: pool }), zufallsMuster(5, 'akzente', { schritte: 16, tonvorrat: pool }));
  const r = prng(1); const w = [r(), r()];
  assert.ok(w.every((x) => x >= 0 && x < 1) && w[0] !== w[1]);
});

test('pitches: inside the studio key when one is set, else minor pentatonic on the root of the cell (first note, default C)', () => {
  const mitTonart = (g, skala) => lauf(neu(), { befehl: 'tonart_setzen', grundton: g, skala });
  for (const seed of [1, 2, 3, 4, 5]) {
    const z = zelleVon(zufall(mitTonart(2, 'dorian'), seed, 'alles'));
    const klassen = new Set([0, 2, 3, 5, 7, 9, 10].map((s) => pc(2 + s)));
    assert.ok(z.noten.length > 4 && z.noten.every((n) => klassen.has(pc(n.ton))), `seed ${seed}: ${z.noten.map((n) => n.ton)}`);
  }
  for (const seed of [1, 2, 3]) {
    const z = zelleVon(zufall(neu(), seed, 'noten'));
    assert.ok(z.noten.every((n) => MOLL_PENTATONIK.includes(pc(n.ton))), 'C minor pentatonic');
    assert.equal(pc(z.noten[0].ton), 0, 'the first note is the root');
  }
  // a cell whose first note is F: pentatonic on F
  const f = basis({ noten: [{ beat: 0, laenge: 0.125, ton: 41, vel: 100 }] });
  const z = zelleVon(zufall(setze(neu(), f), 9, 'noten'));
  assert.ok(z.noten.every((n) => [0, 3, 5, 7, 10].map((s) => pc(41 + s)).includes(pc(n.ton))), z.noten.map((n) => n.ton).join());
});

test('mutate changes 20 % +-1 step of 16 and keeps lane points on every note; the other steps stay', () => {
  for (const typ of ['rawline', 'lowline']) {
    for (let seed = 1; seed <= 20; seed++) {
      const p0 = zufall(neu(typ), 100 + seed, 'alles');
      const vor = zelleVon(p0);
      const nach = zelleVon(mutiere(p0, seed));
      const a = alleSchritte(vor), b = alleSchritte(nach);
      const geaendert = a.filter((x, i) => !gleich(x, b[i])).length;
      // rule: every chosen step changes itself and, on rawline, at most ONE direct neighbour (the predecessor re-lengthed to follow the lock on the
      // next note); on top the seam repair may touch the first note's lock and the last note's length (2). 20 % of 16 steps = 3 chosen.
      assert.ok(geaendert >= 2 && geaendert <= 2 * 3 + 2, `${typ} seed ${seed}: ${geaendert} steps changed`);
      for (const k of [25, 26]) for (const n of nach.noten) assert.notEqual(wertBei(nach, k, n.beat), undefined);
    }
  }
  // strength is a share of the steps; 1 changes (nearly) all, an own strength is honoured
  const p0 = zufall(neu(), 3, 'alles');
  const a = alleSchritte(zelleVon(p0)), b = alleSchritte(zelleVon(mutiere(p0, 5, { staerke: 0.5 })));
  const diff = a.filter((x, i) => !gleich(x, b[i])).length;
  assert.ok(diff >= 8 && diff <= 2 * 8 + 2, `${diff} steps changed`);   // 8 chosen, each at most one re-lengthed neighbour, plus the seam repair (2)
});

test('mutate respects schleife (a covered step is not touched, the rolling note keeps its field); random noten/alles writes new notes without it; the step ' +
  'rate is the cell step', () => {
  // a note with L4 on step 0 covers steps 1..3; steps 4.. are free
  const noten = Array.from({ length: 8 }, (_, i) => ({ beat: i * 0.5, laenge: 0.25, ton: 36 + i, vel: 100, ...(i === 0 ? { schleife: 4 } : {}) }));
  const lane = (k) => ({ ziel: `geraet.k${k}`, punkte: noten.map((x) => ({ beat: x.beat, wert: 0, form: 'sprung' })) });
  const z0 = basis({ laenge_beats: 4, schritt: 0.5, noten, huellkurven: [lane(25), lane(26)] });
  // with 1/8 steps the cell has 8 steps, the roll covers steps 0..3 -> steps 1, 2, 3 are silent
  const p0 = setze(neu(), z0);
  for (let seed = 1; seed <= 30; seed++) {
    const z = zelleVon(mutiere(p0, seed, { staerke: 0.3 }));
    assert.equal(z.schritt, 0.5);
    for (const i of [1, 2, 3]) assert.deepEqual(schrittVon(z, i, 0.5), schrittVon(z0, i, 0.5), `seed ${seed}: covered step ${i}`);
    const quelle = z.noten.find((n) => n.beat === 0);
    if (quelle) assert.equal(quelle.schleife, 4, 'the roll stays unless the source note itself was removed');
    valide(mutiere(p0, seed));
  }
  // random on 1/8 steps: 8 steps, notes on the 1/8 grid
  const r = zelleVon(zufall(p0, 4, 'noten'));
  assert.ok(r.noten.length <= 8 && r.noten.every((n) => Math.abs(n.beat * 2 - Math.round(n.beat * 2)) < 1e-9));
  // the step rate 1/16t: 12 steps in 2 beats
  const t = zelleVon(zufall(setze(neu(), basis({ laenge_beats: 2, schritt: 1 / 6, noten: [] })), 2, 'alles'));
  assert.ok(t.noten.length > 0 && t.noten.every((n) => Math.abs(n.beat * 6 - Math.round(n.beat * 6)) < 1e-6 && n.beat < 2));
  valide(setze(neu(), t));
});

test('a random cell unrolls on the machine (profile lanes accepted, no refusal)', () => {
  for (const typ of ['rawline', 'lowline']) {
    const p = zufall(neu(typ), 17, 'alles');
    const g = p.gruppen.find((x) => x.maschine);
    const f = rolleZeileAusTreffer(g.maschine, [zelleVon(p)], { rastend: () => new Set([24, 25, 26, 27, 28, 29, 30]), graphen: [spur1(p).geraet.graph] });
    assert.ok(f.spuren[0].einlauf.n.length > 0, typ);
  }
});

test('slide notes overlap the next start (the voice glides there); notes without slide do not', () => {
  const z = zelleVon(zufall(neu(), 2, 'alles'));
  const sorted = [...z.noten].sort((a, b) => a.beat - b.beat);
  let gleiter = 0;
  sorted.forEach((n, i) => {
    const ueber = i + 1 < sorted.length && n.beat + n.laenge > sorted[i + 1].beat + 1e-9;
    // rawline: the lock sits on the TARGET note (the one reached into), not on the source
    const s = i + 1 < sorted.length && wertBei(z, 26, sorted[i + 1].beat) >= 0.5;
    assert.equal(ueber, s, `note at ${n.beat}`);
    if (s) gleiter++;
  });
  assert.ok(gleiter > 0);
});

test('accent writes velocity 127 on rawline and on lowline (a MIDI file of the cell keeps the accent)', () => {
  for (const [typ, vel] of [['rawline', 127], ['lowline', 127]]) {
    const z = zelleVon(zufall(neu(typ), 6, 'alles'));
    const acc = z.noten.filter((n) => wertBei(z, 25, n.beat) >= 0.5);
    assert.ok(acc.length > 0);
    assert.ok(acc.every((n) => n.vel === vel), typ);
    assert.ok(z.noten.filter((n) => wertBei(z, 25, n.beat) < 0.5).every((n) => n.vel === 100));
  }
});

test('refusals: other track kinds, bad arguments, empty slot for mutate, unknown field', () => {
  const t16 = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'takt16' });
  assert.equal(fehler(t16, { befehl: 'maschine_zufall', spur_id: spur1(t16).id, slot: 1, seed: 1, modus: 'alles' }).grund, 'argument_ungueltig');
  const rb = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  assert.equal(fehler(rb, { befehl: 'maschine_mutiere', spur_id: spur1(rb).id, slot: 1, seed: 1 }).grund, 'argument_ungueltig');
  const p = neu();
  const id = spur1(p).id;
  assert.equal(fehler(p, { befehl: 'maschine_zufall', spur_id: id, slot: 1, seed: 1, modus: 'viel' }).grund, 'argument_ungueltig');
  assert.equal(fehler(p, { befehl: 'maschine_zufall', spur_id: id, slot: 1, seed: 1.5, modus: 'alles' }).grund, 'argument_ungueltig');
  assert.equal(fehler(p, { befehl: 'maschine_zufall', spur_id: id, slot: 1, modus: 'alles' }).grund, 'argument_ungueltig');
  assert.equal(fehler(p, { befehl: 'maschine_zufall', spur_id: id, slot: 17, seed: 1, modus: 'alles' }).grund, 'argument_ungueltig');
  assert.equal(fehler(p, { befehl: 'maschine_zufall', spur_id: id, slot: 1, seed: 1, modus: 'alles', x: 1 }).grund, 'argument_unbekannt');
  assert.equal(fehler(p, { befehl: 'maschine_mutiere', spur_id: id, slot: 1, seed: 1 }).grund, 'muster_leer');
  const q = zufall(p, 1, 'alles');
  assert.equal(fehler(q, { befehl: 'maschine_mutiere', spur_id: id, slot: 1, seed: 1, staerke: 0 }).grund, 'argument_ungueltig');
  assert.equal(fehler(q, { befehl: 'maschine_mutiere', spur_id: id, slot: 1, seed: 1, staerke: 1.5 }).grund, 'argument_ungueltig');
});

test('one undo step each: undo restores the project', (t) => {
  const mitUndo = (p, befehl) => {
    const v = new Verlauf(path.join(tmpOrdner(t), 'undo.jsonl'), { jetzt: () => 0, zeitgeber: false });
    const r = aendere(v, p, [befehl], { quelle: 'andreas', label: 'x' });
    valide(r.projekt);
    const u = rueckgaengig(v, r.projekt, { quelle: 'andreas' });
    const ohne = (x) => JSON.stringify({ ...x, rev: 0, wiedergabe_rev: 0, naechste_id: undefined, naechste_noten_id: undefined });
    assert.equal(ohne(u.projekt), ohne(p));
    return r.projekt;
  };
  const leer = neu();
  const mit = mitUndo(leer, { befehl: 'maschine_zufall', spur_id: spur1(leer).id, slot: 1, seed: 3, modus: 'alles' });
  assert.ok(zelleVon(mit).noten.length > 0);
  mitUndo(mit, { befehl: 'maschine_mutiere', spur_id: spur1(mit).id, slot: 1, seed: 3 });
  mitUndo(mit, { befehl: 'maschine_zufall', spur_id: spur1(mit).id, slot: 1, seed: 4, modus: 'akzente' });
});
