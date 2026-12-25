// Room and duck on the machine strip: REV (the machine's hall return) and DUCK (a compressor stage keyed by another track). Pure model, no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { alleInserts, neuesProjekt, pruefeProjekt, FADER_MIN, MAX_INS, MAX_RETURNS } from '../project/model.ts';
import { fuehreListeAus, vergleiche, BefehlFehler } from '../project/commands.ts';
import { livePlayer } from './support/project.mjs';
import { kanalStand, kanalPlan } from '../project/machine_channel.ts';
import { duckReleaseMs, machineRoom } from '../project/machine_room.ts';
import { ketteZuAbschnitten, maschineZuArrangement } from '../project/machine_arrangement.ts';
import { maschineInsLive, maschineAlsModul } from '../project/machine_module.ts';
import { uebersetze } from '../project/playback.ts';
import { DuckTempo } from '../areas/live/machine_duck.ts';
import { schluesselQuellen } from '../project/render.ts';
import { reglerEinzeln } from '../areas/proj/output.ts';

const copy = (x) => JSON.parse(JSON.stringify(x));
const valid = (p) => { const u = pruefeProjekt(copy(p)); assert.ok('projekt' in u, JSON.stringify(u)); return p; };
const run = (p, ...b) => valid(fuehreListeAus(p, b).projekt);
const BOX = ['bk:kick-synth', 'bk:synth-mono', 'bk:drums-808', 'rb338'];
const box = (spuren = BOX) => run(livePlayer(), { befehl: 'maschine_neu', platz: 1, typ: 'frei', spuren });
const plan = (p, ziel, a, platz = 1) => kanalPlan(p, platz, ziel, a, {});
const write = (p, ziel, a, platz = 1) => {
  const r = plan(p, ziel, a, platz);
  assert.deepEqual(r.abgelehnt, [], r.text);
  return r.befehle.length === 0 ? p : run(p, ...r.befehle);
};
const state = (p, ziel, platz = 1) => kanalStand(p, platz, ziel);
const group = (p, platz = 1) => p.gruppen.find((g) => g.id === p.plaetze[platz - 1].gruppe);
const tracks = (p, platz = 1) => p.spuren.filter((s) => s.ausgang?.id === group(p, platz).id);
const duckStage = (s) => (s.inserts ?? []).find((i) => i.duck !== undefined);
const halls = (p) => (p.returns ?? []).filter((r) => r.hall.an);
const heavy = (a, b) => vergleiche(a, b).betrifft_wiedergabe;

// --- REV ------------------------------------------------------------------------------------------------------------------------------------

test('the first REV send makes one hall for the box: owned by the machine, a low cut behind it, the DELAY return stays', () => {
  const p0 = box();
  assert.equal(halls(p0).length, 0, 'a new box has no hall');
  assert.deepEqual([state(p0, 1).rev, state(p0, 'master').rev, state(p0, 'master').rev_decay, state(p0, 'master').rev_lowcut, state(p0, 'master').rev_highcut],
    [-200, -200, 2, 200, 6000]);
  const p = write(p0, 3, { rev: -12 });
  const [hall] = halls(p);
  assert.equal(halls(p).length, 1);
  assert.deepEqual([hall.name, hall.gruppe, hall.fader_db], ['REV 1', group(p).id, 0]);
  assert.deepEqual(hall.inserts.map((i) => [i.art, i.an, i.werte['b1/typ'], i.werte['b1/freq']]), [['eq', true, 3, 200]]);
  assert.equal(p.returns.length, p0.returns.length + 1);
  assert.deepEqual(tracks(p)[2].sends, [{ id: hall.id, db: -12 }]);
  assert.equal(state(p, 3).rev, -12);
  assert.equal(state(p, 'master').rev, 0);
  const q = write(p, 2, { rev: -20 });
  assert.equal(halls(q).length, 1, 'the second send uses the same hall');
  assert.equal(heavy(p, q), false, 'a send into a hall that is there is no playback load');
});

test('the master column has level, decay, low cut and high cut of the hall, and they read back', () => {
  const p = write(box(), 2, { rev: -10 });
  const q = write(p, 'master', { rev: -6, rev_decay: 3.5, rev_lowcut: 350, rev_highcut: 4500 });
  const m = state(q, 'master');
  assert.deepEqual([m.rev, m.rev_decay, m.rev_lowcut, m.rev_highcut], [-6, 3.5, 350, 4500]);
  assert.equal(heavy(p, q), false, 'hall knobs are controls');
  assert.ok(vergleiche(p, q).regler_aenderungen.some((r) => r.pfad === `ret/${halls(q)[0].nr}/hall/decay`));
});

