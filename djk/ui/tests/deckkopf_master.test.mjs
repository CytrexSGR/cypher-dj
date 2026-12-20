// The deck head (letter badge + title) is one master (bedien/deckkopf.css), used by the DJ decks, the SEQ, STEMS and STRUDEL places.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const lies = (p) => fs.readFileSync(path.join(PUBLIC, p), 'utf8');

test('the master draws the head, the letter badge and the title from tokens', () => {
  const m = lies('bedien/deckkopf.css');
  for (const k of ['.deckkopf {', '.buchstabe {', '.decktitel {']) assert.ok(m.includes(k), k);
  for (const v of ['--deckkopf-abstand', '--deckkopf-buchstabe', '--deckkopf-radius', '--deckkopf-schrift', '--deckkopf-text', '--deckkopf-titel-schrift']) assert.ok(m.includes(`${v}:`), v);
  assert.match(lies('index.html'), /<link rel="stylesheet" href="bedien\/deckkopf\.css">/);
});

test('style.css keeps only the placement of the head, no look of the badge or the title', () => {
  const css = lies('style.css');
  assert.doesNotMatch(css, /^\.buchstabe \{/m);
  assert.doesNotMatch(css, /^\.decktitel \{/m);
  assert.doesNotMatch(css, /^\.deckkopf \{/m);
});
