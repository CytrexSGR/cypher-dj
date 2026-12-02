// Mix round part 2: the note proposals (project/notes_variants.ts). Each move on a small 4-bar clip: the candidate is ONE move, valid project
// commands, pitches in the scale, nothing when it changes nothing, linked pattern clips handled, the reference groove (`referenz`) from a fake file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { notenVarianten, aktiveNotenZahl, grooveVonDatei, grooveRolle, GrooveFehler, NOTEN_ARTEN, VERSATZ_MAX_MS } from '../project/notes_variants.ts';
import { kopie } from './support/project.mjs';

const GERAET = { art: 'intern', name: 'bk', graph: 'fm-bass', parameter: {} };
const N = (beat, ton, laenge = 0.5, vel = 100) => ({ beat, laenge, ton, vel });
const A_MOLL = new Set([9, 11, 0, 2, 4, 5, 7]);
const lauf = (p, ...b) => fuehreListeAus(kopie(p), b).projekt;
// s1: one 4-bar clip (16 beats), A minor; s2: an audio track
function projekt(noten, extra = {}) {
  let p = lauf(neuesProjekt('x'), { befehl: 'tonart_setzen', grundton: 9, skala: 'minor' },
    { befehl: 'spur_neu', art: 'instrument', name: 'Lead', geraet: GERAET }, { befehl: 'spur_neu', art: 'audio', name: 'Au' },
    { befehl: 'clip_neu', spur_id: 's1', art: 'midi', name: 'm', start_beat: 0, laenge_beats: 16, noten });
  if (extra.loop) p = lauf(p, { befehl: 'loop_setzen', ...extra.loop });
  return p;
}
const spur = (p) => p.spuren[0];
const neu = (p, art, opts = {}) => notenVarianten(p, spur(p), { arten: [art], ...opts });
const anwenden = (p, k) => lauf(p, ...k.befehle);
const noten = (p) => p.spuren[0].clips[0].noten;
// a melody: 4 bars of 4 quarter notes in A minor, bars 3 and 4 repeat bars 1 and 2
const BAR1 = [57, 60, 64, 62], BAR2 = [60, 64, 67, 64];
const MELODIE = [...BAR1, ...BAR2, ...BAR1, ...BAR2].map((t, i) => N(i, t, 0.5));

test('the track has notes in the range, or the module says so', () => {
  const p = projekt(MELODIE);
  assert.equal(aktiveNotenZahl(p, spur(p)), 16);
  assert.equal(aktiveNotenZahl(p, p.spuren[1]), 0);
  assert.deepEqual(notenVarianten(p, p.spuren[1]), []);
});

test('legato: monophonic notes last until the next onset, at most 2 beats; one command that applies', () => {
  const p = projekt(MELODIE);
  const [k] = neu(p, 'legato');
  assert.equal(k.art, 'legato');
  assert.match(k.text, /connected/);
  assert.deepEqual(k.befehle.map((b) => b.befehl), ['noten_aendern']);
  const q = anwenden(p, k);
  assert.ok(noten(q).every((n) => n.laenge === 1), 'every quarter note now fills its beat');
  assert.deepEqual(neu(q, 'legato'), [], 'nothing left to change');
  // a chord is not a monophonic line: left out
  const akkord = projekt([N(0, 57), N(0, 60), N(2, 64)]);
  assert.deepEqual(neu(akkord, 'legato'), []);
});

test('luft: drops fast off-grid fillers, keeps the first onset of the beat and at least half', () => {
  const p = projekt([N(0, 57), N(0.25, 60, 0.25), N(0.75, 62, 0.25), N(1, 64), N(1.5, 62), N(2, 57), N(2.25, 59, 0.25)]);
  const [k] = neu(p, 'luft');
  const q = anwenden(p, k);
  const t = noten(q).map((n) => n.beat);
  assert.deepEqual(t, [0, 1, 1.5, 2]);
  assert.ok(t.includes(0) && t.includes(1) && t.includes(2) && t.includes(1.5));
  assert.ok(!t.includes(0.25) && !t.includes(0.75));
  assert.ok(noten(q).length >= noten(p).length / 2);
  assert.deepEqual(neu(projekt(MELODIE), 'luft'), [], 'a plain quarter line has no filler');
});

test('oktave: the second half of the phrase moves one octave, the pitch classes stay', () => {
  const p = projekt(MELODIE);
  const [k] = neu(p, 'oktave');
  const q = anwenden(p, k);
  const vor = noten(p), nach = noten(q);
  nach.forEach((n, i) => {
    assert.equal(((n.ton - vor[i].ton) % 12 + 12) % 12, 0);
    assert.equal(Math.abs(n.ton - vor[i].ton), i >= 8 ? 12 : 0, `note ${i}`);
  });
  assert.ok(nach.every((n) => A_MOLL.has(n.ton % 12)));
});

