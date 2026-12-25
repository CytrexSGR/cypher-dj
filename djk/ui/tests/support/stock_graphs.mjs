// The whole shipped stock as djk-start installs it into a graph folder: the demo graphs, the recipe graphs, their panels and kategorien.json.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULAR = fileURLToPath(new URL('../../../instruments/modular_dsp/', import.meta.url));

export function stockFolder(prefix = 'stock-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  fs.mkdirSync(path.join(dir, 'panels'));
  for (const folder of ['demos', 'demos/recipes']) {
    for (const f of fs.readdirSync(path.join(MODULAR, folder))) {
      if (f.endsWith('.json') && f !== 'MANIFEST.json' && !fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(MODULAR, folder, f), path.join(dir, f));
    }
  }
  for (const f of fs.readdirSync(path.join(MODULAR, 'paneele'))) fs.copyFileSync(path.join(MODULAR, 'paneele', f), path.join(dir, 'panels', f));
  fs.copyFileSync(path.join(MODULAR, 'kategorien.json'), path.join(dir, 'panels', 'kategorien.json'));
  return dir;
}
