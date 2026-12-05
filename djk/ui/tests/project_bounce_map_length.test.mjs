// Tempo map 2 follow-up N2: a pasted bounce (einfuegen) under a tempo map is as long as the seconds of its source range at the target. The plan's
// range check (end inside 0..MAX_BEAT, loop clip edges), the build and the freshness check after the render all use that one length.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt, MAX_BEAT, sucheSpur } from '../project/model.ts';
import { bouncePlan, baueBounceProjekt, pruefeBounceNochGleich } from '../project/bounce.ts';

const SHA = 'c'.repeat(64);
const lauf = (p, b) => fuehreListeAus(p, b, { quelle: 'andreas' }).projekt;
const refuse = (f) => { try { f(); } catch (e) { return e.grund; } return null; };

// base 60 BPM, a step to 120 on beat 8 (ends on 9): the source range 0..8 is 8 s, which are 16 beats at the target (beat 16), not 8
function projekt() {
  let p = lauf(neuesProjekt('T'), [{ befehl: 'tempo_setzen', bpm: 60 },
    { befehl: 'spur_neu', art: 'audio', name: 'Src' }, { befehl: 'spur_neu', art: 'audio', name: 'Ziel' }]);
  p = lauf(p, [{ befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 0, laenge_beats: 8, sha256: SHA, name: 'k' }]);
  return lauf(p, [{ befehl: 'tempo_karte_setzen', eintraege: [{ beat: 8, bpm: 120 }] }]);
}
const loopClip = (start) => ({ befehl: 'clip_neu', spur_id: 's2', art: 'audio', start_beat: start, laenge_beats: 12, loop_beats: 2,
  sha256: SHA, name: 'loop' });
const EIN = { art: 'einfuegen', spur_ids: ['s1'], von_beat: 0, bis_beat: 8, ziel_spur_id: 's2', ziel_beat: 16 };

test('the plan checks the end of the pasted range with the length of the map at the target', () => {
  const p = projekt();
  assert.equal(refuse(() => bouncePlan(p, EIN, 'andreas')), null, 'negative control: nothing in the way');
  assert.equal(refuse(() => bouncePlan(p, { ...EIN, ziel_beat: MAX_BEAT - 10 }, 'andreas')), 'argument_ungueltig', '16 beats from MAX_BEAT - 10 pass MAX_BEAT');
  assert.equal(refuse(() => bouncePlan(p, { ...EIN, ziel_beat: MAX_BEAT - 16 }, 'andreas')), null, 'ends exactly on MAX_BEAT');
});

test('the plan finds a loop clip whose edge lies inside the real range [16, 32) but outside the source length [16, 24)', () => {
  const p = lauf(projekt(), [loopClip(28)]);
  assert.equal(refuse(() => bouncePlan(p, EIN, 'andreas')), 'ersetzen_loop');
  assert.equal(refuse(() => bouncePlan(lauf(projekt(), [loopClip(32)]), EIN, 'andreas')), null, 'a loop clip starting on the end is not cut');
});

test('the build and the freshness check use the same length', () => {
  const p = projekt(), z = bouncePlan(p, EIN, 'andreas');
  const neu = baueBounceProjekt(p, z, { sha256: 'd'.repeat(64), pfad: '/tmp/x/bounce-1.wav' });
  const c = sucheSpur(neu.projekt, 's2').clips.find((x) => x.id === neu.clipId);
  assert.ok(Math.abs(c.laenge_beats - 16) < 1e-6, `length ${c.laenge_beats}`);
  assert.equal(pruefeBounceNochGleich(p, z), null, 'unchanged');
  assert.equal(pruefeBounceNochGleich(lauf(p, [loopClip(28)]), z), 'ersetzen_loop', 'a loop clip moved into [16, 32) after the plan');
});
