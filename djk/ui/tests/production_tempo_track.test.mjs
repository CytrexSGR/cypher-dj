// PRODUCTION: the tempo lane above the ruler (tempo_track.js pure helpers, tempo_track_operation.js DOM), tested with the DOM stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KARTEN_TEXT } from './support/tempo_texte.mjs';
import { installiere, El } from './helpers/pages_mock.mjs';
import { tempoLabel, tempoMarken, tempoLeisteZustand, tempoZugBefehle, tempoEditorBefehle, tempoNeuBefehle, tempoLoeschBefehle, tempoZielBeat,
  tempoZugErkannt, TEMPO_AUS_TEXT, TEMPO_AN_AKTION } from '../public/production/tempo_track.js';
import { bindeTempoSpur } from '../public/production/tempo_track_operation.js';

const KARTE = [{ beat: 16, bpm: 140 }, { beat: 32, bpm: 100, rampe_beats: 8 }];
const projekt = (karte = KARTE, extra = {}) => ({ tempo_bpm: 120, taktart: [4, 4], rev: 1, spuren: [], ...(karte ? { tempo_karte: karte } : {}), ...extra });

test('labels: a step is the number, a ramp is "-> bpm / beats"', () => {
  assert.equal(tempoLabel({ beat: 16, bpm: 140 }), '140');
  assert.equal(tempoLabel({ beat: 16, bpm: 140, rampe_beats: 1 }), '140');
  assert.equal(tempoLabel({ beat: 32, bpm: 100, rampe_beats: 32 }), '→ 100 / 32');
  assert.equal(tempoLabel({ beat: 32, bpm: 123.456, rampe_beats: 2.5 }), '→ 123.46 / 2.5');
});

test('geometry: entry x from the view, ramp bar width, base tempo at beat 0, culling', () => {
  const m = tempoMarken(projekt(), { beat0: 0, pxProBeat: 10 }, 800);
  assert.deepEqual(m.eintraege.map((e) => [e.beat, e.x, e.breite, e.label, e.sichtbar]), [[16, 160, 0, '140', true], [32, 320, 80, '→ 100 / 8', true]]);
  assert.deepEqual([m.basis.beat, m.basis.x, m.basis.label], [0, 0, '120'], 'the base tempo shows left of the first entry');
  const z = tempoMarken(projekt(), { beat0: 20, pxProBeat: 20 }, 800);
  assert.equal(z.eintraege[0].x, -80);
  assert.equal(z.eintraege[0].sichtbar, true, 'the label of an entry that reaches into the view stays');
  assert.equal(tempoMarken(projekt(), { beat0: 0, pxProBeat: 40 }, 800).eintraege[1].sichtbar, false, 'beat 32 is right of an 800 px view at 40 px per beat');
  assert.equal(tempoMarken(projekt([{ beat: 0, bpm: 90 }]), { beat0: 0, pxProBeat: 10 }, 800).basis, null, 'an entry on beat 0 is the base');
  assert.equal(tempoMarken(projekt(null), { beat0: 0, pxProBeat: 10 }, 800).eintraege.length, 0);
  assert.equal(tempoMarken(projekt(KARTE, { live: true }), { beat0: 0, pxProBeat: 10 }, 800).eintraege.length, 0, 'the live container has no map');
  const e = tempoMarken(projekt(), { beat0: 0, pxProBeat: 10 }, 800, { beat: 16, ziel: 24 });
  assert.equal(e.eintraege[0].x, 240, 'a dragged entry shows at its target');
});

test('snapping: the drag target is rounded to the grid, never before beat 0; the threshold is 4 px', () => {
  assert.equal(tempoZielBeat(16, 25, 10, 1), 19);
  assert.equal(tempoZielBeat(16, 24, 10, 1), 18);
  assert.equal(tempoZielBeat(16, 24, 10, 4), 20);
  assert.equal(tempoZielBeat(16, -400, 10, 1), 0);
  assert.equal(tempoZielBeat(16, 7, 10, 0), 16.7);
  assert.equal(tempoZugErkannt(3), false); assert.equal(tempoZugErkannt(-4), true);
});

