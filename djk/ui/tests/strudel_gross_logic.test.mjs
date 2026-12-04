import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GROSS_SCHLUESSEL, grossLesen, grossSchreiben, grossGilt, grossEscape, editorZustand,
  naechsterTakt, uhrText, jetztText, landung, gelandet, playTaste, gruppenAuswahl, gruppenText, gruppenFehler,
} from '../public/strudel_gross_logic.js';
import { meldeGross, beiGrossOffen } from '../public/gross_einer.js';

const speicher = (start) => { const m = new Map(start ? [[GROSS_SCHLUESSEL, start]] : []); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('storage round trip', () => {
  const s = speicher();
  assert.equal(grossLesen(s), false);
  assert.equal(grossSchreiben(s, true), true);
  assert.equal(grossLesen(s), true);
  assert.equal(grossSchreiben(s, false), true);
  assert.equal(grossLesen(s), false);
});
test('storage: throwing, garbage and wrong shapes read as false', () => {
  assert.equal(grossLesen({ getItem() { throw new Error('x'); } }), false);
  assert.equal(grossSchreiben({ setItem() { throw new Error('x'); } }, true), false);
  assert.equal(grossLesen(undefined), false);
  for (const roh of ['"x"', '{}', 'nope', '1', '"true"', '[true]']) assert.equal(grossLesen(speicher(roh)), false, roh);
});

test('grossGilt needs every condition', () => {
  const ok = { an: true, strudelPlatz: true, sichtbar: true, ansicht: new Set(['studio']) };
  assert.equal(grossGilt(ok), true);
  assert.equal(grossGilt({ ...ok, an: false }), false);
  assert.equal(grossGilt({ ...ok, strudelPlatz: false }), false);
  assert.equal(grossGilt({ ...ok, sichtbar: false }), false);
  for (const k of ['produktion', 'werkbank', 'tracker', 'graph', 'geraeteseite']) {
    assert.equal(grossGilt({ ...ok, ansicht: new Set(['studio', k]) }), false, k);
  }
  assert.equal(grossGilt({ ...ok, ansicht: undefined }), true);
});

test('grossEscape: not with a menu, not in an input field', () => {
  assert.equal(grossEscape({ gross: true, menue: false, eingabe: false }), true);
  assert.equal(grossEscape({ gross: false, menue: false, eingabe: false }), false);
  assert.equal(grossEscape({ gross: true, menue: true, eingabe: false }), false);
  assert.equal(grossEscape({ gross: true, menue: false, eingabe: true }), false);
});

test('editorZustand: four words, ERROR beats CHANGED', () => {
  assert.equal(editorZustand({ serverText: 's("bd")', schmutzig: false, fehler: false }), 'PLAYING');
  assert.equal(editorZustand({ serverText: 's("bd")', schmutzig: true, fehler: false }), 'CHANGED');
  assert.equal(editorZustand({ serverText: 's("bd")', schmutzig: true, fehler: 'boom' }), 'ERROR');
  assert.equal(editorZustand({ serverText: '', schmutzig: false, fehler: false }), 'SILENT');
  assert.equal(editorZustand({ serverText: ' silence ', schmutzig: false, fehler: false }), 'SILENT');
  assert.equal(editorZustand({ serverText: undefined, schmutzig: false, fehler: false }), 'SILENT');
});

test('naechsterTakt follows the stream process rule', () => {
  const a = naechsterTakt(15.8, 4);
  assert.equal(a.takt, 6); assert.ok(Math.abs(a.inBeats - 4.2) < 1e-9);
  assert.deepEqual(naechsterTakt(14, 4), { takt: 5, inBeats: 2 });
  const c = naechsterTakt(2.9, 3);
  assert.equal(c.takt, 3); assert.ok(Math.abs(c.inBeats - 3.1) < 1e-9);
});

test('clock and now texts', () => {
  assert.equal(uhrText({ beat: 44, proTakt: 4 }), 'bar 12 · beat 1 · phrase 2');
  assert.equal(uhrText({ beat: 46.5, proTakt: 4 }), 'bar 12 · beat 3 · phrase 2');
  assert.equal(jetztText({ beat: 46.5, proTakt: 4 }), 'a PLAY now lands at bar 13 · in 1.5 beats');
  assert.equal(jetztText({ beat: null, proTakt: 4 }), 'a PLAY lands on the next bar');
  assert.equal(jetztText({ beat: undefined, proTakt: 4 }), 'a PLAY lands on the next bar');
  assert.equal(uhrText({ beat: null, proTakt: 4 }), '');
});

test('landung of one column', () => {
  const args = { proTakt: 4, ms: 10000 };
  // nr unchanged: waiting only for a fresh pending PLAY
  assert.equal(landung({ ...args, vorher: { nr: 3, ms: 9000 }, jetzt: { nr: 3, ab_beat: 8 }, beat: 5 }), 'waiting for the stream');
  assert.equal(landung({ ...args, vorher: { nr: 3, ms: 7000 }, jetzt: { nr: 3, ab_beat: 8 }, beat: 5 }), '');
  assert.equal(landung({ ...args, vorher: null, jetzt: { nr: 3, ab_beat: 8 }, beat: 5 }), '');
  // nr changed: future, past within a bar, past beyond a bar
  assert.equal(landung({ ...args, vorher: { nr: 3 }, jetzt: { nr: 4, ab_beat: 8 }, beat: 6.5 }), 'lands at bar 3 · 1.5 beats');
  assert.equal(landung({ ...args, vorher: { nr: 3 }, jetzt: { nr: 4, ab_beat: 8 }, beat: 9 }), 'landed at bar 3');
  assert.equal(landung({ ...args, vorher: { nr: 3 }, jetzt: { nr: 4, ab_beat: 8 }, beat: 12 }), '');
  assert.equal(landung({ ...args, vorher: { nr: 3 }, jetzt: { nr: 4, ab_beat: null }, beat: 6 }), '');
  assert.equal(landung({ ...args, vorher: { nr: 3 }, jetzt: { nr: 4, ab_beat: 8 }, beat: null }), '');
});

test('playTaste by platform', () => {
  assert.equal(playTaste('MacIntel'), 'PLAY ⌘⏎');
  assert.equal(playTaste('Linux x86_64'), 'PLAY Ctrl⏎');
  assert.equal(playTaste(undefined), 'PLAY Ctrl⏎');
});

test('gross_einer: the announcer is not called itself', () => {
  const log = [];
  beiGrossOffen('strudel', () => log.push('strudel'));
  beiGrossOffen('seq', () => log.push('seq'));
  meldeGross('seq');
  assert.deepEqual(log, ['strudel']);
  meldeGross('strudel');
  assert.deepEqual(log, ['strudel', 'seq']);
});

// ---- the group button (strudel common bar, task 6) ----
const spalte = (strom, text, zustand) => ({ strom, text, zustand });
test('gruppenAuswahl: only CHANGED columns, in stream order, as {strom, text}', () => {
  const alle = [
    spalte(5, 'e', 'CHANGED'), spalte(1, 'a', 'CHANGED'), spalte(2, 'b', 'PLAYING'), spalte(3, 'c', 'ERROR'), spalte(6, 'f', 'SILENT'),
  ];
  assert.deepEqual(gruppenAuswahl(alle), [{ strom: 1, text: 'a' }, { strom: 5, text: 'e' }]);
  assert.deepEqual(gruppenAuswahl([spalte(1, 'a', 'PLAYING'), spalte(2, 'b', 'ERROR')]), []);
  assert.deepEqual(gruppenAuswahl([]), []);
  assert.deepEqual(gruppenAuswahl(undefined), []);
});

const NAMEN = { 1: 'DRUMS', 2: 'BASS', 3: 'MELODY' };
const ok = (strom, ab = 16) => ({ strom, nr: 3, ab_beat: ab });
const antwort = (stroeme, ab = 16) => ({ ok: true, gruppe: 'g1', ab_beat: ab, takt: ab / 4 + 1, stroeme });
test('gruppenText: before the landing, within one bar after, later', () => {
  const a = antwort([ok(1), ok(2)]);
  assert.equal(gruppenText({ antwort: a, beat: 14, proTakt: 4, namen: NAMEN }), 'group lands at bar 5 · 2.0 beats');
  assert.equal(gruppenText({ antwort: a, beat: 14.25, proTakt: 4, namen: NAMEN }), 'group lands at bar 5 · 1.8 beats');
  assert.equal(gruppenText({ antwort: a, beat: 16, proTakt: 4, namen: NAMEN }), 'group landed at bar 5');
  assert.equal(gruppenText({ antwort: a, beat: 19.9, proTakt: 4, namen: NAMEN }), 'group landed at bar 5');
  assert.equal(gruppenText({ antwort: a, beat: 20, proTakt: 4, namen: NAMEN }), '');
});
test('gruppenText: no clock still names the bar; no answer is empty', () => {
  const a = antwort([ok(1)]);
  assert.equal(gruppenText({ antwort: a, beat: null, proTakt: 4, namen: NAMEN }), 'group lands at bar 5');
  assert.equal(gruppenText({ antwort: a, beat: undefined, proTakt: 4, namen: NAMEN }), 'group lands at bar 5');
  assert.equal(gruppenText({ antwort: null, beat: 3, proTakt: 4, namen: NAMEN }), '');
});
test('gruppenText: a missed stream is named by its column name and stays CHANGED', () => {
  const a = antwort([ok(1), { strom: 3, verpasst: 'verpasst' }]);
  assert.equal(gruppenText({ antwort: a, beat: 14, proTakt: 4, namen: NAMEN }), 'group lands at bar 5 · 2.0 beats · MELODY missed bar 5: still CHANGED');
  assert.equal(gruppenText({ antwort: a, beat: 17, proTakt: 4, namen: NAMEN }), 'group landed at bar 5 · MELODY missed bar 5: still CHANGED');
  assert.equal(gruppenText({ antwort: a, beat: 21, proTakt: 4, namen: NAMEN }), '');
  const zwei = antwort([ok(1), { strom: 2, verpasst: 'keine_antwort' }, { strom: 3, verpasst: 'verpasst' }]);
  assert.equal(gruppenText({ antwort: zwei, beat: 17, proTakt: 4, namen: NAMEN }),
    'group landed at bar 5 · BASS missed bar 5: still CHANGED · MELODY missed bar 5: still CHANGED');
  assert.match(gruppenText({ antwort: antwort([{ strom: 9, verpasst: 'verpasst' }]), beat: 14, proTakt: 4, namen: NAMEN }), /^S9 missed bar 5/);
});
test('gruppenText: when every stream missed nothing lands', () => {
  const a = antwort([{ strom: 1, verpasst: 'verpasst' }, { strom: 2, verpasst: 'verpasst' }]);
  assert.equal(gruppenText({ antwort: a, beat: 14, proTakt: 4, namen: NAMEN }), 'DRUMS missed bar 5: still CHANGED · BASS missed bar 5: still CHANGED');
});

test('gruppenFehler: with and without a stream', () => {
  assert.deepEqual(gruppenFehler({ fehler: 'gruppe', strom: 3, text: 'Line 1: broken' }), { strom: 3, satz: 'Line 1: broken' });
  assert.deepEqual(gruppenFehler({ fehler: 'keine_uhr', text: 'no clock' }), { strom: null, satz: 'no clock' });
  assert.deepEqual(gruppenFehler({ fehler: 'ki_gestoppt' }), { strom: null, satz: 'ki_gestoppt' });
  assert.deepEqual(gruppenFehler({ fehler: 'kein_text', strom: 2 }), { strom: 2, satz: 'kein_text' });
  assert.deepEqual(gruppenFehler(null), { strom: null, satz: 'group failed' });
});

test('gelandet: true only once the stream took the pattern and the beat reached the landing beat', () => {
  assert.equal(gelandet({ vorher: { nr: 3 }, jetzt: { nr: 4, ab_beat: 8 }, beat: 7.9 }), false);
  assert.equal(gelandet({ vorher: { nr: 3 }, jetzt: { nr: 4, ab_beat: 8 }, beat: 8 }), true);
  assert.equal(gelandet({ vorher: { nr: 3 }, jetzt: { nr: 4, ab_beat: 8 }, beat: 40 }), true);
  assert.equal(gelandet({ vorher: { nr: 3 }, jetzt: { nr: 3, ab_beat: 8 }, beat: 40 }), false, 'not taken yet');
  assert.equal(gelandet({ vorher: { nr: 3 }, jetzt: { nr: 4, ab_beat: null }, beat: 40 }), false);
  assert.equal(gelandet({ vorher: { nr: 3 }, jetzt: { nr: 4, ab_beat: 8 }, beat: null }), false);
  assert.equal(gelandet({ vorher: null, jetzt: { nr: 4, ab_beat: 8 }, beat: 40 }), false);
});
