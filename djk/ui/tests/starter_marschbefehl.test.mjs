// The Marschbefehl starter project rendered for real through the export path: the kits and graphs come from the starter itself in a throw-away
// folder. Only the first four bars of one drop are rendered, as mix and with the dub chords alone (the whole arrangement takes many minutes).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { saubereUmgebung } from './support/environment.mjs';

const DJK = path.resolve(import.meta.dirname, '..', '..');
const WERKZEUG = path.join(DJK, 'starter', 'render_project.ts');
const RENDER = process.env.CYPHERDJ_RENDER || path.join(DJK, 'core', 'build', 'cypherdj-render');
const JUNGLE_BEAT = 6 * 32 * 4;   // unit 7 of 18 starts here (starter/marschbefehl/arrangement.py)

test('real render of the Marschbefehl project: the Jungle drop sounds, loud enough and not clipped', { timeout: 1_800_000 }, (t) => {
  assert.ok(fs.existsSync(RENDER), `CYPHERDJ_RENDER must point at a built cypherdj-render (got ${RENDER})`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-starter-marsch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = saubereUmgebung(dir);
  fs.mkdirSync(env.HOME, { recursive: true });
  const kits = path.join(dir, 'kits'), bk = path.join(dir, 'baukasten'), pj = path.join(dir, 'project.json');
  const py = process.env.CYPHERDJ_PYTHON ?? 'python3';
  const e = { ...env, CYPHERDJ_PYTHON: py, CYPHERDJ_KIT_ORDNER: kits, CYPHERDJ_BK_ORDNER: bk, PYTHONPATH: `${DJK}:${path.join(DJK, 'ablage')}` };
  const schritt = (argv, erlaubt = [0]) => {
    const r = spawnSync(argv[0], argv.slice(1), { env: e, encoding: 'utf8' });
    assert.ok(erlaubt.includes(r.status), `${argv.join(' ')}: rc ${r.status} ${r.stdout}\n${r.stderr}`);
    return r;
  };
  // 4 = done with skipped steps (no cargo or scipy for some sample packs); the graphs of this project are all there then
  schritt(['bash', path.join(DJK, 'start', 'djk-starter'), '--nur', 'graphen'], [0, 4]);
  schritt([py, '-c', 'import sys; from pathlib import Path; from starter.marschbefehl import sounds; sounds.build_kits(Path(sys.argv[1]))', kits]);
  schritt([py, '-m', 'starter.marschbefehl.arrangement', pj]);
  const r = schritt([process.execPath, WERKZEUG, '--projekt', pj, '--aus', path.join(dir, 'drop.wav'), '--von-beat', String(JUNGLE_BEAT),
    '--bis-beat', String(JUNGLE_BEAT + 16), '--kit-ordner', kits, '--bk-ordner', bk, '--frist-s', '1500']);
  const mix = JSON.parse(r.stdout.trim().split('\n').at(-1));
  console.log(`# measured drop: rms_db ${mix.rms_db} spitze_db ${mix.spitze_db}`);
  assert.ok(mix.rms_db > -24 && mix.rms_db < -10, `drop rms ${mix.rms_db}`);
  assert.ok(mix.spitze_db <= -0.3 && mix.spitze_db > -9, `drop peak ${mix.spitze_db}`);

  const dub = JSON.parse(fs.readFileSync(pj, 'utf8')).spuren.find((s) => s.name === 'Dub Chords');
  const s = schritt([process.execPath, WERKZEUG, '--projekt', pj, '--aus', path.join(dir, 'dub.wav'), '--von-beat', String(JUNGLE_BEAT),
    '--bis-beat', String(JUNGLE_BEAT + 16), '--kit-ordner', kits, '--bk-ordner', bk, '--nur', dub.id, '--frist-s', '1500']);
  const allein = JSON.parse(s.stdout.trim().split('\n').at(-1));
  console.log(`# measured dub chords alone: rms_db ${allein.rms_db} spitze_db ${allein.spitze_db}`);
  assert.ok(allein.spitze_db > mix.spitze_db - 20 && allein.rms_db > mix.rms_db - 24, `the dub chords are heard under the mix (${allein.rms_db}, ${allein.spitze_db})`);
});
