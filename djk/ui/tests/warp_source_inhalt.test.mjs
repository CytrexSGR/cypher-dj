// Content model slice 2, task 4 (D3): the auto warp takes its marker map from the content store before the workshop card.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InhaltAblage } from '../inhalt/storage.ts';
import { InhaltZugang } from '../inhalt/access.ts';
import { SitzungQuellen } from '../areas/proj/session_sources.ts';
import { karteAusBeats } from '../inhalt/leser.ts';
import { autoWarp } from '../project/warp.ts';
import { schreibeKarte, karteLinear } from './support/map.mjs';

const SHA = 'cd' + '0123456789abcdef'.repeat(3) + '0123456789abcd';
const umschlag = (art, eintraege, grad = 'erkannt') => ({
  format: 'cypherdj-inhalt/1', art, quelle_sha: SHA, ara: art === 'tempo', erzeuger: { name: 'test', version: '1' }, grad,
  erzeugt: '2026-12-02T07:00:00Z', eintraege,
});
const beat = (s, eins = false, konf = null) => ({ s, eins, konf });
// 8 beats at 120 BPM, the first at 0.1 s; bar one on the second beat (index 1), detected unsure
const beatsErkannt = () => umschlag('beats', Array.from({ length: 8 }, (_, i) => beat(0.1 + 0.5 * i, i === 1, i === 1 ? 0 : null)));
const zeile = { typ: 'track', bpm: 100, takte: null, dauer_s: 30, instrument: null, kategorie: null };

async function aufbau(t, { analyse = null, mitHost = {} } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'warp-inhalt-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const zugang = new InhaltZugang({ ablage: new InhaltAblage({ ordner: path.join(d, 'inhalt') }) });
  const log = [];
  const host = { analyse, analyseGescheitert: new Set(), analysen: null, bestand: null, katalog: null, mediathekPfad: null, presetLies: undefined,
    quellPfad: () => null, transienten: () => null, inhalt: zugang, log: (z) => log.push(z), ...mitHost };
  return { zugang, log, d, q: new SitzungQuellen(host) };
}

test('a source with store beats gets its karte from the store (markers equal karteAusBeats)', async (t) => {
  const { zugang, q } = await aufbau(t);
  await zugang.schreibeErkannt(beatsErkannt());
  const k = q.tempoQuelleFuer(zeile, SHA);
  assert.deepEqual(k.karte, karteAusBeats(await zugang.lies(SHA, 'beats')));
  assert.deepEqual(k.karte.marker.slice(0, 3), [[0.1, -1], [0.6, 0], [1.1, 1]]);
  assert.equal(k.karte.eins_unsicher, true);
  const r = autoWarp(k);
  assert.equal(r.warp.quelle, 'werkstatt');
});

test('a bar one corrected in the store moves the markers and eins_unsicher is false', async (t) => {
  const { zugang, q } = await aufbau(t);
  await zugang.schreibeErkannt(beatsErkannt());
  // the correction names the beat at 1.6 s as bar one (justiert)
  await zugang.schreibeKorrektur(SHA, 'beats', { bereich: [0.5, 2.5], grad: 'justiert', von: 'andreas',
    eintraege: [beat(0.6), beat(1.1), beat(1.6, true), beat(2.1)] });
  const k = q.tempoQuelleFuer(zeile, SHA).karte;
  const i = k.marker.findIndex((m) => m[1] === 0);
  assert.equal(k.marker[i][0], 1.6, 'the corrected beat is beat 0');
  assert.equal(k.eins_unsicher, false);
});

test('a source without store beats falls back to leseKarte (material.json)', async (t) => {
  const d0 = fs.mkdtempSync(path.join(os.tmpdir(), 'warp-inhalt-mat-'));
  t.after(() => fs.rmSync(d0, { recursive: true, force: true }));
  const sha = 'ab'.repeat(32);
  schreibeKarte(d0, sha, { karte: karteLinear(40, { t0: 0.5, bpm: 120 }), eins: 2, unsicher: true });
  const { q } = await aufbau(t, { analyse: d0 });
  const k = q.tempoQuelleFuer(zeile, sha);
  assert.equal(k.karte.marker.length, 40);
  assert.deepEqual(k.karte.marker.slice(0, 3), [[0.5, -2], [1, -1], [1.5, 0]]);
  // store without beats of this source and without a card: no karte at all
  assert.equal('karte' in q.tempoQuelleFuer(zeile, SHA), false);
});

test('a broken store file falls back and logs inhalt_defekt once', async (t) => {
  const d0 = fs.mkdtempSync(path.join(os.tmpdir(), 'warp-inhalt-mat-'));
  t.after(() => fs.rmSync(d0, { recursive: true, force: true }));
  schreibeKarte(d0, SHA, { karte: karteLinear(40, { t0: 0.5, bpm: 120 }), eins: 2, unsicher: true });
  const { zugang, q, log } = await aufbau(t, { analyse: d0 });
  await zugang.schreibeErkannt(beatsErkannt());
  fs.writeFileSync(path.join(zugang.ablage.ordnerVon(SHA), 'beats.json'), '{ not json');
  const a = q.tempoQuelleFuer(zeile, SHA), b = q.tempoQuelleFuer(zeile, SHA);
  assert.equal(a.karte.marker.length, 40, 'the card answers');
  assert.equal(b.karte.marker.length, 40);
  assert.equal(log.filter((z) => z.typ === 'inhalt_defekt').length, 1);
  assert.equal(log[0].sha, SHA);
});

test('the Traktor grid and the catalogue fields are unchanged; dauer_s falls back to the store source record', async (t) => {
  const { zugang, q } = await aufbau(t);
  await zugang.schreibeErkannt(beatsErkannt());
  const k = q.tempoQuelleFuer({ ...zeile, takte: 16, instrument: 'kick', kategorie: 'drums' }, SHA);
  assert.equal(k.typ, 'track'); assert.equal(k.bpm, 100); assert.equal(k.takte, 16); assert.equal(k.dauer_s, 30);
  assert.equal(k.instrument, 'kick'); assert.equal(k.kategorie, 'drums'); assert.equal('traktor' in k, false);
  // no catalogue duration: the store's quelle.json (frames / sr)
  fs.writeFileSync(path.join(zugang.ablage.ordnerVon(SHA), 'quelle.json'), JSON.stringify({ format: 'cypherdj-quelle/1', sha: SHA, frames: 480000, sr: 48000,
    kanaele: 2, erster_pfad: '/x.wav', gesehen: '2026-12-02T07:00:00Z', abgeleitet_von: null }));
  assert.equal(q.tempoQuelleFuer({ ...zeile, dauer_s: null }, SHA).dauer_s, 10);
});
