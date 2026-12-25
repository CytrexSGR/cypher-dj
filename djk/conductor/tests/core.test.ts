import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { HalloWaechter, KernAnbindung } from '../src/core.ts';
import { jetztNs } from '../src/time.ts';
import { baue, liesUndDekodiere, type Felder } from '../src/addresses.ts';
import { beende, freierUdpPort, starte, warte, type Kind } from './support/process.ts';

// Polls a condition (cap only bounds a real hang, never the expected path).
async function warteBis(bed: () => boolean, was: string, kappeMs = 30000): Promise<void> {
  const ende = Date.now() + kappeMs;
  while (!bed()) {
    if (Date.now() > ende) assert.fail(`timeout waiting for ${was}`);
    await warte(5);
  }
}

const ms = 1e6;

// Wächter mit erfundener Zeit: gibt die Zeitpunkte (ms) der hallo zurück.
function lauf(w: HalloWaechter, von: number, bis: number, uhrBis: number, willkommenBei: number[] = []): number[] {
  const hallo: number[] = [];
  for (let t = von; t <= bis; t += 1) {
    if (t < uhrBis && (t % 5) === 0) w.uhr(t * ms);
    if (willkommenBei.includes(t)) w.willkommen(t * ms);
    if (w.schritt(t * ms).hallo) hallo.push(t);
  }
  return hallo;
}

test('Start ohne Kern: hallo sofort, dann alle 50 ms', () => {
  const w = new HalloWaechter();
  assert.deepEqual(lauf(w, 0, 200, 0), [0, 50, 100, 150, 200]);
});

test('Negativ-Kontrolle: laufende Uhr → nur Herzschlag alle 1 500 ms, 60 s lang', () => {
  const w = new HalloWaechter();
  lauf(w, 0, 0, 0);
  w.willkommen(1 * ms);
  const h = lauf(w, 1, 60000, 60001);
  const abstaende = h.slice(1).map((t, i) => t - h[i]);
  assert.equal(h.length, 40); // 1 500, 3 000, …, 60 000 ms
  assert.ok(abstaende.every((a) => a === 1500), JSON.stringify(abstaende));
});

test('Negativ-Kontrolle: eine Uhr-Lücke von 99 ms löst nichts aus', () => {
  const w = new HalloWaechter();
  lauf(w, 0, 0, 0);
  w.willkommen(0);
  const h = lauf(w, 1, 1000, 1001).length;
  for (let t = 1001; t < 1100; t++) w.schritt(t * ms); // 99 ms ohne uhr (letzte bei 1000)
  assert.equal(w.zustand, 'verbunden');
  assert.equal(h, 0);
});

test('Fehlerfall Kern weg: erstes hallo 100 ms nach der letzten /uhr, dann alle 50 ms bis willkommen', () => {
  const w = new HalloWaechter();
  lauf(w, 0, 0, 0);
  w.willkommen(0);
  const h = lauf(w, 1, 10500, 10001, [10330]); // letzte /uhr bei 10 000 ms, willkommen bei 10 330
  assert.deepEqual(h.filter((t) => t > 10000 && t < 10330), [10100, 10150, 10200, 10250, 10300]);
  // willkommen ohne folgende /uhr (Kern antwortet, Callback steht): 100 ms später wieder Suche
  assert.deepEqual(h.filter((t) => t >= 10330), [10430, 10480]);
});

// ADR 016 addendum 2026-12-24: the audio server calls nobody, the core process lives and answers every hello, and no /uhr comes.
// The first connection comes with the welcome; after a loss the core is back with the first /uhr after its welcome, not with the
// welcome. `clock`: when /uhr arrives; `answers`: when a core answers hello (2 ms later). Returns what was reported, with the
// time in ms.
function reports(w: HalloWaechter, clock: (t: number) => boolean, answers: (t: number) => boolean): [string, number][] {
  const out: [string, number][] = [];
  let answerAt = -1;
  for (let t = 0; t <= 6000; t += 1) {
    if (clock(t) && t % 5 === 0 && w.uhr(t * ms)) out.push(['back', t]);
    if (t === answerAt && answers(t) && w.willkommen(t * ms)) out.push(['back', t]);
    const s = w.schritt(t * ms);
    if (s.hallo) answerAt = t + 2;
    if (s.weg) out.push(['lost', t]);
  }
  return out;
}

test('a standing audio server is one loss; the core is back with the first /uhr, not with its answer to hello', () => {
  const w = new HalloWaechter();
  const seen = reports(w, (t) => t <= 1000 || t > 3000, () => true);
  assert.deepEqual(seen, [['back', 2], ['lost', 1100], ['back', 3005]]);
  assert.equal(w.zustand, 'verbunden');
});

