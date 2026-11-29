// Studio jam stage 2, task E3: the builder of the song draft (baueEntwurf): a list of states in, a production project out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt } from '../project/model.ts';
import { pruefeProjekt } from '../project/model_check_project.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { vorlageBefehle, vorlageVon } from '../project/werkbank.ts';
import { musterAbdruck, wendeMusterAn } from '../project/pattern_clip.ts';
import { baueEntwurf } from '../project/jam_draft.ts';
import { JAM_TAKTE, jamSchleife, schleifenBegrenzt, schleifenErgebnis } from '../project/jam_loop.ts';
import { szenenFolge } from '../areas/proj/jam_read.ts';
import { musterZuEreignissen } from '../../generator/src/pattern_ereignisse.mjs';

const KLAENGE = [['bd:0', 0], ['bd:1', 1], ['hh:0', 3], ['sd:0', 5]].map(([name, note]) => ({ name, note }));

// the template module (two tracks) plus a third, a kit track, and a fourth
const modul = () => {
  const p = fuehreListeAus({ ...neuesProjekt('M'), werkbank: { schema: 1 } }, vorlageBefehle(vorlageVon('techno-130-start'))).projekt;
  const s3 = structuredClone(p.spuren[1]);
  Object.assign(s3, { id: 's3', nr: 3, name: 'Kit', geraet: { art: 'intern', name: 'kit', kit: 'minikit' } });
  s3.clips[0].id = 'c3'; s3.clips[0].noten = [];
  const s4 = structuredClone(p.spuren[1]);
  Object.assign(s4, { id: 's4', nr: 4, name: 'Lead' });
  s4.clips[0].id = 'c4';
  p.spuren.push(s3, s4);
  p.naechste_id = { ...p.naechste_id, spur: 5, clip: 5 };
  return p;
};
const note = (beat, ton, laenge = 0.5) => ({ beat, laenge, ton, vel: 100 });
// the fake evaluation: fixed notes per code (the same for every track); any other text goes through the real evaluation as the route does it
const TEXTE = {
  p1: [note(0, 36)],
  p4: [note(0, 40), note(4, 41), note(8, 42), note(12, 43)],
  zufall: [note(1.5, 50), note(5.25, 51), note(9, 52), note(14.5, 53)],
  p2: [note(0, 60), note(1, 61), note(4, 62), note(6, 63)],
  halte: [note(0, 71), note(7.5, 70, 8), note(12, 72, 1)],   // a note from loop beat 7.5 to 15.5 across the middle of a 4-bar loop
};
const KURVE = [{ ziel: 'spur_pan', punkte: [{ beat: 0, wert: -1 }, { beat: 8, wert: 1 }] }];
function echt(code, loop, spur) {
  const erg = musterZuEreignissen({ code, takte: JAM_TAKTE });
  assert.ok(erg.ok, JSON.stringify(erg));
  const kit = spur.geraet?.art === 'intern' && spur.geraet.name === 'kit' ? spur.geraet.kit : null;
  const l = loop === 0 ? jamSchleife(erg).loop_takte : loop;
  const r = wendeMusterAn(schleifenErgebnis(erg, l), spur, kit ? KLAENGE : null, kit, () => 0);
  assert.ok(!('grund' in r), JSON.stringify(r));
  return { noten: r.noten.map((n) => ({ beat: n.beat, laenge: n.laenge, ton: n.ton, vel: n.vel })), loop_takte: l, huellkurven: r.huellkurven, ohne_ziel: r.ohne_ziel };
}
const auswertung = (code, loop, spur) => {
  if (code === 'kurve') return { noten: TEXTE.p4.map((n) => ({ ...n })), loop_takte: loop || 4, huellkurven: structuredClone(KURVE) };
  if (!TEXTE[code]) return echt(code, loop, spur);
  return { noten: TEXTE[code].map((n) => ({ ...n })), loop_takte: loop || 2 };
};
const strudelNoten = (code, loop, spur) => (TEXTE[code] && loop !== 0 ? auswertung(code, loop, spur).noten : auswertung(code, loop, spur));
const S = (code, loop_takte, phase_takte = 0) => ({ quelle: 'strudel', code, loop_takte, phase_takte });
const H = (noten, loop_takte, phase_takte = 0) => ({ quelle: 'hand', noten, loop_takte, phase_takte });
const STUMM = { quelle: 'stumm' };
const e = (takt, spur, stand, extra = {}) => ({ takt, spur, stand, ...extra });
const quelle = (takte, staende, szenen = []) => ({ takte, tempo_bpm: 128, staende, szenen });
const clips = (p, id) => p.spuren.find((s) => s.id === id).clips;
const roh = (noten) => noten.map((x) => [x.beat, x.ton, x.laenge]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const spanne = (p, id) => clips(p, id).map((c) => [c.start_beat, c.laenge_beats, c.loop_beats]);

test('three tracks and known entries: a start inside the loop is a head and then the loop clip', () => {
  const q = quelle(16, [e(1, 's1', H(TEXTE.p1, 1)), e(5, 's2', S('p2', 2, 0)), e(9, 's4', S('p4', 4, 1)), e(13, 's1', STUMM)]);
  const p = baueEntwurf(modul(), q, strudelNoten);
  assert.equal(p.werkbank, undefined);
  assert.equal(p.tempo_bpm, 128);
  assert.deepEqual(p.loop, { an: false, von_beat: 0, bis_beat: 64 });
  assert.deepEqual(spanne(p, 's1'), [[0, 48, 4]]);
  assert.deepEqual(spanne(p, 's2'), [[16, 48, 8]]);
  const [b] = clips(p, 's2');
  assert.deepEqual(b.muster, { code: 'p2', loop_takte: 2, phase_takte: 0, abdruck: musterAbdruck(b) });
  // the lead starts in loop bar 1 at bar 9 and plays 16 bars to the end: a head of 3 bars (loop beats 4..16 from clip beat 0), then the loop clip
  const [kopf, schleife] = clips(p, 's4');
  assert.deepEqual([kopf.start_beat, kopf.laenge_beats, kopf.loop_beats], [32, 12, undefined]);
  assert.deepEqual(roh(kopf.noten), [[0, 41, 0.5], [4, 42, 0.5], [8, 43, 0.5]]);
  assert.deepEqual(kopf.muster, { code: 'p4', loop_takte: 4, phase_takte: 1, abdruck: musterAbdruck(kopf) });
  assert.deepEqual([schleife.start_beat, schleife.laenge_beats, schleife.loop_beats], [44, 20, 16]);
  assert.deepEqual(roh(schleife.noten), roh(TEXTE.p4));
  assert.deepEqual(schleife.muster, { code: 'p4', loop_takte: 4, phase_takte: 0, abdruck: musterAbdruck(schleife) });
  assert.equal(kopf.name, schleife.name);
  assert.equal(new Set(p.spuren.flatMap((s) => s.clips.map((c) => c.id))).size, 4);
  assert.ok(pruefeProjekt(p).projekt);
});

test('a hold note across the phase: no head note, the full length in the loop clip (the probe: note 7.5 long 8, loop 4 bars, phase 2)', () => {
  const p = baueEntwurf(modul(), quelle(12, [e(1, 's2', S('halte', 4, 2))]), strudelNoten);
  const [kopf, schleife] = clips(p, 's2');
  assert.deepEqual([kopf.start_beat, kopf.laenge_beats, kopf.loop_beats], [0, 8, undefined]);
  assert.deepEqual(roh(kopf.noten), [[4, 72, 1]]);
  assert.deepEqual([schleife.start_beat, schleife.laenge_beats, schleife.loop_beats], [8, 40, 16]);
  assert.deepEqual(roh(schleife.noten), roh(TEXTE.halte));
  assert.ok(pruefeProjekt(p).projekt);
});

test('a hand stretch in the middle of its loop has a head too, and no pattern', () => {
  const h = [note(0, 60), note(4, 61)];
  const p = baueEntwurf(modul(), quelle(6, [e(1, 's1', H(h, 2, 1))]), strudelNoten);
  const [kopf, schleife] = clips(p, 's1');
  assert.deepEqual(roh(kopf.noten), [[0, 61, 0.5]]);
  assert.deepEqual([kopf.start_beat, kopf.laenge_beats, kopf.loop_beats, kopf.muster], [0, 4, undefined, undefined]);
  assert.deepEqual([schleife.start_beat, schleife.laenge_beats, schleife.loop_beats, schleife.muster], [4, 20, 8, undefined]);
  assert.deepEqual(roh(schleife.noten), roh(h));
  assert.equal(kopf.name, 'Notes');
});

test('hand notes behind the loop end stay silent: the probe (notes at 0 and 6, loop of one bar) and a note exactly on the loop end', () => {
  const p = baueEntwurf(modul(), quelle(4, [e(1, 's1', H([note(0, 60), note(6, 61)], 1)), e(1, 's2', H([note(0, 60), note(16, 61)], 4))]), strudelNoten);
  assert.deepEqual(clips(p, 's1')[0].noten.map((n) => n.ton), [60]);
  assert.deepEqual(clips(p, 's2')[0].noten.map((n) => n.ton), [60]);
  // the same for a scene order
  const m = modul();
  m.werkbank.jam_szenen = [{ id: 'z1', name: 'A', spuren: { s1: { quelle: 'hand', noten: [note(0, 60), note(6, 61)], loop_takte: 1 } } }];
  const q = szenenFolge(m, ['A'], 4);
  assert.deepEqual(clips(baueEntwurf(m, q, strudelNoten), 's1')[0].noten.map((n) => n.ton), [60]);
});

test('a section shorter than the rest of the pass is the head only, cut at its end', () => {
  const p = baueEntwurf(modul(), quelle(4, [e(1, 's2', S('p4', 8, 3)), e(3, 's2', STUMM)]), strudelNoten);
  assert.equal(clips(p, 's2').length, 1);
  assert.deepEqual(spanne(p, 's2'), [[0, 8, undefined]]);
  assert.deepEqual(roh(clips(p, 's2')[0].noten), [[0, 43, 0.5]]);
  assert.equal(clips(p, 's2')[0].muster.loop_takte, 8);
  assert.equal(clips(p, 's2')[0].muster.phase_takte, 3);
});

test('a loop clip shorter than its loop has no loop_beats but keeps loop_takte', () => {
  const p = baueEntwurf(modul(), quelle(2, [e(1, 's2', S('p4', 4, 0))]), strudelNoten);
  const [c] = clips(p, 's2');
  assert.equal(c.laenge_beats, 8);
  assert.equal(c.loop_beats, undefined);
  assert.deepEqual([c.muster.loop_takte, c.muster.phase_takte], [4, 0]);
  assert.ok(pruefeProjekt(p).projekt);
});

test('a stumm stretch leaves a gap and a track that ends muted has no clip after its last sound', () => {
  const q = quelle(12, [e(1, 's1', S('p1', 1)), e(4, 's1', STUMM), e(7, 's1', S('p1', 1)), e(10, 's1', STUMM)]);
  const p = baueEntwurf(modul(), q, strudelNoten);
  assert.deepEqual(clips(p, 's1').map((c) => [c.start_beat, c.laenge_beats]), [[0, 12], [24, 12]]);
  assert.ok(clips(p, 's1').every((c) => c.noten.length > 0));
});

test('a state after the take end makes no clip; one in the last bar gets that bar', () => {
  const p = baueEntwurf(modul(), quelle(5, [e(1, 's1', S('p1', 1)), e(5, 's1', S('p4', 4)), e(6, 's1', S('p1', 1)), e(7, 's2', S('p1', 1))]), strudelNoten);
  assert.deepEqual(clips(p, 's1').map((c) => [c.start_beat, c.laenge_beats]), [[0, 16], [16, 4]]);
  assert.equal(clips(p, 's2').length, 0);
});

test('only a head: every track plays its start state for the whole take', () => {
  const q = quelle(8, [e(1, 's1', S('p1', 1)), e(1, 's2', S('p4', 4)), e(1, 's4', STUMM)]);
  const p = baueEntwurf(modul(), q, strudelNoten);
  assert.deepEqual(clips(p, 's1').map((c) => [c.start_beat, c.laenge_beats]), [[0, 32]]);
  assert.deepEqual(spanne(p, 's2'), [[0, 32, 16]]);
  assert.equal(clips(p, 's4').length, 0);
  assert.deepEqual(p.loop.bis_beat, 32);
});

test('repeated states with a continuing phase are one stretch, a jump of the phase starts a new one with its own head', () => {
  const q = quelle(12, [
    e(1, 's2', S('p4', 4, 2)), e(2, 's2', S('p4', 4, 3)), e(3, 's2', S('p4', 4, 0)), e(4, 's2', S('p4', 4, 1)),   // runs on: one stretch
    e(5, 's2', S('p4', 4, 3)),                                                                                    // jump (1 + 1 = 2 expected)
    e(6, 's2', S('p4', 4, 0)), e(8, 's2', S('p4', 4, 2)),                                                         // continues
    e(9, 's2', S('p4', 4, 2)),                                                                                    // jump again
  ]);
  const p = baueEntwurf(modul(), q, strudelNoten);
  assert.deepEqual(clips(p, 's2').map((c) => [c.start_beat, c.laenge_beats, c.muster.phase_takte]),
    [[0, 8, 2], [8, 8, 0], [16, 4, 3], [20, 12, 0], [32, 8, 2], [40, 8, 0]]);
  // stretch 1 (bars 1-4, phase 2): head 2 bars + loop clip 2 bars; stretch 2 (bars 5-8, phase 3): head 1 bar + 3; stretch 3 (bars 9-12, phase 2): 2 + 2
});

test('scene lines become markers with the scene name, clips that start there carry it; two lines at one bar give one marker', () => {
  const q = quelle(12, [e(1, 's1', S('p1', 1), { bezeichnung: 'Kick' }), e(5, 's1', S('p4', 4)), e(7, 's2', S('p4', 4), { bezeichnung: 'Bass' })],
    [{ takt: 1, name: 'Intro' }, { takt: 5, name: 'Drop' }, { takt: 5, name: 'Break' }]);
  const p = baueEntwurf(modul(), q, strudelNoten);
  assert.deepEqual(p.marker.map((m) => [m.id, m.beat, m.name]), [['m1', 0, 'Intro'], ['m2', 16, 'Break']]);
  assert.deepEqual(clips(p, 's1').map((c) => c.name), ['Intro', 'Break']);
  assert.deepEqual(clips(p, 's2').map((c) => c.name), ['Bass']);
  assert.ok(pruefeProjekt(p).projekt);
  assert.equal(baueEntwurf(modul(), quelle(4, [e(1, 's1', S('p1', 1))]), strudelNoten).marker, undefined);
});

test('a scene order of three scenes with 8 bars each gives 24 bars with three markers', () => {
  const m = modul();
  const sz = (code) => ({ quelle: 'strudel', code });
  m.werkbank.jam_szenen = [
    { id: 'z1', name: 'A', spuren: { s1: sz('p1'), s2: { quelle: 'stumm' } } },
    { id: 'z2', name: 'B', spuren: { s2: sz('p4'), s4: { quelle: 'hand', noten: [note(0, 70)], loop_takte: 1 } } },
    { id: 'z3', name: 'C', spuren: { s2: sz('p4'), s1: { quelle: 'stumm' } } },
  ];
  const q = szenenFolge(m, ['A', 'B', 'C'], 8);
  assert.equal(q.takte, 24);
  const p = baueEntwurf(m, q, strudelNoten);
  assert.deepEqual(p.marker.map((x) => [x.beat, x.name]), [[0, 'A'], [32, 'B'], [64, 'C']]);
  assert.deepEqual(p.loop.bis_beat, 96);
  // s2 plays p4 from bar 9 in scene B and goes on through C without a break (undecided loop: the evaluation says 2 bars)
  assert.deepEqual(clips(p, 's2').map((c) => [c.start_beat, c.laenge_beats]), [[32, 64]]);
  assert.deepEqual(clips(p, 's1').map((c) => [c.start_beat, c.laenge_beats]), [[0, 64]]);
  assert.deepEqual(clips(p, 's4').map((c) => [c.start_beat, c.laenge_beats]), [[0, 32], [32, 64]]);
  assert.equal(clips(p, 's1')[0].muster.loop_takte, 2);
  assert.ok(pruefeProjekt(p).projekt);
});

test('the built project passes pruefeProjekt, keeps the module and does not touch it', () => {
  const m = modul();
  m.spuren[0].fader_db = -3;
  const vorher = JSON.stringify(m);
  const q = quelle(16, [e(1, 's1', S('p1', 1)), e(5, 's2', S('p2', 2, 1)), e(9, 's4', H(TEXTE.p2, 2)), e(13, 's1', STUMM)], [{ takt: 5, name: 'X' }]);
  const p = baueEntwurf(m, q, strudelNoten);
  assert.equal(JSON.stringify(m), vorher);
  const r = pruefeProjekt(p);
  assert.ok(r.projekt, JSON.stringify(r));
  assert.equal(p.werkbank, undefined);
  assert.deepEqual(p.spuren.map((s) => [s.id, s.name, s.fader_db, s.geraet]), m.spuren.map((s) => [s.id, s.name, s.fader_db, s.geraet]));
  assert.deepEqual([p.gruppen, p.master], [m.gruppen, m.master]);
  assert.equal(p.format, 'cypherdj-projekt/3');
});

test('a track the module lost is skipped; a module track the take never names has no clip', () => {
  const q = quelle(8, [e(1, 's9', S('p1', 1)), e(1, 's1', S('p1', 1))]);
  const p = baueEntwurf(modul(), q, strudelNoten);
  assert.equal(p.spuren.length, 4);
  assert.equal(clips(p, 's1').length, 1);
  assert.equal(clips(p, 's2').length, 0);
  assert.ok(pruefeProjekt(p).projekt);
});

test('only the loop clips of instrument tracks go: another clip of such a track and a track of another kind stay', () => {
  const m = modul();
  const fremd = structuredClone(m.spuren[1].clips[0]);
  Object.assign(fremd, { id: 'c20', start_beat: 128 });
  m.spuren[1].clips.push(fremd);
  const audio = structuredClone(m.spuren[0]);
  Object.assign(audio, { id: 's7', nr: 7, art: 'audio' });
  audio.clips[0].id = 'c21';
  m.spuren.push(audio);
  const p = baueEntwurf(m, quelle(4, [e(1, 's1', S('p1', 1)), e(1, 's2', S('p1', 1))]), strudelNoten);
  assert.deepEqual(clips(p, 's2').map((c) => c.id).filter((id) => id === 'c20'), ['c20']);
  assert.equal(clips(p, 's2').find((c) => c.id === 'c20').start_beat, 128);
  assert.equal(clips(p, 's2').some((c) => c.id === 'c2'), false, 'the loop clip is gone');
  assert.deepEqual(clips(p, 's7').map((c) => c.id), ['c21']);
  assert.equal(new Set(p.spuren.flatMap((s) => s.clips.map((c) => c.id))).size, p.spuren.flatMap((s) => s.clips).length, 'fresh ids do not clash');
});

test('a mixer mute or solo of the module is lifted in the draft, every other mixer value stays', () => {
  const m = modul();
  Object.assign(m.spuren[0], { mute: true, fader_db: -7, pan: 0.25 });
  m.spuren[1].solo = true;
  const p = baueEntwurf(m, quelle(8, [e(1, 's1', H(TEXTE.p1, 1)), e(1, 's2', S('p2', 2))]), strudelNoten);
  assert.ok(p.spuren.every((s) => s.mute === false && s.solo === false));
  assert.deepEqual([p.spuren[0].fader_db, p.spuren[0].pan], [-7, 0.25]);
  assert.equal(m.spuren[0].mute, true, 'the module is not touched');
});

test('the evaluation is asked per track: the same text on two tracks is evaluated twice', () => {
  const gefragt = [];
  baueEntwurf(modul(), quelle(8, [e(1, 's1', S('p2', 2)), e(1, 's2', S('p2', 2))]), (code, loop, spur) => { gefragt.push(spur?.id); return auswertung(code, loop, spur).noten; });
  assert.deepEqual(gefragt.sort(), ['s1', 's2']);
});

test('envelopes of the pattern come into the clips: whole in the loop clip, cut and moved in the head; the abdruck covers them', () => {
  const p = baueEntwurf(modul(), quelle(8, [e(1, 's2', S('kurve', 4, 1))]), strudelNoten);
  const [kopf, schleife] = clips(p, 's2');
  assert.deepEqual(kopf.huellkurven, [{ ziel: 'spur_pan', punkte: [{ beat: 0, wert: 0 }, { beat: 4, wert: 1 }] }]);
  assert.deepEqual(schleife.huellkurven, KURVE);
  assert.equal(kopf.muster.abdruck, musterAbdruck(kopf));
  assert.equal(schleife.muster.abdruck, musterAbdruck(schleife));
  assert.ok(pruefeProjekt(p).projekt);
});

test('a loop of a fractional number of bars: the hand loop is 4 * loop_takte beats, the phase may be fractional', () => {
  const h = [note(0, 60), note(3, 61), note(5, 62)];   // a loop of 1.5 bars is 6 beats
  const p = baueEntwurf(modul(), quelle(6, [e(1, 's1', H(h, 1.5, 0.5)), e(2, 's1', H(h, 1.5, 0))]), strudelNoten);
  const [kopf, schleife] = clips(p, 's1');
  assert.deepEqual([kopf.start_beat, kopf.laenge_beats, kopf.loop_beats], [0, 4, undefined]);
  assert.deepEqual(roh(kopf.noten), [[1, 61, 0.5], [3, 62, 0.5]]);
  assert.deepEqual([schleife.start_beat, schleife.laenge_beats, schleife.loop_beats], [4, 20, 6]);
  assert.ok(pruefeProjekt(p).projekt, JSON.stringify(pruefeProjekt(p)));
});

// ---- the draft plays like the jam ---------------------------------------------------------------------------------------------------------

const TAKT = 4, EPS = 1e-9;
const sortiert = (l) => l.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
// the notes that ring in the window [von, von + 4) of a list of notes: those that begin in it and those that began before and are still sounding
const fenster = (noten, von, erlaubt = () => true) => sortiert(noten
  .filter((n) => n.beat < von + TAKT - EPS && n.beat + n.laenge > von + EPS && erlaubt(n)).map((n) => [n.beat - von, n.ton, n.laenge]));
const basis = (st, spur) => schleifenBegrenzt(st.quelle === 'hand' ? st.noten : auswertung(st.code, st.loop_takte, spur).noten, st.loop_takte);
// the notes the loop clip of the module played in bar n (the jam side). A state that repeats the one before with the phase running on is no swap
// (nothing changes in the jam); after a swap at bar T with phase f only notes that begin at or after f play in the first pass: a note that began
// before the swap is not played, in the next pass it rings in full.
function jamNoten(q, spur, n) {
  let wirksam = null;
  for (const s of q.staende.filter((x) => x.spur === spur.id && x.takt <= n).sort((a, b) => a.takt - b.takt)) {
    const weiter = wirksam && wirksam.stand.quelle !== 'stumm' && s.stand.quelle === wirksam.stand.quelle && s.stand.loop_takte === wirksam.stand.loop_takte
      && JSON.stringify([s.stand.code, s.stand.noten]) === JSON.stringify([wirksam.stand.code, wirksam.stand.noten])
      && Math.abs((((s.stand.phase_takte - (wirksam.stand.phase_takte + s.takt - wirksam.takt)) % s.stand.loop_takte) + s.stand.loop_takte) % s.stand.loop_takte) < EPS;
    if (!weiter) wirksam = s;
  }
  if (!wirksam || wirksam.stand.quelle === 'stumm') return [];
  const { loop_takte: L, phase_takte: f } = wirksam.stand;
  const k = n - wirksam.takt, pos = (f + k) % L;
  const ersterDurchgang = f + k < L - EPS && f > 0;
  return fenster(basis(wirksam.stand, spur), pos * TAKT, (x) => !ersterDurchgang || x.beat >= f * TAKT - EPS);
}
// the notes the draft plays in bar n: the clip that covers it, its loop applied (the draft side)
function entwurfNoten(p, spur, n) {
  const beat = (n - 1) * TAKT;
  const c = clips(p, spur).find((x) => x.start_beat <= beat + EPS && beat < x.start_beat + x.laenge_beats - EPS);
  if (!c) return [];
  let off = beat - c.start_beat;
  if (c.loop_beats) off %= c.loop_beats;
  return fenster(c.noten, off);
}

test('the draft plays like the jam, bar by bar: hold notes, phases 1 and 3 of 4 and 3 of 8, a short section, a kit pattern with ?, hand notes behind the loop, a rest', () => {
  const hand2 = [note(0, 60), note(5, 61, 2), note(9, 99), note(2, 62)];   // loop of 2 bars: the note at 9 is behind it
  const q = quelle(24, [
    // s1: hand notes, a swap in the middle of the loop at bar 7, a rest, back at bar 14 on the second beat of the loop
    e(1, 's1', H(hand2, 2, 0)), e(2, 's1', H(hand2, 2, 1)), e(3, 's1', H(hand2, 2, 0)), e(7, 's1', H(hand2, 2, 1)),
    e(11, 's1', STUMM), e(14, 's1', H(hand2, 2, 1)),
    // s2: the hold note: loop 4, entered at phase 2, runs on (the repeated lines at 5 and 9 continue), a rest, entered again at phase 1 and 3
    e(2, 's2', S('halte', 4, 2)), e(5, 's2', S('halte', 4, 1)), e(9, 's2', S('halte', 4, 1)),
    e(12, 's2', STUMM), e(14, 's2', S('halte', 4, 1)), e(17, 's2', S('halte', 4, 0)), e(21, 's2', S('halte', 4, 3)),
    // s3: the kit: frozen randomness, loop 4 at phase 3, then loop 8 at phase 3, then a pattern with period 1 on a 4-bar loop, phase 0
    e(1, 's3', S('s("bd*4?")', 4, 3)), e(6, 's3', S('s("bd*4?")', 8, 3)), e(16, 's3', S('s("bd*4?")', 4, 0)),
    // s4: period 4 from phase 1, then a section that ends before the pass does (a head only), then period 1
    e(3, 's4', S('p4', 4, 1)), e(9, 's4', S('zufall', 4, 3)), e(11, 's4', STUMM), e(13, 's4', S('p1', 1, 0)),
  ]);
  const p = baueEntwurf(modul(), q, strudelNoten);
  assert.ok(pruefeProjekt(p).projekt);
  let belegt = 0;
  for (const spur of p.spuren) {
    for (let n = 1; n <= q.takte; n += 1) {
      const soll = jamNoten(q, spur, n), ist = entwurfNoten(p, spur.id, n);
      assert.deepEqual(ist, soll, `${spur.id} bar ${n}`);
      if (soll.length) belegt += 1;
    }
  }
  assert.ok(belegt > 50, `the comparison saw ${belegt} sounding bars`);
  // hand-computed: the hold note (7.5 for 8 beats): swapped in at bar 2 with phase 2 it is silent in bars 2 and 3 and the head holds only the note at 12
  assert.deepEqual(jamNoten(q, p.spuren[1], 2), [], 'bar 2: loop bar 2 holds no note that begins in it');
  assert.deepEqual(jamNoten(q, p.spuren[1], 3), [[0, 72, 1]]);
  assert.deepEqual(jamNoten(q, p.spuren[1], 4), [[0, 71, 0.5]], 'bar 4 is loop bar 0 of the next pass');
  assert.deepEqual(jamNoten(q, p.spuren[1], 5), [[3.5, 70, 8]], 'bar 5 is loop bar 1: now the hold note begins, in full length');
  // the kit really plays: the evaluation through the real route gave notes
  assert.ok(clips(p, 's3').every((c) => c.noten.length > 0), 'the kit clips have notes');
  assert.ok(clips(p, 's3').some((c) => c.noten.length >= 8), 'a "bd*4?" loop of 4 bars has many notes');
});
test('the reasons of ignored controls (ohne_ziel_gruende) reach the caller per track', () => {
  const gehoert = {};
  const gruende = { room: 'kein_send' };
  baueEntwurf(modul(), quelle(8, [e(1, 's1', S('p2', 2)), e(1, 's2', S('p2', 2))]),
    (code, loop, spur) => ({ ...auswertung(code, loop, spur), ohne_ziel: spur.id === 's1' ? ['room'] : [], ...(spur.id === 's1' ? { ohne_ziel_gruende: gruende } : {}) }),
    (id, g) => { gehoert[id] = g; });
  assert.deepEqual(gehoert, { s1: gruende });
});