test('synkope: in every second bar the notes on a beat move a 16th earlier', () => {
  const p = projekt(MELODIE);
  const q = anwenden(p, neu(p, 'synkope')[0]);
  noten(q).forEach((n, i) => {
    const bar = Math.floor(i / 4);
    assert.equal(n.beat, bar % 2 === 1 ? i - 0.25 : i, `note ${i}`);
  });
});

test('antwort: a repeated second half closes on another tone of the scale (root when the question did not end there)', () => {
  const p = projekt(MELODIE);
  const [k] = neu(p, 'antwort');
  assert.equal(k.art, 'antwort');
  const q = anwenden(p, k);
  const vor = noten(p), nach = noten(q);
  const geaendert = nach.map((n, i) => i).filter((i) => nach[i].ton !== vor[i].ton);
  assert.deepEqual(geaendert, [15], 'only the last note');
  assert.equal(nach[15].ton % 12, 9, 'the question ended on E (64), the answer closes on the root A');
  assert.ok(Math.abs(nach[15].ton - vor[15].ton) <= 6);
  // halves that differ: left alone
  const anders = projekt([...MELODIE.slice(0, 8), ...[55, 57, 59, 60, 62, 64, 65, 67].map((t, i) => N(8 + i, t))]);
  assert.deepEqual(neu(anders, 'antwort'), []);
  // the question ends on the root: the answer goes to the fifth
  const wurzel = projekt([...[57, 60, 64, 57, 57, 60, 64, 57].map((t, i) => N(i, t)), ...[57, 60, 64, 57, 57, 60, 64, 57].map((t, i) => N(8 + i, t))]);
  const w = anwenden(wurzel, neu(wurzel, 'antwort')[0]);
  assert.equal(noten(w)[15].ton % 12, 4, 'A -> E');
});

test('antwort without a key: the pitch set of the clip stands for the scale', () => {
  let p = projekt(MELODIE);
  p = lauf(p, { befehl: 'tonart_setzen', aus: true });
  assert.equal(p.tonart, undefined);
  const [k] = neu(p, 'antwort');
  const q = anwenden(p, k);
  const set = new Set(MELODIE.map((n) => n.ton % 12));
  assert.ok(noten(q).every((n) => set.has(n.ton % 12)), 'no tone outside the clip');
});

test('akzent: off-beat 16ths get the accent, the other notes 20 softer; needs both kinds', () => {
  const p = projekt([N(0, 57, 0.25, 100), N(0.25, 60, 0.25, 100), N(1, 64, 0.25, 100), N(1.75, 62, 0.25, 100)]);
  const [k] = neu(p, 'akzent');
  const n = noten(anwenden(p, k));
  assert.deepEqual(n.map((x) => x.vel), [80, 110, 80, 110]);
  assert.deepEqual(neu(projekt(MELODIE), 'akzent'), [], 'no off-beat 16th: nothing');
});

test('all moves: at most 6, each one move, deterministic, none that changes nothing; arten limits the set', () => {
  const p = projekt([N(0, 57, 0.25), N(0.25, 60, 0.25), N(1, 64, 0.25), N(1.75, 62, 0.25), ...MELODIE.slice(4).map((n) => N(n.beat + 1, n.ton))]);
  const a = notenVarianten(p, spur(p)), b = notenVarianten(p, spur(p));
  assert.deepEqual(a, b);
  assert.ok(a.length >= 3 && a.length <= 6);
  assert.equal(new Set(a.map((x) => x.art)).size, a.length);
  assert.ok(a.every((x) => NOTEN_ARTEN.includes(x.art) && x.text.length <= 80 && x.befehle.length >= 1));
  for (const k of a) anwenden(p, k);   // every candidate is a valid command list
  assert.deepEqual(notenVarianten(p, spur(p), { arten: ['legato'] }).map((x) => x.art), ['legato']);
  assert.ok(!a.some((x) => x.art === 'referenz'), 'no reference without a groove');
});

test('the loop range: only the notes inside it are touched', () => {
  const p = projekt(MELODIE, { loop: { an: true, von_beat: 0, bis_beat: 8 } });
  assert.equal(aktiveNotenZahl(p, spur(p)), 8);
  const q = anwenden(p, neu(p, 'legato')[0]);
  assert.deepEqual(noten(q).map((n) => n.laenge), [1, 1, 1, 1, 1, 1, 1, 1, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5]);
});

