// node --test tests/server.test.mjs: die Attrappe als Prozess über UDP in Echtzeit: Anmeldung, /uhr-Rate, Quittungen
// einer Tempo-Rampe, Abschuss mit kill -9 und Fortsetzen auf dem Anker, belegter Port. Braucht nur die Maschine
// (core.mjs); jeder gestartete Prozess wird im finally beendet, sonst hielte er node --test offen. Jeder Prozess bekommt
// eine eigene kern.toml im tmp-Ordner (--konfig): ohne sie läse er die echte Konfiguration des Nutzers (am 16.10. fielen
// so drei Tests an „unbekannter Schlüssel keylock_maschine“). Paket K3: eine kern.toml mit jedem Schlüssel des Schemas
// startet, und ihr arr_ordner trägt einen Freeze bis zur Datei; ein unbekannter Schlüssel endet mit 2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { kodiere, dekodiere } from '../osc.mjs';
import { Karte, llround } from '../clock.mjs';

const PROG = fileURLToPath(new URL('../../mock_core.mjs', import.meta.url));
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
// Polls a condition; the cap only bounds a real hang, never the expected path.
async function warteBis(bed, was, kappeMs = 30000) {
  const ende = Date.now() + kappeMs;
  while (!bed()) {
    if (Date.now() > ende) assert.fail(`timeout waiting for ${was}`);
    await warte(10);
  }
}
const zustandDatei = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'attrappe-')), 'zustand.json');
// eigene kern.toml im tmp-Ordner, damit kein Test von der Konfiguration des Betriebs abhängt
function tmpKonfig(text = '') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'attrappe-konfig-'));
  const datei = path.join(d, 'kern.toml');
  fs.writeFileSync(datei, text || `version = 1\narbeitsbestand = "${path.join(d, 'material')}"\narr_ordner = "${path.join(d, 'arr')}"\n`);
  return datei;
}

function starte(zustand, extra = [], konfig = tmpKonfig()) {
  const p = spawn(process.execPath, [PROG, '--udp-port', '0', '--zustand', zustand, '--konfig', konfig, ...extra], { stdio: ['ignore', 'pipe', 'pipe'] });
  let aus = '';
  const port = new Promise((ok, nein) => {
    p.stdout.on('data', (d) => { aus += d; const m = /port=(\d+)/.exec(aus); if (m) ok(Number(m[1])); });
    p.on('exit', (c) => nein(new Error(`beendet mit ${c}: ${aus}`)));
  });
  port.catch(() => {});
  return { p, port };
}

async function empfaenger() {
  const s = dgram.createSocket('udp4');
  const log = [];
  s.on('message', (b) => log.push({ ...dekodiere(b), t: Date.now() }));
  await new Promise((r) => s.bind(0, '127.0.0.1', r));
  return { s, log, port: s.address().port };
}

// Ende-Sample einer Tempo-Rampe nach §1.3 (dieselbe Karte, die die Attrappe benutzt; clock.test.mjs prüft sie gegen §1.3)
function rampenEnde(ab, ziel, dauer) {
  const k = new Karte(128);
  k.rampe(ab, ziel, dauer);
  return llround(k.sample(ab + dauer));
}

test('Anmeldung, /uhr je Zyklus in Echtzeit, Quittungen einer Tempo-Rampe über UDP', async () => {
  const { p, port } = starte(zustandDatei());
  const e = await empfaenger();
  try {
    const kp = await port;
    const an = (a, t, w) => e.s.send(kodiere(a, t, w), kp, '127.0.0.1');
    an('/k/hallo', 'sii', ['test', e.port, 1]);
    await warteBis(() => e.log.some((m) => m.adresse === '/k/willkommen'), '/k/willkommen');
    const qHat = (id, status) => e.log.some((m) => m.adresse === '/q' && Number(m.werte[0]) === id && m.werte[2] === status);
    an('/k/set/neu', 'hsd', [1n, 'leitstand', 128]);
    await warteBis(() => qHat(1, 3), 'the receipts of /k/set/neu');
    an('/k/tempo/rampe', 'hsddd', [2n, 'leitstand', 2, 130, 2]);   // Beat 2 = Sample 45 000 bei 128 BPM
    await warteBis(() => qHat(2, 3), 'the receipts of the tempo ramp');
    const q = e.log.filter((m) => m.adresse === '/q').map((m) => [Number(m.werte[0]), m.werte[2], Number(m.werte[3])]);
    assert.ok(e.log.some((m) => m.adresse === '/k/willkommen' && m.werte[0] === 1));
    assert.deepEqual(q.filter((x) => x[0] === 1).map((x) => x[1]), [1, 2, 3]);
    assert.deepEqual(q.filter((x) => x[0] === 2).map((x) => x.slice(1)).slice(1), [[2, 45000], [3, rampenEnde(2, 130, 2)]]);
    // rate from the arrival times of the /uhr messages themselves over a window of at least one second (a fixed 1 s window loses
    // messages when the process is starved; the long-run rate of the stand-in does not change)
    const von = e.log.filter((m) => m.adresse === '/uhr').length;
    const t0 = Date.now();
    await warteBis(() => Date.now() - t0 >= 1000 && e.log.filter((m) => m.adresse === '/uhr').length - von >= 150, 'at least 150 /uhr in a window of one second');
    const uhren = e.log.filter((m) => m.adresse === '/uhr').slice(von);
    const dauerS = (uhren.at(-1).t - uhren[0].t) / 1000;
    const rate = (uhren.length - 1) / dauerS;
    assert.ok(rate >= 150 && rate <= 200, `/uhr je Sekunde: ${rate.toFixed(1)} über ${dauerS.toFixed(2)} s (Soll 187,5)`);
  } finally {
    p.kill('SIGTERM');
    e.s.close();
  }
});

