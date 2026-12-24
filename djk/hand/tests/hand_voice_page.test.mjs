// The tool stimme end to end: the real hand (stdio), the real voice_build.py (ffmpeg), the real page server of a test instance with the stand-in core.
// The fake server of hand_voice.test.mjs answers 200 to anything; here the cut and graph routes apply their own rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { stapel } from '../../ui/tests/support/media_library.mjs';
import { anKern, ruf } from '../../ui/tests/support/proj_stack.mjs';

const DJK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HAND = path.join(DJK, 'hand', 'hand.ts');
const BAUEN = path.join(DJK, 'tools', 'voice_build.py');

/** A 0.25 s mono sine as a 16-bit WAV. */
function wav(datei, hz) {
  const n = 12000, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(48000, 24); b.writeUInt32LE(96000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * hz * i / 48000)), 44 + i * 2);
  fs.writeFileSync(datei, b);
}

test('stimme on the real routes: every phrase count cuts at the phrase bounds and the slice device sounds on the stream', { timeout: 180000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stimme-seite-'));
  const d = { loops: path.join(root, 'loops'), sampler: path.join(root, 'sampler'), bk: path.join(root, 'bk') };
  for (const p of Object.values(d)) fs.mkdirSync(p);
  const alt = { bk: process.env.CYPHERDJ_BK_ORDNER, sampler: process.env.CYPHERDJ_SAMPLER };
  process.env.CYPHERDJ_BK_ORDNER = d.bk; process.env.CYPHERDJ_SAMPLER = d.sampler;
  t.after(() => {
    for (const [name, wert] of [['CYPHERDJ_BK_ORDNER', alt.bk], ['CYPHERDJ_SAMPLER', alt.sampler]]) { if (wert === undefined) delete process.env[name]; else process.env[name] = wert; }
    fs.rmSync(root, { recursive: true, force: true });
  });
  const s = await stapel(t, { loops: d.loops });
  s.optionen.samplerOrdner = d.sampler;
  // the loop goes into the library of the test server, not into the one the hand would pick (argparse: the last --loops wins)
  const bauen = path.join(root, 'bauen.sh');
  fs.writeFileSync(bauen, `#!/bin/sh\nexec python3 '${BAUEN}' "$@" --loops '${d.loops}'\n`, { mode: 0o755 });
  const dateien = [220, 330, 440, 550].map((hz, i) => { const f = path.join(root, `p${i}.wav`); wav(f, hz); return f; });

  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', s.url], env: { ...process.env, DJK_HAND_SCHLUESSEL_DATEI: '', DJK_STIMME_BAUEN: bauen } }));
  t.after(() => c.close());
  // the multi-stream erzeuger serves stream 5: its heartbeat is kept fresh (a beat older than 6 s counts as dead); stream 6 has none
  fs.mkdirSync(`${s.optionen.musterOrdner}5`, { recursive: true });
  const schlag = () => fs.writeFileSync(path.join(`${s.optionen.musterOrdner}5`, 'lebt.json'), JSON.stringify({ zeit: Date.now(), strom: 5, ziel: 'x' }));
  schlag();
  const herz = setInterval(schlag, 1000);
  t.after(() => clearInterval(herz));
  const stimme = async (a) => { const r = await c.callTool({ name: 'stimme', arguments: a }); return { isError: r.isError === true, text: r.content[0].text }; };

  for (const [n, name] of [[1, 'eins'], [3, 'drei'], [4, 'vier']]) {
    const r = await stimme({ dateien: dateien.slice(0, n), stil: 'roh', name, kanal: 'erz/5' });
    assert.equal(r.isError, false, `${n} phrases: ${r.text}`);
    const j = JSON.parse(r.text);
    const schnitt = JSON.parse(fs.readFileSync(path.join(d.sampler, j.schnitt, 'schnitt.json'), 'utf8'));
    const slot = 90000;   // one bar at 128 BPM
    assert.deepEqual(schnitt.grenzen, Array.from({ length: n + 1 }, (_, i) => i * slot), `${n} phrases: slice i is phrase i`);
    const geladen = (await ruf(s.url, 'GET', '/graph/plaetze')).j;
    assert.ok(JSON.stringify(geladen).includes(`smp-${j.schnitt}`), `${n} phrases: the slice device is on a slot`);
    assert.equal(anKern(s.log, '/erz/strom').at(-1).felder.ziel, `bk:smp-${j.schnitt}`);
  }

  // a refused graph load says what is already there, so the agent does not build it a second time
  const r = await stimme({ dateien: dateien.slice(0, 2), stil: 'roh', name: 'zwei', kanal: 'erz/6' });
  assert.equal(r.isError, true);
  assert.match(r.text, /kein_erzeuger/);
  const detail = JSON.parse(r.text).detail;
  assert.deepEqual(detail.getan, ['loop', 'schnitt']);
  assert.equal(detail.graph, `smp-${detail.schnitt}`);

  // what the server would refuse after the loop is built is refused before anything exists
  for (const a of [{ kanal: 'pad/1' }, { kanal: 'erz/5', scheiben: 3 }]) {
    const x = await stimme({ dateien: dateien.slice(0, 1), stil: 'roh', name: 'nie', ...a });
    assert.equal(x.isError, true, JSON.stringify(a));
    assert.equal(fs.existsSync(path.join(d.loops, 'nie')), false, `no loop for ${JSON.stringify(a)}`);
  }
});
