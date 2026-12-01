// Studio jam stage 2, task E1: pattern clips that know their loop and phase (QD1, QD5): the check of the two fields, the head of a loop (kopfNoten), schleifenNoten and
// clip_aus_muster {clip_id} on a draft clip.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt } from '../project/model.ts';
import { musterPruefung } from '../project/model_types.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { vorlageBefehle, vorlageVon } from '../project/werkbank.ts';
import { musterAbdruck, wendeMusterAn } from '../project/pattern_clip.ts';
import { JAM_TAKTE, jamSchleife, jamErgebnis, schleifenErgebnis, schleifenNoten, kopfNoten, kopfKurven, schleifenBegrenzt, schleifenKurven } from '../project/jam_loop.ts';
import { musterZuEreignissen } from '../../generator/src/pattern_ereignisse.mjs';

const auswerten = (code) => { const r = musterZuEreignissen({ code, takte: JAM_TAKTE }); assert.ok(r.ok, JSON.stringify(r)); return r; };
const mitModul = () => fuehreListeAus({ ...neuesProjekt('M'), werkbank: { schema: 1 } }, vorlageBefehle(vorlageVon('techno-130-start'))).projekt;
const KLAENGE = [['bd:0', 0], ['bd:1', 1], ['hh:0', 3], ['sd:0', 5]].map(([name, note]) => ({ name, note }));
const kitKlaenge = (k) => (k === 'minikit' ? KLAENGE : null);
const ctx = { musterUebersetze: musterZuEreignissen, kitKlaenge };
const lauf = (p, b) => fuehreListeAus(p, b, ctx);
const lehntAb = (fn, grund) => assert.throws(fn, (e) => e.grund === grund, `expected ${grund}`);
const n = (beat, ton, laenge = 1) => ({ beat, laenge, ton, vel: 100 });
const roh = (noten) => noten.map((x) => [x.beat, x.ton, x.laenge]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);

test('the check: loop_takte and phase_takte come together and are in range', () => {
  assert.equal(musterPruefung({ code: 'x', loop_takte: 4, phase_takte: 2 }), null);
  assert.equal(musterPruefung({ code: 'x', loop_takte: 16, phase_takte: 0 }), null);
  assert.equal(musterPruefung({ code: 'x' }), null);
  assert.equal(musterPruefung({ code: 'x', loop_takte: 3, phase_takte: 2 }), null);
  assert.equal(musterPruefung({ code: 'x', loop_takte: 32, phase_takte: 31 }), null);
  for (const bad of [{ loop_takte: 33, phase_takte: 0 }, { loop_takte: 0, phase_takte: 0 }, { loop_takte: 2.5, phase_takte: 0 }, { loop_takte: 3, phase_takte: 3 }, { loop_takte: 4, phase_takte: 4 }, { loop_takte: 4, phase_takte: -1 },
    { loop_takte: 4, phase_takte: 0.5 }, { loop_takte: 4 }, { phase_takte: 0 }, { loop_takte: '4', phase_takte: 0 }]) {
    const f = musterPruefung({ code: 'x', ...bad });
    assert.ok(f !== null && f.grund === 'argument_ungueltig', JSON.stringify(bad));
  }
});

test('kopfNoten: the notes that start at or after the phase, moved to the clip start; earlier ones are not played', () => {
  const noten = [n(0, 36), n(4, 38), n(8, 40), n(12, 41)];
  assert.deepEqual(roh(kopfNoten(noten, 2, 4)), [[0, 40, 1], [4, 41, 1]]);
  assert.deepEqual(roh(kopfNoten(noten, 0, 4)), roh(noten));
  // a note that began before the phase and rings on is not in the head (the jam did not play it either)
  assert.deepEqual(roh(kopfNoten([n(7.5, 50, 8), n(8, 51, 1)], 2, 4)), [[0, 51, 1]]);
  assert.equal(kopfNoten([n(9, 50, 2)], 2, 4)[0].vel, 100);
});

test('schleifenBegrenzt: a note behind the loop end is silent, one that crosses it is cut', () => {
  assert.deepEqual(roh(schleifenBegrenzt([n(0, 60), n(6, 61), n(16, 62), n(15, 63, 4)], 4)), [[0, 60, 1], [6, 61, 1], [15, 63, 1]]);
});

