// Drum machine kits: the roles of a TAKT-16, the factory kits shipped in djk/starter/takt, and a drum folder sorted into roles by file name.
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpOrdner } from './support/project.mjs';
import { TAKT_ROLES, roleOf, factoryKits, kitFromFolder, STANDARD_KIT } from '../sampler/bar_kits.ts';

const WERK = new URL('../../starter/takt/', import.meta.url);

test('a TAKT-16 has sixteen roles, kick first', () => {
  assert.equal(TAKT_ROLES.length, 16);
  assert.deepEqual(TAKT_ROLES.slice(0, 7).map((r) => r.id), ['kick', 'kick2', 'snare', 'clap', 'closed_hat', 'open_hat', 'ride']);
  assert.equal(new Set(TAKT_ROLES.map((r) => r.id)).size, 16);
});

test('a file name says its role: words, short forms and the folder around it', () => {
  const faelle = {
    'Kick 909 hard.wav': 'kick', 'BD_01.wav': 'kick', 'kicks/one.wav': 'kick', 'Snare Tight.flac': 'snare', 'SD 3.wav': 'snare', 'Clap.aif': 'clap', 'cp_02.wav': 'clap',
    'Closed Hat 1.wav': 'closed_hat', 'CHH.wav': 'closed_hat', 'HH closed.wav': 'closed_hat', 'Open Hat.wav': 'open_hat', 'OHH_3.wav': 'open_hat', 'hat open 2.wav': 'open_hat',
    'Hat 4.wav': 'closed_hat', 'Ride Cymbal.wav': 'ride', 'Crash.wav': 'crash', 'Cymbal 2.wav': 'crash', 'Tom Low.wav': 'tom_low', 'floor tom.wav': 'tom_low',
    'Hi Tom.wav': 'tom_high', 'Rim.wav': 'rim', 'Shaker 1.wav': 'perc', 'Conga.wav': 'perc', 'perc/x.wav': 'perc', 'Sub Bass C.wav': 'bass', 'bass drum.wav': 'kick',
    'Stab Minor.wav': 'stab', 'chord hit.wav': 'stab', 'Riser.wav': 'fx', 'fx/y.wav': 'fx', 'readme.wav': null,
  };
  for (const [datei, rolle] of Object.entries(faelle)) assert.equal(roleOf(datei), rolle, datei);
});

test('the factory kits are complete: every role once, every file there, and the standard kit is one of them', () => {
  const kits = factoryKits();
  assert.ok(kits.map((k) => k.slug).includes(STANDARD_KIT));
  assert.ok(kits.length >= 3, 'techno, hard, dub-dnb');
  for (const k of kits) {
    assert.equal(k.sounds.length, 16, k.slug);
    assert.deepEqual(k.sounds.map((s) => s.role), TAKT_ROLES.map((r) => r.id), `${k.slug}: the sounds stand in track order`);
    for (const s of k.sounds) {
      assert.ok(s.name && s.name.length <= 40, `${k.slug} ${s.role}: a short name`);
      assert.ok(fs.existsSync(new URL(`${k.slug}/${s.file}`, WERK)), `${k.slug}/${s.file}`);
      assert.match(s.file, /^[a-z0-9-]+\.flac$/);
    }
  }
});

test('a drum folder fills the roles by name, the second kick goes to kick 2, and what is missing stays empty', (t) => {
  const dir = path.join(tmpOrdner(t), 'Pack');
  for (const f of ['Kicks/a kick.wav', 'Kicks/b kick.wav', 'Snare 1.wav', 'Hats/Closed Hat.wav', 'Hats/Open Hat.wav', 'Perc/Shaker.wav', 'Perc/Conga.wav', 'Tom 1.wav', 'Tom 2.wav', '.hidden kick.wav', 'notes.txt']) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), 'x');
  }
  const k = kitFromFolder(dir);
  const name = (i) => (k[i] ? path.relative(dir, k[i]) : null);
  const bei = (id) => name(TAKT_ROLES.findIndex((r) => r.id === id));
  assert.equal(bei('kick'), path.join('Kicks', 'a kick.wav'));
  assert.equal(bei('kick2'), path.join('Kicks', 'b kick.wav'));
  assert.equal(bei('snare'), 'Snare 1.wav');
  assert.equal(bei('closed_hat'), path.join('Hats', 'Closed Hat.wav'));
  assert.equal(bei('open_hat'), path.join('Hats', 'Open Hat.wav'));
  assert.equal(bei('perc1'), path.join('Perc', 'Conga.wav'));
  assert.equal(bei('perc2'), path.join('Perc', 'Shaker.wav'));
  assert.equal(bei('tom_low'), 'Tom 1.wav');
  assert.equal(bei('tom_high'), 'Tom 2.wav');
  assert.equal(bei('ride'), null);
  assert.equal(k.length, 16);
});
