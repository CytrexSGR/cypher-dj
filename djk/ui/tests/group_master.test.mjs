// The group box ("a titled box around a few controls") is one master (bedien/group.css): .gruppe-box with .gruppe-name.
// The sections of the machine housings (TAKT-16, LOWLINE, RAWLINE) wear it and draw no box of their own.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const lies = (p) => fs.readFileSync(path.join(PUBLIC, p), 'utf8');

test('the master defines the box, its title and the tokens a style can swap', () => {
  const m = lies('bedien/group.css');
  for (const k of ['.gruppe-box ', '.gruppe-box[hidden]', '.gruppe-name']) assert.ok(m.includes(k), k);
  for (const v of ['--gruppe-grund', '--gruppe-rand', '--gruppe-radius', '--gruppe-pad']) assert.ok(m.includes(`${v}:`), v);
  assert.ok(m.includes('var(--gruppe-name-farbe, var(--farbe'));
  assert.match(lies('index.html'), /<link rel="stylesheet" href="bedien\/gruppe\.css">/);
});

test('the machine sections are group boxes: the classes are set, the box rules are gone, the theme tokens are aliases of the master', () => {
  assert.match(lies('maschine/bar.js'), /el\('div', 'gruppe-box tk-sektion'\)/);
  assert.match(lies('maschine/bar.js'), /el\('span', 'gruppe-name tk-sektion-name'/);
  assert.match(lies('maschine/lowline_gehaeuse.js'), /el\('div', 'gruppe-box ll-sektion'\)/);
  assert.match(lies('maschine/lowline_gehaeuse.js'), /el\('span', 'gruppe-name ll-sektion-name'/);
  assert.match(lies('maschine/rawline_stack.js'), /el\('div', 'gruppe-box rl-sektion'\)/);
  assert.match(lies('maschine/rawline_stack.js'), /el\('span', 'gruppe-name rl-sektion-name'/);
  assert.match(lies('maschine/rawline_bands.js'), /el\('div', 'gruppe-box rl-sektion'\)/);
  assert.match(lies('maschine/rawline_bands.js'), /el\('span', 'gruppe-name rl-sektion-name'/);
  for (const [f, k] of [['maschine/machine.css', 'tk-sektion'], ['maschine/lowline.css', 'll-sektion'], ['maschine/rawline_pages.css', 'rl-sektion']]) {
    assert.doesNotMatch(lies(f), new RegExp(`\\.${k} \\{[^}]*(background|border):`), `${f} draws no box`);
  }
  assert.match(lies('maschine/machine.css'), /--ma-sektion-grund: var\(--gruppe-grund\)/);
});
