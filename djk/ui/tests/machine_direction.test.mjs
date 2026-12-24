// LOWLINE task 15: the cell field `richtung` (fwd | bwd | rnd | pp | pp2): order per pass, pass length, K for rnd, model, command, text, recording.
// Pure model, unroller and command tests; no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pruefeProjekt } from '../project/model.ts';
import { livePlayer } from './support/project.mjs';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { rolleZeileAus, rolleZeileAusTreffer, masterBeats, pruefeMaschinenZeile } from '../project/machine_ausrollen.ts';
import { RICHTUNGEN, passSchritte, reihenfolge } from '../project/machine_direction.ts';
import { leseMaschinenText, maschinenTextBefehle, schreibeMusterText } from '../project/machine_text.ts';
import { quantisiere } from '../project/machine_recording.ts';
import { passLaenge, einheitPass, zellSicht } from '../areas/live/machine_am.ts';

const takt = { typ: 'takt16', raster: 'takt' };
const lowline = { typ: 'lowline', raster: 'takt' };
const info = (rast = []) => ({ rastend: () => new Set(rast) });
let nr = 0;
const note = (beat, laenge, ton, vel = 100, extra = {}) => ({ id: `n${++nr}`, beat, laenge, ton, vel, ...extra });
const zelle = (noten, extra = {}) => ({ id: `c${++nr}`, name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, noten, ...extra });
/** one 1/16 note per step, the pitch names the step: 40 + step */
const schritte = (n) => Array.from({ length: n }, (_, i) => note(i / 4, 0.25, 40 + i));
const toene = (m, z, idx = 0) => {
  const s = rolleZeileAusTreffer(m, [z], info()).spuren[0];
  const p = idx === 0 ? s.einlauf : s.schleife[idx - 1];
  return p.n.map((h) => h.ton - 40);
};
const bereich = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const rueck = (a, b) => bereich(a, b).reverse();

test('the order of one pass per mode, n = 16 and n = 5', () => {
  assert.deepEqual(RICHTUNGEN, ['fwd', 'bwd', 'rnd', 'pp', 'pp2']);
  const f16 = bereich(0, 15), f5 = bereich(0, 4);
  assert.deepEqual(reihenfolge(16, 'fwd'), f16);
  assert.deepEqual(reihenfolge(16, 'bwd'), rueck(0, 15));
  assert.deepEqual(reihenfolge(16, 'pp'), [...f16, ...rueck(1, 14)]);
  assert.deepEqual(reihenfolge(16, 'pp2'), [...f16, ...rueck(0, 15)]);
  assert.deepEqual(reihenfolge(5, 'bwd'), [4, 3, 2, 1, 0]);
  assert.deepEqual(reihenfolge(5, 'pp'), [0, 1, 2, 3, 4, 3, 2, 1]);
  assert.deepEqual(reihenfolge(5, 'pp2'), [0, 1, 2, 3, 4, 4, 3, 2, 1, 0]);
  assert.deepEqual([passSchritte(16, 'fwd'), passSchritte(16, 'bwd'), passSchritte(16, 'rnd'), passSchritte(16, 'pp'), passSchritte(16, 'pp2')],
    [16, 16, 16, 30, 32]);
  assert.deepEqual([passSchritte(5, 'pp'), passSchritte(5, 'pp2'), passSchritte(2, 'pp'), passSchritte(1, 'pp')], [8, 10, 2, 1]);
  for (const n of [5, 16]) {   // rnd is a permutation, the same draw gives the same permutation
    const a = reihenfolge(n, 'rnd', (i) => ((i * 0.37 + 0.11) % 1)), b = reihenfolge(n, 'rnd', (i) => ((i * 0.37 + 0.11) % 1));
    assert.deepEqual([...a].sort((x, y) => x - y), bereich(0, n - 1));
    assert.deepEqual(a, b);
  }
});

