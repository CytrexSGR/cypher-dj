// Dock stage 3 task 5: opening an effect stage in the PRODUCTION dock puts it in front of the controller; a track card click brings the track back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';
import { neuesDokument, FE } from './support/face_dom.mjs';

installiere();
FE.prototype.prepend ??= function (...k) { for (const x of k) x.eltern = this; this.kinder.unshift(...k); };
FE.prototype.querySelector ??= () => null;
FE.prototype.querySelectorAll ??= () => [];
const { montiereFenster } = await import('../public/dock/window.js');
const { produktionDockHost } = await import('../public/production/dock_host.js');
const { fokus } = await import('../public/controller_fokus.js');

const warte = () => new Promise((r) => setImmediate(r));
const KOMP = { id: 'i7', art: 'komp', slot: 3, an: true, werte: {} };
let ohneStufe = false, sichtbarAus = false;
const projekt = () => ({
  spuren: [{ id: 's1', nr: 1, name: 'Lead', art: 'instrument', farbe: '#111111', geraet: { art: 'intern', name: 'rb338', parameter: {} }, inserts: ohneStufe ? [] : [KOMP] }],
  gruppen: [], returns: [], master: { inserts: [] },
});

function aufbau(schalter) {
  const dok = neuesDokument();
  const alt = globalThis.document;
  globalThis.document = dok;
  const gesendet = [];
  fokus.vomServer(null);   // forget what the shared sender thinks the server has
  fokus.verbinde(async (d) => { gesendet.push(d); return { status: 200 }; });
  const host = {
    ansicht: 'production', flaecheEl: dok.createElement('div'), fensterSchluessel: 'djk-t-fenster-',
    projekt, aendere() {}, melde() {}, lies: (k, v) => v, merke() {},
    wahl: { lies: () => null, setze() {} }, kurz: () => '', zuege: () => [],
    beimProjekt() {}, beimEreignis() {}, beimBild() {},
    panelQuelle: { panelVon: async () => null, bekannt: () => [] }, adapterCtx: { st: { get projekt() { return projekt(); } }, beimProjekt: [], aendere() {}, melde() {} },
    insertFaceOeffnen: () => ({ face: true }),
    schalter, sichtbar: () => !sichtbarAus,
  };
  return { host, gesendet, w: montiereFenster(host), ende: () => { globalThis.document = alt; } };
}

test('opening a stage with the switch on sends { ziel: "ins:<id>" } once', async () => {
  const t = aufbau({ stufenFokus: true });
  try {
    t.w.oeffneStufe('s1', 'i7', {});
    t.w.oeffneStufe('s1', 'i7', {});
    await warte();
    assert.deepEqual(t.gesendet, [{ ziel: 'ins:i7' }]);
  } finally { t.ende(); }
});

test('without the switch nothing is sent; the Hall of a return and an unknown stage send nothing', async () => {
  const aus = aufbau({});
  try { aus.w.oeffneStufe('s1', 'i7', {}); await warte(); assert.deepEqual(aus.gesendet, []); } finally { aus.ende(); }
  const an = aufbau({ stufenFokus: true });
  try {
    an.w.oeffneStufe('r1', 'hall');
    an.w.oeffneStufe('s1', 'gibtsnicht', {});
    an.w.oeffneStufe('s9', 'i7', {});
    await warte();
    assert.deepEqual(an.gesendet, []);
  } finally { an.ende(); }
});

test('the window-focus source answers the last stage while it exists and the dock shows, else nothing', async () => {
  const t = aufbau({ stufenFokus: true });
  try {
    t.w.oeffneStufe('s1', 'i7', {});
    await warte();
    t.gesendet.length = 0;
    assert.equal(fokus.erneut(), true, 'the window got the focus: the stage is sent again');
    await warte();
    assert.deepEqual(t.gesendet, [{ ziel: 'ins:i7' }]);
    sichtbarAus = true;
    t.gesendet.length = 0;
    assert.equal(fokus.erneut(), false, 'the dock is hidden: nothing');
    sichtbarAus = false; ohneStufe = true;
    assert.equal(fokus.erneut(), false, 'the stage is gone: nothing');
    await warte();
    assert.deepEqual(t.gesendet, []);
  } finally { ohneStufe = false; sichtbarAus = false; t.ende(); }
});

test('production dock host: the switch is on, and a card click reports the track even when it is selected already', async () => {
  const dok = neuesDokument();
  const alt = globalThis.document; globalThis.document = dok;
  const gesendet = [];
  fokus.vomServer(null);
  fokus.verbinde(async (d) => { gesendet.push(d); return { status: 200 }; });
  try {
    const gewaehlt = [];
    const ctx = { $: () => dok.createElement('div'), st: { projekt: projekt() }, waehleSpur: (id) => gewaehlt.push(id), beiWahl: [], einzelSpur: () => 's1' };
    const h = produktionDockHost(ctx);
    assert.equal(h.schalter.stufenFokus, true);
    fokus.melde({ ziel: 'ins:i7' }, 'dock-stufe');
    h.wahl.setze('s1');
    await warte();
    assert.deepEqual(gewaehlt, ['s1']);
    assert.deepEqual(gesendet, [{ ziel: 'ins:i7' }, { spur_id: 's1' }]);
  } finally { globalThis.document = alt; }
});