test('a linked pattern (verbund): one command for the pattern, the members stay equal', () => {
  let p = projekt(MELODIE.slice(0, 4));
  p = lauf(p, { befehl: 'clip_neu', spur_id: 's1', art: 'midi', name: 'b', start_beat: 16, laenge_beats: 16 },
    { befehl: 'clip_verknuepfen', clip_id: 'c2', mit: 'c1' });
  const k = neu(p, 'legato');
  assert.equal(k.length, 1);
  assert.equal(k[0].befehle.length, 1, 'one clip of the pattern gets the command');
  const q = anwenden(p, k[0]);   // the check of the project (verbund_ungleich) passes
  const [c1, c2] = q.spuren[0].clips;
  assert.deepEqual(c1.noten.map((n) => n.laenge), c2.noten.map((n) => n.laenge));
});

// ---- referenz ----
const GROOVE = { schema: 1, bass: { noten: [
  { takt: 3, beat: 0, ton: 33, laenge: 0.75, versatz_ms: 0, vel: 120 },
  { takt: 3, beat: 0.75, ton: 33, laenge: 0.25, versatz_ms: 12, vel: 70 },
  { takt: 3, beat: 2, ton: 36, laenge: 1.5, versatz_ms: -6, vel: 100 },
  { takt: 4, beat: 0.5, ton: 33, laenge: 0.5, versatz_ms: 0, vel: 90 },
  { takt: 4, beat: 1.25, ton: 40, laenge: 1, versatz_ms: 0, vel: 110 }] } };

test('referenz: pitches stay in order per bar, onsets, lengths, micro timing and velocity come from the reference bars (cycled)', () => {
  const g = grooveVonDatei(GROOVE, 'fake-ref');
  assert.equal(g.bass.length, 2);
  const p = projekt(MELODIE);
  const [k] = neu(p, 'referenz', { groove: g });
  assert.equal(k.art, 'referenz');
  assert.equal(k.text, 'Rhythm of fake-ref');
  assert.deepEqual(k.befehle.map((b) => b.befehl), ['noten_loeschen', 'noten_neu']);
  const q = anwenden(p, k);
  const n = noten(q);
  assert.equal(n.length, 16, 'the note count is unchanged: no pitch dropped, none added');
  // bar 1: reference bar 3 has 3 onsets (0, .75, 2) for 4 notes: the 4th time is the track's own onset 1; pitches 57 60 64 62 in order
  assert.deepEqual(n.slice(0, 4).map((x) => [x.beat, x.ton, x.laenge, x.vel]),
    [[0, 57, 0.75, 120], [0.75, 60, 0.25, 70], [1, 64, 0.5, 100], [2, 62, 1.5, 100]]);
  // 120 BPM: a 16th is 125 ms: +12 ms = 10 %, -6 ms = -5 %; the own onset carries none
  assert.deepEqual(n.slice(0, 4).map((x) => x.versatz), [undefined, 10, undefined, -5]);
  // bar 2: reference bar 4 (.5, 1.25) plus the own onsets 0 and 1, pitches 60 64 67 64 in order
  assert.deepEqual(n.slice(4, 8).map((x) => [x.beat, x.ton]), [[4, 60], [4.5, 64], [5, 67], [5.25, 64]]);
  // bar 3 cycles back to the first reference bar
  assert.deepEqual(n.slice(8, 12).map((x) => x.beat), [8, 8.75, 9, 10]);
  assert.ok(n.every((x) => A_MOLL.has(x.ton % 12)));
  // a melody that already has exactly this rhythm: nothing to change
  assert.deepEqual(neu(q, 'referenz', { groove: g }), []);
});

test('the groove file: bass or melody notes are required, a malformed note is refused', () => {
  assert.throws(() => grooveVonDatei({ schema: 1 }, 'x'), GrooveFehler);
  assert.throws(() => grooveVonDatei({ melodie: { noten: [{ takt: 1, beat: 4, laenge: 1, vel: 1 }] } }, 'x'), GrooveFehler);
  assert.deepEqual(Object.keys(grooveVonDatei({ melodie: { noten: [{ takt: 1, beat: 0, laenge: 1, vel: 9 }] } }, 'x')).sort(), ['melodie', 'name']);
  assert.throws(() => grooveVonDatei({ bass: { noten: [] } }, 'x'), GrooveFehler);
  assert.throws(() => grooveVonDatei({ bass: { noten: [{ takt: 1, beat: 5, laenge: 1, vel: 1 }] } }, 'x'), GrooveFehler);
  assert.equal(grooveVonDatei({ ...GROOVE, name: 'Named' }, 'file').name, 'Named');
});

