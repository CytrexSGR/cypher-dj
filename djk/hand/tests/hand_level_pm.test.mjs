// The meters pm and master read different points of the chain. A single note through the production master shows pm above master once the
// set limiter works: pm is the sum after the PM fader, master sits after the glue compressor, master/pegel and the set limiter. The tool text
// of `pegel` and the interface text (INTERFACES 5.6) must say so, or a pm of +2 dB next to a master of -1 dB reads like an error.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

test('pegel tool text: pm is before the set limiter, master after it, pm above master is the limiter at work', async (t) => {
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', 'http://127.0.0.1:1'] }));
  t.after(() => c.close());
  const d = voll((await c.listTools()).tools.find((x) => x.name === 'pegel'));
  assert.match(d, /pm \(the production master after its fader, before the glue compressor, master\/pegel and the set limiter/);
  assert.match(d, /master \(after the glue compressor, master\/pegel and the set limiter\)/);
  assert.match(d, /pm above master is no error/);
  assert.match(d, /pm can read above 0 dBFS/);
});

test('interface text 5.6, AUFRUF.md and the skill meters name the points of pm and master', () => {
  const lies = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');
  const en = lies('docs/architecture/INTERFACES.md');
  assert.match(en, /`pm` \(peak after the PM fader, before the glue compressor, `master\/pegel` and the set limiter/);
  assert.match(en, /`master` \(peak behind the glue compressor, `master\/pegel` and the set limiter\)/);
  const meters = lies('docs/veroeffentlichung/public/skills/djk-measure/references/meters.md');
  assert.match(meters, /pm above `master` is no error/);
  const aufEn = lies('djk/hand/AUFRUF.md');
  // the pegel row of AUFRUF.md is generated; the sentence on pm and master is the tool text, pinned by the first test of this file
  assert.match(aufEn, /^\| `pegel` \| lesen \| `sek\?`, `nur_hoerbar\?` \| /m);
});
