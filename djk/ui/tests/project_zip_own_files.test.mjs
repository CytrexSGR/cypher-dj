// EXPORT PROJECT and import keep the audio of the project's own files (takes, stems, bounces, resamples, loop deck cell files, edit originals): their
// hints travel project-relative. A path of this machine never travels, and no loop cell ever gets an empty hint (the model check refuses it).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Projekte } from '../project/storage.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { exportiereProjekt, importiereProjektZip } from '../project/project_zip.ts';
import { loeseQuelle } from '../project/source_path.ts';
import { packe, entpacke } from '../project/zipwerk.ts';
import { tmpOrdner } from './support/kit_build.mjs';

const wer = { quelle: 'andreas' };
const schreibe = (datei, inhalt) => {
  fs.mkdirSync(path.dirname(datei), { recursive: true }); fs.writeFileSync(datei, inhalt);
  return crypto.createHash('sha256').update(inhalt).digest('hex');
};
const OWN = ['aufnahmen/take-7-1.wav', 'stems/drums.wav', 'bounce/b.wav', 'resample/r.wav'];

/** A live project with one audio clip per own folder, a loop cell on its file in loops/, and a clip whose source lies outside the project. */
function build(d, { cell = true, gone = false } = {}) {
  const projekte = new Projekte(path.join(d, 'projects'));
  const { slug, projekt } = projekte.lege('song', { live: true });
  const ordner = path.join(projekte.wurzelPfad, slug);
  let p = fuehreListeAus(projekt, [{ befehl: 'spur_neu', art: 'audio', name: 'Own' }], wer).projekt;
  const spur = p.spuren.find((s) => s.name === 'Own').id;
  const outside = path.join(d, 'outside', 'gone.wav');
  const sources = OWN.map((rel, i) => ({ rel, abs: path.join(ordner, rel), sha: schreibe(path.join(ordner, rel), `own-${i}`) }));
  sources.push({ rel: null, abs: outside, sha: schreibe(outside, 'outside-bytes') });
  sources.forEach((q, i) => {
    p = fuehreListeAus(p, [{ befehl: 'clip_neu', spur_id: spur, art: 'audio', start_beat: i * 4, laenge_beats: 4, sha256: q.sha, pfad_hinweis: q.abs }], wer).projekt;
  });
  if (cell) {
    const sha = schreibe(path.join(ordner, 'loops', '12-L1-cell.wav'), 'cell-bytes');
    const zelle = { name: 'cell', farbe: 0, art: 'loop', sha256: sha, beats: 4, bpm: 128, gain_db: 0, pfad_hinweis: 'loops/12-L1-cell.wav' };
    p = fuehreListeAus(p, [{ befehl: 'zelle_setzen', spur_id: p.spuren.find((s) => s.zellen !== undefined).id, index: 1, zelle }], wer).projekt;
    if (gone) fs.rmSync(path.join(ordner, 'loops'), { recursive: true });
  }
  projekte.speichere(slug, p);
  return { projekte, slug, ordner };
}

async function roundTrip(d, ordner) {
  const zip = path.join(d, 'x.zip');
  await exportiereProjekt({ ordner, zip, kitsOrdner: path.join(d, 'kits') });
  const other = new Projekte(path.join(d, 'other'));
  fs.mkdirSync(other.wurzelPfad, { recursive: true });
  const r = await importiereProjektZip(zip, { projekte: other, kitsOrdner: path.join(d, 'kits') });
  const ziel = path.join(other.wurzelPfad, r.slug), p = other.lies(r.slug);
  return { zip, ziel, p, clips: p.spuren.flatMap((s) => s.clips).filter((c) => c.art === 'audio'), cells: p.spuren.flatMap((s) => s.zellen ?? []).filter(Boolean) };
}
const resolves = (ordner, sha, hinweis) => loeseQuelle({ sha256: sha, hinweis, projektOrdner: ordner });

test('takes, stems, bounces and resamples still resolve in the imported project, by a relative hint', async (t) => {
  const d = tmpOrdner(t, 'zip-own-');
  const b = build(d, { cell: false });
  const r = await roundTrip(d, b.ordner);
  assert.deepEqual(r.clips.map((c) => c.quelle.pfad_hinweis), [...OWN, ''], 'own files relative, the outside path does not travel');
  fs.rmSync(b.ordner, { recursive: true });
  OWN.forEach((rel, i) => assert.equal(resolves(r.ziel, r.clips[i].quelle.sha256, r.clips[i].quelle.pfad_hinweis), path.join(r.ziel, rel)));
});

test('a project with a loop cell imports, and the cell still finds its file', async (t) => {
  const d = tmpOrdner(t, 'zip-cell-');
  const b = build(d);
  const r = await roundTrip(d, b.ordner);
  assert.equal(r.cells[0].pfad_hinweis, 'loops/12-L1-cell.wav');
  assert.equal(resolves(r.ziel, r.cells[0].sha256, r.cells[0].pfad_hinweis), path.join(r.ziel, 'loops/12-L1-cell.wav'));
});

