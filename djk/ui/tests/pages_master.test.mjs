// The standalone pages, the device window and the device faces use the masters: one palette (theme.css), keys as `.tb`, chips and the meter from the masters,
// no hex colour in a face rule. Source checks, no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const PUBLIC = new URL('../public/', import.meta.url);
const lies = (p) => readFileSync(new URL(p, PUBLIC), 'utf8');

test('the palette exists once: theme.css defines it, no page sheet copies it', () => {
  const theme = lies('bedien/theme.css');
  for (const n of ['bg', 'panel', 'panel2', 'line', 'text', 'dim', 'a', 'gut', 'warn', 'kill', 'gefahr']) assert.match(theme, new RegExp(`--${n}: #[0-9a-f]{6}`), n);
  for (const p of ['style.css', 'einstellungen/einstellungen.css', 'cdj/cdj.css', 'sendung/sendung.css', 'sende/sende.css']) assert.ok(!/--bg:\s*#/.test(lies(p)), `${p} holds a copy of the palette`);
  for (const p of ['index.html', 'sende.html', 'einstellungen/index.html', 'cdj/index.html', 'sendung/index.html', 'sendung/display.html']) {
    const html = lies(p);
    const i = html.indexOf('bedien/theme.css');
    assert.ok(i > 0, `${p} loads theme.css`);
    const andere = [...html.matchAll(/<link rel="stylesheet" href="([^"]+\.css)"/g)].map((m) => m[1]);
    assert.ok(/theme\.css$/.test(andere[0]), `${p}: theme.css is the first sheet`);
  }
});

test('the device window builds its keys on the key master (.tb) and its sheet draws none', () => {
  const js = lies('device_window.js');
  for (const k of ['gf-folgen tb tb-klein tb-folge', 'gf-ctl-lernen tb tb-klein tb-lernen', 'gf-ctl-sichern tb tb-klein', 'gf-ctl-klappe tb tb-klein', 'gf-ctl-prog tb tb-klein']) assert.ok(js.includes(k), k);
  const css = lies('style.css');
  for (const k of ['gf-folgen', 'gf-ctl-lernen', 'gf-ctl-sichern', 'gf-ctl-klappe', 'gf-ctl-prog']) {
    for (const z of css.split("\n").filter((l) => new RegExp(`\\.${k}(?![\\w-])`).test(l))) assert.ok(!/(background|color|border|font-size|padding)\s*:/.test(z), `style.css draws .${k}: ${z}`);
  }
  assert.match(lies('bedien/key.css'), /\.tb-lernen \{ --tb-farbe: var\(--tb-lernen\); \}/);
  assert.match(lies('bedien/key.css'), /\.tb-folge \{ --tb-farbe: var\(--tb-folge\); \}/);
});

test('face.css: no hex colour in a rule (they are tokens on :root), chips and the meter are the masters', () => {
  const css = lies('face/face.css');
  const regeln = css.replace(/\/\*[\s\S]*?\*\//g, '').split('}').filter((b) => !/^\s*:root\s*\{/.test(b));
  const hex = regeln.flatMap((b) => [...b.matchAll(/#[0-9a-fA-F]{3,6}\b/g)].map((m) => `${m[0]} in ${b.trim().split('{')[0].trim()}`));
  assert.deepEqual(hex, []);
  assert.ok(!/\.fa-meter-balken \{/.test(css) && !/\.fa-meter-halt \{/.test(css), 'the face meter draws no bar of its own');
  assert.ok(!/\.fa-glue-auto \{/.test(css) && !/\.fa-eq-tab\.sel \{/.test(css) && !/\.fa-eq-linear\.an \{/.test(css), 'AUTO, LINEAR and the band tabs are chips');
  assert.match(lies('face/display.js'), /meter senkrecht einfarbig fa-meter-bahn/);
  assert.match(lies('face/comp.js'), /fa-komp-schluessel-chip chip-fest/);
  assert.match(lies('face/comp.js'), /fa-glue-auto chip chip-schalter/);
  assert.match(lies('face/eq.js'), /fa-eq-linear chip chip-schalter/);
  assert.match(lies('face/eq.js'), /fa-eq-tab chip/);
  assert.match(lies('production/insert_face.js'), /p-face-knopf tb tb-klein/);
});

test('the broadcast page shows its level on the master meter, not on a native <meter>', () => {
  const js = lies('sendung/sendung.js');
  assert.ok(!/h\('meter'/.test(js));
  assert.match(js, /neuerMeter\(\{ richtung: 'waagrecht'/);
  for (const p of ['sendung/index.html', 'sendung/display.html']) assert.match(lies(p), /bedien\/meter\.css/, p);
  assert.ok(!/bedien\/taste\.css/.test(lies('sendung/display.html')), 'the OBS display has no keys and loads no key sheet');
});

test('no stylesheet of the pages draws a hex colour outside the masters, the palette and the face tokens (count only goes down)', () => {
  // a ratchet on the three pages and the face sheet
  for (const p of ['einstellungen/einstellungen.css', 'cdj/cdj.css', 'sendung/sendung.css']) assert.deepEqual([...lies(p).matchAll(/#[0-9a-fA-F]{3,6}\b/g)].map((m) => m[0]), [], p);
  assert.ok(readdirSync(new URL('bedien/', PUBLIC)).includes('page.css'));
});

// A custom property that points at itself is invalid and its users silently lose the value (the face guide lines and off states once did).
test('no custom property of any sheet refers to itself, and every --fa-* token is defined on :root with a value', () => {
  const alle = [];
  const geh = (dir) => { for (const e of readdirSync(new URL(dir, PUBLIC), { withFileTypes: true })) { if (e.isDirectory()) geh(`${dir}${e.name}/`); else if (e.name.endsWith('.css')) alle.push(`${dir}${e.name}`); } };
  geh('');
  const zyklen = [];
  for (const p of alle) {
    const css = lies(p).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/(--[\w-]+)\s*:\s*var\(\s*(--[\w-]+)\s*[,)]/g)) if (m[1] === m[2]) zyklen.push(`${p}: ${m[1]}`);
  }
  assert.deepEqual(zyklen, []);
  const face = lies('face/face.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const wurzel = face.match(/:root\s*\{([^}]*)\}/)[1];
  const definiert = new Map([...wurzel.matchAll(/(--fa-[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  for (const [n, w] of definiert) assert.ok(w && !w.includes(`var(${n}`), `${n} has a value of its own`);
  const benutzt = new Set([...face.matchAll(/var\(\s*(--fa-[\w-]+)/g)].map((m) => m[1]));
  for (const n of benutzt) if (!['--fa'].includes(n)) assert.ok(definiert.has(n), `${n} is used in face.css but not defined on :root`);
});