test('a drum track gets only the moves that keep every pitch (a pitch names a drum)', async () => {
  const { istTrommelSpur, TROMMEL_ARTEN } = await import('../project/notes_variants.ts');
  let p = lauf(neuesProjekt('d'), { befehl: 'spur_neu', art: 'instrument', name: 'Drums', geraet: { art: 'intern', name: 'bk', graph: 'drums-909', parameter: {} } },
    { befehl: 'clip_neu', spur_id: 's1', art: 'midi', name: 'm', start_beat: 0, laenge_beats: 16, noten: MELODIE });
  assert.ok(istTrommelSpur(p.spuren[0]));
  assert.ok(!istTrommelSpur({ geraet: GERAET }));
  const ks = notenVarianten(p, p.spuren[0], { arten: [...NOTEN_ARTEN] });
  assert.ok(ks.length > 0 && ks.every((k) => TROMMEL_ARTEN.includes(k.art)), ks.map((k) => k.art).join());
});

// ---- referenz: roles, no pitch dropped, capped micro timing ----
const MEL_GERAET = { art: 'intern', name: 'bk', graph: 'pluck-lead', parameter: {} };
// the lead of the owner's verdict: 4 bars, 5 notes per bar on 0, .75, 1.5, 2.5, 3, A minor
const LEAD_BAR = [[0, 69], [0.75, 72], [1.5, 71], [2.5, 67], [3, 69]];
const LEAD = [0, 1, 2, 3].flatMap((b) => LEAD_BAR.map(([beat, ton]) => N(b * 4 + beat, ton + (b === 2 ? 3 : 0), 0.5)));
const mitGeraet = (p, geraet) => { const q = kopie(p); q.spuren[0].geraet = geraet; return q; };
const bar = (beat, versatz_ms = 0) => ({ beat, laenge: 0.25, vel: 90, versatz_ms });
// reference bar patterns as groove-file notes: takt, beat, ...
const datei = (rolle, bars) => ({ [rolle]: { noten: bars.flatMap((b, i) =>
  b.map((x) => ({ takt: i + 1, ton: 40, ...x, laenge: x.laenge ?? 0.25, vel: x.vel ?? 90 }))) } });
const OFFBEAT = [{ beat: 1.25 }, { beat: 1.5 }, { beat: 3.25 }, { beat: 3.5 }];       // the tech-house bass of Sweet Devil: never on the one

test('role: bass below the median pitch 48 or "bass" in the device or graph name, else melody', () => {
  const lead = projekt(LEAD);
  assert.equal(grooveRolle(spur(mitGeraet(lead, MEL_GERAET))), 'melodie');
  assert.equal(grooveRolle(spur(mitGeraet(lead, { ...MEL_GERAET, graph: 'Sub-Bass 2' }))), 'bass');
  assert.equal(grooveRolle(spur(mitGeraet(lead, { art: 'intern', name: 'bassline', parameter: {} }))), 'bass');
  const tief = projekt([36, 36, 43, 41, 48].map((t, i) => N(i, t)));
  assert.equal(grooveRolle(spur(mitGeraet(tief, MEL_GERAET))), 'bass');                  // median 41 < 48
  assert.equal(grooveRolle(spur(mitGeraet(projekt([47, 48, 49].map((t, i) => N(i, t))), MEL_GERAET))), 'melodie');   // median 48 is not below 48
});

test('referenz: a melody track takes the melody role, a bass track the bass role; the role missing in the file leaves the move out', () => {
  const eins = [0, 1, 2, 2.5, 3].map((beat) => ({ beat }));
  const g = grooveVonDatei({ ...datei('bass', [OFFBEAT, OFFBEAT]), ...datei('melodie', [eins]) }, 'ref');
  const lead = mitGeraet(projekt(LEAD), MEL_GERAET);
  const [k] = neu(lead, 'referenz', { groove: g });
  assert.deepEqual(noten(anwenden(lead, k)).slice(0, 5).map((x) => x.beat), [0, 1, 2, 2.5, 3], 'melody role: the bar starts on the one');
  const bassSpur = mitGeraet(projekt(LEAD), { ...MEL_GERAET, graph: 'fm-bass' });
  const [kb] = neu(bassSpur, 'referenz', { groove: g });
  // bass role: the four offbeat onsets of the reference plus the track's own first onset (0) for the fifth note
  assert.deepEqual(noten(anwenden(bassSpur, kb)).slice(0, 5).map((x) => x.beat), [0, 1.25, 1.5, 3.25, 3.5]);
  // role missing: bass-only file for a melody track, melody-only file for a bass track
  assert.deepEqual(neu(lead, 'referenz', { groove: grooveVonDatei(datei('bass', [OFFBEAT]), 'b') }), []);
  assert.deepEqual(neu(bassSpur, 'referenz', { groove: grooveVonDatei(datei('melodie', [[{ beat: 0 }]]), 'm') }), []);
});

