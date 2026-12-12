// Regression: the server wiring hands the tags hook the test catalogue path from `opt.tags.tags.pfad` (TagsBereichOptionen.tags.pfad).
// It once read `opt.tags.pfad`, so the path was ignored and the hook used tags.sqlite next to the catalogue. The server is constructed in-process
// and never started; python is a stub script that records its argv, so the hook's real command line is observed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Oberflaeche } from '../server.ts';
import { K, TEST_INSTANZ } from './support/instance.mjs';

async function hookArgv(t, tags) {
  const alt = process.env.CYPHERDJ_INSTANZ;
  process.env.CYPHERDJ_INSTANZ = TEST_INSTANZ;
  const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
  const shm = `/dev/shm/cypherdj-${TEST_INSTANZ}`;
  fs.mkdirSync(shm, { recursive: true });
  const katDir = fs.mkdtempSync(path.join(shm, 'bt-'));
  const spur = path.join(tmp('bt-spur-'), 'argv.txt');
  const python = path.join(path.dirname(spur), 'python');
  fs.writeFileSync(python, `#!/bin/sh\necho "$@" > '${spur}'\n`, { mode: 0o755 });
  const o = new Oberflaeche({ port: 47300 + K, kernPort: 47100 + K, aboPort: 47150 + K, leitstandWs: 47200 + K, bestand: tmp('bt-bestand-'), arbeitsbestand: tmp('bt-ab-'),
    mutationen: [], loops: tmp('bt-loops-'), kits: tmp('bt-kits-'), welleCache: tmp('bt-welle-'), musterOrdner: tmp('bt-muster-'), hotcueOrdner: tmp('bt-hc-'),
    rasterOrdner: tmp('bt-raster-'), huellen: path.join(tmp('bt-huellen-'), 'huellen'), wirtOrdner: tmp('bt-wirt-'), sammlungen: tmp('bt-sets-'),
    musterBibliothek: tmp('bt-mb-'), musterSets: tmp('bt-ms-'), mediathek: path.join(tmp('bt-med-'), 'nix.sqlite'), katalog: path.join(katDir, 'katalog.sqlite'),
    digitalout: path.join(tmp('bt-do-'), 'nix'), kernPruefmodus: true, log: () => {}, python, ...(tags ? { tags } : {}) });
  t.after(() => {
    try { o.kern.sock.close(); } catch { /* never bound */ }
    try { o.tagsStopp?.(); } catch { /* ignore */ }
    fs.rmSync(katDir, { recursive: true, force: true });
    if (alt === undefined) delete process.env.CYPHERDJ_INSTANZ; else process.env.CYPHERDJ_INSTANZ = alt;
  });
  o.katalogJob.o.nachLetztemBau();
  for (let i = 0; i < 100 && !fs.existsSync(spur); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(fs.existsSync(spur), 'the hook started the stub python');
  await new Promise((r) => setTimeout(r, 100));
  return { argv: fs.readFileSync(spur, 'utf8').trim().split(' '), katDir };
}

test('the tags hook uses the test catalogue path given as tags.tags.pfad', async (t) => {
  const eigen = path.join(os.tmpdir(), 'eigener-pfad', 'tags-test.sqlite');
  const { argv } = await hookArgv(t, { tags: { pfad: eigen } });
  assert.equal(argv[argv.indexOf('--tags') + 1], eigen);
});

test('without a given path the hook uses tags.sqlite next to the catalogue', async (t) => {
  const { argv, katDir } = await hookArgv(t, undefined);
  assert.equal(argv[argv.indexOf('--tags') + 1], path.join(katDir, 'tags.sqlite'));
});
