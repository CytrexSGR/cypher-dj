// The reader module of the content model (ui/inhalt/leser.ts): conversions every reader of the store needs. Pure functions, no files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { camelotVon, dominanteTonart, karteAusBeats, onsetsSekunden, liesSong } from '../inhalt/leser.ts';
import { sekundeZuViertel } from '../inhalt/time.ts';
import { pruefeVerschmolzen, pruefeUmschlag } from '../inhalt/envelope.ts';

const SHA = 'ab'.repeat(32);
const DUR = [255, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 1];
const MOLL = [255, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0];
const ton = (grundton, intervalle, s, name = '', grad = 'erkannt') => ({ grundton, intervalle, name, s, viertel: 0, grad });
const umschlag = (art, eintraege, grad = 'erkannt') => ({
  format: 'cypherdj-inhalt/1', art, quelle_sha: SHA, ara: false, erzeuger: { name: 't', version: '1' }, grad, erzeugt: '2026-12-02T07:00:00Z', eintraege,
});

test('camelotVon: the circle-of-fifths root and the interval table give the Camelot key', () => {
  assert.equal(camelotVon(ton(-1, DUR, 0)), '7B');   // F major
  assert.equal(camelotVon(ton(0, DUR, 0)), '8B');    // C major
  assert.equal(camelotVon(ton(3, MOLL, 0)), '8A');   // A minor
  assert.equal(camelotVon(ton(2, MOLL, 0)), '7A');   // D minor
  assert.equal(camelotVon(ton(6, DUR, 0)), '2B');    // F# major
  assert.equal(camelotVon(ton(-3, MOLL, 0)), '2A');  // Eb minor
  assert.equal(camelotVon(ton(0, Array(12).fill(0), 0)), null);
  assert.equal(camelotVon(null), null);
});

test('dominanteTonart: the entry that covers the longest stretch of the source', () => {
  const eins = dominanteTonart(umschlag('tonarten', [ton(-1, DUR, 0, 'F major', 'justiert')]), 120);
  assert.deepEqual(eins, { name: 'F major', camelot: '7B', grad: 'justiert', s: 0 });
  const zwei = [ton(-1, DUR, 0, 'F major'), ton(2, MOLL, 100, 'D minor')];
  assert.deepEqual(dominanteTonart(umschlag('tonarten', zwei), 300), { name: 'D minor', camelot: '7A', grad: 'erkannt', s: 100 });
  assert.equal(dominanteTonart(umschlag('tonarten', zwei), 150).name, 'F major');   // 100 s against 50 s
  const gleich = [ton(-1, DUR, 0, 'F major'), ton(2, MOLL, 100, 'D minor')];
  assert.equal(dominanteTonart(umschlag('tonarten', gleich), 200).name, 'F major');   // a tie goes to the earlier entry
  assert.equal(dominanteTonart(umschlag('tonarten', []), 100), null);
  assert.equal(dominanteTonart(null, 100), null);
  // the first entry also holds the time before itself; an entry past the end of the source holds nothing
  assert.equal(dominanteTonart(umschlag('tonarten', [ton(0, DUR, 50, 'C major'), ton(3, MOLL, 60, 'A minor')]), 100).name, 'C major');
  assert.equal(dominanteTonart(umschlag('tonarten', [ton(0, DUR, 0, 'C major'), ton(3, MOLL, 500, 'A minor')]), 100).name, 'C major');
});

const beat = (s, eins = false, konf = null, grad = 'erkannt') => ({ s, eins, konf, grad });
const fuenf = (eins2) => [beat(0.13), { ...beat(0.62), ...eins2 }, beat(1.11), beat(1.6), beat(2.09)];

test('karteAusBeats: markers with bar one at beat 0, beats before it count negative', () => {
  const k = karteAusBeats(umschlag('beats', fuenf({ eins: true, konf: 1 })));
  assert.deepEqual(k.marker, [[0.13, -1], [0.62, 0], [1.11, 1], [1.6, 2], [2.09, 3]]);
  assert.equal(karteAusBeats(umschlag('beats', [beat(0, true), beat(0.5), beat(1)])).marker[0][1], 0);
});

