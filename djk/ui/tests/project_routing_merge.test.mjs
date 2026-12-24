// 1.10 slice 3, Task 10b: the merge renders dry (the sends are not part of the render tap) and the new track takes over the sends of the sources,
// but only if all sources have identical sends; otherwise merge_sends. Pure calculation here; the real render is a point of the acceptance (Task 13).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt, pruefeFehler, MAX_SPUREN } from '../project/model.ts';
import { laneWert } from '../project/lane.ts';
import { mergePlan, mergeRegler, mergeSicht, baueMergeProjekt, pruefeMergeNochGleich, MergeFehler } from '../project/merge.ts';
import { routingRegler } from '../project/render.ts';
import { grundText } from '../http/reasons.ts';

const SHA = 'c'.repeat(64);
const lauf = (p, b) => fuehreListeAus(p, b, { quelle: 'andreas' }).projekt;
// s1..s3 audio tracks with a clip each, returns r1 (Hall) and r2 (Plate), no groups
function basis() {
  let p = neuesProjekt('T');
  p = lauf(p, ['Kick', 'Bass', 'Lead'].map((name) => ({ befehl: 'spur_neu', art: 'audio', name })));
  for (const id of ['s1', 's2', 's3']) p = lauf(p, [{ befehl: 'clip_neu', spur_id: id, art: 'audio', start_beat: 0, laenge_beats: 16, sha256: SHA, name: id }]);
  return lauf(p, [{ befehl: 'return_neu', name: 'Hall' }, { befehl: 'return_neu', name: 'Plate' }]);
}
const send = (p, s, r, db) => lauf(p, [{ befehl: 'send_setzen', strang_id: s, return_id: r, db }]);
const A = { spur_ids: ['s1', 's2'], von_beat: 4, bis_beat: 12 };
const grund = (f) => { try { f(); } catch (e) { assert.ok(e instanceof MergeFehler, String(e)); return e.grund; } return null; };

test('10b same sends: the new track carries them in the same undo step, the sources are muted', () => {
  const p = send(send(basis(), 's1', 'r1', -6), 's2', 'r1', -6);
  const z = mergePlan(p, A, 'andreas');
  assert.deepEqual(z.sends, [{ id: 'r1', db: -6 }]);
  const { projekt, spurId } = baueMergeProjekt(p, z, { sha256: SHA, pfad: '/x.wav' }, 'andreas');
  const neu = projekt.spuren.find((s) => s.id === spurId);
  assert.deepEqual(neu.sends, [{ id: 'r1', db: -6 }]);
  assert.deepEqual(projekt.spuren.filter((s) => ['s1', 's2'].includes(s.id)).map((s) => s.mute), [true, true]);
  assert.deepEqual(projekt.spuren.find((s) => s.id === 's1').sends, [{ id: 'r1', db: -6 }], 'the sources keep their sends (muted, nothing sounds twice)');
});

test('10b different sends: merge_sends in all three cases; negative control: both without sends passes and the new track carries none', () => {
  let a = send(send(basis(), 's1', 'r1', -6), 's2', 'r1', -9);
  assert.equal(grund(() => mergePlan(a, A, 'andreas')), 'merge_sends', 'a: different levels');
  let b = send(send(basis(), 's1', 'r1', -6), 's2', 'r2', -6);
  assert.equal(grund(() => mergePlan(b, A, 'andreas')), 'merge_sends', 'b: different returns');
  let c = send(basis(), 's1', 'r1', -6);
  assert.equal(grund(() => mergePlan(c, A, 'andreas')), 'merge_sends', 'c: one with a send, one without');
  const z = mergePlan(basis(), A, 'andreas');
  assert.deepEqual(z.sends, []);
  const { projekt, spurId } = baueMergeProjekt(basis(), z, { sha256: SHA, pfad: '/x.wav' }, 'andreas');
  assert.ok(!('sends' in projekt.spuren.find((s) => s.id === spurId)) || projekt.spuren.find((s) => s.id === spurId).sends === undefined);
  assert.equal(grund(() => mergePlan(send(send(basis(), 's1', 'r1', -6), 's2', 'r1', -6), A, 'andreas')), null, 'identical sends are accepted');
});

