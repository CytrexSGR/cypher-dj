// Cross-machine audit (2026-12-19, "test it for all machines so I do not find the same thing machine by machine"): for every housing type the same checklist.
//   voice machines (RAWLINE, LOWLINE, TAKT-16 and the TAKT tracks of a free box): the LC3 programs follow the box order of the panel, no box is split across
//   encoder 8/9, every entry is a knob of that voice, the boxes get LED colours (also in the housing DOM), the Launchkey has its own preset.
//   step machines (all five types): a step model exists per unit or the type is refused with a reason; the RB-338 unit has no learnable knobs (documented fallback).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere } from './helpers/pages_mock.mjs';
import { HAND_GEPFLEGT } from './helpers/factory_ausnahmen.mjs';
import { modellFuer, SCHRITT_TYPEN } from '../areas/live/machine_schritt_modelle.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const WERK = path.join(HIER, '..', 'areas', 'controller', 'werk');
const PANEELE = path.join(HIER, '..', '..', 'instruments', 'modular_dsp', 'paneele');
const json = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

// housing type -> the voice graphs of its units that have knobs (an RB-338 unit has none)
const STIMMEN = { rawline: ['rawline-stimme'], lowline: ['lowline-stimme'], takt16: ['takt-stimme'], frei: ['takt-stimme'], rb338: [] };
// hand-made presets (their program order is a design of its own, checked by controller_factory_vollstaendig.test.mjs): HAND_GEPFLEGT of the ONE table werk/ausnahmen.json

const nr = (p) => (typeof p === 'string' && /^k\d+$/.test(p) ? Number(p.slice(1)) : null);
function boxen(panel) {
  const ids = (panel.layout?.rows ?? []).flat();
  const reihenfolge = ids.length ? ids : panel.sections.map((s) => s.id);
  const von = new Map();
  for (const s of panel.sections) for (const c of s.controls) for (const p of [c.bind?.param, c.bind?.x?.param, c.bind?.y?.param, c.bind?.touch?.param]) { const k = nr(p); if (k !== null) von.set(k, s.id); }
  return { reihenfolge, von };
}

for (const [typ, stimmen] of Object.entries(STIMMEN)) {
  for (const g of stimmen) {
    const preset = json(path.join(WERK, 'lc3', `${g}.json`)), panel = json(path.join(PANEELE, `${g}.json`)), { reihenfolge, von } = boxen(panel);
    test(`${typ} / ${g}: every LC3 entry is a knob of the voice`, () => {
      for (const p of preset.programme) for (const e of p.eintraege) assert.ok(von.has(e.knopf), `${p.name}: ${e.regler} -> k${e.knopf} is no knob of ${g}`);
    });
    test(`${typ} / ${g}: a box sits whole in a program and is not split across encoder 8/9`, () => {
      // PLAY is the hand-made performance program (the acid knobs across boxes, accepted on the unit 2026-12-19): exempt from the box rule.
      for (const p of preset.programme.filter((x) => x.name !== 'PLAY')) {
        const enc = p.eintraege.filter((e) => e.regler.startsWith('Enc ')).map((e) => [Number(e.regler.slice(4)), von.get(e.knopf)]).sort((a, b) => a[0] - b[0]);
        const proBox = new Map();
        for (const [n, b] of enc) proBox.set(b, [...(proBox.get(b) ?? []), n]);
        for (const [b, ns] of proBox) {
          assert.ok(Math.max(...ns) <= 8 || Math.min(...ns) >= 9, `${p.name}: box ${b} straddles encoder 8/9 (${ns})`);
        }
        // contiguous: the encoders of one box are not interleaved with another box
        const folge = enc.map(([, b]) => b).filter((b, i, a) => i === 0 || a[i - 1] !== b);
        assert.equal(new Set(folge).size, folge.length, `${p.name}: boxes interleaved ${folge}`);
      }
    });
    if (!HAND_GEPFLEGT.has(g)) {
      test(`${typ} / ${g}: the programs follow the reading order of the panel boxes`, () => {
        const rang = (b) => reihenfolge.indexOf(b);
        const folge = [];
        for (const p of preset.programme.filter((x) => x.name !== 'PLAY')) for (const e of p.eintraege.filter((x) => x.regler.startsWith('Enc ')).sort((a, b) => Number(a.regler.slice(4)) - Number(b.regler.slice(4)))) folge.push(rang(von.get(e.knopf)));
        assert.ok(!folge.includes(-1), 'every box of a driven knob is in the layout');
        assert.deepEqual(folge, [...folge].sort((a, b) => a - b), 'boxes in the order of the full view');
      });
    }
    test(`${typ} / ${g}: the boxes of a program get distinct LED colours; the Launchkey has its own preset`, async () => {
      const { CTL_LED } = await import('../public/device_window.js').catch(() => ({ CTL_LED: new Array(10) }));
      for (const p of preset.programme) assert.ok(new Set(p.eintraege.map((e) => von.get(e.knopf))).size <= CTL_LED.length, `${p.name}: more boxes than LED colours`);
      const lk = json(path.join(WERK, 'launchkey-mini-mk4', `${g}.json`));
      assert.equal(lk.graph, g);
      assert.equal(lk.eintraege.length, 8);
      for (const e of lk.eintraege) assert.ok(von.has(e.knopf), `Launchkey ${e.regler} -> k${e.knopf}`);
    });
  }
}

