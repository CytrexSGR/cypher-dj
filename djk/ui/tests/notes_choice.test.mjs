// Note selection and in-place note edits of a MIDI clip: the `wahl` selector (notes_choice.ts), noten_aendern / noten_loeschen with `wahl`
// (setze, verschiebe), and noten_auslagern (extract or copy the selected notes into a new clip on another track). Validation, apply, undo, fan-out.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus, BefehlFehler, BEFEHL_NAMEN } from '../project/commands.ts';
import { FAECHER_BEFEHLE } from '../project/verbund.ts';
import { Verlauf, aendere, rueckgaengig } from '../project/history.ts';
import { WahlFehler, pruefeWahl, waehle, liesNoten } from '../project/notes_choice.ts';
import { midiLesen, midiWahlVon } from '../areas/proj/notes.ts';
import { kopie, tmpOrdner } from './support/project.mjs';

const lauf = (p, ...b) => fuehreListeAus(kopie(p), b).projekt;
const grund = (p, ...b) => { try { fuehreListeAus(kopie(p), b); return null; } catch (e) { assert.ok(e instanceof BefehlFehler, String(e)); return e; } };
const wahlGrund = (f) => { try { f(); return null; } catch (e) { assert.ok(e instanceof WahlFehler, String(e)); return e.grund; } };
const GERAET = { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} };
const clip = (p, id) => p.spuren.flatMap((s) => s.clips).find((c) => c.id === id);
const N = (beat, ton, vel = 100, laenge = 0.5) => ({ beat, laenge, ton, vel });
// s1 with clip c1 (8 beats, start 4): n1..n6 (low pitches 36/38 and high pitches 60/62/64/72), s2 = a second instrument track, s3 = an audio track
function basis() {
  let p = lauf(neuesProjekt('x'), { befehl: 'spur_neu', art: 'instrument', name: 'A', geraet: GERAET },
    { befehl: 'spur_neu', art: 'instrument', name: 'B', geraet: GERAET }, { befehl: 'spur_neu', art: 'audio', name: 'Au' });
  p = lauf(p, { befehl: 'clip_neu', spur_id: 's1', art: 'midi', name: 'mix', start_beat: 4, laenge_beats: 8, loop_beats: 4,
    noten: [N(0, 36, 110), N(1, 60, 90), N(2, 38, 100), N(2, 62, 80), N(3, 64, 70), N(3.5, 72, 127)] });
  return p;
}
const ids = (p, id = 'c1') => clip(p, id).noten.map((n) => n.id);
const tone = (p, id = 'c1') => clip(p, id).noten.map((n) => n.ton);
const A = (o) => ({ befehl: 'noten_aendern', clip_id: 'c1', ...o });
const D = (o) => ({ befehl: 'noten_loeschen', clip_id: 'c1', ...o });
const X = (o) => ({ befehl: 'noten_auslagern', clip_id: 'c1', spur_id: 's2', ...o });

test('the new command is registered; the two edit commands are still in the fan-out list', () => {
  assert.ok(BEFEHL_NAMEN.includes('noten_auslagern'));
  assert.ok(FAECHER_BEFEHLE.includes('noten_aendern') && FAECHER_BEFEHLE.includes('noten_loeschen'));
});

