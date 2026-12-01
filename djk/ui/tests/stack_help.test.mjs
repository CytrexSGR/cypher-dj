// Test-Stapel (support/media_library.mjs, Plan 2026-10-15-d1-s1 Task 1): scheitert der Server-Start an einem belegten Port, endet die
// Attrappe trotzdem (ihr Kern-Port ist danach frei) und die Datei hängt nicht. Vorher blieb die Attrappe als Waise am Leben.
import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import net from 'node:net';
import { stapel, K } from './support/media_library.mjs';
import { starteOberflaeche } from './support/instance.mjs';

const udpFrei = (port) => new Promise((ok) => { const s = dgram.createSocket('udp4'); s.once('error', () => ok(false)); s.bind(port, '127.0.0.1', () => s.close(() => ok(true))); });

test('stapel: Abo-Port belegt → starte() wirft EADDRINUSE, die Attrappe wird beendet, ihr Port ist wieder frei', { timeout: 20000 }, async (t) => {
  const halter = dgram.createSocket('udp4');
  await new Promise((ok) => halter.bind(47150 + K, '127.0.0.1', ok));
  t.after(() => new Promise((r) => halter.close(r)));
  await t.test('Start scheitert', async (t2) => { await assert.rejects(stapel(t2), /EADDRINUSE/); });
  assert.equal(await udpFrei(47100 + K), true, 'Kern-Port der Attrappe ist frei: die Attrappe lebt nicht mehr');
});

test('stapel: Negativ-Kontrolle, freier Port → Start gelingt, nach dem Test ist der Kern-Port frei', { timeout: 20000 }, async (t) => {
  await t.test('Start gelingt', async (t2) => { const s = await stapel(t2); assert.equal((await fetch(`${s.url}/konfig`)).status, 200); });
  assert.equal(await udpFrei(47100 + K), true);
});

// CI 241 (shard g): the page port 54300 was held by a connection of another process; the first stapel() of two whole files threw "listen EADDRINUSE", the
// abo socket it had bound stayed open, and every later test of the file failed with "bind EADDRINUSE" on the abo port. Reproduced here with a listener.
const haltePort = (t, port) => new Promise((ok) => {
  const s = net.createServer();
  s.listen(port, '127.0.0.1', () => ok(s));
  t.after(() => new Promise((r) => (s.listening ? s.close(r) : r())));
});

test('stapel: the page port is busy for a moment → the start waits for it and succeeds', { timeout: 30000 }, async (t) => {
  const halter = await haltePort(t, 47300 + K);
  setTimeout(() => halter.close(), 1200);
  const t0 = Date.now();
  await t.test('Start gelingt', async (t2) => { const s = await stapel(t2); assert.equal((await fetch(`${s.url}/konfig`)).status, 200); });
  assert.ok(Date.now() - t0 >= 1000, 'it did wait for the port');
});

test('stapel: the page port stays busy → the start fails with the port named, and no abo or kern socket is left behind', { timeout: 30000 }, async (t) => {
  await haltePort(t, 47300 + K);
  await t.test('wait runs out', async (t2) => { await assert.rejects(stapel(t2, { portFristMs: 500 }), /EADDRINUSE.*:\d{5} blieb 500 ms belegt/); });
  assert.equal(await udpFrei(47150 + K), true, 'abo port free');
  assert.equal(await udpFrei(47100 + K), true, 'kern port of the stand-in free');
});

test('stapel: a start that fails at the page port closes what it opened (no leak into the next stapel of the file)', { timeout: 30000 }, async (t) => {
  const halter = await haltePort(t, 47300 + K);
  await t.test('start without the wait fails', async (t2) => { await assert.rejects(stapel(t2, { portFristMs: 0 }), /EADDRINUSE/); });
  assert.equal(await udpFrei(47150 + K), true, 'abo port free after the failed start');
  await new Promise((r) => halter.close(r));
  await t.test('the next stapel starts', async (t2) => { const s = await stapel(t2); assert.equal((await fetch(`${s.url}/konfig`)).status, 200); });
});

test('starteOberflaeche: waits for a busy page port, then starts; a failed start is stopped and rethrown', { timeout: 30000 }, async (t) => {
  const halter = await haltePort(t, 58390);
  setTimeout(() => halter.close(), 700);
  const log = [];
  const t0 = Date.now();
  await starteOberflaeche({ opt: { port: 58390 }, starte: async () => { log.push('starte'); }, stoppe: async () => { log.push('stoppe'); } });
  assert.deepEqual(log, ['starte']);
  assert.ok(Date.now() - t0 >= 500, 'it did wait for the port');
  const fehler = new Error('listen failed');
  await assert.rejects(starteOberflaeche({ opt: { port: 58390 }, starte: async () => { throw fehler; }, stoppe: async () => { log.push('stoppe'); } }), (e) => e === fehler);
  assert.deepEqual(log, ['starte', 'stoppe']);
  await assert.rejects(starteOberflaeche({ opt: { port: 58390 }, starte: async () => { throw fehler; }, stoppe: async () => { throw new Error('stop too'); } }), (e) => e === fehler, 'a failing stop does not hide the cause');
});
