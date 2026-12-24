// The test browser dies with the test that started it: a test process that is killed (time limit, stopped run) leaves no headless Chrome behind.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const CDP = fileURLToPath(new URL('../check/cdp.mjs', import.meta.url));
const alive = (pid) => { try { return !/^State:\s+Z/m.test(fs.readFileSync(`/proc/${pid}/status`, 'utf8')); } catch { return false; } };

test('a killed test process takes its headless browser with it', { timeout: 60_000 }, async (t) => {
  const owner = spawn(process.execPath, ['--input-type=module', '-e',
    `const { starteBrowser } = await import(${JSON.stringify(CDP)}); const b = await starteBrowser(); console.log(JSON.stringify({ pid: b.pid, profile: b.profile })); setInterval(() => {}, 1000);`],
  { stdio: ['ignore', 'pipe', 'inherit'] });
  const { pid, profile } = await new Promise((ok, no) => {
    let out = '';
    owner.stdout.on('data', (d) => { out += d; if (out.includes('\n')) ok(JSON.parse(out)); });
    owner.once('exit', (c) => no(new Error(`the owner ended early: ${c}`)));
  });
  t.after(() => {
    if (alive(pid)) process.kill(pid, 'SIGKILL');
    // a helper process of the dead browser may still write its profile on a busy machine; the folder lies in /tmp and is not what this test is about
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }); } catch { /* left to /tmp */ }
  });
  assert.ok(alive(pid), 'the browser runs while its owner lives');
  owner.kill('SIGKILL');
  for (let i = 0; i < 100 && alive(pid); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(alive(pid), false, 'the browser is still running after its owner was killed');
});