test('drag commands: one tempo_punkt_weg + tempo_punkt pair that keeps bpm and ramp; refusals are said first', () => {
  const p = projekt();
  assert.deepEqual(tempoZugBefehle(p, 16, 18).befehle, [{ befehl: 'tempo_punkt_weg', beat: 16 }, { befehl: 'tempo_punkt', beat: 18, bpm: 140 }]);
  assert.deepEqual(tempoZugBefehle(p, 32, 40).befehle, [{ befehl: 'tempo_punkt_weg', beat: 32 }, { befehl: 'tempo_punkt', beat: 40, bpm: 100, rampe_beats: 8 }]);
  assert.deepEqual(tempoZugBefehle(p, 16, 16).befehle, [], 'no move, no command');
  assert.match(tempoZugBefehle(p, 16, 32).fehler, /already a tempo entry on beat 32/);
  assert.match(tempoZugBefehle(p, 16, 33).fehler, /ramp at beat 32 ends on beat 40/, 'the entry at 33 would sit inside the ramp of 32');
  assert.match(tempoZugBefehle(projekt([{ beat: 16, bpm: 140, rampe_beats: 8 }, { beat: 40, bpm: 100 }]), 16, 36).fehler, /ends on beat 44, after the entry at beat 40/);
  assert.match(tempoZugBefehle(p, 99, 100).fehler, /gone/);
});

test('editor values: bpm and ramp as typed, empty ramp = step, bad input refused with a text', () => {
  const p = projekt();
  assert.deepEqual(tempoEditorBefehle(p, 16, '150', '').befehle, [{ befehl: 'tempo_punkt', beat: 16, bpm: 150 }]);
  assert.deepEqual(tempoEditorBefehle(p, 16, '150', '4').befehle, [{ befehl: 'tempo_punkt', beat: 16, bpm: 150, rampe_beats: 4 }]);
  assert.deepEqual(tempoEditorBefehle(p, 32, '100', '').befehle, [{ befehl: 'tempo_punkt', beat: 32, bpm: 100 }], 'an emptied ramp field makes the ramp a step');
  assert.deepEqual(tempoEditorBefehle(p, 32, '100', '8').befehle, [], 'unchanged values send nothing');
  assert.deepEqual(tempoEditorBefehle(p, 16, '132,5', '4,0').befehle, [{ befehl: 'tempo_punkt', beat: 16, bpm: 132.5, rampe_beats: 4 }], 'a decimal comma works too');
  assert.match(tempoEditorBefehle(p, 16, '59', '').fehler, /bpm: number 60..200/);
  assert.match(tempoEditorBefehle(p, 16, 'abc', '').fehler, /bpm/);
  assert.match(tempoEditorBefehle(p, 16, '140', '0.5').fehler, /ramp/);
  assert.match(tempoEditorBefehle(p, 16, '140', '1e3').fehler, /ramp/);
  assert.match(tempoEditorBefehle(p, 16, '140', '17').fehler, /ends on beat 33, after the entry at beat 32/);
});

test('new entry and delete: the tempo that plays there, taken beats refused, a running ramp refused', () => {
  const p = projekt();
  assert.deepEqual(tempoNeuBefehle(p, 8).befehle, [{ befehl: 'tempo_punkt', beat: 8, bpm: 120 }]);
  assert.deepEqual(tempoNeuBefehle(p, 24).befehle, [{ befehl: 'tempo_punkt', beat: 24, bpm: 140 }]);
  assert.deepEqual(tempoNeuBefehle(projekt(null), 8).befehle, [{ befehl: 'tempo_punkt', beat: 8, bpm: 120 }]);
  assert.match(tempoNeuBefehle(p, 16).fehler, /already a tempo entry/);
  assert.match(tempoNeuBefehle(p, 36).fehler, /ends on beat 40/);
  assert.match(tempoNeuBefehle(projekt(null, { live: true }), 8).fehler, /live container/);
  assert.deepEqual(tempoLoeschBefehle(16).befehle, [{ befehl: 'tempo_punkt_weg', beat: 16 }]);
});