// The send ride of the sources (send lanes and send envelopes of MIDI clips) goes onto the new track, or the merge is refused: never silently dropped.
const baue = (p, a = A, opt) => {
  const z = mergePlan(p, a, 'andreas', opt);
  const r = baueMergeProjekt(p, z, { sha256: SHA, pfad: '/x.wav' }, 'andreas');
  return { ...r, neu: r.projekt.spuren.find((s) => s.id === r.spurId) };
};
const WURF = [{ beat: 0, wert: -200 }, { beat: 7, wert: -200, form: 'linear' }, { beat: 7, wert: -3, form: 'sprung' }, { beat: 9, wert: -60, form: 'linear' }];
const wurf = (p, s, punkte = WURF) => lauf(p, [{ befehl: 'auto_neu', spur_id: s, ziel: 'send.r1', punkte }]);
const mitSends = () => send(send(basis(), 's1', 'r1', -30), 's2', 'r1', -30);
const bahnen = (s) => (s.automation ?? []).map((l) => [l.ziel, l.punkte]);
// an instrument track (RB-338, renders without a freeze) with a send envelope on its MIDI clip
function midiWurf() {
  let p = lauf(neuesProjekt('T'), [{ befehl: 'spur_neu', art: 'instrument', name: 'Snare', geraet: { art: 'intern', name: 'rb338' } },
    { befehl: 'return_neu', name: 'Delay' }]);
  p = send(p, 's1', 'r1', -30);
  p = lauf(p, [{ befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: 4, laenge_beats: 4, noten: [{ beat: 0, laenge: 1, ton: 40, vel: 90 }] }]);
  return lauf(p, [{ befehl: 'huellkurve_setzen', clip_id: 'c1', ziel: 'send.r1', punkte: [{ beat: 1, wert: -3 }, { beat: 2, wert: -40 }] }]);
}

test('one source: its send lane goes to the new track, locked like before; the source keeps its own', () => {
  let p = wurf(send(basis(), 's1', 'r1', -30), 's1');
  p = lauf(p, [{ befehl: 'auto_aendern', lane_id: p.spuren[0].automation[0].id, gesperrt: true }]);
  const { neu, projekt, lanesVerworfen } = baue(p, { ...A, spur_ids: ['s1'] }, { min: 1 });
  assert.deepEqual(bahnen(neu), [['send.r1', WURF]]);
  assert.equal(neu.automation[0].gesperrt, true);
  assert.equal(lanesVerworfen, 0);
  assert.deepEqual(bahnen(projekt.spuren[0]), [['send.r1', WURF]]);
  assert.equal(pruefeFehler(projekt), null);
});

test('several sources with the same send lane merge and the new track carries it once', () => {
  const { neu, projekt } = baue(wurf(wurf(mitSends(), 's1'), 's2'));
  assert.deepEqual(bahnen(neu), [['send.r1', WURF]]);
  assert.equal(pruefeFehler(projekt), null);
});

test('send lanes that differ, or a lane on one source only, refuse with merge_sends and a sentence that names the way out', () => {
  for (const [fall, p] of [['one lane only', wurf(mitSends(), 's1')], ['other points', wurf(wurf(mitSends(), 's1'), 's2', [{ beat: 0, wert: -9 }])]]) {
    assert.throws(() => mergePlan(p, A, 'andreas'), (e) => e instanceof MergeFehler && e.grund === 'merge_sends' && /one by one/.test(e.message), fall);
  }
});

test('a send envelope on a MIDI clip becomes a send lane of the new audio track, as the playback folds it', () => {
  const { neu } = baue(midiWurf(), { spur_ids: ['s1'], von_beat: 4, bis_beat: 8 }, { min: 1 });
  assert.deepEqual(neu.automation.map((l) => l.ziel), ['send.r1']);
  const wert = (beat) => laneWert(neu.automation[0].punkte, beat, 'send.r1');
  assert.deepEqual([wert(4.5), wert(5), wert(7), wert(9)], [-3, -3, -40, -30], 'envelope inside the clip, the static send outside');
});

test('a modulator on a send of the sources moves the send of the new track too; on one source only it refuses', () => {
  const mod = (p, ziele) => lauf(p, [{ befehl: 'mod_neu', art: 'lfo', ziele }]);
  const z = (s) => ({ strang_id: s, ziel: 'send.r1', tiefe: 6 });
  const { projekt, spurId } = baue(mod(mitSends(), [z('s1'), z('s2')]));
  assert.deepEqual(projekt.modulatoren[0].ziele, [z('s1'), z('s2'), z(spurId)]);
  assert.equal(pruefeFehler(projekt), null);
  assert.equal(grund(() => mergePlan(mod(mitSends(), [z('s1')]), A, 'andreas')), 'merge_sends');
});

