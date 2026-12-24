// The drum sounds of a project travel in its zip (sampler/bar_carry.ts): another installation gets the audio, the cut and the graph of every sound
// a track plays, without a path of the exporting machine, and nothing that is already there is written over.
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { Projekte } from '../project/storage.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { exportiereProjekt, importiereProjektZip } from '../project/project_zip.ts';
import { prepareSound, soundOf } from '../sampler/bar_sound.ts';
import { factoryKits } from '../sampler/bar_kits.ts';
import { installSounds } from '../sampler/bar_carry.ts';
import { tmpOrdner } from './support/project.mjs';

function wav(datei, frames) {
  const d = Buffer.alloc(frames * 4);
  for (let i = 0; i < frames; i++) d.writeFloatLE(0.5 * Math.sin(i / 20 + 1), i * 4);
  const k = Buffer.alloc(44);
  k.write('RIFF', 0); k.writeUInt32LE(36 + d.length, 4); k.write('WAVEfmt ', 8); k.writeUInt32LE(16, 16); k.writeUInt16LE(3, 20); k.writeUInt16LE(1, 22);
  k.writeUInt32LE(48000, 24); k.writeUInt32LE(48000 * 4, 28); k.writeUInt16LE(4, 32); k.writeUInt16LE(32, 34); k.write('data', 36); k.writeUInt32LE(d.length, 40);
  fs.writeFileSync(datei, Buffer.concat([k, d]));
  return datei;
}

/** The graph and sampler folders of one installation. */
function anlage(d, name) {
  const bk = path.join(d, name, 'devices'), sampler = path.join(d, name, 'sampler');
  fs.mkdirSync(path.join(bk, 'samples'), { recursive: true });
  return { bk, sampler, erlaubt: () => [{ name: 't', pfad: d }] };
}

async function paket(t) {
  const d = tmpOrdner(t, 'carry-');
  const hier = anlage(d, 'here');
  const eigen = prepareSound({ quelle: { art: 'pfad', ref: wav(path.join(d, 'My Kick.wav'), 4800) } }, hier);
  const kit = factoryKits()[0];
  const werk = prepareSound({ quelle: { art: 'factory', ref: `${kit.slug}/${kit.sounds[0].file}` } }, hier);
  const projekte = new Projekte(path.join(d, 'projects'));
  const { slug } = projekte.lege('Drums');
  let p = projekte.lies(slug);
  p = fuehreListeAus(p, [eigen, werk].map((s, i) => ({ befehl: 'spur_neu', art: 'instrument', name: `T${i + 1}`, geraet: { art: 'intern', name: 'bk', graph: s.graph } }))).projekt;
  projekte.speichere(slug, p);
  const zip = path.join(d, 'out.zip');
  await exportiereProjekt({ ordner: projekte.ordner(slug), zip, sounds: hier });
  return { d, hier, eigen, werk, zip, namen: liesZip(zip).split('\n') };
}

/** The names in a zip, or the text of one entry. */
const liesZip = (zip, eintrag) => execFileSync('python3', ['-I', '-c', 'import sys, zipfile\nz = zipfile.ZipFile(sys.argv[1])\n'
  + 'sys.stdout.write(z.read(sys.argv[2]).decode() if len(sys.argv) > 2 else "\\n".join(z.namelist()))', zip, ...(eintrag ? [eintrag] : [])], { encoding: 'utf8' });

test('the zip carries every drum sound of a track, and no folder of this machine', async (t) => {
  const z = await paket(t);
  for (const s of [z.eigen, z.werk]) {
    assert.ok(z.namen.includes(`drum-sounds/${s.schnitt.id}/audio.f32`), z.namen.join(' '));
    assert.ok(z.namen.includes(`drum-sounds/${s.schnitt.id}/sound.json`));
  }
  const text = liesZip(z.zip, `drum-sounds/${z.eigen.schnitt.id}/sound.json`);
  assert.ok(!text.includes(z.d), 'the source path of the exporting machine stays here');
});

test('an import installs them: graph, audio and cut; a factory sound keeps its source; nothing of the zip stays in the project', async (t) => {
  const z = await paket(t);
  const dort = anlage(z.d, 'there');
  const projekte = new Projekte(path.join(z.d, 'imported'));
  fs.mkdirSync(projekte.wurzelPfad, { recursive: true });
  const r = await importiereProjektZip(z.zip, { projekte, sounds: dort });
  for (const s of [z.eigen, z.werk]) {
    assert.ok(fs.existsSync(path.join(dort.bk, `${s.graph}.json`)), s.graph);
    assert.ok(fs.existsSync(path.join(dort.bk, 'panels', `${s.graph}.json`)));
    assert.equal(fs.statSync(path.join(dort.bk, 'samples', `smp-${s.schnitt.id}.f32`)).size, s.schnitt.frames * 8);
    assert.equal(soundOf(s.graph, dort)?.name, s.schnitt.name);
  }
  assert.deepEqual(soundOf(z.werk.graph, dort).quelle, z.werk.schnitt.quelle);
  assert.ok(!fs.existsSync(path.join(projekte.ordner(r.slug), 'drum-sounds')));
});

test('a sound that is already there is not written over, and a broken entry installs nothing', (t) => {
  const d = tmpOrdner(t, 'carry-');
  const dort = anlage(d, 'there'), zip = path.join(d, 'unpacked');
  const eintrag = (id, meta, bytes) => {
    fs.mkdirSync(path.join(zip, id), { recursive: true });
    fs.writeFileSync(path.join(zip, id, 'sound.json'), JSON.stringify(meta));
    fs.writeFileSync(path.join(zip, id, 'audio.f32'), Buffer.alloc(bytes));
  };
  const gut = (id) => ({ schema: 1, id, name: 'x', quelle: { art: 'cut', ref: id }, bpm: 120, beats: 0.125, frames: 100, methode: 'ganz', grenzen: [0, 100] });
  fs.writeFileSync(path.join(dort.bk, 'samples', 'smp-kept-00000000.f32'), Buffer.from('mine'));
  eintrag('kept-00000000', gut('kept-00000000'), 800);
  eintrag('short-00000000', gut('short-00000000'), 8);
  eintrag('other-00000000', gut('wrong-00000000'), 800);
  installSounds(zip, dort);
  assert.equal(fs.readFileSync(path.join(dort.bk, 'samples', 'smp-kept-00000000.f32'), 'utf8'), 'mine');
  for (const id of ['short-00000000', 'other-00000000', 'wrong-00000000']) assert.ok(!fs.existsSync(path.join(dort.bk, `tk-${id}.json`)), id);
});
