// RB-338 TUNE (per-unit transpose, whole semitones -12..+12, default 0): the mapping, the project model and old presets / projects without the knob.
// The DSP side (+12 doubles the frequency, default 0 bit-identical) is djk/instruments/rb_dsp/tests/tune.rs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rbNorm, rbPlain, RB_DEFS, RB_VORGABE_NORM7 } from '../project/rb_mapping.ts';
import { RB_PARAMETER, neuesProjekt } from '../project/model.ts';
import { pruefeProjekt } from '../project/model_check_project.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { planeAnwendung, werteVonZiel } from '../presets/apply.ts';
import { PresetSpeicher } from '../presets/store.ts';

const werk = new PresetSpeicher({ nutzer: '/nonexistent-rb-tune' });
const lies = (slug) => ({ id: `werk:rb338/${slug}`, ...werk.lies('werk', 'rb338', slug) });

function projektMit(parameter) {
  const p = neuesProjekt('T');
  return fuehreListeAus(p, [{ befehl: 'spur_neu', art: 'instrument', name: 'Bass', geraet: { art: 'intern', name: 'rb338', parameter } }], { quelle: 'andreas' }).projekt;
}

test('TUNE is the last RB-338 parameter: whole semitones -12..+12, default 0 at the middle of the knob', () => {
  assert.equal(RB_PARAMETER.at(-1), 'tune');
  assert.deepEqual(RB_DEFS.tune, { art: 'ganz', min: -12, max: 12, vorgabe: 0 });
  assert.equal(RB_VORGABE_NORM7.tune, 0.5);
  assert.equal(rbPlain('tune', 0), -12);
  assert.equal(rbPlain('tune', 0.5), 0);
  assert.equal(rbPlain('tune', 1), 12);
  for (let i = 0; i <= 200; i++) assert.ok(Number.isInteger(rbPlain('tune', i / 200)), `step ${i}`);
  assert.equal(rbNorm('tune', 12), 1);
  assert.equal(rbNorm('tune', 0), 0.5);
  assert.equal(rbNorm('tune', 40), 1, 'clamped');
});

test('a project and a preset without TUNE load as 0; a project with TUNE keeps it', () => {
  // old project: an RB-338 track with the seven earlier parameters only
  const alt = projektMit({ cutoff: 0.4, decay: 0.7 });
  assert.ok(!('tune' in alt.spuren[0].geraet.parameter));
  const neu = pruefeProjekt(JSON.parse(JSON.stringify(alt)));
  assert.ok(neu.projekt, JSON.stringify(neu));
  assert.equal(werteVonZiel({ art: 'spur', spur_id: alt.spuren[0].id }, neu.projekt).werte.tune, 0, 'unset TUNE sounds and saves as 0');
  // new project with TUNE +7 survives a round trip through the validator
  const mit = projektMit({ tune: rbNorm('tune', 7) });
  const zurueck = pruefeProjekt(JSON.parse(JSON.stringify(mit)));
  assert.ok(zurueck.projekt, JSON.stringify(zurueck));
  assert.equal(werteVonZiel({ art: 'spur', spur_id: mit.spuren[0].id }, zurueck.projekt).werte.tune, 7);
  // old presets (the factory files have no TUNE): applying one neither sets nor resets it to anything but the default
  for (const slug of ['classic-acid', 'dark-dub', 'screaming-acid']) {
    const pr = lies(slug);
    assert.ok(!('tune' in pr.werte), `${slug} predates TUNE`);
    const plan = planeAnwendung(pr, { art: 'spur', spur_id: alt.spuren[0].id }, alt);
    assert.ok(!('tune' in plan.befehle[0].geraet.parameter), slug);
    const nach = fuehreListeAus(alt, plan.befehle).projekt;
    assert.equal(werteVonZiel({ art: 'spur', spur_id: nach.spuren[0].id }, nach).werte.tune, 0, slug);
  }
  // a preset that names TUNE sets it, in whole semitones
  const plan = planeAnwendung({ id: 'nutzer:rb338/t', name: 'T', geraet: 'rb338', werte: { tune: -5 } }, { art: 'spur', spur_id: alt.spuren[0].id }, alt);
  assert.equal(plan.befehle[0].geraet.parameter.tune, rbNorm('tune', -5));
  assert.equal(rbPlain('tune', plan.befehle[0].geraet.parameter.tune), -5);
});