test('state text: the map, no map, and off when the hand took the tempo', () => {
  assert.equal(tempoLeisteZustand(projekt(), undefined).text, 'Tempo map: 2 entries');
  assert.equal(tempoLeisteZustand(projekt([{ beat: 4, bpm: 90 }]), {}).text, 'Tempo map: 1 entry');
  assert.equal(tempoLeisteZustand(projekt(null), null).text, 'No tempo map: 120 BPM everywhere');
  assert.deepEqual(tempoLeisteZustand(projekt(), { tempo_karte: 'an' }).aus, false);
  for (const z of ['uebersteuert', 'aus']) assert.deepEqual(tempoLeisteZustand(projekt(), { tempo_karte: z }), { aus: true, text: TEMPO_AUS_TEXT, titel: TEMPO_AUS_TEXT });
  assert.equal(TEMPO_AUS_TEXT, 'Map off (the hand took the tempo)');
});

function baue(p = projekt(), { antwort = true, arr, hole = { status: 200, j: {} } } = {}) {
  installiere();
  const leiste = new El('div');
  const z = { aend: [], melde: [], http: [] };
  const ctx = {
    st: { projekt: p, slug: 'p', ansicht: { beat0: 0, pxProBeat: 10 }, raster: 'beat', start: 0, sichtbar: true, arr },
    $: (n) => ({ 'tempo-leiste': leiste })[n],
    melde: (t, f) => z.melde.push([t, f]),
    aendere: async (label, befehle) => { z.aend.push({ label, befehle }); return antwort; },
    holeJson: async (weg, k) => { z.http.push([weg, k]); return hole; },
    antwortText: () => 'x', breite: () => 800, beimBild: [], beimProjekt: [],
  };
  bindeTempoSpur(ctx);
  const bild = () => { for (const f of ctx.beimBild) f(0); };
  bild();
  const punkte = () => leiste.querySelectorAll('[data-p="tempo-punkt"]');
  const punkt = (beat) => punkte().find((f) => f.dataset.beat === String(beat));
  return { ctx, leiste, z, bild, punkte, punkt };
}
const ev = (extra = {}) => ({ button: 0, pointerId: 1, clientX: 0, ...extra });

test('lane: one button per entry at its pixel, label as text, a bar behind the ramp, the base tempo, status text', () => {
  const b = baue();
  assert.equal(b.leiste.getAttribute('role'), 'group');
  assert.deepEqual(b.punkte().map((f) => [f.textContent, f.style.left]), [['140', '160px'], ['→ 100 / 8', '320px']]);
  assert.equal(b.leiste.querySelectorAll('[data-p="tempo-rampe"]').length, 1);
  assert.equal(b.leiste.querySelector('[data-p="tempo-rampe"]').style.width, '80px');
  assert.equal(b.leiste.querySelector('[data-p="tempo-basis"]').textContent, '120');
  assert.equal(b.leiste.querySelector('[data-p="tempo-an"]').hidden, true);
  b.ctx.st.ansicht = { beat0: 8, pxProBeat: 20 };
  b.bild();
  assert.equal(b.punkt(16).style.left, '160px', '(16 - 8) * 20');
  b.ctx.st.projekt = projekt(null);
  b.bild();
  assert.equal(b.punkte().length, 0);
  assert.equal(b.leiste.querySelector('[data-p="tempo-status"]').textContent, 'No tempo map: 120 BPM everywhere');
});