test('karteAusBeats: eins_unsicher follows the grade of the piece, else konf below 0.5 (null counts as unsure)', () => {
  const u = (o) => karteAusBeats(umschlag('beats', fuenf({ eins: true, ...o }))).eins_unsicher;
  assert.equal(u({ grad: 'justiert', konf: null }), false);
  assert.equal(u({ grad: 'bestaetigt', konf: 0 }), false);
  assert.equal(u({ grad: 'erkannt', konf: 0 }), true);
  assert.equal(u({ grad: 'erkannt', konf: 1 }), false);
  assert.equal(u({ grad: 'erkannt', konf: 0.5 }), false);
  assert.equal(u({ grad: 'erkannt', konf: 0.49 }), true);
  assert.equal(u({ grad: 'erkannt', konf: null }), true);
  // only the first bar one counts
  const zwei = [beat(0, true, 1), beat(0.5), beat(1), beat(1.5, true, 0)];
  assert.equal(karteAusBeats(umschlag('beats', zwei)).eins_unsicher, false);
});

test('karteAusBeats: fewer than two beats or no bar one gives null', () => {
  assert.equal(karteAusBeats(umschlag('beats', [beat(0, true, 1)])), null);
  assert.equal(karteAusBeats(umschlag('beats', [beat(0), beat(0.5), beat(1)])), null);
  assert.equal(karteAusBeats(umschlag('beats', [])), null);
  assert.equal(karteAusBeats(null), null);
});

test('onsetsSekunden: the s of every entry, ascending; nothing gives an empty list', () => {
  assert.deepEqual(onsetsSekunden(umschlag('onsets', [{ s: 0.3, staerke: 1 }, { s: 0.1, staerke: 2 }, { s: 0.2, staerke: 3 }])), [0.1, 0.2, 0.3]);
  assert.deepEqual(onsetsSekunden(umschlag('onsets', [])), []);
  assert.deepEqual(onsetsSekunden(null), []);
});

const projekt = (o = {}) => ({ tempo_bpm: 128, taktart: [4, 4], ...o });

test('liesSong: tempo, takte and tonarten of the song, asked like a source', () => {
  const t = liesSong(projekt(), 'tempo');
  // the contract's tempo entry has only s and viertel, so one tempo is two points on the map: 0 s at quarter 0 and 60 s at quarter `bpm`
  assert.deepEqual(t.eintraege, [{ s: 0, viertel: 0, grad: 'justiert' }, { s: 60, viertel: 128, grad: 'justiert' }]);
  assert.equal(sekundeZuViertel(t.eintraege, 30), 64);
  assert.deepEqual(t.erzeuger, { name: 'projekt', version: '1' });
  assert.equal(t.grad, 'justiert');
  assert.equal(t.art, 'tempo');
  assert.equal(t.ara, true);
  const k = liesSong(projekt({ taktart: [7, 4] }), 'takte');
  assert.deepEqual(k.eintraege, [{ zaehler: 7, nenner: 4, s: 0, viertel: 0, grad: 'justiert' }]);
  assert.equal(liesSong({ tempo_bpm: 100 }, 'takte').eintraege[0].zaehler, 4);   // default 4/4
  assert.equal(liesSong({ tempo_bpm: 100 }, 'takte').eintraege[0].nenner, 4);
});

test('liesSong: the key of the song as one entry over the whole song; unknown or unparsable gives null', () => {
  const a = liesSong(projekt({ tonart: { grundton: 9, skala: 'minor' } }), 'tonarten');
  assert.equal(camelotVon(a.eintraege[0]), '8A');
  assert.equal(a.eintraege[0].grundton, 3);
  const f = liesSong(projekt({ tonart: { grundton: 5, skala: 'major' } }), 'tonarten');
  assert.equal(camelotVon(f.eintraege[0]), '7B');
  assert.equal(f.eintraege[0].grundton, -1);
  const cam = liesSong(projekt({ tonart: '8A' }), 'tonarten');   // a Camelot string is accepted too (tonartWurzel)
  assert.equal(camelotVon(cam.eintraege[0]), '8A');
  assert.equal(liesSong(projekt(), 'tonarten'), null);
  assert.equal(liesSong(projekt({ tonart: { grundton: 0, skala: 'dorian' } }), 'tonarten'), null);
  assert.equal(liesSong(projekt({ tonart: 'zz' }), 'tonarten'), null);
  for (const art of ['beats', 'onsets', 'stimmung', 'noten', 'lautheit']) assert.equal(liesSong(projekt(), art), null, art);
});