test('a hall turned on from the master column alone is made too', () => {
  const p = write(box(), 'master', { rev_decay: 5 });
  assert.equal(halls(p).length, 1);
  assert.equal(state(p, 'master').rev_decay, 5);
});

test('with all returns in use REV is refused in one sentence and everything else still lands', () => {
  let p = box();
  while (p.returns.length < MAX_RETURNS) p = run(p, { befehl: 'return_neu', name: `R${p.returns.length}`, gruppe_id: p.loopplayer });
  const r = plan(p, 2, { rev: -12, fader_db: -5 });
  assert.deepEqual(r.abgelehnt, ['rev']);
  assert.match(r.text, /REV.*all 8 returns/);
  const q = run(p, ...r.befehle);
  assert.equal(tracks(q)[1].fader_db, -5);
  assert.equal(halls(q).length, p.returns.filter((x) => x.hall.an).length, 'no hall was made');
  assert.equal(state(q, 2).rev_free, false);
});

test('the playback takes the hall of each box into its own DJ channel', () => {
  const two = run(write(box(), 2, { rev: -12 }), { befehl: 'maschine_neu', platz: 2, typ: 'frei', spuren: ['bk:kick-synth', 'bk:synth-mono'] });
  const p = write(two, 2, { rev: -9 }, 2);
  assert.equal(halls(p).length, 2, 'one hall per box: a send cannot leave its DJ channel');
  const w = uebersetze(p, { nr: 1, audioOrdner: '/nowhere' });
  const nrs = halls(p).map((r) => r.nr);
  assert.deepEqual(w.returns.filter((r) => nrs.includes(r.nr)).map((r) => r.ausgang), [{ art: 'dj', nr: 1 }, { art: 'dj', nr: 2 }]);
});

// --- DUCK -----------------------------------------------------------------------------------------------------------------------------------

test('DUCK puts one compressor at the end of the chain, keyed by the kick track, release from the tempo', () => {
  const p0 = run(box(), { befehl: 'tempo_setzen', bpm: 150 });
  const p = write(p0, 2, { duck: 0.7 });
  const [kick, bass] = tracks(p);
  const d = duckStage(bass);
  assert.deepEqual([d.art, d.an, d.sc, d.werte.mix, d.duck], ['komp', true, kick.nr, 0.7, 'sync']);
  assert.equal(d.werte.release, duckReleaseMs(150));
  assert.equal(duckReleaseMs(150), 50);
  assert.deepEqual([state(p, 2).duck, state(p, 'master').duck_key, state(p, 'master').duck_from, state(p, 'master').duck_release], [0.7, 1, 0, 0]);
  const off = write(p, 2, { duck: 0 });
  assert.equal(duckStage(tracks(off)[1]).an, false);
  assert.equal(heavy(p, off), false, 'the amount of a stage that is there is a control');
});

test('the kick is found by name wherever it sits', () => {
  const p = write(box(['bk:synth-mono', 'bk:kick-synth']), 1, { duck: 0.5 });
  assert.equal(duckStage(tracks(p)[0]).sc, tracks(p)[1].nr);
  assert.equal(state(p, 'master').duck_key, 2);
});

test('the key track itself does not duck; it keeps its amount for when another track is the key', () => {
  let p = write(box(), 1, { duck: 0.4 });
  assert.equal(duckStage(tracks(p)[0]).an, false);
  assert.deepEqual([state(p, 1).duck, state(p, 1).duck_off], [0.4, 'source']);
  p = write(p, 3, { duck: 0.8 });
  p = write(p, 'master', { duck_from: 3 });
  const [kick, , tops] = tracks(p);
  assert.deepEqual([duckStage(kick).an, duckStage(kick).sc], [true, tops.nr]);
  assert.equal(duckStage(tops).an, false);
  assert.equal(state(p, 3).duck, 0.8);
  p = write(p, 'master', { duck_from: 0 });
  assert.deepEqual([duckStage(tracks(p)[0]).an, duckStage(tracks(p)[2]).an, duckStage(tracks(p)[2]).sc], [false, true, tracks(p)[0].nr]);
});

