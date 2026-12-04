// A graph folder of its own with the graph of the DELAY return of a machine (fx-delay-sync), so a test builds the full strips of a machine whatever the
// home folder of the runner holds. The folder is a temp folder; CYPHERDJ_BK_ORDNER is restored when the test ends.
import fs from 'node:fs';
import path from 'node:path';
import { tmpOrdner } from './project.mjs';

export function maschinenGraphen(t) {
  const bk = path.join(tmpOrdner(t), 'baukasten');
  fs.mkdirSync(bk);
  fs.copyFileSync(new URL('../../../instruments/modular_dsp/demos/fx-delay-sync.json', import.meta.url), path.join(bk, 'fx-delay-sync.json'));
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = bk;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; });
  return bk;
}