test('drag: display only until release, then ONE call with the pair', async () => {
  const b = baue();
  const f = b.punkt(16);
  f.dispatch('pointerdown', ev({ clientX: 100 }));
  f.dispatch('pointermove', ev({ clientX: 103 }));
  f.dispatch('pointerup', ev({ clientX: 103 }));
  assert.equal(b.z.aend.length, 0, 'under 4 px it is no drag');
  f.dispatch('pointerdown', ev({ clientX: 100 }));
  f.dispatch('pointermove', ev({ clientX: 124 }));
  assert.equal(b.z.aend.length, 0);
  b.bild();
  assert.equal(b.punkt(16).style.left, '180px', 'the display follows the snapped beat 18.4 -> 18');
  f.dispatch('pointerup', ev({ clientX: 124 }));
  assert.deepEqual(b.z.aend.map((a) => a.befehle), [[{ befehl: 'tempo_punkt_weg', beat: 16 }, { befehl: 'tempo_punkt', beat: 18, bpm: 140 }]]);
});

test('drag onto a taken beat is refused on the page with a text, nothing is sent', () => {
  const b = baue();
  const f = b.punkt(16);
  f.dispatch('pointerdown', ev({ clientX: 100 }));
  f.dispatch('pointermove', ev({ clientX: 260 }));   // +16 beats = beat 32
  f.dispatch('pointerup', ev({ clientX: 260 }));
  assert.equal(b.z.aend.length, 0);
  assert.match(b.z.melde[0][0], /already a tempo entry on beat 32/);
  assert.equal(b.z.melde[0][1], true);
});

test('double click on an entry opens the editor with bpm and ramp; Enter sends, Escape leaves', () => {
  const b = baue();
  b.punkt(32).dispatch('dblclick');
  const bpm = b.leiste.querySelector('[data-p="tempo-feld-bpm"]'), rampe = b.leiste.querySelector('[data-p="tempo-feld-rampe"]');
  assert.equal(bpm.value, '100'); assert.equal(rampe.value, '8');
  assert.equal(b.punkt(32).hidden, true);
  bpm.value = '110'; rampe.value = '16';
  bpm.dispatch('keydown', { key: 'Enter' });
  assert.deepEqual(b.z.aend.map((a) => a.befehle), [[{ befehl: 'tempo_punkt', beat: 32, bpm: 110, rampe_beats: 16 }]]);
  assert.equal(b.leiste.querySelector('[data-p="tempo-feld-bpm"]'), null, 'the editor is closed');
  b.punkt(16).dispatch('dblclick');
  const f2 = b.leiste.querySelector('[data-p="tempo-feld-bpm"]');
  f2.value = '150';
  f2.dispatch('keydown', { key: 'Escape' });
  assert.equal(b.z.aend.length, 1, 'Escape sends nothing');
  assert.equal(b.leiste.querySelector('[data-p="tempo-feld-bpm"]'), null);
});

test('editor: a bad value keeps the editor open and says why', () => {
  const b = baue();
  b.punkt(16).dispatch('dblclick');
  const bpm = b.leiste.querySelector('[data-p="tempo-feld-bpm"]');
  bpm.value = '500';
  bpm.dispatch('keydown', { key: 'Enter' });
  assert.equal(b.z.aend.length, 0);
  assert.match(b.z.melde[0][0], /bpm: number 60..200/);
  assert.ok(b.leiste.querySelector('[data-p="tempo-feld-bpm"]'), 'the typed text is not lost');
});

test('double click on the empty lane adds an entry at the snapped beat with the tempo there; on an entry it does not', () => {
  const b = baue();
  b.leiste.dispatch('dblclick', { target: b.leiste, offsetX: 83 });   // 8.3 beats -> beat 8
  assert.deepEqual(b.z.aend.map((a) => a.befehle), [[{ befehl: 'tempo_punkt', beat: 8, bpm: 120 }]]);
  b.leiste.dispatch('dblclick', { target: b.punkt(16), offsetX: 160 });
  assert.equal(b.z.aend.length, 1);
});

