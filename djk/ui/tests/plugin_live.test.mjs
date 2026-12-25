// The plugin instrument in a LIVE host (bass/melodie): parameter list, direct writes, the stepped ramp over bars and its cancel rule,
// against a mock host on a real Unix socket (the protocol of the production plugin hosts: info, params, params_setzen).
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LivePlugin } from '../areas/live/plugin_live.ts';

async function attrappe(t, start = { 0: 0.5, 1: 0.25, 2: 1 }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-live-'));
  const sock = path.join(dir, 'wirt-bass.sock');
  const werte = { ...start }, schreibungen = [];
  const s = net.createServer((c) => {
    let d = '';
    c.on('data', (b) => {
      d += b;
      if (!d.endsWith('\n')) return;
      const b0 = JSON.parse(d); d = '';
      let r = { ok: true };
      if (b0.befehl === 'info') r = { ok: true, name: 'Vital', parameter: Object.keys(werte).map((i) => ({ index: Number(i), name: `P${i}`, min: 0, max: 1, vorgabe: 0, einheit: '' })) };
      else if (b0.befehl === 'params') r = { ok: true, werte: { ...werte } };
      else if (b0.befehl === 'params_setzen') {
        const unbekannt = Object.keys(b0.werte).find((k) => !(k in werte));
        if (unbekannt !== undefined) r = { ok: false, fehler: 'param_unbekannt', index: unbekannt };
        else { Object.assign(werte, b0.werte); schreibungen.push({ zeit: stand.jetzt, werte: { ...b0.werte } }); }
      }
      c.end(JSON.stringify(r) + '\n');
    });
  });
  await new Promise((ok) => s.listen(sock, ok));
  t.after(() => { s.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const stand = { jetzt: 0, beat: 100, bpm: 120, art: 'plugin', gestoppt: false, sperre: null, poll: 0, beiPoll: null };
  const lp = new LivePlugin({
    sock: (g, befehl, ms) => import('../plugins/hostverwaltung.ts').then((m) => m.sockAnfrage(sock, befehl, ms)),
    status: () => (stand.art === null ? null : { art: stand.art, kennung: 'vst3:/x/Vital.vst3#Vital' }),
    kern: { uhr: () => ({ beat: stand.beat, bpm: stand.bpm }), laeuft: () => true },
    proTakt: () => 4, sperre: () => stand.sperre, kiGestoppt: () => stand.gestoppt, abbruchZahl: () => stand.abbrueche ?? 0,
    rampe: {
      jetzt: () => stand.jetzt,
      warte: async (ms) => {
        stand.poll++; stand.jetzt += ms; stand.beat += (ms / 1000) * (stand.bpm / 60);
        if (stand.beiPoll) await stand.beiPoll(stand.poll);
        await new Promise((r) => setTimeout(r, 2));   // lets the socket answers interleave with the virtual clock
      },
    },
  });
  return { lp, werte, schreibungen, stand };
}
const fehler = async (p) => { try { await p; } catch (e) { return e; } assert.fail('expected a refusal'); };

test('parameter: the list joins the host values; a host that is not a plugin is kein_plugin, no host is host_fehlt, another group is refused', async (t) => {
  const { lp, stand } = await attrappe(t);
  const r = await lp.parameter('bass');
  assert.equal(r.code, 200);
  assert.equal(r.j.plugin, 'Vital');
  assert.deepEqual(r.j.parameter.map((x) => [x.index, x.wert]), [[0, 0.5], [1, 0.25], [2, 1]]);
  stand.art = 'lv2';
  assert.equal((await fehler(lp.parameter('bass'))).grund, 'kein_plugin');
  stand.art = null;
  assert.equal((await fehler(lp.parameter('bass'))).grund, 'host_fehlt');
  assert.equal((await fehler(lp.parameter('erz2'))).code, 400);
});

test('param: a direct write is clamped and reaches the host; unknown index, bad value and bad takte are refused; Stop Cypher blocks Cypher only', async (t) => {
  const { lp, werte, stand, schreibungen } = await attrappe(t);
  const r = await lp.param('bass', { werte: { 0: 1.7, 1: -3 } }, 'cypher');
  assert.deepEqual([r.code, r.j.werte], [200, { 0: 1, 1: 0 }]);
  assert.deepEqual([werte[0], werte[1]], [1, 0]);
  assert.equal((await fehler(lp.param('bass', { werte: { 9: 0.5 } }, 'cypher'))).grund, 'param_unbekannt');
  assert.equal((await fehler(lp.param('bass', { werte: { 0: 'x' } }, 'cypher'))).code, 400);
  assert.equal((await fehler(lp.param('bass', { werte: {} }, 'cypher'))).code, 400);
  for (const takte of [0, 65, 1.5, '4']) assert.equal((await fehler(lp.param('bass', { werte: { 0: 0.5 }, takte }, 'cypher'))).code, 400, `takte ${takte}`);
  const n = schreibungen.length;
  stand.sperre = { fehler: 'ki_gestoppt' };
  assert.equal((await fehler(lp.param('bass', { werte: { 0: 0.5 } }, 'cypher'))).grund, 'ki_gestoppt');
  assert.equal((await lp.param('bass', { werte: { 0: 0.5 } }, 'andreas')).code, 200);
  assert.equal(schreibungen.length, n + 1, 'only the human write went out');
});

test('ramp: answers at once, steps at most 30 values per second, ends exactly on the target', async (t) => {
  const { lp, werte, schreibungen, stand } = await attrappe(t, { 0: 0.2, 1: 1 });
  const r = await lp.param('bass', { werte: { 0: 0.8, 1: 0.4 }, takte: 1 }, 'cypher');
  assert.deepEqual([r.code, r.j.ok, r.j.rampe, r.j.takte, r.j.von], [200, true, true, 1, { 0: 0.2, 1: 1 }]);
  assert.equal(schreibungen.length, 0, 'the answer comes before the first step');
  await lp.warteRampen();
  assert.ok(schreibungen.length >= 12 && schreibungen.length <= 17, `${schreibungen.length} steps for one bar at 120 bpm`);
  const proSekunde = new Map();
  for (const s of schreibungen) proSekunde.set(Math.floor(s.zeit / 1000), (proSekunde.get(Math.floor(s.zeit / 1000)) ?? 0) + 1);
  assert.ok([...proSekunde.values()].every((n) => n <= 30), 'at most 30 writes per second');
  const reihe = schreibungen.map((s) => s.werte[0]);
  assert.ok(reihe.every((v, i) => i === 0 || v >= reihe[i - 1]), 'monotone');
  assert.deepEqual([werte[0], werte[1]], [0.8, 0.4]);
  assert.deepEqual(lp.laufend(), []);
  assert.ok(stand.poll > 0);
});

test('ramp: a new write on a parameter of a running ramp takes it out; the other parameter goes on to its target; a ramp with nothing left ends', async (t) => {
  const { lp, werte, stand } = await attrappe(t, { 0: 0, 1: 0, 2: 0 });
  stand.beiPoll = async (n) => { if (n === 30) await lp.param('bass', { werte: { 0: 0.05 } }, 'andreas'); };
  await lp.param('bass', { werte: { 0: 1, 1: 1 }, takte: 2 }, 'cypher');
  await lp.warteRampen();
  assert.equal(werte[0], 0.05, 'the cancelled parameter keeps the new write');
  assert.equal(werte[1], 1, 'the other one reached its target');
  // both taken out: the ramp ends early, nothing is written afterwards
  stand.poll = 0; stand.beiPoll = async (n) => { if (n === 10) await lp.param('bass', { werte: { 1: 0.3, 2: 0.3 } }, 'andreas'); };
  await lp.param('bass', { werte: { 1: 0.9, 2: 0.9 }, takte: 4 }, 'cypher');
  await lp.warteRampen();
  assert.deepEqual([werte[1], werte[2]], [0.3, 0.3]);
  assert.ok(stand.poll < 40, `the ramp ended with the last parameter taken out (${stand.poll} polls, 4 bars would be 400)`);
});

test('ramp: Stop Cypher ends a ramp of Cypher without writing the end value', async (t) => {
  const { lp, werte, stand } = await attrappe(t, { 0: 0 });
  stand.beiPoll = async (n) => { if (n === 20) stand.gestoppt = true; };
  await lp.param('bass', { werte: { 0: 1 }, takte: 1 }, 'cypher');
  await lp.warteRampen();
  assert.ok(werte[0] < 1, `stopped at ${werte[0]}`);
});

test('ramp: the abort of Cypher (abbrechen) ends a ramp of Cypher, not one of the human', async (t) => {
  for (const quelle of ['cypher', 'andreas']) {
    const { lp, werte, stand } = await attrappe(t, { 0: 0 });
    stand.beiPoll = async (n) => { if (n === 20) stand.abbrueche = 1; };
    await lp.param('bass', { werte: { 0: 1 }, takte: 1 }, quelle);
    await lp.warteRampen();
    assert.equal(werte[0] < 1, quelle === 'cypher', `${quelle}: ${werte[0]}`);
  }
});
