// Applying a Surge preset (D30): onto a Surge track (the state goes into the Surge library and the track names it; the parameter map
// is cleared) and onto the bass or melody instrument of the DJ view (klang lade); and saving from a running Surge (von_ziel).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen } from '../http/transport.ts';
import { presetsBereich } from '../presets/area.ts';
import { PresetSpeicher } from '../presets/store.ts';
import { planeAnwendung } from '../presets/apply.ts';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { surgeFxp, surgePatch, BESCHR_SURGE } from './support/surge_fxp.mjs';

const fehler = (grund) => (e) => e.fehler === grund;
const PRESET = { id: 'nutzer:surge/deep', name: 'Deep', geraet: 'surge', werte: {}, klang: 'preset/deep-0123abcd' };

function projektMitSurge(parameter) {
  const r = fuehreListeAus(neuesProjekt('p'), [{ befehl: 'spur_neu', art: 'instrument', name: 'Lead', geraet: { art: 'wirt', name: 'surge', ...(parameter ? { parameter } : {}) } },
    { befehl: 'spur_neu', art: 'instrument', name: 'Acid', geraet: { art: 'intern', name: 'rb338', parameter: {} } }]);
  return r.projekt;
}

test('onto a Surge track: the track names the preset state and keeps no parameter of the old sound', () => {
  const p = projektMitSurge({ a_filter1_cutoff: -10 });
  const spur = p.spuren.find((s) => s.name === 'Lead');
  const plan = planeAnwendung(PRESET, { art: 'spur', spur_id: spur.id }, p);
  assert.equal(plan.weg, 'proj');
  assert.deepEqual(plan.befehle, [{ befehl: 'spur_aendern', spur_id: spur.id, geraet: { art: 'wirt', name: 'surge', slot: spur.geraet.slot, patch: PRESET.klang } }]);
  assert.deepEqual(plan.hinweise, ['regler_zurueckgesetzt']);
  const neu = fuehreListeAus(p, plan.befehle).projekt.spuren.find((s) => s.name === 'Lead');
  assert.deepEqual(neu.geraet, { art: 'wirt', name: 'surge', slot: spur.geraet.slot, patch: PRESET.klang });
  assert.throws(() => planeAnwendung(PRESET, { art: 'spur', spur_id: p.spuren.find((s) => s.name === 'Acid').id }, p), fehler('geraet_passt_nicht'));
  assert.throws(() => planeAnwendung(PRESET, { art: 'insert_neu', strang_id: spur.id }, p), fehler('geraet_passt_nicht'));
});

test('onto the bass or melody instrument: a klang lade of the preset state; other channels are refused', () => {
  assert.deepEqual(planeAnwendung(PRESET, { art: 'kanal', kanal: 'erz/2' }, null), { weg: 'klang', gruppe: 'bass', name: PRESET.klang, uebersprungen: [] });
  assert.deepEqual(planeAnwendung(PRESET, { art: 'kanal', kanal: 'erz/3' }, null), { weg: 'klang', gruppe: 'melodie', name: PRESET.klang, uebersprungen: [] });
  for (const kanal of ['erz/6', 'deck/1']) assert.throws(() => planeAnwendung(PRESET, { art: 'kanal', kanal }, null), fehler('surge_kanal'));
});

// ---- the routes: the state file for the studio, and saving from a running host ------------------------------------------------------
function falscherWirt(t, ordner, gruppe, antwort) {
  const befehle = [];
  const server = net.createServer((c) => {
    let d = '';
    c.on('data', (b) => { d += b; if (!d.endsWith('\n')) return; const befehl = JSON.parse(d); befehle.push(befehl); c.end(`${JSON.stringify(antwort(befehl))}\n`); });
  });
  const sock = path.join(ordner, `wirt-${gruppe}.sock`);
  return new Promise((ok) => server.listen(sock, () => { t.after(() => server.close()); ok(befehle); }));
}

