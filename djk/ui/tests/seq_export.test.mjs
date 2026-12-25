// SEQ loop export, task 1: the pruned copy of a SEQ deck (project/seq_export.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { seqExportPlan } from '../project/seq_export.ts';
import { livePlayer } from './support/project.mjs';

const kopie = (x) => JSON.parse(JSON.stringify(x));
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const bk = { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} };
const RB = { art: 'intern', name: 'rb338', parameter: {} };
const HALL = { an: true, pre: 0.04, decay: 0.5, groesse: 0.3, tief: 0.5, highcut: 0.8, fahne: 0.6 };
const WIRT = { art: 'wirt', name: 'surge', slot: 1 };
const NOTE = { id: 'n1', beat: 0, laenge: 1, ton: 36, vel: 100 };

// a live project with a SEQ deck on place 2: `kick` (bk, loop 4 beats) and `bass` (rb338, loop 6 beats)
function deck(taktart = [4, 4], laengen = [4, 6]) {
  let p = livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]);
  p = lauf(p, { befehl: 'seq_anlegen', platz: 2 });
  const gid = p.gruppen.find((g) => g.seq).id;
  p = lauf(p, { befehl: 'seq_folge_neu', gruppe_id: gid, name: 'kick', geraet: bk }, { befehl: 'seq_folge_neu', gruppe_id: gid, name: 'bass', geraet: RB });
  // the deck first in the arrays (group 0, its patterns first), the loop player behind it
  p.gruppen.sort((a, b) => Number(a.id === p.loopplayer) - Number(b.id === p.loopplayer));
  p.spuren.sort((a, b) => Number(a.ausgang?.id === p.loopplayer) - Number(b.ausgang?.id === p.loopplayer));
  const muster = p.spuren.slice(0, laengen.length);
  p.taktart = taktart;
  muster.forEach((s, i) => { const c = s.clips[0]; c.loop_beats = laengen[i]; c.noten = [{ ...NOTE, id: `n${i}` }]; });
  p.returns = [{ id: 'r1', nr: 1, name: 'Hall', farbe: '#ffffff', fader_db: 0, pan: 0, mute: false, solo: false, hall: HALL, gruppe: gid }];
  p.gruppen[0].sends = [{ id: 'r1', db: -6 }];
  p.gruppen[0].fader_db = -3; p.gruppen[0].pan = 0.2;
  muster.forEach((s) => { s.sends = [{ id: 'r1', db: -10 }]; });
  p.master.fader_db = -4;
  return p;
}
const gueltig = (p) => { const u = pruefeProjekt(kopie(p)); assert.ok('projekt' in u, JSON.stringify(u)); };

test('two patterns of 4 and 6 beats in 4/4 at 120 bpm: one pass is 12 beats (the common multiple, so both close), the render covers two passes', () => {
  const p = deck();
  const vorher = kopie(p);
  const r = seqExportPlan(p, 2);
  assert.ok('projekt' in r, JSON.stringify(r));
  assert.deepEqual([r.beats, r.frames, r.vonBeat, r.bisBeat, r.abBeat, r.bpm, r.name], [12, 288000, 0, 24, 12, 120, 'SEQ B']);
  assert.deepEqual(kopie(p), vorher, 'the input project is unchanged');
  assert.notEqual(r.projekt, p);
  assert.notEqual(r.projekt.spuren[0], p.spuren[0]);
});

