// RAWLINE task 16: the cell field `schritt` (step rate 1/8, 1/32, 1/16t; 1/16 is the default and never stored). The pre-check (Step 0) found these places
// that assumed a step of 0.25 beat: machine_direction.ts (zellenSchritte, passBeatsZelle), machine_ausrollen.ts (step index, swing, versatz, euclid, pass
// positions), machine_recording.ts (raster, flushBefehl), machine_text.ts (steps of a pattern, notes grid), areas/live/machine_schritt.ts (live step writer).
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { RAWLINE_GRAPH } from '../project/model_types.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { rolleZeileAusTreffer, rolleZeileAus, pruefeMaschinenZeile, masterBeats } from '../project/machine_ausrollen.ts';
import { zellenSchritte, passBeatsZelle, SCHRITT_WERTE } from '../project/machine_direction.ts';
import { flushBefehl, quantisiere } from '../project/machine_recording.ts';
import { leseMaschinenText, maschinenTextBefehle, schreibeMusterText } from '../project/machine_text.ts';
import { zellSicht } from '../areas/live/machine_am.ts';

const rawline = { typ: 'rawline', raster: 'takt' };
const info = () => ({ rastend: () => new Set([24, 25]), graphen: [RAWLINE_GRAPH] });
const noten = (sb, n) => Array.from({ length: n }, (_, i) => ({ id: `n${i}`, beat: i * sb, laenge: sb / 2, ton: 40 + i, vel: 100 }));
const zelle = (sb, n, extra = {}) => ({ id: 'c1', name: 'c', farbe: 1, art: 'midi', laenge_beats: n * sb, noten: noten(sb, n), ...extra });
const treffer = (z) => rolleZeileAusTreffer(rawline, [z], info()).spuren[0];
const nah = (a, b, was = '') => assert.ok(Math.abs(a - b) < 1e-9, `${was} ${a} vs ${b}`);
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const live = () => { const p = neuesProjekt('live'); p.live = true; p.plaetze = [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' },
  { typ: 'leer' }]; return p; };
const neu = () => lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'rawline' });
const spur1 = (p) => p.spuren.find((s) => s.mzellen);
const setze = (p, z) => fuehreListeAus(p, [{ befehl: 'maschine_zelle_setzen', spur_id: spur1(p).id, slot: 1, zelle: z }]).projekt;
const roh = (extra) => ({ name: 'A', farbe: 3, art: 'midi', laenge_beats: 2, noten: [{ beat: 0, laenge: 0.25, ton: 40, vel: 100 }], ...extra });

test('the table: 1/8, 1/16 (default), 1/32, 1/16t', () => {
  assert.deepEqual(SCHRITT_WERTE, { '1/8': 0.5, '1/16': 0.25, '1/32': 0.125, '1/16t': 1 / 6 });
});

test('steps and pass length follow the step: 1/8 of a 2 beat cell is 4 steps, pp gives 6 steps = 3 beats', () => {
  const z = zelle(0.5, 4, { schritt: 0.5 });
  assert.equal(zellenSchritte(z), 4);
  assert.equal(zellenSchritte({ laenge_beats: 2 }), 8);
  assert.equal(passBeatsZelle({ ...z, richtung: 'pp' }), 3);
  assert.equal(passBeatsZelle({ ...z, richtung: 'pp2' }), 4);
  assert.equal(passBeatsZelle({ ...z, richtung: 'bwd' }), 2);
  nah(passBeatsZelle({ ...zelle(1 / 6, 6, { schritt: 1 / 6 }), richtung: 'pp' }), 10 / 6);
  assert.equal(masterBeats(rawline, [{ ...z, richtung: 'pp2' }]), 4);
});

test('richtung bwd with schritt 1/8 reorders 1/8 steps', () => {
  const t = treffer(zelle(0.5, 4, { schritt: 0.5, richtung: 'bwd' }));
  assert.deepEqual(t.einlauf.n.map((h) => h.ton), [43, 42, 41, 40]);
  t.einlauf.n.forEach((h, i) => nah(h.beat, i * 0.5, `hit ${i}`));
  assert.equal(t.pass_beats, 2);
});

test('richtung pp / pp2 with schritt 1/8: pass length follows the played steps', () => {
  const pp = treffer(zelle(0.5, 4, { schritt: 0.5, richtung: 'pp' }));
  assert.deepEqual(pp.einlauf.n.map((h) => h.ton), [40, 41, 42, 43, 42, 41]);
  pp.einlauf.n.forEach((h, i) => nah(h.beat, i * 0.5));
  assert.equal(pp.pass_beats, 3);
  const pp2 = treffer(zelle(0.5, 4, { schritt: 0.5, richtung: 'pp2' }));
  assert.deepEqual(pp2.einlauf.n.map((h) => h.ton), [40, 41, 42, 43, 43, 42, 41, 40]);
  assert.equal(pp2.pass_beats, 4);
});