test('liesSong: every envelope passes the merged check, but is not a producer write (grade justiert)', () => {
  for (const [art, p] of [['tempo', projekt()], ['takte', projekt()], ['tonarten', projekt({ tonart: { grundton: 0, skala: 'major' } })]]) {
    const u = liesSong(p, art);
    assert.equal(pruefeVerschmolzen(u), null, art);
    assert.notEqual(pruefeUmschlag(u), null, art);   // grade rule and the merged-only field korrigiert
  }
});

test('dominanteTonart and camelotVon agree with the shared case file (contract/cases/inhalt/leser_tonart.json, read by the Python twin too)', () => {
  const f = JSON.parse(readFileSync(fileURLToPath(new URL('../../contract/cases/inhalt/leser_tonart.json', import.meta.url)), 'utf8'));
  assert.ok(f.camelot.length >= 8 && f.dominante.length >= 6);
  for (const c of f.camelot) assert.equal(camelotVon(c.eintrag), c.erwartet, c.name);
  for (const c of f.dominante) assert.deepEqual(dominanteTonart(umschlag('tonarten', c.eintraege), c.dauer_s), c.erwartet, c.name);
});

// ---- slice 3, B2: chord and key at a time, shared with inhalt/leser.py ------------------------------------------------------------------------
import { akkordBei, tonartBei, akkordUebersicht, AKKORD_KONF_SCHWELLE } from '../inhalt/leser.ts';
import { AKKORD_KONF_SCHWELLE as LANE_SCHWELLE } from '../public/inhalt/contract.js';
const AK = JSON.parse(readFileSync(fileURLToPath(new URL('../../contract/cases/inhalt/leser_akkorde.json', import.meta.url)), 'utf8'));
const ak = (art) => ({ art, grad: 'erkannt', eintraege: AK[art] });

test('chord threshold: the case file, the reader and the lane agree', () => {
  assert.equal(AKKORD_KONF_SCHWELLE, AK.schwelle);
  assert.equal(LANE_SCHWELLE, AK.schwelle);
});

test('akkordBei follows the shared cases (gaps, unsure, corrected, last chord)', () => {
  for (const f of AK.akkord_bei) {
    const r = akkordBei(ak('akkorde'), f.s);
    if (f.erwartet === null) { assert.equal(r, null, `s ${f.s}`); continue; }
    assert.deepEqual([r.eintrag.name, r.index, r.bis_s, r.unsicher], [f.erwartet.name, f.erwartet.index, f.erwartet.bis_s, f.erwartet.unsicher], `s ${f.s}`);
  }
});

test('tonartBei follows the shared cases', () => {
  for (const f of AK.tonart_bei) {
    const r = tonartBei(ak('tonarten'), f.s);
    assert.deepEqual([r.eintrag.name, r.camelot, r.index], [f.erwartet.name, f.erwartet.camelot, f.erwartet.index], `s ${f.s}`);
  }
});

test('akkordUebersicht follows the shared case; no envelope gives null', () => {
  const r = akkordUebersicht(ak('akkorde'), AK.dauer_s), w = AK.uebersicht.erwartet;
  assert.equal(r.anzahl, w.anzahl);
  assert.ok(Math.abs(r.abdeckung - w.abdeckung) < 1e-9 && Math.abs(r.unsicher - w.unsicher) < 1e-9);
  assert.equal(akkordBei(null, 1), null); assert.equal(tonartBei(null, 1), null); assert.equal(akkordUebersicht(null, 10), null);
});