test('changing the key track is a control, not a playback load', () => {
  const p = write(box(), 2, { duck: 0.6 });
  const q = write(p, 'master', { duck_from: 3 });
  assert.equal(heavy(p, q), false);
  const slot = duckStage(tracks(q)[1]).slot;
  assert.ok(vergleiche(p, q).regler_aenderungen.some((r) => r.pfad === `ins/komp/${slot}/sc` && r.wert === tracks(q)[2].nr));
});

test('the release follows a tempo change unless the box holds its own', () => {
  let p = write(box(), 2, { duck: 0.6 });
  p = run(p, { befehl: 'tempo_setzen', bpm: 160 });
  assert.equal(duckStage(tracks(p)[1]).werte.release, duckReleaseMs(160));
  assert.equal(state(p, 'master').duck_release_ms, duckReleaseMs(160));
  p = write(p, 'master', { duck_release: 180 });
  assert.deepEqual([duckStage(tracks(p)[1]).duck, duckStage(tracks(p)[1]).werte.release, state(p, 'master').duck_release], ['free', 180, 180]);
  p = run(p, { befehl: 'tempo_setzen', bpm: 132 });
  assert.equal(duckStage(tracks(p)[1]).werte.release, 180);
  p = write(p, 'master', { duck_release: 0 });
  assert.equal(duckStage(tracks(p)[1]).werte.release, duckReleaseMs(132));
});

test('a tempo change with a sync duck is a new copy, not a write into the old project', () => {
  const p = write(box(), 2, { duck: 0.6 });
  const before = JSON.stringify(p);
  fuehreListeAus(p, [{ befehl: 'tempo_setzen', bpm: 170 }]);
  assert.equal(JSON.stringify(p), before);
});