test('a core that dies while the audio server stands stays lost', () => {
  const w = new HalloWaechter();
  assert.deepEqual(reports(w, (t) => t <= 1000, (t) => t < 2000), [['back', 2], ['lost', 1100]]);
  assert.equal(w.zustand, 'suche');
});

test('a restart after a long standstill is reported as one loss and one return', () => {
  const w = new HalloWaechter();
  // the old core answers until 3 000 ms (killed), the new one from 3 500 ms, its clock runs from 3 600 ms
  const seen = reports(w, (t) => t <= 1000 || t >= 3600, (t) => t < 3000 || t >= 3500);
  assert.deepEqual(seen, [['back', 2], ['lost', 1100], ['back', 3600]]);
});

let tg: Kind;
let port: number;
before(async () => {
  port = await freierUdpPort();
  tg = await starte('tests/support/clock.ts', ['--port', String(port)], 'taktgeber:');
});
after(() => beende(tg));

const LAG_DECKEL_MS = 15;
interface Messung { lag: number; pruefe: () => void }

// A measurement that was disturbed by a loaded machine (event-loop lag above the cap) is repeated, up to `max` attempts; the bounds are
// checked only on a clean measurement. The cap and the bounds keep their numbers: the race is retried, never widened.
async function mitWiederholung(messe: () => Promise<Messung>, max = 3): Promise<void> {
  const lags: number[] = [];
  for (let n = 0; n < max; n++) {
    const m = await messe();
    if (m.lag <= LAG_DECKEL_MS) { m.pruefe(); return; }
    lags.push(m.lag);
  }
  assert.fail(`event-loop lag in all ${max} attempts: ${lags.map((l) => `${l} ms`).join(', ')}: the machine is too loaded for this measurement`);
}

test('mitWiederholung: a noisy first attempt is repeated, the second clean one passes', async () => {
  const lags = [21, 9];
  let versuche = 0; let geprueft = 0;
  await mitWiederholung(async () => { const lag = lags[versuche++]; return { lag, pruefe: () => { geprueft++; } }; });
  assert.deepEqual([versuche, geprueft], [2, 1]);
});

test('mitWiederholung: three noisy attempts fail with the lag of each; a clean attempt with a violated bound fails at once', async () => {
  const lags = [21, 22, 23];
  let versuche = 0;
  await assert.rejects(mitWiederholung(async () => ({ lag: lags[versuche++], pruefe: () => assert.fail('not reached') })), /21 ms, 22 ms, 23 ms/);
  assert.equal(versuche, 3);
  versuche = 0;
  await assert.rejects(mitWiederholung(async () => { versuche++; return { lag: 3, pruefe: () => assert.fail('bound violated') }; }), /bound violated/);
  assert.equal(versuche, 1, 'a clean measurement is not repeated');
});

