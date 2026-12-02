// Judgement view: POST /proj/analyse {urteil: true} as a flow (areas/proj/sound_verdict.ts + Ausgabe.rendereStreifen) against the S2 integration and the
// render double of proj_analysis_flow.test.mjs. The measuring is a stand-in: this file checks what is rendered, that the project is copied and left
// alone and what the answer carries; the findings themselves are in ear_verdict.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { aufbau } from './support/output_setup.mjs';
import { alsAntwort } from '../areas/proj/output.ts';
import { KlangAnalyse } from '../areas/proj/sound_analysis.ts';

async function ruf(f) { try { return { code: 200, body: await f() }; } catch (e) { return alsAntwort(e); } }
const mitUmgebung = async (werte, f) => {
  const alt = {};
  for (const [k, v] of Object.entries(werte)) { alt[k] = process.env[k]; process.env[k] = v; }
  try { return await f(); } finally { for (const [k, v] of Object.entries(alt)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};
const protokollDatei = (a) => path.join(a.tmp, 'render.jsonl');
const renderAufrufe = (a) => (fs.existsSync(protokollDatei(a)) ? fs.readFileSync(protokollDatei(a), 'utf8').trim().split('\n').map((z) => JSON.parse(z)) : []);
const MISCHUNG = (a) => ({ RENDER_ATTRAPPE_MISCHUNG: '1', RENDER_ATTRAPPE_PROTOKOLL: protokollDatei(a) });

const SPALTEN = 90;
function messung(stumm, i) {
  const terz = new Float32Array(SPALTEN * 30).fill(-45 - i);
  const tief = new Float32Array(SPALTEN * 2);
  for (let c = 0; c < SPALTEN; c++) { tief[2 * c] = 1; tief[2 * c + 1] = -45 - i; }
  return { stumm, spitze_db: -6, rms_db: -20, crest_db: 14, spalten: SPALTEN, spaltenTerz: terz, spaltenTief: tief,
    zeitbild: { spalten: SPALTEN, zeilen: 120, sek_je_spalte: 2048 / 48000 } };
}
function klang(a, mitschrift) {
  return new KlangAnalyse(a.ausgabe, {
    analysiereViele: async (dateien, frames) => { mitschrift.dateien = dateien; mitschrift.frames = frames; return dateien.map((d, i) => messung(d === null, i)); },
  });
}

test('urteil renders every sounding track and the master once and answers a view that is marked as not heard', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const m = {};
  const r = await mitUmgebung(MISCHUNG(a), () => ruf(() => klang(a, m).analysiere({ urteil: true, von_beat: 0, bis_beat: 8, takte_je_block: 1 })));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  const spuren = a.ausgabe.klingendeSpuren(0, 8);
  assert.ok(spuren.length >= 2);
  assert.equal(r.body.gehoert, false);
  assert.equal(r.body.anzahl, spuren.length);
  assert.deepEqual(r.body.rollen.map((x) => x.id), spuren.map((s) => s.id));
  assert.equal(r.body.takte_je_block, 1);
  assert.equal(r.body.abschnitte.length, 2);
  assert.equal(m.dateien.length, spuren.length + 1, 'every track and the master are measured');
  assert.equal(renderAufrufe(a).length, spuren.length + 1, 'one render per track and one for the master');
  assert.equal(r.body.rev, a.projekt().rev, 'the answer belongs to the rev that stands now; the view itself writes nothing');
  assert.ok(Array.isArray(r.body.zeilen) && Array.isArray(r.body.ungeprueft) && typeof r.body.grenze === 'string');
});

test('urteil refuses unknown fields, urteil false, a bad block length and a bad range', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const k = klang(a, {});
  const fehler = async (d) => { const r = await ruf(() => k.analysiere(d)); return [r.code, r.body.fehler]; };
  assert.deepEqual(await fehler({ urteil: true, quelle: { art: 'master' } }), [400, 'argument_ungueltig']);
  assert.deepEqual(await fehler({ urteil: false }), [400, 'argument_ungueltig']);
  assert.deepEqual(await fehler({ urteil: true, takte_je_block: 0 }), [400, 'argument_ungueltig']);
  assert.deepEqual(await fehler({ urteil: true, takte_je_block: 1.5 }), [400, 'argument_ungueltig']);
  assert.deepEqual(await fehler({ urteil: true, takte_je_block: 65 }), [400, 'argument_ungueltig']);
  assert.equal((await fehler({ urteil: true, von_beat: 8, bis_beat: 4 }))[0], 400);
});