test('COMP and DUCK of an RB-338 unit are two stages', () => {
  const rb = run(livePlayer(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  let p = write(rb, 2, { duck: 0.5 });
  p = write(p, 2, { komp: 0.4 });
  const s = tracks(p)[1];
  assert.deepEqual(s.inserts.map((i) => [i.art, i.an, i.duck ?? null]),
    [['saett', false, null], ['eq', false, null], ['komp', true, null], ['komp', true, 'sync']]);
  assert.deepEqual([state(p, 2).komp, state(p, 2).duck], [0.4, 0.5]);
  p = write(p, 2, { komp: 0 });
  assert.equal(duckStage(tracks(p)[1]).an, true);
});

test('a machine with one track has no DUCK, and says so', () => {
  const p = run(livePlayer(), { befehl: 'maschine_neu', platz: 1, typ: 'lowline' });
  const r = plan(p, 1, { duck: 0.5, rev: -12 });
  assert.deepEqual(r.abgelehnt, ['duck']);
  assert.match(r.text, /second track/);
  const q = run(p, ...r.befehle);
  assert.equal(tracks(q)[0].inserts ?? null, null);
  assert.equal(state(q, 1).rev, -12);
  assert.equal(state(q, 1).duck_off, 'single');
});

test('removing the key track never leaves a duck stage listening to itself', () => {
  let p = write(box(), 2, { duck: 0.7 });
  p = write(p, 'master', { duck_from: 3 });
  p = run(p, { befehl: 'maschine_spur_weg', spur_id: tracks(p)[2].id });
  const [kick, bass] = tracks(p);
  assert.deepEqual([duckStage(bass).an, duckStage(bass).sc], [true, kick.nr], 'back to the kick');
  p = run(p, { befehl: 'maschine_spur_weg', spur_id: kick.id });   // the bass is the first track now, so it is the key itself
  assert.equal(duckStage(tracks(p)[0]).an, false);
  assert.equal(duckStage(tracks(p)[0]).sc, undefined);
});

test('the general track removal turns a stage keyed on that track off instead of leaving it on its own signal', () => {
  let p = write(box(['bk:synth-mono', 'bk:kick-synth']), 1, { duck: 0.7 });
  p = run(p, { befehl: 'spur_loeschen', spur_id: tracks(p)[1].id });   // the last track: the machine stays well-formed
  assert.deepEqual([duckStage(tracks(p)[0]).an, duckStage(tracks(p)[0]).sc], [false, undefined]);
});

test('a new kick in a box becomes the key, and swapping an RB-338 for an instrument keeps the duck', () => {
  let p = box(['bk:synth-mono', 'rb338']);
  p = write(p, 2, { duck: 0.6 });
  assert.equal(duckStage(tracks(p)[1]).sc, tracks(p)[0].nr);
  p = run(p, { befehl: 'maschine_spur_neu', platz: 1, geraet: 'bk:kick-synth' });
  assert.equal(duckStage(tracks(p)[1]).sc, tracks(p)[2].nr);
  p = run(p, { befehl: 'maschine_spur_tauschen', spur_id: tracks(p)[1].id, geraet: 'bk:synth-poly' });
  assert.deepEqual([duckStage(tracks(p)[1]).an, duckStage(tracks(p)[1]).werte.mix], [true, 0.6]);
});

// --- boxes ----------------------------------------------------------------------------------------------------------------------------------

test('a saved box carries REV and DUCK with their settings, and loads them back', () => {
  let p = write(box(), 2, { rev: -14, duck: 0.7 });
  p = write(p, 1, { duck: 0.3 });
  p = write(p, 3, { rev: -8 });
  p = write(p, 'master', { rev: -3, rev_decay: 1.2, rev_lowcut: 320, rev_highcut: 8000, duck_from: 3, duck_release: 90 });
  const blank = () => { const b = neuesProjekt('saved'); b.werkbank = { schema: 1 }; return b; };
  const saved = valid(maschineAlsModul(blank(), p, 1));
  const loaded = valid(maschineInsLive(livePlayer(), saved, 2).projekt);
  for (const ziel of [1, 2, 3, 4, 'master']) assert.deepEqual(state(loaded, ziel, 2), state(p, ziel), `strip ${ziel}`);
  assert.equal(halls(loaded).length, 1);
});

test('a box without REV and DUCK loads exactly as before: no hall, no stage', () => {
  const blank = neuesProjekt('saved');
  blank.werkbank = { schema: 1 };
  const loaded = valid(maschineInsLive(livePlayer(), maschineAlsModul(blank, box(), 1), 2).projekt);
  assert.equal(halls(loaded).length, 0);
  assert.equal(tracks(loaded, 2).some((s) => duckStage(s)), false);
  assert.equal(group(loaded, 2).maschine.duck, undefined);
});

// --- + MACHINE into the arrangement, and the render ---------------------------------------------------------------------------------------

test('+ MACHINE writes the hall, the sends and the duck into the song, and the playback has them', () => {
  const hit = (ton) => ({ art: 'midi', name: 'A', farbe: 0, laenge_beats: 4, noten: [0, 1, 2, 3].map((beat) => ({ beat, laenge: 0.5, ton, vel: 100 })) });
  let p = run(box(['bk:kick-synth', 'bk:synth-mono', 'bk:drums-808']), { befehl: 'tempo_setzen', bpm: 140 });
  tracks(p).forEach((s, k) => { p = run(p, { befehl: 'maschine_zelle_setzen', spur_id: s.id, slot: 1, zelle: hit(36 + k) }); });
  p = write(p, 2, { duck: 0.7, rev: -18 });
  p = write(p, 'master', { rev: -4, rev_decay: 3, rev_lowcut: 300, rev_highcut: 5000 });
  const g = group(p);
  const source = { maschine: g.maschine, spuren: tracks(p), name: 'Live A', room: machineRoom(p, g) };
  const song = run(neuesProjekt('song'), { befehl: 'tempo_setzen', bpm: 140 });
  const sections = ketteZuAbschnitten(g.maschine, tracks(p), [1]);
  const made = maschineZuArrangement(song, source, sections, { rastend: () => new Set() });
  const s = run(song, ...made.befehle);
  const [kick, bass] = s.spuren;
  const [hall] = s.returns;
  assert.deepEqual([hall.fader_db, hall.hall.an, hall.inserts[0].werte['b1/freq']], [-4, true, 300]);
  assert.ok(Math.abs(hall.hall.decay - halls(p)[0].hall.decay) < 1e-6);
  assert.deepEqual(bass.sends, [{ id: hall.id, db: -18 }]);
  const duck = bass.inserts.at(-1), live = duckStage(tracks(p)[1]);
  assert.deepEqual([duck.art, duck.sc, duck.werte], ['komp', kick.nr, live.werte]);
  const w = uebersetze(s, { nr: 1, audioOrdner: '/nowhere' });
  assert.deepEqual([w.returns[0].chain.map((c) => c.art), w.spuren[1].chain.map((c) => c.art)], [['eq'], ['komp']]);
  // a second write into the same group keeps one hall and one stage per track
  const again = maschineZuArrangement(s, source, sections, { rastend: () => new Set(), gruppe_id: s.gruppen[0].id, ab_beat: 8 });
  const t = run(s, ...again.befehle);
  assert.equal(t.returns.length, 1);
  assert.equal(t.spuren[1].inserts.length, 1);
});

// Without its key a stage of -30 dB at 20:1 would compress the ducked track itself: deleting the arranged key track switches it off.
test('deleting the arranged key track switches the arranged DUCK stages off, at a fixed and at a followed release', () => {
  for (const master of [{ duck_release: 180 }, {}]) {
    let p = write(pair(), 2, { duck: 1 });
    if (master.duck_release) p = write(p, 'master', master);
    const s = toSong(p).song;
    const [kick, bass] = s.spuren;
    assert.deepEqual([bass.inserts.at(-1).an, bass.inserts.at(-1).sc], [true, kick.nr]);
    const t = run(s, { befehl: 'spur_loeschen', spur_id: kick.id });
    const left = t.spuren.find((x) => x.id === bass.id).inserts.at(-1);
    assert.deepEqual([left.art, left.an, left.sc], ['komp', false, undefined]);
    // the release stays as written: a tempo change does not rewrite it
    const u = run(s, { befehl: 'tempo_setzen', bpm: 90 });
    assert.equal(u.spuren[1].inserts.at(-1).werte.release, bass.inserts.at(-1).werte.release);
  }
});

// A box of kick and bass with one pattern each, and + MACHINE from it into `song` (into the song's first group when there is one), with the
// machine's project as the page gives it: its mix (machine_mix.ts) and REV and DUCK are written together.
const PULSE = { art: 'midi', name: 'A', farbe: 0, laenge_beats: 4, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }] };
const pair = () => {
  let p = box(['bk:kick-synth', 'bk:synth-mono']);
  tracks(p).forEach((s) => { p = run(p, { befehl: 'maschine_zelle_setzen', spur_id: s.id, slot: 1, zelle: PULSE }); });
  return p;
};
const toSong = (p, song = neuesProjekt('song')) => {
  const g = group(p);
  const source = { maschine: g.maschine, spuren: tracks(p), name: 'Live A', projekt: p, room: machineRoom(p, g) };
  const sections = ketteZuAbschnitten(g.maschine, tracks(p), [1]);
  const into = song.gruppen?.[0]?.id;
  const made = maschineZuArrangement(song, source, sections,
    { rastend: () => new Set(), ...(into ? { gruppe_id: into, ab_beat: 8 * song.spuren[0].clips.length } : {}) });
  return { song: run(song, ...made.befehle), hints: made.bericht.hinweise };
};
const compsOf = (s) => (s.inserts ?? []).filter((i) => i.art === 'komp');

