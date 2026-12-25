// Merge and bounce keep follower ducking: the trigger track stays in the render, silent, when it is not one of the merged tracks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';
import { mergeRegler, mergeWiedergabe, mergeSicht } from '../project/merge.ts';
import { bouncePlan, bounceWiedergabe } from '../project/bounce.ts';

const SHA = 'c'.repeat(64);
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
function projekt() {
  let p = lauf(neuesProjekt('T'), ...['Kick', 'Bass', 'Pad', 'Hat'].map((name) => ({ befehl: 'spur_neu', art: 'audio', name })));
  for (const id of ['s1', 's2', 's3', 's4']) p = lauf(p, { befehl: 'clip_neu', spur_id: id, art: 'audio', start_beat: 0, laenge_beats: 16, sha256: SHA, name: id });
  p = lauf(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq' },
    { befehl: 'auto_neu', spur_id: 's1', ziel: 'mute', punkte: [{ beat: 0, wert: 0 }] },
    { befehl: 'auto_neu', spur_id: 's1', ziel: 'fader', punkte: [{ beat: 0, wert: -6 }] });
  return lauf(p, { befehl: 'mod_neu', art: 'folger', quelle: 's1', ziele: [{ strang_id: 's2', ziel: 'fader', tiefe: -12 }] });
}

test('the trigger of a follower that ducks a merged track is in the render, muted, without the lanes that could open it', () => {
  const p = projekt();
  const w = mergeWiedergabe(p, ['s2', 's3']);
  assert.deepEqual(w.spuren.map((s) => s.id), ['s1', 's2', 's3']);
  const kick = w.spuren[0];
  assert.equal(kick.automation, undefined);
  assert.equal(kick.clips.length, 1);
  assert.equal(mergeRegler(p, ['s2', 's3'])['spur/1/mute'], 1);
  assert.equal(p.spuren[0].automation.length, 2, 'the project is unchanged');
});

test('no trigger is added for a follower that is off or targets nothing that is merged', () => {
  const p = projekt();
  assert.deepEqual(mergeWiedergabe(p, ['s3', 's4']).spuren.map((s) => s.id), ['s3', 's4']);
  const aus = lauf(p, { befehl: 'mod_aendern', mod_id: p.modulatoren[0].id, an: false });
  assert.deepEqual(mergeWiedergabe(aus, ['s2', 's3']).spuren.map((s) => s.id), ['s2', 's3']);
});

test('an edit of the trigger clips during the render makes the plan stale; other tracks do not', () => {
  const p = projekt();
  const vor = mergeSicht(p, ['s2', 's3']);
  assert.notEqual(mergeSicht(lauf(p, { befehl: 'clip_aendern', clip_id: p.spuren[0].clips[0].id, start_beat: 2 }), ['s2', 's3']), vor);
  assert.equal(mergeSicht(lauf(p, { befehl: 'clip_aendern', clip_id: p.spuren[3].clips[0].id, start_beat: 2 }), ['s2', 's3']), vor);
});

const einfuegen = (p, quellen, ziel) => bounceWiedergabe(p, bouncePlan(p,
  { art: 'einfuegen', spur_ids: quellen, von_beat: 0, bis_beat: 16, ziel_spur_id: ziel, ziel_beat: 32 }, 'andreas'));
const ziele = (w) => (w.modulatoren ?? []).flatMap((m) => m.ziele.map((z) => `${z.strang_id}/${z.ziel}`));

test('a paste onto the ducked track is not ducked in the render, the follower acts there live; onto another track it is kept', () => {
  const p = projekt();
  assert.deepEqual(ziele(einfuegen(p, ['s2'], 's2')), []);
  assert.deepEqual(ziele(einfuegen(p, ['s2'], 's3')), ['s2/fader']);
  const beide = lauf(p, { befehl: 'mod_aendern', mod_id: p.modulatoren[0].id,
    ziele: [{ strang_id: 's2', ziel: 'fader', tiefe: -12 }, { strang_id: 's3', ziel: 'fader', tiefe: -12 }] });
  assert.deepEqual(ziele(einfuegen(beide, ['s2'], 's3')), [], 'the follower ducks the paste target, so it is not baked from the source either');
  assert.equal(p.modulatoren[0].ziele.length, 1, 'the project is unchanged');
});
