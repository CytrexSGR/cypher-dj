// Wave 22 B6: an answer that names a file under /dev/shm/cypherdj* says `fluechtig: true` (RAM, gone at djk-stop or a reboot); a file elsewhere
// gets no new field. The helper, the recording routes (start, stand, stop) and the exports (proj_export, real-time and offline files, proj_export_spuren).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { fluechtig, mitFluechtig, FLUECHTIG_TEXT } from '../paths.ts';
import { Router } from '../http/router.ts';
import { json } from '../http/transport.ts';
import { mitschnittBereich } from '../areas/mitschnitt/area.ts';
import { alsAntwort } from '../areas/proj/output.ts';
import { aufbau } from './support/output_setup.mjs';

const RAM = '/dev/shm/cypherdj-z';
const ramOrdner = (t) => {
  fs.mkdirSync(RAM, { recursive: true });
  const d = fs.mkdtempSync(path.join(RAM, 'w22b6-'));
  t.after(() => { fs.rmSync(d, { recursive: true, force: true }); try { fs.rmdirSync(RAM); } catch { /* other files in it */ } });
  return d;
};
const mitUmgebung = async (werte, f) => {
  const alt = {};
  for (const [k, v] of Object.entries(werte)) { alt[k] = process.env[k]; process.env[k] = v; }
  try { return await f(); } finally { for (const [k, v] of Object.entries(alt)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};
const ruf = async (f) => { try { return { code: 200, body: await f() }; } catch (e) { return alsAntwort(e); } };

test('fluechtig(): the RAM folder of any instance and the live one, nothing else', () => {
  for (const p of ['/dev/shm/cypherdj/recordings/a.wav', '/dev/shm/cypherdj-i/recordings/a.wav', '/dev/shm/cypherdj-h', '/dev/shm/cypherdj-h/projekte/x/export/a.wav']) assert.equal(fluechtig(p), true, p);
  for (const p of ['/srv/audio/a.wav', path.join(os.homedir(), 'a.wav'), '/dev/shm/other/a.wav', '/dev/shm/cypherdjx/a.wav', '/tmp/dev/shm/cypherdj-i/a.wav', '/dev/shm/cypherdj-i/../x/a.wav']) assert.equal(fluechtig(p), false, p);
  assert.deepEqual(mitFluechtig('/dev/shm/cypherdj-i/a.wav'), { fluechtig: true });
  assert.deepEqual(mitFluechtig('/srv/audio/a.wav'), {});
  assert.match(FLUECHTIG_TEXT, /in memory \(gone after the studio stops or the machine restarts\)/);
  assert.equal(FLUECHTIG_TEXT.includes('/dev/shm'), false, 'the sentence names no path of this machine');
});

const SKRIPT = `#!/bin/sh
while [ $# -gt 0 ]; do case $1 in --aus) A=$2; shift 2;; --stopp) S=$2; shift 2;; *) shift;; esac; done
printf RIFF > "$A"
echo "setmitschnitt: 10 s, peak -12.5 dBFS" >&2
while [ ! -e "$S" ]; do sleep 0.05; done
printf '{"datei":"x","frames":480000,"ok":true,"ereignisse":[]}' > "$A.json"
`;
async function aufnahme(t, ordner) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mitschnitt-b6-')); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const skript = path.join(d, 'recorder.sh'); fs.writeFileSync(skript, SKRIPT, { mode: 0o755 });
  const { spawn } = await import('node:child_process');
  const einheiten = new Map();
  const laeufer = {
    async start(unit, programm, args, umgebung, logDatei) {
      const log = fs.openSync(logDatei, 'a');
      const e = { code: null, kind: spawn(programm, args, { stdio: ['ignore', 'ignore', log], env: { ...process.env, ...umgebung } }) };
      e.fertig = new Promise((ok) => e.kind.on('exit', (c) => { e.code = c ?? 1; ok(); }));
      fs.closeSync(log); einheiten.set(unit, e);
    },
    async aktiv(unit) { const e = einheiten.get(unit); return !!e && e.code === null; },
    async ende(unit) { const e = einheiten.get(unit); if (e) await e.fertig; return e ? e.code : null; },
    async stopp(unit) { const e = einheiten.get(unit); if (e && e.code === null) { e.kind.kill('SIGTERM'); await e.fertig; } },
  };
  t.after(() => { for (const e of einheiten.values()) if (e.code === null) e.kind.kill('SIGKILL'); });
  const router = new Router();
  router.melde(mitschnittBereich({ log: () => {} }, { ordner: () => ordner, zustandsDatei: path.join(d, 'z.json'), programm: () => skript, instanz: 'c',
    kernDa: () => true, laeufer, anlaufMs: 300, stoppWarteMs: 3000, jetzt: () => new Date(2026, 10, 23, 14, 5, 9) }));
  const s = http.createServer(async (q, a) => { const r = router.finde(q.method ?? '', new URL(q.url ?? '/', 'http://x').pathname); if (!r) return json(a, 404, {}); await r.handler(q, a, new URL(q.url ?? '/', 'http://x')); });
  const port = await new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(s.address().port))); t.after(() => s.close());
  const u = `http://127.0.0.1:${port}/mitschnitt`;
  return { start: async () => (await fetch(`${u}/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json(),
    stand: async () => (await fetch(`${u}/stand`)).json(), stopp: async () => (await fetch(`${u}/stopp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json() };
}

for (const [name, ram] of [['in RAM', true], ['on disk', false]]) {
  test(`mix_aufnahme (start, stand, stopp) ${name}: fluechtig is there exactly when the file lies in /dev/shm/cypherdj*`, async (t) => {
    const ordner = ram ? ramOrdner(t) : fs.mkdtempSync(path.join(os.tmpdir(), 'aufnahmen-b6-'));
    if (!ram) t.after(() => fs.rmSync(ordner, { recursive: true, force: true }));
    const r = await aufnahme(t, ordner);
    const a = await r.start(); assert.equal(a.ok, true, JSON.stringify(a));
    const st = await r.stand(); assert.equal(st.laeuft, true);
    const z = await r.stopp(); assert.equal(z.ok, true, JSON.stringify(z));
    for (const x of [a, st, z]) assert.equal(x.fluechtig, ram ? true : undefined, JSON.stringify(x));
  });
}

test('proj_export (offline file and the real-time path) and proj_export_spuren: fluechtig when the project lies in RAM, no field when it does not', async (t) => {
  const ram = ramOrdner(t);
  const imRam = await mitUmgebung({ TMPDIR: ram }, () => aufbau(t, { tempo: 120 }));
  assert.ok(fluechtig(imRam.tmp), imRam.tmp);
  const env = { RENDER_ATTRAPPE_MISCHUNG: '1', TMPDIR: imRam.tmp };
  const e = await ruf(() => mitUmgebung(env, () => imRam.ausgabe.exportiere({})));
  assert.equal(e.code, 200, JSON.stringify(e.body));
  assert.equal(e.body.fluechtig, true);
  assert.ok(fluechtig(e.body.datei));
  const s = await ruf(() => mitUmgebung(env, () => imRam.ausgabe.exportiereSpuren({ von_beat: 0, bis_beat: 8 })));
  assert.equal(s.code, 200, JSON.stringify(s.body));
  assert.equal(s.body.fluechtig, true);
  const m = await ruf(() => mitUmgebung(env, () => imRam.ausgabe.exportiereMidi({ von_beat: 0, bis_beat: 8 })));
  assert.equal(m.code, 200, JSON.stringify(m.body));
  assert.equal(m.body.fluechtig, true, 'export_midi in RAM says fluechtig');
  assert.ok(fluechtig(m.body.ordner));
  const disk = await aufbau(t, { tempo: 120 });
  assert.ok(!fluechtig(disk.tmp));
  const e2 = await ruf(() => mitUmgebung({ RENDER_ATTRAPPE_MISCHUNG: '1', TMPDIR: disk.tmp }, () => disk.ausgabe.exportiere({})));
  assert.equal(e2.code, 200, JSON.stringify(e2.body));
  assert.equal('fluechtig' in e2.body, false);
  const s2 = await ruf(() => mitUmgebung({ RENDER_ATTRAPPE_MISCHUNG: '1', TMPDIR: disk.tmp }, () => disk.ausgabe.exportiereSpuren({ von_beat: 0, bis_beat: 8 })));
  assert.equal('fluechtig' in s2.body, false);
  const m2 = await ruf(() => mitUmgebung({ TMPDIR: disk.tmp }, () => disk.ausgabe.exportiereMidi({ von_beat: 0, bis_beat: 8 })));
  assert.equal(m2.code, 200, JSON.stringify(m2.body));
  assert.equal('fluechtig' in m2.body, false);
});
