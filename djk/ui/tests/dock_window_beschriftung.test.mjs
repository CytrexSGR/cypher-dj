// The window layer (dock/window.js): the title bar follows the project (a track that moved, a renamed strip), and the Panel/List switch of a Baukasten
// stage window is remembered per graph.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';
import { neuesDokument, FE } from './support/face_dom.mjs';

installiere();
FE.prototype.prepend ??= function (...k) { for (const x of k) x.eltern = this; this.kinder.unshift(...k); };
FE.prototype.querySelector ??= () => null;
FE.prototype.querySelectorAll ??= () => [];
const { montiereFenster } = await import('../public/dock/window.js');

function aufbau(extra = {}) {
  const dok = neuesDokument();
  const alt = globalThis.document;
  globalThis.document = dok;
  const flaeche = dok.createElement('div');
  const haken = [], speicher = new Map();
  let projekt = { spuren: [], gruppen: [], returns: [], master: { inserts: [] } };
  const host = {
    ansicht: 'test', flaecheEl: flaeche, fensterSchluessel: 'djk-t-fenster-',
    projekt: () => projekt, aendere() {}, melde() {}, lies: (k, v) => speicher.get(k) ?? v, merke: (k, v) => { speicher.set(k, v); },
    wahl: { lies: () => null, setze() {} }, kurz: () => '', zuege: () => [],
    beimProjekt: (fn) => { haken.push(fn); }, beimEreignis() {}, beimBild() {},
    panelQuelle: { panelVon: async () => null, bekannt: () => [] }, adapterCtx: { st: { get projekt() { return projekt; } }, beimProjekt: [], aendere() {}, melde() {} },
    ...extra,
  };
  const w = montiereFenster(host);
  const setze = (p) => { projekt = p; for (const f of haken) f(p, false); };
  return { dok, flaeche, w, host, speicher, haken, setze, ende: () => { globalThis.document = alt; } };
}

test('a window whose def has beschrifte follows it at every project change; a def without one keeps its title', () => {
  const t = aufbau();
  try {
    let titel = 'A · Bass', unter = 'RB-338';
    const f = t.w.fenster.oeffne({ id: 'x', titel, untertitel: unter, art: 'x', beschrifte: () => ({ titel, untertitel: unter }), bauen: () => null });
    const g = t.w.fenster.oeffne({ id: 'y', titel: 'Fixed', untertitel: 'FIX', art: 'y', bauen: () => null });
    const text = (w, k) => w.e.alles().find((e) => e.attr['data-w'] === k).textContent;
    assert.equal(text(f, 'fenster-titel'), 'A · Bass');
    titel = 'B · Bass'; unter = 'BK · juno';   // the track moved (its letter changed) and got another instrument
    t.setze({ spuren: [], gruppen: [], returns: [], master: { inserts: [] }, rev: 2 });
    assert.equal(text(f, 'fenster-titel'), 'B · Bass');
    assert.equal(text(f, 'fenster-unter'), 'BK · juno');
    assert.equal(f.e.getAttribute('aria-label'), 'B · Bass');
    assert.equal(text(g, 'fenster-titel'), 'Fixed');
    assert.equal(text(g, 'fenster-unter'), 'FIX');
  } finally { t.ende(); }
});

test('a window marked ohneModul survives "no module" and a module switch; a plain window closes; the marked one still refreshes', () => {
  const t = aufbau();
  try {
    let frisch = 0;
    t.w.fenster.oeffne({ id: 'plain', titel: 'P', art: 'p', bauen: () => null });
    t.w.fenster.oeffne({ id: 'map:x', titel: 'M', art: 'm', ohneModul: true, bauen: () => ({ aktualisiere: () => { frisch += 1; } }) });
    t.w.fenster.oeffne({ id: 'plain2', titel: 'P2', art: 'p2', bauen: () => null });
    for (const f of t.haken) f(null, false);   // the module closed
    assert.deepEqual(t.w.fenster.offen(), ['map:x']);
    assert.equal(frisch, 0, 'no project, nothing to refresh');
    t.w.fenster.oeffne({ id: 'plain3', titel: 'P3', art: 'p3', bauen: () => null });
    const p = { spuren: [], gruppen: [], returns: [], master: { inserts: [] } };
    for (const f of t.haken) f(p, true);       // another module opened
    assert.deepEqual(t.w.fenster.offen(), ['map:x']);
    assert.equal(frisch, 1, 'the kept window is refreshed on the switch too');
    for (const f of t.haken) f(p, false);      // a later project event
    assert.equal(frisch, 2, 'aktualisiere runs on a later project event');
    assert.deepEqual(t.w.fenster.offen(), ['map:x']);
  } finally { t.ende(); }
});

const BK = { id: 'i1', art: 'bk', slot: 1, an: true, graph: 'fx-echo', werte: {} };
const projektMit = (name) => ({ spuren: [{ id: 's1', nr: 1, name, art: 'instrument', farbe: '#111111', geraet: { art: 'intern', name: 'rb338', parameter: {} }, inserts: [BK] }], gruppen: [], returns: [], master: { inserts: [] } });
const PANEL = { sections: [{ id: 'a', title: 'A', controls: [{ type: 'knob', id: 'k1', label: 'Time', bind: { param: 'k1' } }] }], front: ['k1'] };
const warte = async (f) => { for (let i = 0; i < 50 && !f(); i++) await new Promise((r) => setTimeout(r, 5)); };

test('Baukasten stage window: the Panel/List choice is remembered per graph and the title follows the strip name', async () => {
  const t = aufbau({
    stufenPopover: () => null,
    panelQuelle: { panelVon: async () => ({ panel: PANEL, regler: {} }), bekannt: () => [{ name: 'fx-echo', regler_namen: {} }] },
  });
  try {
    t.setze(projektMit('Bass'));
    const oeffnen = () => t.w.oeffneStufe('s1', 'i1');
    const f = oeffnen();
    assert.ok(f, 'the window opened');
    const schalter = () => f.e.alles().find((e) => e.attr['data-w'] === 'fenster-liste');
    await warte(() => schalter() && !schalter().hidden);
    assert.equal(schalter().textContent, 'List', 'the panel is shown first');
    schalter().feuere('click');
    assert.equal(schalter().textContent, 'Panel', 'the list is shown now');
    assert.equal(t.speicher.get('djk-t-fenster-liste:fx-echo'), '1');
    t.w.fenster.schliesse('stufe:s1:i1');
    const g = t.w.oeffneStufe('s1', 'i1');
    const schalter2 = () => g.e.alles().find((e) => e.attr['data-w'] === 'fenster-liste');
    await warte(() => schalter2() && !schalter2().hidden);
    assert.equal(schalter2().textContent, 'Panel', 'opened again: still the list');
    schalter2().feuere('click');
    assert.equal(t.speicher.get('djk-t-fenster-liste:fx-echo'), '0', 'back to the panel is remembered too');
    t.setze(projektMit('Lead'));   // the strip was renamed
    assert.equal(g.e.alles().find((e) => e.attr['data-w'] === 'fenster-titel').textContent, 'Lead · fx-echo');
  } finally { t.ende(); }
});
