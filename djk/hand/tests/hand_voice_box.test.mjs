// djk-hand ansage with a file: the clip is rendered through Voice Box (graph_render, a stub here that halves the samples) and queued for the voice
// player (a temp folder stands in for its spool), then the line is shown in the voice colour. Fake page server and temp folders only.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const RATE = 48000;

/** A 16-bit mono WAV of `seconds` of a 220 Hz tone, peak `amp` of full scale. */
function wav(file, seconds, amp = 16000 / 32768) {
  const n = Math.round(seconds * RATE), b = Buffer.alloc(44 + 2 * n);
  b.write('RIFF', 0); b.writeUInt32LE(36 + 2 * n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(2 * RATE, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(2 * n, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(32768 * amp * Math.sin(2 * Math.PI * 220 * i / RATE)), 44 + 2 * i);
  fs.writeFileSync(file, b);
}

/** The peak of a queued clip (raw f32). */
function peakOf(spool) {
  const b = fs.readFileSync(path.join(spool, fs.readdirSync(spool)[0]));
  let p = 0;
  for (let o = 0; o + 4 <= b.length; o += 4) p = Math.max(p, Math.abs(b.readFloatLE(o)));
  return p;
}

// `me(n)`: what GET /hand/ich answers to the n-th question (the page server is the owner of Stop Cypher and of the key level)
/** A process the hand takes for the voice player: a link to node under the player's name, idle until the test ends. */
async function fakePlayer(t, dir) {
  const link = path.join(dir, 'cypherdj-stimme');
  fs.symlinkSync(process.execPath, link);
  const env = { ...process.env };
  delete env.CYPHERDJ_INSTANZ;
  const p = spawn(link, ['-e', 'setTimeout(() => {}, 120000)'], { env, stdio: 'ignore' });   // ends by itself: a killed test run leaves no player behind
  t.after(() => p.kill('SIGKILL'));
  await new Promise((ok, no) => { p.once('spawn', ok); p.once('error', no); });
}

async function setup(t, { spoolExists = true, player = true, line = null, me = () => ({ id: 'agent', stufe: 'schreiben', gestoppt: false }) } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-box-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const spool = path.join(dir, 'spool');
  if (spoolExists) fs.mkdirSync(spool);
  if (player) await fakePlayer(t, dir);
  // stands in for graph_render: keeps the arguments, halves every sample of stdin
  const stub = path.join(dir, 'graph_render.py');
  fs.writeFileSync(stub, `#!/usr/bin/env python3\nimport sys, array\nopen(${JSON.stringify(path.join(dir, 'args.txt'))}, 'w').write('\\n'.join(sys.argv[1:]))\n`
    + `a = array.array('f'); a.frombytes(sys.stdin.buffer.read())\nsys.stdout.buffer.write(array.array('f', [v * 0.5 for v in a]).tobytes())\n`, { mode: 0o755 });
  const seen = [];
  let asked = 0;
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      seen.push({ method: q.method, path: q.url, body: b ? JSON.parse(b) : null });
      let code = 200, j = { ok: true };
      if (q.url === '/hand/ich') j = me(asked++);
      else if (q.url === '/lage') j = { uhr: { bpm: 170, beat: 12 } };
      else if (q.url === '/presets/werk/baukasten/fx-voice-box-dub-shout') j = { graph: 'fx-voice-box', werte: { knob1: 0.1, knob5: 0.75 } };
      else if (q.url.startsWith('/presets/')) { code = 404; j = { fehler: 'preset_unbekannt', text: 'no such preset' }; }
      else if (q.url === '/ansage' && line) [code, j] = line;
      else if (q.url === '/ansage') j = { ok: true, ansage: { text: JSON.parse(b).text, art: JSON.parse(b).quelle === 'stimme' ? 'stimme' : 'tat' } };
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`],
    env: { ...process.env, CYPHERDJ_GRAPH_RENDER: stub, DJK_HAND_VOICE_SPOOL: spool } }));
  t.after(async () => { await c.close(); s.close(); });
  const clip = path.join(dir, 'clip.wav');
  wav(clip, 0.5);
  return { c, seen, dir, spool, clip };
}
const text = (r) => JSON.parse(r.content[0].text);

test('ansage with file: one call renders the clip with the preset at the studio tempo, queues it and shows the line', async (t) => {
  const { c, seen, dir, spool, clip } = await setup(t);
  const r = await c.callTool({ name: 'ansage', arguments: { text: 'take it back', file: clip, voice_box: 'dub-shout' } });
  assert.ok(!r.isError, JSON.stringify(r));
  const args = fs.readFileSync(path.join(dir, 'args.txt'), 'utf8').split('\n');
  assert.match(args[0], /fx-voice-box\.json$/);
  assert.ok(args.includes('bpm=170') && args.includes('1=0.1') && args.includes('5=0.75'), args.join(' '));
  const files = fs.readdirSync(spool);
  assert.equal(files.length, 1);
  assert.match(files[0], /^[0-9]+\.f32$/, 'no half-written file is left');
  const bytes = fs.statSync(path.join(spool, files[0])).size;
  // 0.5 s of tone plus 50 ms after the last audible frame; the silent tail that was rendered is cut off
  assert.ok(bytes >= 0.5 * RATE * 8 && bytes <= 0.6 * RATE * 8, `${bytes} bytes`);
  // Stop Cypher is asked before anything is computed and again right before the clip goes into the queue
  assert.deepEqual(seen.map((g) => [g.method, g.path]), [['GET', '/hand/ich'], ['GET', '/presets/werk/baukasten/fx-voice-box-dub-shout'], ['GET', '/lage'], ['GET', '/hand/ich'], ['POST', '/ansage']]);
  assert.deepEqual(seen.at(-1).body, { text: 'take it back', quelle: 'stimme' });
  assert.equal(text(r).voice_box, 'dub-shout');
});

test('stille alles also stops the speaking clip and drops the waiting ones; an empty queue gets no mark', async (t) => {
  const { c, spool } = await setup(t);
  const empty = await c.callTool({ name: 'stille', arguments: { alles: true } });
  assert.ok(!empty.isError, JSON.stringify(empty));
  assert.deepEqual(fs.readdirSync(spool), [], 'a mark left behind would cut the next clip');
  fs.writeFileSync(path.join(spool, '1.f32.laeuft'), 'x');
  fs.writeFileSync(path.join(spool, '2.f32'), 'x');
  const r = await c.callTool({ name: 'stille', arguments: { alles: true } });
  assert.ok(fs.existsSync(path.join(spool, 'stopp')), JSON.stringify(r));
  assert.ok(text(r).gestoppt.some((x) => x.art === 'stimme'), JSON.stringify(r));
});

test('ansage without file is the old call; voice_box without file is refused', async (t) => {
  const { c, seen, spool } = await setup(t);
  const r = await c.callTool({ name: 'ansage', arguments: { text: 'next up' } });
  assert.ok(!r.isError, JSON.stringify(r));
  assert.deepEqual(seen, [{ method: 'POST', path: '/ansage', body: { text: 'next up' } }]);
  const n = await c.callTool({ name: 'ansage', arguments: { text: 'x', voice_box: 'radio' } });
  assert.ok(n.isError);
  assert.deepEqual(fs.readdirSync(spool), []);
});

test('ansage with file refuses without a voice player, with an unknown sound and with a missing file; nothing is queued or shown', async (t) => {
  const off = await setup(t, { spoolExists: false });
  const a = await off.c.callTool({ name: 'ansage', arguments: { text: 'x', file: off.clip } });
  assert.ok(a.isError);
  assert.match(a.content[0].text, /voice_channel_off/);
  const on = await setup(t);
  for (const args of [{ text: 'x', file: on.clip, voice_box: 'no-such' }, { text: 'x', file: on.clip + '.gone' }, { text: 'x', file: on.clip, voice_box: '../x' }]) {
    const r = await on.c.callTool({ name: 'ansage', arguments: args });
    assert.ok(r.isError, JSON.stringify(args));
  }
  assert.deepEqual(fs.readdirSync(on.spool), []);
  assert.equal(on.seen.some((g) => g.path === '/ansage'), false);
});

// The folder outlives the player (stopped, or died): a clip put there would be played by the next one, over the music of that moment.
test('the voice folder is left over but no player runs: ansage with file is refused and nothing is queued', async (t) => {
  const { c, seen, spool, clip } = await setup(t, { player: false });
  const r = await c.callTool({ name: 'ansage', arguments: { text: 'x', file: clip, voice_box: 'start' } });
  assert.ok(r.isError, JSON.stringify(r));
  assert.match(r.content[0].text, /voice_channel_off/);
  assert.deepEqual(fs.readdirSync(spool), []);
  assert.equal(seen.some((g) => g.path === '/ansage'), false);
});

// A clip that is queued is heard. A line the page would refuse is therefore refused before anything is spoken, and a refusal after it says so.
test('ansage with file and a line that is too long or missing: nothing is rendered or queued', async (t) => {
  const { c, seen, dir, spool, clip } = await setup(t);
  for (const args of [{ text: 'x'.repeat(301), file: clip }, { file: clip }, { text: 7, file: clip }]) {
    const r = await c.callTool({ name: 'ansage', arguments: { ...args, voice_box: 'start' } });
    assert.ok(r.isError, JSON.stringify(r));
    assert.match(r.content[0].text, /text_zu_lang|text_muss_text/);
  }
  assert.deepEqual(fs.readdirSync(spool), []);
  assert.equal(fs.existsSync(path.join(dir, 'args.txt')), false);
  assert.equal(seen.length, 0);
});

test('the page refuses the line after the clip is queued: the error says that it will be heard and must not be sent again', async (t) => {
  const { c, spool, clip } = await setup(t, { line: [400, { fehler: 'ziel_ungueltig', text: 'ziel: an object' }] });
  const r = await c.callTool({ name: 'ansage', arguments: { text: 'x', file: clip, voice_box: 'start', ziel: { strom: 99 } } });
  assert.ok(r.isError);
  assert.match(r.content[0].text, /ziel_ungueltig/);
  assert.match(r.content[0].text, /already queued/);
  assert.match(r.content[0].text, new RegExp(fs.readdirSync(spool)[0]));
});

// The queue of the voice player is a folder: it does not pass the page server, so the hand asks for Stop Cypher itself. What is queued is played,
// also into a running recording.
test('Stop Cypher set: ansage with file renders nothing, queues nothing and shows no line', async (t) => {
  const { c, seen, dir, spool, clip } = await setup(t, { me: () => ({ id: 'agent', stufe: 'schreiben', gestoppt: true }) });
  const r = await c.callTool({ name: 'ansage', arguments: { text: 'x', file: clip, voice_box: 'start' } });
  assert.ok(r.isError);
  assert.match(r.content[0].text, /ki_gestoppt/);
  assert.deepEqual(fs.readdirSync(spool), []);
  assert.equal(fs.existsSync(path.join(dir, 'args.txt')), false, 'graph_render was not started');
  assert.equal(seen.some((g) => g.path === '/ansage'), false);
});

test('Stop Cypher pressed while the clip renders: nothing is queued, not even a half-written file', async (t) => {
  const { c, seen, spool, clip } = await setup(t, { me: (n) => ({ id: 'agent', stufe: 'schreiben', gestoppt: n > 0 }) });
  const r = await c.callTool({ name: 'ansage', arguments: { text: 'x', file: clip, voice_box: 'start' } });
  assert.ok(r.isError);
  assert.match(r.content[0].text, /ki_gestoppt/);
  assert.deepEqual(fs.readdirSync(spool), []);
  assert.equal(seen.some((g) => g.path === '/ansage'), false);
});

test('a key that may only read cannot speak a clip', async (t) => {
  const { c, spool, clip } = await setup(t, { me: () => ({ id: 'agent', stufe: 'lesen', gestoppt: false }) });
  const r = await c.callTool({ name: 'ansage', arguments: { text: 'x', file: clip, voice_box: 'start' } });
  assert.ok(r.isError);
  assert.match(r.content[0].text, /stufe_zu_niedrig/);
  assert.deepEqual(fs.readdirSync(spool), []);
});

// The voice player adds the clip to the ducked music at unity: -12 dB of ducking puts a mix of -11 LUFS at -23. An announcement is brought down to
// -20 LUFS (stereo tone: about -0.7 + 20 log10(peak)), never up.
test('a loud announcement is brought down to -20 LUFS before it is queued; a quiet one keeps its level', async (t) => {
  const loud = await setup(t);
  wav(loud.clip, 1.5, 0.9);   // the stub halves it: peak 0.45, about -8 LUFS
  const a = await loud.c.callTool({ name: 'ansage', arguments: { text: 'x', file: loud.clip, voice_box: 'start' } });
  assert.ok(!a.isError, JSON.stringify(a));
  const lufs = -0.7 + 20 * Math.log10(peakOf(loud.spool));
  assert.ok(lufs > -21 && lufs < -19, `queued at about ${lufs.toFixed(1)} LUFS`);
  const quiet = await setup(t);
  wav(quiet.clip, 1.5, 0.04);   // ffmpeg puts a mono file on two channels at -3 dB, the stub halves it: peak 0.0141, about -38 LUFS
  const b = await quiet.c.callTool({ name: 'ansage', arguments: { text: 'x', file: quiet.clip, voice_box: 'start' } });
  assert.ok(!b.isError, JSON.stringify(b));
  assert.ok(Math.abs(peakOf(quiet.spool) - 0.02 * Math.SQRT1_2) < 0.0005, `${peakOf(quiet.spool)}`);
});
