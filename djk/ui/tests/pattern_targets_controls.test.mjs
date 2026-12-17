// regler-ueberall strand J: the generic branch of musterZiele (every role of the field table and k<n> on a bk track), the cutoff/resonance golden and the
// refusal kein_knopf for a field the instrument does not know. Spec: SPEC-regler-ueberall.md section 4, section 8 row J.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { vorlageBefehle, vorlageVon } from '../project/werkbank.ts';
import { wendeMusterAn } from '../project/pattern_clip.ts';
import { musterZiele } from '../project/pattern_targets.ts';
import { musterZuEreignissen } from '../../generator/src/pattern_ereignisse.mjs';
import { specProjekt } from './support/project.mjs';
import { SPUREN, GRAPHEN, TEXTE } from './support/pattern_golden_cases.mjs';

const bkRegler = (g) => GRAPHEN[g] ?? null;
const ctx = { musterUebersetze: musterZuEreignissen, bkRegler };
const auswerten = (code, takte = 1) => { const r = musterZuEreignissen({ code, takte }); assert.ok(r.ok, JSON.stringify(r)); return r; };
const basis = (spur) => (ziel) => (ziel.startsWith('geraet.k') ? (spur.geraet?.parameter?.[ziel.slice(7)] ?? 0.5) : 0);
const wende = (spur, erg) => wendeMusterAn(erg, spur, null, null, basis(spur), undefined, musterZiele(null, spur, bkRegler));
const ergebnis = (werte, stetig = []) => ({ ok: true, takte: 1, laenge_beats: 4, loop_beats: null, periode_takte: 1, stetig, komplex: [], hinweise: [],
  ereignisse: werte.map((w, i) => ({ beat: i, laenge: 1, ton: 36, werte: { note: 'c2', ...w } })) });
const nah = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('drive on a bk track is the Drive knob: geraet.k3, the position minus the start position of the knob', () => {
  const r = wende(SPUREN.mono, auswerten('note("c2 e2").drive("<.7 .9>")'));
  assert.deepEqual(r.ohne_ziel, []);
  assert.equal(r.huellkurven.length, 1);
  assert.equal(r.huellkurven[0].ziel, 'geraet.k3');
  nah(r.huellkurven[0].punkte[0].wert, 0.7 - 0.2);   // an untouched knob starts at the graph's own start position (0.2)
});

test('a set knob is the base: drive(.7) with k3 at .5 is +.2', () => {
  const spur = { ...SPUREN.mono, geraet: { ...SPUREN.mono.geraet, parameter: { k3: 0.5 } } };
  const r = wende(spur, auswerten('note("c2").drive(.7)'));
  nah(r.huellkurven[0].punkte[0].wert, 0.2);
});

test('k<n> is the knob n itself, without a table row of a role', () => {
  const z = musterZiele(null, SPUREN.drums, bkRegler)('k7');
  assert.equal(z.ziel, 'geraet.k7');
  assert.deepEqual(z.umrechnung, { art: 'linear', von: [0, 1], nach: [0, 1] });
  assert.equal(z.basis, 'spur');
  const r = wende(SPUREN.drums, ergebnis([{ k7: 0.9 }]));
  assert.equal(r.huellkurven[0].ziel, 'geraet.k7');
  nah(r.huellkurven[0].punkte[0].wert, 0.9 - 0.5);
});

test('k0 and k65 are refused with kein_knopf', () => {
  const z = musterZiele(null, SPUREN.mono, bkRegler);
  assert.equal(z('k65').grund, 'kein_knopf');
  assert.equal(z('k0').grund, 'kein_knopf');
});

test('a role name and its alias resolve to the same knob (reso, env)', () => {
  const z = musterZiele(null, SPUREN.vor, bkRegler);
  assert.equal(z('reso').ziel, 'geraet.k5');   // the alias of resonance: the same conversion as resonance()
  assert.deepEqual(z('reso').umrechnung, z('resonance').umrechnung);
});

test('an unknown field is refused with kein_knopf and a text, not dropped silently', () => {
  const r = wende(SPUREN.drums, auswerten('note("c2").drive(.5)'));
  assert.deepEqual(r.ohne_ziel, ['drive']);
  assert.deepEqual(r.ohne_ziel_gruende, { drive: 'kein_knopf' });
  const text = r.hinweise.find((h) => h.startsWith('drive:'));
  assert.ok(text && /no drive/.test(text) && /\.k<n>/.test(text), JSON.stringify(r.hinweise));
});

test('a field outside the role namespace stays as before (ohne_ziel without a reason)', () => {
  const r = wende(SPUREN.mono, auswerten('note("c2").orbit(2)'));
  assert.deepEqual(r.ohne_ziel, ['orbit']);
  assert.equal(r.ohne_ziel_gruende, undefined);
});