test('kopfKurven: points before the phase go, a first point holds the value at the clip start, a point on the phase stays', () => {
  const k = (punkte) => [{ ziel: 'spur_pan', punkte }];
  assert.deepEqual(kopfKurven(k([{ beat: 0, wert: -1 }, { beat: 8, wert: 1 }]), 1, 4), k([{ beat: 0, wert: 0 }, { beat: 4, wert: 1 }]));
  assert.deepEqual(kopfKurven(k([{ beat: 0, wert: -1 }, { beat: 4, wert: 0.5 }, { beat: 8, wert: 1 }]), 1, 4), k([{ beat: 0, wert: 0.5 }, { beat: 4, wert: 1 }]));
  assert.deepEqual(kopfKurven(k([{ beat: 6, wert: 1 }]), 1, 4), k([{ beat: 2, wert: 1 }]));   // the first point is later: nothing to hold
  assert.deepEqual(kopfKurven(k([{ beat: 0, wert: 1 }]), 1, 4), k([{ beat: 0, wert: 1 }]));   // one point holds its value
  assert.deepEqual(schleifenKurven(k([{ beat: 0, wert: -1 }, { beat: 16, wert: 1 }]), 4), k([{ beat: 0, wert: -1 }]));
});

test('the loop of s("<bd sd hh>") over 16 bars is bd, sd, hh, bd, ... (the events; a sound without a kit has no pitch yet)', () => {
  const ereignisse = schleifenErgebnis(auswerten('s("<bd sd hh>")'), 16).ereignisse;
  assert.equal(ereignisse.length, 16);
  assert.deepEqual(ereignisse.slice(0, 5).map((e) => [e.beat, e.werte.s]), [[0, 'bd'], [4, 'sd'], [8, 'hh'], [12, 'bd'], [16, 'sd']]);
  assert.deepEqual(ereignisse.map((e) => e.beat), Array.from({ length: 16 }, (_, i) => i * 4));
  assert.deepEqual(jamSchleife(auswerten('s("<bd sd hh>")')).ereignisse.map((e) => e.werte.s), ['bd', 'sd', 'hh']);   // the jam loop itself is the 3 bars
  assert.equal(schleifenNoten(auswerten('note("<c2 e2 g2>")'), 16).length, 16);
});

test('schleifenNoten: a pattern with a period keeps the notes of the loop bars, a shorter loop cuts', () => {
  const erg = auswerten('note("<c2 e2 g2 b2>")');
  assert.deepEqual(schleifenNoten(erg, 4).map((x) => [x.beat, x.ton]), [[0, 36], [4, 40], [8, 43], [12, 47]]);
  assert.deepEqual(schleifenNoten(erg, 8).map((x) => [x.beat, x.ton]), [[0, 36], [4, 40], [8, 43], [12, 47], [16, 36], [20, 40], [24, 43], [28, 47]]);
  assert.deepEqual(schleifenNoten(erg, 2).map((x) => [x.beat, x.ton]), [[0, 36], [4, 40]]);
});

// a draft clip as the builder makes it: pattern text, loop and phase on `muster`, a span of its own
function entwurfsClip(p, spurId, code, loopTakte, phase, start, laenge) {
  const spur = p.spuren.find((s) => s.id === spurId);
  const clip = spur.clips[0];
  clip.start_beat = start; clip.laenge_beats = laenge; clip.loop_beats = 4 * loopTakte;
  clip.muster = { code, loop_takte: loopTakte, phase_takte: phase, abdruck: musterAbdruck(clip) };
  return clip;
}
function mitKit(p) {
  p.spuren.push({ id: 's9', nr: 9, name: 'Kit', farbe: '#3b8de0', art: 'instrument', geraet: { art: 'intern', name: 'kit', kit: 'minikit' },
    fader_db: 0, pan: 0, mute: false, solo: false,
    clips: [{ id: 'c9', art: 'midi', name: 'Kit', start_beat: 0, laenge_beats: 64, noten: [] }] });
  return p.spuren.at(-1);
}
const leereSpur = (p) => p.spuren.find((s) => s.clips[0] && s.clips[0].noten.length === 0) ?? p.spuren[1];

test('regenerate keeps the draft clip: span, the head from the phase on, no loop, no handarbeit_vorhanden', () => {
  const p = mitModul();
  const spur = leereSpur(p);
  const code = 'note("<c2 e2 g2 b2>")';
  const clip = entwurfsClip(p, spur.id, code, 4, 1, 32, 24);
  clip.noten = [{ id: 'nx', beat: 1, laenge: 1, ton: 99, vel: 100 }];
  clip.muster.abdruck = musterAbdruck(clip);   // what an earlier build left: the old notes are the pattern's own
  const r = lauf(p, [{ befehl: 'clip_aus_muster', clip_id: clip.id }]);
  const c = r.projekt.spuren.find((s) => s.id === spur.id).clips[0];
  assert.equal(c.start_beat, 32); assert.equal(c.laenge_beats, 24); assert.equal(c.loop_beats, undefined);
  const soll = kopfNoten(schleifenNoten(auswerten(code), 4), 1, 4);
  assert.deepEqual(roh(c.noten), roh(soll));
  assert.deepEqual(roh(c.noten).map((x) => [x[0], x[1]]), [[0, 40], [4, 43], [8, 47]]);
  assert.equal(c.muster.loop_takte, 4); assert.equal(c.muster.phase_takte, 1); assert.equal(c.muster.code, code);
  assert.equal(c.muster.abdruck, musterAbdruck(c));
});