async function stapel(t, o = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const speicher = new PresetSpeicher({ nutzer: path.join(d, 'nutzer'), werk: path.join(d, 'werk') });
  const klaenge = path.join(d, 'klaenge'), stand = { quelle: 'andreas', projekt: o.projekt ?? null, graph: {} };
  const messungen = [];
  const router = new Router();
  let port = 0;
  router.melde(presetsBereich({ log: () => {}, quelle: () => stand.quelle }, { speicher, klaenge: () => klaenge, projekt: () => stand.projekt, graphVon: (k) => stand.graph[k],
    wirtSock: (g) => path.join(d, `wirt-${g}.sock`), surge: async (a) => { messungen.push(a); return { ok: true, lufs: -19.5, spitze_db: o.spitze ?? -3 }; } }));
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
  t.after(() => server.close());
  const post = async (pfad, daten) => { const r = await fetch(`http://127.0.0.1:${port}${pfad}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(daten) }); return { code: r.status, j: await r.json() }; };
  return { d, speicher, klaenge, stand, post, messungen };
}

test('POST /presets/anwenden puts exactly the preset state into the Surge library and names that file', async (t) => {
  const s = await stapel(t);
  const daten = surgeFxp({ cutoff: 5 });
  s.speicher.speichere({ name: 'Deep', geraet: 'surge', werte: {}, beschreibung: BESCHR_SURGE }, { daten });
  const r = await s.post('/presets/anwenden', { id: 'nutzer:surge/deep', ziel: { art: 'kanal', kanal: 'erz/2' } });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.match(r.j.name, /^preset\/deep-[0-9a-f]{8}$/);
  assert.ok(fs.readFileSync(path.join(s.klaenge, `${r.j.name}.fxp`)).equals(daten));
});

test('POST /presets/von_ziel saves the running state of the bass host, byte for byte, and says what it measured', async (t) => {
  const s = await stapel(t);
  const patch = surgePatch({ cutoff: 7, volume: -4 });
  const befehle = await falscherWirt(t, s.d, 'bass', () => ({ ok: true, xml: '', patch_b64: patch.toString('base64') }));
  const r = await s.post('/presets/von_ziel', { ziel: { art: 'kanal', kanal: 'erz/2' }, name: 'Kept Bass', beschreibung: BESCHR_SURGE, tags: ['live'] });
  assert.equal(r.code, 201, JSON.stringify(r.j));
  assert.deepEqual(befehle, [{ befehl: 'zustand' }]);
  const p = s.speicher.lies('nutzer', 'surge', 'kept-bass');
  assert.ok(s.speicher.zustandVon('nutzer', p).subarray(60).equals(patch), 'the patch the host plays, unchanged');
  assert.equal(r.j.spitze_db, -3);
  assert.deepEqual(r.j.hinweise ?? [], []);
  assert.equal(s.messungen[0].cmd, 'measure');
});

test('a running sound that passes -1 dBFS under stress is saved as heard, with a warning', async (t) => {
  const s = await stapel(t, { spitze: 2.5 });
  await falscherWirt(t, s.d, 'melodie', () => ({ ok: true, patch_b64: surgePatch({}).toString('base64') }));
  const r = await s.post('/presets/von_ziel', { ziel: { art: 'kanal', kanal: 'erz/3' }, name: 'Hot', beschreibung: BESCHR_SURGE });
  assert.equal(r.code, 201);
  assert.deepEqual(r.j.hinweise, ['pegel_spitze']);
  assert.equal(r.j.spitze_db, 2.5);
});

test('von_ziel on a Surge track asks the host of its slot; a graph on the channel or a silent host is refused', async (t) => {
  const p = projektMitSurge();
  const spur = p.spuren.find((x) => x.name === 'Lead');
  const s = await stapel(t, { projekt: p });
  const befehle = await falscherWirt(t, s.d, `arr${spur.geraet.slot}`, () => ({ ok: true, patch_b64: surgePatch({}).toString('base64') }));
  assert.equal((await s.post('/presets/von_ziel', { ziel: { art: 'spur', spur_id: spur.id }, name: 'From Track', beschreibung: BESCHR_SURGE })).code, 201);
  assert.equal(befehle.length, 1);
  s.stand.graph['erz/2'] = 'synth-poly';
  const graph = await s.post('/presets/von_ziel', { ziel: { art: 'kanal', kanal: 'erz/2' }, name: 'Graph', beschreibung: BESCHR_SURGE });
  assert.equal(graph.j.fehler, 'kein_surge');
  const tot = await s.post('/presets/von_ziel', { ziel: { art: 'kanal', kanal: 'erz/3' }, name: 'Dead', beschreibung: BESCHR_SURGE });
  assert.equal(tot.code, 409);
  assert.equal(tot.j.fehler, 'wirt');
});
