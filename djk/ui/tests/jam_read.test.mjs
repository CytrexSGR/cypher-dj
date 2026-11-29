// Studio jam stage 2, task E2: reading a take or a scene order from jam.jsonl as a list of states.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { takeListe, leseTake, szenenFolge } from '../areas/proj/jam_read.ts';
import { JAM_DATEI } from '../areas/proj/jam_log.ts';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { vorlageBefehle, vorlageVon } from '../project/werkbank.ts';
import { tmpOrdner } from './support/project.mjs';

const hand = (n = 1) => ({ quelle: 'hand', noten: [{ beat: 0, laenge: 1, ton: 36 + n, vel: 100 }], loop_takte: 1, phase_takte: 0 });
const strudel = (code, lt = 1, ph = 0) => ({ quelle: 'strudel', code, loop_takte: lt, phase_takte: ph });
const STUMM = { quelle: 'stumm' };
const kopf = (take, spuren, tempo = 130) => ({ art: 'take', take, zeit: `2026-11-28T10:0${take}:00Z`, tempo, takt_laenge: 4, spuren });
const sp = (id, stand) => ({ id, name: id, instrument: 'kit:x', stand });
const stand = (take, takt, spur, st, quelle = 'cypher') => ({ art: 'stand', take, takt, spur, stand: st, quelle });
const schreibe = (t, zeilen, roh = '') => {
  const o = tmpOrdner(t);
  fs.writeFileSync(path.join(o, JAM_DATEI), zeilen.map((z) => JSON.stringify(z)).join('\n') + '\n' + roh);
  return o;
};

test('two takes are listed with their length from the end line and the writers from the lines', (t) => {
  const o = schreibe(t, [
    kopf(1, [sp('s1', hand())]), stand(1, 3, 's1', STUMM, 'andreas'), { art: 'ende', take: 1, takte: 8 },
    kopf(2, [sp('s1', hand())]), stand(2, 2, 's1', hand(2), 'cypher'), stand(2, 4, 's1', hand(3), 'andreas'), { art: 'ende', take: 2, takte: 12 },
  ]);
  assert.deepEqual(takeListe(o), [
    { take: 1, zeit: '2026-11-28T10:01:00Z', takte: 8, wer: ['andreas'], laeuft: false },
    { take: 2, zeit: '2026-11-28T10:02:00Z', takte: 12, wer: ['andreas', 'cypher'], laeuft: false },
  ]);
  assert.deepEqual(takeListe(tmpOrdner(t)), []);
});

test('a take without end ends at its last line plus the module length; a running take at the given bar', (t) => {
  const o = schreibe(t, [kopf(1, [sp('s1', hand())]), stand(1, 5, 's1', STUMM), { art: 'szene', take: 1, takt: 7, name: 'A' }]);
  assert.equal(takeListe(o)[0].takte, 11);
  assert.equal(takeListe(o, undefined, 8)[0].takte, 15);
  assert.equal(leseTake(o, 1, 8).takte, 15);
  assert.equal(leseTake(o, 1, 4).takte, 11);
  const l = takeListe(o, { take: 1, takt: 9 });
  assert.equal(l[0].takte, 9);
  assert.equal(l[0].laeuft, true);
  assert.equal(leseTake(o, 1, 4, { take: 1, takt: 9 }).takte, 9);
  assert.equal(leseTake(o, 1, 4, { take: 2, takt: 9 }).takte, 11);
  // a head only: the take is as long as the module
  const k = schreibe(t, [kopf(1, [sp('s1', hand())])]);
  assert.equal(leseTake(k, 1, 4).takte, 5);
});

test('the head gives bar 1 of every track; a later line replaces it; the later line at one bar wins', (t) => {
  const o = schreibe(t, [
    kopf(1, [sp('s1', hand(1)), sp('s2', strudel('a'))], 140),
    stand(1, 3, 's1', hand(2)), stand(1, 5, 's2', STUMM), stand(1, 5, 's2', strudel('b'), 'andreas'), stand(1, 6, 's9', hand(3)),
    { art: 'ende', take: 1, takte: 8 },
  ]);
  const q = leseTake(o, 1, 4);
  assert.equal(q.takte, 8);
  assert.equal(q.tempo_bpm, 140);
  assert.deepEqual(q.staende.map((s) => [s.takt, s.spur, s.stand.quelle === 'hand' ? s.stand.noten[0].ton : s.stand.quelle === 'strudel' ? s.stand.code : 'stumm']),
    [[1, 's1', 37], [1, 's2', 'a'], [3, 's1', 38], [5, 's2', 'b'], [6, 's9', 39]]);
  assert.equal(q.staende[3].quelle, 'andreas');
  assert.equal(q.staende[0].quelle, undefined);
  assert.equal(leseTake(o, 7, 4), null);
});