test('Surge tracks resolve a role on the CC row of the table (strand F); a role without a row and plugin tracks refuse with the new wording', () => {
  const surge = specProjekt().spuren[2];
  const z = musterZiele(null, surge, bkRegler);
  assert.deepEqual(z('cutoff'), { ziel: 'geraet.cc74', umrechnung: { art: 'log', min: 13.75, max: 25087.7 } });
  assert.deepEqual(z('drive'), { ziel: 'geraet.cc103', umrechnung: { art: 'linear', von: [0, 1], nach: [0, 1] } });
  assert.deepEqual(z('reso'), { ziel: 'geraet.cc71', umrechnung: { art: 'linear', von: [0, 40], nach: [0, 1] } });
  const ohne = z('attack');
  assert.ok(ohne && 'grund' in ohne && ohne.grund === 'kein_knopf', 'attack has no row in the Surge table');
  assert.match(ohne.text, /Surge/);
  const plugin = { ...surge, geraet: { art: 'wirt', name: 'plugin', slot: 2 } };
  assert.match(musterZiele(null, plugin, bkRegler)('drive').text, /modular graph tracks and Surge tracks only/);
  assert.doesNotMatch(musterZiele(null, plugin, bkRegler)('drive').text, /phase 2/);
});

test('RB-338 and a track without a device keep their rows for every field', () => {
  const p = specProjekt();
  assert.equal(musterZiele(null, p.spuren[1], bkRegler)('drive'), undefined);
  assert.equal(musterZiele(null, SPUREN['ohne-geraet'], bkRegler)('drive'), undefined);
});

test('the refusal reaches the caller of clip_aus_muster as a reason in the answer, not as an error', () => {
  const modul = fuehreListeAus({ ...neuesProjekt('M'), werkbank: { schema: 1 } }, vorlageBefehle(vorlageVon('techno-130-start'))).projekt;
  const leer = modul.spuren.find((s) => s.clips[0] && s.clips[0].noten.length === 0) ?? modul.spuren[1];
  leer.geraet = { art: 'intern', name: 'bk', graph: 'drums-909', parameter: {} };
  const meldungen = [];
  const lauf = fuehreListeAus(modul, [{ befehl: 'clip_aus_muster', clip_id: leer.clips[0].id, code: 'note("c2 e2").drive(.5).cutoff(800)', jam: true, ueberschreiben: true }],
    { ...ctx, musterMeldung: (m) => meldungen.push(m) });
  assert.ok(lauf.projekt, JSON.stringify(lauf));
  const alle = JSON.stringify([lauf, meldungen]);
  assert.deepEqual(meldungen[0].ohne_ziel_gruende, { cutoff: 'kein_filter', drive: 'kein_knopf' }, alle.slice(0, 300));
  assert.ok(meldungen[0].hinweise.some((h) => /^drive: graph drums-909 has no drive/.test(h)), JSON.stringify(meldungen[0].hinweise));
});

test('cutoff and resonance: the output is byte-identical to the resolver before the generic branch (golden)', () => {
  const golden = JSON.parse(fs.readFileSync(new URL('./fixtures/muster_ziele_golden.json', import.meta.url), 'utf8'));
  let n = 0;
  for (const [sn, spur] of Object.entries(SPUREN)) for (const [tn, code] of Object.entries(TEXTE)) {
    const z = musterZiele(null, spur, bkRegler);
    const ist = { clip: wende(spur, auswerten(code)), ziele: { cutoff: z('cutoff') ?? null, resonance: z('resonance') ?? null } };
    // the one intended change: the hint of a track without a device names "modular graph tracks and Surge tracks only" instead of "RB-338 tracks only"
    const soll = JSON.stringify(golden[`${sn}|${tn}`], null, 1).replaceAll('(RB-338 tracks only)', '(modular graph tracks and Surge tracks only)');
    assert.equal(JSON.stringify(ist, null, 1), soll, `${sn} | ${tn}`);
    n++;
  }
  assert.equal(n, Object.keys(golden).length);
});

// J side of the steady detection: a field the evaluation reports as steady becomes a ramp (no jump form) on the knob, whatever its name.
test('a steady drive is a ramp on geraet.k3', () => {
  const r = wende(SPUREN.mono, ergebnis([{ drive: 0.1 }, { drive: 0.4 }, { drive: 0.8 }], ['drive']));
  assert.equal(r.huellkurven[0].ziel, 'geraet.k3');
  assert.ok(r.huellkurven[0].punkte.every((p) => p.form === undefined));
});

// B side: pattern_ereignisse.mjs reports role controls (and k<n>) as steady like cutoff.
test('muster_ereignisse reports a signal on drive and k3 as steady', () => {
  assert.ok(auswerten('note("c2*4").drive(sine.range(0,1))').stetig.includes('drive'));
  assert.ok(auswerten('note("c2*4").k3(sine.range(0,1))').stetig.some((f) => f === 'k3'));
});

