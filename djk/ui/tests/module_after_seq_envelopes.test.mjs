// TO DJ: clip envelopes of looped clips and of clips that start before the section sound in the SEQ pattern as they do in the arrangement.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { seqGruppe, seqFolgen } from '../project/seq.ts';
import { hkWert } from '../project/envelope.ts';
import { setzeModulNachSeq } from '../project/module_after_seq.ts';
import { livePlayer, kopie } from './support/project.mjs';

const GERAET = { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} };
const lauf = (p, ...b) => fuehreListeAus(kopie(p), b).projekt;
function projekt(clip, huellkurven, loop) {
  let p = lauf(neuesProjekt('t'), { befehl: 'spur_neu', art: 'instrument', name: 'Lead', geraet: GERAET },
    { befehl: 'clip_neu', spur_id: 's1', art: 'midi', noten: [{ beat: 0, laenge: 0.5, ton: 60, vel: 100 }], ...clip });
  const id = p.spuren[0].clips[0].id;
  if (loop) p = lauf(p, { befehl: 'clip_aendern', clip_id: id, loop_beats: loop });
  for (const h of huellkurven) p = lauf(p, { befehl: 'huellkurve_setzen', clip_id: id, ...h });
  return p;
}
const muster = (p, abschnitt_id) => {
  const { projekt: q } = setzeModulNachSeq(livePlayer(undefined, 'live'), p, 1, { abschnitt_id });
  assert.ok('projekt' in pruefeProjekt(JSON.parse(JSON.stringify(q))), 'the live project is valid');
  return seqFolgen(q, seqGruppe(q, 1))[0].clip;
};
const rund = (x) => Math.round(x * 1000) / 1000;
// the envelope at places inside the section: in the source (clip beat) and in the pattern (section beat)
function gleich(p, clip, von, ziele) {
  const quelle = p.spuren[0].clips[0];
  for (const ziel of ziele) {
    const a = quelle.huellkurven.find((h) => h.ziel === ziel), b = clip.huellkurven?.find((h) => h.ziel === ziel);
    assert.ok(b, `${ziel} came along`);
    for (let x = 0.25; x < 64; x += 1.75) {
      if (x >= 16) break;
      assert.equal(rund(hkWert(b, x)), rund(hkWert(a, von + x - quelle.start_beat, quelle.loop_beats)), `${ziel} at section beat ${x}`);
    }
  }
}
const CUTOFF = { ziel: 'geraet.k3', punkte: [{ beat: 0, wert: -0.5 }, { beat: 3, wert: 0.5 }] };
const TONE = { ziel: 'transpose', punkte: [{ beat: 0, wert: 0 }, { beat: 2, wert: 7, form: 'sprung' }] };

test('a looped clip: the section far behind its first pass keeps the filter and transpose movement in every pass', () => {
  const p = projekt({ start_beat: 0, laenge_beats: 128 }, [CUTOFF, TONE], 4);
  gleich(p, muster(p, 'a5'), 64, ['geraet.k3', 'transpose']);
});

test('a long ramp with its points at both ends of the clip is kept for a section in the middle', () => {
  const p = projekt({ start_beat: 0, laenge_beats: 128 }, [{ ziel: 'geraet.k3', punkte: [{ beat: 0, wert: -1 }, { beat: 128, wert: 1 }] }]);
  p.spuren[0].clips[0].noten.push({ id: 'n99', beat: 70, laenge: 0.5, ton: 62, vel: 100 });
  gleich(p, muster(p, 'a5'), 64, ['geraet.k3']);
});

test('an unlinked envelope repeats with its own length, and a modulation is neutral where the clip has ended', () => {
  const p = projekt({ start_beat: 0, laenge_beats: 24 }, [{ ...CUTOFF, verknuepft: false, loop_beats: 6 }]);
  p.spuren[0].clips[0].noten.push({ id: 'n99', beat: 17, laenge: 0.5, ton: 62, vel: 100 });
  const b = muster(p, 'a2').huellkurven[0];
  const a = p.spuren[0].clips[0].huellkurven[0];
  for (const x of [0.25, 2, 4.5, 7.75]) assert.equal(rund(hkWert(b, x)), rund(hkWert(a, 16 + x)), `beat ${x}`);
  for (const x of [8, 12, 15.9]) assert.equal(hkWert(b, x), 0, `beat ${x}: no clip, no modulation`);
});
