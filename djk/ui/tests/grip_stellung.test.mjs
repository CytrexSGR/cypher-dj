// A click, a wheel step or a double click on a control of the page must not make it jump when somebody else moved it last (bug hunt QH-1).
// The page names the position of its handle first (stellung), and POST /griff hands that to the core as /k/hand/stellung: position only, no value.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

installiere({ antworten: { 'POST /griff': { code: 200, j: { ok: true } } } });
document.body.innerHTML = '<div class="regler senkrecht" data-pfad="deck/1/fader"><div class="bahn"><div class="kappe"></div></div></div>'
  + '<div class="regler knopf" data-pfad="deck/1/filter"></div><button class="schalter" data-pfad="deck/1/kill/tief"></button>';
const { bindeKnoepfe, zeigeWert, sendeGriff } = await import('../public/controls_view.js');
const { zustand } = await import('../public/page_state.js');
const { GRIFF, griffZuMidi } = await import('../public/curves.js');
const { Oberflaeche } = await import('../server.ts');   // the route through the server class: the modules of the page server load in its order

const el = (pfad) => document.body.querySelector(`[data-pfad="${pfad}"]`);
for (const e of document.body.querySelectorAll('.regler')) Object.assign(e, { setPointerCapture() {}, hasPointerCapture: () => true, releasePointerCapture() {} });
bindeKnoepfe(document.body);
const ruhe = () => new Promise((r) => setTimeout(r, 20));
// what the page sent since the last call
const gesendet = async () => {
  await ruhe();
  const aus = attrappe.anrufe.filter((a) => a.url === '/griff').map((a) => a.koerper);
  attrappe.anrufe.length = 0;
  return aus;
};
// somebody else (an agent ramp, a scene) moved the control: the core reports it, the handle follows
const fremd = (pfad, wert) => { zustand.regler[pfad] = wert; zeigeWert(pfad); };
const midi = (pfad, wert) => griffZuMidi(pfad, GRIFF[pfad.endsWith('filter') ? 'filter' : 'fader'].stellung(wert));

test('a click says where the handle stands and sends no value', async () => {
  fremd('deck/1/fader', -30);
  el('deck/1/fader').dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
  el('deck/1/fader').dispatch('pointerup', { pointerId: 1 });
  assert.deepEqual(await gesendet(), [{ pfad: 'deck/1/fader', u: midi('deck/1/fader', -30), stellung: true }]);
});

test('a wheel step and a double click name the position, then the value', async () => {
  fremd('deck/1/fader', -30);
  el('deck/1/fader').dispatch('wheel', { deltaY: -1 });
  const rad = await gesendet();
  assert.deepEqual(rad.map((b) => !!b.stellung), [true, false]);
  assert.equal(rad[0].u, midi('deck/1/fader', -30));
  assert.ok(Math.abs(rad[1].u - rad[0].u - 0.02) < 1e-6, JSON.stringify(rad));
  fremd('deck/1/filter', 0.5);
  el('deck/1/filter').dispatch('dblclick');
  assert.deepEqual(await gesendet(), [{ pfad: 'deck/1/filter', u: midi('deck/1/filter', 0.5), stellung: true }, { pfad: 'deck/1/filter', u: 0.5 }]);
});

test('a switch names its state, then the other one', async () => {
  fremd('deck/1/kill/tief', 1);
  el('deck/1/kill/tief').dispatch('click');
  assert.deepEqual(await gesendet(), [{ pfad: 'deck/1/kill/tief', u: 1, stellung: true }, { pfad: 'deck/1/kill/tief', u: 0 }]);
});

test('the first move of a gesture on the dock knob names the current position and then sends the move', async () => {
  zustand.regler['master/pegel'] = -6;
  const jetzt = griffZuMidi('master/pegel', GRIFF.pegel.stellung(-6));
  sendeGriff('master/pegel', 0.4, true);
  sendeGriff('master/pegel', 0.3);
  const b = await gesendet();
  assert.deepEqual(b[0], { pfad: 'master/pegel', u: jetzt, stellung: true });
  assert.ok(b.length >= 2 && !b.at(-1).stellung && b.at(-1).u === griffZuMidi('master/pegel', 0.3), JSON.stringify(b));
});

// POST /griff: a body marked stellung goes to the core as the position message of the resolved row, never as a grip
function server() {
  const raus = [], antworten = [];
  const o = {
    id: 0, gesendet: 0, pruefmodus: 'an', opt: {}, proj: { zugang: { offen: () => null } }, quelle: () => 'andreas', graphArt: () => null, hostSlot: () => null,
    kern: { uhr: { sample: 4800 }, sende: (adresse, felder) => raus.push({ adresse, felder }) }, json: (_a, code, j) => antworten.push({ code, j }),
  };
  return { griff: (d) => Oberflaeche.prototype.griff.call(o, d, {}), raus, antworten };
}

test('POST /griff with stellung sends /k/hand/shown, without it /test/hand', () => {
  const s = server();
  s.griff({ pfad: 'deck/1/fader', u: 0.25, stellung: true });
  s.griff({ pfad: 'deck/1/fader', u: 0.27 });
  assert.deepEqual(s.raus, [
    { adresse: '/k/hand/shown', felder: { id: 1, quelle: 'andreas', pfad: 'deck/1/fader', wert: 0.25 } },
    { adresse: '/test/hand', felder: { pfad: 'deck/1/fader', midi_roh: 0.27, sample: 4800 } },
  ]);
  assert.deepEqual(s.antworten.map((a) => a.code), [200, 200]);
});