// A modulator holds 8 targets. Moving a target from a muted source to the new track would take the source's modulation away without a word.
test('a modulator without room for the send of the new track refuses and names the way out; the sources keep their targets', () => {
  const mod = (p, ziele) => lauf(p, [{ befehl: 'mod_neu', art: 'lfo', ziele }]);
  const z = (s, ziel) => ({ strang_id: s, ziel, tiefe: ziel === 'pan' ? 0.2 : 6 });
  const zwei = () => send(send(mitSends(), 's1', 'r2', -30), 's2', 'r2', -30);
  const sends = (s) => [z(s, 'send.r1'), z(s, 'send.r2')];
  const voll = mod(zwei(), [...sends('s1'), ...sends('s2'), z('s1', 'fader'), z('s1', 'pan'), z('s2', 'fader'), z('s2', 'pan')]);
  const einer = mod(mitSends(), [z('s1', 'send.r1'), z('s2', 'send.r1'), ...['s1', 's2', 's3'].flatMap((s) => [z(s, 'fader'), z(s, 'pan')])]);
  for (const [fall, p, a, opt] of [['two sources', voll, A], ['one source', einer, { ...A, spur_ids: ['s1'] }, { min: 1 }]]) {
    assert.equal(p.modulatoren[0].ziele.length, 8, fall);
    assert.throws(() => mergePlan(p, a, 'andreas', opt), (e) => e instanceof MergeFehler && e.grund === 'merge_sends'
      && /modulator .*full/.test(e.message) && /remove .*target/.test(e.message), fall);
  }
  // page and agent show the table sentence of the reason, not the message of the MergeFehler: it has to name this case too
  assert.match(grundText('merge_sends'), /modulator/);
  // room for both: nothing moves, the new track is added
  const platz = mod(zwei(), [...sends('s1'), ...sends('s2')]);
  const { projekt, spurId } = baue(platz);
  assert.deepEqual(projekt.modulatoren[0].ziele, [...sends('s1'), ...sends('s2'), ...sends(spurId)]);
  // the room goes away while the render runs: stale, not a project with a moved target
  const plan = mergePlan(platz, A, 'andreas');
  const gefuellt = structuredClone(platz);
  gefuellt.modulatoren[0].ziele.push(z('s1', 'fader'), z('s1', 'pan'), z('s2', 'fader'));
  assert.equal(pruefeFehler(gefuellt), null);
  assert.equal(pruefeMergeNochGleich(gefuellt, plan), 'veraltet');
});

test('stale: a send lane changed during the render makes the state stale', () => {
  const p = wurf(wurf(mitSends(), 's1'), 's2');
  const z = mergePlan(p, A, 'andreas');
  assert.equal(pruefeMergeNochGleich(wurf(wurf(mitSends(), 's1'), 's2', [{ beat: 0, wert: -9 }]), z), 'veraltet');
});

test('10b dry: mergeRegler sets every send to -200 and mutes every existing return; mutation (no trocken) leaks the send into the render', () => {
  const p = send(send(basis(), 's1', 'r1', -6), 's2', 'r1', -6);
  const r = mergeRegler(p, ['s1', 's2']);
  for (const s of [1, 2, 3]) for (const x of [1, 2]) assert.equal(r[`spur/${s}/send/${x}`], -200, `spur/${s}/send/${x}`);
  assert.deepEqual([r['ret/1/mute'], r['ret/2/mute']], [1, 1]);
  assert.ok(!Object.keys(r).some((k) => /send/.test(k) && r[k] > -200), 'no value feeds a return');
  const undicht = routingRegler(p);                                  // what the render would get without "trocken"
  assert.equal(undicht['spur/1/send/1'], -6, 'the mutation would let the send sound in the render');
});

test('10b without returns the render file is exactly as before slice 3', () => {
  let p = neuesProjekt('T');
  p = lauf(p, ['Kick', 'Bass'].map((name) => ({ befehl: 'spur_neu', art: 'audio', name })));
  const r = mergeRegler(p, ['s1', 's2']);
  assert.ok(!Object.keys(r).some((k) => /send|^ret\//.test(k)));
  assert.equal(Object.keys(r).length, MAX_SPUREN * 2 + 2 * 2, 'mute and solo of all tracks plus fader and pan of the two sources');
});

test('10b stale: a send of a source changed during the render makes the state stale; the same state stays null', () => {
  const p = send(send(basis(), 's1', 'r1', -6), 's2', 'r1', -6);
  const z = mergePlan(p, A, 'andreas');
  assert.equal(pruefeMergeNochGleich(p, z), null);
  assert.equal(pruefeMergeNochGleich(send(p, 's1', 'r1', -7), z), 'veraltet');
  assert.notEqual(mergeSicht(p, ['s1', 's2']), mergeSicht(send(p, 's2', 'r2', -3), ['s1', 's2']));
});