// The fader is one value for the whole song: writing it down for a muted key would take the kick out of every other section of that track.
test('+ MACHINE never moves the fader of a muted key track, in either order of drop and break', () => {
  const drop = write(pair(), 2, { duck: 1 });
  const brk = write(drop, 1, { mute: true });
  const note = 'T1 is muted in the machine but written unmuted: it keys DUCK. To hide it, pull its fader down; MUTE would stop the pumping';
  const ghost = toSong(brk);
  assert.deepEqual(ghost.song.spuren.map((s) => [s.fader_db, s.mute]), [[0, false], [0, false]]);
  assert.deepEqual(ghost.hints, [note]);
  const breakFirst = toSong(drop, ghost.song);
  assert.deepEqual([breakFirst.song.spuren[0].fader_db, breakFirst.hints], [0, []]);
  const dropFirst = toSong(brk, toSong(drop).song);
  assert.deepEqual([dropFirst.song.spuren[0].fader_db, dropFirst.hints], [0, [note]]);
  // muted, but nothing ducks to it: no word about it
  assert.deepEqual(toSong(write(brk, 2, { duck: 0 })).hints, []);
});

test('+ MACHINE with the mix of the box writes one hall and one compressor, and carries a mute except the one of the key', () => {
  let p = write(write(pair(), 2, { duck: 0.7, rev: -12, fader_db: -5, dist: 0.4 }), 1, { mute: true });
  p = write(p, 'master', { rev: -3 });
  const made = toSong(p), [kick, bass] = made.song.spuren;
  assert.deepEqual([made.song.returns.length, made.song.returns[0].fader_db, bass.sends.length, bass.sends[0].db], [1, -3, 1, -12]);
  assert.deepEqual([compsOf(bass).length, compsOf(bass)[0].sc, compsOf(bass)[0].an, bass.fader_db], [1, kick.nr, true, -5]);
  assert.ok(bass.inserts.length > 1, 'DIST of the box is there too');
  assert.equal(kick.mute, false, 'the key plays, or nothing would pump');
  // no DUCK: a mute is part of the mix
  const quiet = toSong(write(p, 2, { duck: 0 }));
  assert.deepEqual([quiet.song.spuren.map((s) => s.mute), quiet.hints], [[true, false], []]);
  // DUCK turned up later, into the same song: the mute of the song stays, and the report says what it does
  const later = toSong(p, quiet.song);
  assert.equal(later.song.spuren[0].mute, true);
  assert.deepEqual(later.hints, ['T1 is muted in the song: it keys DUCK, which pumps once the mute is off']);
  // a send the person has changed in the song stays
  const s = run(made.song, { befehl: 'send_setzen', strang_id: bass.id, return_id: made.song.returns[0].id, db: -30 });
  assert.equal(toSong(p, s).song.spuren[1].sends[0].db, -30);
});