test('Delete on a focused entry removes it; Space does not click it', () => {
  const b = baue();
  b.punkt(16).dispatch('keydown', { key: 'Delete' });
  assert.deepEqual(b.z.aend.map((a) => a.befehle), [[{ befehl: 'tempo_punkt_weg', beat: 16 }]]);
  let verhindert = false;
  b.punkt(32).dispatch('keydown', { key: ' ', preventDefault: () => { verhindert = true; } });
  assert.equal(verhindert, true);
});

test('off state: greyed, the text, the button sends proj_transport tempo_karte_an, no editing', () => {
  const b = baue(projekt(), { arr: { tempo_karte: 'uebersteuert' } });
  assert.equal(b.leiste.klassen.has('aus'), true);
  const st = b.leiste.querySelector('[data-p="tempo-status"]');
  assert.equal(st.textContent, TEMPO_AUS_TEXT); assert.equal(st.hidden, false);
  const an = b.leiste.querySelector('[data-p="tempo-an"]');
  assert.equal(an.hidden, false);
  an.dispatch('click');
  assert.deepEqual(b.z.http, [['/proj/transport', { aktion: TEMPO_AN_AKTION }]]);
  assert.equal(TEMPO_AN_AKTION, 'tempo_karte_an');
  b.punkt(16).dispatch('dblclick');
  assert.equal(b.leiste.querySelector('[data-p="tempo-feld-bpm"]'), null, 'no editor while the map is off');
  b.punkt(16).dispatch('keydown', { key: 'Delete' });
  b.leiste.dispatch('dblclick', { target: b.leiste, offsetX: 83 });
  assert.equal(b.z.aend.length, 0);
  b.ctx.st.arr = { tempo_karte: 'an' };
  b.bild();
  assert.equal(b.leiste.klassen.has('aus'), false);
  assert.equal(b.leiste.querySelector('[data-p="tempo-an"]').hidden, true);
});

test('the switch-on button says so when the server answers 200 with ok:false (the core refused)', async () => {
  const b = baue(projekt(), { arr: { tempo_karte: 'aus' }, hole: { status: 200, j: { ok: false, quittung: { status: 6, grund: 'ausserhalb_bereich' } } } });
  b.leiste.querySelector('[data-p="tempo-an"]').dispatch('click');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(b.z.melde.length, 1);
  assert.equal(b.z.melde[0][1], true);
  assert.match(b.z.melde[0][0], /could not be switched on/);
  const gut = baue(projekt(), { arr: { tempo_karte: 'aus' }, hole: { status: 200, j: { ok: true, quittung: { status: 2, grund: '' } } } });
  gut.leiste.querySelector('[data-p="tempo-an"]').dispatch('click');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(gut.z.melde.length, 0);
});

