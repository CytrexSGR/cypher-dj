// The user's workshop (`cypher-dj workshop`) as the page server sees it: which interpreter a job runs with, what happens while there is none
// (PREPARE answers at once with the command and the download size, reason workshop_missing, nothing is started), and that a workshop set up while
// the page runs is used by the next job. The interpreters are shell stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { jobPython, workshopMissing } from '../workshop.ts';
import { WORKSHOP_MB, WORKSHOP_MISSING_TEXT } from '../workshop_text.ts';
import { GRUND_TEXT } from '../http/reasons.ts';
import { stapel, post, tmpMt, baueEinleser, mid, REPO } from './support/media_library.mjs';

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const exe = (file, text = '#!/bin/sh\nexit 0\n') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode: 0o755 }); return file; };
/** A workshop as `cypher-dj workshop` leaves it, in `folder`; `python` is what its interpreter runs. */
function userWorkshop(d, folder, { python = '#!/bin/sh\nexit 0\n', ready = true } = {}) {
  const real = exe(path.join(d, 'usr', 'bin', 'python3.12'), python);
  fs.mkdirSync(path.join(folder, 'venv', 'bin'), { recursive: true });
  fs.mkdirSync(path.join(folder, 'venv', 'lib', 'python3.12'), { recursive: true });
  fs.symlinkSync(real, path.join(folder, 'venv', 'bin', 'python'));
  if (ready) fs.writeFileSync(path.join(folder, 'ready'), '{}\n');
  return path.join(folder, 'venv', 'bin', 'python');
}

test('jobPython: CYPHERDJ_PYTHON, the workshop next to the code, the user\'s workshop, then as before', (t) => {
  const d = tmp(t), repo = path.join(d, 'opt'), folder = path.join(d, 'ws'), env = { CYPHERDJ_WORKSHOP: folder };
  fs.mkdirSync(repo);
  const pkg = exe(path.join(repo, '.venv', 'bin', 'python'));
  assert.equal(jobPython(repo, env), pkg);
  userWorkshop(d, folder, { ready: false });
  assert.equal(jobPython(repo, env), pkg, 'a half installed workshop is not used');
  fs.writeFileSync(path.join(folder, 'ready'), '{}\n');
  assert.equal(jobPython(repo, env), path.join(folder, 'venv', 'bin', 'python'));
  const code = exe(path.join(repo, 'djk', 'workshop', '.venv', 'bin', 'python'));
  assert.equal(jobPython(repo, env), code);
  const own = exe(path.join(d, 'own-python'));
  assert.equal(jobPython(repo, { ...env, CYPHERDJ_PYTHON: own }), own);
});

test('jobPython and ablage.workshop choose the same interpreter', (t) => {
  const d = tmp(t), folder = path.join(d, 'ws'), djk = path.join(d, 'opt', 'djk');
  fs.mkdirSync(djk, { recursive: true });
  const user = userWorkshop(d, folder);
  const env = { HOME: d, CYPHERDJ_WORKSHOP: folder, PATH: process.env.PATH };
  const py = execFileSync('python3', ['-c', 'import sys; from pathlib import Path; from ablage import workshop as W; print(W.job_python(None, Path(sys.argv[1])))', djk],
    { cwd: path.join(REPO, 'djk'), env, encoding: 'utf8' }).trim();
  assert.equal(py, user);
  assert.equal(jobPython(path.join(d, 'opt'), env), user);
});

test('workshopMissing: without a workshop the interpreter of today is asked for the modules', async (t) => {
  const d = tmp(t), repo = path.join(d, 'opt'), folder = path.join(d, 'ws'), env = { CYPHERDJ_WORKSHOP: folder };
  fs.mkdirSync(repo);
  exe(path.join(repo, '.venv', 'bin', 'python'), '#!/bin/sh\nexit 1\n');
  assert.equal(await workshopMissing(repo, env), true);
  exe(path.join(repo, '.venv', 'bin', 'python'), '#!/bin/sh\nexit 0\n');
  assert.equal(await workshopMissing(repo, env), false);
  exe(path.join(repo, '.venv', 'bin', 'python'), '#!/bin/sh\nexit 1\n');
  userWorkshop(d, folder);
  assert.equal(await workshopMissing(repo, env), false);
});