test('kill -9 mitten in einer Tempo-Rampe: /e/neustart an den gespeicherten Abonnenten, /q/stand nach /k/hallo, Ende am Beat', async () => {
  const z = zustandDatei();
  const a = starte(z);
  const e = await empfaenger();
  let b = null;
  try {
    const kp = await a.port;
    e.s.send(kodiere('/k/hallo', 'sii', ['test', e.port, 1]), kp, '127.0.0.1');
    await warte(200);
    e.s.send(kodiere('/k/tempo/rampe', 'hsddd', [7n, 'leitstand', 4, 130, 8]), kp, '127.0.0.1');
    await warte(3000);                                   // Beat 4 bei 1,875 s ist vorbei, Ende bei Beat 12 (rund 5,6 s)
    a.p.kill('SIGKILL');
    await warte(300);
    b = starte(z, ['--udp-port', String(kp)]);
    await b.port;
    await warte(300);
    const ns = e.log.find((m) => m.adresse === '/e/neustart');
    assert.ok(ns, 'kein /e/neustart');
    assert.equal(ns.werte[0], 1);
    e.s.send(kodiere('/k/hallo', 'sii', ['test', e.port, 1]), kp, '127.0.0.1');
    await warte(300);
    const stand = e.log.find((m) => m.adresse === '/q/stand');
    assert.ok(stand && Number(stand.werte[0]) === 7 && stand.werte[2] === 2, JSON.stringify(stand?.werte, (k, v) => (typeof v === 'bigint' ? Number(v) : v)));
    await warte(3000);
    const fertig = e.log.find((m) => m.adresse === '/q' && Number(m.werte[0]) === 7 && m.werte[2] === 3);
    assert.ok(fertig, 'Rampe nicht fertig');
    assert.equal(Number(fertig.werte[3]), rampenEnde(4, 130, 8));
  } finally {
    a.p.kill('SIGKILL');
    if (b) b.p.kill('SIGTERM');
    e.s.close();
  }
});

test('Port belegt: eine zweite Attrappe auf demselben Port endet mit Rückgabewert 3', async () => {
  const z = zustandDatei();
  const a = starte(z);
  try {
    const kp = await a.port;
    const b = spawn(process.execPath, [PROG, '--udp-port', String(kp), '--zustand', `${z}.2`, '--konfig', tmpKonfig()], { stdio: 'ignore' });
    const code = await new Promise((r) => b.on('exit', r));
    assert.equal(code, 3);
  } finally {
    a.p.kill('SIGTERM');
  }
});

test('Paket K3: kern.toml mit jedem Schlüssel des Schemas startet, arr_ordner trägt den Freeze bis zur Datei', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'attrappe-k3-'));
  const ordner = path.join(d, 'arr');
  const schema = JSON.parse(fs.readFileSync(new URL('../../konfig.schema.json', import.meta.url), 'utf8')).$defs['kern.toml'];
  const zeilen = Object.entries(schema.properties).map(([k, p]) => {
    const v = k === 'version' ? 1 : k === 'arr_ordner' ? ordner : k === 'arbeitsbestand' ? path.join(d, 'material') : p.default;
    return `${k} = ${typeof v === 'string' ? `"${v}"` : v}`;
  });
  const konfig = path.join(d, 'kern.toml');
  fs.writeFileSync(konfig, `${zeilen.join('\n')}\n`);
  const { p, port } = starte(path.join(d, 'zustand.json'), [], konfig);
  const e = await empfaenger();
  try {
    const kp = await port;
    const an = (a, t, w) => e.s.send(kodiere(a, t, w), kp, '127.0.0.1');
    an('/k/hallo', 'sii', ['test', e.port, 1]);
    await warte(200);
    an('/k/arr/laden', 'hsi', [1n, 'andreas', 1]);
    await warte(200);
    an('/k/arr/freeze', 'hsiddi', [2n, 'andreas', 1, 0, 1, 7]);   // 3 Beats bei 128 BPM: 1,41 s
    // 1.41 s of audio to freeze: wait for the answer (up to 20 s) instead of a fixed 2.5 s, which a loaded machine misses
    for (let i = 0; i < 200 && !e.log.some((m) => m.adresse === '/e/freeze'); i++) await warte(100);
    const f = e.log.find((m) => m.adresse === '/e/freeze');
    assert.ok(f, `kein /e/freeze: ${e.log.filter((m) => m.adresse === '/q').map((m) => JSON.stringify(m.werte, (k, v) => (typeof v === 'bigint' ? Number(v) : v))).join(' ')}`);
    assert.deepEqual([f.werte[0], f.werte[1], f.werte[2]], [1, 7, 0]);
    assert.equal(fs.statSync(path.join(ordner, 'freeze-1-7.f32')).size, Number(f.werte[3]) * 8);
  } finally {
    p.kill('SIGTERM');
    e.s.close();
    // the stand-in may still be writing the freeze file when SIGTERM arrives: retry the removal (ENOTEMPTY under load)
    fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('Negativ-Kontrolle: ein unbekannter Schlüssel in kern.toml beendet die Attrappe mit 2', async () => {
  const konfig = tmpKonfig('version = 1\ngibt_es_nicht = 1\n');
  const b = spawn(process.execPath, [PROG, '--udp-port', '0', '--zustand', zustandDatei(), '--konfig', konfig], { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  b.stderr.on('data', (x) => { err += x; });
  const code = await new Promise((r) => b.on('exit', r));
  assert.equal(code, 2);
  assert.match(err, /unbekannter Schlüssel gibt_es_nicht/);
});