test('the copy is no live project, plays into the master and passes the model check', () => {
  const p = deck();
  const q = lauf(p, 
    { befehl: 'insert_setzen', strang_id: p.gruppen[0].id, pos: 0, art: 'komp' }, { befehl: 'insert_setzen', strang_id: 'master', pos: 0, art: 'lim' });
  p.gruppen[0].inserts = q.gruppen[0].inserts; p.master.inserts = q.master.inserts;
  const vorher = kopie(p);
  const c = seqExportPlan(p, 2).projekt;
  for (const k of ['live', 'plaetze', 'returns', 'session']) assert.equal(c[k], undefined, k);
  assert.equal(c.gruppen.length, 1);
  const g = c.gruppen[0];
  assert.deepEqual([g.seq, g.ausgang, g.sends, g.automation], [undefined, undefined, undefined, undefined]);
  assert.deepEqual([g.mute, g.solo, g.fader_db, g.pan], [false, false, 0, 0]);
  assert.equal(g.inserts.length, 1, 'the group insert stays');
  assert.deepEqual([c.master.fader_db, c.master.inserts, c.master.rack, c.master.automation], [0, undefined, undefined, undefined]);
  assert.deepEqual([c.loop.an, c.metronom.an], [false, false]);
  assert.equal(c.spuren.length, 2);
  for (const s of c.spuren) { assert.equal(s.sends, undefined); assert.equal(s.ausgang.id, g.id); assert.equal(s.clips[0].laenge_beats, 24); }
  assert.deepEqual(c.spuren.map((s) => s.clips[0].loop_beats), [4, 6], 'loop_beats unchanged, so the patterns repeat');
  gueltig(c);
  assert.deepEqual(kopie(p), vorher);
});

test('a pattern without loop_beats repeats in the copy: its own length becomes the loop', () => {
  const p = deck();
  p.spuren[0].clips[0].laenge_beats = 4; delete p.spuren[0].clips[0].loop_beats;
  const r = seqExportPlan(p, 2);
  assert.equal(r.beats, 12);
  assert.deepEqual([r.projekt.spuren[0].clips[0].laenge_beats, r.projekt.spuren[0].clips[0].loop_beats], [24, 4]);
  gueltig(r.projekt);
});

test('a muted pattern does not count; solo inside the deck keeps only the soloed one', () => {
  const p = deck();
  p.spuren[1].mute = true;
  const r = seqExportPlan(p, 2);
  assert.equal(r.beats, 4);
  assert.equal(r.projekt.spuren.length, 1);
  assert.equal(r.projekt.spuren[0].name, 'kick');
  const q = deck();
  q.spuren[1].solo = true;
  const s = seqExportPlan(q, 2);
  assert.deepEqual([s.beats, s.projekt.spuren.map((x) => x.name), s.projekt.spuren[0].solo], [12, ['bass'], false]);
});

test('resting clips, clips without notes and only muted patterns: seq_leer', () => {
  const p = deck(); p.spuren.forEach((s) => { s.mute = true; });
  assert.deepEqual(seqExportPlan(p, 2), { code: 409, grund: 'seq_leer', text: 'The SEQ deck has no pattern that plays.' });
  const q = deck(); q.spuren[0].clips[0].ruht = true; q.spuren[1].clips[0].noten = [];
  assert.equal(seqExportPlan(q, 2).grund, 'seq_leer');
});

test('a host instrument is seq_wirt and names the pattern, frozen or not (a freeze is a one-shot clip and does not repeat)', () => {
  const p = deck();
  p.spuren[1].geraet = WIRT;
  const r = seqExportPlan(p, 2);
  assert.deepEqual([r.code, r.grund], [409, 'seq_wirt']);
  assert.match(r.text, /Pattern bass plays a host instrument; the offline export cannot render it/);
  p.spuren[1].freeze = { datei: 'f.wav', frames: 1, kennung: 1, sha256: 'a'.repeat(64) };
  assert.equal(seqExportPlan(p, 2).grund, 'seq_wirt');
});

test('a muted host pattern does not block; an active host insert on a pattern or the group does', () => {
  const p = deck();
  p.spuren[1].geraet = WIRT; p.spuren[1].mute = true;
  assert.ok('projekt' in seqExportPlan(p, 2));
  const host = (an) => ({ id: 'h1', art: 'host', slot: 0, an, werte: {}, plugin: { id: 'x' } });
  const q = deck(); q.spuren[0].inserts = [host(true)];
  assert.match(seqExportPlan(q, 2).text, /kick/);
  const g = deck(); g.gruppen[0].inserts = [host(true)];
  assert.equal(seqExportPlan(g, 2).grund, 'seq_wirt');
  assert.match(seqExportPlan(g, 2).text, /SEQ B/);
  const aus = deck(); aus.spuren[0].inserts = [host(false)];
  assert.ok('projekt' in seqExportPlan(aus, 2));
});

