// The dock stylesheet (public/dock/dock.css) is imported by STUDIO's werkbank.css and by the page itself; its rules must not reach the shelf cards
// (regal.css uses the same w-karte* names) or any other part of the page. Every selector starts at one of the dock host roots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const css = fs.readFileSync(path.join(PUBLIC, 'dock', 'dock.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function selektoren(text) {
  const aus = [];
  for (const block of text.split('}')) {
    const kopf = block.split('{')[0].trim();
    if (!kopf || kopf.startsWith('@')) continue;
    let tiefe = 0, teil = '';
    for (const c of kopf) {
      if (c === '(') tiefe++; else if (c === ')') tiefe--;
      if (c === ',' && tiefe === 0) { aus.push(teil.trim()); teil = ''; } else teil += c;
    }
    aus.push(teil.trim());
  }
  return aus.filter(Boolean);
}

test('every dock.css selector starts at a dock host root (#id or :is(#id, ...)), so nothing leaks into the shelf cards', () => {
  const alle = selektoren(css);
  assert.ok(alle.length > 50, `selectors found: ${alle.length}`);
  const lose = alle.filter((s) => !/^(#[a-z-]+|:is\(#[a-z-]+(, #[a-z-]+)*\))[ .:\[]/.test(s));
  assert.deepEqual(lose, [], 'unscoped selectors in dock.css');
});

test('the positioned box of a card (the base of the CTL mark) and the CTL mark itself only exist for dock cards', () => {
  assert.match(css, /\.w-karte-dock \{[^}]*position: relative/);
  const marke = fs.readFileSync(path.join(PUBLIC, 'ctl_track_marker.js'), 'utf8');
  assert.match(marke, /\[data-w="karte-spur"\]\[data-spur-id=/);
  assert.ok(!/(^|[^-\w])\.w-karte[\w-]*\[/.test(marke.replace(/karte-spur/g, '')), 'the mark does not key on the shared w-karte* classes');
});

test('the parameter rows in a window are not indented like the old INSERTS row (production.css gives .p-ins-popover a 126px margin)', () => {
  assert.match(css, /\.w-fenster-geraet > \.p-ins-popover \{ margin: 0; width: 100%; \}/);
  const produktion = fs.readFileSync(path.join(PUBLIC, 'production', 'production.css'), 'utf8');
  assert.match(produktion, /\.p-ins-popover \{[^}]*margin: 2px 0 4px 126px/, 'the rule this overrides still exists; if it goes, drop the override');
});

test('return (effect) cards wrap their stage knobs in every dock view; instrument, group, master and shelf cards keep one knob row', () => {
  const regeln = css.split('}').map((b) => b.split('{')).filter(([k, d]) => d !== undefined && /flex-wrap: wrap/.test(d) && /\.w-karte-knoepfe/.test(k));
  const ruecklauf = regeln.filter(([k]) => /\.w-karte-dock\[data-return-id\] \.w-karte-knoepfe/.test(k));
  assert.equal(ruecklauf.length, 1, 'one wrap rule for the return cards');
  assert.match(ruecklauf[0][1], /max-width: 240px/);
  for (const [k] of regeln) assert.ok(/\[data-return-id\]/.test(k) || /^\s*#effekte \.w-karte-knoepfe\s*$/.test(k.split('\n').pop()), `no other wrap rule: ${k.trim()}`);
  const shelf = fs.readFileSync(path.join(PUBLIC, 'werkbank', 'regal.css'), 'utf8');
  assert.ok(!/\.w-karte-knoepfe[^{]*\{[^}]*flex-wrap/.test(shelf), 'the shelf SAVE AS row is never capped or wrapped');
});
