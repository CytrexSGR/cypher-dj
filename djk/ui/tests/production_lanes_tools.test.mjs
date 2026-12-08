// 1.12 automation slice 4 (plan docs/b1-plaene/PLAN-1.12-slices4-5-7.md, unit U4, T4.1 and T4.7): the lane tools (public/production/lanes_tools.js,
// the one source of page and server), and the draft of a gesture (draft.js) equals what the server stores for the same command.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as seite from '../public/production/lanes_tools.js';
import { laneWert } from '../project/lane.ts';
import { fuehreAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';
import { entwurf } from '../public/production/draft.js';

const LANEN = {
  fader: [{ beat: 0, wert: -30 }, { beat: 4, wert: -30 }, { beat: 8, wert: 0 }, { beat: 10, wert: -6, form: 's' }, { beat: 40, wert: -20, form: 'sprung' }],
  pan: [{ beat: 0, wert: 0 }, { beat: 4, wert: 1 }, { beat: 4, wert: -0.5, form: 'sprung' }, { beat: 6, wert: 0.2 }, { beat: 12, wert: 0.4 }],
  'geraet.cutoff': [{ beat: 1, wert: 0.5 }, { beat: 3, wert: 0.9, form: 's' }, { beat: 9, wert: 0.1 }],
  mute: [{ beat: 0, wert: 0, form: 'sprung' }, { beat: 5, wert: 1, form: 'sprung' }],
  'send.r1': [{ beat: 0, wert: -200 }, { beat: 4, wert: -30 }, { beat: 8, wert: 0 }, { beat: 10, wert: -150, form: 's' }, { beat: 40, wert: -20, form: 'sprung' }],
};
const BEREICHE = [[2, 8], [0, 4], [3.5, 9.25], [10, 20]];

test('U4 T4.1: the shape list; dehne with neuBis = bis is the identity (negative control)', () => {
  assert.deepEqual([...seite.FORMEN_EINFUEGEN], ['rampe_auf', 'rampe_ab', 'sinus', 'dreieck', 'rechteck']);
  assert.deepEqual(seite.dehne(LANEN.pan, 0, 4, 4, 'pan'), LANEN.pan, 'identity (negative control)');
});

test('U4 T4.1, review fix: setzeForm with a point at von keeps the segment into it, the lane keeps its values left of von', () => {
  const alt = [{ beat: 0, wert: -60 }, { beat: 4, wert: -20, form: 'linear' }, { beat: 8, wert: -10, form: 's' }];
  const jump = [{ beat: 0, wert: -60 }, { beat: 4, wert: -20, form: 's' }, { beat: 4, wert: -60, form: 'sprung' }, { beat: 8, wert: -10 }];
  for (const lane of [alt, jump]) {
    for (const form of seite.FORMEN_EINFUEGEN) {
      const b = seite.setzeForm(lane, 4, 6, seite.formPunkte(form, 4, 6, 1, -60, 0), 'fader');
      for (const beat of [1, 2, 3, 3.9]) assert.ok(Math.abs(laneWert(b, beat, 'fader') - laneWert(lane, beat, 'fader')) < 1e-9, `${form} page at ${beat}`);
    }
  }
});

// --- T4.7: the draft equals the server result ------------------------------------------------------------------------------
function projektMit(ziel, punkte) {
  let p = fuehreAus(neuesProjekt('T'), { befehl: 'spur_neu', art: 'instrument', geraet: { art: 'intern', name: 'rb338', parameter: {} } }).projekt;
  p = fuehreAus(p, { befehl: 'auto_neu', spur_id: 's1', ziel }).projekt;
  return fuehreAus(p, { befehl: 'auto_punkte', lane_id: 'a1', setze: punkte, loesche_von: 0, loesche_bis: 1e5 }).projekt;
}
test('U4 T4.7 entwurf: auto_dehnen, auto_neigen and auto_form drafts equal what the server stores', () => {
  const faelle = [
    { befehl: 'auto_dehnen', lane_id: 'a1', von_beat: 2, bis_beat: 8, neu_bis_beat: 14 },
    { befehl: 'auto_dehnen', lane_id: 'a1', von_beat: 2, bis_beat: 8, neu_bis_beat: 5 },
    { befehl: 'auto_neigen', lane_id: 'a1', von_beat: 4, bis_beat: 12, faktor: 1 },
    { befehl: 'auto_neigen', lane_id: 'a1', von_beat: 3, bis_beat: 9, faktor: -0.25 },
    { befehl: 'auto_form', lane_id: 'a1', von_beat: 4, bis_beat: 12, form: 'sinus' },
    { befehl: 'auto_form', lane_id: 'a1', von_beat: 4, bis_beat: 12, form: 'rampe_ab', perioden: 4, unten: -40, oben: -10 },
    { befehl: 'auto_form', lane_id: 'a1', von_beat: 0, bis_beat: 3, form: 'rechteck', perioden: 2 },
  ];
  for (const [ziel, punkte] of [['fader', LANEN.fader], ['pan', LANEN.pan], ['geraet.cutoff', LANEN['geraet.cutoff']]]) {
    const p = projektMit(ziel, punkte);
    for (const b of faelle) {
      const fall = ziel === 'fader' ? b : { ...b, ...(b.unten !== undefined ? { unten: 0.1, oben: 0.6 } : {}) };
      const beimServer = fuehreAus(p, fall).projekt.spuren[0].automation[0].punkte;
      const imEntwurf = entwurf(p, [fall]).spuren[0].automation[0].punkte;
      assert.deepEqual(imEntwurf, beimServer, `${ziel} ${JSON.stringify(fall)}`);
    }
  }
  const leer = projektMit('fader', LANEN.fader);
  assert.deepEqual(entwurf(leer, [{ befehl: 'auto_dehnen', lane_id: 'a9', von_beat: 2, bis_beat: 8, neu_bis_beat: 14 }]).spuren[0].automation[0].punkte,
    leer.spuren[0].automation[0].punkte, 'an unknown lane changes nothing');
});

// --- send lanes: the tools of the page work in dB on the fader's taper (the fader and the send target share one rule) ------------
test('send lane tools: shape, stretch and skew of a send lane stay in -200..6 dB; the send reads like the fader', () => {
  const p = LANEN['send.r1'];
  const { unten, oben } = seite.formBereich('send.r1');
  assert.deepEqual({ unten, oben }, seite.formBereich('fader'), 'a shape on a send lane spans the fader range');
  const alle = [];
  for (const form of seite.FORMEN_EINFUEGEN) alle.push(seite.setzeForm(p, 4, 12, seite.formPunkte(form, 4, 12, 2, unten, oben), 'send.r1'));
  alle.push(seite.dehne(p, 2, 8, 20, 'send.r1'), seite.neige(p, 2, 12, 1, 'send.r1'), seite.neige(p, 2, 12, -1, 'send.r1'));
  for (const punkte of alle) {
    assert.ok(punkte.length > 2);
    assert.ok(punkte.every((q) => q.wert >= -200 && q.wert <= 6), 'every value is a dB value in -200..6');
  }
  const form = seite.setzeForm([{ beat: 0, wert: -10 }], 0, 8, seite.formPunkte('sinus', 0, 8, 1, unten, oben), 'send.r1');
  assert.ok(form.some((q) => q.wert < -20), 'the shape is in dB (-60..0), not 0..1');
  for (const beat of [0.5, 5, 9, 9.9, 20]) assert.equal(laneWert(p, beat, 'send.r1'), laneWert(p, beat, 'fader'), `server laneWert at ${beat}`);
  assert.ok(laneWert(p, 1, 'send.r1') > -60, 'the ramp from -200 dB runs on the fader mute rule (from -60), not linearly through -150 dB');
});
