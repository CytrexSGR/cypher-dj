// Import into the studio with a catalogue that cypher-mediathek owns (`zeige` says foreign):
// the KatalogJob scans the importe root with the mediathek project instead of asking the bibliothek builder, which refuses a foreign file.
// Fake child processes only; no real catalogue is touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { KatalogJob, katalogNachImport } from '../catalog_job.ts';

const warte = (ms) => new Promise((ok) => setTimeout(ok, ms));

function stapel(t, zustand = 'foreign') {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'katfremd-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const python = path.join(d, 'python');
  fs.writeFileSync(python, `#!/bin/sh\ncat "${d}/zeige.json"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(d, 'zeige.json'), JSON.stringify({ datei: 'quellen.toml', ziel: path.join(d, 'katalog.sqlite'), zustand, zaehlung: null, wurzeln: [] }));
  const aufrufe = [], logs = [];
  let plaene = {};   // by the first command word: { rc, stdout, stderr, warteMs }
  const befehl = (args, nice, art) => {
    aufrufe.push({ args, nice, art });
    const wort = art === 'mediathek' ? args[2] : args[0];
    const p = plaene[wort] ?? { rc: 0 };
    const code = `const p=${JSON.stringify(p)};for(const z of p.stderr??[])process.stderr.write(z+'\\n');if(p.stdout)process.stdout.write(p.stdout+'\\n');setTimeout(()=>process.exit(p.rc??0),p.warteMs??0)`;
    return spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
  };
  const fremdBau = { python: '/nicht/da', cwd: d, db: '/m/mediathek.sqlite', wurzel: () => '/h/importe' };
  const job = (o = {}) => { const j = new KatalogJob({ python, cwd: d, befehl, entprellMs: 40, fremdBau, log: (e) => logs.push(e), ...o }); t.after(() => j.schliesse()); return j; };
  return { d, aufrufe, logs, job, plan: (p) => { plaene = p; } };
}
const SCAN_OK = { rc: 0, stdout: '{"gesehen":19,"neu_gehasht":1,"neue_objekte":1,"gelesen":{"dateiname":1,"tag":1},"katalog":{"loop":8,"oneshot":90,"track":2}}' };

test('foreign catalogue: a build is mediathek scan --nur <importe>, then katalog --wenn-alt, never the bibliothek builder', async (t) => {
  const s = stapel(t);
  s.plan({ scan: SCAN_OK, katalog: { rc: 0, stdout: '{"gebaut":false}' } });
  const j = s.job();
  j.starte();
  await j.ruht();
  assert.deepEqual(s.aufrufe.map((a) => [a.art, a.args]), [
    ['mediathek', ['--db', '/m/mediathek.sqlite', 'scan', '--nur', '/h/importe']],
    ['mediathek', ['--db', '/m/mediathek.sqlite', 'katalog', '--wenn-alt']]]);
  assert.ok(s.aufrufe.every((a) => a.nice === 10));
  const st = await j.stand();
  assert.equal(st.letzter_bau.rc, 0);
  assert.equal(st.letzter_bau.dateien, 100);   // the rows of the rebuilt catalogue, from the scan summary
  assert.equal(st.phase, 'ruht');
  assert.deepEqual(s.logs, []);
});

test('an accepted import (the nachImport hook) ends in one mediathek run, a burst of imports in one', async (t) => {
  const s = stapel(t);
  s.plan({ scan: { ...SCAN_OK, warteMs: 600 } });
  const j = s.job();
  const hook = katalogNachImport(j, () => '/h/importe');
  for (let i = 0; i < 3; i++) hook({ pfad: `/h/importe/2026-12-03/a${i}.wav`, art: 'audio' });
  while (!s.aufrufe.length) await warte(10);   // the debounced start has come: the scan is running (600 ms)
  hook({ pfad: '/h/importe/2026-12-03/b.wav', art: 'audio' });   // during the run: exactly one follow-up
  hook({ pfad: '/h/importe/2026-12-03/c.wav', art: 'audio' });
  await warte(50);
  await j.ruht();
  assert.equal(s.aufrufe.filter((a) => a.args[2] === 'scan').length, 2);
  assert.equal(s.aufrufe.filter((a) => a.art !== 'mediathek').length, 0);
});

test('a failing scan is logged and kept in letzter_bau, the katalog step does not run, the job runs again', async (t) => {
  const s = stapel(t);
  s.plan({ scan: { rc: 2, stderr: ['Traceback ...', '--nur /h/importe: not a root of /x/quellen.toml'] } });
  const j = s.job();
  j.starte();
  await j.ruht();
  assert.equal(s.aufrufe.length, 1);
  const st = await j.stand();
  assert.equal(st.letzter_bau.rc, 2);
  assert.match(st.letzter_bau.grund, /not a root/);
  assert.deepEqual(s.logs, [{ typ: 'katalog_fremd_bau_fehler', rc: 2, grund: st.letzter_bau.grund }]);
  s.plan({ scan: SCAN_OK });
  j.starte();
  await j.ruht();
  assert.equal((await j.stand()).letzter_bau.rc, 0);
});

test('a failing katalog step (exit 1) is a failed build too', async (t) => {
  const s = stapel(t);
  s.plan({ scan: SCAN_OK, katalog: { rc: 1, stderr: ['disk full'] } });
  const j = s.job();
  j.starte();
  await j.ruht();
  const st = await j.stand();
  assert.deepEqual([st.letzter_bau.rc, st.letzter_bau.grund, st.letzter_bau.dateien], [1, 'disk full', 0]);
  assert.equal(s.logs.length, 1);
});

test('without fremdBau, or with a catalogue that is not foreign, the bibliothek builder runs as before', async (t) => {
  const a = stapel(t);
  const j1 = a.job({ fremdBau: undefined });
  j1.starte(); await j1.ruht();
  assert.deepEqual(a.aufrufe.map((x) => [x.art, x.args[0]]), [['bibliothek', 'bauen']]);
  const b = stapel(t, 'own');
  const j2 = b.job();
  j2.starte(); await j2.ruht();
  assert.deepEqual(b.aufrufe.map((x) => [x.art, x.args[0]]), [['bibliothek', 'bauen']]);
});

test('schliesse during the scan stops the run: no katalog step follows', async (t) => {
  const s = stapel(t);
  s.plan({ scan: { ...SCAN_OK, warteMs: 5000 } });
  const j = s.job();
  j.starte();
  await warte(300);
  await j.schliesse();
  await j.ruht();
  assert.equal(s.aufrufe.filter((x) => x.args[2] === 'katalog').length, 0);
});