test('regenerate with changed notes still refuses without ueberschreiben', () => {
  const p = mitModul();
  const spur = leereSpur(p);
  const clip = entwurfsClip(p, spur.id, 'note("c2")', 1, 0, 0, 8);
  clip.noten = [{ id: 'nx', beat: 1, laenge: 1, ton: 99, vel: 100 }];   // abdruck was computed without this note
  lehntAb(() => lauf(p, [{ befehl: 'clip_aus_muster', clip_id: clip.id }]), 'handarbeit_vorhanden');
});

test('a pattern with ? regenerates to the same notes (frozen randomness)', () => {
  for (const code of ['s("bd*4?")', 'note("c2*8").degradeBy(0.3)']) {
    const erg = auswerten(code);
    const p = mitModul();
    const spur = code.startsWith('s(') ? mitKit(p) : leereSpur(p);
    const kit = spur.geraet.name === 'kit' ? 'minikit' : null;
    const jamNotenRoh = wendeMusterAn(jamErgebnis(erg), spur, kit ? KLAENGE : null, kit, () => 0).noten;
    const j = jamSchleife(erg, jamNotenRoh);
    const clip = entwurfsClip(p, spur.id, code, j.loop_takte, 3, 16, 80);
    const jamNoten = kopfNoten(j.noten, 3, j.loop_takte);
    assert.ok(jamNoten.length > 0, code);
    clip.noten = []; clip.muster.abdruck = musterAbdruck(clip);
    const erst = lauf(p, [{ befehl: 'clip_aus_muster', clip_id: clip.id }]).projekt;
    const c1 = erst.spuren.find((s) => s.id === spur.id).clips[0];
    assert.deepEqual(roh(c1.noten), roh(jamNoten), code);
    assert.equal(c1.loop_beats, undefined); assert.equal(c1.start_beat, 16); assert.equal(c1.laenge_beats, 80);
    const zweit = lauf(erst, [{ befehl: 'clip_aus_muster', clip_id: clip.id }]).projekt;
    assert.deepEqual(roh(zweit.spuren.find((s) => s.id === spur.id).clips[0].noten), roh(c1.noten), `${code} twice`);
  }
});

test('a new code on a draft clip: the loop rule gives a new loop_takte, the phase is taken modulo it', () => {
  const p = mitModul();
  const spur = leereSpur(p);
  const clip = entwurfsClip(p, spur.id, 'note("c2")', 4, 3, 0, 32);
  clip.noten = []; clip.muster.abdruck = musterAbdruck(clip);
  const r = lauf(p, [{ befehl: 'clip_aus_muster', clip_id: clip.id, code: 'note("<c2 e2>")' }]);
  const c = r.projekt.spuren.find((s) => s.id === spur.id).clips[0];
  assert.equal(c.muster.loop_takte, 2); assert.equal(c.muster.phase_takte, 1); assert.equal(c.loop_beats, undefined);
  assert.equal(c.laenge_beats, 32); assert.equal(c.start_beat, 0);
  assert.deepEqual(roh(c.noten).map((x) => [x[0], x[1]]), [[0, 40]]);
});

test('old clips behave as today: no loop_takte, no phase_takte on the result', () => {
  const p = mitModul();
  const spur = leereSpur(p);
  const r = lauf(p, [{ befehl: 'clip_aus_muster', spur_id: spur.id, start_beat: 200, code: 'note("c2 e2")' }]);
  const c = r.projekt.spuren.find((s) => s.id === spur.id).clips.at(-1);
  assert.equal(c.laenge_beats, 4); assert.equal(c.muster.loop_takte, undefined); assert.equal(c.muster.phase_takte, undefined);
  const r2 = lauf(r.projekt, [{ befehl: 'clip_aus_muster', clip_id: c.id }]);
  const c2 = r2.projekt.spuren.find((s) => s.id === spur.id).clips.at(-1);
  assert.equal(c2.laenge_beats, 4); assert.equal(c2.muster.loop_takte, undefined);
});

test('a draft head has no loop of its own, even when it is shorter than the rest of the pass', () => {
  const p = mitModul();
  const spur = leereSpur(p);
  const code = 'note("<c2 e2 g2 b2>")';
  const clip = entwurfsClip(p, spur.id, code, 4, 1, 8, 8);
  clip.noten = []; clip.muster.abdruck = musterAbdruck(clip);
  const r = lauf(p, [{ befehl: 'clip_aus_muster', clip_id: clip.id }]);
  const c = r.projekt.spuren.find((s) => s.id === spur.id).clips[0];
  assert.equal(c.laenge_beats, 8); assert.equal(c.loop_beats, undefined); assert.equal(c.muster.loop_takte, 4);
  assert.deepEqual(roh(c.noten).map((x) => x[1]), [40, 43, 47]);
});