test('a line at bar 1 replaces the head state of that track', (t) => {
  const o = schreibe(t, [kopf(1, [sp('s1', hand(1))]), stand(1, 1, 's1', hand(2)), { art: 'ende', take: 1, takte: 4 }]);
  const q = leseTake(o, 1, 4);
  assert.equal(q.staende.length, 1);
  assert.equal(q.staende[0].stand.noten[0].ton, 38);
});

test('lines of other takes are ignored; take numbers need not be gapless', (t) => {
  const o = schreibe(t, [
    kopf(3, [sp('s1', hand(1))]), stand(3, 2, 's1', hand(2)), { art: 'ende', take: 3, takte: 6 },
    kopf(7, [sp('s1', hand(5))]), stand(7, 4, 's1', STUMM), { art: 'ende', take: 7, takte: 9 },
  ]);
  assert.deepEqual(takeListe(o).map((x) => x.take), [3, 7]);
  const q = leseTake(o, 7, 4);
  assert.deepEqual(q.staende.map((s) => s.takt), [1, 4]);
  assert.equal(q.takte, 9);
});

test('scene lines are kept with their bars, in file order', (t) => {
  const o = schreibe(t, [
    kopf(1, [sp('s1', hand())]), { art: 'szene', take: 1, takt: 3, name: 'A' }, stand(1, 3, 's1', hand(2)),
    { art: 'szene', take: 1, takt: 3, name: 'B' }, { art: 'szene', take: 2, takt: 4, name: 'X' }, { art: 'ende', take: 1, takte: 8 },
  ]);
  assert.deepEqual(leseTake(o, 1, 4).szenen, [{ takt: 3, name: 'A' }, { takt: 3, name: 'B' }]);
});

test('broken lines are skipped; a line with a bad bar or state is skipped', (t) => {
  const o = schreibe(t, [
    kopf(1, [sp('s1', hand()), { id: 's2', name: 'x', instrument: '', stand: { quelle: 'kaputt' } }]),
    stand(1, 0, 's1', STUMM), stand(1, 2.5, 's1', STUMM), stand(1, 4, 's1', { quelle: 'nix' }), stand(1, 5, 's1', STUMM),
    { art: 'ende', take: 1, takte: 8 },
  ], '{"art":"stand","take":1,"takt":6,"sp');
  const q = leseTake(o, 1, 4);
  assert.deepEqual(q.staende.map((s) => [s.takt, s.spur]), [[1, 's1'], [5, 's1']]);
  assert.equal(takeListe(o).length, 1);
});

test('a track that appears only later is listed from its bar; lines beyond the take end are dropped', (t) => {
  const o = schreibe(t, [kopf(1, [sp('s1', hand())]), stand(1, 3, 's2', hand(2)), stand(1, 9, 's1', STUMM), { art: 'ende', take: 1, takte: 8 }]);
  assert.deepEqual(leseTake(o, 1, 4).staende.map((s) => [s.takt, s.spur]), [[1, 's1'], [3, 's2']]);
});

test('a take number that is written twice: the later head starts the take anew', (t) => {
  const o = schreibe(t, [kopf(1, [sp('s1', hand(1))]), stand(1, 2, 's1', hand(2)), kopf(1, [sp('s1', hand(4))]), { art: 'ende', take: 1, takte: 4 }]);
  assert.equal(takeListe(o).length, 1);
  assert.deepEqual(leseTake(o, 1, 4).staende.map((s) => s.stand.noten[0].ton), [40]);
});

const modul = () => {
  let p = fuehreListeAus({ ...neuesProjekt('M'), werkbank: { schema: 1 } }, vorlageBefehle(vorlageVon('techno-130-start'))).projekt;
  p = { ...p, tempo_bpm: 133, spuren: [...p.spuren, { ...p.spuren[1], id: 's3', nr: 3, name: 'Lead' }] };
  const [a, b, c] = p.spuren.map((s) => s.id);
  const sz = (id, name, spuren) => ({ id, name, spuren });
  p.werkbank = { schema: 1, jam_szenen: [
    sz('z1', 'Intro', { [a]: { quelle: 'strudel', code: 'note("c3")' }, [b]: { quelle: 'hand', noten: [{ beat: 0, laenge: 1, ton: 40, vel: 90 }], loop_takte: 2 } }),
    sz('z2', 'Drop', { [a]: { quelle: 'stumm' }, ghost: { quelle: 'stumm' } }),
    sz('z3', 'Out', { [c]: { quelle: 'strudel', code: 'note("e3")' } }),
  ] };
  return { p, a, b, c };
};