test('the unroller plays bwd, pp and pp2 in that order with the pass length of the mode (n = 16)', () => {
  const lauf = (richtung) => rolleZeileAusTreffer(takt, [zelle(schritte(16), { richtung })], info()).spuren[0];
  assert.deepEqual(toene(takt, zelle(schritte(16), { richtung: 'bwd' })), rueck(0, 15));
  assert.equal(lauf('bwd').pass_beats, 4);
  assert.deepEqual(toene(takt, zelle(schritte(16), { richtung: 'pp' })), [...bereich(0, 15), ...rueck(1, 14)]);
  assert.equal(lauf('pp').pass_beats, 7.5);
  assert.deepEqual(toene(takt, zelle(schritte(16), { richtung: 'pp2' })), [...bereich(0, 15), ...rueck(0, 15)]);
  assert.equal(lauf('pp2').pass_beats, 8);
  const pp = lauf('pp').einlauf.n;
  assert.deepEqual(pp.slice(14, 18).map((h) => [h.beat, h.ton - 40]), [[3.5, 14], [3.75, 15], [4, 14], [4.25, 13]]);
  assert.deepEqual(toene(takt, zelle(schritte(16))), bereich(0, 15), 'no richtung: unchanged');
});

test('the same orders for n = 5 (a cell of 1.25 beats)', () => {
  const z = (richtung) => zelle(schritte(5), { laenge_beats: 1.25, richtung });
  assert.deepEqual(toene(takt, z('bwd')), [4, 3, 2, 1, 0]);
  assert.deepEqual(toene(takt, z('pp')), [0, 1, 2, 3, 4, 3, 2, 1]);
  assert.deepEqual(toene(takt, z('pp2')), [0, 1, 2, 3, 4, 4, 3, 2, 1, 0]);
  assert.equal(rolleZeileAusTreffer(takt, [z('pp')], info()).spuren[0].pass_beats, 2);
  assert.equal(rolleZeileAusTreffer(takt, [z('pp2')], info()).spuren[0].pass_beats, 2.5);
});

test('the event path agrees with the hit path and tempo_faktor divides the longer pass', () => {
  const z = zelle(schritte(16), { richtung: 'pp', tempo_faktor: 2 });
  const s = rolleZeileAus(takt, [z], info()).strom[0];
  assert.equal(s.pass_beats, 3.75);
  const ons = s.einlauf.n.filter((e) => e[3] === 1);
  assert.equal(ons.length, 30);
  assert.deepEqual(ons.map((e) => e[1] - 40), [...bereich(0, 15), ...rueck(1, 14)]);
  assert.equal(ons[29][0], 3.625);
  assert.ok(s.einlauf.n.every((e) => e[0] <= 3.75));
});

test('rnd: a permutation per pass, K a multiple of 16, pass 0 and K/2 differ, same input gives the same result', () => {
  const z = zelle(schritte(16), { richtung: 'rnd' });
  const r = rolleZeileAusTreffer(takt, [z], info());
  assert.equal(r.K, 16);
  assert.equal(r.spuren[0].pass_beats, 4);
  const p0 = toene(takt, z, 0), p8 = toene(takt, z, 8);
  assert.deepEqual([...p0].sort((a, b) => a - b), bereich(0, 15));
  assert.deepEqual([...p8].sort((a, b) => a - b), bereich(0, 15));
  assert.notDeepEqual(p0, p8);
  assert.notDeepEqual(p0, bereich(0, 15));
  assert.deepEqual(rolleZeileAusTreffer(takt, [z], info()).spuren[0], r.spuren[0]);
  const ev = rolleZeileAus(takt, [z], info());
  assert.equal(ev.K, 16);
  assert.notDeepEqual(ev.strom[0].einlauf.n, ev.strom[0].schleife[7].n, 'the unrolled passes are not all alike');
  assert.equal(ev.strom[0].schleife.length, 16);
  // a row with one rnd cell raises K for every cell; a cell without rnd stays the same in every pass
  const feste = zelle(schritte(16));
  const zeile = rolleZeileAus(takt, [z, feste], info());
  assert.equal(zeile.K, 16);
  assert.deepEqual(zeile.strom[1].einlauf.n, zeile.strom[1].schleife[7].n);
  const l5 = (idx) => toene(takt, zelle(schritte(5), { laenge_beats: 1.25, richtung: 'rnd' }), idx);
  assert.deepEqual([...l5(0)].sort((a, b) => a - b), bereich(0, 4));
});