// --- review fixes -------------------------------------------------------------------------------------------------------------------------
const ZWEI = { namen: { 7: 'Level', 23: 'Volume', 8: 'Filter', 9: 'Cutoff', 1: 'Tune' },
  bereiche: { 7: { min: 0, max: 1, log: false, vorgabe: 0.5 }, 23: { min: 0, max: 1, log: false, vorgabe: 0.5 }, 8: { min: 40, max: 8000, log: true, vorgabe: 0.5 },
    9: { min: 40, max: 8000, log: true, vorgabe: 0.5 }, 1: { min: 0, max: 1, log: false, vorgabe: 0.5 } } };
const mitGraph = (name, g) => ({ spur: { ...SPUREN.mono, geraet: { art: 'intern', name: 'bk', graph: name, parameter: {} } }, regler: (n) => (n === name ? g : null) });

test('review R20: a graph whose only filter knob is labelled Filter gets the same cutoff target in the clip as the live stream (felderVon)', () => {
  const { spur, regler } = mitGraph('nur-filter', { namen: { 1: 'Filter', 2: 'Reso' }, bereiche: { 1: { min: 40, max: 8000, log: true, vorgabe: 0.4 }, 2: { min: 0, max: 1, log: false, vorgabe: 0.5 } } });
  const z = musterZiele(null, spur, regler)('cutoff');
  assert.equal(z.ziel, 'geraet.k1', JSON.stringify(z));
  assert.deepEqual(z.umrechnung, { art: 'log', min: 40, max: 8000 });
  assert.equal(z.basis_start, 0.4);
  // a Filter knob that is no log range in Hz: still the kein_filter refusal
  const lin = mitGraph('lin-filter2', { namen: { 1: 'Filter' }, bereiche: { 1: { min: 0, max: 1, log: false, vorgabe: 0.5 } } });
  assert.equal(musterZiele(null, lin.spur, lin.regler)('cutoff').grund, 'kein_filter');
  assert.equal(musterZiele(null, spur, regler)('resonance').ziel, 'geraet.k2');
});

test('review R19: a role on several knobs takes the lowest one and the clip names the others in a hint (the text of SEQ)', () => {
  const { spur, regler } = mitGraph('zwei', ZWEI);
  const z = musterZiele(null, spur, regler)('level');
  assert.equal(z.ziel, 'geraet.k7');
  assert.equal(z.hinweis, 'level is on 2 knobs (k7 Level, k23 Volume); k7 was taken, write k<n> for another');
  const r = wendeMusterAn(ergebnis([{ level: 0.5 }]), spur, null, null, () => 0.5, undefined, musterZiele(null, spur, regler));
  assert.ok(r.hinweise.includes(z.hinweis), JSON.stringify(r.hinweise));
  assert.equal(musterZiele(null, spur, regler)('tune').hinweis, undefined, 'one knob: no hint');
});

test('review R24: two names for one knob: the one that comes first in the text wins (as in the live stream), the later one is reported', () => {
  const a = wende(SPUREN.vor, ergebnis([{ resonance: 20, reso: 10 }]));
  assert.deepEqual(a.ohne_ziel, ['reso']);
  assert.equal(a.huellkurven.length, 1);
  nah(a.huellkurven[0].punkte[0].wert, 20 / 40 - 0.3);
  const b = wende(SPUREN.vor, ergebnis([{ reso: 10, resonance: 20 }]));
  assert.deepEqual(b.ohne_ziel, ['resonance']);
  nah(b.huellkurven[0].punkte[0].wert, 10 / 40 - 0.3);
  assert.ok(b.hinweise.some((h) => /^resonance: the target geraet\.k5 is already taken/.test(h)), JSON.stringify(b.hinweise));
});

// W2-D: pan became a role of the live stream (a graph's Pan knob), but in a lane or production text it keeps meaning the track's own pan (the table row)
test('pan on a bk track is not decided by the generic branch: the track pan row stays (undefined), also when the graph has a Pan knob', () => {
  const regler = (g) => (g === 'mit-pan' ? { namen: { 1: 'Cutoff', 2: 'Pan' }, bereiche: { 1: { min: 40, max: 12000, log: true, vorgabe: 0.5 }, 2: { min: -1, max: 1, log: false, vorgabe: 0.5 } } } : GRAPHEN[g] ?? null);
  const spur = { ...SPUREN.mono, geraet: { ...SPUREN.mono.geraet, graph: 'mit-pan' } };
  assert.equal(musterZiele(null, spur, regler)('pan'), undefined);
  assert.equal(musterZiele(null, SPUREN.mono, bkRegler)('pan'), undefined);
  assert.equal(musterZiele(null, spur, regler)('hcutoff')?.grund, 'kein_knopf', 'a new role without a knob is refused with the reason, not silently dropped');
});