test('scene order of three scenes, 8 bars each', () => {
  const { p, a, b, c } = modul();
  const q = szenenFolge(p, ['Intro', 'Drop', 'Out'], 8);
  assert.equal(q.takte, 24);
  assert.equal(q.tempo_bpm, 133);
  assert.deepEqual(q.szenen, [{ takt: 1, name: 'Intro' }, { takt: 9, name: 'Drop' }, { takt: 17, name: 'Out' }]);
  const von = (spur) => q.staende.filter((s) => s.spur === spur).map((s) => [s.takt, s.stand.quelle]);
  assert.deepEqual(von(a), [[1, 'strudel'], [9, 'stumm']]);
  assert.deepEqual(von(b), [[1, 'hand']]);   // scene 2 does not name b: it keeps scene 1's state
  assert.equal(von(c)[von(c).length - 1][0], 17);
  assert.ok(q.staende.every((s) => s.spur !== 'ghost'));
  const sa = q.staende.find((s) => s.spur === a && s.takt === 1).stand;
  assert.deepEqual(sa, { quelle: 'strudel', code: 'note("c3")', loop_takte: 0, phase_takte: 0 });
  const sb = q.staende.find((s) => s.spur === b).stand;
  assert.deepEqual(sb, { quelle: 'hand', noten: [{ beat: 0, laenge: 1, ton: 40, vel: 90 }], loop_takte: 2, phase_takte: 0 });
});

test('before its first scene a track plays what it plays in the module now', () => {
  const { p, c } = modul();
  const q = szenenFolge(p, ['Intro', 'Out'], 4);
  const von = q.staende.filter((s) => s.spur === c);
  assert.equal(von[0].takt, 1);
  assert.equal(von[von.length - 1].takt, 5);
  assert.equal(von[von.length - 1].stand.code, 'note("e3")');
});

test('an unknown scene name is refused with its name', () => {
  const { p } = modul();
  assert.deepEqual(szenenFolge(p, ['Intro', 'Nope'], 8), { grund: 'szene_unbekannt', text: 'no jam scene of that name in the module', name: 'Nope' });
  assert.deepEqual(szenenFolge(neuesProjekt('M'), ['Intro'], 8), { grund: 'szene_unbekannt', text: 'no jam scene of that name in the module', name: 'Intro' });
});

test('the same scene twice gives two markers', () => {
  const { p } = modul();
  const q = szenenFolge(p, ['Intro', 'Drop', 'Intro'], 2);
  assert.deepEqual(q.szenen.map((s) => s.takt), [1, 3, 5]);
  assert.equal(q.takte, 6);
});

test('a fractional loop (multiples of 1/16 bar) and a fractional phase are accepted, others are not', (t) => {
  const f = hand(1); f.loop_takte = 0.5; f.phase_takte = 0.25;
  const s = strudel('x', 1.5, 0.75);
  const schlecht = strudel('y', 0.03, 0);   // not a multiple of 1/16
  const o = schreibe(t, [kopf(1, [sp('s1', f), sp('s2', s), sp('s3', schlecht)]), { art: 'ende', take: 1, takte: 4 }]);
  const q = leseTake(o, 1, 4);
  const ids = q.staende.map((x) => x.spur);
  assert.ok(ids.includes('s1') && ids.includes('s2'), JSON.stringify(ids));
  assert.ok(!ids.includes('s3'));
  assert.equal(q.staende.find((x) => x.spur === 's1').stand.loop_takte, 0.5);
});

test('a scene order with a length per scene: running starts, one marker per section', () => {
  const { p } = modul();
  const q = szenenFolge(p, ['Intro', { szene: 'Drop', takte: 4 }, 'Drop', 'Intro'], 8);
  assert.equal(q.takte, 28);
  assert.deepEqual(q.szenen, [{ takt: 1, name: 'Intro' }, { takt: 9, name: 'Drop' }, { takt: 21, name: 'Intro' }]);
  assert.equal(q.staende.some((s) => s.takt === 13), true, 'the repetition still starts a scene at bar 13');
  assert.deepEqual(szenenFolge(p, ['Intro', { szene: 'Nope', takte: 4 }], 8), { grund: 'szene_unbekannt', text: 'no jam scene of that name in the module', name: 'Nope' });
});

// Stage 3, task F2: the rides of a take (line format I-F).
const fahrt = (take, spur, ziel, punkte, extra = {}) => ({ art: 'fahrt', take, spur, ziel, punkte, wer: 'andreas', ...extra });

