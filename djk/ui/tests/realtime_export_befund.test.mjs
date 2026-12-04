// Acceptance run 2026-12-04 (C5): the real-time export answered `ueber_decke: false, limiter_db_max: 0` for a file that peaks at +12.5 dBFS, and an export
// started right after a host stage was set was refused with host_fehlt "not ready (startet)" for about 12 s.
// Now: ueber_decke comes from the measured peak against the limiter ceiling (kern.toml limiter_dbtp, default -1.0 dBTP: the rule of the offline render),
// limiter_db_max is not known in real time and is left out, and a host that is still starting is waited for (bounded) before the refusal.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { aufbau } from './support/output_setup.mjs';
import { alsAntwort } from '../areas/proj/output.ts';

const ruf = async (f) => { try { return { code: 200, body: await f() }; } catch (e) { return alsAntwort(e); } };
const PLUGIN = { format: 'vst3', pfad: '/x/Fake.vst3', uid: 'ABCDEF0123456789ABCDEF0123456789' };
const KEIN_HOST = { abhaengig: { insert: async () => ({ code: 1, aus: '', fehler: 'test: no host' }), sock: async () => { throw new Error('test: no socket'); } } };

// `wert`: the sample value every sample of the raw capture holds (the stand-in core writes float32 stereo)
async function mitHost(t, { wert = 0, opt = {}, status = () => 'bereit' } = {}) {
  const a = await aufbau(t, { tempo: 120, host: KEIN_HOST, opt });
  await a.vorbei([{ befehl: 'insert_setzen', strang_id: 's2', pos: 0, art: 'host', plugin: PLUGIN }]);
  const id = a.projekt().spuren.find((s) => s.id === 's2').inserts[0].id;
  const t0 = Date.now() - 5000;
  a.zugang.hostLage = () => [{ insert_id: id, h: 1, status: status() }];
  a.zugang.hostGesundAlterMs = () => Date.now() - t0;
  const sende = a.ctx.sende;
  a.ctx.sende = (adresse, felder) => {
    if (adresse !== '/k/arr/export_lauf') return sende(adresse, felder);
    const nr = ++a.zustand.id;
    a.zustand.quittungen.set(nr, { status: 1, grund: '' });
    setTimeout(() => {
      const n = Math.round((felder.bis_beat - felder.von_beat) * 60 / 120 * 48000);
      const puffer = Buffer.alloc(n * 8);
      for (let i = 0; i < n * 2; i++) puffer.writeFloatLE(wert, i * 4);
      fs.writeFileSync(felder.pfad, puffer, { flag: 'wx' });
      a.vomKern('/e/export_lauf', { frames: BigInt(n), spitze: Math.abs(wert), luecken: 0, ungesund: 0, grund: '' });
      a.arrMeldung();
    }, 20);
    return nr;
  };
  return a;
}

test('real-time export: a file that peaks above the ceiling says ueber_decke true and names no limiter figure', async (t) => {
  const a = await mitHost(t, { wert: 4 });                    // +12 dBFS
  const r = await ruf(() => a.ausgabe.exportiere({}));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.ok(r.body.spitze_db > 11.9, String(r.body.spitze_db));
  assert.equal(r.body.ueber_decke, true);
  assert.equal(r.body.echtzeit, true);
  assert.ok(!('limiter_db_max' in r.body), 'the real-time path cannot know the limiter reduction: no number');
});

test('real-time export: a file under the ceiling says ueber_decke false; the ceiling follows limiterDbtp', async (t) => {
  const leise = await ruf(async () => (await mitHost(t, { wert: 0.5 })).ausgabe.exportiere({}));   // -6 dBFS
  assert.equal(leise.body.ueber_decke, false, JSON.stringify(leise.body));
  const knapp = await mitHost(t, { wert: 0.95, opt: { limiterDbtp: () => -1 } });                 // -0.45 dBFS, above -1.0
  assert.equal((await ruf(() => knapp.ausgabe.exportiere({}))).body.ueber_decke, true);
  const hoch = await mitHost(t, { wert: 0.95, opt: { limiterDbtp: () => 0 } });
  assert.equal((await ruf(() => hoch.ausgabe.exportiere({}))).body.ueber_decke, false);
});

test('real-time export: a peak exactly on the ceiling is not over it, as in the offline render (float comparison, strictly greater)', async (t) => {
  const decke = Math.fround(10 ** (-1 / 20));   // the offline rule: peak > float(10^(dbtp/20)), in float
  const auf = await mitHost(t, { wert: decke, opt: { limiterDbtp: () => -1 } });
  assert.equal((await ruf(() => auf.ausgabe.exportiere({}))).body.ueber_decke, false);
  const drueber = await mitHost(t, { wert: Math.fround(decke * 1.0001), opt: { limiterDbtp: () => -1 } });
  assert.equal((await ruf(() => drueber.ausgabe.exportiere({}))).body.ueber_decke, true);
});

test('real-time export: a host that is still starting is waited for, then the export runs', async (t) => {
  const bereitAb = Date.now() + 400;
  const a = await mitHost(t, { opt: { hostWarteMs: 5000 }, status: () => (Date.now() < bereitAb ? 'startet' : 'bereit') });
  const r = await ruf(() => a.ausgabe.exportiere({}));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.ok(Date.now() >= bereitAb, 'it waited');
});

test('real-time export: a host that stays in startet is refused host_fehlt after the bound; fehlt and ausfall are refused at once', async (t) => {
  const a = await mitHost(t, { opt: { hostWarteMs: 300 }, status: () => 'startet' });
  const t0 = Date.now();
  const r = await ruf(() => a.ausgabe.exportiere({}));
  assert.equal(r.code, 409); assert.equal(r.body.fehler, 'host_fehlt'); assert.match(r.body.text, /not ready \(startet\)/);
  assert.ok(Date.now() - t0 >= 280 && Date.now() - t0 < 2500, `waited ${Date.now() - t0} ms`);
  const b = await mitHost(t, { opt: { hostWarteMs: 5000 }, status: () => 'fehlt' });
  const t1 = Date.now();
  const r2 = await ruf(() => b.ausgabe.exportiere({}));
  assert.equal(r2.body.fehler, 'host_fehlt');
  assert.ok(Date.now() - t1 < 1000, 'a stopped host is not waited for');
});

test('real-time export: the stop of the server ends the wait for a starting host', async (t) => {
  const a = await mitHost(t, { opt: { hostWarteMs: 20000 }, status: () => 'startet' });
  const lauf = ruf(() => a.ausgabe.exportiere({}));
  setTimeout(() => a.ausgabe.schliesse(), 150);
  const t0 = Date.now();
  const r = await lauf;
  assert.notEqual(r.code, 200);
  assert.ok(Date.now() - t0 < 3000, `ended after ${Date.now() - t0} ms`);
});
