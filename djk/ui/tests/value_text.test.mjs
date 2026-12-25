// The printed value of a learned knob (ADR 048): GET /lernen `text` comes from ONE formatter (public/value_text.js) applied to the panel control of the knob. This test
// pins that the text is the string the housing shows: RAWLINE against rawline_knoepfe.js wertText, LOWLINE and TAKT against panel.js wertText (the readout of both
// housings), for a sample of positions per knob. The documented deviations are listed by name, not skipped silently.
import test from 'node:test';
import { SYNC_NAMEN, teilerName } from '../public/value_einheiten.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { READOUTS, wertAlsText } from '../public/value_text.js';
import { wertText as panelWertText, steuerungen, parameterVon } from '../public/panel.js';
import { RW_KNOEPFE, wertText as rwWertText, stufenZahl, stufenPos } from '../public/maschine/rawline_knoepfe.js';
import { wertText as rlWertText } from '../public/maschine/rawline_controls.js';
import { knopfText, steuerungenVon } from '../areas/learn/value_text.ts';
import { READOUT_ARTEN, ladePanel } from '../graphs.ts';

const DSP = new URL('../../instruments/modular_dsp/', import.meta.url);
const lies = (r) => JSON.parse(fs.readFileSync(new URL(r, DSP), 'utf8'));
const POSITIONEN = [0, 0.04, 0.1, 0.25, 0.37, 0.5, 0.73, 0.9, 1];

/** A graph folder with the shipped graph and panel of `name`s. */
function ordner(namen) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-wert-text-'));
  fs.mkdirSync(path.join(d, 'panels'));
  for (const n of namen) {
    fs.copyFileSync(new URL(`demos/${n}.json`, DSP), path.join(d, `${n}.json`));
    fs.copyFileSync(new URL(`paneele/${n}.json`, DSP), path.join(d, 'panels', `${n}.json`));
  }
  return d;
}

test('the readout kinds of the validator and of the formatter are the same list', () => {
  assert.deepEqual([...READOUT_ARTEN], [...READOUTS]);
});

test('RAWLINE: every knob prints what the page of the housing that shows it prints (VOICE: rawline_knoepfe.js, STACK and BANDS: rawline_controls.js), sync on and off', () => {
  const d = ordner(['rawline-stimme']);
  const panel = lies('paneele/rawline-stimme.json');
  const steuer = steuerungenVon(panel);
  const seite = new Map(panel.sections.flatMap((s) => s.controls.map((c) => [c.bind.param, s.page])));
  const abweichend = [];
  const syncAn = (an) => () => (an ? 1 : 0);
  let n = 0, nStack = 0, nSync = 0;
  for (const z of RW_KNOEPFE) {
    const nr = z[0], c = steuer.get(`k${nr}`);
    // k24 (pan) and the two step switches k25/k26 are shown by no knob field: the housing prints them elsewhere (the step grid)
    if (!c || nr === 24 || nr === 25 || nr === 26) continue;
    const voice = seite.get(`k${nr}`) === 'voice';
    const pos = stufenZahl(z) > 0 ? Array.from({ length: stufenZahl(z) }, (_, i) => stufenPos(i, stufenZahl(z))) : POSITIONEN;
    for (const sync of (nr === 38 || nr === 45 ? [false, true] : [false])) {
      for (const p of pos) {
        const soll = voice ? rwWertText(z, p) : rlWertText(nr, p, sync), ist = knopfText('rawline-stimme', String(nr), p, d, syncAn(sync));
        n++; if (!voice) nStack++; if (sync) nSync++;
        if (ist !== soll) abweichend.push(`${z[1]}@${p}: "${ist}" vs housing "${soll}"`);
      }
    }
  }
  assert.ok(n > 500 && nStack > 300 && nSync > 15, `${n} values compared, ${nStack} on STACK/BANDS, ${nSync} with sync on`);
  // The only deviation: the shapes of the two modulators on the STACK page. The panel labels of a select of more than 8 stages are cut to 6 characters (kurz_labels), the housing
  // shows the full name: "Duck s" for "Duck soft", "Chop4" for "Chop 4", "Chop4f" for "Chop 4 fall". The other seven shapes are the same.
  const kurz = new Map([['Duck soft', 'Duck s'], ['Chop 4', 'Chop4'], ['Chop 4 fall', 'Chop4f']]);
  const formen = /^mod[12]_shape@[0-9.]+: "([^"]+)" vs housing "([^"]+)"$/;
  const ok = (a) => formen.test(a) && kurz.get(formen.exec(a)[2]) === formen.exec(a)[1];
  assert.deepEqual(abweichend.filter((a) => !ok(a)), []);
  assert.equal(abweichend.length, 6, abweichend.join('; '));
});

