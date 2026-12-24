// RISER bar of the loop deck page (plan task 8): the pure model functions of public/loopdeck/riser.js. The DOM part is checked in a browser
// against a test instance (check/stack.mjs), not here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { riserTexte } from '../riser/panel.ts';
import { RISER_VORGABE } from '../riser/model.ts';
import {
  ARTEN, CHARAKTERE, GEFUEHLE, RASTER_WERTE, einstellenKoerper, leisteDa, mengeText, padLage, riserBeschriftung, zaehlerText,
} from '../public/loopdeck/riser.js';

const stand = (extra = {}) => ({ ok: true, einstellung: { ...RISER_VORGABE }, pads: [{ pad: 1, name: 'one', riser: 'bereit', laenge_s: 1.2, laenge_beats: 2.4 }], rendert: 0, fehler: [], ...extra });

test('the motion label follows the kind: Tremolo for a Pre-Verb, Ping-pong for a Reverse Echo', () => {
  assert.equal(riserBeschriftung(stand()).bewegungName, 'Tremolo');
  assert.equal(riserBeschriftung(stand({ einstellung: { ...RISER_VORGABE, art: 'echo' } })).bewegungName, 'Ping-pong');
});

test('the kind, character and feel are the words of the panel', () => {
  const b = riserBeschriftung(stand({ einstellung: { ...RISER_VORGABE, art: 'echo', charakter: 'breit', gefuehl: 'triole' } }));
  assert.deepEqual([b.art, b.charakter, b.gefuehl], ['Reverse Echo', 'Wide', 'Triplet']);
  assert.deepEqual(ARTEN.map(([, t]) => t), ['Pre-Verb', 'Reverse Echo']);
  assert.deepEqual(CHARAKTERE.map(([, t]) => t), ['Full', 'Narrow', 'Wide']);
  assert.deepEqual(GEFUEHLE.map(([, t]) => t), ['Straight', 'Dotted', 'Triplet']);
  assert.deepEqual(RASTER_WERTE, ['1/2', '1/4', '1/8', '1/16', '1/32', '1/64']);
});

test('the amount text is what the server says in words (a swell length, repeats on the grid), for any amount and kind', () => {
  for (const art of ['verb', 'echo']) for (const menge of [0, 0.25, 0.5, 1]) for (const gefuehl of ['gerade', 'punktiert', 'triole']) {
    const e = { ...RISER_VORGABE, art, menge, gefuehl, raster: '1/8' };
    assert.equal(mengeText(e), riserTexte(e).menge, `${art} ${menge} ${gefuehl}`);
  }
  assert.equal(riserBeschriftung(stand()).menge, '2.33 s');
  assert.equal(riserBeschriftung(stand({ einstellung: { ...RISER_VORGABE, art: 'echo' } })).menge, '8 \u00d7 1/16');
});

test('the mix text is a percent, the motion switch says On or Off', () => {
  const b = riserBeschriftung(stand({ einstellung: { ...RISER_VORGABE, mix: 0.456, bewegung: true } }));
  assert.equal(b.mix, '46 %'); assert.equal(b.bewegung, 'On');
  assert.equal(riserBeschriftung(stand()).bewegung, 'Off');
});

test('grid and feel only count for a Reverse Echo', () => {
  assert.equal(riserBeschriftung(stand()).rasterAktiv, false);
  assert.equal(riserBeschriftung(stand({ einstellung: { ...RISER_VORGABE, art: 'echo' } })).rasterAktiv, true);
});

test('a change sends only the changed keys, with the track', () => {
  const alt = { ...RISER_VORGABE };
  assert.deepEqual(einstellenKoerper(2, alt, { ...alt, menge: 0.8 }), { track: 2, menge: 0.8 });
  assert.deepEqual(einstellenKoerper(5, alt, { ...alt, art: 'echo', mix: 0.2 }), { track: 5, art: 'echo', mix: 0.2 });
  assert.equal(einstellenKoerper(1, alt, { ...alt }), null);
  assert.equal(einstellenKoerper(1, alt, { ...alt, unbekannt: 3 }), null, 'keys outside the seven settings are not sent');
});

test('a pad shows its riser state: ready, rendering, stale, none, error', () => {
  assert.deepEqual(padLage({ riser: 'bereit', laenge_s: 1.234 }), { klasse: 'bereit', text: '1.2 s' });
  assert.equal(padLage({ riser: 'rendert' }).klasse, 'rendert');
  assert.equal(padLage({ riser: 'veraltet' }).text, 'stale');
  assert.equal(padLage({ riser: 'keiner' }).text, 'no riser');
  assert.deepEqual(padLage({ riser: 'fehler' }), { klasse: 'fehler', text: 'error' });
  assert.equal(padLage({ riser: 'etwas-neues' }).klasse, 'fehler', 'an unknown state reads as an error, never as ready');
  assert.equal(padLage(undefined).klasse, 'leer');
});

test('the render counter: nothing when idle, the number while rendering, the errors when pads failed', () => {
  assert.equal(zaehlerText(stand()), '');
  assert.equal(zaehlerText(stand({ rendert: 3 })), 'rendering 3');
  assert.equal(zaehlerText(stand({ fehler: [{ pad: 2, grund: 'x' }] })), '1 failed');
  assert.equal(zaehlerText(stand({ rendert: 2, fehler: [{ pad: 2, grund: 'x' }, { pad: 4, grund: 'y' }] })), 'rendering 2, 2 failed');
});

test('the bar shows only for a deck that holds riser pads; a refusal or a bad answer hides it', () => {
  assert.equal(leisteDa(stand()), true);
  assert.equal(leisteDa(stand({ pads: [] })), false);
  assert.equal(leisteDa({ ok: false, grund: 'kein_loopdeck' }), false);
  assert.equal(leisteDa(null), false);
  assert.equal(leisteDa({ ok: true }), false);
});
