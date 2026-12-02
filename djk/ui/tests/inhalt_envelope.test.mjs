// Content contract (slice 1, task 1; spec docs/superpowers/specs/2026-12-02-content-model-ara-design.md C3 to C5): the hand-written checks,
// the overlay merge and the time helpers of djk/ui/inhalt/ agree with the golden files of djk/contract/cases/inhalt/ (the same files
// djk/inhalt/tests/test_envelope.py reads) and, in the Python test, with djk/contract/inhalt.schema.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as U from '../inhalt/envelope.ts';
import * as Z from '../inhalt/time.ts';

const CASES = fileURLToPath(new URL('../../contract/cases/inhalt/', import.meta.url));
const dateien = (ordner) => fs.readdirSync(path.join(CASES, ordner)).filter((n) => n.endsWith('.json')).sort();
const lies = (ordner, n) => JSON.parse(fs.readFileSync(path.join(CASES, ordner, n), 'utf8'));
const kopie = (x) => JSON.parse(JSON.stringify(x));
const nah = (a, b) => Math.abs(a - b) <= 1e-9;

const PRUEFER = { umschlag: U.pruefeUmschlag, korrektur: U.pruefeKorrektur, quelle: U.pruefeQuelle, verschmolzen: U.pruefeVerschmolzen };
const formVon = (x) => ({ 'cypherdj-inhalt/1': 'umschlag', 'cypherdj-inhalt-korrektur/1': 'korrektur', 'cypherdj-quelle/1': 'quelle' })[x.format];

test('constants: twelve kinds, six of them ARA, four single-value kinds, four grades in order', () => {
  assert.equal(U.FORMAT, 'cypherdj-inhalt/1');
  assert.equal(U.KORREKTUR_FORMAT, 'cypherdj-inhalt-korrektur/1');
  assert.equal(U.ARTEN.length, 12);
  assert.deepEqual([...U.ARA_ARTEN].sort(), ['akkorde', 'noten', 'stimmung', 'takte', 'tempo', 'tonarten']);
  assert.deepEqual([...U.EINZELWERT_ARTEN].sort(), ['groove', 'kurve', 'lautheit', 'stimmung']);
  assert.deepEqual([...U.VIERTEL_ARTEN].sort(), ['abschnitte', 'akkorde', 'takte', 'tonarten']);
  assert.deepEqual([...U.GRADE], ['initial', 'erkannt', 'justiert', 'bestaetigt']);
});

test('gueltig: every golden object passes its check, one object per kind at least', () => {
  const namen = dateien('gueltig');
  for (const a of U.ARTEN) assert.ok(namen.includes(`umschlag_${a}.json`), a);
  for (const n of namen) {
    const x = lies('gueltig', n);
    assert.equal(PRUEFER[formVon(x)](x), null, n);
  }
});

test('ungueltig: every golden object fails with its rule code in front of the text', () => {
  const namen = dateien('ungueltig');
  assert.ok(namen.length >= 30);
  const grunde = new Set();
  for (const n of namen) {
    const { _grund, _form, _nur_text, ...x } = lies('ungueltig', n);
    assert.ok(_grund && PRUEFER[_form], n);
    grunde.add(_grund);
    const f = PRUEFER[_form](x);
    assert.ok(typeof f === 'string' && f.startsWith(_grund + ': '), `${n}: ${f}`);
  }
  for (const g of ['ara_flag', 'tempo_zu_kurz', 'reihenfolge', 'grad_erkannt', 'art_unbekannt', 'quelle_sha', 'kurve_laenge', 'bereich_einzelwert', 'achse', 'stueck_ausserhalb', 'abgeleitet_von', 'geerbt_gespeichert']) {
    assert.ok(grunde.has(g), g);
  }
});

test('merge: every golden case equals erwartet, the inputs stay untouched, the result passes the merged check', () => {
  const namen = dateien('merge');
  assert.ok(namen.length >= 6);
  for (const n of namen) {
    const f = lies('merge', n);
    const vorher = kopie(f);
    const r = U.verschmelze(f.erkannt, f.korrektur);
    assert.deepEqual(r, f.erwartet, n);
    assert.deepEqual(f, vorher, `${n}: input changed`);
    assert.equal(U.pruefeVerschmolzen(r), null, n);
  }
});

