// Journey tours, task 2: the /mitschnitt routes on the real Router with a fake recorder (a shell script) and a fake unit runner; no systemd, no core.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Router } from '../http/router.ts';
import { json } from '../http/transport.ts';
import { mitschnittBereich, beatBeiSample } from '../areas/mitschnitt/area.ts';
import { tmpOrdner } from './support/kit_build.mjs';

const GUT = `#!/bin/sh
while [ $# -gt 0 ]; do case $1 in --aus) A=$2; shift 2;; --stopp) S=$2; shift 2;; *) shift;; esac; done
printf RIFF > "$A"
echo "setmitschnitt: 10 s, peak -12.5 dBFS" >&2
while [ ! -e "$S" ]; do sleep 0.05; done
printf '{"datei":"x","frames":480000,"ok":true,"ereignisse":[{"art":"luecke"},{"art":"luecke"},{"art":"steht"}]}' > "$A.json"
`;
// A recorder that is past its first cut: set.wav became set-01.wav (closed, listed), set-02.wav is open; at the stop both are listed.
const SEGMENTIERT = `#!/bin/sh
while [ $# -gt 0 ]; do case $1 in --aus) A=$2; shift 2;; --stopp) S=$2; shift 2;; *) shift;; esac; done
B=\${A%.wav}; N=\$(basename "$B")
printf RIFF > "$B-01.wav"; printf RIFF > "$B-02.wav"
printf '{"rate":48000,"kanaele":2,"segmente":[{"datei":"%s-01.wav","start_sample":0,"samples":144000}],"gesamt_samples":144000}' "$N" > "$B.segmente.json"
echo "setmitschnitt: 10 s, peak -12.5 dBFS" >&2
while [ ! -e "$S" ]; do sleep 0.05; done
printf '{"rate":48000,"kanaele":2,"segmente":[{"datei":"%s-01.wav","start_sample":0,"samples":144000},{"datei":"%s-02.wav","start_sample":144000,"samples":96000}],"gesamt_samples":240000}' "$N" "$N" > "$B.segmente.json"
printf '{"datei":"x","frames":240000,"ok":true,"ende":"stoppdatei","segmente":["a","b"],"ereignisse":[]}' > "$A.json"
`;
// A recorder that ends by itself (disk nearly full) while the page does not ask.
const PLATTE_VOLL = `#!/bin/sh
while [ $# -gt 0 ]; do case $1 in --aus) A=$2; shift 2;; --stopp) S=$2; shift 2;; *) shift;; esac; done
B=\${A%.wav}; N=\$(basename "$B")
printf RIFF > "$A"
sleep 0.6
printf '{"rate":48000,"kanaele":2,"segmente":[{"datei":"%s.wav","start_sample":0,"samples":480000}],"gesamt_samples":480000}' "$N" > "$B.segmente.json"
printf '{"datei":"x","frames":480000,"ok":true,"ende":"platte_voll","segmente":["x"],"ereignisse":[]}' > "$A.json"
echo "setmitschnitt: less than 2048 MiB free on the disk of $A, stopping" >&2
`;
const KAPUTT = `#!/bin/sh
echo "setmitschnitt: out.wav: writing failed" >&2
exit 5
`;
const KEIN_RING = `#!/bin/sh
echo "setmitschnitt: /dev/shm/x/bus: missing or not a ring of version 1" >&2
exit 3
`;

/** A fake of the unit runner: the unit is a child process; stderr goes to the log file like StandardError=append: does. */
function attrappe() {
  const einheiten = new Map();
  const gestartet = [];
  return {
    gestartet,
    async start(unit, programm, args, umgebung, logDatei) {
      gestartet.push({ unit, programm, args, umgebung });
      const log = fs.openSync(logDatei, 'a');
      const e = { code: null, kind: spawn(programm, args, { stdio: ['ignore', 'ignore', log], env: { ...process.env, ...umgebung } }) };
      e.fertig = new Promise((ok) => e.kind.on('exit', (c) => { e.code = c ?? 1; ok(); }));
      fs.closeSync(log);
      einheiten.set(unit, e);
    },
    async aktiv(unit) { const e = einheiten.get(unit); return !!e && e.code === null; },
    async ende(unit) { const e = einheiten.get(unit); if (e) await e.fertig; return e ? e.code : null; },
    async stopp(unit) { const e = einheiten.get(unit); if (e && e.code === null) { e.kind.kill('SIGTERM'); await e.fertig; } },
    raeume() { for (const e of einheiten.values()) if (e.code === null) e.kind.kill('SIGKILL'); },
  };
}

