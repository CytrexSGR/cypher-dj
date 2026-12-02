// Content model slice 1, target acceptance (T13): material for check/abnahme_inhalt.mjs. One real track file becomes the catalogue of a test instance
// (the clip's source is found through the catalogue, as the analysis job needs a file for the sha) and the aufbau.json the acceptance reads.
// The script starts nothing and writes nothing outside --ziel. Read-only: one GET /pegel of the running studio (quiet-studio check, see below).
// Call order (the main instance runs it; test instance letters b, d or e only, never f, never the operation):
//   1  node check/inhalt_setup.mjs --ziel /dev/shm/inhalt-ziel --quelle <real track, >= 60 s, clear key> [--bpm <catalogue tempo>] [--studio http://127.0.0.1:47300]
//      writes /dev/shm/inhalt-ziel/aufbau.json and katalog.sqlite; refuses (exit 3) when the studio is not quiet (master maximum of the last
//      second above -60 dB): wait and run again later.
//      Default track for the first run (major key known): ~/werkstatt/suno-dur-1202/Golden Hour Steps (F major).wav
//      (the relative key to set in Z4 is then D minor; the detected key must be F major).
//   2  CYPHERDJ_KATALOG=/dev/shm/inhalt-ziel/katalog.sqlite DJK=<worktree>/djk djk/start/djk-start --instanz e      (silent sink; the instance runs the
//      main checkout's binaries, DJK of the worktree only supplies the page sources; no core build in a worktree)
//   3  node check/acceptance_inhalt.mjs --url http://127.0.0.1:52300 --aufbau /dev/shm/inhalt-ziel/aufbau.json [--ausgabe <folder>]
//      (default folder ~/messungen/2026-12-02-ara2/abnahme-slice1/). Then the screenshot step of the plan by the main instance, then stop instance e.
// Output: one JSON line {katalog, sha, pfad, titel, dauer_s, bpm, ziel} (also written as aufbau.json).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { baueKatalog } from '../tests/support/catalog.mjs';

const { values: opt } = parseArgs({ options: { ziel: { type: 'string' }, quelle: { type: 'string' }, bpm: { type: 'string' }, studio: { type: 'string' }, 'ohne-stille': { type: 'boolean' }, trocken: { type: 'boolean' } } });
const usage = (t) => { process.stderr.write(`inhalt_aufbau: ${t}\nusage: node check/inhalt_setup.mjs --ziel <folder> --quelle <track file, >= 60 s> [--bpm <60..200>] [--studio <url>] [--ohne-stille] [--trocken]\n`); process.exit(2); };
if (!opt.ziel || !opt.quelle) usage('--ziel and --quelle are required');
const quelle = path.resolve(opt.quelle.replace(/^~(?=\/|$)/, os.homedir()));
if (!fs.existsSync(quelle) || !fs.statSync(quelle).isFile()) usage(`--quelle ${quelle} is not a file`);
const bpm = opt.bpm === undefined ? null : Number(opt.bpm);
if (bpm !== null && !(Number.isFinite(bpm) && bpm >= 60 && bpm <= 200)) usage('--bpm: a number from 60 to 200');
const studio = (opt.studio ?? 'http://127.0.0.1:47300').replace(/\/$/, '');
const ziel = path.resolve(opt.ziel);

// duration in seconds (ffprobe, read-only)
const p = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', quelle], { encoding: 'utf8' });
const dauer = Number(String(p.stdout).trim());
if (p.status !== 0 || !Number.isFinite(dauer)) usage(`ffprobe cannot read the duration of ${quelle}: ${String(p.stderr).trim().slice(0, 200)}`);
if (dauer < 60) usage(`--quelle is ${dauer.toFixed(1)} s long, at least 60 s needed`);
if (opt.trocken) { process.stdout.write(`trocken: ok, ${quelle}, ${dauer.toFixed(2)} s, bpm ${bpm ?? '-'}, studio ${studio}, ziel ${ziel}\n`); process.exit(0); }

// quiet-studio check (read-only): the master maximum of the last second must be below -60 dB
if (!opt['ohne-stille']) {
  let max = null;
  try {
    const r = await fetch(`${studio}/pegel?sek=1`, { signal: AbortSignal.timeout(5000) });
    max = (await r.json())?.kanaele?.master?.max_db;
  } catch (e) { usage(`quiet check: ${studio}/pegel not readable (${e.message}); pass --ohne-stille only when no studio runs`); }
  if (!(typeof max === 'number' && max < -60)) {
    process.stderr.write(`inhalt_aufbau: the studio is not quiet (master maximum ${max} dB, needed below -60 dB): wait and run again later\n`);
    process.exit(3);
  }
  process.stderr.write(`inhalt_aufbau: studio quiet (master maximum ${max} dB)\n`);
}

const hash = crypto.createHash('sha256');
await new Promise((ok, fehl) => { fs.createReadStream(quelle).on('data', (d) => hash.update(d)).on('end', ok).on('error', fehl); });
const sha = hash.digest('hex');
const titel = path.basename(quelle, path.extname(quelle));
fs.mkdirSync(ziel, { recursive: true });
fs.rmSync(path.join(ziel, 'katalog.sqlite'), { force: true });
const katalog = baueKatalog(ziel, [{ n: 1, typ: 'track', werk_id: 1, sha, shas: sha, titel, ...(bpm === null ? {} : { bpm }), dauer_s: dauer, pfad: quelle }]);
const aus = { katalog, sha, pfad: quelle, titel, dauer_s: dauer, bpm, ziel };
fs.writeFileSync(path.join(ziel, 'aufbau.json'), `${JSON.stringify(aus, null, 1)}\n`);
process.stdout.write(`${JSON.stringify(aus)}\n`);