test('rnd with conditions beyond 64 passes is refused with its reason and a clear text', () => {
  const noten = [note(0, 0.25, 40, 100, { bed: '1:5' }), note(0.5, 0.25, 41, 100, { bed: '1:7' }), note(1, 0.25, 42, 100, { bed: '1:8' })];
  const z = zelle(noten, { richtung: 'rnd' });
  const nennt280 = (e) => e.grund === 'zu_viele_durchlaeufe' && /280 passes/.test(e.text) && /rnd/.test(e.text) && /at most 64/.test(e.text);
  assert.throws(() => rolleZeileAus(takt, [z], info()), nennt280);
  const ohne = zelle(noten);   // 1:5, 1:7 and 1:8 alone are 280 passes too, but the text does not name a direction
  assert.throws(() => rolleZeileAus(takt, [ohne], info()), (e) => e.grund === 'zu_viele_durchlaeufe' && !/rnd/.test(e.text));
});

test('bwd keeps the locks, the swing grid and the slide of the bass kind with the notes', () => {
  const lat = [24];
  const punkte = [0, 0.25, 0.5, 0.75].map((b, i) => ({ beat: b, wert: 0.1 * (i + 1), form: 'sprung' }));
  const noten = [note(0, 0.25, 40), note(0.25, 0.25, 41), note(0.5, 0.25, 42), note(0.75, 0.25, 43)];
  const z = zelle(noten, { laenge_beats: 1, richtung: 'bwd', huellkurven: [{ ziel: 'geraet.k25', punkte }] });
  const t = rolleZeileAusTreffer(lowline, [z], info(lat)).spuren[0].einlauf.n;
  assert.deepEqual(t.map((h) => [h.beat, h.ton, h.sperr[0][1]]), [[0, 43, 0.4], [0.25, 42, 0.3], [0.5, 41, 0.2], [0.75, 40, 0.1]]);
  const sw = rolleZeileAusTreffer({ ...takt, swing: 66.67 }, [zelle(noten, { laenge_beats: 1, richtung: 'bwd' })], info()).spuren[0].einlauf.n;
  assert.deepEqual(sw.map((h) => h.ton), [43, 42, 41, 40]);
  assert.ok(sw[1].beat > 0.25 && sw[3].beat > 0.75, 'odd positions are delayed by the swing');
  const gleit = zelle([note(0, 0.25, 40), note(0.25, 0.5, 47)], { laenge_beats: 1, richtung: 'bwd' });
  const ev = rolleZeileAus(lowline, [gleit], info()).strom[0].einlauf.n;
  assert.ok(ev.some((e) => e[3] === 2), 'the bass kind still ends an overlap into another pitch with a late off');
});

test('masterBeats, passLaenge and einheitPass follow pp and pp2 (the running light)', () => {
  const pp = zelle(schritte(16), { richtung: 'pp' }), pp2 = zelle(schritte(16), { richtung: 'pp2' });
  assert.equal(masterBeats(takt, [pp]), 7.5);
  assert.equal(masterBeats(takt, [pp2]), 8);
  assert.equal(masterBeats(takt, [zelle(schritte(16)), pp]), 7.5, 'the longest pass of the row');
  assert.equal(masterBeats(takt, [zelle(schritte(16), { richtung: 'bwd' })]), 4);
  assert.equal(masterBeats(takt, [zelle(schritte(16), { richtung: 'rnd' })]), 4);
  assert.equal(masterBeats({ ...takt, laenge_steps: 12 }, [pp]), 3, 'laenge_steps still wins for the whole machine');
  const spur = (z) => ({ id: 's1', mzellen: [z, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null] });
  assert.equal(passLaenge(takt, [spur(pp)], 1), 7.5);
  assert.equal(passLaenge(takt, [spur(pp2)], 1), 8);
  assert.equal(einheitPass({ ...takt, laenge_steps: 12 }, spur(pp2), 1), 8);
  assert.equal(einheitPass(takt, spur(zelle(schritte(16), { richtung: 'pp', tempo_faktor: 2 })), 1), 3.75);
  assert.equal(einheitPass(takt, spur(zelle(schritte(16))), 1), 4);
  assert.equal(zellSicht(pp).richtung, 'pp');
  assert.equal('richtung' in zellSicht(zelle([])), false);
});

