// Recorder, run ONCE on the unchanged page server (plan time signature phase 2, T5, golden procedure). Writes taktart_4_kern.json beside it.
// Run: CYPHERDJ_TEST_INSTANZ=<letter> node tests/fixtures/nimm_taktart_4_core.mjs  (from djk/ui; a test instance, never the live studio)
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { lauf } from './taktart_4_core_run.mjs';

const aufraeumen = [];
const t = { after: (f) => aufraeumen.push(f) };
const aus = { ohne_projekt: await lauf(t, false) };
for (const f of aufraeumen.splice(0).reverse()) await f();
aus.projekt_4_4 = await lauf(t, true);
for (const f of aufraeumen.splice(0).reverse()) await f();
const ziel = fileURLToPath(new URL(process.argv[2] ?? 'taktart_4_kern.json', import.meta.url));
fs.writeFileSync(ziel, `${JSON.stringify(aus, null, 1)}\n`);
console.log('geschrieben', ziel);
process.exit(0);
