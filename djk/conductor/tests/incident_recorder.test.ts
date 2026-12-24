// Slice 1 of the incident recorder: a stand-in core raises the frame gap counter, the leitstand writes exactly one incident
// line (file and journal), and the recorder stays off where it must.
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { baue } from '../src/addresses.ts';
import { INCIDENT_FIELDS } from '../src/incident_recorder.ts';
import { pruefer, SCHEMA_JOURNAL } from '../src/contract.ts';
import { beende, freierTcpPort, freierUdpPort, ohneInstanz, starte, warte, type Kind } from './support/process.ts';

const SET = '2026-12-20_0000';
const QUANTUM = 256;
let tmp: string;
let kernPort: number;
let tg: Kind;

interface Instanz { ls: Kind; abo: number; sets: string; dir: string }

// One leitstand against the shared stand-in core, with its own ports, config and sets folder under its own temp folder.
async function startLeitstand(name: string, env: NodeJS.ProcessEnv): Promise<Instanz> {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  const [ws, abo] = [await freierTcpPort(), await freierUdpPort()];
  const sets = path.join(dir, 'sets');
  const konfig = path.join(dir, 'leitstand.toml');
  fs.writeFileSync(konfig, `version = 1\nws_port = ${ws}\nabo_port = ${abo}\nsets = "${sets}"\n`);
  const ls = await starte('src/conductor.ts', ['--konfig', konfig, '--kern-port', String(kernPort), '--set-id', SET], 'leitstand:', env);
  return { ls, abo, sets, dir };
}

const kernFelder = (o: Record<string, number>): Record<string, number> => ({
  generation: 0, quantum: QUANTUM, sample: 480000, frame_luecken: 0, ausgelassene_perioden: 0, cb_max_us: 1500, cb_p99_us: 900,
  aufwach_max_us: 350, stretcher_aktiv: 0, befehle_wartend: 0, ki_gestoppt: 0, ereignisse_verloren: 0, ...o,
});

async function sende(abo: number, pakete: Buffer[], abstandMs = 0): Promise<void> {
  const u = dgram.createSocket('udp4');
  for (const p of pakete) {
    await new Promise((ok) => u.send(p, abo, '127.0.0.1', ok));
    if (abstandMs > 0) await warte(abstandMs);
  }
  u.close();
}

const zeilen = (datei: string): Array<Record<string, unknown>> => fs.readFileSync(datei, 'utf8').trim().split('\n')
  .filter((l) => l !== '').map((l) => JSON.parse(l));

function findeDatei(wurzel: string, name: string): string[] {
  const treffer: string[] = [];
  const geh = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) geh(p); else if (e.name === name) treffer.push(p);
    }
  };
  if (fs.existsSync(wurzel)) geh(wurzel);
  return treffer;
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-incident-'));
  kernPort = await freierUdpPort();
  tg = await starte('tests/support/clock.ts', ['--port', String(kernPort), '--bpm', '480'], 'taktgeber:');
});
after(async () => { await beende(tg); fs.rmSync(tmp, { recursive: true, force: true }); });

