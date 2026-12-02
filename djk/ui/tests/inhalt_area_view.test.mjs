// Region view (content model slice 1, task 4): the content of a clip in song time, through offset, warp and loop copies.
// Hand-computed cases, plus a round trip against the shared warp reference file (contract/warp_referenz.json).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bereichsSicht } from '../inhalt/area_view.ts';
import { quellSekunde } from '../project/warp.ts';
import { kopienVon } from '../project/playback.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const SHA = 'a'.repeat(64);
const ERZ = { name: 'test', version: '1' };
const clip = (extra = {}) => ({ id: 'c1', art: 'audio', name: 'x', start_beat: 8, laenge_beats: 16, quelle: { sha256: SHA, pfad_hinweis: '' }, dekodiert: 'fertig',
  offset_s: 2, gain_db: 0, fade_ein_beats: 0, fade_aus_beats: 0, ...extra });
// the markers of tests/production_notes_adapter.test.mjs: source 0, 4, 8 s at clip beats 0, 8, 24, shifted by versatz_beats 2
const warp = (extra = {}) => ({ an: true, modus: 'complex', marker: [[0, 0], [4, 8], [8, 24]], versatz_beats: 2, quelle: 'werkstatt', transpose_st: 0, detune_ct: 0, ...extra });
const umschlag = (art, eintraege, extra = {}) => ({ format: 'cypherdj-inhalt/1', art, quelle_sha: SHA, ara: ['noten', 'tempo', 'takte', 'stimmung', 'tonarten', 'akkorde'].includes(art),
  erzeuger: ERZ, grad: 'erkannt', erzeugt: '2026-12-02T08:00:00Z', eintraege, ...extra });
const onsets = (...ss) => umschlag('onsets', ss.map((s) => ({ s, staerke: 1, grad: 'erkannt' })));
const TEMPO = umschlag('tempo', [{ s: 0, viertel: 0, grad: 'erkannt' }, { s: 10, viertel: 20, grad: 'erkannt' }]);
const beats = (u) => u.eintraege.map((e) => e.beat);

test('unwarped clip: beat = (s - offset_s) * bpm / 60, entries outside [0, length) are dropped', () => {
  const r = bereichsSicht(clip(), 120, onsets(1, 2, 3, 6, 10, 11), null);
  assert.deepEqual(r.eintraege.map((e) => [e.quell_s, e.beat, e.kopie]), [[2, 8, 0], [3, 10, 0], [6, 16, 0]]);   // 1 s is before the offset, 10 s is clip beat 16 = the end
  assert.deepEqual(r.eintraege.map((e) => e.grad), ['erkannt', 'erkannt', 'erkannt']);
  assert.equal(r.grad, 'erkannt'); assert.deepEqual(r.erzeuger, ERZ); assert.equal(r.korrigiert, 0);
});

test('warp off in the stored warp counts as unwarped', () => {
  const r = bereichsSicht(clip({ warp: warp({ an: false }) }), 120, onsets(2, 3), null);
  assert.deepEqual(beats(r), [8, 10]);
});

test('warped clip with versatz_beats: marker beat minus versatz_beats (the shift playback applies)', () => {
  // beatBeiQuelle: 0 s -> 0, 2 s -> 4, 4 s -> 8, 6 s -> 16, 8 s -> 24; minus 2; 0 s is clip beat -2 (dropped), 8 s is beat 22 (past the length 16, dropped)
  const r = bereichsSicht(clip({ warp: warp() }), 120, onsets(0, 2, 4, 6, 8), null);
  assert.deepEqual(r.eintraege.map((e) => [e.quell_s, e.beat]), [[2, 10], [4, 14], [6, 22]]);   // song beat = start_beat 8 + clip beat 2, 6, 14
});

test('loop copies: one entry set per copy, kopie 0, 1, ...; the copy window cuts the entries, nothing is clamped', () => {
  const c = clip({ warp: warp(), loop_beats: 8 });
  const r = bereichsSicht(c, 120, onsets(0, 2, 4, 6), null);
  // clip beats 2 and 6 fit into [0, 8); 14 does not; each copy starts again at versatz_beats
  assert.deepEqual(r.eintraege.map((e) => [e.kopie, e.beat, e.quell_s]), [[0, 10, 2], [0, 14, 4], [1, 18, 2], [1, 22, 4]]);
});

