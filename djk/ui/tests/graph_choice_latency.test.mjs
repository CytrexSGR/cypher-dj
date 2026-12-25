// D4 S3: the choosers do not offer what a place cannot take, and a refused load is reported with the words of the answer. Pure functions only (no DOM, no server):
// latenzGrund, graphWahlOptionen/graphWahlHtml (the select of the panel window), effektWahl (the dock menus), waehlerOptionen (the GRAPH view), graphAblehnung.
import test from 'node:test';
import assert from 'node:assert/strict';
import { latenzGrund, latenzMaxAusPlaetzen, graphWahlOptionen, graphWahlHtml } from '../public/effects.js';
import { effektWahl } from '../public/live_dock/model.js';
import { graphAblehnung } from '../public/graph_ablehnung.js';
import { ablehnung as remixAblehnung } from '../public/remix_platz.js';

const eff = (name, latenz) => ({ name, art: 'effekt', regler_namen: {}, latenz });
const GRAPHEN = [eff('plain', 0), eff('werkbank', 23), eff('lang', 215), { name: 'synth', art: 'instrument', regler_namen: {}, latenz: 0 }];

test('latenzGrund: the suffix says the milliseconds and the place; nothing when it fits or nothing is known', () => {
  assert.equal(latenzGrund(23, 'master', 0), '0.5 ms latency: not on the master');
  assert.equal(latenzGrund(215, 'deck/1', 128), '4.5 ms latency: too long for this place');
  assert.equal(latenzGrund(23, 'deck/1', 128), '');
  assert.equal(latenzGrund(128, 'deck/1', 128), '', 'the bound itself fits');
  assert.equal(latenzGrund(0, 'master', 0), '');
  assert.equal(latenzGrund(23, 'master', undefined), '', 'a place whose bound the page does not know is not limited here');
});

test('latenzMaxAusPlaetzen reads GET /graph/plaetze', () => {
  assert.deepEqual(latenzMaxAusPlaetzen([{ id: 'deck/1', latenz_max: 128 }, { id: 'master', latenz_max: 0 }, { id: 'x' }, null]), { 'deck/1': 128, master: 0 });
  assert.deepEqual(latenzMaxAusPlaetzen(undefined), {});
});

test('graphWahlOptionen: on the master every device with latency is disabled with its reason, on a strip only the one over 128', () => {
  const master = graphWahlOptionen('master', GRAPHEN, '', undefined, 0).filter((o) => o.wert !== '');
  assert.deepEqual(master.map((o) => [o.wert, !!o.gesperrt]), [['lang', true], ['plain', false], ['werkbank', true]], 'the instrument is not an effect choice; ordered by the title');
  assert.equal(master.find((o) => o.wert === 'werkbank').text, 'werkbank (0.5 ms latency: not on the master)');
  const deck = graphWahlOptionen('deck/1', GRAPHEN, '', undefined, 128).filter((o) => o.wert !== '');
  assert.deepEqual(deck.map((o) => [o.wert, !!o.gesperrt]), [['lang', true], ['plain', false], ['werkbank', false]]);
  const ohne = graphWahlOptionen('deck/1', GRAPHEN, '', undefined, undefined).filter((o) => o.wert !== '');
  assert.ok(ohne.every((o) => !o.gesperrt), 'no bound known: nothing greyed');
});

test('graphWahlOptionen: the loaded graph is never disabled, the Off entry never', () => {
  const o = graphWahlOptionen('master', GRAPHEN, 'werkbank', undefined, 0);
  assert.equal(o.find((x) => x.wert === 'werkbank').gesperrt, undefined);
  assert.equal(o.find((x) => x.wert === '').gesperrt, undefined);
});

test('graphWahlHtml: the select of the panel window marks the unfit device disabled and selects the loaded one', () => {
  const h = graphWahlHtml('master', GRAPHEN, 'plain', undefined, 'prinzip', 0);
  assert.match(h, /<option value="werkbank" disabled>werkbank \(0\.5 ms latency: not on the master\)<\/option>/);
  assert.match(h, /<option value="plain" selected>plain<\/option>/);
  assert.ok(!/<option value="plain"[^>]*disabled/.test(h));
  assert.ok(!graphWahlHtml('master', GRAPHEN, 'plain', undefined, 'prinzip').includes('disabled'), 'without the bound the select is as before');
});

test('effektWahl (dock CHANGE and + INSERT menus): a device over the place is greyed (aus) with the reason in its text', () => {
  const stand = { graphen: GRAPHEN, geladen: { master: 'plain' }, latenzMax: { master: 0, 'deck/1': 128 } };
  const m = effektWahl('master', stand);
  assert.deepEqual(m.map((x) => [x.wert, x.aus]), [['lang', true], ['plain', true], ['werkbank', true], ['', false]], 'plain is the loaded one; Remove stays last');
  assert.equal(m[2].text, 'werkbank (0.5 ms latency: not on the master)');
  const d = effektWahl('deck/1', { ...stand, geladen: {} });
  assert.deepEqual(d.map((x) => [x.wert, x.aus]), [['lang', true], ['plain', false], ['werkbank', false]]);
});

test('graphAblehnung: the text of the answer, never a bare reason code', () => {
  const latenz = { ok: false, code: 409, j: { fehler: 'latenz_zu_hoch', text: 'werkbank delays its signal by 23 samples (0.5 ms at 48000 Hz); the master takes none' } };
  assert.equal(graphAblehnung(latenz), latenz.j.text);
  assert.equal(graphAblehnung({ ok: true, code: 200, j: { quittung: { status: 6, grund: 'pruefung' }, text: 'the core refused x: the graph file is unreadable or fails the core\'s check' } }), 'the core refused x: the graph file is unreadable or fails the core\'s check');
  // an older page server that sends the bare reason: the page words it
  for (const grund of ['pruefung', 'kein_eingang', 'latenz', 'ausserhalb_bereich']) {
    const t = graphAblehnung({ ok: true, code: 200, j: { quittung: { status: 6, grund } } });
    assert.ok(t.includes(' ') && t !== grund, `${grund}: ${t}`);
  }
  assert.equal(graphAblehnung({ ok: false, code: 400, j: { fehler: 'falsche_art' } }), 'falsche_art', 'an unknown code stays as it is');
  assert.equal(graphAblehnung({ ok: true, code: 200, j: { quittung: { status: 3 } } }), '');
  assert.equal(graphAblehnung({ ok: true, code: 200, j: {} }), '', 'no quittung yet is the caller\'s business');
  assert.equal(graphAblehnung(undefined), 'no answer');
});

test('the REMIX place uses the same words and keeps its own "no answer from the core yet"', () => {
  assert.equal(remixAblehnung({ ok: false, code: 409, j: { fehler: 'latenz_zu_hoch', text: 'too late' } }), 'too late');
  assert.match(remixAblehnung({ ok: true, code: 200, j: { quittung: { status: 6, grund: 'pruefung' } } }), /unreadable/);
  assert.equal(remixAblehnung({ ok: true, code: 200, j: {} }), 'no answer from the core yet');
  assert.equal(remixAblehnung({ ok: true, code: 200, j: { quittung: { status: 3 } } }), '');
});
