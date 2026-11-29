// Stage 3, S2: clip envelopes on a send (`send.<return id>`), folded by the playback into the track's absolute send lane (the core takes no relative send lane).
import test from 'node:test';
import assert from 'node:assert/strict';
import { sendLanen } from '../project/envelope_send.ts';
import { uebersetze, WiedergabeFehler } from '../project/playback.ts';
import { fuehreAus, fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { hkZielErlaubt, HK_BEREICH, istModulation } from '../project/envelope.ts';
import { laneWert } from '../project/lane.ts';

const FORM = ['linear', 's', 'sprung'];
const alsPunkte = (tripel) => tripel.map(([beat, wert, f]) => ({ beat, wert, form: FORM[f] }));
const retNr = new Map([['r1', 1]]);
const clip = (id, start, laenge, punkte, extra = {}) => ({ id, art: 'midi', name: id, start_beat: start, laenge_beats: laenge, noten: [],
  huellkurven: [{ ziel: 'send.r1', punkte }], ...extra });
const spur = (clips, extra = {}) => ({ id: 's1', nr: 1, art: 'instrument', sends: [{ id: 'r1', db: -12 }], clips, ...extra });
const lane = (l, ziel = 'send.1') => l.find((x) => x.ziel === ziel);
const wert = (l, b) => laneWert(alsPunkte(l.punkte), b, 'send.1');

test('envelope target: send.<id> is a MIDI clip target, absolute, not a modulation, -200..+6 dB', () => {
  assert.ok(hkZielErlaubt('send.r1', { art: 'midi', laenge_beats: 4 }, null));
  assert.ok(!hkZielErlaubt('send.r1', { art: 'audio', laenge_beats: 4 }, null));
  assert.ok(!hkZielErlaubt('send.', { art: 'midi', laenge_beats: 4 }, null));
  assert.deepEqual(HK_BEREICH('send.r1'), { min: -200, max: 6 });
  assert.equal(istModulation('send.r1'), false);
});

test('inside the clip the envelope, outside the static send', () => {
  const c = clip('c1', 8, 4, [{ beat: 0, wert: -6, form: 'sprung' }, { beat: 2, wert: -200, form: 'sprung' }]);
  const l = lane(sendLanen([], [c], spur([c]), retNr));
  assert.ok(l, 'a send.1 lane');
  for (const [b, w] of [[0, -12], [7.9, -12], [8, -6], [9.9, -6], [10, -200], [11.9, -200], [12, -12], [20, -12]]) assert.equal(wert(l, b), w, `beat ${b}`);
  // jump pairs: no ramp at the edges
  assert.ok(l.punkte.filter((q) => q[0] === 8).length <= 2 && l.punkte.some((q) => q[0] === 8 && q[2] === 2));
});

test('a looped clip repeats its points per copy', () => {
  const c = clip('c1', 4, 8, [{ beat: 0, wert: -3, form: 'sprung' }, { beat: 1, wert: -30, form: 'sprung' }], { loop_beats: 2 });
  const l = lane(sendLanen([], [c], spur([c]), retNr));
  for (const [b, w] of [[3, -12], [4, -3], [5, -30], [6, -3], [7, -30], [8, -3], [9.5, -30], [12, -12]]) assert.equal(wert(l, b), w, `beat ${b}`);
});

test('a ride lane is the base outside the clips, the text wins inside (review focus 4)', () => {
  const ride = { ziel: 'send.1', punkte: [[0, -20, 0], [16, -10, 0]] };
  const c = clip('c1', 4, 4, [{ beat: 0, wert: -6, form: 'sprung' }]);
  const l = lane(sendLanen([ride], [c], spur([c]), retNr));
  assert.equal(wert(l, 0), -20);
  assert.equal(wert(l, 2), -18.75);
  assert.equal(wert(l, 4), -6);
  assert.equal(wert(l, 7.9), -6);
  assert.equal(wert(l, 8), -15);
  assert.equal(wert(l, 12), -12.5);
  assert.equal(wert(l, 16), -10);
  assert.equal(sendLanen([ride], [c], spur([c]), retNr).filter((x) => x.ziel === 'send.1').length, 1, 'the ride lane is replaced, not doubled');
});

test('no send entry: nothing changes', () => {
  const c = clip('c1', 0, 4, [{ beat: 0, wert: -6 }]);
  const absolut = [{ ziel: 'fader', punkte: [[0, 0, 0]] }];
  assert.deepEqual(sendLanen(absolut, [c], spur([c], { sends: undefined }), retNr), absolut);
  assert.deepEqual(sendLanen(absolut, [c], spur([c], { sends: [{ id: 'r2', db: -3 }] }), retNr), absolut);
  assert.deepEqual(sendLanen(absolut, [c], spur([c]), new Map()), absolut, 'a return the playback does not have');
  assert.deepEqual(sendLanen(absolut, [{ ...c, huellkurven: undefined }], spur([c]), retNr), absolut, 'no envelope');
});

function stapel(clips, schritte) {
  let p = neuesProjekt('T');
  p = fuehreAus(p, { befehl: 'spur_neu', art: 'instrument', geraet: { art: 'intern', name: 'rb338', parameter: {} } }).projekt;
  p = fuehreAus(p, { befehl: 'return_neu', name: 'Verb' }).projekt;
  const q = structuredClone(p);
  q.spuren[0].sends = [{ id: q.returns[0].id, db: -12 }];
  q.spuren[0].clips = clips(q.returns[0].id);
  q.naechste_id.clip = 9;
  return schritte ? schritte(q) : q;
}
const opt = { nr: 1, audioOrdner: '/arbeit/arr/audio', frames: () => null };

test('a 200-bar draft with a 1-bar loop clip of 16 steps stays under 8192 points and plays the text', () => {
  const p = stapel((rid) => {
    const punkte = Array.from({ length: 16 }, (_, i) => ({ beat: i / 4, wert: i % 2 ? -30 : -6, form: 'sprung' }));
    return [{ id: 'c1', art: 'midi', name: 'c', start_beat: 0, laenge_beats: 800, loop_beats: 4, noten: [], huellkurven: [{ ziel: `send.${rid}`, punkte }] }];
  });
  const pr = pruefeProjekt(JSON.parse(JSON.stringify(p)));
  assert.equal(pr.fehler, undefined);
  const w = uebersetze(pr.projekt, opt);
  const l = w.spuren[0].auto.find((x) => x.ziel === 'send.1');
  assert.ok(l && l.punkte.length > 3000 && l.punkte.length <= 8192, `points: ${l?.punkte.length}`);
  assert.equal(wert(l, 0.1), -6);
  assert.equal(wert(l, 0.3), -30);
});

test('a lane over 8192 points is refused zu_gross, never cut silently', () => {
  const p = stapel((rid) => {
    const punkte = Array.from({ length: 64 }, (_, i) => ({ beat: i / 16, wert: i % 2 ? -30 : -6, form: 'sprung' }));
    return [{ id: 'c1', art: 'midi', name: 'c', start_beat: 0, laenge_beats: 800, loop_beats: 4, noten: [], huellkurven: [{ ziel: `send.${rid}`, punkte }] }];
  });
  const pr = pruefeProjekt(JSON.parse(JSON.stringify(p)));
  assert.equal(pr.fehler, undefined);
  assert.throws(() => uebersetze(pr.projekt, opt), (e) => e instanceof WiedergabeFehler && e.grund === 'zu_gross');
});

test('model: send.r9 without a return r9 is refused; with the return it is valid', () => {
  const ok = stapel((rid) => [{ id: 'c1', art: 'midi', name: 'c', start_beat: 0, laenge_beats: 4, noten: [], huellkurven: [{ ziel: `send.${rid}`, punkte: [{ beat: 0, wert: -6 }] }] }]);
  assert.equal(pruefeProjekt(JSON.parse(JSON.stringify(ok))).fehler, undefined);
  const schlecht = structuredClone(ok);
  schlecht.spuren[0].clips[0].huellkurven[0].ziel = 'send.r9';
  const r = pruefeProjekt(JSON.parse(JSON.stringify(schlecht)));
  assert.ok(r.fehler && /r9/.test(JSON.stringify(r.fehler)), JSON.stringify(r.fehler));
});

test('model: send_setzen-style command on an envelope; return_loeschen removes the envelope in the same step', () => {
  const p = stapel((rid) => [{ id: 'c1', art: 'midi', name: 'c', start_beat: 0, laenge_beats: 4, noten: [],
    huellkurven: [{ ziel: `send.${rid}`, punkte: [{ beat: 0, wert: -6 }] }, { ziel: 'spur_fader', punkte: [{ beat: 0, wert: -1 }] }] }]);
  const rid = p.returns[0].id;
  const r = fuehreAus(p, { befehl: 'huellkurve_setzen', clip_id: 'c1', ziel: `send.${rid}`, punkte: [{ beat: 0, wert: -9 }] });
  assert.equal(r.projekt.spuren[0].clips[0].huellkurven.find((h) => h.ziel === `send.${rid}`).punkte[0].wert, -9);
  const d = fuehreAus(p, { befehl: 'return_loeschen', return_id: rid });
  const hk = d.projekt.spuren[0].clips[0].huellkurven;
  assert.deepEqual(hk.map((h) => h.ziel), ['spur_fader']);
  assert.equal(d.projekt.returns, undefined);
  assert.equal(pruefeProjekt(JSON.parse(JSON.stringify(d.projekt))).fehler, undefined);
  const nurEine = stapel((id) => [{ id: 'c1', art: 'midi', name: 'c', start_beat: 0, laenge_beats: 4, noten: [], huellkurven: [{ ziel: `send.${id}`, punkte: [{ beat: 0, wert: -6 }] }] }]);
  const d2 = fuehreAus(nurEine, { befehl: 'return_loeschen', return_id: nurEine.returns[0].id });
  assert.equal(d2.projekt.spuren[0].clips[0].huellkurven, undefined, 'an empty list is never written');
  // undo brings it back
  assert.ok(fuehreAus(d2.projekt, { befehl: 'return_neu', name: 'x' }).projekt);
});

test('the command limit counts the folded send lane: a send envelope that the playback would refuse is refused at command time, nothing is written', () => {
  const p = stapel((rid) => [{ id: 'c1', art: 'midi', name: 'c', start_beat: 0, laenge_beats: 800, loop_beats: 4, noten: [] }]);
  const rid = p.returns[0].id, vorher = JSON.stringify(p);
  const gross = Array.from({ length: 64 }, (_, i) => ({ beat: i / 16, wert: i % 2 ? -30 : -6, form: 'sprung' }));
  assert.throws(() => fuehreListeAus(p, [{ befehl: 'huellkurve_setzen', clip_id: 'c1', ziel: `send.${rid}`, punkte: gross }]),
    (e) => e instanceof BefehlFehler && e.grund === 'zu_gross' && /s1|send|8192/.test(String(e.detail)) && /\d+/.test(String(e.detail)), 'refused as zu_gross');
  assert.equal(JSON.stringify(p), vorher, 'the input project is untouched');
  const klein = Array.from({ length: 16 }, (_, i) => ({ beat: i / 4, wert: i % 2 ? -30 : -6, form: 'sprung' }));
  const ok = fuehreListeAus(p, [{ befehl: 'huellkurve_setzen', clip_id: 'c1', ziel: `send.${rid}`, punkte: klein }]);
  assert.ok(ok.projekt.spuren[0].clips[0].huellkurven.some((h) => h.ziel === `send.${rid}`), 'a small one is accepted');
});
