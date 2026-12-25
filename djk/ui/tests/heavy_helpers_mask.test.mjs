// Heavy helper processes never run on the processors of the audio core: with a mask from djk-start (CYPHERDJ_STEMS_CPUS) the track preparation,
// the section recompute, the deck stems and the drum pattern all start through it, the preparation with the threads the core can bear.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// the first processor this run may use: the mask under test
const CPU = /^Cpus_allowed_list:\s*(\d+)/m.exec(fs.readFileSync('/proc/self/status', 'utf8'))[1];
process.env.CYPHERDJ_STEMS_CPUS = CPU;
delete process.env.OMP_NUM_THREADS;
const { Vorbereiter } = await import('../media_library.ts');
const { AbschnittLauf } = await import('../abschnitt_run.ts');
const { pythonPatternRun } = await import('../areas/live/drum_pattern.ts');
const { stemsJobCommand, StemJobs } = await import('../areas/live/deck_stems.ts');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f) => { for (let i = 0; i < 500; i++) { const r = f(); if (r) return r; await wait(20); } assert.fail('condition not met'); };

/** a stand-in for python: notes the mask, the threads and its arguments, then answers `answer` */
function stub(t, answer = '{"status":"vorhanden"}') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-hm-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const sh = path.join(d, 'python'), out = path.join(d, 'seen');
  fs.writeFileSync(sh, `#!/bin/sh\n{ grep Cpus_allowed_list /proc/$$/status | tr -cd '0-9,\\n-'; echo "omp=$OMP_NUM_THREADS"; echo "args=$*"; } > ${out}.tmp\nmv ${out}.tmp ${out}\necho '${answer}'\n`, { mode: 0o755 });
  return { d, sh, seen: async () => { await until(() => fs.existsSync(out)); const [cpus, omp, args] = fs.readFileSync(out, 'utf8').split('\n'); return { cpus, omp, args }; } };
}

test('track preparation: masked, two threads', async (t) => {
  const s = stub(t);
  const v = new Vorbereiter({ python: s.sh, cwd: s.d, bestand: s.d });
  t.after(() => v.stoppe());
  v.starte('0123456789abcdef', '/q.wav', 'title');
  const seen = await s.seen();
  assert.equal(seen.cpus, CPU);
  assert.equal(seen.omp, 'omp=2');
  assert.match(seen.args, /--faeden 2/);
});

test('section recompute: masked', async (t) => {
  const s = stub(t);
  const l = new AbschnittLauf({ python: s.sh, cwd: s.d, bestand: s.d });
  t.after(() => l.stoppe());
  l.starte('0123456789abcdef');
  assert.equal((await s.seen()).cpus, CPU);
});

test('drum pattern: masked', async (t) => {
  const s = stub(t, '{"status":"ok","separated":false}');
  await pythonPatternRun(s.sh, s.d)({ file: '/q.f32', f0: 0, bpm: 128, beats: 8, separate: true, cyclic: false, title: 't', kind: 'deck' }, 2);
  assert.equal((await s.seen()).cpus, CPU);
});

test('deck stems: masked, two threads', async (t) => {
  const s = stub(t, '{"status":"exists"}');
  const jobs = new StemJobs({ command: (mid) => stemsJobCommand(s.sh, mid, s.d, s.d) });
  t.after(() => jobs.stop());
  jobs.start('0123456789abcdef');
  const seen = await s.seen();
  assert.equal(seen.cpus, CPU);
  assert.equal(seen.omp, 'omp=2');
  assert.match(seen.args, /^args=-m vorbereitung stems --material-id 0123456789abcdef --bestand /);
});
