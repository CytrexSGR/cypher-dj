// The pult table of the phase 3 target source (nine places, two banks, a player band) as JS text and as a module, generated in memory:
// the same generator calls as the count probe (erzeuge_pult.laden, erzeuge_pult_ts.erzeuge_js). Used by the page tests that show the page
// against a table with more places than the page has today.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WURZEL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SKRIPT = `
import sys
sys.path.insert(0, 'djk/contract')
import erzeuge_pult, erzeuge_pult_ts
sys.stdout.write(erzeuge_pult_ts.erzeuge_js(erzeuge_pult.laden(erzeuge_pult.WURZEL / sys.argv[1])))
`;

let text = null;
export function zielPultJs(quelle = 'djk/tools/count_probe/target/phase3.json') {
  if (quelle !== 'djk/tools/count_probe/target/phase3.json') return execFileSync('python3', ['-I', '-c', SKRIPT, quelle], { cwd: WURZEL, encoding: 'utf8' });
  text ??= execFileSync('python3', ['-I', '-c', SKRIPT, quelle], { cwd: WURZEL, encoding: 'utf8' });
  return text;
}

// The table as an ES module (pult.js has no imports, so a data URL carries it).
export async function zielPult(quelle) {
  return import(`data:text/javascript;base64,${Buffer.from(zielPultJs(quelle)).toString('base64')}`);
}