test('off state layout (wave 29 T2): entries live in a clipped area, status and button in a strip beside it that nothing scrolls under', () => {
  const b = baue(projekt(), { arr: { tempo_karte: 'uebersteuert' } });
  const flaeche = b.leiste.querySelector('[data-p="tempo-flaeche"]'), streifen = b.leiste.querySelector('[data-p="tempo-streifen"]');
  assert.ok(flaeche && streifen, 'the lane has an entry area and a strip');
  assert.equal(flaeche.parent, b.leiste); assert.equal(streifen.parent, b.leiste);
  for (const f of b.punkte()) assert.equal(flaeche.contains(f), true, 'every entry is in the clipped area');
  for (const f of ['tempo-rampe', 'tempo-basis']) for (const e of b.leiste.querySelectorAll(`[data-p="${f}"]`)) assert.equal(flaeche.contains(e), true, f);
  for (const f of ['tempo-status', 'tempo-an']) assert.equal(streifen.contains(b.leiste.querySelector(`[data-p="${f}"]`)), true, `${f} is in the strip`);
  assert.equal(flaeche.contains(streifen), false);
  const frei = baue(projekt(), { arr: { tempo_karte: 'an' } });
  assert.equal(frei.leiste.querySelector('[data-p="tempo-streifen"]').hidden, true, 'no strip while the map plays and has entries: the whole lane is for entries');
  const css = readFileSync(new URL('../public/production/production.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.p-tempo-leiste\.aus\s*\{[^}]*opacity/);
  assert.match(css, /\.p-tempo-leiste\.aus \.p-tempo-punkt[^{]*\{[^}]*opacity/);
  assert.match(css, /\.p-tempo-leiste\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto/, 'entry area and strip are two columns, not layers');
  assert.match(css, /\.p-tempo-flaeche\s*\{[^}]*position:\s*relative;[^}]*overflow:\s*hidden/, 'the entry area clips what scrolls out of it');
  assert.doesNotMatch(/\.p-tempo-(status|an)\s*\{[^}]*position:\s*absolute/.exec(css)?.[0] ?? '', /absolute/, 'status and button are never laid over the entries');
});

test('page wiring: the lane is in the skeleton above the marker strip, its binder is in the list, the css row has the 16 px of the marker strip', () => {
  const src = readFileSync(new URL('../public/production/production.js', import.meta.url), 'utf8');
  assert.match(src, /const BINDER = \[[^\]]*bindeTempoSpur/);
  assert.ok(src.indexOf('data-p="tempo-leiste"') > 0 && src.indexOf('data-p="tempo-leiste"') < src.indexOf('data-p="marker-leiste"'));
  const css = readFileSync(new URL('../public/production/production.css', import.meta.url), 'utf8');
  assert.match(css, /\.p-tempo-leiste\s*\{[^}]*grid-row:\s*1;[^}]*height:\s*16px/);
  assert.match(css, /\.p-marker-leiste\s*\{[^}]*grid-row:\s*2;/);
  assert.match(css, /\.p-arr \{[^}]*grid-template-rows: 16px 16px auto 28px minmax\(0, 1fr\) var\(--sb-dicke, 16px\)/);
});

// Tempo map 2: a loop recording refused across unequal loop ends answers 409 tempo_karte with its own text; the page must show that text, not the ramp sentence.
test('a refused loop recording shows the server text of tempo_karte; a refusal without text keeps the ramp sentence', async () => {
  const { fehlerText } = await import('../public/production/production.js');
  const text = KARTEN_TEXT.aufnahme_loop(120, 100);
  assert.equal(fehlerText({ status: 409, j: { fehler: 'tempo_karte', text } }), text);
  assert.match(fehlerText({ status: 409, j: { fehler: 'tempo_karte' } }), /A tempo ramp is not sent while the project has a tempo map/);
});

// Tempo map 2: freeze, bounce, merge and resample no longer refuse under a map. What is left: the loop recording text, the live ramp texts of freeze and
// resample, and the map edit text of a stamped clip (tempo_im_clip, shown from its detail). The page shows each word for word, not the ramp sentence.
test('the refusals that are left under a tempo map show their own server text, not the ramp sentence', async () => {
  const { fehlerText } = await import('../public/production/production.js');
  const { ausgabeFehler } = await import('../public/production/output.js');
  const faelle = [
    ['tempo_karte', KARTEN_TEXT.aufnahme_loop(120, 100), 'text'],
    ['beschaeftigt', KARTEN_TEXT.live_rampe_freeze, 'text'],
    ['beschaeftigt', KARTEN_TEXT.live_rampe_resample, 'text'],
    ['tempo_im_clip', KARTEN_TEXT.im_clip_karten_edit, 'detail'],
  ];
  for (const [code, text, feld] of faelle) {
    const r = { status: 409, j: { fehler: code, [feld]: text } };
    const t = fehlerText(r);
    assert.doesNotMatch(t, /tempo ramp is not sent/, text);
    if (code === 'tempo_karte' || code === 'tempo_im_clip') {
      assert.equal(t, text);
      assert.equal(ausgabeFehler(r, fehlerText), text, `${code} on the freeze and export path`);
    }
  }
  for (const art of ['freeze', 'bounce', 'resample', 'merge']) assert.equal(KARTEN_TEXT[art], undefined, `${art} no longer refuses under a map`);
});