test('1/32 and 1/16t: bwd order at their own step size, notes inside a step keep their offset', () => {
  const a = treffer(zelle(0.125, 8, { schritt: 0.125, richtung: 'bwd' }));
  assert.deepEqual(a.einlauf.n.map((h) => h.ton), [47, 46, 45, 44, 43, 42, 41, 40]);
  a.einlauf.n.forEach((h, i) => nah(h.beat, i * 0.125));
  const b = treffer(zelle(1 / 6, 6, { schritt: 1 / 6, richtung: 'bwd' }));
  assert.deepEqual(b.einlauf.n.map((h) => h.ton), [45, 44, 43, 42, 41, 40]);
  b.einlauf.n.forEach((h, i) => nah(h.beat, i / 6));
  const c = zelle(0.5, 4, { schritt: 0.5, richtung: 'bwd' });
  c.noten[0] = { ...c.noten[0], beat: 0.1 };
  nah(treffer(c).einlauf.n.find((h) => h.ton === 40).beat, 1.5 + 0.1, 'offset inside the step kept');
});

test('without schritt nothing changes: a cell plays as before (default 0.25)', () => {
  const alt = treffer(zelle(0.25, 8, { richtung: 'bwd' }));
  assert.deepEqual(alt.einlauf.n.map((h) => h.ton), [47, 46, 45, 44, 43, 42, 41, 40]);
  assert.equal(alt.pass_beats, 2);
});

test('swing delays the odd steps by the step length, not by a quarter beat', () => {
  const z = zelle(0.5, 4, { schritt: 0.5, swing: 66 });
  const t = treffer(z).einlauf.n;
  nah(t[0].beat, 0); nah(t[1].beat, 0.5 + 0.5 * (2 * 66 / 100 - 1), 'odd step'); nah(t[2].beat, 1);
});

test('pass longer than 256 core beats is refused with schritt too (durchlauf_zu_lang)', () => {
  const lang = (r, n, sb, tf) => zelle(sb, n, { schritt: sb, richtung: r, tempo_faktor: tf });
  const zuLang = (e) => e.grund === 'durchlauf_zu_lang' && /at most 256/.test(e.text);
  assert.throws(() => rolleZeileAus(rawline, [lang('pp2', 64, 0.5, 1 / 8)], info()), zuLang);
  assert.throws(() => rolleZeileAusTreffer(rawline, [lang('pp2', 64, 0.5, 1 / 8)], info()), zuLang);
  assert.ok(pruefeMaschinenZeile(rawline, [lang('pp2', 64, 0.5, 1 / 8)], info())?.grund === 'durchlauf_zu_lang');
  assert.equal(rolleZeileAusTreffer(rawline, [lang('pp2', 64, 0.5, 1 / 4)], info()).spuren[0].pass_beats, 256);
  assert.equal(pruefeMaschinenZeile(rawline, [lang('pp2', 64, 0.5, 1 / 4)], info()), null);
  const p = neu();
  const e = (() => { try { setze(p, roh({ laenge_beats: 32, schritt: 0.5, richtung: 'pp2', tempo_faktor: 1 / 8 })); } catch (x) { return x; } })();
  assert.equal(e?.grund, 'durchlauf_zu_lang', String(e?.message));
});

test('the model: stored values 0.5, 0.125, 1/6; 0.25 (default), others and non-fitting lengths are refused; old cells stay valid', () => {
  const p = neu();
  const fehler = (z) => { try { setze(p, z); return null; } catch (e) { return e.message ?? String(e); } };
  for (const s of [0.5, 0.125, 1 / 6]) assert.equal(fehler(roh({ schritt: s, laenge_beats: 3 })), null, String(s));
  for (const s of [0.25, 1, 0.3, '1/8', null, 0]) assert.notEqual(fehler(roh({ schritt: s })), null, String(s));
  assert.match(fehler(roh({ schritt: 0.5, laenge_beats: 2.25 })), /schritt|multiple/);
  assert.notEqual(fehler(roh({ schritt: 1 / 6, laenge_beats: 2.25 })), null);
  assert.equal(fehler(roh({})), null, 'old cell');
  const q = setze(p, roh({ schritt: 0.5 }));
  assert.ok('projekt' in pruefeProjekt(JSON.parse(JSON.stringify(q))));
  assert.equal(spur1(q).mzellen[0].schritt, 0.5);
});

test('the command takes the unstored default 1/16 away: schritt 0.25 is refused, not stored', () => {
  const p = neu();
  assert.throws(() => setze(p, roh({ schritt: 0.25 })));
});

test('note beyond the cell is still refused, a note at the last step of a 1/8 cell is fine', () => {
  const p = neu();
  assert.doesNotThrow(() => setze(p, roh({ schritt: 0.5, laenge_beats: 2, noten: [{ beat: 1.5, laenge: 0.25, ton: 40, vel: 100 }] })));
  assert.throws(() => setze(p, roh({ schritt: 0.5, laenge_beats: 2, noten: [{ beat: 2, laenge: 0.25, ton: 40, vel: 100 }] })));
});