// One stop/continue measurement with a fresh KernAnbindung. Returns the event-loop lag and the checks to run only if that lag was clean.
async function messeStopp(): Promise<Messung> {
  const hallo: number[] = [];
  const zustaende: [string, number][] = [];
  let letzteUhr = 0;
  let uhren = 0;
  const k = new KernAnbindung({ kernPort: port, aboPort: await freierUdpPort(), name: 'test' }, {
    nachricht: (d, t) => { if (d.adresse === '/uhr') { letzteUhr = t; uhren++; } },
    gesendet: (a, _f, t) => { if (a === '/k/hallo') hallo.push(t); },
    zustand: (neu, t) => zustaende.push([neu, t]),
    unlesbar: (g) => assert.fail(g),
  });
  await k.starte();
  await warteBis(() => k.zustand === 'verbunden' && uhren >= 3, 'verbunden with running /uhr');
  await warte(100); // let the watcher settle into the heartbeat pace before the stop
  assert.equal(k.zustand, 'verbunden');
  // event-loop lag of this process: on a loaded runner timestamps jitter by this much (baseline measured in the same process)
  let lag = 0;
  let letzterTick = jetztNs();
  const tick = setInterval(() => { const t = jetztNs(); lag = Math.max(lag, (t - letzterTick) / 1e6 - 5); letzterTick = t; }, 5);
  const vorStopp = hallo.length;
  tg.p.kill('SIGSTOP');
  const stopp = jetztNs();
  await warte(500);
  const uhrVorStopp = letzteUhr;
  tg.p.kill('SIGCONT');
  const weiter = jetztNs();
  const uhrenBeiWeiter = uhren;
  // the clock runs again after SIGCONT (about 56 blocks per 300 ms), the stand-in lives
  await warteBis(() => uhren - uhrenBeiWeiter >= 40 && zustaende.length >= 3, '/uhr after SIGCONT and the third state');
  clearInterval(tick);
  await k.stoppe();
  assert.ok(uhren - uhrenBeiWeiter >= 40, `${uhren - uhrenBeiWeiter} /uhr nach SIGCONT`);
  assert.equal(tg.p.exitCode, null, tg.err());
  const schnell = hallo.slice(vorStopp).filter((t) => t > stopp && t < weiter);
  const erst = (schnell[0] - uhrVorStopp) / 1e6;
  const abst = schnell.slice(1).map((t, i) => (t - schnell[i]) / 1e6);
  const pruefe = (): void => {
    assert.ok(erst >= 100 && erst <= 120 + lag, `erstes hallo ${erst} ms nach der letzten /uhr`);
    // im 50-ms-Raster ab dem ersten hallo (±15 ms): ein verspäteter Tick verschiebt nur sein eigenes hallo (F2)
    const raster = schnell.map((t, k) => (t - schnell[0]) / 1e6 - 50 * k);
    assert.ok(raster.every((r) => Math.abs(r) <= 15 + lag), `Abstände ${JSON.stringify(abst)}, Rasterfehler ${JSON.stringify(raster)}`);
    assert.ok(schnell.length >= Math.floor(((weiter - stopp) / 1e6 - 100 - lag) / 50) && schnell.length <= Math.floor(((weiter - stopp) / 1e6 - 100) / 50) + 2, `${schnell.length} hallo in ${(weiter - stopp) / 1e6} ms (lag ${lag})`);
    assert.deepEqual(zustaende.map(([z]) => z), ['verbunden', 'suche', 'verbunden']);
    assert.ok((zustaende[2][1] - weiter) / 1e6 < 60, 'willkommen kam nach SIGCONT');
  };
  return { lag, pruefe };
}

test('gegen den Taktgeber: willkommen, SIGSTOP → hallo nach 100 ms und alle 50 ms, SIGCONT → wieder da', async () => {
  await mitWiederholung(messeStopp);
});

test('a standstill of this process is no silence of the kern: its /uhr waits unread in the socket', async () => {
  const zustaende: string[] = [];
  let uhren = 0;
  const k = new KernAnbindung({ kernPort: port, aboPort: await freierUdpPort(), name: 'taub' },
    { nachricht: (d) => { if (d.adresse === '/uhr') uhren++; }, gesendet: () => {}, zustand: (neu) => zustaende.push(neu), unlesbar: (g) => assert.fail(g) });
  await k.starte();
  try {
    await warteBis(() => k.zustand === 'verbunden' && uhren >= 3, 'verbunden with running /uhr');
    // block from the check phase: the next turn of the loop runs the overdue watcher tick before it polls the socket
    await new Promise((r) => setImmediate(r));
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
    const vorher = uhren;
    await warteBis(() => uhren > vorher + 3, '/uhr after the standstill');
    assert.deepEqual(zustaende, ['verbunden']);
  } finally {
    await k.stoppe();
  }
});

// The welcome carries the sample of the core's last /uhr. A core that restarted while this process stood still answers the next hello before the watcher
// ever saw it gone: its sample starting over is the only sign.
test('a welcome whose sample lies behind the last /uhr comes from a new core process: suche, verbunden', async () => {
  const dgram = await import('node:dgram');
  const kern = dgram.createSocket('udp4');
  let abo = 0, sample = 48000, willkommens = 0, uhren = 0;
  const an = (adresse: string, felder: Felder) => kern.send(baue(adresse, felder), abo, '127.0.0.1');
  const willkommen = () => an('/k/willkommen', { protokoll: 1, generation: 0, sample, beat: 0, bpm: 128, kern_version: 'test' });
  kern.on('message', (b) => { const d = liesUndDekodiere(b); if (d.adresse === '/k/hallo') { abo = d.felder.port as number; willkommen(); } });
  await new Promise<void>((ok) => kern.bind(0, '127.0.0.1', ok));
  const zustaende: string[] = [];
  // neither the watcher nor the heartbeat takes part: only the welcome itself can report the core gone
  const k = new KernAnbindung({ kernPort: kern.address().port, aboPort: await freierUdpPort(), name: 'neu', waechter: { wegNs: 1e15, suchNs: 50e6, herzNs: 1e15 } },
    { nachricht: (d) => { if (d.adresse === '/k/willkommen') willkommens++; if (d.adresse === '/uhr') uhren++; }, gesendet: () => {},
      zustand: (neu) => zustaende.push(neu), unlesbar: (g) => assert.fail(g) });
  await k.starte();
  try {
    await warteBis(() => k.zustand === 'verbunden', 'verbunden');
    an('/uhr', { sample, mono_ns: jetztNs(), beat: 0, bpm: 128, bpm_pro_s: 0 });
    await warteBis(() => uhren === 1, 'the /uhr');
    let bisher = willkommens;
    willkommen();                       // a heartbeat answer of the same core
    await warteBis(() => willkommens > bisher, 'the heartbeat answer');
    assert.deepEqual(zustaende, ['verbunden']);
    sample = 0;                         // a fresh core counts from the start again
    bisher = willkommens;
    willkommen();
    await warteBis(() => willkommens > bisher, 'the welcome of the new core');
    assert.deepEqual(zustaende, ['verbunden', 'suche', 'verbunden']);
    assert.equal(k.zustand, 'verbunden');
  } finally {
    await k.stoppe();
    kern.close();
  }
});