test('referenz in a default round: a bass track gets it, a melody track only when the move is named in arten', () => {
  const g = grooveVonDatei({ ...datei('bass', [OFFBEAT]), ...datei('melodie', [[{ beat: 0 }, { beat: 2 }]]) }, 'ref');
  const lead = mitGeraet(projekt(LEAD), MEL_GERAET), bassSpur = mitGeraet(projekt(LEAD), { ...MEL_GERAET, graph: 'fm-bass' });
  assert.ok(!notenVarianten(lead, spur(lead), { groove: g }).some((k) => k.art === 'referenz'), 'melody: not in the default round');
  assert.ok(notenVarianten(bassSpur, spur(bassSpur), { groove: g }).some((k) => k.art === 'referenz'), 'bass: in the default round');
  assert.equal(neu(lead, 'referenz', { groove: g }).length, 1, 'melody: named in arten');
});

test('referenz: every pitch of the track stays, in order, in every bar (fewer, equal and more reference onsets than notes)', () => {
  const imTakt = (q, b) => noten(q).filter((x) => x.beat >= b * 4 && x.beat < b * 4 + 4);
  const tonfolge = (q) => [0, 1, 2, 3].map((b) => imTakt(q, b).sort((x, y) => x.beat - y.beat).map((x) => x.ton));
  const vorher = [0, 1, 2, 3].map((b) => LEAD.slice(b * 5, b * 5 + 5).map((x) => x.ton));
  const onsets = (...l) => l.map((beat) => ({ beat }));
  for (const ref of [OFFBEAT, onsets(0, 2), onsets(0, 0.5, 1, 1.5, 2), onsets(0, 0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 3.5), onsets(3.75)]) {
    const p = mitGeraet(projekt(LEAD), MEL_GERAET);
    const [k] = neu(p, 'referenz', { groove: grooveVonDatei(datei('melodie', [ref]), 'r') });
    assert.ok(k, `${JSON.stringify(ref.map((x) => x.beat))}: a change`);
    const q = anwenden(p, k);
    assert.deepEqual(tonfolge(q), vorher, `${JSON.stringify(ref.map((x) => x.beat))}: pitches`);
    assert.equal(noten(q).length, 20, 'the note count is unchanged');
    for (let b = 0; b < 4; b++) {
      const t = imTakt(q, b).map((x) => x.beat - b * 4).sort((x, y) => x - y);
      assert.equal(new Set(t).size, 5, 'no two notes on one time');
      assert.ok(t[0] <= Math.min(...ref.map((x) => x.beat)) + 1e-9, 'the bar starts at or before the first reference onset');
    }
  }
});

test('referenz: more notes than reference onsets: the reference onsets plus the track\'s own onsets for the rest', () => {
  const p = mitGeraet(projekt(LEAD), MEL_GERAET);
  const [k] = neu(p, 'referenz', { groove: grooveVonDatei(datei('melodie', [[{ beat: 0 }, { beat: 2, laenge: 1 }]]), 'r') });
  // track onsets 0 .75 1.5 2.5 3 against reference 0 and 2: times 0, 2 + own 0.75 and 1.5 (0 is taken, 0.75 and 1.5 follow)
  assert.deepEqual(noten(anwenden(p, k)).slice(0, 5).map((x) => x.beat), [0, 0.75, 1.5, 2, 2.5]);
});

test('referenz: the micro timing is capped at +-15 ms (12 % of a 16th at 120 BPM), small values pass', () => {
  assert.equal(VERSATZ_MAX_MS, 15);
  const p = mitGeraet(projekt(LEAD), MEL_GERAET);
  const ref = [bar(0, 46.7), bar(0.75, -60.9), bar(1.5, 8), bar(2.5, -15), bar(3, 15.1)];
  const [k] = neu(p, 'referenz', { groove: grooveVonDatei({ melodie: { noten: ref.map((x) => ({ takt: 1, ...x })) } }, 'r') });
  const n = noten(anwenden(p, k)).slice(0, 5);
  assert.deepEqual(n.map((x) => x.versatz), [12, -12, 6, -12, 12]);
  assert.ok(noten(anwenden(p, k)).every((x) => Math.abs(x.versatz ?? 0) <= 12));
});