test('RAWLINE: the LFO rate prints a division name while its sync switch is on, Hz otherwise or without the switch value', () => {
  const d = ordner(['rawline-stimme']);
  const an = () => 1, aus = () => 0;
  assert.equal(knopfText('rawline-stimme', '38', 0.5, d, an), rlWertText(38, 0.5, true));
  assert.match(knopfText('rawline-stimme', '38', 0.5, d, an), /^1\/|bar/);
  assert.equal(knopfText('rawline-stimme', '38', 0.5, d, aus), rlWertText(38, 0.5, false));
  assert.match(knopfText('rawline-stimme', '38', 0.5, d, aus), / Hz$/);
  assert.match(knopfText('rawline-stimme', '45', 0.5, d), / Hz$/, 'no neighbour value: Hz');
  assert.equal(knopfText('rawline-stimme', '45', 0.5, d, (p) => (p === 'k49' ? 1 : 0)), rlWertText(45, 0.5, true), 'Mod 2 asks its own switch k49');
  assert.match(knopfText('rawline-stimme', '45', 0.5, d, (p) => (p === 'k42' ? 1 : 0)), / Hz$/, 'the switch of Mod 1 does not turn Mod 2 into a division');
});

for (const [name, graph] of [['lowline-stimme', 'lowline-stimme'], ['takt-stimme', 'takt-stimme']]) {
  test(`${name}: every knob prints what the housing readout (panel.js wertText) prints`, () => {
    const d = ordner([graph]);
    const panel = lies(`paneele/${name}.json`);
    const regler = ladePanel(graph, d).regler;   // the ranges the housing reads from GET /graphen/panel
    let n = 0;
    for (const [param, c] of steuerungenVon(panel)) {
      const nr = param.slice(1);
      for (const p of POSITIONEN) {
        n++;
        assert.equal(knopfText(graph, nr, p, d), panelWertText(c, param, p, regler, null), `${name} ${c.id} ${param} @${p}`);
      }
    }
    assert.ok(n > 100, `${n} values compared`);
  });
}

test('wertAlsText without readout is the readout of the panel; with readout it prints the unit of the element', () => {
  const regler = { 1: { min: 0.001, max: 4, log: true }, 2: { min: 20, max: 20000, log: true }, 3: { min: -12, max: 12 }, 4: { min: 0, max: 1 } };
  const knob = (readout, steps) => ({ type: 'knob', bind: { param: 'k1' }, ...(readout ? { readout } : {}), ...(steps ? { steps } : {}) });
  assert.equal(wertAlsText(knob('time'), 'k1', 0, regler), '1.0 ms');
  assert.equal(wertAlsText(knob('time'), 'k1', 1, regler), '4.00 s');
  assert.equal(wertAlsText(knob('hz'), 'k2', 1, regler), '20.0 kHz');
  assert.equal(wertAlsText(knob('st'), 'k3', 1, regler), '+12 st');
  assert.equal(wertAlsText(knob('percent'), 'k4', 0.153, regler), '15 %');
  assert.equal(wertAlsText(knob(), 'k4', 0.5, regler), panelWertText(knob(), 'k4', 0.5, regler, null));
  assert.equal(wertAlsText(knob('percent'), 'k9', 0.5, regler), '50 %', 'no range: the percentage of travel');
});

test('knopfText: undefined without panel, control, range or value', () => {
  const d = ordner(['takt-stimme']);
  assert.equal(knopfText('takt-stimme', '1', undefined, d), undefined);
  assert.equal(knopfText('nope', '1', 0.5, d), undefined);
  assert.equal(knopfText('takt-stimme', '999', 0.5, d), undefined);
  assert.equal(knopfText('takt-stimme', 'x', 0.5, d), undefined);
  assert.equal(typeof knopfText('takt-stimme', '1', 0.5, d), 'string');
});