async function stapel(t, o = {}) {
  const d = tmpOrdner(t, 'mitschnitt-');
  const skript = path.join(d, 'recorder.sh');
  fs.writeFileSync(skript, o.skript ?? GUT, { mode: 0o755 });
  const laeufer = o.laeufer ?? attrappe();
  t.after(() => laeufer.raeume?.());
  let kern = true;
  const log = [];
  const bau = () => mitschnittBereich({ log: (z) => log.push(z) }, {
    ordner: () => path.join(d, 'aufnahmen'), zustandsDatei: path.join(d, 'shm', 'mitschnitt.json'), programm: () => skript,
    instanz: 'c', kernDa: () => kern, laeufer, ...(o.haken ?? {}), anlaufMs: 300, stoppWarteMs: 3000, jetzt: () => new Date(2026, 10, 23, 14, 5, 9), startSidecarMs: 150, ...(o.extra ?? {}),
  });
  const server = (bereich) => {
    const router = new Router();
    router.melde(bereich);
    const s = http.createServer(async (q, a) => {
      const url = new URL(q.url ?? '/', 'http://127.0.0.1');
      const r = router.finde(q.method ?? '', url.pathname);
      if (!r) return json(a, 404, { fehler: 'keine_route' });
      await r.handler(q, a, url);
    });
    return new Promise((ok) => s.listen(0, '127.0.0.1', () => { t.after(() => s.close()); ok(s.address().port); }));
  };
  const rufer = (port) => ({
    stand: async () => { const r = await fetch(`http://127.0.0.1:${port}/mitschnitt/stand`); return { code: r.status, j: await r.json() }; },
    schau: async () => { const r = await fetch(`http://127.0.0.1:${port}/mitschnitt/stand?peek=1`); return { code: r.status, j: await r.json() }; },
    post: async (pfad, body) => { const r = await fetch(`http://127.0.0.1:${port}${pfad}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }); return { code: r.status, j: await r.json() }; },
  });
  const port = await server(bau());
  return { d, laeufer, log, ...rufer(port), setzeKern: (v) => { kern = v; }, neuerBereich: async () => rufer(await server(bau())) };
}

test('start, a second start, stand with the peak, stop with the end numbers, stop again', async (t) => {
  const s = await stapel(t);
  const a = await s.post('/mitschnitt/start', { name: 'mein-set' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.ok, true);
  assert.equal(a.j.datei, path.join(s.d, 'aufnahmen', 'mein-set.wav'));
  assert.equal(s.laeufer.gestartet.length, 1);
  assert.equal(s.laeufer.gestartet[0].unit, 'cypherdj-setmitschnitt-c');
  assert.equal(s.laeufer.gestartet[0].umgebung.CYPHERDJ_INSTANZ, 'c');
  const b = await s.post('/mitschnitt/start', {});
  assert.deepEqual([b.code, b.j.grund, b.j.ok], [409, 'mitschnitt_laeuft', false]);
  assert.match(b.j.text, /already running/);
  assert.equal(s.laeufer.gestartet.length, 1, 'no second unit');
  const st = await s.stand();
  assert.equal(st.j.laeuft, true);
  assert.equal(st.j.datei, a.j.datei);
  assert.equal(st.j.spitze_db, -12.5);
  assert.equal(typeof st.j.sekunden, 'number');
  const z = await s.post('/mitschnitt/stopp');
  assert.equal(z.code, 200, JSON.stringify(z.j));
  assert.deepEqual([z.j.datei, z.j.sekunden, z.j.luecken, z.j.spruenge], [a.j.datei, 10, 2, 0]);
  assert.ok(fs.existsSync(a.j.datei));
  assert.equal((await s.stand()).j.laeuft, false);
  const z2 = await s.post('/mitschnitt/stopp');
  assert.deepEqual([z2.code, z2.j.grund], [409, 'kein_mitschnitt']);
});

test('without a name the file is named after the date and time; an existing name gets a suffix', async (t) => {
  const s = await stapel(t);
  const a = await s.post('/mitschnitt/start');
  assert.equal(path.basename(a.j.datei), '2026-11-23_14-05-09.wav');
  await s.post('/mitschnitt/stopp');
  const b = await s.post('/mitschnitt/start', {});
  assert.equal(path.basename(b.j.datei), '2026-11-23_14-05-09-2.wav', 'the first recording stays');
  await s.post('/mitschnitt/stopp');
});

test('stand before the first peak line has no spitze_db', async (t) => {
  const s = await stapel(t, { skript: GUT.replace('echo "setmitschnitt: 10 s, peak -12.5 dBFS" >&2\n', '') });
  await s.post('/mitschnitt/start', {});
  const st = await s.stand();
  assert.equal(st.j.laeuft, true);
  assert.equal('spitze_db' in st.j, false);
  await s.post('/mitschnitt/stopp');
});

test('a failed write shows in stand, also when other lines follow it; a clean recording has no such field', async (t) => {
  const s = await stapel(t, { skript: GUT.replace('echo "setmitschnitt: 10 s, peak -12.5 dBFS" >&2\n',
    'echo "setmitschnitt: WRITE ERROR at 1200.0 s" >&2\necho "setmitschnitt: 1210 s, peak -12.5 dBFS" >&2\necho "setmitschnitt: ueberlauf at 1211.0 s" >&2\n') });
  await s.post('/mitschnitt/start', {});
  assert.equal((await s.stand()).j.schreibfehler, true);
  await s.post('/mitschnitt/stopp');
  const k = await stapel(t);
  await k.post('/mitschnitt/start', {});
  assert.equal('schreibfehler' in (await k.stand()).j, false);
  await k.post('/mitschnitt/stopp');
});

test('a core reported as not running: 503 kern_fehlt and no unit started', async (t) => {
  const s = await stapel(t);
  s.setzeKern(false);
  const r = await s.post('/mitschnitt/start', {});
  assert.deepEqual([r.code, r.j.grund], [503, 'kern_fehlt']);
  assert.equal(s.laeufer.gestartet.length, 0);
});

test('a recorder that exits 3 right away (no ring) is kern_fehlt too, exit 5 is mitschnitt_fehler with the log line', async (t) => {
  const a = await stapel(t, { skript: KEIN_RING });
  const r = await a.post('/mitschnitt/start', {});
  assert.deepEqual([r.code, r.j.grund], [503, 'kern_fehlt']);
  assert.match(r.j.detail, /not a ring/);
  assert.equal((await a.stand()).j.laeuft, false, 'no state is left behind');
  const b = await stapel(t, { skript: KAPUTT });
  const f = await b.post('/mitschnitt/start', {});
  assert.deepEqual([f.code, f.j.grund], [500, 'mitschnitt_fehler']);
  assert.equal(f.j.detail, 'setmitschnitt: out.wav: writing failed');
  assert.equal((await b.stand()).j.laeuft, false);
});

test('a page restart (a new Bereich over the same state file) sees the running recording and stops it', async (t) => {
  const s = await stapel(t);
  const a = await s.post('/mitschnitt/start', { name: 'neustart' });
  const neu = await s.neuerBereich();
  const st = await neu.stand();
  assert.equal(st.j.laeuft, true);
  assert.equal(st.j.datei, a.j.datei);
  const z = await neu.post('/mitschnitt/stopp');
  assert.equal(z.code, 200, JSON.stringify(z.j));
  assert.equal(z.j.sekunden, 10);
  assert.equal((await s.stand()).j.laeuft, false);
});

test('a stale state file (the unit is gone) is removed and reads as not running', async (t) => {
  const s = await stapel(t);
  fs.mkdirSync(path.join(s.d, 'shm'), { recursive: true });
  const zf = path.join(s.d, 'shm', 'mitschnitt.json');
  fs.writeFileSync(zf, JSON.stringify({ unit: 'cypherdj-setmitschnitt-c', datei: '/x/y.wav', seit: '2026-11-23T00:00:00.000Z', start_ms: 0 }));
  assert.equal((await s.stand()).j.laeuft, false);
  assert.equal(fs.existsSync(zf), false);
});

test('a bad name is 400 name_ungueltig and nothing is started', async (t) => {
  const s = await stapel(t);
  for (const name of ['../x', 'A', '', 'a b', 'x'.repeat(41), 5]) {
    const r = await s.post('/mitschnitt/start', { name });
    assert.deepEqual([r.code, r.j.grund], [400, 'name_ungueltig'], String(name));
    assert.match(r.j.text, /1 to 40 characters/);
  }
  assert.equal(s.laeufer.gestartet.length, 0);
});

test('a recording that has no end file after the stop is mitschnitt_fehler', async (t) => {
  const s = await stapel(t, { skript: GUT.replace(/printf '\{.*\n/, '') });
  await s.post('/mitschnitt/start', {});
  const z = await s.post('/mitschnitt/stopp');
  assert.deepEqual([z.code, z.j.grund], [500, 'mitschnitt_fehler']);
});

test('segment_min: the recorder gets --segment-minuten (60 without the parameter), a value outside 1 to 180 is 400 argument_ungueltig', async (t) => {
  const s = await stapel(t);
  for (const segment_min of [0, 0.5, 181, -3, '60', null, Number.NaN]) {
    const r = await s.post('/mitschnitt/start', { segment_min });
    assert.deepEqual([r.code, r.j.grund], [400, 'argument_ungueltig'], String(segment_min));
    assert.match(r.j.text, /segment_min/);
  }
  assert.equal(s.laeufer.gestartet.length, 0, 'nothing started');
  const a = await s.post('/mitschnitt/start', {});
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const args = s.laeufer.gestartet[0].args;
  assert.equal(args[args.indexOf('--segment-minuten') + 1], '60');
  await s.post('/mitschnitt/stopp');
  const b = await s.post('/mitschnitt/start', { segment_min: 30 });
  assert.equal(b.code, 200, JSON.stringify(b.j));
  const args2 = s.laeufer.gestartet[1].args;
  assert.equal(args2[args2.indexOf('--segment-minuten') + 1], '30');
  assert.equal(args2.includes('--max-minuten'), false, 'the minute cap is gone');
  await s.post('/mitschnitt/stopp');
});

test('stand lists the closed segments and the open one; stopp lists all of them with their length', async (t) => {
  const s = await stapel(t, { skript: SEGMENTIERT });
  const a = await s.post('/mitschnitt/start', { name: 'langes-set' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const roh = path.join(s.d, 'aufnahmen');
  const st = await s.stand();
  assert.deepEqual(st.j.segmente, [
    { datei: path.join(roh, 'langes-set-01.wav'), sekunden: 3 },
    { datei: path.join(roh, 'langes-set-02.wav'), offen: true },
  ]);
  const z = await s.post('/mitschnitt/stopp');
  assert.equal(z.code, 200, JSON.stringify(z.j));
  assert.equal(z.j.sekunden, 5);
  assert.deepEqual(z.j.segmente, [
    { datei: path.join(roh, 'langes-set-01.wav'), sekunden: 3 },
    { datei: path.join(roh, 'langes-set-02.wav'), sekunden: 2 },
  ]);
});

test('a recording that never reached a cut: stand and stopp name the one plain file', async (t) => {
  const s = await stapel(t);
  const a = await s.post('/mitschnitt/start', { name: 'kurz' });
  const st = await s.stand();
  assert.deepEqual(st.j.segmente, [{ datei: a.j.datei, offen: true }]);
  const z = await s.post('/mitschnitt/stopp');
  assert.deepEqual(z.j.segmente, [{ datei: a.j.datei, sekunden: 10 }]);
});

test('a recorder that stopped by itself (disk full): stand says why, once; stopp then has nothing to stop', async (t) => {
  const s = await stapel(t, { skript: PLATTE_VOLL });
  const a = await s.post('/mitschnitt/start', { name: 'voll' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  await new Promise((ok) => setTimeout(ok, 600));
  const st = await s.stand();
  assert.equal(st.j.laeuft, false);
  assert.deepEqual(st.j.beendet, { datei: a.j.datei, ende: 'platte_voll', sekunden: 10, segmente: [{ datei: a.j.datei, sekunden: 10 }] });
  assert.equal('beendet' in (await s.stand()).j, false, 'told once');
  assert.equal((await s.post('/mitschnitt/stopp')).j.grund, 'kein_mitschnitt');
});

// A page that only watches must not take the one-time notice from the page that follows the recording.
test('stand?peek=1 says why a recording ended and takes nothing: the next plain stand still tells it, and calls beiStopp', async (t) => {
  const ruf = [];
  const s = await stapel(t, { skript: PLATTE_VOLL, haken: { beiStopp: (d) => ruf.push(d) } });
  const a = await s.post('/mitschnitt/start', { name: 'voll' });
  await new Promise((ok) => setTimeout(ok, 600));
  for (let i = 0; i < 2; i++) {
    const p = await s.schau();
    assert.deepEqual([p.j.laeuft, p.j.beendet?.ende], [false, 'platte_voll'], `peek ${i + 1}`);
  }
  assert.deepEqual(ruf, []);
  assert.equal((await s.stand()).j.beendet.datei, a.j.datei);
  assert.deepEqual(ruf, [a.j.datei]);
  assert.equal('beendet' in (await s.schau()).j, false);
});

test('a name whose segments exist is not reused after a crash (no end file, the plain name is gone)', async (t) => {
  const s = await stapel(t);
  const roh = path.join(s.d, 'aufnahmen');
  fs.mkdirSync(roh, { recursive: true });
  fs.writeFileSync(path.join(roh, 'abgestuerzt-01.wav'), 'RIFF');
  fs.writeFileSync(path.join(roh, 'abgestuerzt.segmente.json'), '{}');
  const a = await s.post('/mitschnitt/start', { name: 'abgestuerzt' });
  assert.equal(path.basename(a.j.datei), 'abgestuerzt-2.wav');
  assert.equal(fs.readFileSync(path.join(roh, 'abgestuerzt-01.wav'), 'utf8'), 'RIFF', 'the earlier segment is untouched');
  await s.post('/mitschnitt/stopp');
});

test('set journal hooks: beiStart and beiStopp are called once with the WAV path; a recording that ends by itself calls beiStopp once', async (t) => {
  const ruf = [];
  const haken = { beiStart: (d, z) => ruf.push(['start', d, typeof z.start_ms]), beiStopp: (d) => ruf.push(['stopp', d]) };
  const s = await stapel(t, { haken });
  const a = await s.post('/mitschnitt/start', { name: 'haken' });
  assert.deepEqual(ruf, [['start', a.j.datei, 'number']]);
  await s.post('/mitschnitt/stopp');
  assert.deepEqual(ruf, [['start', a.j.datei, 'number'], ['stopp', a.j.datei]]);
  const v = await stapel(t, { skript: PLATTE_VOLL, haken: { beiStopp: (d) => ruf.push(['selbst', d]) } });
  const b = await v.post('/mitschnitt/start', { name: 'voll' });
  await new Promise((ok) => setTimeout(ok, 1200));
  assert.equal((await v.stand()).j.beendet.ende, 'platte_voll');
  await v.stand();
  assert.deepEqual(ruf.filter((r) => r[0] === 'selbst'), [['selbst', b.j.datei]]);
});

test('a throwing hook does not break start or stop, and without hooks the answers are the same', async (t) => {
  const s = await stapel(t, { haken: { beiStart: () => { throw new Error('boom'); }, beiStopp: () => { throw new Error('boom'); } } });
  const a = await s.post('/mitschnitt/start', { name: 'wirft' });
  assert.equal(a.code, 200);
  const z = await s.post('/mitschnitt/stopp');
  assert.deepEqual([z.code, z.j.sekunden], [200, 10]);
  assert.ok(s.log.some((l) => l.typ === 'mitschnitt_haken_fehler'));
});

// A recorder double that writes the start sidecar like cypherdj-setmitschnitt does (after `$SPAET` seconds), then runs until the stop file appears.
const MIT_START = `#!/bin/sh
while [ $# -gt 0 ]; do case $1 in --aus) A=$2; shift 2;; --stopp) S=$2; shift 2;; *) shift;; esac; done
printf RIFF > "$A"
sleep \${SPAET:-0.1}
printf '{"s0":96000,"start_unix_ns":1,"rate":48000}' > "$A.start.json.teil"; mv "$A.start.json.teil" "$A.start.json"
while [ ! -e "$S" ]; do sleep 0.05; done
printf '{"datei":"x","frames":480000,"ok":true,"ereignisse":[]}' > "$A.json"
`;

test('beatBeiSample: segment formula before and after the stamp, with a ramp; unusable stamps give null', () => {
  const uhr = { sample: 480000, beat: 20, bpm: 120 };
  assert.ok(Math.abs(beatBeiSample(uhr, 480000) - 20) < 1e-12);
  assert.ok(Math.abs(beatBeiSample(uhr, 480000 + 48000) - 22) < 1e-9, 'one second later at 120 BPM = two beats');
  assert.ok(Math.abs(beatBeiSample(uhr, 480000 - 24000) - 19) < 1e-9, 'half a second before');
  const rampe = { sample: 0, beat: 0, bpm: 120, bpm_pro_s: 6 };   // 120 + 6 t: beat(2 s) = (240 + 12) / 60
  assert.ok(Math.abs(beatBeiSample(rampe, 96000) - 4.2) < 1e-9);
  assert.ok(beatBeiSample(null, 1) === null);
  assert.ok(beatBeiSample({ sample: NaN, beat: 1, bpm: 120 }, 1) === null);
});

test('start answers s0 and beat_start of the file\'s first sample, not of the moment of the answer', async (t) => {
  // clock stamp 1 s (48000 samples) after s0 = 96000 at 120 BPM: the file starts 2 beats before the stamp's beat
  const s = await stapel(t, { skript: MIT_START, extra: { uhr: () => ({ sample: 144000, beat: 50, bpm: 120 }) } });
  const a = await s.post('/mitschnitt/start', { name: 'beat' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.s0, 96000);
  assert.ok(Math.abs(a.j.beat_start - 48) < 1e-9, `beat_start ${a.j.beat_start}`);
  assert.equal(fs.existsSync(`${a.j.datei}.start.json`), true);
  await s.post('/mitschnitt/stopp');
});

test('start without a core clock answers s0 only; a recorder that writes no sidecar in time answers neither, and still starts', async (t) => {
  const ohneUhr = await stapel(t, { skript: MIT_START });
  const a = await ohneUhr.post('/mitschnitt/start', { name: 'ohne-uhr' });
  assert.deepEqual([a.code, a.j.s0, 'beat_start' in a.j], [200, 96000, false]);
  await ohneUhr.post('/mitschnitt/stopp');
  const spaet = await stapel(t, { skript: MIT_START, extra: { uhr: () => ({ sample: 144000, beat: 50, bpm: 120 }) } });
  process.env.SPAET = '1';
  try {
    const b = await spaet.post('/mitschnitt/start', { name: 'spaet' });
    assert.deepEqual([b.code, b.j.ok, 's0' in b.j, 'beat_start' in b.j], [200, true, false, false]);
  } finally { delete process.env.SPAET; }
  assert.equal((await spaet.stand()).j.laeuft, true);
  await spaet.post('/mitschnitt/stopp');
});

test('a start sidecar left over from an earlier recording is removed before the start and blocks the name', async (t) => {
  const s = await stapel(t, { skript: GUT });
  const ordner = path.join(s.d, 'aufnahmen');
  fs.mkdirSync(ordner, { recursive: true });
  fs.writeFileSync(path.join(ordner, 'alt.wav.start.json'), '{"s0":1}');   // a crashed recording: no end file, no wav
  const a = await s.post('/mitschnitt/start', { name: 'alt' });
  assert.equal(a.j.datei, path.join(ordner, 'alt-2.wav'), 'the name is not reused');
  assert.ok(!('s0' in a.j), 'the double writes no sidecar, so the old s0 must not leak into the answer');
  await s.post('/mitschnitt/stopp');
});

test('a recording of the ear (ohr-<time>) makes way for a real one; a second ear start and a recording of the human are never taken over', async (t) => {
  const gestoppt = [];
  const s = await stapel(t, { haken: { beiStopp: (d) => gestoppt.push(path.basename(d)) } });
  assert.equal((await s.post('/mitschnitt/start', { name: 'ohr-20261223150000', segment_min: 1 })).code, 200);
  const zweites = await s.post('/mitschnitt/start', { name: 'ohr-20261223150100' });
  assert.deepEqual([zweites.code, zweites.j.grund], [409, 'mitschnitt_laeuft']);
  const set = await s.post('/mitschnitt/start', {});
  assert.equal(set.code, 200, JSON.stringify(set.j));
  assert.equal(path.basename(set.j.datei), '2026-11-23_14-05-09.wav');
  assert.equal((await s.stand()).j.datei, set.j.datei);
  assert.equal(s.laeufer.gestartet.length, 2);
  assert.deepEqual(gestoppt, ['ohr-20261223150000.wav'], 'the ear recording ended like a stopped one');
  const nochmal = await s.post('/mitschnitt/start', {});
  assert.deepEqual([nochmal.code, nochmal.j.grund], [409, 'mitschnitt_laeuft']);
  await s.post('/mitschnitt/stopp');
});

test('while a real start takes the recorder from the ear, stand waits and never says that nothing runs', async (t) => {
  const s = await stapel(t);
  await s.post('/mitschnitt/start', { name: 'ohr-20261223150000', segment_min: 1 });
  let fertig = false;
  const start = s.post('/mitschnitt/start', {}).then((r) => { fertig = true; return r; });
  const proben = [];
  while (!fertig) { proben.push((await s.stand()).j.laeuft); await new Promise((ok) => setTimeout(ok, 20)); }
  const set = await start;
  assert.equal(set.code, 200, JSON.stringify(set.j));
  assert.ok(!proben.includes(false), `${proben.filter((x) => !x).length} of ${proben.length} polls said that nothing runs`);
  assert.equal((await s.stand()).j.datei, set.j.datei);
  await s.post('/mitschnitt/stopp');
});

test('stopp with a name ends only the recording started under that name: a late stop of the ear cannot end a set', async (t) => {
  const s = await stapel(t);
  await s.post('/mitschnitt/start', { name: 'ohr-20261223150000', segment_min: 1 });
  const start = s.post('/mitschnitt/start', {});
  await new Promise((ok) => setTimeout(ok, 50));
  // sent while the start is still being served: it runs after it
  const spaet = await s.post('/mitschnitt/stopp', { name: 'ohr-20261223150000' });
  const set = await start;
  assert.deepEqual([spaet.code, spaet.j.grund], [409, 'kein_mitschnitt']);
  assert.equal((await s.stand()).j.datei, set.j.datei, 'the set keeps recording');
  const falsch = await s.post('/mitschnitt/stopp', { name: 'No Name' });
  assert.deepEqual([falsch.code, falsch.j.grund], [400, 'name_ungueltig']);
  assert.equal((await s.post('/mitschnitt/stopp', { name: '2026-11-23_14-05-09' })).code, 200);
  // a name that was taken gets a number: the name it was started under still stops it
  assert.equal(path.basename((await s.post('/mitschnitt/start', { name: '2026-11-23_14-05-09' })).j.datei), '2026-11-23_14-05-09-2.wav');
  assert.equal((await s.post('/mitschnitt/stopp', { name: '2026-11-23_14-05-09' })).code, 200);
});

test('marke: a line in the journal of the running recording with the position; refused without one', async (t) => {
  const marken = [];
  const s = await stapel(t, { haken: { beiMarke: (text, datei) => { marken.push([text, path.basename(datei)]); return true; } } });
  const ohne = await s.post('/mitschnitt/marke', { text: 'x' });
  assert.deepEqual([ohne.code, ohne.j.grund], [409, 'kein_mitschnitt']);
  assert.equal(marken.length, 0);
  await s.post('/mitschnitt/start', { name: 'set' });
  const a = await s.post('/mitschnitt/marke', { text: 'that was good' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.ok, true);
  assert.equal(typeof a.j.s, 'number');
  assert.equal((await s.post('/mitschnitt/marke')).code, 200);
  assert.deepEqual(marken, [['that was good', 'set.wav'], ['', 'set.wav']]);
  assert.equal((await s.post('/mitschnitt/marke', { text: 7 })).j.grund, 'argument_ungueltig');
  assert.equal((await s.post('/mitschnitt/marke', { note: 'x' })).j.grund, 'argument_ungueltig');
  await s.post('/mitschnitt/stopp');
  assert.equal((await s.post('/mitschnitt/marke', {})).code, 409);
});