test('last partial copy: the entry behind its length is dropped there but kept in the full copy', () => {
  const c = clip({ warp: warp(), loop_beats: 8, laenge_beats: 12 });
  assert.deepEqual(kopienVon(c), [[0, 8], [8, 4]]);
  const r = bereichsSicht(c, 120, onsets(2, 4), null);
  assert.deepEqual(r.eintraege.map((e) => [e.kopie, e.beat]), [[0, 10], [0, 14], [1, 18]]);   // clip beat 6 is not inside the 4-beat copy
});

test('segment kinds carry the segment that started before the copy: beat clamped to the copy start, angeschnitten', () => {
  const tonart = (s, gk) => ({ grundton: gk, intervalle: [0, 2, 4, 5, 7, 9, 11, 0, 0, 0, 0, 0], name: 'k' + gk, s, viertel: s * 2, grad: 'erkannt' });
  const u = umschlag('tonarten', [tonart(0, 0), tonart(3, 1), tonart(9, 2)]);
  const r = bereichsSicht(clip(), 120, u, TEMPO);   // clip beats: -4, 2, 14
  assert.deepEqual(r.eintraege.map((e) => [e.quell_s, e.beat, e.angeschnitten ?? false]), [[0, 8, true], [3, 10, false], [9, 22, false]]);
  assert.equal(r.eintraege[0].name, 'k0');
  // an entry exactly on the copy start: nothing is cut, the earlier segment lasts zero beats
  const r2 = bereichsSicht(clip(), 120, umschlag('tonarten', [tonart(0, 0), tonart(2, 1)]), TEMPO);
  assert.deepEqual(r2.eintraege.map((e) => [e.quell_s, e.beat, e.angeschnitten ?? false]), [[2, 8, false]]);
});

test('segment carry repeats in every loop copy', () => {
  const ak = (s) => ({ grundton: 0, bass: 0, intervalle: [0, 4, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0], name: 'C', s, viertel: 0, grad: 'erkannt' });
  const r = bereichsSicht(clip({ loop_beats: 8 }), 120, umschlag('akkorde', [ak(0)]), TEMPO);
  assert.deepEqual(r.eintraege.map((e) => [e.kopie, e.beat, e.angeschnitten]), [[0, 8, true], [1, 16, true]]);
});

test('point kinds (noten, takte, abschnitte) map through their own position field; the quarter kinds use s, not the stored quarter', () => {
  const n = bereichsSicht(clip(), 120, umschlag('noten', [{ frequenz_hz: 440, ton: 69, lautstaerke: 0.5, start_s: 3, anschlag_s: 3, noten_dauer_s: 1, signal_dauer_s: 1, grad: 'erkannt' }]), null);
  assert.deepEqual(n.eintraege.map((e) => [e.quell_s, e.beat]), [[3, 10]]);
  const t = bereichsSicht(clip(), 120, umschlag('takte', [{ zaehler: 4, nenner: 4, s: 4, viertel: 999, grad: 'erkannt' }]), TEMPO);
  assert.deepEqual(t.eintraege.map((e) => [e.quell_s, e.beat]), [[4, 12]]);
  assert.equal(t.eintraege[0].viertel, 8, 'viertel is recomputed from the source tempo');
  const a = bereichsSicht(clip(), 120, umschlag('abschnitte', [{ name: 'drop', von_s: 3, bis_s: 5, von_viertel: 6, bis_viertel: 10, grad: 'erkannt' }]), TEMPO);
  assert.deepEqual(a.eintraege.map((e) => [e.quell_s, e.beat]), [[3, 10]]);
});

test('quarter kinds without a source tempo are still placed (s is authoritative) and say tempo_fehlt', () => {
  const u = umschlag('takte', [{ zaehler: 4, nenner: 4, s: 3, viertel: 6, grad: 'erkannt' }]);
  const r = bereichsSicht(clip(), 120, u, null);
  assert.equal(r.grund, 'tempo_fehlt');
  assert.deepEqual(beats(r), [10]);
  assert.equal(r.eintraege[0].viertel, 6, 'stored quarter stays as written');
  assert.equal(bereichsSicht(clip(), 120, onsets(3), null).grund, undefined);
  assert.equal(bereichsSicht(clip(), 120, u, TEMPO).grund, undefined);
});

