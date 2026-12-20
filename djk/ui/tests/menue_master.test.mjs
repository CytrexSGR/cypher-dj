// The popup menu is one master (bedien/menue.css): the panel .menue, the entry .menue-punkt, a group label .menue-gruppe.
// The production context menu and the scene menu of the jam wear it and draw no menu of their own.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const lies = (p) => fs.readFileSync(path.join(PUBLIC, p), 'utf8');
const master = lies('bedien/menue.css');

test('the master defines the panel, the entry, the group label and the tokens a style can swap', () => {
  for (const k of ['.menue ', '.menue-punkt', '.menue-gruppe', '.menue-punkt:hover', '.menue-punkt:disabled']) assert.ok(master.includes(k), k);
  for (const v of ['--menue-grund', '--menue-rand', '--menue-text', '--menue-hover-grund', '--menue-hover-text', '--menue-radius']) assert.ok(master.includes(`${v}:`), v);
  assert.match(lies('index.html'), /<link rel="stylesheet" href="bedien\/menue\.css">/);
});

test('the production context menu and the jam scene menu use the master classes and have no look rules of their own', () => {
  assert.match(lies('production/context_menu.js'), /ul\.className = 'menue p-menue'/);
  assert.match(lies('production/context_menu.js'), /b\.className = 'menue-punkt'/);
  assert.match(lies('production/context_menu.js'), /li\.className = 'menue-gruppe p-menue-gruppe'/);
  assert.match(lies('werkbank/jam.js'), /m\.className = 'menue w-szenenmenue'/);
  assert.match(lies('werkbank/jam.js'), /k\.className = 'menue-punkt'/);
  const prod = lies('production/production.css'), jam = lies('werkbank/jam.css');
  assert.doesNotMatch(prod, /\.p-menue\b[^{]*\{[^}]*(background|border|box-shadow)/);
  assert.doesNotMatch(jam, /\.w-szenenmenue\b[^{]*\{[^}]*(background|border|box-shadow)/);
});
