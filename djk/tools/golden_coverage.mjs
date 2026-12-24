// Key-path coverage of the golden project folders against a frozen list of the key paths of real projects, and the writer of that
// list. The list holds paths only, never values: array elements are `[]`, object keys are `.key`, and every key that is not a plain
// identifier (ids, user names, numbers) is collapsed to `.*`, so no project name can reach the list.
//
//   node djk/tools/golden_coverage.mjs [--golden DIR] [--keypaths FILE] [--min R] [--missing]
//   node djk/tools/golden_coverage.mjs --write --corpus DIR [--keypaths FILE]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HIER, '..', '..');
const FORMAT = 'cypherdj-projekt/4';   // only documents of the current format count
const IDENT = /^[a-z_][a-z0-9_]*$/;

// Map-valued keys: their entries are data, not structure. A path is left out when it passes through one of them.
export const DYNAMIC = /\.(werte|parameter|regler|naechste_id|strom_kits)\./;
const isDynamic = (p) => DYNAMIC.test(p + '.');

export function keyPaths(doc) {
  const out = new Set();
  const walk = (v, p) => {
    if (Array.isArray(v)) {
      for (const e of v) walk(e, p + '[]');
    } else if (v !== null && typeof v === 'object') {
      for (const [k, e] of Object.entries(v)) {
        const q = p + '.' + (IDENT.test(k) ? k : '*');
        out.add(q);
        walk(e, q);
      }
    }
  };
  walk(doc, '');
  return out;
}

export function loadProjects(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue; // a symlink is not a directory entry here
    const file = path.join(dir, e.name, 'project.json');
    if (!fs.existsSync(file)) continue;
    let doc;
    try {
      doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      throw new Error(`${e.name}/project.json: ${err.message}`);
    }
    out.push({ name: e.name, doc });
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export function readKeyPaths(file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l !== '' && !l.startsWith('#'));
}

export function coverage(goldenDocs, keyPathList) {
  const have = new Set();
  for (const d of goldenDocs) {
    if (d && d.format === FORMAT) for (const p of keyPaths(d)) have.add(p);
  }
  const wanted = [...new Set(keyPathList.filter((p) => !isDynamic(p)))];
  const missing = wanted.filter((p) => !have.has(p)).sort();
  const covered = wanted.length - missing.length;
  return { covered, total: wanted.length, ratio: wanted.length ? covered / wanted.length : 1, missing };
}

// Every reason a list of paths must not be written: it contains a folder name (length >= 4, any case), a home path, an address or an at sign.
export function leaks(paths, folderNames) {
  const names = folderNames.filter((n) => n.length >= 4).map((n) => n.toLowerCase());
  const bad = [];
  for (const p of paths) {
    const low = p.toLowerCase();
    if (names.some((n) => low.includes(n)) || /\/home\/|192\.168\.|@/.test(p)) bad.push(p);
  }
  return bad;
}

// allow: folder names that are also schema field names (a project folder called like a field is no leak); given by the caller, never guessed.
export function writeKeyPaths(corpusDir, outFile, allow = []) {
  const projects = loadProjects(corpusDir);
  const all = new Set();
  for (const { doc } of projects) {
    if (doc && doc.format === FORMAT) for (const p of keyPaths(doc)) if (!isDynamic(p)) all.add(p);
  }
  const paths = [...all].sort();
  const allowed = new Set(allow.map((n) => n.toLowerCase()));
  const bad = leaks(paths, projects.map((p) => p.name).filter((n) => !allowed.has(n.toLowerCase())));
  if (bad.length) throw new Error(`refusing to write: ${bad.length} key path(s) look like a project name or a private value: ${bad.join(' ')}`);
  const day = new Date().toISOString().slice(0, 10);
  const text = [
    `# Key paths of real projects, frozen ${day}. Paths only, no values.`,
    '# Written by djk/tools/golden_coverage.mjs --write; never edited by hand.',
    ...paths,
  ].join('\n') + '\n';
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, text);
  return paths.length;
}

function parseArgs(argv) {
  const o = { golden: path.join(REPO, 'djk/ui/tests/golden/projekte'), keypaths: path.join(REPO, 'djk/ui/tests/golden/key_paths.txt'), min: 0, missing: false, write: false, corpus: null, allow: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--golden') o.golden = path.resolve(argv[++i]);
    else if (a === '--keypaths') o.keypaths = path.resolve(argv[++i]);
    else if (a === '--corpus') o.corpus = path.resolve(argv[++i]);
    else if (a === '--min') o.min = Number(argv[++i]);
    else if (a === '--missing') o.missing = true;
    else if (a === '--write') o.write = true;
    else if (a === '--allow') o.allow.push(argv[++i]);
    else throw new Error(`unknown argument ${a}`);
  }
  if (Number.isNaN(o.min)) throw new Error('--min needs a number');
  return o;
}

function main(argv) {
  const o = parseArgs(argv);
  if (o.write) {
    if (!o.corpus) throw new Error('--write needs --corpus DIR');
    const n = writeKeyPaths(o.corpus, o.keypaths, o.allow);
    console.log(`KEYPATHS written=${n} file=${o.keypaths}`);
    return 0;
  }
  const r = coverage(loadProjects(o.golden).map((p) => p.doc), readKeyPaths(o.keypaths));
  console.log(`COVERAGE ratio=${r.ratio.toFixed(3)} covered=${r.covered} paths=${r.total}`);
  if (o.missing) for (const p of r.missing) console.log(p);
  return r.ratio < o.min ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 2;
  }
}
