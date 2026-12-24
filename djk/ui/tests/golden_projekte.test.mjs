// Golden project folders (release reliability R1): the project format is pinned by files that are loaded, saved and compared.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FORMAT, kanonisch, pruefeProjekt } from '../project/model.ts';
import { normalisiere } from '../project/storage.ts';
import { GOLDEN_WURZEL, goldenListe, inTemp } from './support/golden_projekte.mjs';

const stored = (p) => JSON.stringify(normalisiere(p), null, 1) + '\n';

test('golden: every folder is of the current format and a fixpoint (load, save, load again)', () => {
  const liste = goldenListe();
  assert.ok(liste.length >= 12, `at least 12 golden folders expected, found ${liste.map((g) => g.slug).join(', ')}`);
  for (const g of liste) {
    assert.equal(g.format, FORMAT, g.slug);
    const { wurzel, projekte, slug } = inTemp(g.slug);
    const datei = path.join(wurzel, slug, 'project.json');
    const committed = fs.readFileSync(path.join(g.ordner, 'project.json'), 'utf8');
    const m1 = projekte.lies(slug);
    projekte.speichere(slug, m1);
    const save1 = fs.readFileSync(datei, 'utf8');
    const m2 = projekte.lies(slug);
    projekte.speichere(slug, m2);
    const save2 = fs.readFileSync(datei, 'utf8');
    assert.equal(save1, save2, `${g.slug}: bytes of save 1 and save 2 differ`);
    assert.equal(kanonisch(m1), kanonisch(m2), `${g.slug}: model changed on the second load`);
    assert.equal(save1, committed, `${g.slug}: a save does not reproduce the committed bytes`);
    assert.equal(stored(m1), save1, `${g.slug}: normalised form differs from the saved bytes`);
  }
});

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const strings = (x, aus = []) => {
  if (typeof x === 'string') aus.push(x);
  else if (Array.isArray(x)) x.forEach((y) => strings(y, aus));
  else if (x && typeof x === 'object') Object.values(x).forEach((y) => strings(y, aus));
  return aus;
};
const PFAD_TEIL = ['/home/', '/mnt/', '/media/', '/tmp/', '~/'];

test('golden: no developer path, user name or host name in any golden file', () => {
  const host = os.hostname(), user = os.userInfo().username;
  const dateien = walk(GOLDEN_WURZEL).filter((f) => path.basename(f) !== 'generate.mjs');
  assert.ok(dateien.length >= 7, 'the golden folders exist');
  for (const f of dateien) {
    const text = fs.readFileSync(f, 'utf8');
    if (host.length >= 4) assert.ok(!text.includes(host), `${f}: host name ${host}`);
    assert.ok(!text.includes(`/${user}/`), `${f}: user folder /${user}/`);
    if (f.endsWith('.json')) {
      for (const s of strings(JSON.parse(text))) {
        assert.ok(!s.startsWith('/'), `${f}: absolute path value ${s}`);
        assert.ok(!/^[A-Za-z]:[\\/]/.test(s), `${f}: drive letter path ${s}`);
        for (const t of PFAD_TEIL) assert.ok(!s.includes(t), `${f}: path fragment ${t} in ${s}`);
      }
    }
  }
});

test('golden: the project format is pinned', () => {
  assert.equal(FORMAT, 'cypherdj-projekt/4', 'format change: decide first what happens to stored files of the old one, then add a golden folder');
});

test('golden: an unknown field is still an error (strict policy)', () => {
  const liste = goldenListe();
  assert.ok(liste.length > 0, 'a golden folder exists');
  const j = JSON.parse(fs.readFileSync(path.join(liste[0].ordner, 'project.json'), 'utf8'));
  const r = pruefeProjekt({ ...j, zzz: 1 });
  assert.ok('fehler' in r, 'an unknown field must be refused');
  assert.match(r.fehler, /zzz/);
});

// ---- instruments, live and the other features of 1.0 ----

const lies = (slug) => JSON.parse(fs.readFileSync(path.join(GOLDEN_WURZEL, slug, 'project.json'), 'utf8'));
const alleModelle = () => goldenListe().map((g) => lies(g.slug));

test('golden: the committed set covers every R1 feature', () => {
  const ms = alleModelle();
  const spuren = ms.flatMap((m) => m.spuren);
  const clips = spuren.flatMap((s) => s.clips);
  const geraete = spuren.map((s) => s.geraet).filter(Boolean);
  const wert = (b, was) => assert.ok(b, `missing feature: ${was}`);
  wert(clips.some((c) => c.art === 'audio'), 'audio clip');
  wert(clips.some((c) => c.art === 'midi' && c.noten.length >= 16 && c.noten.some((n) => 'chance' in n)), 'midi clip with notes');
  wert(spuren.some((s) => (s.automation ?? []).length > 0), 'automation lane');
  wert(geraete.some((g) => g.name === 'kit'), 'kit device');
  wert(spuren.some((s) => s.rack && s.rack.makros.length === 4), 'rack with macros');
  wert(ms.some((m) => (m.gruppen ?? []).length > 0 && (m.returns ?? []).length > 0), 'groups and returns');
  wert(geraete.some((g) => g.art === 'wirt' && g.name === 'surge' && typeof g.patch === 'string'), 'surge with patch');
  wert(geraete.some((g) => g.name === 'bk' && 'k1' in g.parameter), 'bk with parameter');
  const zellen = spuren.flatMap((s) => (s.zellen ?? [])).filter((z) => z && !z.halten);
  wert(zellen.some((z) => z.scheiben) && zellen.some((z) => z.huellen), 'cells with slices and envelopes');
  wert(zellen.some((z) => z.art === 'loop') && zellen.some((z) => z.art === 'einmal'), 'cells of art loop and einmal');
  wert(ms.some((m) => Array.isArray(m.szenen) && m.szenen.some((s) => s !== null)), 'scenes');
  wert(spuren.some((s) => (s.takes ?? []).length > 0), 'take');
  wert(ms.some((m) => m.taktart[0] === 3 && m.taktart[1] === 4), 'time signature 3/4');
});
