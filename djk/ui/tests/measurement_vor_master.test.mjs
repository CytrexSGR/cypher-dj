// Wave 22 B1 to B3: measuring a track before the master chain (ohne_master), the keyed compressor in a per-strip measurement (proj_lautheit and
// proj_analyse take the same key rule), and the seconds a measurement took (rechenzeit_s). Real Ausgabe against the render stub (MISCHUNG mode: one
// sine per track, a track whose stage is keyed by a running track is 12 dB lower); the analysis is a stand-in that reads the peak of the WAV.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { aufbau } from './support/output_setup.mjs';
import { alsAntwort } from '../areas/proj/output.ts';
import { masterVorStufe } from '../areas/proj/output_controls.ts';
import { KlangAnalyse } from '../areas/proj/sound_analysis.ts';
import { leseWavF32Bloecke } from '../sampler/wav.ts';

const FIXTURE = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'analyse_antwort.json'), 'utf8'));
const mitUmgebung = async (werte, f) => {
  const alt = {};
  for (const [k, v] of Object.entries(werte)) { alt[k] = process.env[k]; process.env[k] = v; }
  try { return await f(); } finally { for (const [k, v] of Object.entries(alt)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};
const protokollDatei = (a) => path.join(a.tmp, 'render.jsonl');
const aufrufe = (a) => (fs.existsSync(protokollDatei(a)) ? fs.readFileSync(protokollDatei(a), 'utf8').trim().split('\n').map((z) => JSON.parse(z)) : []);
const MISCHUNG = (a) => ({ RENDER_ATTRAPPE_MISCHUNG: '1', RENDER_ATTRAPPE_PROTOKOLL: protokollDatei(a), TMPDIR: a.tmp });
const ruf = async (f) => { try { return { code: 200, body: await f() }; } catch (e) { return alsAntwort(e); } };
const flag = (x) => { const i = x.argv.indexOf('--nur-schluessel'); return i < 0 ? null : x.argv[i + 1]; };
const nr = (r, n) => r.body.spuren.find((s) => s.nr === n);
const DUCK = { befehl: 'insert_setzen', strang_id: 's2', pos: 0, art: 'komp', werte: { schwelle: -30, ratio: 8 }, key: { quelle: 'spur', nr: 1, punkt: 'post' } };
const MASTER = [{ befehl: 'insert_setzen', strang_id: 'master', pos: 0, art: 'lim', werte: {} }, { befehl: 'master_aendern', fader_db: 6 }];

const lautheit = (a, d = {}) => ruf(() => mitUmgebung(MISCHUNG(a), () => a.ausgabe.lautheit({ von_beat: 0, bis_beat: 8, ...d })));
function werk() {
  return async (d) => {
    const teil = (datei, frames) => {
      let spitze = 0;
      if (datei) leseWavF32Bloecke(datei, 65536, (b) => { for (const x of b) spitze = Math.max(spitze, Math.abs(x)); });
      const db = spitze > 0 ? 20 * Math.log10(spitze) : -200;
      const m = structuredClone(FIXTURE.quelle);
      return { stumm: datei === null, spitze_db: datei === null ? -200 : db, rms_db: datei === null ? -200 : db - 3, crest_db: 3, stereo: m.stereo, spektrum: m.spektrum,
        zeitbild: m.zeitbild, spaltenTerz: new Float32Array(30), spalten: m.zeitbild.spalten, frames };
    };
    return { quelle: teil(d.quelle, d.frames[0]) };
  };
}
const klang = (a) => new KlangAnalyse(a.ausgabe, { analysiere: werk(), hinweise: { quelle: () => [], ueberdeckung: () => [] } });
const analyse = (a, d) => ruf(() => mitUmgebung(MISCHUNG(a), () => klang(a).analysiere({ von_beat: 0, bis_beat: 8, ...d })));

test('masterVorStufe: every master stage off and the master fader at 0 dB; nothing without a master chain', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  assert.deepEqual(masterVorStufe(a.projekt()), {});
  await a.aendern(MASTER, 'master chain');
  const m = masterVorStufe(a.projekt());
  const stufe = a.projekt().master.inserts[0];
  assert.equal(m[`ins/${stufe.art}/${stufe.slot}/an`], 0);
  assert.equal(m['pm/fader'], 0);
});

test('B1 proj_lautheit: ohne_master renders every strip without the master stages and says so; the default stays as it was', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  await a.aendern(MASTER, 'master chain');
  const stufe = a.projekt().master.inserts[0], pfad = `ins/${stufe.art}/${stufe.slot}/an`;
  const r0 = await lautheit(a);
  assert.equal(r0.code, 200, JSON.stringify(r0.body));
  assert.equal(r0.body.messpunkt, undefined, 'the default answer has no new field');
  assert.ok(aufrufe(a).every((x) => x.regler['pm/fader'] === 6 && x.regler[pfad] !== 0), 'default: the master chain and its fader are in every render');
  const b = await aufbau(t, { tempo: 120 });
  await b.aendern(MASTER, 'master chain');
  const r = await lautheit(b, { ohne_master: true });
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(r.body.messpunkt, 'vor_master');
  const calls = aufrufe(b);
  assert.ok(calls.length >= 3);
  assert.ok(calls.every((x) => x.regler['pm/fader'] === 0 && x.regler[pfad] === 0), 'every render, the sum included, runs without the master stages');
});

