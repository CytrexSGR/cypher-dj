// Time signature phase 2 (T5): the conductor counts bars of n beats. The core's /takt carries `beat = n * (takt - 1)`, so n follows from the message itself: no new
// address. Until a /takt with takt > 1 came, and for any value that is not a whole 2..12, the conductor keeps what it had (4 at the start).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { WsClient } from '../src/ws_client.ts';
import { phraseVonBeat, schlagVonBeat, taktartAusTakt, taktVonBeat, zeitpunkt } from '../src/time.ts';
import { beende, freierTcpPort, freierUdpPort, starte, warte } from './support/process.ts';

test('bar counting with n beats: 3/4 gives 7.5 -> bar 3, beat 2, phrase 1; 8 bars of 3 are one phrase; the default stays 4', () => {
  assert.deepEqual([taktVonBeat(7.5, 3), schlagVonBeat(7.5, 3), phraseVonBeat(7.5, 3)], [3, 2, 1]);
  assert.deepEqual([taktVonBeat(23.9, 3), phraseVonBeat(23.9, 3), phraseVonBeat(24, 3)], [8, 1, 2]);
  assert.deepEqual([taktVonBeat(7.5), schlagVonBeat(7.5), phraseVonBeat(7.5)], [2, 4, 1], 'no argument = 4');
  assert.deepEqual(zeitpunkt(10, 7.5, 3), { sample: 10, beat: 7.5, takt: 3, phrase: 1 });
  assert.deepEqual(zeitpunkt(10, 7.5), { sample: 10, beat: 7.5, takt: 2, phrase: 1 });
});

test('taktartAusTakt: n = beat / (takt - 1) for takt > 1; takt 1 alone and a value that is no whole 2..12 keep the old n', () => {
  assert.equal(taktartAusTakt(3, 6, 4), 3);
  assert.equal(taktartAusTakt(2, 3, 4), 3);
  assert.equal(taktartAusTakt(5, 16, 3), 4);
  assert.equal(taktartAusTakt(13, 84, 4), 7);
  assert.equal(taktartAusTakt(1, 0, 3), 3, 'takt 1 says nothing about n');
  assert.equal(taktartAusTakt(1, 0, 4), 4);
  assert.equal(taktartAusTakt(4, 10, 4), 4, '10 / 3 is no whole number: keep');
  assert.equal(taktartAusTakt(2, 1, 5), 5, 'n = 1 is out of range: keep');
  assert.equal(taktartAusTakt(2, 13, 5), 5, 'n = 13 is out of range: keep');
  assert.equal(taktartAusTakt(Number.NaN, 6, 4), 4);
});

// end to end: a Mini-Kern that sends /takt every 3 beats; after its second bar the conductor's `lage` counts 3 per bar
test('rpc lage after /takt of a 3/4 core: jetzt.takt = floor(beat / 3) + 1 and schlag 1..3', { timeout: 20000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-taktart-'));
  const kern = await freierUdpPort();
  const [ws, abo] = [await freierTcpPort(), await freierUdpPort()];
  const tg = await starte('tests/support/clock.ts', ['--port', String(kern), '--bpm', '480', '--taktart', '3'], 'taktgeber:');
  const konfig = path.join(tmp, 'leitstand.toml');
  fs.writeFileSync(konfig, `version = 1\nws_port = ${ws}\nabo_port = ${abo}\nsets = "${tmp}/sets"\n`);
  const ls = await starte('src/conductor.ts', ['--konfig', konfig, '--kern-port', String(kern), '--set-id', '2026-12-01_0000'], 'leitstand:');
  t.after(async () => { await beende(ls); await beende(tg); fs.rmSync(tmp, { recursive: true, force: true }); });
  const m = await WsClient.angemeldet(ws, 'mcp', 'test-taktart');
  await m.warteAuf((n) => n.typ === 'takt' && (n.daten.takt as number) >= 3);
  for (let i = 0; i < 8; i++) {
    m.sende('rpc', { id: 100 + i, methode: 'lage', parameter: {} });
    const r = await m.warteAuf((n) => n.typ === 'rpc_antwort' && n.daten.id === 100 + i);
    const j = (r.daten.ergebnis as { jetzt: { takt: number; schlag: number; beat: number } }).jetzt;
    assert.equal(j.takt, Math.floor(j.beat / 3) + 1, `bar of 3 at beat ${j.beat}`);
    assert.ok(j.schlag >= 1 && j.schlag <= 3, `schlag ${j.schlag}`);
    await warte(40);
  }
  m.schliesse();
});
