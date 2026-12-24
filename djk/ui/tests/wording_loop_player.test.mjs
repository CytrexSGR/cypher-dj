// There is one loop player. No text that the program shows or sends (page, server answers, undo labels, hand tools and their reference) speaks of a
// loop deck any more. Names of the contract (`loopdeck`, routes, reason codes, file names) are not words and do not count.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DJK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKIP = new Set(['tests', 'check', 'node_modules', '__pycache__']);
const WORDS = /\bloop[ -]decks?\b(?![\w-]|\.md)|\bacross both decks\b/i;
const NOT_THIS_PLAYER = /fallback loop deck/i;   // the fallback loop of a DJ deck (emergency path), another thing

function files(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP.has(e.name)) files(p, out); } else if (/\.(ts|js|mjs|py|html)$/.test(e.name) || e.name === 'AUFRUF.md') out.push(p);
  }
  return out;
}
// the code of a line without its comment: whole comment lines and a trailing `// ...` or `# ...`
function code(line, file) {
  if (file.endsWith('.md')) return line;
  if (/^\s*(\/\/|\/\*|\*|<!--|#)/.test(line)) return '';
  return line.replace(file.endsWith('.py') ? /\s#\s.*$/ : /\s\/\/\s.*$/, '');
}

test('no text of the program speaks of a loop deck', () => {
  const found = [];
  for (const f of ['ui', 'hand', 'hand_bruecke'].flatMap((d) => files(path.join(DJK, d)))) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      const c = code(line, f);
      if (WORDS.test(c) && !NOT_THIS_PLAYER.test(c)) found.push(`${path.relative(DJK, f)}:${i + 1} ${c.match(WORDS)[0]}`);
    });
  }
  assert.deepEqual(found, []);
});
