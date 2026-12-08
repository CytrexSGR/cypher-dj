// The cases of the cutoff/resonance golden (pattern_targets_controls.test.mjs): tracks, graph tables and pattern texts. The expected output was recorded with the
// resolver BEFORE the generic branch (regler-ueberall strand J), see fixtures/muster_ziele_golden.json.
import { specProjekt } from './project.mjs';

export const GRAPHEN = {
  'synth-mono': { namen: { 1: 'Cutoff', 2: 'Resonance', 3: 'Drive' }, bereiche: { 1: { min: 40, max: 12000, log: true, vorgabe: 0.5 }, 2: { min: 0, max: 1, log: false, vorgabe: 0.5 }, 3: { min: 0, max: 1, log: false, vorgabe: 0.2 } } },
  'synth-poly': { namen: { 1: 'Cutoff', 2: 'Resonance' }, bereiche: { 1: { min: 30, max: 12000, log: true, vorgabe: 0.5 }, 2: { min: 0, max: 0.88, log: false, vorgabe: 0.5 } } },
  'synth-vor': { namen: { 1: 'Filter', 4: 'Cutoff', 5: 'Reso' }, bereiche: { 1: { min: 40, max: 8000, log: true, vorgabe: 0.4 }, 4: { min: 40, max: 12000, log: true, vorgabe: 0.8 }, 5: { min: 0, max: 1, log: false, vorgabe: 0.3 } } },
  'drums-909': { namen: { 1: 'Tune', 2: 'Decay' }, bereiche: { 1: { min: 0, max: 1, log: false, vorgabe: 0.5 }, 2: { min: 0, max: 1, log: false, vorgabe: 0.5 } } },
  'lin-filter': { namen: { 1: 'cutoff ' }, bereiche: { 1: { min: 0, max: 1, log: false, vorgabe: 0.5 } } },
};

const bk = (graph, parameter = {}) => ({ id: 'sb', nr: 9, name: 'BK', farbe: '#3b8de0', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph, parameter },
  fader_db: 0, pan: 0, mute: false, solo: false, clips: [] });
const p = specProjekt();
export const SPUREN = {
  'mono': bk('synth-mono'), 'mono-k1': bk('synth-mono', { k1: 0.25, k2: 0.1 }), 'poly': bk('synth-poly', { k2: 0.2 }), 'vor': bk('synth-vor'),
  'drums': bk('drums-909'), 'linear': bk('lin-filter'), 'unbekannt': bk('nope'),
  'rb338': p.spuren[1], 'ohne-geraet': { ...p.spuren[1], geraet: undefined },
};
export const TEXTE = {
  cutoff: 'note("c2 e2").cutoff("<400 2000>")', beide: 'note("c2").cutoff(800).resonance(10)', reso: 'note("c2").resonance(20)',
  stetig: 'note("c2*4").cutoff(sine.range(200,4000).segment(4))', ohne: 'note("c2 e2")', orbit: 'note("c2").orbit(2).cutoff(300)',
};