test('the sentence names the command and the size, and the reason has a text', () => {
  assert.match(WORKSHOP_MISSING_TEXT, /cypher-dj workshop/);
  assert.match(WORKSHOP_MISSING_TEXT, new RegExp(`\\b${WORKSHOP_MB} MB\\b`));
  assert.ok(WORKSHOP_MISSING_TEXT.length <= 160, 'it also fits the note of a folder that was read');
  assert.equal(GRUND_TEXT.workshop_missing, WORKSHOP_MISSING_TEXT);
  // the same sentence answers PREPARE, PREPARE NOW, PREPARE ALL and the PRODUCTION stems menu: it names none of the buttons
  assert.doesNotMatch(WORKSHOP_MISSING_TEXT, /PREPARE/);
  assert.match(WORKSHOP_MISSING_TEXT, /try again\.$/);
});

test('PREPARE while the workshop is missing: 409 workshop_missing at once, nothing is started, PREPARE ALL too', async (t) => {
  const mt = tmpMt(t);
  const e = baueEinleser(tmp(t));
  let missing = true;
  const s = await stapel(t, { mediathek: mt.db, python: e.skript, workshopMissing: () => missing });
  const a = await post(s.url, '/mediathek/vorbereiten', { material_id: mid(5) });
  assert.equal(a.code, 409, JSON.stringify(a.j));
  assert.deepEqual([a.j.ok, a.j.grund, a.j.fehler, a.j.text], [false, 'workshop_missing', 'workshop_missing', WORKSHOP_MISSING_TEXT]);
  const set = await post(s.url, '/sammlungen', { name: 'evening', art: 'set' });
  await post(s.url, `/sammlungen/${set.j.slug}/posten`, { art: 'track', material_id: mid(5) });
  const all = await post(s.url, `/sammlungen/${set.j.slug}/vorbereiten`, {});
  assert.equal(all.code, 409, JSON.stringify(all.j));
  assert.equal(all.j.grund, 'workshop_missing');
  assert.equal(e.laeufe().length, 0, 'no job was started');
  // a refusal that has nothing to do with the workshop stays what it was
  assert.equal((await post(s.url, '/mediathek/vorbereiten', { material_id: 'nope' })).code, 400);
  missing = false;
  assert.equal((await post(s.url, '/mediathek/vorbereiten', { material_id: mid(5) })).code, 202);
});

test('a workshop set up while the page runs is used by the next PREPARE', async (t) => {
  const mt = tmpMt(t), d = tmp(t), folder = path.join(d, 'ws'), log = path.join(d, 'ran');
  const vorher = { p: process.env.CYPHERDJ_PYTHON, w: process.env.CYPHERDJ_WORKSHOP };
  delete process.env.CYPHERDJ_PYTHON;
  process.env.CYPHERDJ_WORKSHOP = folder;
  t.after(() => {
    if (vorher.p === undefined) delete process.env.CYPHERDJ_PYTHON; else process.env.CYPHERDJ_PYTHON = vorher.p;
    if (vorher.w === undefined) delete process.env.CYPHERDJ_WORKSHOP; else process.env.CYPHERDJ_WORKSHOP = vorher.w;
  });
  // a workshop next to the code wins, and some checkouts have one (the CI runner does): this test does not see it
  const next = path.join(REPO, 'djk', 'workshop', '.venv', 'bin', 'python'), exists = fs.existsSync;
  t.mock.method(fs, 'existsSync', (p) => p !== next && exists(p));
  const s = await stapel(t, { mediathek: mt.db });
  userWorkshop(d, folder, { python: `#!/bin/sh\necho "$@" >> '${log}'\necho '{"status":"neu","material_id":"x"}'\n` });
  const a = await post(s.url, '/mediathek/vorbereiten', { material_id: mid(5) });
  assert.equal(a.code, 202, JSON.stringify(a.j));
  for (const t0 = Date.now(); !fs.existsSync(log) && Date.now() - t0 < 15000;) await new Promise((r) => setTimeout(r, 20));
  assert.match(fs.readFileSync(log, 'utf8'), /-m werkstatt\.einzeln/);
});
