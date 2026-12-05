// Tempo map 2 task 12: the offline export, the per-track export, the loudness measurement and the analysis freeze a Surge track under a tempo map
// (E5), then render at the tempo of the start beat. Page server against the core double and the render stand-in, no core.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { aufbau } from './support/output_setup.mjs';
import { protokollDatei, renderAufrufe } from './support/render_aufrufe.mjs';
import { alsAntwort } from '../areas/proj/output.ts';
import { KlangAnalyse } from '../areas/proj/sound_analysis.ts';
import { dauerSek } from '../public/production/tempo_map.js';

const FIXTURE = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'analyse_antwort.json'), 'utf8'));
// the acceptance map: 120 up to beat 64, a step to 140 (one beat), from beat 96 a ramp over 32 beats down to 100
const KARTE = [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 100, rampe_beats: 32 }];
const FRAMES = Math.round(dauerSek(KARTE, 120, 0, 8 + 2) * 48000);
const ruf = async (f) => { try { return { code: 200, body: await f() }; } catch (e) { return alsAntwort(e); } };
const mitUmgebung = async (werte, f) => {
  const alt = {};
  for (const [k, v] of Object.entries(werte)) { alt[k] = process.env[k]; process.env[k] = v; }
  try { return await f(); } finally { for (const [k, v] of Object.entries(alt)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};
const bpmArg = (x) => Number(x.argv[x.argv.indexOf('--bpm') + 1]);
// the acceptance map and a Surge track (s3) with one note at beat 0; a graph (internal engine) track s2 needs no freeze
const vorbereiten = async (t) => {
  const a = await aufbau(t, { tempo: 120, kern: { art: 'ok', frames: FRAMES } });
  const r = await a.s.aendern({ rev: a.projekt().rev, label: 'Lead', befehle: [
    { befehl: 'clip_loeschen', clip_id: 'c3' },
    { befehl: 'clip_neu', spur_id: 's3', art: 'midi', start_beat: 0, laenge_beats: 8, noten: [{ beat: 0, laenge: 1, ton: 60, vel: 90 }] },
    { befehl: 'tempo_karte_setzen', eintraege: KARTE }] }, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  return a;
};
const env = (a) => ({ RENDER_ATTRAPPE_MISCHUNG: '1', RENDER_ATTRAPPE_PROTOKOLL: protokollDatei(a) });
// one freeze of the Surge track over its own range, the master brought to the map tempo at beat 0, then renders at that tempo
const pruefe = (a, r) => {
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.deepEqual(a.freezes().map((f) => [f.felder.spur, f.felder.von_beat]), [[3, 0]], 'one freeze, from beat 0');
  assert.deepEqual(a.protokoll.tempoBeats, [0], 'the master is at the map tempo of beat 0');
  assert.ok(a.lead().freeze && a.lead().freeze.frames === FRAMES, 'the track is frozen over the map duration');
  const rufe = renderAufrufe(a);
  assert.ok(rufe.length > 0 && rufe.every((x) => bpmArg(x) === 120), 'every render starts at 120');
};

test('POST /proj/export freezes the Surge track under the map, then renders with bpm 120', async (t) => {
  const a = await vorbereiten(t);
  pruefe(a, await mitUmgebung(env(a), () => ruf(() => a.ausgabe.exportiere({ von_beat: 0, bis_beat: 8 }))));
});

test('POST /proj/export_spuren freezes once, then renders every strip with bpm 120', async (t) => {
  const a = await vorbereiten(t);
  pruefe(a, await mitUmgebung(env(a), () => ruf(() => a.ausgabe.exportiereSpuren({ von_beat: 0, bis_beat: 8 }))));
});

test('POST /proj/lautheit freezes once, then renders with bpm 120', async (t) => {
  const a = await vorbereiten(t);
  pruefe(a, await mitUmgebung(env(a), () => ruf(() => a.ausgabe.lautheit({ von_beat: 0, bis_beat: 8 }))));
});

test('the analysis freezes once, then renders with bpm 120', async (t) => {
  const a = await vorbereiten(t);
  const werk = async (d) => ({ quelle: { stumm: true, spitze_db: -200, rms_db: -200, crest_db: 3, stereo: structuredClone(FIXTURE.quelle.stereo),
    spektrum: structuredClone(FIXTURE.quelle.spektrum), zeitbild: structuredClone(FIXTURE.quelle.zeitbild), spaltenTerz: new Float32Array(30),
    spalten: FIXTURE.quelle.zeitbild.spalten, frames: d.frames[0] } });
  const k = new KlangAnalyse(a.ausgabe, { analysiere: werk, hinweise: { quelle: () => [], ueberdeckung: () => [] } });
  pruefe(a, await mitUmgebung(env(a), () => ruf(() => k.analysiere({ quelle: { art: 'spur', id: 's2' }, von_beat: 0, bis_beat: 8 }))));
});
