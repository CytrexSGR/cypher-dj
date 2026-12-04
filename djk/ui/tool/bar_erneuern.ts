// TAKT voice light: rewrites the old-shape graphs of the graph folder onto the light base. `node tool/bar_erneuern.ts [--bk DIR] [--trocken]`
// Exit 0 ok, 1 error. `--trocken` lists what would be rewritten and writes nothing.
//
// ORDER OF A DEPLOYMENT: (1) install the new core, the one that understands the block `takt`; (2) only then run this sweep; (3) restart the page server.
// The sweep is NOT called on server start: a core without `takt` cannot play the rewritten tk-* graphs, so a page server that is newer than the core
// must not convert them. The base is the repo's `demos/takt-stimme.json`, never the copy in the graph folder (that one may still be the old 321-node graph).
// Panels stay untouched. Graphs that cannot be converted are left as they are and printed with the reason.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { graphenOrdner } from '../graphs.ts';
import { erneuereTaktGraphen } from '../sampler/bar.ts';

export function main(argv: string[], aus: (z: string) => void = console.log, fehl: (z: string) => void = console.error): number {
  let bk: string | undefined, trocken = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--trocken') trocken = true;
    else if (argv[i] === '--bk' && argv[i + 1]) bk = argv[++i];
    else { fehl(`unknown argument ${argv[i]}\nusage: node tool/bar_erneuern.ts [--bk DIR] [--trocken]`); return 1; }
  }
  const ziel = bk ?? graphenOrdner();
  try {
    const r = erneuereTaktGraphen({ bk: ziel }, trocken);
    aus(`${trocken ? 'would rewrite' : 'rewritten'} ${r.erneuert.length}: ${r.erneuert.join(' ') || '-'}`);
    for (const u of r.uebersprungen) aus(`skipped ${u.graph}: ${u.grund}`);
    return 0;
  } catch (e) { fehl(`takt_erneuern: ${(e as Error).message}`); return 1; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
