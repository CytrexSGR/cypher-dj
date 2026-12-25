// The Remix window (#remix) in a real Chrome with the real sheets of the main page: its plate has room at every window size, also in the size the FX3 key
// opens (1100 x 880). Below 1900 px the page scrolls with an automatic height; the plate folded to 0 px there and only the row of channel keys was left.
// Without a Chrome on the machine the test is skipped (it says so).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const CHROME = ['google-chrome', 'chromium', 'chromium-browser'].find((c) => { try { execFileSync(c, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } });

function height(size, bodyClass) {
  const index = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const links = [...index.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => `<link rel="stylesheet" href="file://${PUBLIC}/${m[1]}">`).join('\n');
  const html = `<!doctype html><html><head><meta charset="utf-8">${links}</head><body class="${bodyClass}"><header id="kopf">head</header>
<main id="pult"><section id="platz-remix" class="deckflaeche"><div class="remix-kopf"><div class="remix-ziele"><button>A</button></div></div>
<div class="remix-zeile">FX3</div><div class="remix-feld"><div style="width:1060px;height:686px">plate</div></div></section></main><section id="bestand">library</section>
<script>addEventListener('load', () => { document.title = 'x'; const o = document.createElement('pre'); o.id = 'out'; o.style.display = 'none';
o.textContent = JSON.stringify({ field: document.querySelector('.remix-feld').getBoundingClientRect().height, window: innerHeight }); document.documentElement.append(o); });</script></body></html>`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-remix-window-'));
  try {
    fs.writeFileSync(path.join(dir, 'page.html'), html);
    const out = execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--allow-file-access-from-files', `--user-data-dir=${dir}/profile`,
      `--window-size=${size}`, '--virtual-time-budget=2000', '--dump-dom', `file://${dir}/page.html`], { encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'] });
    return JSON.parse(/<pre id="out"[^>]*>([^<]*)<\/pre>/.exec(out)[1]);
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}

for (const [size, cls] of [['1100,880', 'remix-fenster lib-zu'], ['1500,1080', 'remix-fenster'], ['1920,1080', 'remix-fenster']]) {
  test(`Remix window ${size} (${cls}): the plate takes the height of the window`, { skip: CHROME ? false : 'no Chrome on this machine' }, () => {
    const r = height(size, cls);
    assert.ok(r.field > r.window * 0.8, `the plate has ${r.field} px of ${r.window} px`);
  });
}