const live = () => {
  const p = livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }], 'live');
  return p;
};
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const grund = (f) => { try { f(); } catch (e) { assert.ok(e instanceof BefehlFehler, String(e)); return e; } return assert.fail('no refusal'); };
const maschine = (typ = 'lowline') => {
  const p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ });
  const g = p.gruppen.find((x) => x.id === p.plaetze[0].gruppe);
  return { p, spur: p.spuren.find((s) => s.ausgang?.id === g.id) };
};
const setze = (p, spur, z, slot = 1) => lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: spur.id, slot, zelle: z });
const roh = (extra = {}) => ({ name: 'A', farbe: 0, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.25, ton: 40, vel: 100 }], ...extra });
const gueltig = (p) => { const u = pruefeProjekt(JSON.parse(JSON.stringify(p))); assert.ok('projekt' in u, JSON.stringify(u)); };
const ungueltig = (p) => {
  const u = pruefeProjekt(JSON.parse(JSON.stringify(p)));
  assert.ok('fehler' in u, 'expected a refusal');
  return JSON.stringify(u.fehler);
};

test('the command takes richtung, refuses another word, and fwd is not stored', () => {
  const { p, spur } = maschine();
  for (const r of ['bwd', 'rnd', 'pp', 'pp2']) {
    const q = setze(p, spur, roh({ richtung: r }));
    assert.equal(q.spuren.find((s) => s.id === spur.id).mzellen[0].richtung, r);
    gueltig(q);
  }
  const e = grund(() => setze(p, spur, roh({ richtung: 'zickzack' })));
  assert.match(e.message, /richtung/);
  assert.match(e.message, /bwd|rnd|pp/);
  const f = setze(p, spur, roh({ richtung: 'fwd' }));
  assert.equal('richtung' in f.spuren.find((s) => s.id === spur.id).mzellen[0], false, 'fwd is the default and never stored');
  grund(() => setze(p, spur, roh({ richtung: 7 })));
});

test('the model refuses a stored fwd and a wrong word; an old file without the field loads unchanged', () => {
  const { p, spur } = maschine();
  const q = setze(p, spur, roh({ richtung: 'pp2' }));
  gueltig(q);
  const kaputt = JSON.parse(JSON.stringify(q));
  kaputt.spuren.find((s) => s.id === spur.id).mzellen[0].richtung = 'fwd';
  assert.match(ungueltig(kaputt), /richtung/);
  kaputt.spuren.find((s) => s.id === spur.id).mzellen[0].richtung = 'rueckwaerts';
  assert.match(ungueltig(kaputt), /richtung/);
  const alt = setze(p, spur, roh());
  gueltig(alt);
  const zelle0 = alt.spuren.find((s) => s.id === spur.id).mzellen[0];
  assert.equal('richtung' in zelle0, false);
  const u = pruefeProjekt(JSON.parse(JSON.stringify(alt)));
  assert.deepEqual(u.projekt.spuren.find((s) => s.id === spur.id).mzellen[0], zelle0, 'unchanged by the load');
});

test('text round trip: richtung <word> in a spur block, read, written, and never written for fwd', () => {
  const text = (w) => `muster 1  1bar\nspur 1\nrichtung ${w}\nnoten notes  1/16  c1 d1 e1 f1\n`;
  for (const w of ['bwd', 'rnd', 'pp', 'pp2']) {
    const l = leseMaschinenText(text(w), 'lowline', 1);
    assert.ok(Array.isArray(l), JSON.stringify(l));
    assert.equal(l[0].spuren[0].zelle.richtung, w);
  }
  const fwd = leseMaschinenText(text('fwd'), 'lowline', 1);
  assert.equal('richtung' in fwd[0].spuren[0].zelle, false, 'fwd reads as no field');
  const u = leseMaschinenText(text('zickzack'), 'lowline', 1);
  assert.equal(u.grund, 'argument_ungueltig');
  assert.match(u.text, /line 3.*richtung/);
  const zwei = leseMaschinenText('muster 1  1bar\nspur 1\nrichtung pp\nrichtung bwd\nnoten notes  1/16  c1\n', 'lowline', 1);
  assert.match(zwei.text, /line 4.*twice/);
  const ohneSpur = leseMaschinenText('muster 1  1bar\nrichtung pp\n', 'lowline', 1);
  assert.match(ohneSpur.text, /spur/);

  const { p, spur } = maschine();
  const befehle = maschinenTextBefehle(p, 1, text('pp2'));
  assert.ok(Array.isArray(befehle), JSON.stringify(befehle));
  const q = lauf(p, ...befehle);
  assert.equal(q.spuren.find((s) => s.id === spur.id).mzellen[0].richtung, 'pp2');
  const geschrieben = schreibeMusterText(q, 1, 1);
  assert.match(geschrieben, /^richtung pp2$/m);
  const nochmal = maschinenTextBefehle(q, 1, geschrieben);
  assert.equal(lauf(q, ...nochmal).spuren.find((s) => s.id === spur.id).mzellen[0].richtung, 'pp2');
  const p0 = lauf(p, ...maschinenTextBefehle(p, 1, text('fwd')));
  assert.doesNotMatch(schreibeMusterText(p0, 1, 1), /richtung/);
});