test('a cell whose file is missing keeps no hint field at all and the project still imports', async (t) => {
  const d = tmpOrdner(t, 'zip-gone-');
  const b = build(d, { gone: true });
  const r = await roundTrip(d, b.ordner);
  assert.equal('pfad_hinweis' in r.cells[0], false);
});

test('a zip written before the fix (empty cell hint) is importable', async (t) => {
  const d = tmpOrdner(t, 'zip-old-');
  const b = build(d);
  const zip = path.join(d, 'good.zip'), open = path.join(d, 'open'), old = path.join(d, 'old.zip');
  await exportiereProjekt({ ordner: b.ordner, zip, kitsOrdner: path.join(d, 'kits') });
  await entpacke(zip, open);
  const j = JSON.parse(fs.readFileSync(path.join(open, 'project.json'), 'utf8'));
  for (const s of j.spuren) for (const z of s.zellen ?? []) if (z) z.pfad_hinweis = '';
  fs.writeFileSync(path.join(open, 'project.json'), JSON.stringify(j));
  await packe(open, old);
  const other = new Projekte(path.join(d, 'other'));
  fs.mkdirSync(other.wurzelPfad, { recursive: true });
  const r = await importiereProjektZip(old, { projekte: other, kitsOrdner: path.join(d, 'kits') });
  assert.equal(other.lies(r.slug).spuren.flatMap((s) => s.zellen ?? []).filter(Boolean).length, 1);
});

// Zips exported before the fix carry no hint for any own file, although the files are inside: they are found again by their content
test('an old zip without hints: takes, stems and the loop cell resolve again in the imported project', async (t) => {
  const d = tmpOrdner(t, 'zip-old-own-');
  const b = build(d);
  const zip = path.join(d, 'good.zip'), open = path.join(d, 'open'), old = path.join(d, 'old.zip');
  await exportiereProjekt({ ordner: b.ordner, zip, kitsOrdner: path.join(d, 'kits') });
  await entpacke(zip, open);
  const j = JSON.parse(fs.readFileSync(path.join(open, 'project.json'), 'utf8'));
  for (const s of j.spuren) {
    for (const c of s.clips) c.quelle.pfad_hinweis = '';
    for (const z of s.zellen ?? []) if (z) z.pfad_hinweis = '';
  }
  fs.writeFileSync(path.join(open, 'project.json'), JSON.stringify(j));
  await packe(open, old);
  const other = new Projekte(path.join(d, 'other'));
  fs.mkdirSync(other.wurzelPfad, { recursive: true });
  const r = await importiereProjektZip(old, { projekte: other, kitsOrdner: path.join(d, 'kits') });
  const p = other.lies(r.slug), clips = p.spuren.flatMap((s) => s.clips), zelle = p.spuren.flatMap((s) => s.zellen ?? []).filter(Boolean)[0];
  assert.deepEqual(clips.map((c) => c.quelle.pfad_hinweis), [...OWN, '']);
  assert.equal(zelle.pfad_hinweis, 'loops/12-L1-cell.wav');
});

test('the original of an edited clip keeps a relative hint through export and import', async (t) => {
  const d = tmpOrdner(t, 'zip-edit-');
  const b = build(d, { cell: false });
  const p = b.projekte.lies(b.slug), clips = p.spuren.flatMap((s) => s.clips);
  clips[0].bearbeitung = { schema: 1, version: 1, original: { ...clips[1].quelle }, ops: [{ op: 'umkehren' }] };
  b.projekte.speichere(b.slug, p);
  const r = await roundTrip(d, b.ordner);
  assert.equal(r.clips[0].bearbeitung.original.pfad_hinweis, OWN[1]);
});

test('a hint of a zip that names a file with other content, an absolute path or a path outside is dropped', async (t) => {
  const d = tmpOrdner(t, 'zip-foreign-');
  const b = build(d, { cell: false });
  const zip = path.join(d, 'good.zip'), open = path.join(d, 'open'), foreign = path.join(d, 'foreign.zip');
  await exportiereProjekt({ ordner: b.ordner, zip, kitsOrdner: path.join(d, 'kits') });
  await entpacke(zip, open);
  const j = JSON.parse(fs.readFileSync(path.join(open, 'project.json'), 'utf8'));
  const clips = j.spuren.flatMap((s) => s.clips);
  fs.writeFileSync(path.join(open, OWN[0]), 'not the named bytes');
  clips[1].quelle.pfad_hinweis = path.join(d, 'outside', 'gone.wav');
  clips[2].quelle.pfad_hinweis = '../outside/gone.wav';
  fs.writeFileSync(path.join(open, 'project.json'), JSON.stringify(j));
  await packe(open, foreign);
  const other = new Projekte(path.join(d, 'other'));
  fs.mkdirSync(other.wurzelPfad, { recursive: true });
  const r = await importiereProjektZip(foreign, { projekte: other, kitsOrdner: path.join(d, 'kits') });
  const got = other.lies(r.slug).spuren.flatMap((s) => s.clips).map((c) => c.quelle.pfad_hinweis);
  assert.deepEqual(got.slice(0, 4), ['', '', '', OWN[3]]);
});