test('stand-in core raises the counter: exactly one incident line with every field', { timeout: 40000 }, async () => {
  const datei = path.join(tmp, 'main-incidents.jsonl');
  const i = await startLeitstand('main', { ...ohneInstanz(), CYPHERDJ_INCIDENT_FILE: datei });
  try {
    // four state messages 100 ms apart with a flat counter: the recorder sets its baseline
    await sende(i.abo, [0, 1, 2, 3].map((n) => baue('/zustand/kern', kernFelder({ sample: 480000 + n * 4800 }))), 100);
    await warte(1500);
    // two real gaps and one driver re-anchor, then the counter step they belong to (repeated, so it stays fresh across ticks)
    await sende(i.abo, [
      baue('/e/luecke', { sample: 490000, frames: 256, zyklen: 1 }),
      baue('/e/luecke', { sample: 490256, frames: 256, zyklen: 1 }),
      baue('/e/luecke', { sample: 490512, frames: -1590915072, zyklen: 0 }),
    ]);
    await sende(i.abo, [0, 1, 2, 3].map((n) => baue('/zustand/kern', kernFelder({ sample: 490768 + n * 4800, frame_luecken: 3 }))), 100);
    await warte(3000);

    const rec = zeilen(datei);
    assert.equal(rec[0].kind, 'recorder_start');
    assert.equal(rec.filter((z) => z.kind === 'baseline').length, 1, JSON.stringify(rec.map((z) => z.kind)));
    const gaps = rec.filter((z) => z.kind === 'gap');
    assert.equal(gaps.length, 1, JSON.stringify(rec.map((z) => z.kind)));
    const g = gaps[0];
    for (const k of INCIDENT_FIELDS) assert.ok(k in g && g[k] !== undefined, `field ${k} missing in ${JSON.stringify(g)}`);
    assert.equal(g.counter_delta, 3);
    assert.equal(g.gaps, 2);
    assert.equal(g.driver_jumps, 1);
    assert.equal(g.unmatched, 0);
    assert.equal(g.instance, '');
    assert.equal(typeof g.boot_id === 'string' && g.boot_id.length > 0, true);
    assert.equal(g.cycle, Math.floor((g.sample as number) / QUANTUM));
    assert.equal(g.wake_max_us, 350);

    const j = zeilen(path.join(i.sets, SET, 'journal.jsonl'));
    const inc = j.filter((z) => z.typ === 'incident');
    assert.equal(inc.length, 1);
    assert.equal(inc[0].von, 'leitstand');
    const d = inc[0].daten as Record<string, unknown>;
    assert.deepEqual([d.counter_delta, d.gaps, d.driver_jumps, d.unmatched], [3, 2, 1, 0]);
    assert.equal(j.filter((z) => z.typ === '/e/luecke').length, 3);
    const vj = pruefer(SCHEMA_JOURNAL);
    assert.deepEqual(j.map((z) => vj(z)).filter((p) => !p.ok), []);
  } finally {
    await beende(i.ls);
  }
});

test('SIGTERM writes tally and recorder_stop', { timeout: 30000 }, async () => {
  const datei = path.join(tmp, 'sigterm-incidents.jsonl');
  const i = await startLeitstand('sigterm', { ...ohneInstanz(), CYPHERDJ_INCIDENT_FILE: datei });
  try {
    await sende(i.abo, [0, 1, 2].map((n) => baue('/zustand/kern', kernFelder({ sample: 480000 + n * 4800 }))), 100);
    await warte(1500);
    await beende(i.ls, 'SIGTERM');   // the default SIGKILL would skip stoppe and test the wrong path
    const kinds = zeilen(datei).map((z) => z.kind);
    assert.deepEqual(kinds.slice(-2), ['tally', 'recorder_stop'], JSON.stringify(kinds));
  } finally {
    await beende(i.ls);
  }
});

test('CYPHERDJ_INCIDENT_FILE=off writes no incident file and the leitstand runs', { timeout: 30000 }, async () => {
  const home = path.join(tmp, 'off-home');
  fs.mkdirSync(home, { recursive: true });
  const i = await startLeitstand('off', { ...ohneInstanz(), HOME: home, CYPHERDJ_INCIDENT_FILE: 'off' });
  try {
    await sende(i.abo, [0, 1, 2].map((n) => baue('/zustand/kern', kernFelder({ sample: 480000 + n * 4800 }))), 100);
    await warte(2000);
    assert.equal(i.ls.p.exitCode, null);
    assert.deepEqual(findeDatei(i.dir, 'incidents.jsonl').concat(findeDatei(home, 'incidents.jsonl')), []);
  } finally {
    await beende(i.ls);
  }
});

test('without CYPHERDJ_INCIDENT_FILE outside a unit no incident file is written', { timeout: 30000 }, async () => {
  const home = path.join(tmp, 'plain-home');
  fs.mkdirSync(home, { recursive: true });
  const { CYPHERDJ_INCIDENT_FILE: _weg, ...env } = ohneInstanz();
  const i = await startLeitstand('plain', { ...env, HOME: home });
  try {
    await sende(i.abo, [0, 1, 2].map((n) => baue('/zustand/kern', kernFelder({ sample: 480000 + n * 4800 }))), 100);
    await warte(2000);
    assert.equal(i.ls.p.exitCode, null);
    assert.deepEqual(findeDatei(i.dir, 'incidents.jsonl').concat(findeDatei(home, 'incidents.jsonl')), []);
  } finally {
    await beende(i.ls);
  }
});