test('recording maps the played position of a pass back to the cell step', () => {
  const Z = (extra = {}) => zelle([], { laenge_beats: 4, ...extra });
  const q = (steps, z, ab = 8) => quantisiere({ beat: ab + steps * 0.25, ab_beat: ab, zelle: z });
  assert.deepEqual(q(3, Z()), { schritt: 3, durchlauf: 0 });
  assert.deepEqual(q(3, Z({ richtung: 'bwd' })), { schritt: 12, durchlauf: 0 });
  assert.deepEqual(q(17, Z({ richtung: 'pp' })), { schritt: 13, durchlauf: 0 });
  assert.deepEqual(q(29, Z({ richtung: 'pp' })), { schritt: 1, durchlauf: 0 });
  assert.deepEqual(q(30, Z({ richtung: 'pp' })), { schritt: 0, durchlauf: 1 });
  assert.deepEqual(q(16, Z({ richtung: 'pp2' })), { schritt: 15, durchlauf: 0 });
  assert.deepEqual(q(31, Z({ richtung: 'pp2' })), { schritt: 0, durchlauf: 0 });
  assert.deepEqual(q(32, Z({ richtung: 'pp2' })), { schritt: 0, durchlauf: 1 });
  assert.deepEqual(q(5, Z({ richtung: 'rnd' })), { schritt: 5, durchlauf: 0 }, 'rnd cannot be inverted: the played position counts');
});

test('a pass of pp or pp2 longer than 256 core beats is refused, 256 exactly still plays (core limit pass_beats <= 256)', () => {
  const lang = (richtung, laenge_beats, tempo_faktor) => zelle(schritte(laenge_beats * 4), { laenge_beats, richtung, tempo_faktor });
  const zuLang = (e) => e.grund === 'durchlauf_zu_lang' && /at most 256/.test(e.text) && /beats/.test(e.text);
  for (const r of ['pp', 'pp2']) {
    assert.throws(() => rolleZeileAus(takt, [lang(r, 32, 1 / 8)], info()), zuLang, `${r} stream path`);
    assert.throws(() => rolleZeileAusTreffer(takt, [lang(r, 32, 1 / 8)], info()), zuLang, `${r} hit path`);
  }
  assert.throws(() => rolleZeileAus(takt, [lang('pp', 17, 1 / 8)], info()), zuLang, 'pp 17 beats: 268');
  assert.equal(rolleZeileAus(takt, [lang('pp2', 32, 1 / 4)], info()).strom[0].pass_beats, 256);
  assert.equal(rolleZeileAusTreffer(takt, [lang('pp2', 32, 1 / 4)], info()).spuren[0].pass_beats, 256);
  assert.equal(rolleZeileAusTreffer(takt, [lang('fwd', 32, 1 / 8)], info()).spuren[0].pass_beats, 256);
  assert.ok(pruefeMaschinenZeile(takt, [lang('pp', 32, 1 / 8)], info())?.grund === 'durchlauf_zu_lang');
  assert.equal(pruefeMaschinenZeile(takt, [lang('pp2', 32, 1 / 4)], info()), null);
  // the command refuses it with the same reason
  const { p, spur } = maschine();
  const zuLange = roh({ laenge_beats: 32, richtung: 'pp2', tempo_faktor: 1 / 8 });
  const e = (() => { try { setze(p, spur, zuLange); } catch (x) { return x; } })();
  assert.ok(e instanceof BefehlFehler && e.grund === 'durchlauf_zu_lang', String(e?.message));
});