// --- the selector ---------------------------------------------------------------------------------------------------------
test('selector: every criterion alone, positions in stored order', () => {
  const noten = clip(basis(), 'c1').noten;
  assert.deepEqual(waehle(noten, pruefeWahl({ alle: true })), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(waehle(noten, pruefeWahl({ ton_von: 60 })), [1, 3, 4, 5]);
  assert.deepEqual(waehle(noten, pruefeWahl({ ton_bis: 38 })), [0, 2]);
  assert.deepEqual(waehle(noten, pruefeWahl({ ton_von: 62, ton_bis: 64 })), [3, 4]);
  assert.deepEqual(waehle(noten, pruefeWahl({ ton: 36 })), [0], 'a single value is a list of one');
  assert.deepEqual(waehle(noten, pruefeWahl({ ton: [38, 72] })), [2, 5]);
  assert.deepEqual(waehle(noten, pruefeWahl({ beat: 2 })), [2, 3]);
  assert.deepEqual(waehle(noten, pruefeWahl({ beat_von: 1, beat_bis: 3 })), [1, 2, 3], 'beat_bis itself is not included');
  assert.deepEqual(waehle(noten, pruefeWahl({ vel_von: 100 })), [0, 2, 5]);
  assert.deepEqual(waehle(noten, pruefeWahl({ vel_bis: 80 })), [3, 4]);
  assert.deepEqual(waehle(noten, pruefeWahl({ index: [5, 0] })), [0, 5], 'index picks positions; the result keeps stored order');
  assert.deepEqual(waehle(noten, pruefeWahl({ ids: ['n3', 'n1'] })), [0, 2]);
});

test('selector: criteria combine with AND; beat matches within a tiny tolerance', () => {
  const noten = [...clip(basis(), 'c1').noten, { id: 'nx', beat: 0.1 + 0.2, laenge: 1, ton: 60, vel: 100 }];
  assert.deepEqual(waehle(noten, pruefeWahl({ beat: 2, ton_von: 60 })), [3]);
  assert.deepEqual(waehle(noten, pruefeWahl({ beat: 0.3 })), [6], '0.1 + 0.2 is the beat 0.3');
  assert.deepEqual(waehle(noten, pruefeWahl({ ton_von: 60, vel_bis: 90, beat_von: 1 })), [1, 3, 4]);
});

test('selector: refusals of the shape', () => {
  const bad = (w) => wahlGrund(() => pruefeWahl(w));
  for (const w of [null, [], 'x', 5]) assert.equal(bad(w), 'argument_ungueltig', JSON.stringify(w));
  assert.equal(bad({}), 'argument_ungueltig', 'an empty selection is refused: "all" must be written alle: true');
  assert.equal(bad({ foo: 1 }), 'argument_unbekannt');
  assert.equal(bad({ alle: false }), 'argument_ungueltig');
  assert.equal(bad({ alle: true, ton: 1 }), 'argument_ungueltig');
  for (const w of [{ ton: -1 }, { ton: 128 }, { ton: 1.5 }, { ton: '60' }, { ton: [] }, { ton_von: NaN }, { vel_von: 0 }, { vel_bis: 128 },
    { beat: -1 }, { beat_von: 'x' }, { index: -1 }, { index: 1.5 }, { ids: [] }, { ids: [1] }, { ids: [''] }, { ids: 'n1' }]) {
    assert.equal(bad(w), 'argument_ungueltig', JSON.stringify(w));
  }
  assert.equal(bad({ ton_von: 70, ton_bis: 60 }), 'argument_ungueltig');
  assert.equal(bad({ vel_von: 90, vel_bis: 80 }), 'argument_ungueltig');
  assert.equal(bad({ beat_von: 2, beat_bis: 2 }), 'argument_ungueltig');
  assert.equal(bad({ ton: [0, 127], vel_von: 1, vel_bis: 127, beat_von: 0, beat_bis: 1e-3 }), null);
});

test('selector: an id outside the clip is noten_unbekannt, an index outside is noten_index_bereich, no match is keine_noten_gewaehlt (never a silent no-op)', () => {
  const noten = clip(basis(), 'c1').noten;
  assert.equal(wahlGrund(() => waehle(noten, pruefeWahl({ ids: ['n1', 'n99'] }))), 'noten_unbekannt');
  assert.equal(wahlGrund(() => waehle(noten, pruefeWahl({ index: [6] }))), 'noten_index_bereich');
  assert.equal(wahlGrund(() => waehle(noten, pruefeWahl({ ton_von: 100 }))), 'keine_noten_gewaehlt');
  assert.equal(wahlGrund(() => waehle([], pruefeWahl({ alle: true }))), 'keine_noten_gewaehlt');
  try { waehle(noten, pruefeWahl({ ton: 1 })); } catch (e) { assert.match(e.detail, /6 notes, pitches 36\.\.72, starts at beats 0\.\.3\.5/, 'the text says what the clip holds'); }
});

test('read: liesNoten lists with position i, counts the pitches of the whole clip, caps the list and says so', () => {
  const noten = clip(basis(), 'c1').noten;
  const r = liesNoten(noten, null);
  assert.equal(r.noten_zahl, 6); assert.equal(r.gewaehlt_zahl, 6); assert.equal(r.gezeigt, 6); assert.equal(r.gekuerzt, undefined);
  assert.deepEqual(r.ton_zaehlung, { 36: 1, 38: 1, 60: 1, 62: 1, 64: 1, 72: 1 });
  assert.deepEqual(r.noten.map((n) => n.i), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual([r.beat_von, r.beat_bis], [0, 3.5]);
  const f = liesNoten(noten, pruefeWahl({ ton_von: 60 }), 2);
  assert.equal(f.gewaehlt_zahl, 4); assert.equal(f.gezeigt, 2); assert.equal(f.gekuerzt, true);
  assert.deepEqual(f.noten.map((n) => n.id), ['n2', 'n4'], 'the position i and the id stay those of the stored list');
  assert.equal(f.ton_zaehlung[36], 1, 'the histogram is of the whole clip, not of the selection');
  const leer = liesNoten(noten, pruefeWahl({ ton_von: 100 }));
  assert.equal(leer.gewaehlt_zahl, 0); assert.deepEqual(leer.noten, []);
  assert.deepEqual(liesNoten([], null), { noten_zahl: 0, gewaehlt_zahl: 0, gezeigt: 0, ton_zaehlung: {}, beat_von: null, beat_bis: null, noten: [] });
});

// --- noten_aendern with wahl -------------------------------------------------------------------------------------------------
test('noten_aendern wahl + verschiebe: transpose a pitch range, ids and every other field stay, other notes are untouched', () => {
  const p = basis();
  const q = lauf(p, A({ wahl: { ton_von: 60 }, verschiebe: { ton: -12 } }));
  assert.deepEqual(tone(q), [36, 48, 38, 50, 52, 60]);
  assert.deepEqual(ids(q), ids(p), 'ids stay');
  assert.deepEqual(clip(q, 'c1').noten.map((n) => [n.beat, n.vel, n.laenge]), clip(p, 'c1').noten.map((n) => [n.beat, n.vel, n.laenge]));
  assert.deepEqual(clip(p, 'c1').noten[1].ton, 60, 'the source state is untouched');
});

test('noten_aendern wahl + verschiebe: beat, vel and laenge deltas; beats are rounded like every beat', () => {
  const p = basis();
  const q = lauf(p, A({ wahl: { ton: 36 }, verschiebe: { beat: 0.1, vel: -10, laenge: 0.25 } }));
  const n = clip(q, 'c1').noten[0];
  assert.deepEqual([n.beat, n.vel, n.laenge], [0.1, 100, 0.75]);
  const r = lauf(q, A({ wahl: { ton: 36 }, verschiebe: { beat: 0.2 } }));
  assert.equal(clip(r, 'c1').noten[0].beat, 0.3, '0.1 + 0.2 comes out as 0.3, not 0.30000000000000004');
});

test('noten_aendern wahl + setze: absolute fields on the selection, incl. optional fields and null to remove them', () => {
  const p = lauf(basis(), A({ wahl: { ids: ['n1'] }, setze: { chance: 50 } }));
  assert.equal(clip(p, 'c1').noten[0].chance, 50);
  const q = lauf(p, A({ wahl: { alle: true }, setze: { vel: 64 } }));
  assert.ok(clip(q, 'c1').noten.every((n) => n.vel === 64));
  assert.equal(clip(q, 'c1').noten[0].chance, 50, 'a field not named stays');
  const r = lauf(q, A({ wahl: { ton: 36 }, setze: { chance: null, ton: 40 } }));
  assert.equal(clip(r, 'c1').noten[0].chance, undefined);
  assert.equal(clip(r, 'c1').noten[0].ton, 40);
});

test('noten_aendern wahl: setze and verschiebe together act on different fields; one field in both is refused', () => {
  const p = basis();
  const q = lauf(p, A({ wahl: { ton: 36 }, setze: { vel: 33 }, verschiebe: { ton: 7 } }));
  assert.deepEqual([clip(q, 'c1').noten[0].ton, clip(q, 'c1').noten[0].vel], [43, 33]);
  assert.equal(grund(p, A({ wahl: { ton: 36 }, setze: { ton: 40 }, verschiebe: { ton: 7 } })).grund, 'argument_ungueltig');
});

test('noten_aendern wahl: the result must stay in range; one note out of range refuses the whole call and names it', () => {
  const p = basis();
  for (const [v, w] of [[{ ton: 60 }, 'n6'], [{ ton: -37 }, 'n1'], [{ vel: 1 }, 'n6'], [{ vel: -100 }, 'n2'], [{ beat: -0.5 }, 'n1'], [{ laenge: -0.5 }, 'n1']]) {
    const e = grund(p, A({ wahl: { alle: true }, verschiebe: v }));
    assert.equal(e.grund, 'argument_ungueltig', JSON.stringify(v));
    assert.match(e.detail, new RegExp(w), JSON.stringify(v));
  }
  const alt = kopie(p);
  grund(p, A({ wahl: { alle: true }, verschiebe: { ton: 55 } }));
  assert.deepEqual(p, alt, 'a refusal leaves the project as it was');
});

test('noten_aendern wahl: refusals of the shape', () => {
  const p = basis();
  const w = { ton: 36 };
  assert.equal(grund(p, A({ wahl: w })).grund, 'argument_ungueltig', 'wahl without setze or verschiebe');
  assert.equal(grund(p, A({ wahl: w, setze: {} })).grund, 'argument_ungueltig');
  assert.equal(grund(p, A({ wahl: w, verschiebe: {} })).grund, 'argument_ungueltig');
  assert.equal(grund(p, A({ wahl: w, verschiebe: { ton: 0 } })).grund, 'argument_ungueltig', 'a zero shift changes nothing');
  assert.equal(grund(p, A({ wahl: w, verschiebe: { ton: 1.5 } })).grund, 'argument_ungueltig');
  assert.equal(grund(p, A({ wahl: w, verschiebe: { foo: 1 } })).grund, 'argument_unbekannt');
  assert.equal(grund(p, A({ wahl: w, setze: { foo: 1 } })).grund, 'argument_unbekannt');
  assert.equal(grund(p, A({ wahl: w, setze: { ton: 128 } })).grund, 'argument_ungueltig');
  assert.equal(grund(p, A({ wahl: w, verschiebe: { ton: 1 }, noten: [{ id: 'n1', ton: 1 }] })).grund, 'argument_ungueltig', 'noten and wahl are exclusive');
  assert.equal(grund(p, A({ setze: { ton: 1 } })).grund, 'argument_ungueltig', 'setze without wahl');
  assert.equal(grund(p, A({ verschiebe: { ton: 1 } })).grund, 'argument_ungueltig', 'verschiebe without wahl');
  assert.equal(grund(p, A({})).grund, 'argument_ungueltig', 'neither noten nor wahl');
  assert.equal(grund(p, A({ wahl: { ton_von: 100 }, verschiebe: { ton: 1 } })).grund, 'keine_noten_gewaehlt');
  assert.equal(grund(p, A({ wahl: { ids: ['n99'] }, verschiebe: { ton: 1 } })).grund, 'noten_unbekannt');
  assert.equal(grund(p, A({ wahl: { index: [9] }, verschiebe: { ton: 1 } })).grund, 'noten_index_bereich');
  assert.equal(grund(p, A({ clip_id: 'c99', wahl: w, verschiebe: { ton: 1 } })).grund, 'clip_unbekannt');
  assert.equal(grund(p, A({ clip_id: 's1', wahl: w, verschiebe: { ton: 1 } })).grund, 'clip_unbekannt');
});

test('noten_aendern: the existing form with `noten` works as before', () => {
  const q = lauf(basis(), A({ noten: [{ id: 'n1', ton: 40 }, { id: 'n2', vel: 20 }] }));
  assert.deepEqual([clip(q, 'c1').noten[0].ton, clip(q, 'c1').noten[1].vel], [40, 20]);
  assert.equal(grund(basis(), A({ noten: [{ id: 'n99', ton: 1 }] })).grund, 'noten_unbekannt');
});

// --- noten_loeschen with wahl -------------------------------------------------------------------------------------------------
test('noten_loeschen wahl: deletes the selection by filter, by index and by beat+pitch; the rest keeps order and ids', () => {
  const p = basis();
  assert.deepEqual(ids(lauf(p, D({ wahl: { ton_bis: 38 } }))), ['n2', 'n4', 'n5', 'n6']);
  assert.deepEqual(ids(lauf(p, D({ wahl: { index: [0, 5] } }))), ['n2', 'n3', 'n4', 'n5']);
  assert.deepEqual(ids(lauf(p, D({ wahl: { beat: 2, ton: 62 } }))), ['n1', 'n2', 'n3', 'n5', 'n6']);
  assert.deepEqual(ids(lauf(p, D({ wahl: { alle: true } }))), [], 'the clip stays, empty');
  assert.ok(clip(lauf(p, D({ wahl: { alle: true } })), 'c1'));
});

test('noten_loeschen: the old `ids` form works; ids and wahl are exclusive; nothing selected is a refusal', () => {
  const p = basis();
  assert.deepEqual(ids(lauf(p, D({ ids: ['n1'] }))), ['n2', 'n3', 'n4', 'n5', 'n6']);
  assert.equal(grund(p, D({ ids: ['n1'], wahl: { alle: true } })).grund, 'argument_ungueltig');
  assert.equal(grund(p, D({})).grund, 'argument_ungueltig');
  assert.equal(grund(p, D({ wahl: { ton_von: 100 } })).grund, 'keine_noten_gewaehlt');
  assert.equal(grund(p, D({ wahl: { alle: true }, foo: 1 })).grund, 'argument_unbekannt');
});

// --- noten_auslagern ----------------------------------------------------------------------------------------------------------
test('noten_auslagern: moves the selection into a new clip on the other track, same timing, ids kept; the source clip keeps its id', () => {
  const p = basis();
  const meldungen = [];
  const r = fuehreListeAus(kopie(p), [X({ wahl: { ton_von: 60 } })], { clipMeldung: (m) => meldungen.push(m) });
  const q = r.projekt;
  assert.deepEqual(ids(q), ['n1', 'n3'], 'the source keeps the notes that were not selected');
  assert.equal(clip(q, 'c1').id, 'c1');
  const neu = q.spuren.find((s) => s.id === 's2').clips;
  assert.equal(neu.length, 1);
  assert.equal(neu[0].id, 'c2');
  assert.deepEqual([neu[0].art, neu[0].name, neu[0].start_beat, neu[0].laenge_beats, neu[0].loop_beats], ['midi', 'mix', 4, 8, 4], 'same timing as the source clip');
  assert.deepEqual(neu[0].noten.map((n) => [n.id, n.ton, n.beat, n.vel]), [['n2', 60, 1, 90], ['n4', 62, 2, 80], ['n5', 64, 3, 70], ['n6', 72, 3.5, 127]]);
  assert.deepEqual(meldungen, [{ befehl: 'noten_auslagern', von_clip_id: 'c1', clip_id: 'c2', spur_id: 's2', noten_zahl: 4, kopiert: false, quelle_noten_zahl: 2 }]);
});

test('noten_auslagern: kopieren leaves the source as it was; name and ziel_beat are taken', () => {
  const p = basis();
  const q = lauf(p, X({ wahl: { ton_bis: 38 }, kopieren: true, name: 'Low', ziel_beat: 20 }));
  assert.deepEqual(clip(q, 'c1'), clip(p, 'c1'), 'the source clip is untouched');
  const neu = clip(q, 'c2');
  assert.deepEqual([neu.name, neu.start_beat, neu.noten.map((n) => n.id)], ['Low', 20, ['n1', 'n3']]);
});

test('noten_auslagern: nothing but notes travels: muster, verbund, fx, seq and envelopes stay behind; ruht and the rows of the moved pitches go along', () => {
  let p = basis();
  p = lauf(p, { befehl: 'zeile_setzen', clip_id: 'c1', ton: 36, schritte: 8 }, { befehl: 'zeile_setzen', clip_id: 'c1', ton: 60, schritte: 4 });
  const c = clip(p, 'c1');
  c.muster = { code: 's("bd")' }; c.ruht = true; c.fx = [{ beat: 0, spalte: 0, code: 'LVL', wert: 9 }];
  const q = fuehreListeAus(kopie(p), [X({ wahl: { ton: 36 } })], { voll: true }).projekt;
  const neu = clip(q, 'c2');
  assert.equal(neu.muster, undefined); assert.equal(neu.fx, undefined); assert.equal(neu.verbund, undefined); assert.equal(neu.seq, undefined);
  assert.equal(neu.huellkurven, undefined);
  assert.equal(neu.ruht, true);
  assert.deepEqual(neu.zeilen, { 36: { schritte: 8 } });
});

test('noten_auslagern: a linked source clip leaves its pattern before it loses notes; a copy does not touch the pattern', () => {
  let p = basis();
  p = lauf(p, { befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: 20, laenge_beats: 4, noten: [N(0, 40)] });
  p = lauf(p, { befehl: 'clip_verknuepfen', clip_id: 'c2', mit: 'c1' });
  assert.ok(clip(p, 'c1').verbund && clip(p, 'c1').verbund === clip(p, 'c2').verbund);
  const q = lauf(p, X({ wahl: { ton_von: 60 } }));
  assert.equal(clip(q, 'c1').verbund, undefined);
  assert.equal(clip(q, 'c2').verbund, undefined, 'a pattern with one member left loses its verbund');
  assert.equal(clip(q, 'c2').noten.length, 6, 'the other member keeps all its notes');
  const k = lauf(p, X({ wahl: { ton_von: 60 }, kopieren: true }));
  assert.equal(clip(k, 'c1').verbund, clip(p, 'c1').verbund);
});

test('noten_auslagern: refusals', () => {
  const p = basis();
  const w = { ton_von: 60 };
  assert.equal(grund(p, X({ wahl: w, spur_id: 's99' })).grund, 'spur_unbekannt');
  assert.equal(grund(p, X({ wahl: w, spur_id: 's3' })).grund, 'spur_art', 'an audio track cannot take a MIDI clip');
  assert.equal(grund(p, X({ wahl: w, spur_id: 's1' })).grund, 'argument_ungueltig', 'the same track is not "another track"');
  assert.equal(grund(p, X({ wahl: w, clip_id: 'c99' })).grund, 'clip_unbekannt');
  assert.equal(grund(p, X({})).grund, 'argument_ungueltig', 'wahl is required: there is no default selection');
  assert.equal(grund(p, X({ wahl: { ton_von: 100 } })).grund, 'keine_noten_gewaehlt');
  assert.equal(grund(p, X({ wahl: w, foo: 1 })).grund, 'argument_unbekannt');
  assert.equal(grund(p, X({ wahl: w, kopieren: 'ja' })).grund, 'argument_ungueltig');
  assert.equal(grund(p, X({ wahl: w, ziel_beat: -1 })).grund, 'argument_ungueltig');
  const ohneSpur = { befehl: 'noten_auslagern', clip_id: 'c1', wahl: w };
  assert.equal(grund(p, ohneSpur).grund, 'argument_ungueltig');
});

test('noten_auslagern: the list is all or nothing; a later failing command discards the extraction', () => {
  const p = basis();
  const e = grund(p, X({ wahl: { ton_von: 60 } }), D({ ids: ['n99'] }));
  assert.equal(e.grund, 'noten_unbekannt');
  assert.equal(e.index, 1);
});

test('noten_auslagern: a chain in ONE call: later commands of the list can be given the new clip because ids are drawn in order (c2 here)', () => {
  const p = basis();
  const q = lauf(p, X({ wahl: { ton_von: 60 } }), { befehl: 'noten_aendern', clip_id: 'c2', wahl: { alle: true }, verschiebe: { ton: -24 } });
  assert.deepEqual(tone(q, 'c2'), [36, 38, 40, 48]);
});

// --- undo and history -----------------------------------------------------------------------------------------------------------
test('every command is one undo step per call and undo restores the whole project', (t) => {
  const v = new Verlauf(path.join(tmpOrdner(t), 'undo.jsonl'), { jetzt: () => 1_000_000, zeitgeber: false });
  const p0 = basis();
  const w = aendere(v, kopie(p0), [X({ wahl: { ton_von: 60 } }), A({ clip_id: 'c2', wahl: { alle: true }, verschiebe: { ton: -12 } }), D({ wahl: { ton: 36 } })],
    { quelle: 'cypher', label: 'voice to its own track' });
  assert.deepEqual(tone(w.projekt, 'c2'), [48, 50, 52, 60]);
  assert.deepEqual(ids(w.projekt), ['n3']);
  assert.equal(v.eintraegeNach(p0.rev).length, 1, 'one history entry for the whole list');
  const u = rueckgaengig(v, w.projekt, { quelle: 'andreas' });
  assert.deepEqual(u.projekt.spuren, p0.spuren, 'undo gives back the tracks, clips and notes exactly');
});

test('noten_aendern wahl is one undo step on the fast note path too (a list of only note commands)', (t) => {
  const v = new Verlauf(path.join(tmpOrdner(t), 'fast.jsonl'), { jetzt: () => 1_000_000, zeitgeber: false });
  const p0 = basis();
  const w = aendere(v, kopie(p0), [A({ wahl: { ton_von: 60 }, verschiebe: { ton: 12 }, }), D({ wahl: { vel_bis: 75 } })], { quelle: 'cypher', label: 'edit' });
  assert.equal(v.eintraegeNach(p0.rev).length, 1);
  const u = rueckgaengig(v, w.projekt, { quelle: 'andreas' });
  assert.deepEqual(clip(u.projekt, 'c1').noten, clip(p0, 'c1').noten);
});

test('the fast note path shares unchanged note objects with the state before: a wahl edit must not mutate them', () => {
  const p0 = basis();
  const alt = kopie(p0);
  const r = fuehreListeAus(p0, [A({ wahl: { ton_von: 60 }, verschiebe: { ton: 1 } }), D({ wahl: { ton: 36 } })]);
  assert.deepEqual(p0.spuren, alt.spuren, 'the input project is untouched');
  assert.notEqual(clip(r.projekt, 'c1').noten[0], clip(p0, 'c1').noten[1]);
});

test('fan-out: a wahl edit on one member of a linked pattern runs on every member and they stay equal', () => {
  let p = basis();
  p = lauf(p, { befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: 20, laenge_beats: 4, noten: [N(0, 40)] });
  p = lauf(p, { befehl: 'clip_verknuepfen', clip_id: 'c2', mit: 'c1' });
  const q = lauf(p, A({ wahl: { ton_von: 60 }, verschiebe: { ton: -12 } }));
  assert.deepEqual(clip(q, 'c1').noten, clip(q, 'c2').noten);
  assert.deepEqual(tone(q, 'c2'), [36, 48, 38, 50, 52, 60]);
  const d = lauf(p, D({ wahl: { ton_bis: 38 } }));
  assert.deepEqual(ids(d, 'c2'), ids(d, 'c1'));
  assert.equal(ids(d, 'c2').length, 4);
});

// --- the read route of a MIDI clip (query fields -> selection) --------------------------------------------------------------------
const lies = (q) => midiLesen(clip(basis(), 'c1'), 's1', new URL(`http://x/proj/noten?clip_id=c1${q}`));
const fehler = (f) => { try { f(); return null; } catch (e) { return [e.code, e.fehler]; } };

test('read route: no filter lists every note; the filter fields are the criteria of a selection', () => {
  const r = lies('');
  assert.deepEqual([r.art, r.spur_id, r.start_beat, r.laenge_beats, r.loop_beats, r.noten_zahl, r.gezeigt], ['midi', 's1', 4, 8, 4, 6, 6]);
  assert.deepEqual(lies('&ton_von=60&ton_bis=64').noten.map((n) => n.id), ['n2', 'n4', 'n5']);
  assert.deepEqual(lies('&ton=36,72').noten.map((n) => n.id), ['n1', 'n6']);
  assert.deepEqual(lies('&beat=2').noten.map((n) => n.id), ['n3', 'n4']);
  assert.deepEqual(lies('&beat_von=2&beat_bis=3.5&vel_bis=90').noten.map((n) => n.id), ['n4', 'n5']);
  assert.deepEqual(lies('&ids=n1,n6').noten.map((n) => n.i), [0, 5]);
  assert.deepEqual(lies('&index=2,3').noten.map((n) => n.id), ['n3', 'n4']);
  assert.deepEqual(lies('&ton_von=100').noten, []);
  assert.equal(lies('&ton_von=100').gewaehlt_zahl, 0);
  const k = lies('&max=2');
  assert.deepEqual([k.gezeigt, k.gewaehlt_zahl, k.gekuerzt], [2, 6, true]);
});

test('read route: refusals carry the HTTP code of the reason', () => {
  assert.deepEqual(fehler(() => lies('&ton_von=abc')), [400, 'argument_ungueltig']);
  assert.deepEqual(fehler(() => lies('&ton_von=')), [400, 'argument_ungueltig']);
  assert.deepEqual(fehler(() => lies('&foo=1')), [400, 'argument_unbekannt']);
  assert.deepEqual(fehler(() => lies('&alle=true')), [400, 'argument_unbekannt']);
  assert.deepEqual(fehler(() => lies('&max=0')), [400, 'argument_ungueltig']);
  assert.deepEqual(fehler(() => lies('&max=99999')), [400, 'argument_ungueltig']);
  assert.deepEqual(fehler(() => lies('&ids=n99')), [404, 'noten_unbekannt']);
  assert.deepEqual(fehler(() => lies('&index=9')), [400, 'noten_index_bereich']);
  assert.equal(midiWahlVon(new URL('http://x/proj/noten?clip_id=c1&max=5')), null);
});
