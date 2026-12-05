// Tempo map task 10: the render call sites, the strip stamp, freeze and the analysis answers follow the map (fake render, no core).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { aufbau } from './support/output_setup.mjs';
import { protokollDatei, renderAufrufe } from './support/render_aufrufe.mjs';
import { alsAntwort } from '../areas/proj/output.ts';
import { rendereProjektDatei } from '../project/render_file.ts';
import { neuesProjekt } from '../project/model.ts';
import { kurvenFenster, kurvenReihe } from '../areas/proj/loudness_kurve.ts';
import { KARTEN_TEXT } from './support/tempo_texte.mjs';
import { dauerSek } from '../public/production/tempo_map.js';
import { tmpOrdner } from './support/project.mjs';

const KARTE = [{ beat: 4, bpm: 90 }];
const bpmArg = (x) => Number(x.argv[x.argv.indexOf('--bpm') + 1]);
const mitUmgebung = async (werte, f) => {
  const alt = {};
  for (const [k, v] of Object.entries(werte)) { alt[k] = process.env[k]; process.env[k] = v; }
  try { return await f(); } finally { for (const [k, v] of Object.entries(alt)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};
const setzeKarte = async (a, eintraege = KARTE) => {
  const r = await a.s.aendern({ rev: a.projekt().rev, label: 'Map', befehle: [{ befehl: 'tempo_karte_setzen', eintraege }] }, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
};
const ruf = async (f) => { try { return { code: 200, body: await f() }; } catch (e) { return alsAntwort(e); } };

// a fake render program that logs its arguments
const FAKE = `#!/usr/bin/env node
import fs from 'node:fs';
const a = process.argv.slice(2);
const wert = (k) => a[a.indexOf(k) + 1];
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(a) + '\\n');
const n = 4800, daten = Buffer.alloc(n * 8), k = Buffer.alloc(44);
k.write('RIFF', 0, 'latin1'); k.writeUInt32LE(36 + daten.length, 4); k.write('WAVEfmt ', 8, 'latin1'); k.writeUInt32LE(16, 16);
k.writeUInt16LE(3, 20); k.writeUInt16LE(2, 22); k.writeUInt32LE(48000, 24); k.writeUInt32LE(48000 * 8, 28); k.writeUInt16LE(8, 32); k.writeUInt16LE(32, 34);
k.write('data', 36, 'latin1'); k.writeUInt32LE(daten.length, 40);
fs.writeFileSync(wert('--aus'), Buffer.concat([k, daten]));
process.stdout.write(JSON.stringify({ datei: wert('--aus'), frames: n, spitze_db: -200, regler_quelle: 'projekt', abgriff: 'produktion', ueber_decke: false, limiter_db_max: 0 }) + '\\n');
`;
async function dateiRender(t, projekt, von, bis) {
  const d = tmpOrdner(t, 'djk-tempo-render-');
  const prog = path.join(d, 'fake.mjs'), log = path.join(d, 'log.jsonl');
  fs.writeFileSync(prog, FAKE, { mode: 0o755 });
  await mitUmgebung({ CYPHERDJ_RENDER: prog, FAKE_LOG: log }, () => rendereProjektDatei({ projekt, ziel: path.join(d, 'o.wav'), vonBeat: von, bisBeat: bis,
    arbeitsOrdner: path.join(d, 'arbeit') }));
  return JSON.parse(fs.readFileSync(log, 'utf8').trim().split('\n').at(-1));
}

test('render_datei: the render gets the tempo at the start beat under a map, the base tempo without one', async (t) => {
  const p = neuesProjekt('t'); p.tempo_bpm = 120;
  assert.equal((await dateiRender(t, p, 8, 12))[7], '120', 'without a map: the base tempo as before');
  p.tempo_karte = KARTE;
  const bei0 = await dateiRender(t, p, 0, 4), bei8 = await dateiRender(t, p, 8, 12);
  assert.equal(bei0[bei0.indexOf('--bpm') + 1], '120');
  assert.equal(bei8[bei8.indexOf('--bpm') + 1], '90');
});

test('lautheit under a map: the render of every strip starts at the tempo of the start beat; without a map the arguments are the old ones', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const env = { RENDER_ATTRAPPE_PROTOKOLL: protokollDatei(a) };
  const ohne = await mitUmgebung(env, () => ruf(() => a.ausgabe.lautheit({ von_beat: 8, bis_beat: 16 })));
  assert.equal(ohne.code, 200, JSON.stringify(ohne.body));
  assert.ok(renderAufrufe(a).length > 0 && renderAufrufe(a).every((x) => bpmArg(x) === 120));
  fs.rmSync(protokollDatei(a));
  await setzeKarte(a);
  const vorher = a.freezes().length;   // the run without a map froze s3
  // a Surge track with sounding notes would be frozen at the base tempo: refused under a map, nothing sent
  const roh = await mitUmgebung(env, () => ruf(() => a.ausgabe.lautheit({ von_beat: 8, bis_beat: 16 })));
  assert.equal(roh.code, 409, JSON.stringify(roh.body));
  assert.equal(roh.body.fehler, 'tempo_karte');
  assert.equal(a.freezes().length, vorher, 'no freeze sent under a map');
  assert.equal(renderAufrufe(a).length, 0, 'nothing rendered');
  // with that track moved to the internal engine nothing needs a freeze and the render follows the map
  const r2 = await a.s.aendern({ rev: a.projekt().rev, label: 'Intern', befehle: [{ befehl: 'spur_aendern', spur_id: 's3', geraet: { art: 'intern' } }] }, 'andreas');
  assert.equal(r2.code, 200, JSON.stringify(r2.j));
  const mit = await mitUmgebung(env, () => ruf(() => a.ausgabe.lautheit({ von_beat: 8, bis_beat: 16 })));
  assert.equal(mit.code, 200, JSON.stringify(mit.body));
  assert.equal(a.freezes().length, vorher);
  assert.ok(renderAufrufe(a).length > 0 && renderAufrufe(a).every((x) => bpmArg(x) === 90), 'tempo at beat 8 is 90');
});

test('freeze under a map is refused with the text before anything else', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  await setzeKarte(a);
  const r = await ruf(() => a.ausgabe.freeze({ spur_id: 's3', an: true }));
  assert.equal(r.code, 409, JSON.stringify(r.body));
  assert.equal(r.body.fehler, 'tempo_karte');
  assert.equal(r.body.text, KARTEN_TEXT.freeze);
  assert.equal(a.freezes().length, 0);
  assert.equal(a.protokoll.reihenfolge.includes('sperre'), false, 'no lock taken, nothing sent');
});

test('the strip stamp carries the map only when one is set', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const ohne = a.ausgabe.sicht(a.projekt(), 's3');
  assert.match(ohne, /@120$/);
  await setzeKarte(a);
  const mit = a.ausgabe.sicht(a.projekt(), 's3');
  assert.equal(mit, `${ohne}@${JSON.stringify(KARTE)}`);
});