test('zellSicht carries schritt', () => {
  assert.equal(zellSicht(zelle(0.5, 4, { schritt: 0.5 })).schritt, 0.5);
  assert.equal('schritt' in zellSicht(zelle(0.25, 4)), false);
});

test('recording: quantisiere and flushBefehl use the step of the cell', () => {
  const z = zelle(0.5, 4, { schritt: 0.5 });
  assert.deepEqual(quantisiere({ beat: 1.1, ab_beat: 0, zelle: z }), { schritt: 2, durchlauf: 0 });
  assert.deepEqual(quantisiere({ beat: 2.6, ab_beat: 0, zelle: z }), { schritt: 1, durchlauf: 1 });
  const b = flushBefehl({ spur_id: 's', slot: 1, zelle: z, rb: false, ersetzen: false, noten: [{ schritt: 2, durchlauf: 0, ton: 50, vel: 100, schritte: 1 }] });
  assert.equal(b.dazu[0].beat, 1);
  nah(b.dazu[0].laenge, 0.25);
  assert.deepEqual(b.weg, [], 'another pitch: nothing replaced');
  const same = flushBefehl({ spur_id: 's', slot: 1, zelle: z, rb: false, ersetzen: false, noten: [{ schritt: 2, durchlauf: 0, ton: 42, vel: 100,
    schritte: 1 }] });
  assert.deepEqual(same.weg, ['n2'], 'the note at beat 1 (step 2 of 1/8) is replaced');
  const d = flushBefehl({ spur_id: 's', slot: 1, zelle: zelle(0.25, 4), rb: false, ersetzen: false, noten: [{ schritt: 2, durchlauf: 0, ton: 50, vel: 100,
    schritte: 1 }] });
  assert.equal(d.dazu[0].beat, 0.5);
  nah(d.dazu[0].laenge, 0.125);
});

test('text: the line `schritt` reads, writes and round-trips; 1/16 is absent; bad values are refused', () => {
  for (const [w, v] of [['1/8', 0.5], ['1/32', 0.125], ['1/16t', 1 / 6]]) {
    const t = leseMaschinenText(`muster 1  1bar\nspur 1\nschritt ${w}\nnoten bass  1/16  c1 . d1\n`, 'rawline', 1, ['bass'], [RAWLINE_GRAPH]);
    assert.ok(Array.isArray(t), JSON.stringify(t));
    assert.equal(t[0].spuren[0].zelle.schritt, v, w);
  }
  const d = leseMaschinenText('muster 1  1bar\nspur 1\nschritt 1/16\nnoten bass  1/16  c1\n', 'rawline', 1, ['bass'], [RAWLINE_GRAPH]);
  assert.ok(Array.isArray(d)); assert.equal('schritt' in d[0].spuren[0].zelle, false);
  for (const bad of ['schritt', 'schritt 1/4', 'schritt 1/8 1/8', 'schritt x']) {
    const t = leseMaschinenText(`muster 1  1bar\nspur 1\n${bad}\nnoten bass  1/16  c1\n`, 'rawline', 1, ['bass'], [RAWLINE_GRAPH]);
    assert.ok(!Array.isArray(t), bad);
  }
  const zwei = leseMaschinenText('muster 1  1bar\nspur 1\nschritt 1/8\nschritt 1/8\nnoten bass  1/16  c1\n', 'rawline', 1, ['bass'], [RAWLINE_GRAPH]);
  assert.ok(!Array.isArray(zwei));
  for (const [w, v] of [['1/8', 0.5], ['1/32', 0.125], ['1/16t', 1 / 6]]) {
    const quelle = `muster 1  1bar\nspur 1\nschritt ${w}\nnoten bass  ${w === '1/16t' ? '1/16t' : '1/16'}  c1 . d1!\n`;
    let p = neu();
    const b = maschinenTextBefehle(p, 1, quelle);
    assert.ok(Array.isArray(b), JSON.stringify(b));
    p = lauf(p, ...b);
    assert.equal(spur1(p).mzellen[0].schritt, v);
    const text = schreibeMusterText(p, 1, 1);
    assert.match(text, new RegExp(`schritt ${w}`));
    const p2 = lauf(neu(), ...maschinenTextBefehle(neu(), 1, text));
    const rein = (q) => spur1(q).mzellen[0].noten.map((x) => [x.beat, x.ton, x.vel]);
    assert.deepEqual(rein(p2), rein(p), w);
    assert.equal(spur1(p2).mzellen[0].schritt, v);
  }
  const q = lauf(neu(), ...maschinenTextBefehle(neu(), 1, 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1\n'));
  assert.doesNotMatch(schreibeMusterText(q, 1, 1), /schritt/);
});
