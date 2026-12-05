// Wave 28 K3: the TypeScript port of the deterministic MIDI stages (project/export_midi_stages.ts, used by the MIDI export) against the core.
// tests/fixtures/midi_stufen_kern.json is written by the core tool `midi_stufen_kern` (core/tests/midi_stages_core_main.cpp): it holds the input clips, the
// stage chains in the shape of the page model and the note events the core's stage played for them (a core test pins the file to the tool). Each case here
// feeds the same input to `wendeStufenAn` and compares event for event: note and velocity exactly, beat and length within the tolerance of the file
// (samples at 128 BPM). Regenerate the fixture with the tool, never by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { wendeStufenAn } from '../project/export_midi_stages.ts';

const fix = JSON.parse(fs.readFileSync(new URL('./fixtures/midi_stufen_kern.json', import.meta.url), 'utf8'));
const BEAT_JE_SAMPLE = 1 / fix.tempo.samples_je_beat;
const TOL = fix.toleranz_samples * BEAT_JE_SAMPLE + 1e-6;   // + the six decimals of the file
const reihenfolge = (a, b) => a.beat - b.beat || a.note - b.note || a.velocity - b.velocity || a.length - b.length;
const zeile = (e) => `beat ${e.beat.toFixed(4)} note ${e.note} vel ${e.velocity} len ${e.length.toFixed(4)}`;

function ausPort(fall) {
  const clip = fix.clips[fall.clip];
  const noten = clip.noten.map((n) => ({ beat: n.beat, laenge: n.laenge, ton: n.ton, vel: n.vel }));
  const r = wendeStufenAn(noten, fall.stufe, fall.projekt, clip.von_beats, clip.bereich_beats);
  return { nicht_angewandt: r.nicht_angewandt, noten: r.noten.map((n) => ({ beat: n.beat, note: n.ton, velocity: n.vel, length: n.laenge })) };
}

// The one difference that stays: the core retriggers a pitch that two chord members share (an OFF and an ON at one sample), which leaves a note of no length
// in its record. The port writes one note per pitch and sounding stretch (a note of no length is no note in a MIDI file; the sound is the same), so the events of
// no length are left out of the comparison, but only where the same pitch starts again at the same beat; any other event of no length fails.
const keineLaenge = (e) => e.length <= TOL;
const sichtbar = (e, i, alle) => !keineLaenge(e) || (assert.ok(alle.some((x) => x !== e && x.note === e.note && Math.abs(x.beat - e.beat) <= TOL && !keineLaenge(x)), `a note of no length without a retrigger: ${zeile(e)}`), false);

// one parent with awaited subtests: many top-level tests of one file are cut short by `--test-force-exit` (measured: 30 of 38 reported)
test('core and port agree, case by case', async (t) => {
  for (const fall of fix.faelle) await t.test(fall.id, () => {
    const p = ausPort(fall);
    assert.deepEqual(p.nicht_angewandt, [], 'the fixture holds deterministic stages only');
    const soll = fall.erwartet.filter(sichtbar).sort(reihenfolge);
    const ist = p.noten.sort(reihenfolge);
    const unterschiede = [];
    for (let i = 0; i < Math.max(soll.length, ist.length); i++) {
      const s = soll[i], h = ist[i];
      if (!s || !h || s.note !== h.note || s.velocity !== h.velocity || Math.abs(s.beat - h.beat) > TOL || Math.abs(s.length - h.length) > TOL)
        unterschiede.push(`#${i} core ${s ? zeile(s) : '(none)'} | port ${h ? zeile(h) : '(none)'}`);
    }
    assert.equal(unterschiede.length, 0, `${fall.id}: ${soll.length} core events, ${ist.length} port events\n${unterschiede.slice(0, 8).join('\n')}`);
  });
});

test('the fixture covers every deterministic stage kind, alone and in chains', () => {
  const art = (f) => Object.keys(f.stufe).sort().join('+');
  const arten = new Set(fix.faelle.map(art));
  for (const k of ['akkord', 'skala', 'arp', 'velocity', 'chance', 'groove']) assert.ok(arten.has(k), `a case with the single stage ${k}`);
  assert.ok(fix.faelle.filter((f) => Object.keys(f.stufe).length >= 3).length >= 2, 'two chains of three');
  for (const m of ['up', 'down', 'updown', 'downup', 'played', 'chord']) assert.ok(fix.faelle.some((f) => f.stufe.arp?.muster === m), `arp ${m}`);
  assert.ok(fix.faelle.some((f) => f.projekt.harmonie), 'a harmony lane');
});