test('single-value kinds pass through unchanged, placed at the clip start', () => {
  const e = { a4_hz: 442, cent: new Array(12).fill(0), grundton: 0, name: 'x', grad: 'justiert' };
  const r = bereichsSicht(clip({ loop_beats: 8 }), 120, umschlag('stimmung', [e], { grad: 'justiert', korrigiert: 1 }), null);
  assert.equal(r.eintraege.length, 1, 'no per-copy repeat for a value of the whole source');
  assert.deepEqual(r.eintraege[0], { ...e, beat: 8, kopie: 0 });
  assert.equal(r.korrigiert, 1); assert.equal(r.grad, 'justiert');
  for (const art of ['lautheit', 'kurve', 'groove']) assert.equal(bereichsSicht(clip(), 120, umschlag(art, []), null).eintraege.length, 0);
});

test('the input is not mutated and a corrected entry keeps its own grade', () => {
  const u = umschlag('onsets', [{ s: 3, staerke: 1, grad: 'justiert' }], { grad: 'justiert', korrigiert: 1 });
  const before = JSON.stringify(u);
  const r = bereichsSicht(clip(), 120, u, null);
  assert.equal(JSON.stringify(u), before);
  assert.equal(r.eintraege[0].grad, 'justiert'); assert.equal(r.korrigiert, 1);
});

test('a warp with fewer than two markers is treated as unwarped (no crash)', () => {
  const r = bereichsSicht(clip({ warp: warp({ marker: [[0, 0]] }) }), 120, onsets(3), null);
  assert.deepEqual(beats(r), [10]);
});

test('reference file: the region view agrees with quellSekunde on the shared warp cases (round trip within 1e-9)', () => {
  const REF = JSON.parse(fs.readFileSync(path.join(HIER, '..', '..', 'contract', 'warp_referenz.json'), 'utf8'));
  let n = 0;
  for (const f of REF.faelle) {
    if (!(f.beat >= 0 && f.beat < 500) || !(f.quell_s >= 0)) continue;
    const c = clip({ start_beat: 0, laenge_beats: Math.ceil(f.beat) + 4, offset_s: 0, warp: warp({ marker: f.marker, versatz_beats: 0 }) });
    const r = bereichsSicht(c, 120, onsets(f.quell_s), null);
    assert.equal(r.eintraege.length, 1);
    const b = r.eintraege[0].beat;
    assert.ok(Math.abs(b - f.beat) <= 1e-9 * Math.max(1, Math.abs(f.beat)), `${f.beat} vs ${b}`);
    assert.ok(Math.abs(quellSekunde(f.marker, b) - f.quell_s) <= 1e-9 * Math.max(1, f.quell_s));
    if (++n >= 300) break;
  }
  assert.ok(n >= 100, `only ${n} reference cases used`);
});

test('beats entries get a viertel from the source tempo map (for "bar 1 here"); without a tempo map they have none', () => {
  const u = umschlag('beats', [{ s: 3, eins: true, konf: null, grad: 'erkannt' }, { s: 3.5, eins: false, konf: null, grad: 'erkannt' }]);
  const r = bereichsSicht(clip(), 120, u, TEMPO);   // TEMPO: 2 quarters per second
  assert.deepEqual(r.eintraege.map((e) => e.viertel), [6, 7]);
  assert.deepEqual(beats(r), [10, 11]);
  assert.equal(r.grund, undefined);
  const ohne = bereichsSicht(clip(), 120, u, null);
  assert.deepEqual(ohne.eintraege.map((e) => 'viertel' in e), [false, false]);
  assert.equal(ohne.grund, undefined, 'a missing tempo map is not reported for beats');
  assert.equal(u.eintraege[0].viertel, undefined, 'the input is not mutated');
});

test('an inherited envelope (a stem, C8) keeps geerbt in the region answer; an own one has none (found in the slice 2 acceptance)', () => {
  const MIX = 'b'.repeat(64);
  assert.equal(bereichsSicht(clip(), 120, onsets(2, 3), null).geerbt, undefined);
  assert.equal(bereichsSicht(clip(), 120, { ...onsets(2, 3), geerbt: MIX }, null).geerbt, MIX);
});