test('analysis pre-check and strips carry tempo_karte when set, nothing when not', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const q = { quelle: { art: 'spur', id: 's2' } };
  const v0 = a.ausgabe.analyseVorpruefung(q);
  assert.equal('tempo_karte' in v0, false);
  assert.equal(v0.tempo_bpm, 120);
  await setzeKarte(a);
  const v1 = a.ausgabe.analyseVorpruefung(q);
  assert.deepEqual(v1.tempo_karte, KARTE);
  assert.equal(v1.tempo_bpm, 120, 'the base tempo stays');
  const env = { RENDER_ATTRAPPE_PROTOKOLL: protokollDatei(a) };
  const r = await mitUmgebung(env, () => a.ausgabe.rendereStreifen([{ art: 'spur', id: 's2' }], 0, 16, true, async (x) => x));
  assert.deepEqual(r.tempo_karte, KARTE);
  assert.equal(r.tempo_bpm, 120);
});

test('kurvenReihe: window edges in seconds go through the map; without a map the old expression', () => {
  const k = kurvenFenster(1, [4, 4], 0, 8);
  // a loud frame at 4.1 s only: the second window (beats 4..8) ends at 4.0 s on one tempo, at about 4.57 s under the map
  const frames = Array.from({ length: 100 }, (_, i) => ({ t: (i + 1) / 10, m: -30, tp: i === 40 ? -3 : -30 }));
  const alt = kurvenReihe(frames, k, 0, undefined, 120), neu = kurvenReihe(frames, k, 0, KARTE, 120);
  assert.deepEqual(alt.true_peak, [-30, -30]);
  assert.deepEqual(kurvenReihe(frames, k, 0, [], 120), alt);
  assert.deepEqual(neu.true_peak, [-30, -3]);
  assert.equal(dauerSek(KARTE, 120, 0, 4), 2, 'the step starts after beat 4');
});
