// The note grid with FOLD in a real Chrome: without the octave bar the pitch rows keep the column of the steps (they fell into the 22px column of the
// bar, so only the first quarter of the grid was visible). Without a Chrome on the machine the test is skipped (it says so).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const CHROME = ['google-chrome', 'chromium', 'chromium-browser'].find((c) => { try { execFileSync(c, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } });

const steps = `<div class="w-steps" style="grid-template-columns:repeat(32,minmax(0,1fr))">${'<div class="sz w-st"></div>'.repeat(32)}</div>`;
const row = (name) => `<div class="w-lane"><div class="w-ln w-ln-taste weiss">${name}</div>${steps}</div>`;
// the markup of zeilenHtml() in werkbank/grid_view.js: the octave bar is only there without FOLD
const grid = (id, fold) => `<div id="${id}" class="w-raster sz-vars"><div class="w-lane w-ref"><div class="w-ln">BAR</div>${steps}</div>
  <div class="w-tonblock">${fold ? '' : '<div class="w-okt"><div class="w-o">3</div></div>'}<div class="w-tonzeilen">${row('C3')}${row('E3')}</div></div></div>`;

function measure() {
  const idx = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const links = [...idx.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => `<link rel="stylesheet" href="file://${PUBLIC}/${m[1]}">`).join('\n');
  const html = `<!doctype html><meta charset="utf-8"><html><head>${links}<style>#werkbank{display:block!important;width:1200px;position:static!important} html,body{overflow:visible;height:auto;display:block}</style></head><body>
<div id="werkbank"><section class="w-noten">${grid('open', false)}${grid('folded', true)}</section></div><pre id="out"></pre><script>
const box = (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; };
document.getElementById('out').textContent = JSON.stringify(['open', 'folded'].map((id) => { const g = document.getElementById(id);
  return { grid: box(g), ruler: box(g.querySelector('.w-ref .w-steps')), rows: [...g.querySelectorAll('.w-tonzeilen .w-steps')].map(box) }; }));
</script></body></html>`;
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fold-layout-')), 'probe.html');
  fs.writeFileSync(file, html);
  const dom = execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--allow-file-access-from-files', '--window-size=1300,900', '--virtual-time-budget=3000', '--dump-dom', 'file://' + file],
    { env: { ...process.env, HOME: path.dirname(file) }, maxBuffer: 1 << 26,stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 }).toString();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
  return JSON.parse(dom.match(/<pre id="out">([\s\S]*?)<\/pre>/)[1]);
}

test('FOLD: the pitch rows stay under the ruler, over the whole width', { skip: CHROME ? false : 'no Chrome on this machine' }, () => {
  for (const [i, g] of measure().entries()) {
    const name = i === 0 ? 'open' : 'folded';
    assert.ok(g.ruler[1] - g.ruler[0] > 900, `${name}: the ruler spans the grid (${g.ruler})`);
    for (const r of g.rows) {
      assert.ok(Math.abs(r[0] - g.ruler[0]) <= 1 && Math.abs(r[1] - g.ruler[1]) <= 1, `${name}: a row spans ${r}, the ruler ${g.ruler}`);
    }
  }
});
