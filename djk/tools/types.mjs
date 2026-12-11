#!/usr/bin/env node
// types.mjs: the type check of djk/ui and djk/hand as a command with a count base. It is a gate of the CI: the suite `typen` of djk/tools/alles.sh runs it
// (djk/tools/alles_types_run.sh) in every full run and in a quick run when a .ts/.js/.mjs file of djk/ui or djk/hand, the tsconfig or the base changed.
//   node djk/tools/types.mjs             run tsc on djk/ui/tsconfig.json, compare with djk/ui/typen_basis.json:
//                                        a new or risen count per (file, error code) is exit 1 with the list (the CI goes red); a fallen one is a hint
//   node djk/tools/types.mjs --schreiben rewrite the base from the current run
// The base holds counts per file and error code, no line numbers, so moving code does not disturb it. The file names are relative to the folder of the
// project (djk/ui), whatever the working directory is. A fixed type error lowers the base (--schreiben); a raised base needs a reason in the commit message.
// Options for tests: --tsc <js file of tsc>, --basis <json file>, --projekt <tsconfig>.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DJK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FEHLER_ZEILE = /^(.+?)\(\d+,\d+\): error (TS\d+):/;

/** Counts of the `file(line,col): error TSnnnn` lines of a tsc run, as {file: {code: n}}. */
export function zaehle(ausgabe) {
  const summe = {};
  for (const zeile of ausgabe.split('\n')) {
    const m = FEHLER_ZEILE.exec(zeile);
    if (m) summe[m[1]] = { ...summe[m[1]], [m[2]]: (summe[m[1]]?.[m[2]] ?? 0) + 1 };
  }
  return summe;
}

/** `neu`: counts that are new or higher than in the base; `weniger`: counts that fell (the base can shrink). */
export function vergleiche(basis, ist) {
  const neu = [];
  const weniger = [];
  for (const datei of [...new Set([...Object.keys(basis), ...Object.keys(ist)])].sort()) {
    for (const code of [...new Set([...Object.keys(basis[datei] ?? {}), ...Object.keys(ist[datei] ?? {})])].sort()) {
      const alt = basis[datei]?.[code] ?? 0;
      const jetzt = ist[datei]?.[code] ?? 0;
      if (jetzt > alt) neu.push(`${datei} ${code}: ${alt} -> ${jetzt}`);
      else if (jetzt < alt) weniger.push(`${datei} ${code}: ${alt} -> ${jetzt}`);
    }
  }
  return { neu, weniger };
}

function sortiert(summe) {
  return Object.fromEntries(Object.keys(summe).sort().map((d) => [d, Object.fromEntries(Object.keys(summe[d]).sort().map((c) => [c, summe[d][c]]))]));
}

function laufe(tsc, projekt) {
  try {
    return execFileSync(process.execPath, ['--max-old-space-size=3072', tsc, '--noEmit', '-p', path.resolve(projekt), '--pretty', 'false'],
      { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'], cwd: path.dirname(path.resolve(projekt)) });
  } catch (e) {
    const aus = String(e.stdout ?? '');
    if (/error TS\d+:/.test(aus)) return aus;   // tsc exits 2 when it reports errors
    throw new Error(`tsc failed: ${e.stderr || e.message}`);
  }
}

function hauptprogramm(argv) {
  const opt = (name, vorgabe) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : vorgabe);
  const tsc = opt('--tsc', path.join(DJK, 'conductor', 'node_modules', 'typescript', 'bin', 'tsc'));
  const basisDatei = opt('--basis', path.join(DJK, 'ui', 'typen_basis.json'));
  const projekt = opt('--projekt', path.join(DJK, 'ui', 'tsconfig.json'));
  const ist = zaehle(laufe(tsc, projekt));
  const gesamt = Object.values(ist).reduce((s, c) => s + Object.values(c).reduce((a, b) => a + b, 0), 0);
  if (argv.includes('--schreiben')) {
    fs.writeFileSync(basisDatei, `${JSON.stringify(sortiert(ist), null, 1)}\n`);
    console.log(`base written: ${gesamt} errors in ${Object.keys(ist).length} files`);
    return 0;
  }
  const basis = fs.existsSync(basisDatei) ? JSON.parse(fs.readFileSync(basisDatei, 'utf8')) : {};
  const { neu, weniger } = vergleiche(basis, ist);
  if (weniger.length) console.log(`fewer errors than the base (run with --schreiben to shrink it):\n  ${weniger.join('\n  ')}`);
  if (neu.length) { console.log(`new type errors:\n  ${neu.join('\n  ')}`); return 1; }
  console.log(`type check ok: ${gesamt} errors in ${Object.keys(ist).length} files, none above the base`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(hauptprogramm(process.argv.slice(2)));
