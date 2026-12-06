// K2: the message line #meldung lives outside every view section (a fixed overlay), so no view can hide it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const PUB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(PUB, 'style.css'), 'utf8');

test('#meldung is one live region, outside #bestand and every other section', () => {
  assert.equal((html.match(/id="meldung"/g) ?? []).length, 1);
  const i = html.indexOf('id="meldung"');
  assert.match(html.slice(i - 10, i + 80), /<div id="meldung" role="status" aria-live="polite">/);
  // everything opened before it is closed again: no <section>/<aside>/<main> is open at that point
  const vor = html.slice(0, i);
  for (const tag of ['section', 'aside', 'main', 'header', 'template']) {
    const auf = (vor.match(new RegExp(`<${tag}[\\s>]`, 'g')) ?? []).length, zu = (vor.match(new RegExp(`</${tag}>`, 'g')) ?? []).length;
    assert.equal(auf, zu, `<${tag}> still open before #meldung`);
  }
});

test('the style is a fixed overlay that takes no clicks and is gone when empty', () => {
  const regel = css.match(/#meldung \{[^}]*\}/)?.[0] ?? '';
  assert.match(regel, /position: fixed/);
  assert.match(regel, /pointer-events: none/);
  assert.match(css, /#meldung:empty \{ display: none; \}/);
  assert.match(css, /#meldung\.fehler \{ color: var\(--kill\)/);
});

test('a standing alarm takes a click and hides on it; a timed text takes none', () => {
  assert.match(css, /#meldung\[data-dauer\] \{[^}]*pointer-events: auto/);
  assert.match(css, /#meldung\[data-weg\] \{ display: none; \}/);
  const js = fs.readFileSync(path.join(PUB, 'page_state.js'), 'utf8');
  assert.match(js, /addEventListener\('click', \(\) => m\.setAttribute\?\.\('data-weg', ''\)\)/);
  assert.match(js, /removeAttribute\?\.\('data-weg'\)/);
});

test('a standing alarm hides itself after a few seconds, started once per new text', () => {
  const js = fs.readFileSync(path.join(PUB, 'page_state.js'), 'utf8');
  const ms = Number(js.match(/ALARM_WEG_MS = (\d+)/)?.[1]);
  assert.ok(ms >= 5000 && ms <= 15000, `ALARM_WEG_MS ${ms}`);
  assert.match(js, /setTimeout\(\(\) => m\.setAttribute\?\.\('data-weg', ''\), ALARM_WEG_MS\)/);
  assert.match(js, /if \(neuerText \|\| !dauerhaft\)/);
});