test('a second + MACHINE leaves a keyed compressor of the song as it is, and says so only when it differs', () => {
  const p = write(pair(), 2, { duck: 0.7 });
  const first = toSong(p).song;
  const same = toSong(p, first);
  assert.deepEqual([same.hints, compsOf(same.song.spuren[1]).length], [[], 1]);
  const edited = run(first, { befehl: 'insert_werte_setzen', insert_id: compsOf(first.spuren[1])[0].id, werte: { ratio: 2, schwelle: -12, release: 400 } });
  const again = toSong(p, edited);
  assert.deepEqual(compsOf(again.song.spuren[1]), compsOf(edited.spuren[1]));
  assert.deepEqual(again.hints, ['T2 keeps the keyed compressor it has: DUCK of the machine is not written over it']);
  // a sidechain of the person's own, keyed after the kick's strip: no second compressor behind it
  const bare = run(first, { befehl: 'insert_entfernen', insert_id:compsOf(first.spuren[1])[0].id });
  const own = run(bare, { befehl: 'insert_setzen', strang_id: bare.spuren[1].id, pos: 0, art: 'komp',
    key: { quelle: 'spur', nr: bare.spuren[0].nr, punkt: 'post' } });
  const kept = toSong(p, own);
  assert.deepEqual(compsOf(kept.song.spuren[1]), compsOf(own.spuren[1]));
  assert.equal(kept.hints.length, 1);
});

// A render of one track alone (stem export, per-track loudness) mutes every other track, and a muted instrument track starts no voice.
test('a ducked track rendered alone runs its key track behind the mask, so the stem pumps as the mix does', () => {
  const song = toSong(write(pair(), 2, { duck: 1 })).song;
  const [kick, bass] = song.spuren;
  const mute = (p) => reglerEinzeln(p.spuren[1], p)[`spur/${kick.nr}/mute`];
  assert.deepEqual(schluesselQuellen(song, bass), [`spur/${kick.nr}`], 'listed: it runs and adds nothing');
  assert.equal(mute(song), 0);
  assert.deepEqual(schluesselQuellen(song, kick), [], 'the key alone has nothing to duck');
  // the row `sc` listens before the strip: only the key's own mute stops it, as in the sum
  const change = (id, a) => run(song, { befehl: 'spur_aendern', spur_id: id, ...a });
  assert.equal(mute(change(kick.id, { mute: true })), 1);
  assert.equal(mute(change(kick.id, { fader_db: FADER_MIN })), 0);
  assert.equal(mute(change(bass.id, { solo: true })), 0);
  // a hardware instrument has no sound in any render: listing it would only make the analysis of the bass refuse
  const hardware = copy(song);
  hardware.spuren[0].geraet = { art: 'external', device: 'box', parameter: {} };
  assert.deepEqual(schluesselQuellen(hardware, hardware.spuren[1]), []);
});

