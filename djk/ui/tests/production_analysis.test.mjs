// PRODUCTION: the ANALYZE binder (production/analysis_bindung.js) against the DOM stand-in with a minimal ctx: the button sits before the master meter,
// is off without a project and says why, and the window measures with the production range.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

installiere();
const { bindeAnalyseProduktion, ANALYSE_KEIN_PROJEKT } = await import('../public/production/analysis_bindung.js');
const ruhe = async () => { for (let i = 0; i < 12; i++) await new Promise((ok) => setImmediate(ok)); };

const projekt = (extra = {}) => ({ name: 'P', rev: 4, tempo_bpm: 120, taktart: [4, 4], loop: { an: false, von_beat: 0, bis_beat: 8 }, master: { fader_db: 0 },
  spuren: [{ id: 's1', nr: 1, name: 'Drums', clips: [{ start_beat: 0, laenge_beats: 64 }] }], gruppen: [], returns: [], ...extra });

function aufbau(p) {
  installiere({ antworten: { 'POST /proj/analyse': { j: { rev: 4, spektrum: null } } } });
  const wurzel = document.createElement('section');
  const leiste = document.createElement('div'), meter = document.createElement('div');
  meter.setAttribute('data-p', 'mastermeter'); leiste.append(meter); wurzel.append(leiste);
  const st = { projekt: p, wahl: null, kopfBeat: 0 };
  const ctx = { st, $: (n) => wurzel.querySelector(`[data-p="${n}"]`), holeJson: async (u, k) => { const r = await fetch(u, { method: 'POST', body: JSON.stringify(k) }); return { status: r.status, j: await r.json() }; },
    holeGet: async () => ({ status: 200, j: {} }), aendere: async () => {}, antwortText: () => '', vorBild: [], kopfBeat: () => 0, beimProjekt: [], beimSichtwechsel: [], einzelSpur: () => 's1',
    fenster: { oeffne: () => {} } };
  bindeAnalyseProduktion(ctx);
  return { leiste, meter, ctx, st };
}

// t_8d86b673: the button and the meter sit in one pair element of the bar (they wrap together), the button first, the meter whole next to it
test('the button sits before the master meter in one pair, not around it', () => {
  const { leiste, meter } = aufbau(projekt());
  const paar = leiste.children[0];
  assert.ok(String(paar.className).includes('p-analyse-paar'), 'the pair is the one child of the bar');
  const k = paar.children;
  const i = k.findIndex((e) => e.getAttribute?.('data-p') === 'analyse-auf'), j = k.indexOf(meter);
  assert.ok(i >= 0 && i < j, `analyse-auf ${i} before mastermeter ${j}`);
  assert.equal(leiste.children.length, 1, 'nothing else moved');
});

test('without a project the button is off and the title says why; with one it is on', () => {
  const a = aufbau(null); a.ctx.beimProjekt.forEach((f) => f(null));
  const knopf = a.ctx.$('analyse-auf');
  assert.equal(knopf.disabled, true);
  assert.equal(knopf.title, ANALYSE_KEIN_PROJEKT);
  const b = aufbau(projekt()); b.ctx.beimProjekt.forEach((f) => f(b.st.projekt));
  assert.equal(b.ctx.$('analyse-auf').disabled, false);
});
