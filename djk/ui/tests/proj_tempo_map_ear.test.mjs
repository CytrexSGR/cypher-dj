// Tempo map task 12: the ear and analysis seconds follow the map (window seconds, groove ms, picture column); without a map the answers stay as they were.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { aufbau } from './support/output_setup.mjs';
import { protokollDatei } from './support/render_aufrufe.mjs';
import { KlangAnalyse } from '../areas/proj/sound_analysis.ts';
import { pruefeAntwort } from '../project/sound_contract.ts';
import { grooveMass } from '../project/ear_notes.ts';
import { spaltenBloecke } from '../project/ear_bloecke.ts';
import { urteil } from '../project/ear_verdict.ts';
import { neuesProjekt } from '../project/model.ts';
import { dauerSek, beatZuSek } from '../public/production/tempo_map.js';
import { spalteBei } from '../public/werkbank/analysis_zeichnen.js';

const FIXTURE = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'analyse_antwort.json'), 'utf8'));
const KARTE = [{ beat: 4, bpm: 90 }];
const HOCH = [{ beat: 100, bpm: 140 }];
const mitUmgebung = async (werte, f) => {
  const alt = {};
  for (const [k, v] of Object.entries(werte)) { alt[k] = process.env[k]; process.env[k] = v; }
  try { return await f(); } finally { for (const [k, v] of Object.entries(alt)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};
const werk = async (d) => {
  const m = (frames) => ({ stumm: true, spitze_db: -200, rms_db: -200, crest_db: 3, stereo: structuredClone(FIXTURE.quelle.stereo),
    spektrum: structuredClone(FIXTURE.quelle.spektrum), zeitbild: structuredClone(FIXTURE.quelle.zeitbild), spaltenTerz: new Float32Array(30),
    spalten: FIXTURE.quelle.zeitbild.spalten, frames });
  return { quelle: m(d.frames[0]) };
};
const klang = (a) => new KlangAnalyse(a.ausgabe, { analysiere: werk, hinweise: { quelle: () => [], ueberdeckung: () => [] } });
const messe = async (a) => mitUmgebung({ RENDER_ATTRAPPE_MISCHUNG: '1', RENDER_ATTRAPPE_PROTOKOLL: protokollDatei(a) },
  () => klang(a).analysiere({ quelle: { art: 'spur', id: 's2' }, von_beat: 0, bis_beat: 16, ohne_freeze: true }));

test('a window across the step has the map duration, the answer carries the map', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const alt = await messe(a);
  assert.equal(alt.dauer_s, 8);
  assert.equal('tempo_karte' in alt, false, 'no map: no member');
  const r = await a.s.aendern({ rev: a.projekt().rev, label: 'Map', befehle: [{ befehl: 'tempo_karte_setzen', eintraege: KARTE }] }, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const neu = await messe(a);
  assert.deepEqual(neu.tempo_karte, KARTE);
  assert.equal(neu.tempo_bpm, 120, 'the base tempo stays');
  assert.equal(neu.dauer_s, dauerSek(KARTE, 120, 0, 16));
  assert.ok(neu.dauer_s > 8 && Math.abs(neu.dauer_s - (2 + 60 / 105 + 11 * 60 / 90)) < 0.001, `dauer_s ${neu.dauer_s}`);
  assert.deepEqual(pruefeAntwort(neu), []);
});

const noten = (versatzBeat, ab) => Array.from({ length: 12 }, (_, i) => ({ beat: ab + i * 0.25 + versatzBeat, raster: ab + i * 0.25, laenge: 0.1, ton: 36 }));

test('groove offset in ms: a note at 140 is read at the tempo of beat 140', () => {
  const n = noten(0.05, 140);
  const alt = grooveMass(n, 120), neu = grooveMass(n, 120, HOCH);
  assert.ok(Math.abs(alt.mittel_ms - 0.05 * 500) < 1e-6, 'one tempo: 500 ms per beat');
  assert.ok(Math.abs(neu.mittel_ms - 0.05 * 60000 / 140) < 1e-6, `${neu.mittel_ms}`);
  assert.deepEqual(grooveMass(n, 120, []), alt);
  assert.deepEqual(grooveMass(n, 120, undefined), alt);
  const frueh = grooveMass(noten(0.05, 8), 120, HOCH);
  assert.ok(Math.abs(frueh.mittel_ms - 25) < 1e-6, 'before the step the base tempo');
});

test('picture columns of the sections go through the map', () => {
  const bl = [{ nr: 0, name: 'a', von: 0, bis: 4 }, { nr: 1, name: 'b', von: 4, bis: 8 }, { nr: 2, name: 'c', von: 8, bis: 12 }];
  const sek = 0.5;   // hop
  const alt = spaltenBloecke(12, sek, 0, 120, bl);
  assert.deepEqual([...spaltenBloecke(12, sek, 0, 120, bl, [])], [...alt]);
  const neu = spaltenBloecke(12, sek, 0, 120, bl, KARTE);   // after beat 4 slower: the second block starts at the same second, ends later
  assert.deepEqual([...neu].slice(0, 4), [...alt].slice(0, 4));
  assert.ok(neu.filter((x) => x === 1).length > alt.filter((x) => x === 1).length, 'the slower block 1 holds more columns');
  assert.ok(neu.filter((x) => x === 0).length === alt.filter((x) => x === 0).length, 'block 0 is on the constant stretch');
});

test('the page picks the column of beat 100 with the answer\'s map; without it the old formula', () => {
  const zb = { sek_je_spalte: 0.5, spalten: 1000 };
  const ohne = { tempo_bpm: 120, von_beat: 0, bis_beat: 200, quelle: { zeitbild: zb } };
  assert.equal(spalteBei(100, ohne), Math.floor(50 / 0.5));
  const mit = { ...ohne, tempo_karte: HOCH };
  assert.equal(spalteBei(100, mit), Math.floor(50 / 0.5), 'the step starts at 100: same second');
  const s = beatZuSek(HOCH, 120, 140) - beatZuSek(HOCH, 120, 0);
  assert.equal(spalteBei(140, mit), Math.floor(s / 0.5));
  assert.notEqual(spalteBei(140, mit), spalteBei(140, ohne));
});

test('the judgement answer carries the map when set, nothing when not', () => {
  const p = neuesProjekt('t');
  const e = { projekt: p, von: 0, bis: 32, takteJeBlock: 2, spuren: [], master: null, begrenzt: false };
  assert.equal('tempo_karte' in urteil(e), false);
  p.tempo_karte = KARTE;
  assert.deepEqual(urteil(e).tempo_karte, KARTE);
});