// Full pools and chains: + MACHINE writes what fits and names the rest.
const fillPool = (song, art) => {
  let p = song;
  for (let n = 0; alleInserts(p).filter((x) => x.insert.art === art).length < MAX_INS[art]; n++) {
    if (n % 5 === 0) p = run(p, { befehl: 'spur_neu', art: 'audio', name: `F${n}` });
    p = run(p, { befehl: 'insert_setzen', strang_id: p.spuren.at(-1).id, pos: n % 5, art });
  }
  return p;
};

test('+ MACHINE with no compressor stage left writes everything else and says so', () => {
  const p = write(pair(), 2, { duck: 0.7, rev: -12 });
  const full = fillPool(neuesProjekt('song'), 'komp');
  const made = toSong(p, full);
  assert.deepEqual(made.hints, [`DUCK not written on T2: all ${MAX_INS.komp} compressor stages of the song are in use`]);
  const bass = made.song.spuren.at(-1);
  assert.deepEqual([bass.name, bass.clips.length, compsOf(bass).length, bass.sends.length], ['T2', 1, 0, 1]);
});

test('+ MACHINE onto a track with all five stages used writes everything else and says so', () => {
  let song = toSong(pair()).song;
  for (let n = 0; n < 5; n++) song = run(song, { befehl: 'insert_setzen', strang_id: song.spuren[1].id, pos: n, art: 'eq' });
  const made = toSong(write(pair(), 2, { duck: 0.7 }), song);
  assert.deepEqual(made.hints, ['DUCK not written on T2: all 5 stages of the track are in use']);
  assert.deepEqual([made.song.spuren[1].clips.length, made.song.spuren[1].inserts.length], [2, 5]);
});

test('+ MACHINE with no EQ stage left writes the hall without its low cut and says so', () => {
  const made = toSong(write(pair(), 2, { rev: -12 }), fillPool(neuesProjekt('song'), 'eq'));
  assert.deepEqual(made.hints, [`REV written without its low cut: all ${MAX_INS.eq} EQ stages of the song are in use`]);
  const [hall] = made.song.returns;
  assert.deepEqual([hall.hall.an, hall.inserts ?? [], made.song.spuren.at(-1).sends[0].db], [true, [], -12]);
});

test('a tempo the mixer turns reaches the release rows without a project write; a held release is left alone', () => {
  const p = write(run(box(), { befehl: 'tempo_setzen', bpm: 140 }), 2, { duck: 0.6 });
  let bpm = 140, now = 0, project = p;
  const sent = [];
  const duck = new DuckTempo({ projekt: () => project, bpm: () => bpm, beat: () => 8, jetzt: () => now, sende: (a, f) => sent.push([a, f.pfad, f.nach]) });
  duck.tick();
  assert.deepEqual(sent, [], 'the project tempo: the core has these rows already');
  bpm = 160;
  now = 100;
  duck.tick();
  assert.deepEqual(sent, [], 'a project that just changed is given time to reach the core');
  now = 1000;
  duck.tick();
  duck.tick();
  const path = `ins/komp/${duckStage(tracks(p)[1]).slot}/release`;
  assert.deepEqual(sent, [['/k/teil', path, duckReleaseMs(160)]]);
  duck.forget();   // a new core gets the project's rows, then the tempo's
  duck.tick();
  now = 2000;
  duck.tick();
  assert.equal(sent.length, 2);
  project = write(p, 'master', { duck_release: 200 });
  duck.tick();
  now = 3000;
  duck.tick();
  assert.equal(sent.length, 2);
});

test('refusals: out of range, master fields on a unit and unit fields on the master', () => {
  const p = box();
  const reason = (ziel, a) => { try { plan(p, ziel, a); } catch (e) { assert.ok(e instanceof BefehlFehler, String(e)); return e.grund; } return 'accepted'; };
  for (const [ziel, a] of [[1, { rev_decay: 2 }], [1, { duck_from: 2 }], [1, { duck: 1.5 }], [1, { rev: 3 }], ['master', { duck: 0.5 }],
    ['master', { duck_from: 9 }], ['master', { duck_release: 5 }], ['master', { rev_decay: 60 }], ['master', { rev_lowcut: 5 }]]) {
    assert.equal(reason(ziel, a), 'argument_ungueltig', JSON.stringify([ziel, a]));
  }
});