test('B1 proj_lautheit: ohne_master must be true or false', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const r = await lautheit(a, { ohne_master: 'ja' });
  assert.equal(r.code, 400);
  assert.equal(r.body.fehler, 'argument_ungueltig');
  assert.match(r.body.text, /ohne_master/);
});

test('B1 proj_analyse: ohne_master reaches the render of one strip, is part of the cache key and is named in the answer', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  await a.aendern(MASTER, 'master chain');
  const k = klang(a);
  const lauf = (d) => ruf(() => mitUmgebung(MISCHUNG(a), () => k.analysiere({ von_beat: 0, bis_beat: 8, quelle: { art: 'spur', id: 's2' }, ...d })));
  const nach = await lauf({});
  assert.equal(nach.code, 200, JSON.stringify(nach.body));
  assert.equal(nach.body.messpunkt, undefined);
  const vor = await lauf({ ohne_master: true });
  assert.equal(vor.code, 200, JSON.stringify(vor.body));
  assert.equal(vor.body.messpunkt, 'vor_master', 'a cached answer of the default run is not handed out for the other measuring point');
  const calls = aufrufe(a);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].regler['pm/fader'], 6);
  assert.equal(calls[1].regler['pm/fader'], 0);
});

test('B1 proj_analyse: ohne_master must be a boolean', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const r = await analyse(a, { quelle: { art: 'spur', id: 's2' }, ohne_master: 1 });
  assert.equal(r.code, 400);
  assert.match(r.body.text, /ohne_master/);
});

test('B2: the duck changes the measured bass in proj_analyse exactly as in proj_lautheit (the kick feeds the key, is not heard, nothing else differs)', async (t) => {
  const l0 = await aufbau(t, { tempo: 120 }), l1 = await aufbau(t, { tempo: 120 });
  await l1.aendern([DUCK], 'duck');
  const lo = await lautheit(l0), lm = await lautheit(l1);
  const ducktLautheit = nr(lo, 2).lufs_i - nr(lm, 2).lufs_i;
  assert.ok(Math.abs(ducktLautheit - 12) <= 0.3, `proj_lautheit: the bass is ${ducktLautheit} LU lower, 12 expected`);

  const a0 = await aufbau(t, { tempo: 120 }), a1 = await aufbau(t, { tempo: 120 });
  await a1.aendern([DUCK], 'duck');
  const ro = await analyse(a0, { quelle: { art: 'spur', id: 's2' } }), rm = await analyse(a1, { quelle: { art: 'spur', id: 's2' } });
  assert.equal(ro.code, 200, JSON.stringify(ro.body));
  const ducktAnalyse = ro.body.quelle.lautheit.spitze_db - rm.body.quelle.lautheit.spitze_db;
  assert.ok(Math.abs(ducktAnalyse - 12) <= 0.3, `proj_analyse: the bass peak is ${ducktAnalyse} dB lower, 12 expected`);

  const x = aufrufe(a1)[0], y = aufrufe(l1).find((c) => flag(c) === 'spur/1');
  assert.equal(flag(x), 'spur/1', 'proj_analyse lists the key track for the render-only mask, like proj_lautheit');
  assert.equal(x.regler['spur/1/mute'], 0, 'the key track runs');
  assert.deepEqual(x.regler, y.regler, 'both paths hand the core the same controls for the bass');
  for (const c of [x, y]) assert.ok([1, 2].every((n) => c.wiedergabe.spuren.some((s) => s.nr === n)), 'the kick and the bass are in the playback of both');
});

test('B3: the answers carry the seconds the run took (rechenzeit_s)', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const r = await lautheit(a);
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(typeof r.body.rechenzeit_s, 'number');
  assert.ok(r.body.rechenzeit_s >= 0 && r.body.rechenzeit_s < 120);
  const s = await analyse(a, { quelle: { art: 'spur', id: 's2' } });
  assert.equal(s.code, 200, JSON.stringify(s.body));
  assert.equal(typeof s.body.rechenzeit_s, 'number');
});
