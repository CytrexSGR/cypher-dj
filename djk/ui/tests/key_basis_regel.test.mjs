// The base rule for an unstyled `button` (style.css) follows the key master (bedien/key.css) without breaking the fixed sizes of components:
// no min-height (it beats every `height: 15px` of marker flags, tempo points, chord blocks and the track head grid, measured 2026-12-16), and keys that
// show data keep their case ('Am' is not 'AM').
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
const regel = (waehler) => css.split('\n').filter((z) => z.includes(waehler));

test('the base rule sizes keys through padding from --tb-hoehe, not through min-height', () => {
  const z = regel(':where(#werkbank, #tracker, #produktion');
  assert.equal(z.length, 1);
  assert.match(z[0], /--tb-hoehe/);
  assert.doesNotMatch(z[0], /min-height/);
  assert.doesNotMatch(regel(':where(.w-dock) button').join('\n'), /min-height/);
});

test('keys that show data keep their own case', () => {
  const i = css.indexOf(':is(.preset-name');
  assert.ok(i > 0);
  const liste = css.slice(i, css.indexOf('{', i));
  for (const k of ['.p-marker', '.p-harmonie-block', '.b-chip', '.b-name', '.w-smp-chip', '.t-lied-muster', '.w-karte']) assert.ok(liste.includes(k), k);
});

test('the standalone pages load the key master and the shared frame (page.css), which takes the type and radius of a `.tb`; no page sheet draws its own key', () => {
  const seite = readFileSync(new URL('../public/bedien/page.css', import.meta.url), 'utf8');
  assert.match(seite, /border-radius: var\(--tb-radius\)/);
  assert.match(seite, /background: var\(--tb-grund\)/);
  for (const p of ['einstellungen', 'cdj', 'sendung']) {
    const html = readFileSync(new URL(`../public/${p}/index.html`, import.meta.url), 'utf8');
    for (const f of ['theme', 'bedien', 'feld', 'taste', 'seite']) assert.match(html, new RegExp(`bedien/${f}\\.css`), `${p}: ${f}.css`);
    const order = ['theme', 'bedien', 'feld', 'taste', 'seite'].map((f) => html.indexOf(`bedien/${f}.css`));
    assert.deepEqual(order, [...order].sort((x, y) => x - y), `${p}: load order`);
    assert.ok(html.indexOf('bedien/page.css') < html.indexOf(`${p}.css"`), `${p}: the page sheet comes last`);
    const css = readFileSync(new URL(`../public/${p}/${p}.css`, import.meta.url), 'utf8');
    assert.ok(!/^\s*button\s*[,{:]/m.test(css), `${p}.css draws no plain button of its own`);
    assert.ok(!/--bg:\s*#/.test(css), `${p}.css holds no copy of the palette`);
  }
});
