// Audit PS-3: after a press in an automation lane Delete / Backspace / Ctrl+X belong to the lane (the selected range or nothing), never to the clips
// that are still selected.
import test from 'node:test';
import assert from 'node:assert/strict';

const { installiere, El } = await import('./helpers/pages_mock.mjs');
const { bindeLanen } = await import('../public/production/lanes_operation.js');
const { zeilenTabelle } = await import('../public/production/layout.js');

function aufbau() {
  installiere();
  const flaeche = new El('div'), ueber = new El('canvas');
  ueber.setPointerCapture = () => {};
  const $ = (id) => ({ flaeche, ueber })[id];
  const lane = { id: 'a1', ziel: 'fader', punkte: [{ beat: 0, wert: 0 }, { beat: 4, wert: -6 }, { beat: 16, wert: -3 }] };
  const spuren = [{ id: 's1', clips: [{ id: 'c1' }], automation: [] }, { id: 's2', clips: [], automation: [lane] }];
  const tabelle = zeilenTabelle(2, [1]);
  const st = { projekt: { spuren, loop: null }, ansicht: { beat0: 0, pxProBeat: 10 }, raster: 1, sichtbar: true, laneZiel: new Map() };
  const gesendet = [];
  const ctx = { st, $, beimBild: [], melde() {}, aendere(label, befehle) { gesendet.push(...befehle); return Promise.resolve(true); }, zeilen: () => tabelle,
    zug: { beginne: () => ({ bewege() {}, lass() {}, verwirf() {} }) } };
  bindeLanen(ctx);
  const z = tabelle.find((r) => r.art === 'lane');
  const ruf = (el, art, e) => { for (const f of el.listeners[art] ?? []) f({ target: ueber, button: 0, pointerId: 1, stopImmediatePropagation() {}, preventDefault() {}, ...e }); };
  // press in the empty of the lane and pull from beat 0 to beat 8: the range 0..8
  const bereich = () => {
    ruf(flaeche, 'pointerdown', { offsetX: 0, offsetY: z.y + z.h - 1 });
    ruf(ueber, 'pointermove', { offsetX: 80, offsetY: z.y + z.h - 1 });
    ruf(ueber, 'pointerup', { offsetX: 80, offsetY: z.y + z.h - 1 });
  };
  const druecke = (key, extra = {}) => {
    let gestoppt = 0;
    ruf(ueber, 'keydown', { key, ...extra, stopImmediatePropagation() { gestoppt++; }, stopPropagation() { gestoppt++; } });
    return gestoppt > 0;
  };
  const clipDruck = (button = 0) => ruf(flaeche, 'pointerdown', { offsetX: 5, offsetY: 5, button });
  const leereZeile = () => { spuren[1].automation = []; ruf(flaeche, 'pointerdown', { offsetX: 30, offsetY: z.y + z.h - 1 }); };
  return { bereich, druecke, clipDruck, leereZeile, gesendet };
}

test('Delete on a selected range removes its points and does not reach the clips', () => {
  const a = aufbau();
  a.bereich();
  assert.equal(a.druecke('Delete'), true);
  assert.deepEqual(a.gesendet, [{ befehl: 'auto_punkte', lane_id: 'a1', loesche_von: 0, loesche_bis: 8 }]);
});

test('Ctrl+X on a selected range does not cut the clips', () => {
  const a = aufbau();
  a.bereich();
  assert.equal(a.druecke('x', { ctrlKey: true }), true);
  assert.deepEqual(a.gesendet, []);
});

test('Backspace after a click into the empty of a lane does not reach the clips', () => {
  const a = aufbau();
  a.bereich();
  a.druecke('Escape');   // the range is gone, the press was still in the lane
  assert.equal(a.druecke('Backspace'), true);
  assert.deepEqual(a.gesendet, []);
});

test('a press on a clip row ends it: Delete is the clips again and the range is gone', () => {
  const a = aufbau();
  a.bereich();
  a.clipDruck();
  assert.equal(a.druecke('Delete'), false);
  assert.equal(a.druecke('x', { ctrlKey: true }), false);
  assert.deepEqual(a.gesendet, []);
});

// The other ways clips get selected while the last press was in a lane: the keys are the clips' again, or the pasted clips could not be deleted.
for (const [name, key] of [['paste', 'v'], ['duplicate', 'd'], ['split', 'e'], ['glue', 'j']]) {
  test(`after a press in a lane, Ctrl+${key.toUpperCase()} (${name}) hands Delete back to the clips`, () => {
    const a = aufbau();
    a.bereich();
    assert.equal(a.druecke(key, { ctrlKey: true }), false, 'the key itself goes to the clip handling');
    assert.equal(a.druecke('Delete'), false);
    assert.deepEqual(a.gesendet, []);
  });
}

test('a right press on a clip row (its menu pastes and duplicates) hands Delete back to the clips', () => {
  const a = aufbau();
  a.bereich();
  a.clipDruck(2);
  assert.equal(a.druecke('Delete'), false);
});

test('a press on a lane row without a lane claims no keys', () => {
  const a = aufbau();
  a.leereZeile();
  assert.equal(a.druecke('Delete'), false);
});

test('Ctrl+A selects the clips, so Delete after it is theirs', () => {
  const a = aufbau();
  a.bereich();
  assert.equal(a.druecke('a', { ctrlKey: true }), false);
  assert.equal(a.druecke('Delete'), false);
  assert.deepEqual(a.gesendet, []);
});