test('a place without a SEQ deck is quelle_unbekannt', () => {
  const p = deck();
  assert.equal(seqExportPlan(p, 3).grund, 'quelle_unbekannt');
  assert.equal(seqExportPlan(p, 3).code, 409);
  assert.equal(seqExportPlan(neuesProjekt('y'), 1).grund, 'quelle_unbekannt');
});

test('3/4: a pattern of 4 beats is one pass of 12 beats (four bars, the common multiple)', () => {
  const p = deck([3, 4], [4, 4]);
  p.spuren[1].mute = true;
  const r = seqExportPlan(p, 2);
  assert.deepEqual([r.beats, r.bisBeat, r.abBeat, r.frames], [12, 24, 12, 288000]);
  gueltig(r.projekt);
});

test('polymetre: patterns of 3 and 5 beats in 4/4 make a pass of 60 beats, every pattern ends on the seam', () => {
  const r = seqExportPlan(deck([4, 4], [3, 5]), 2);
  assert.deepEqual([r.beats, r.bisBeat, r.abBeat], [60, 120, 60]);
  for (const s of r.projekt.spuren) assert.equal(r.beats % s.clips[0].loop_beats, 0);
  gueltig(r.projekt);
});

test('patterns of 7 and 9 beats: the common multiple (252 beats, over 60 s) falls back to the longest pattern in whole bars, and says so', () => {
  const r = seqExportPlan(deck([4, 4], [7, 9]), 2);
  assert.deepEqual([r.beats, r.bisBeat, r.abBeat, r.frames], [12, 24, 12, 288000]);
  assert.equal(r.gekappt.kgv_beats, 252);
  assert.match(r.gekappt.text, /252 beats.*12 beats.*phase/);
  gueltig(r.projekt);
  for (const s of r.projekt.spuren) assert.equal(s.clips[0].laenge_beats, 24, 'two passes of the clip');
});

test('a common multiple inside 60 s is kept and says nothing: 4 and 6 beats, and 3 and 5 beats', () => {
  assert.equal(seqExportPlan(deck([4, 4], [4, 6]), 2).gekappt, undefined);
  assert.equal(seqExportPlan(deck([4, 4], [3, 5]), 2).gekappt, undefined);
});

test('inserts that key on a track, return or group the copy does not have lose the key and keep the copy valid', () => {
  const p = deck();
  p.spuren[1].mute = true;                      // bass is not in the copy
  const gid = p.gruppen[0].id;
  const bassNr = p.spuren[1].nr, kickNr = p.spuren[0].nr;
  const q = lauf(p, ...[0, 1, 2, 3].map((n) => ({ befehl: 'insert_setzen', strang_id: p.spuren[0].id, pos: n, art: 'komp' })),
    { befehl: 'insert_setzen', strang_id: gid, pos: 0, art: 'komp' });
  const [i1, i2, i3, i4] = q.spuren[0].inserts;
  i1.sc = bassNr; i1.duck = 'free'; i2.key = { quelle: 'spur', nr: bassNr, punkt: 'post' }; i3.key = { quelle: 'ret', nr: 1, punkt: 'post' }; i4.key = { quelle: 'spur', nr: kickNr, punkt: 'post' };
  const i5 = q.gruppen[0].inserts[0]; i5.key = { quelle: 'grp', nr: 7, punkt: 'pre' };
  p.spuren[0].inserts = q.spuren[0].inserts; p.gruppen[0].inserts = q.gruppen[0].inserts;
  const vorher = kopie(p);
  const c = seqExportPlan(p, 2).projekt;
  const ins = c.spuren[0].inserts;
  assert.deepEqual(ins.map((i) => [i.id, i.sc, i.key?.nr]), [[i1.id, undefined, undefined], [i2.id, undefined, undefined], [i3.id, undefined, undefined], [i4.id, undefined, kickNr]]);
  assert.deepEqual(ins.map((i) => i.an), [false, true, true, true], 'a DUCK without its key track is off: it would press down its own track');
  assert.equal(c.gruppen[0].inserts[0].key, undefined);
  gueltig(c);
  assert.deepEqual(kopie(p), vorher, 'the input is unchanged');
});