test('two lines of one target are one ride', (t) => {
  const o = schreibe(t, [
    kopf(1, [sp('s1', hand())]),
    fahrt(1, 's1', 'fader', [[1, -6], [2, -3]], { start: -12 }), fahrt(1, 's1', 'send.r1', [[1, -20]], { start: -200 }),
    fahrt(1, 's1', 'fader', [[5, -9]]), { art: 'ende', take: 1, takte: 8 },
  ]);
  assert.deepEqual(leseTake(o, 1, 4).fahrten, [
    { spur: 's1', ziel: 'fader', start: -12, punkte: [{ beat: 1, wert: -6 }, { beat: 2, wert: -3 }, { beat: 5, wert: -9 }] },
    { spur: 's1', ziel: 'send.r1', start: -200, punkte: [{ beat: 1, wert: -20 }] },
  ]);
  // a first line without start takes its first point's value
  const k = schreibe(t, [kopf(1, [sp('s1', hand())]), fahrt(1, 's1', 'geraet.k1', [[0.5, 0.25], [1, 0.5]])]);
  assert.equal(leseTake(k, 1, 4).fahrten[0].start, 0.25);
});

test('a ride is cut at the take end', (t) => {
  // 2 bars of 4 beats: points up to beat 8 stay
  const o = schreibe(t, [kopf(1, [sp('s1', hand())]), fahrt(1, 's1', 'fader', [[6, -6], [8, -5], [8.5, -4], [12, -3]], { start: -9 }), { art: 'ende', take: 1, takte: 2 }]);
  assert.deepEqual(leseTake(o, 1, 4).fahrten[0].punkte, [{ beat: 6, wert: -6 }, { beat: 8, wert: -5 }]);
  // a target with no point left is not a ride
  const k = schreibe(t, [kopf(1, [sp('s1', hand())]), fahrt(1, 's1', 'fader', [[9, -6]], { start: -9 }), { art: 'ende', take: 1, takte: 2 }]);
  assert.deepEqual(leseTake(k, 1, 4).fahrten, []);
});

test('rides of another take are ignored', (t) => {
  const o = schreibe(t, [
    kopf(1, [sp('s1', hand())]), fahrt(1, 's1', 'fader', [[1, -6]], { start: -9 }),
    kopf(2, [sp('s1', hand())]), fahrt(2, 's1', 'fader', [[2, -1]], { start: -3 }), fahrt(3, 's1', 'fader', [[2, -2]]),
  ]);
  assert.deepEqual(leseTake(o, 1, 4).fahrten, [{ spur: 's1', ziel: 'fader', start: -9, punkte: [{ beat: 1, wert: -6 }] }]);
  assert.deepEqual(leseTake(o, 2, 4).fahrten, [{ spur: 's1', ziel: 'fader', start: -3, punkte: [{ beat: 2, wert: -1 }] }]);
});

test('fahrt_aus becomes a hint', (t) => {
  const o = schreibe(t, [
    kopf(1, [sp('s1', hand())]), { art: 'fahrt_aus', take: 1, spur: 's1', ziel: 'send.r1', grund: 'lane_vorhanden' },
    { art: 'fahrt_aus', take: 2, spur: 's1', ziel: 'fader', grund: 'lane_vorhanden' },
  ]);
  const q = leseTake(o, 1, 4);
  assert.deepEqual(q.hinweise, ['s1 send.r1: the module has a lane there; its moves were not recorded']);
  assert.deepEqual(q.fahrten, []);
});

test('a broken line is skipped', (t) => {
  const o = schreibe(t, [
    kopf(1, [sp('s1', hand())]),
    { art: 'fahrt', take: 1, spur: 's1', ziel: 'fader' },
    fahrt(1, 's1', 'fader', [[2, -6], [1, -5]]), fahrt(1, 's1', 'fader', [[1, 'x']]), fahrt(1, 's1', 'fader', [[1, null]]),
    fahrt(1, 's1', 'fader', [[1, Infinity]]), fahrt(1, 's1', 'fader', [[1]]), fahrt(1, 's1', 'fader', []),
    fahrt(1, 's1', 'fader', [[1, -4]], { start: -8 }),
  ], '{"art":"fahrt","take":1,"spur":"s1","ziel":"fader","punkte":[[1\n');
  assert.deepEqual(leseTake(o, 1, 4).fahrten, [{ spur: 's1', ziel: 'fader', start: -8, punkte: [{ beat: 1, wert: -4 }] }]);
});

test('a running take reads its rides up to its current bar; a ride does not move the end', (t) => {
  const o = schreibe(t, [kopf(1, [sp('s1', hand())]), stand(1, 2, 's1', STUMM), fahrt(1, 's1', 'fader', [[1, -6], [7, -5], [13, -4]], { start: -9 })]);
  assert.deepEqual(leseTake(o, 1, 4, { take: 1, takt: 3 }).fahrten[0].punkte, [{ beat: 1, wert: -6 }, { beat: 7, wert: -5 }]);
  // no end line: the end stays by the stand line (bar 2 plus module length 4)
  assert.equal(leseTake(o, 1, 4).takte, 6);
  assert.equal(leseTake(o, 1, 4).fahrten[0].punkte.length, 3);
});