test('verschmolzen: a merged envelope may carry geerbt (a sha), a stored one may not', () => {
  const namen = dateien('verschmolzen');
  assert.ok(namen.length >= 1);
  for (const n of namen) {
    const x = lies('verschmolzen', n);
    assert.equal(U.pruefeVerschmolzen(x), null, n);
    assert.match(U.pruefeUmschlag(x) ?? '', /^geerbt_gespeichert: /, n);
    assert.match(U.pruefeVerschmolzen({ ...x, geerbt: 'abc' }) ?? '', /^geerbt: /, n);
  }
});

test('quelle: abgeleitet_von is null or {sha, art: stem, name?}; stem is the only art', () => {
  const q = lies('gueltig', 'quelle_abgeleitet_stem.json');
  assert.equal(U.pruefeQuelle(q), null);
  assert.match(U.pruefeQuelle({ ...q, abgeleitet_von: { sha: q.abgeleitet_von.sha, art: 'freeze' } }), /^abgeleitet_von: /);
  assert.match(U.pruefeQuelle({ ...q, abgeleitet_von: { ...q.abgeleitet_von, extra: 1 } }), /^abgeleitet_von: /);
  assert.match(U.pruefeQuelle({ ...q, abgeleitet_von: { ...q.abgeleitet_von, name: '' } }), /^abgeleitet_von: /);
  assert.match(U.pruefeQuelle({ ...q, abgeleitet_von: 'x' }), /^abgeleitet_von: /);
});

test('merge: nothing known gives null; an overlay without pieces and without detected layer gives null; other source or kind throws', () => {
  assert.equal(U.verschmelze(null, null), null);
  const k = lies('gueltig', 'korrektur_leer.json');
  assert.equal(U.verschmelze(null, k), null);
  const u = lies('gueltig', 'umschlag_beats.json');
  assert.throws(() => U.verschmelze(u, { ...lies('gueltig', 'korrektur_beats.json'), quelle_sha: 'b'.repeat(64) }), /sha/);
  assert.throws(() => U.verschmelze(u, lies('gueltig', 'korrektur_tonarten.json')), /art/);
});

test('niedrigsterGrad and achseVon', () => {
  assert.equal(U.niedrigsterGrad(['bestaetigt', 'justiert']), 'justiert');
  assert.equal(U.niedrigsterGrad(['erkannt', 'initial', 'bestaetigt']), 'initial');
  assert.throws(() => U.niedrigsterGrad([]));
  for (const a of U.ARTEN) assert.equal(U.achseVon(a), U.EINZELWERT_ARTEN.has(a) ? null : 's', a);
});

test('pruefeStueck: a piece of the right shape passes, one of the wrong kind of range does not', () => {
  const k = lies('gueltig', 'korrektur_beats.json');
  assert.equal(U.pruefeStueck('beats', k.stuecke[0]), null);
  assert.match(U.pruefeStueck('stimmung', k.stuecke[0]), /^bereich_einzelwert: /);
  assert.match(U.pruefeStueck('beats', 5), /^form: /);
});

test('zeit: every golden pair within 1e-9 in both directions, edge segments extended', () => {
  const namen = dateien('zeit');
  assert.ok(namen.length >= 3);
  for (const n of namen) {
    const f = lies('zeit', n);
    for (const [q, s] of f.paare) {
      assert.ok(nah(Z.viertelZuSekunde(f.tempo, q), s), `${n} viertel ${q}`);
      assert.ok(nah(Z.sekundeZuViertel(f.tempo, s), q), `${n} s ${s}`);
    }
  }
  assert.throws(() => Z.viertelZuSekunde([{ s: 0, viertel: 0 }], 1));
});

test('viertel: quarter positions are recomputed from s for the quarter kinds, others and missing tempo stay as written', () => {
  const namen = dateien('viertel');
  assert.ok(namen.length >= 3);
  for (const n of namen) {
    const f = lies('viertel', n);
    const vorher = kopie(f);
    assert.deepEqual(Z.viertelNeuBerechnen(f.art, f.eintraege, f.tempo), f.erwartet, n);
    assert.deepEqual(f, vorher, `${n}: input changed`);
  }
});
