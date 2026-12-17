// TRACKER grid, SONG list and slots on the step master (bedien/schritt.css, rule 5 of bedien/README.md): the play row, the selected section, the edited slot and the
// cursor take the area colour (--farbe) through the variables of the master, nothing is a solid blue fill or a fixed green. Source checks plus a real Chrome with the
// real sheets of the main page (skipped without Chrome, it says so).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const CHROME = ['google-chrome', 'chromium', 'chromium-browser'].find((c) => { try { execFileSync(c, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } });
const css = fs.readFileSync(path.join(PUBLIC, 'tracker', 'tracker.css'), 'utf8');
const regel = (waehler) => { const m = css.match(new RegExp(`^${waehler.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`, 'm')); assert.ok(m, `rule ${waehler} exists`); return m[1]; };

test('the tracker takes the step variables: #tracker wears .sz-vars and sets the area colour', () => {
  const idx = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  assert.match(idx, /<section id="tracker" class="sz-vars"/);
  assert.match(css, /^#tracker \{ --farbe: var\(--d3\); \}/m);
});

test('lit things are no solid fill and no fixed colour: play row, selected section, edited slot, selection, cursor', () => {
  const spielt = regel('#tracker .t-zeile.spielt');
  assert.match(spielt, /var\(--sz-lauf\)/);
  assert.doesNotMatch(spielt, /rgba|var\(--gut\)/);
  for (const w of ['#tracker .t-lied-zeile.an', '#tracker .t-slot.an', '#tracker .t-c.gewaehlt']) {
    const r = regel(w);
    assert.match(r, /background: var\(--sz-lauf\)/, `${w} is tinted`);
    assert.match(r, /var\(--farbe\)/, `${w} carries the area colour`);
  }
  assert.match(regel('#tracker .t-c.cursor'), /background: var\(--farbe\)/);
});

test('no rule of tracker.css, nor the runtime style of instruments.js, draws the lit state with --d3 or --a any more', () => {
  const rest = css.replace(/^#tracker \{ --farbe: var\(--d3\); \}/m, '');
  assert.doesNotMatch(rest, /var\(--d3\)/);
  const ins = fs.readFileSync(path.join(PUBLIC, 'tracker', 'instruments.js'), 'utf8');
  assert.doesNotMatch(ins, /\.t-slot\.an \{/);
});

function messen(farbeUeberschreiben) {
  const idx = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const links = [...idx.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => `<link rel="stylesheet" href="file://${PUBLIC}/${m[1]}">`).join('\n');
  const html = `<!doctype html><meta charset="utf-8"><html><head>${links}<style>#tracker{display:block!important;width:700px;position:static!important} html,body{overflow:visible;height:auto;display:block}</style></head><body>
<section id="tracker" class="sz-vars" style="${farbeUeberschreiben ? `--farbe:${farbeUeberschreiben}` : ''}">
 <div class="t-lied"><div class="t-lied-zeile an"><span class="t-lied-nr">00</span></div><div class="t-lied-zeile"><span class="t-lied-nr">01</span></div></div>
 <div class="t-instr"><div class="t-slot an"><span class="t-slot-nr">1</span></div></div>
 <div class="t-raster"><div class="t-zeile"><span class="t-c">a</span></div><div class="t-zeile beat"><span class="t-c cursor">a</span></div><div class="t-zeile takt"></div><div class="t-zeile spielt"><span class="t-c leer">.</span><span class="t-c leer gewaehlt">.</span></div></div>
</section>
<pre id="out"></pre><script>
const bg = (s) => getComputedStyle(document.querySelector(s));
document.getElementById('out').textContent = JSON.stringify({
  spielt: bg('.t-zeile.spielt').backgroundColor, spieltSchatten: bg('.t-zeile.spielt').boxShadow,
  beat: bg('.t-zeile.beat').backgroundColor, takt: bg('.t-zeile.takt').boxShadow, normal: bg('.t-zeile').backgroundColor,
  lied: bg('.t-lied-zeile.an').backgroundColor, liedSchatten: bg('.t-lied-zeile.an').boxShadow, liedAus: bg('.t-lied-zeile:not(.an)').backgroundColor,
  slot: bg('.t-slot.an').backgroundColor, cursor: bg('.t-c.cursor').backgroundColor,
  panel: bg('.t-raster').backgroundColor, leerText: bg('.t-zeile.spielt .t-c.leer:not(.gewaehlt)').color,
  wahlBg: bg('.t-zeile.spielt .t-c.gewaehlt').backgroundColor, wahlText: bg('.t-zeile.spielt .t-c.gewaehlt').color, taktBg: bg('.t-zeile.takt').backgroundColor, beatBg: bg('.t-zeile.beat').backgroundColor });
</script></body></html>`;
  const datei = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-schritt-')), 'probe.html');
  fs.writeFileSync(datei, html);
  const dom = execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--allow-file-access-from-files', '--window-size=900,900', '--virtual-time-budget=3000', '--dump-dom', 'file://' + datei],
    { maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 }).toString();
  fs.rmSync(path.dirname(datei), { recursive: true, force: true });
  return JSON.parse(dom.match(/<pre id="out">([\s\S]*?)<\/pre>/)[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
}
// "rgb(a, b, c)" / "rgba(a, b, c, d)" / "color(srgb r g b / a)" to [r, g, b, a] in 0..255
function farbe(t) {
  let m = t.match(/rgba?\(([^)]+)\)/);
  if (m) { const v = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return [v[0], v[1], v[2], v[3] ?? 1]; }
  m = t.match(/color\(srgb ([^)]+)\)/);
  assert.ok(m, `unknown colour ${t}`);
  const v = m[1].split(/[ \/]+/).filter(Boolean).map(Number);
  return [v[0] * 255, v[1] * 255, v[2] * 255, v[3] ?? 1];
}

test('in a real Chrome the lit states follow --farbe of the area (blue by default, a theme colour on the container moves all of them)', { skip: CHROME ? false : 'no Chrome on this machine' }, () => {
  const blau = messen();
  for (const k of ['spielt', 'lied', 'slot']) {
    const [r, g, b, a] = farbe(blau[k]);
    assert.ok(b > r && b > g, `${k}: ${blau[k]} is blue`);
    assert.ok(a > 0.1 && a < 0.6, `${k}: ${blau[k]} is a tint, not a solid fill`);
  }
  assert.match(blau.spieltSchatten, /127, 182, 255|7fb6ff/i, 'the play row has lines in the area colour');
  assert.match(blau.liedSchatten, /127, 182, 255|7fb6ff/i, 'the selected section has a ring in the area colour');
  assert.deepEqual(farbe(blau.cursor).map(Math.round), [127, 182, 255, 1]);
  assert.notEqual(blau.beat, blau.normal, 'a beat row is lighter than a plain row');
  assert.match(blau.takt, /74, 80, 96|4a5060/i, 'a bar row carries the bar line of the master');
  assert.ok(farbe(blau.liedAus)[3] === 0, 'an unselected section has no fill');
  const orange = messen('#ff8a00');
  for (const k of ['spielt', 'lied', 'slot']) {
    const [r, , b] = farbe(orange[k]);
    assert.ok(r > b, `${k}: ${orange[k]} follows the theme colour`);
  }
});

// WCAG contrast of text over a (possibly translucent) background laid over an opaque base; colours as [r, g, b, a] in 0..255
const ueber = (v, unten) => v.slice(0, 3).map((c, i) => c * v[3] + unten[i] * (1 - v[3]));
const lum = (c) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
const kontrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

test('contrast: empty cells and selected empty cells keep 4.5:1 on the play row, the bar row and the beat row (measured, not only read)', { skip: CHROME ? false : 'no Chrome on this machine' }, () => {
  const m = messen();
  const panel = farbe(m.panel).slice(0, 3);
  const leer = farbe(m.leerText).slice(0, 3);
  const lauf = ueber(farbe(m.spielt), panel);
  assert.ok(kontrast(leer, lauf) >= 4.5, `empty cell on the play row ${kontrast(leer, lauf).toFixed(2)}:1`);
  const wahl = ueber(farbe(m.wahlBg), lauf);   // the selection lies on the play row: worst case, two tints
  assert.ok(kontrast(farbe(m.wahlText).slice(0, 3), wahl) >= 4.5, `selected empty cell on the play row ${kontrast(farbe(m.wahlText).slice(0, 3), wahl).toFixed(2)}:1`);
  for (const k of ['beatBg', 'taktBg']) {
    const bg = ueber(farbe(m[k]), panel);
    assert.ok(kontrast(leer, bg) >= 4.5, `empty cell on ${k} ${kontrast(leer, bg).toFixed(2)}:1`);
  }
  assert.notEqual(m.taktBg, m.beatBg, 'a bar row stays visibly different from a beat row');
});

test('hover: song row and slot hover in the same step colour', () => {
  assert.match(regel('#tracker .t-lied-zeile:hover'), /background: var\(--sz-leer-viertel\)/);
  assert.match(regel('#tracker .t-slot:hover'), /background: var\(--sz-leer-viertel\)/);
});
