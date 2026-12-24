// Writes djk/contract/start_values.tsv: what every control row the page server writes at a project open stands at in a core that nobody has told anything.
// Run it when the table of the page grows a row:   node djk/contract/start_values.mjs
// One line per row family: the path with the instance number as *, a tab, the value. The page server leaves a row out of an open when the core never touched
// it and the project wants exactly this value, so a wrong line here would leave a control where it is: djk/ui/tests/start_values.test.mjs holds the page
// against the file, djk/core/tests/test_start_values.cpp the table of the core, row by row.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { alleRegler } from '../ui/areas/proj/mapping.ts';
import { neuesProjekt } from '../ui/project/model.ts';

export const START_VALUES = fileURLToPath(new URL('./start_values.tsv', import.meta.url));
export const family = (pfad) => pfad.replace(/\d+/, '*');   // the first number is the instance (track, group, return, slot)

export function startValueText() {
  const werte = new Map();
  for (const { pfad, wert } of alleRegler(neuesProjekt('start'))) {
    const f = family(pfad);
    if (werte.has(f) && werte.get(f) !== wert) throw new Error(`${pfad}: the instances of a family differ (${wert}, ${werte.get(f)})`);
    werte.set(f, wert);
  }
  return `# start values of the control rows a project open writes, by family (* = instance); written by djk/contract/start_values.mjs\n${
    [...werte].map(([f, w]) => `${f}\t${w}\n`).join('')}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) { fs.writeFileSync(START_VALUES, startValueText()); console.log(`${START_VALUES} written`); }
