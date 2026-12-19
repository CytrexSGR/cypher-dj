// ADR 048, the open item of ADR 047 "Where the colour shows": the REAL housings of RAWLINE, LOWLINE and TAKT, opened with NO controller and no GET /lernen, carry the fixed family
// colour on every knob box (data-ctl-farbe) and on the title of its section. The panel answers like GET /graphen/panel (real panel files, real `farben` of areas/learn/box_farbe.ts).
// This is the test that the painter is reached AFTER the knob boxes exist: the colours may arrive before them (a fetch that answers first, a cached panel on the second open).
// Nothing here calls faerbeGehaeuse by hand. Elements are compared with `a === b`, never with assert.equal.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installiere, attrappe } from './helpers/pages_mock.mjs';
import { ladePanel } from '../graphs.ts';
import { panelFarben } from '../areas/learn/box_farbe.ts';

const DSP = new URL('../../instruments/modular_dsp/', import.meta.url);
const warte = async () => { for (let i = 0; i < 30; i++) await new Promise((ok) => setImmediate(ok)); };
const kanalStand = (extra = {}) => ({ fader_db: -6, pan: 0, mute: false, delay: -200, delay_frei: true, ...extra });
let ordner, grund, LL, RW, TG, TK, baueTaktGehaeuse, neuerSchreiber;
let name = '';   // the panel the fake server answers for (set per housing: the stand-in drops the query string)

test.before(async () => {
  ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-grund-gehaeuse-'));
  fs.mkdirSync(path.join(ordner, 'panels'));
  for (const n of ['rawline-stimme', 'lowline-stimme', 'takt-stimme']) {
    fs.copyFileSync(new URL(`demos/${n}.json`, DSP), path.join(ordner, `${n}.json`));
    fs.copyFileSync(new URL(`paneele/${n}.json`, DSP), path.join(ordner, 'panels', `${n}.json`));
  }
  installiere({ html: '', antworten: {
    'GET /graphen/panel': () => { const r = ladePanel(name, ordner); return { j: { ...r, farben: panelFarben(name, ordner) } }; },
    'POST /maschine/kanal': () => ({ j: { ok: true } }), 'POST /maschine/live': () => ({ j: { ok: true } }), 'POST /maschine/zelle': () => ({ j: { ok: true } }),
    'GET /bestand': { j: [] }, 'GET /loops': { j: [] }, 'GET /maschine/boxen': { j: { boxen: [] } },
  } });
  await import('../public/ctl_farben_stream.js');   // the page loads it: it registers the painter of a housing
  grund = await import('../public/ctl_grundfarbe.js');
  LL = await import('../public/maschine/lowline_gehaeuse.js');
  RW = await import('../public/maschine/rawline_gehaeuse.js');
  ({ baueTaktGehaeuse } = await import('../public/maschine/bar_gehaeuse.js'));
  TK = await import('../public/maschine/bar.js');
  ({ neuerSchreiber } = await import('../public/maschine/write.js'));
});
test.after(() => fs.rmSync(ordner, { recursive: true, force: true }));

function kontext(typ, graph) {
  const proj = { spuren: [{ id: 's1', nr: 1, ausgang: { art: 'gruppe', id: 'g1' }, mzellen: Array(16).fill(null), geraet: { art: 'intern', name: 'bk', graph } }] };
  const stand = { gruppe_id: 'g1', typ, raster: 'takt', swing: 50, perform: false, lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: 0 },
    spuren: [{ spur_id: 's1', name: 'M1.1', zellen: [], werte: {} }], kanal: { 1: kanalStand(), master: kanalStand({ delay_fb: 0.4 }) } };
  const seite = { gewaehlt: null, spur: 1 };
  const schreiber = neuerSchreiber({ melde: () => {}, nachher: async () => {} });
  const ctx = { platz: 1, typ, projekt: () => proj, stand: () => stand, editMuster: () => 1, spur: () => 1, seite, beiAenderung: () => {}, sende: schreiber.sende,
    melde: () => {}, beat: () => 0, bpm: () => 124, fokus: () => {}, live: () => {} };
  return ctx;
}

/** Counts the knob boxes of a housing that carry a panel colour, and the knob boxes the server has a colour for. */
function zaehle(wurzel, farben) {
  const boxen = wurzel.querySelectorAll('.rw-knopf-box[data-regler], .rl-regler[data-regler], .ll-knopf-box[data-regler], .tk-knopf-box[data-regler]').filter((b) => /^k\d+$/.test(b.dataset.regler));   // the boxes the painter paints (the TAKT dial inside a box carries data-regler too)
  const mitFarbe = boxen.filter((b) => farben[b.dataset.regler.slice(1)]);
  const gemalt = mitFarbe.filter((b) => b.dataset.ctlFarbe !== undefined);
  return { boxen: boxen.length, soll: mitFarbe.length, gemalt: gemalt.length, ungemalt: mitFarbe.filter((b) => b.dataset.ctlFarbe === undefined).map((b) => b.dataset.regler) };
}

async function oeffne(art, zweites) {
  const farben = panelFarben(name, ordner);
  const quelle = new attrappe.body.constructor('div');
  attrappe.body.append(quelle);   // in the document, as the page has it
  let haus;
  if (art === 'rawline') haus = RW.baueRawlineGehaeuse(quelle, kontext('rawline', 'rawline-stimme'));
  else if (art === 'lowline') haus = LL.baueLowlineGehaeuse(quelle, kontext('lowline', 'lowline-stimme'));
  else {
    const ctx = kontext('frei', 'takt-stimme');
    haus = baueTaktGehaeuse(quelle, ctx);
  }
  haus.zeichne();
  await warte();
  haus.zeichne();
  await warte();
  return { haus, quelle, farben, zu: () => { haus.schliesse(); quelle.remove(); } };
}

for (const [art, panel] of [['rawline', 'rawline-stimme'], ['lowline', 'lowline-stimme'], ['takt', 'takt-stimme']]) {
  test(`${art}: opened without a controller, every knob box with a family colour is painted (first open, and again with the panel cached)`, async () => {
    name = panel;
    grund.vergissGrundfarben();
    if (art === 'lowline') LL.vergissPanel();
    if (art === 'takt') TK.vergissPanel();
    for (const runde of ['first open', 'second open (cached panel)']) {
      const o = await oeffne(art);
      const z = zaehle(o.quelle, o.farben);
      assert.ok(z.soll >= 20, `${runde}: ${z.soll} knob boxes with a colour of ${z.boxen}`);
      assert.deepEqual(z.ungemalt, [], `${runde}: painted ${z.gemalt} of ${z.soll}`);
      const titel = o.quelle.querySelectorAll('[data-ctl-box]');
      assert.ok(titel.length >= 3, `${runde}: the section titles carry the colour (${titel.length})`);
      o.zu();
    }
  });
}
