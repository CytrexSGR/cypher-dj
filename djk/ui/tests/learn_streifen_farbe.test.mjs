// ADR 050: GET /lernen gives the rows of a mixer strip in front (group, return, master) the box and the fixed family colour of their strip box, so the Launch Control 3 LEDs
// are no longer white. Same harness as controller_plugin_pages.test.mjs (the real follow and /lernen routes), a project with a group, two returns and a track.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen } from '../http/transport.ts';
import { lernenBereich } from '../areas/learn/area.ts';
import { controllerBereich } from '../areas/controller/sequences.ts';
import { neuerTastenArm } from '../areas/controller/tasten.ts';
import { GeraeteSpeicher, standard } from '../areas/devices/store.ts';
import { ruf } from './support/proj_stack.mjs';

const LK = 'Midi-Bridge:Launchkey Mini MK4 25: MIDI In (capture)', LC3 = 'Midi-Bridge:LC3: MIDI 1 (capture)', LPD = 'Midi-Bridge:LPD8: MIDI 1 (capture)';
const projekt = () => ({ gruppen: [{ id: 'g1', nr: 1, name: 'LOOP 1' }], returns: [{ id: 'r1', nr: 1, name: 'Hall', hall: { an: true } }, { id: 'r2', nr: 2, name: 'Dub' }],
  spuren: [{ id: 's1', nr: 1, name: 'Lead', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'synth-poly', parameter: {} } }], master: {} });

async function aufbau(t, o = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-ctl-plug-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const konfigPfad = path.join(d, 'geraete.json'), ordner = path.join(d, 'controller'), werk = path.join(d, 'werk');
  const speicher = new GeraeteSpeicher(konfigPfad);
  speicher.schreibe({ ...standard(), midi: { profil: null, port: LPD, frei_fuer_cypher: false }, controller: [{ platz: 2, port: LC3, folgen: o.folgen !== false }, { platz: 4, port: LK, folgen: o.folgen !== false }] });
  const st = { projekt: projekt(), bereit: o.bereit !== false };
  const belegt = [];
  const ctx = { sende: () => 1, warteQuittung: async () => ({ status: 3, grund: '' }), quelle: () => 'andreas', kiGestoppt: () => false,
    verteile: () => {}, log: () => {}, baukasten: { geladen: () => ({}) }, projekt: () => st.projekt };
  const lern = lernenBereich(ctx, { ordner, geraeteKonfig: konfigPfad, zeit: { setzen: () => ({}), loeschen: () => {} } });
  lern.ereignis('/zustand/ein', { verbunden: 0x200 });
  const cb = controllerBereich(ctx, lern, { geraeteKonfig: konfigPfad, werk, tasten: neuerTastenArm() });
  const router = new Router();
  router.melde(lern); router.melde(cb);
  let port = 0;
  const server = http.createServer(async (q, a) => {
    const r = router.finde(q.method ?? '', new URL(q.url ?? '/', 'http://127.0.0.1').pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
    await r.handler(q, a, new URL(q.url ?? '/', 'http://127.0.0.1'));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
  t.after(() => server.close());
  const url = `http://127.0.0.1:${port}`;
  const tab = (platz) => lern.speicher.lies().zuordnungen.filter((z) => z.platz === platz).sort((a, b) => a.nr - b.nr);
  return { st, belegt, ctx, tab, get: (p) => ruf(url, 'GET', p), fokus: (b) => ruf(url, 'POST', '/controller/fokus', b), post: (p, b) => ruf(url, 'POST', p, b) };
}

const nachPfad = (j, platz) => Object.fromEntries(j.zuordnungen.filter((e) => e.platz === platz).map((e) => [e.pfad, e]));

test('GET /lernen with a group in front: the sends are yellow, the level is teal, every row has a box and a family (no row stays white)', async (t) => {
  const x = await aufbau(t);
  const a = await x.fokus({ ziel: 'grp:g1' });
  assert.equal(a.code, 200);
  const rows = a.j.fokus.zeilen;
  assert.ok(rows.includes('grp/1/send/1') && rows.includes('grp/1/fader'), rows.join());
  const z = nachPfad((await x.get('/lernen')).j, 2);
  for (const r of rows) assert.ok(z[r]?.familie && z[r].farbe?.length === 3 && Number.isInteger(z[r].box), `${r}: ${JSON.stringify(z[r])}`);
  assert.deepEqual(z['grp/1/send/1'].farbe, [127, 127, 0]);
  assert.deepEqual(z['grp/1/send/2'].farbe, [127, 127, 0], 'the sends are one box');
  assert.deepEqual(z['grp/1/fader'].farbe, [0, 102, 127]);
  assert.deepEqual([z['grp/1/send/1'].box, z['grp/1/fader'].box], [0, 2]);
});

test('GET /lernen with a return in front: the Hall rows are blue, the fader teal; the master gets the level colour', async (t) => {
  const x = await aufbau(t);
  const a = await x.fokus({ ziel: 'ret:r1' });
  assert.equal(a.code, 200);
  const z = nachPfad((await x.get('/lernen')).j, 2);
  const hall = a.j.fokus.zeilen.filter((r) => r.startsWith('ret/1/hall/'));
  assert.ok(hall.length >= 4, hall.join());
  for (const r of hall) assert.deepEqual([z[r].familie, z[r].farbe], ['echo', [0, 0, 127]], r);
  assert.deepEqual([z['ret/1/fader'].familie, z['ret/1/fader'].farbe], ['output', [0, 102, 127]]);
  const m = await x.fokus({ ziel: 'master' });
  assert.equal(m.code, 200);
  assert.deepEqual(nachPfad((await x.get('/lernen')).j, 2)['pm/fader']?.farbe, [0, 102, 127]);
});

test('the cue switch is one function with two row names: spur/<n>/pfl and grp/<n>/cue both sit in the Level box and are teal', async () => {
  const { streifenStelle } = await import('../areas/learn/streifen_box.ts');
  const pfl = streifenStelle('spur/3/pfl'), cue = streifenStelle('grp/1/cue');
  assert.ok(pfl && cue, 'both rows resolve');
  assert.deepEqual([pfl.schema, pfl.box], [cue.schema, cue.box]);
  assert.equal(pfl.box, 2);
});

test('ADR 052: the channel rows of a track (filter, trim, eq, kill) have a strip element, so they show their family colour', async () => {
  const { streifenStelle } = await import('../areas/learn/streifen_box.ts');
  const st = (p) => streifenStelle(p);
  assert.deepEqual([st('spur/3/trim')?.box, st('spur/3/fader')?.box], [2, 2], 'the trim is a Level element');
  assert.equal(st('spur/3/filter')?.schema, 'strip.filter');
  assert.equal(st('spur/3/filter')?.box, 3);
  for (const b of ['tief', 'mitte', 'hoch']) {
    assert.deepEqual([st(`spur/3/eq/${b}`)?.schema, st(`spur/3/eq/${b}`)?.box], ['strip.eq', 4], `eq ${b}`);
    assert.deepEqual([st(`spur/3/kill/${b}`)?.schema, st(`spur/3/kill/${b}`)?.box], ['strip.eq', 4], `kill ${b}`);
  }
  assert.equal(st('spur/3/send/1')?.box, 0, 'the first three boxes keep their index');
  assert.equal(st('spur/3/bk/1'), undefined, 'a Baukasten knob is no strip row');
});

