// The end of an agent session without `ohr stopp`: the ear's own recording must not keep running. The real hand (stdio) against a fake page server.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

async function aufbau(t, { standMs = 0 } = {}) {
  const gesehen = [], namen = { start: null, stopp: null };
  let datei = null;
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      gesehen.push(`${q.method} ${q.url.split('?')[0]}`);
      let j = { ok: true };
      if (q.url === '/mitschnitt/stand') j = datei === null ? { laeuft: false } : { laeuft: true, datei, segmente: [{ datei, offen: true }] };
      if (q.url === '/mitschnitt/start') { namen.start = JSON.parse(b).name; datei = `/nonexistent-ear/${namen.start}.wav`; j = { ok: true, datei }; }
      if (q.url === '/mitschnitt/stopp') { namen.stopp = JSON.parse(b).name; datei = null; }
      const antworte = () => { a.writeHead(200, { 'content-type': 'application/json' }); a.end(JSON.stringify(j)); };
      // only the question of the clean-up is slow, so that a second signal arrives before the stop is sent
      if (q.url === '/mitschnitt/stand' && datei !== null && standMs > 0) setTimeout(antworte, standMs); else antworte();
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const p = spawn(process.execPath, [HAND, '--seite', `http://127.0.0.1:${s.address().port}`], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, DJK_HAND_SCHLUESSEL_DATEI: '' } });
  t.after(() => { p.kill('SIGKILL'); s.closeAllConnections(); s.close(); });
  const fertig = new Promise((ok) => p.on('exit', (code, signal) => ok({ code, signal })));
  let puffer = ''; const offen = new Map(); let id = 0;
  p.stdout.on('data', (x) => { puffer += x; let i; while ((i = puffer.indexOf('\n')) >= 0) { const m = JSON.parse(puffer.slice(0, i)); puffer = puffer.slice(i + 1); offen.get(m.id)?.(m); } });
  const rpc = (method, params) => new Promise((ok) => { const n = ++id; offen.set(n, ok); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); });
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } });
  const r = await rpc('tools/call', { name: 'ohr', arguments: { aktion: 'start' } });
  assert.match(r.result.content[0].text, /"mitschnitt":"eigener"/);
  return { p, gesehen, namen, fertig };
}
/** The exit of the hand, or a failure after `ms`. */
const ende = (fertig, ms = 30000) => Promise.race([fertig, new Promise((_, f) => setTimeout(() => f(new Error(`the hand did not exit within ${ms} ms`)), ms).unref())]);

for (const [wie, beende] of [['the end of stdin', (p) => p.stdin.end()], ['SIGTERM', (p) => p.kill('SIGTERM')], ['SIGINT', (p) => p.kill('SIGINT')]]) {
  test(`ohr: ${wie} stops the ear's own recording and the hand exits`, { timeout: 90000 }, async (t) => {
    const { p, gesehen, namen, fertig } = await aufbau(t);
    beende(p);
    const e = await ende(fertig);
    assert.equal(gesehen.filter((x) => x === 'POST /mitschnitt/stopp').length, 1, gesehen.join(', '));
    assert.equal(namen.stopp, namen.start, 'the stop names the recording it means');
    assert.equal(e.code, 0, JSON.stringify(e));
  });
}

const gleich = (ms) => new Promise((ok) => setTimeout(ok, ms));
for (const [wie, beende] of [
  ['SIGINT and then SIGTERM', async (p) => { p.kill('SIGINT'); await gleich(150); p.kill('SIGTERM'); }],
  ['SIGINT twice', async (p) => { p.kill('SIGINT'); await gleich(150); p.kill('SIGINT'); }],
  ['the end of stdin and then SIGTERM', async (p) => { p.stdin.end(); await gleich(150); p.kill('SIGTERM'); }],
]) {
  test(`ohr: ${wie}, before the stop is sent, still stops the ear's own recording`, { timeout: 90000 }, async (t) => {
    const { p, gesehen, fertig } = await aufbau(t, { standMs: 600 });
    await beende(p);
    const e = await ende(fertig);
    assert.equal(gesehen.filter((x) => x === 'POST /mitschnitt/stopp').length, 1, gesehen.join(', '));
    assert.equal(e.code, 0, JSON.stringify(e));
  });
}
