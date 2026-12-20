// Leftover component looks removed in favour of the masters: the Remix window keys, and the dead ".an:not(.tb)" rules of the deck desk
// (every key there is a .tb since the deck desk migrated).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const lies = (p) => fs.readFileSync(path.join(PUBLIC, p), 'utf8');
const css = lies('style.css'), html = lies('index.html'), remix = lies('remix_window.js');

test('the Remix window: target keys are master switch chips, page keys master chips, LOAD a master key, no look rules of their own', () => {
  assert.match(remix, /b\.className = 'chip chip-schalter chip-klein'/);
  assert.match(remix, /lade\.className = 'tb tb-klein'/);
  const seiten = html.match(/<div class="remix-seiten"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? '';
  const knoepfe = seiten.match(/<button [^>]*>/g) ?? [];
  assert.equal(knoepfe.length, 2);
  assert.ok(knoepfe.every((k) => /class="chip chip-klein"/.test(k)));
  assert.doesNotMatch(css, /#platz-remix \.remix-ziele button[^{]*\{[^}]*(background|border|padding|font-size)/);
  assert.doesNotMatch(css, /#platz-remix \.remix-seiten button/);
  assert.match(css, /#platz-remix \{[^}]*--farbe: var\(--text\)/);
});

test('no dead .an:not(.tb) rule is left on the deck desk', () => {
  assert.doesNotMatch(css, /button\.an:not\(\.tb\)/);
  assert.doesNotMatch(css, /\.bedienreihe button:not\(\.tb\)/);
});