test('t_7f487235: the receive buffer holds the stand burst of a new subscriber (8 MiB requested, capped by rmem_max)', async () => {
  const { EMPFANGSPUFFER_BYTES } = await import('../src/core.ts');
  const fs = await import('node:fs');
  const rmemMax = Number(fs.readFileSync('/proc/sys/net/core/rmem_max', 'utf8').trim());
  const k = new KernAnbindung({ kernPort: await freierUdpPort(), aboPort: await freierUdpPort(), name: 'puffer-probe', tickMs: 1000 },
    { nachricht: () => {}, gesendet: () => {}, zustand: () => {}, unlesbar: () => {} });
  await k.starte();
  try {
    // Linux grants twice the requested size; below that the kernel capped it at rmem_max
    assert.ok(k.empfangspuffer() >= Math.min(EMPFANGSPUFFER_BYTES, rmemMax), `granted ${k.empfangspuffer()} bytes, rmem_max ${rmemMax}`);
    assert.ok(k.empfangspuffer() > 1_000_000 || rmemMax < 1_000_000, 'larger than the old default where rmem_max allows it');
  } finally {
    await k.stoppe();
  }
});

test('sende after stoppe() is a no-op: no throw, no datagram, one journal line', async () => {
  const dgram = await import('node:dgram');
  const kernPort = await freierUdpPort();
  const standIn = dgram.createSocket('udp4');
  const empfangen: string[] = [];
  standIn.on('message', (b) => empfangen.push(b.toString('latin1')));
  await new Promise<void>((ok) => standIn.bind(kernPort, '127.0.0.1', ok));
  const journal: string[] = [];
  const gesendet: string[] = [];
  const k = new KernAnbindung({ kernPort, aboPort: await freierUdpPort(), name: 'nach-stopp', tickMs: 1000 },
    { nachricht: () => {}, gesendet: (a) => gesendet.push(a), zustand: () => {}, unlesbar: (g) => journal.push(g) });
  try {
    await k.starte();
    await k.stoppe();
    await warte(100); // let the datagrams of start and stop arrive before counting
    const vorher = empfangen.length;
    const gesendetVorher = gesendet.length;
    assert.doesNotThrow(() => k.sende('/k/hallo', { name: 'spaet', port: 1, protokoll: 1 }));
    await warte(100);
    assert.equal(empfangen.length, vorher, 'nothing reached the stand-in port');
    assert.equal(gesendet.length, gesendetVorher, 'no gesendet event for a dropped send');
    assert.deepEqual(journal, ['sende nach stoppe: /k/hallo']);
  } finally {
    standIn.close();
  }
});

test('a send before starte() waits for the bind and goes out after it (no ERR_SOCKET_ALREADY_BOUND)', async () => {
  const dgram = await import('node:dgram');
  const empfang = dgram.createSocket('udp4');
  const kernPort = await freierUdpPort();
  const adressen: string[] = [];
  empfang.on('message', (buf) => { const ende = buf.indexOf(0); adressen.push(buf.subarray(0, ende).toString()); });
  await new Promise<void>((ok) => empfang.bind(kernPort, '127.0.0.1', ok));
  const k = new KernAnbindung({ kernPort, aboPort: await freierUdpPort(), name: 'test' }, {
    nachricht: () => {}, gesendet: () => {}, zustand: () => {}, unlesbar: (g) => assert.fail(g),
  });
  k.sende('/k/tschuess', { name: 'frueh' });   // before the bind, as the controller focus does during the page start
  await k.starte();
  await warteBis(() => adressen.includes('/k/tschuess'), 'the early send after the bind');
  await k.stoppe();
  empfang.close();
});