test('zuordnungsText: the text of an assignment of a channel knob and of a track knob, nothing for other targets or without a value', async () => {
  const { zuordnungsText } = await import('../areas/learn/value_text.ts');
  const d = ordner(['rawline-stimme']);
  const projekt = { spuren: [{ id: 's1', name: 'Lead', nr: 1, geraet: { art: 'intern', name: 'bk', graph: 'rawline-stimme' } }] };
  const ctx = { baukasten: { geladen: () => ({ 'erz/5': 'rawline-stimme' }) }, projekt: () => projekt };
  const nr = RW_KNOEPFE.find((z) => z[1] === 'decay')[0];
  const soll = rwWertText(RW_KNOEPFE.find((z) => z[0] === nr), 0.5);
  assert.equal(zuordnungsText(ctx, `erz/5/bk/${nr}`, 0.5, d), soll);
  assert.equal(zuordnungsText(ctx, `spur/1/bk/${nr}`, 0.5, d), soll);
  assert.match(soll, /ms$|s$/, 'a time prints as ms or s, not as 0..127');
  assert.equal(zuordnungsText(ctx, `erz/5/bk/${nr}`, undefined, d), undefined);
  assert.equal(zuordnungsText(ctx, 'deck/1/filter', 0.5, d), undefined);
  assert.equal(zuordnungsText(ctx, 'erz/6/bk/1', 0.5, d), undefined, 'no graph loaded on the channel');
});

test('a graph without panel file reads the automatic panel (what GET /graphen/panel serves); a tk-* graph sees a changed takt-stimme panel at once', () => {
  const d = ordner(['takt-stimme']);
  fs.copyFileSync(new URL('demos/fm-bass.json', DSP), path.join(d, 'fm-bass.json'));   // a graph of the user: no panels/fm-bass.json
  const t = knopfText('fm-bass', '1', 0.5, d);
  assert.equal(typeof t, 'string', 'the automatic panel gives a text');
  assert.notEqual(t, '', 'not empty');
  // tk-<cutid> without a panel of its own takes takt-stimme; rewriting that file must show without a restart (the cache key holds its mtime)
  fs.copyFileSync(path.join(d, 'takt-stimme.json'), path.join(d, 'tk-abc.json'));
  const vorher = knopfText('tk-abc', '9', 0.5, d);
  const datei = path.join(d, 'panels', 'takt-stimme.json');
  const panel = JSON.parse(fs.readFileSync(datei, 'utf8'));
  const c = panel.sections.flatMap((s) => s.controls).find((x) => x.bind?.param === 'k9');
  assert.ok(c, 'takt-stimme has knob 9'); c.format = 'percent'; delete c.unit;
  fs.writeFileSync(datei, JSON.stringify(panel));
  const spaeter = new Date(Date.now() + 5000); fs.utimesSync(datei, spaeter, spaeter);
  const nachher = knopfText('tk-abc', '9', 0.5, d);
  assert.notEqual(nachher, vorher, `${vorher} -> ${nachher}: the changed panel is read`);
});

test('zuordnungsText hands the path of the sync switch of the same device to the formatter', async () => {
  const { zuordnungsText } = await import('../areas/learn/value_text.ts');
  const d = ordner(['rawline-stimme']);
  const projekt = { spuren: [{ id: 's1', name: 'Lead', nr: 1, geraet: { art: 'intern', name: 'bk', graph: 'rawline-stimme' } }] };
  const ctx = { baukasten: { geladen: () => ({ 'erz/5': 'rawline-stimme' }) }, projekt: () => projekt };
  const gefragt = [];
  const an = (p) => { gefragt.push(p); return 1; };
  assert.equal(zuordnungsText(ctx, 'erz/5/bk/38', 0.5, d, an), rlWertText(38, 0.5, true));
  assert.deepEqual(gefragt, ['erz/5/bk/42']);
  assert.match(zuordnungsText(ctx, 'erz/5/bk/38', 0.5, d), / Hz$/, 'no neighbour value: Hz');
});

test('the sync division of an LFO rate knob changes where the graph changes it: eight equal zones', () => {
  for (const [pos, name] of [[0, '1/32'], [0.1, '1/32'], [0.13, '1/16'], [0.23, '1/16'], [3 / 7, '1/4'], [0.64, '1 bar'], [0.78, '2 bars'], [0.9, '4 bars'], [1, '4 bars']]) {
    assert.equal(teilerName(pos), name, `position ${pos}`);
  }
  for (let i = 0; i <= 1000; i++) assert.equal(teilerName(i / 1000), SYNC_NAMEN[Math.min(7, Math.floor((i / 1000) * 8))], `position ${i / 1000}`);
});