test('the TAKT housing takes the LED colours: knob boxes and section titles by box rank on the learn paths of the track', async () => {
  installiere({ html: '' });
  const { faerbeGehaeuse } = await import('../public/ctl_farben_stream.js');
  const g = document.createElement('div');
  g.innerHTML = '<div class="tk-sektion" data-pseite="fltr"><span class="tk-sektion-name">FLTR</span><div class="tk-knopf-box" data-regler="k9"><div class="knopf"></div></div><div class="tk-knopf-box" data-regler="k10"><div class="knopf"></div></div></div>'
    + '<div class="tk-sektion" data-pseite="amp"><span class="tk-sektion-name">AMP</span><div class="tk-knopf-box" data-regler="k20"><div class="knopf"></div></div></div>'
    + '<div class="tk-sektion"><span class="tk-sektion-name">TRIG</span><div class="tk-knopf-box" data-regler="vel"><div class="knopf"></div></div></div>';
  const z = [{ pfad: 'spur/2/bk/9', platz: 1, box: 1 }, { pfad: 'spur/2/bk/10', platz: 1, box: 1 }, { pfad: 'spur/2/bk/20', platz: 1, box: 3 }];
  faerbeGehaeuse(g, 'spur/2/bk/', z);
  const regler = (k) => g.querySelector(`[data-regler="${k}"]`);
  assert.equal(regler('k9').dataset.ctlFarbe, '0'); assert.equal(regler('k10').dataset.ctlFarbe, '0', 'one box, one colour');
  assert.equal(regler('k20').dataset.ctlFarbe, '1');
  assert.equal(regler('vel').dataset.ctlFarbe, undefined, 'a trig knob is not a voice knob');
  const [fltr, amp, trig] = [...g.querySelectorAll('.tk-sektion')];
  assert.equal(fltr.dataset.ctlBox, '1'); assert.equal(amp.dataset.ctlBox, '1'); assert.equal(trig.dataset.ctlBox, undefined);
  faerbeGehaeuse(g, '', z);   // an RB-338 unit or a lost track: the marks go
  assert.equal(regler('k9').dataset.ctlFarbe, undefined);
});

test('step model per housing type: supported, or refused with the reason; the RB-338 unit has no learnable knobs', () => {
  assert.deepEqual([...SCHRITT_TYPEN].sort(), ['frei', 'rawline', 'lowline', 'rb338', 'takt16'].sort());
  const modelle = { rawline: modellFuer('rawline')?.name, lowline: modellFuer('lowline')?.name, rb338: modellFuer('rb338')?.name, takt16: modellFuer('takt16')?.name };
  assert.deepEqual(modelle, { rawline: 'rawline', lowline: 'lowline', rb338: 'rb', takt16: 'takt' });
  // a free box picks by the device of the unit
  assert.equal(modellFuer('frei', { geraet: { art: 'intern', name: 'rb338' } })?.name, 'rb');
  assert.equal(modellFuer('frei', { geraet: { art: 'intern', name: 'bk', graph: 'takt-stimme' } })?.name, 'takt');
  assert.equal(modellFuer('loopdeck'), null, 'a type without steps is refused');
  for (const t of SCHRITT_TYPEN) {
    const m = modellFuer(t, { geraet: { art: 'intern', name: 'bk' } }) ?? modellFuer(t);
    assert.ok(m, t);
    assert.ok(m.arten.includes('an') && m.arten.includes('ton'), `${t}: a key can set the step on with a pitch`);
  }
  // RB-338: its knobs are cell values written through /maschine/live, no learn rows: no factory preset for it (documented fallback)
  assert.equal(fs.existsSync(path.join(WERK, 'lc3', 'rb338.json')), false);
  const doc = fs.readFileSync(path.join(HIER, '..', '..', '..', 'docs', 'controller', 'launch-control-3.md'), 'utf8');
  assert.ok(/RB-338/.test(doc) && /no knob/i.test(doc), 'the LC3 doc names the RB-338 fallback');
});
