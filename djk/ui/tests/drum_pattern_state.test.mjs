// /lage says whether the drum pattern tool has its weights (workshop/werkstatt/drum_pattern.npz is not part of the public tree): the page hides
// the BEAT keys without them. Runs the real in-process server without a kern.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Oberflaeche } from '../server.ts';
import { schreibeLeerenRing } from './support/ring.mjs';
import { K, TEST_INSTANZ, belegeTestInstanz, starteOberflaeche } from './support/instance.mjs';

belegeTestInstanz();
const hol = (u, o = {}) => fetch(u, { ...o, headers: { connection: 'close', ...(o.headers ?? {}) } });

async function realerServer(t, drumWeights) {
  const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
  const bkOrdner = tmp('beat-graphen-');
  fs.mkdirSync(path.join(bkOrdner, 'samples'));
  const huellen = path.join(tmp('beat-huellen-'), 'huellen'); schreibeLeerenRing(huellen);
  const log = [];
  const alt = { inst: process.env.CYPHERDJ_INSTANZ, bk: process.env.CYPHERDJ_BK_ORDNER };
  process.env.CYPHERDJ_INSTANZ = TEST_INSTANZ;
  process.env.CYPHERDJ_BK_ORDNER = bkOrdner;
  const o = new Oberflaeche({ port: 47340 + K, kernPort: 47140 + K, aboPort: 47190 + K, leitstandWs: 47240 + K, bestand: tmp('beat-bestand-'), arbeitsbestand: tmp('beat-ab-'),
    mutationen: [], loops: tmp('beat-loops-'), kits: tmp('beat-kits-'), welleCache: tmp('beat-welle-'), musterOrdner: tmp('beat-muster-'), hotcueOrdner: tmp('beat-hc-'),
    rasterOrdner: tmp('beat-raster-'), huellen, wirtOrdner: tmp('beat-wirt-'), sammlungen: tmp('beat-sets-'), musterBibliothek: tmp('beat-mb-'), musterSets: tmp('beat-ms-'),
    mediathek: path.join(tmp('beat-med-'), 'nix.sqlite'), katalog: path.join(tmp('beat-kat-'), 'nix.sqlite'), digitalout: path.join(tmp('beat-do-'), 'nix'),
    kernPruefmodus: true, drumWeights, geraete: { konfigPfad: path.join(tmp('beat-ger-'), 'geraete.json'), kantenPfad: path.join(tmp('beat-ger-'), 'kanten'), cacheMs: 0, erkenne: async () => ({ audio: [], midi: [] }) },
    log: (z) => log.push(z) });
  await starteOberflaeche(o);
  t.after(async () => {
    await o.stoppe();
    if (alt.inst === undefined) delete process.env.CYPHERDJ_INSTANZ; else process.env.CYPHERDJ_INSTANZ = alt.inst;
    if (alt.bk === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt.bk;
  });
  return { o, url: `http://127.0.0.1:${47340 + K}` };
}

test('/lage drum_pattern follows the weights file', { timeout: 60000 }, async (t) => {
  const weights = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'beat-weights-')), 'drum_pattern.npz');
  const { url } = await realerServer(t, weights);
  const lage = async () => (await hol(`${url}/lage`)).json();
  assert.equal((await lage()).drum_pattern, false);
  fs.writeFileSync(weights, 'x');
  assert.equal((await lage()).drum_pattern, true);
});

test('/lage note_pattern: the weights of the repository are there', { timeout: 60000 }, async (t) => {
  const { url } = await realerServer(t, undefined);
  assert.equal((await (await hol(`${url}/lage`)).json()).note_pattern, true);
});
