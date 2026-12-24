// Corpus check: a frozen snapshot of projects must still go through the load and save path of the studio to exactly the bytes
// that were frozen beside each project. The snapshot lives outside the repo; folder names appear on stdout only.
//
//   node djk/tools/corpus_check.mjs --freeze --corpus DIR   write <DIR>/<name>/expected.json and <DIR>/SHA256SUMS
//   node djk/tools/corpus_check.mjs [--corpus DIR]          check (default $CYPHERDJ_CORPUS)
//
// `expected.json` is `stored(project.json)`: what the studio writes after loading the project (storage.ts `lies`, then `schreibe`).
// Comparing against it, not against the bytes of project.json, keeps an older stored form from counting as a failure.
// A snapshot of an older project format does not load: convert it and freeze it again.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadProjects } from './golden_coverage.mjs';
import { pruefeProjekt } from '../ui/project/model.ts';
import { normalisiere } from '../ui/project/storage.ts';

const SUMS = 'SHA256SUMS';

// The load and save path of the studio: check, normalise, serialise.
export function stored(doc) {
  const g = pruefeProjekt(doc);
  if ('fehler' in g) throw new Error(g.fehler);
  return JSON.stringify(normalisiere(g.projekt), null, 1) + '\n';
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const fileSha = (file) => sha256(fs.readFileSync(file));

export function freeze(dir) {
  const projects = loadProjects(dir);
  if (!projects.length) throw new Error(`no project folder in ${dir}`);
  const out = [];
  const bad = [];
  for (const { name, doc } of projects) {
    try {
      out.push({ name, text: stored(doc) });
    } catch (err) {
      bad.push(`${name}: ${err.message}`);
    }
  }
  if (bad.length) throw new Error(`freeze refused, ${bad.length} project(s) do not load:\n${bad.join('\n')}`);
  for (const { name, text } of out) fs.writeFileSync(path.join(dir, name, 'expected.json'), text);
  const lines = [];
  for (const { name } of out) {
    for (const f of ['project.json', 'expected.json']) lines.push([`${name}/${f}`, fileSha(path.join(dir, name, f))]);
  }
  lines.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  fs.writeFileSync(path.join(dir, SUMS), lines.map(([p, h]) => `${h}  ${p}\n`).join(''));
  return out.length;
}

// Folder names and files listed in SHA256SUMS: { names: sorted unique folder names, sums: Map<relative path, hex> }.
function readSums(dir) {
  const file = path.join(dir, SUMS);
  if (!fs.existsSync(file)) return null;
  const sums = new Map();
  const names = new Set();
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = /^([0-9a-f]{64}) {2}([^/\\\0]+)\/(project\.json|expected\.json)$/.exec(line);
    if (!m || m[2] === '.' || m[2] === '..' || m[2].startsWith('.')) continue;
    sums.set(`${m[2]}/${m[3]}`, m[1]);
    names.add(m[2]);
  }
  return { names: [...names].sort(), sums };
}

// A project folder of the corpus is a real directory, never a symlink.
const isRealDir = (p) => {
  try {
    return fs.lstatSync(p).isDirectory();
  } catch {
    return false;
  }
};

// -> { lines: string[], n, same, failed } or null when the corpus is missing
export function check(dir) {
  if (!dir || !isRealDir(dir)) return null;
  const listed = readSums(dir);
  if (!listed || !listed.names.length) return null;
  const lines = [];
  let same = 0;
  for (const name of listed.names) {
    const folder = path.join(dir, name);
    let format = '?';
    let verdict;
    try {
      if (!isRealDir(folder)) throw new Error('sha256');
      for (const f of ['project.json', 'expected.json']) {
        const want = listed.sums.get(`${name}/${f}`);
        const file = path.join(folder, f);
        if (!want || !fs.existsSync(file) || fileSha(file) !== want) throw new Error('sha256');
      }
      const text = fs.readFileSync(path.join(folder, 'project.json'), 'utf8');
      const doc = JSON.parse(text);
      if (doc && typeof doc.format === 'string') format = doc.format;
      const s1 = stored(doc);
      if (s1 !== fs.readFileSync(path.join(folder, 'expected.json'), 'utf8')) throw new Error('differs');
      if (stored(JSON.parse(s1)) !== s1) throw new Error('not a fixpoint');
      verdict = 'same';
      same++;
    } catch (err) {
      verdict = `FAILED ${err.message}`;
    }
    lines.push(`CORPUS ${name} ${format} ${verdict}`);
  }
  const n = listed.names.length;
  lines.push(`CORPUS n=${n} same=${same} failed=${n - same}`);
  return { lines, n, same, failed: n - same };
}

function parseArgs(argv) {
  const o = { freeze: false, corpus: process.env.CYPHERDJ_CORPUS || '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--freeze') o.freeze = true;
    else if (a === '--corpus') o.corpus = argv[++i] ?? '';
    else throw new Error(`unknown argument ${a}`);
  }
  if (o.corpus) o.corpus = path.resolve(o.corpus);
  return o;
}

function main(argv) {
  const o = parseArgs(argv);
  if (o.freeze) {
    if (!o.corpus) throw new Error('--freeze needs --corpus DIR');
    try {
      console.log(`FROZEN n=${freeze(o.corpus)}`);
      return 0;
    } catch (err) {
      console.error(err.message);
      return 1;
    }
  }
  const r = check(o.corpus);
  if (!r) {
    console.log(`CORPUS missing ${o.corpus || '(no --corpus and CYPHERDJ_CORPUS unset)'}`);
    return 1;
  }
  console.log(r.lines.join('\n'));
  return r.failed > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 2;
  }
}
