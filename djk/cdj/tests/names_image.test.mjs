// Runner test: names produced by stickPfad are written to a real FAT32 image with mtools and listed back (spec 4.9). Skips where mtools is missing.
// mtools writes names through UCS-2, so characters outside the BMP (emoji) are dropped by the tool itself; those names are covered by
// names.test.mjs (unit level) and by the real mount job (plan task 25), not here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { stickPfad, falte } from '../names.ts';

const ENV = { ...process.env, LC_ALL: 'C.UTF-8', MTOOLS_SKIP_CHECK: '1' };
const mtools = (...args) => spawnSync(args[0], args.slice(1), { env: ENV, encoding: 'utf8', timeout: 60_000 });
const vorhanden = ['mformat', 'mcopy', 'mdir', 'mmd'].every((p) => mtools(p, '--version').error === undefined);

const sha = (n) => n.toString(16).padStart(2, '0') + 'cd'.repeat(31);
const SPEC = [
  { kuenstler: 'Artist', album: 'Album', titel: 'Plain' },
  { kuenstler: 'Artist', album: 'Album', titel: 'Mötley Crüe' },          // decomposed input
  { kuenstler: 'Mädchen', album: 'Grüße', titel: 'Über älle' },
  { kuenstler: 'AC/DC', album: 'Who?', titel: 'a:b*c|d<e>f"g\\h' },
  { kuenstler: 'Artist', album: 'Album', titel: 'CON' },
  { kuenstler: 'Artist', album: 'Album', titel: 'com1' },
  { kuenstler: 'Artist', album: 'Album', titel: 'Ends with dot.' },
  { kuenstler: 'Artist', album: 'Album', titel: 'Title' },
  { kuenstler: 'Artist', album: 'Album', titel: 'TITLE' },                           // differs only in case
  { kuenstler: 'Artist', album: 'Album', titel: 'title' },
  { kuenstler: 'Artist', album: 'Album', titel: 'Q'.repeat(300) },
  { kuenstler: 'Artist', album: 'Album', titel: 'Q'.repeat(300) },                    // same cut, suffix needed
  { kuenstler: 'Artist', album: 'Album', titel: 'x'.repeat(116) },                    // exactly 120 units with the extension
  { kuenstler: 'K'.repeat(200), album: 'L'.repeat(200), titel: 'T'.repeat(200) },    // path cut to 240
  { kuenstler: null, album: null, titel: 'No tags' },
];

test('names written to a FAT32 image come back unchanged and never collide case-insensitively', { skip: vorhanden ? false : 'mtools not installed' }, () => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'cdj-fat-'));
  try {
    const bild = path.join(ordner, 'stick.img');
    const f = mtools('mformat', '-i', bild, '-C', '-F', '-T', '81920', '-c', '1', '-h', '4', '-s', '32', '::');
    assert.equal(f.status, 0, f.stderr);
    const quelle = path.join(ordner, 'quelle.bin');
    fs.writeFileSync(quelle, 'x');

    const belegt = new Set();
    const erwartet = [];
    SPEC.forEach((s, i) => {
      const p = stickPfad({ ...s, sha: sha(i + 1), ext: 'mp3' }, belegt);
      belegt.add(falte(p));
      assert.ok(!/[\ud800-\udfff]/.test(p), `BMP only: ${p}`);
      assert.ok(p.length <= 240, `${p.length} units`);
      erwartet.push(p.normalize('NFC'));
    });
    assert.equal(new Set(erwartet.map(falte)).size, erwartet.length, 'generated names are unique when case-folded');

    const dirs = new Set();
    for (const p of erwartet) {
      const teile = p.split('/').slice(1, -1);
      for (let i = 1; i <= teile.length; i++) dirs.add(`::/${teile.slice(0, i).join('/')}`);
    }
    for (const d of [...dirs].sort((a, b) => a.length - b.length)) {
      const r = mtools('mmd', '-i', bild, d);
      assert.equal(r.status, 0, `mmd ${d}: ${r.stderr}`);
    }
    for (const p of erwartet) {
      const r = mtools('mcopy', '-i', bild, quelle, `::${p}`);
      assert.equal(r.status, 0, `mcopy ${p}: ${r.stderr}`);
    }

    const l = mtools('mdir', '-i', bild, '-/', '-b', '::/');
    assert.equal(l.status, 0, l.stderr);
    const zurueck = l.stdout.split('\n').filter((z) => z.startsWith('::/') && !z.endsWith('/')).map((z) => z.slice(2).normalize('NFC'));
    assert.deepEqual(zurueck.slice().sort(), erwartet.slice().sort());
    assert.equal(new Set(zurueck.map(falte)).size, zurueck.length, 'no two listed names collide case-insensitively');
  } finally {
    fs.rmSync(ordner, { recursive: true, force: true });
  }
});
