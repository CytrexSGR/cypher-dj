// The Filter Motion panel as a playing surface in a narrow plate (the effect window is about 745 px wide): the sixteen bars stand in one line,
// the Ride switch is in sight without scrolling, and the bars past the Steps count are dimmed. Real layout in headless Chrome, only the panel
// (public/panel.js and the page's style sheets), no studio. Without google-chrome the test is skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { starteBrowser } from '../check/cdp.mjs';
import { reglerBereiche } from '../graphs.ts';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const DSP = new URL('../../instruments/modular_dsp/', import.meta.url);
const read = (rel) => JSON.parse(fs.readFileSync(new URL(rel, DSP), 'utf8'));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

function page() {
  const sheets = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8').match(/<link rel="stylesheet" href="[^"]+">/g).join('\n');
  return `<!doctype html><meta charset="utf-8">${sheets}
<style>html, body { margin: 0; overflow: auto; height: auto; }</style>
<body><div class="w-fenster" style="position: static; width: 745px; max-width: none; max-height: none"><div class="bkliste mit-platte" id="h"></div></div>
<script type="module">
  import { baueFrontplatte } from '/panel.js';
  const d = await (await fetch('/__data.json')).json();
  const values = { k11: (12 - 3) / 13 };   // twelve steps of sixteen play
  window.fp = baueFrontplatte(document.getElementById('h'), { panel: d.panel, regler: d.regler, adapter: { get: (p) => values[p], set() {} } });
  window.ready = true;
</script>`;
}

function serve() {
  const panel = read('paneele/fx-filter-motion.json'), regler = reglerBereiche(read('demos/fx-filter-motion.json'));
  const srv = http.createServer((q, a) => {
    const url = new URL(q.url, 'http://x');
    if (url.pathname === '/__t.html') { a.writeHead(200, { 'content-type': MIME['.html'] }); a.end(page()); return; }
    if (url.pathname === '/__data.json') { a.writeHead(200, { 'content-type': 'application/json' }); a.end(JSON.stringify({ panel, regler })); return; }
    const f = path.join(PUBLIC, decodeURIComponent(url.pathname));
    if (f.startsWith(PUBLIC + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile()) {
      a.writeHead(200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream' }); a.end(fs.readFileSync(f));
    } else { a.writeHead(404); a.end(); }
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(srv)));
}

test('in a narrow plate: sixteen bars in one line, the Ride switch in sight, the unused bars dimmed', { skip: !CHROME && 'no google-chrome' }, async (t) => {
  const srv = await serve();
  const b = await starteBrowser({ breite: 1366, hoehe: 768 });
  t.after(async () => { await b.zu(); srv.close(); });
  await b.oeffne(`http://127.0.0.1:${srv.address().port}/__t.html`);
  for (let i = 0; i < 100 && !(await b.werte('window.ready === true')); i++) await new Promise((r) => setTimeout(r, 100));
  const m = await b.werte(`(() => {
    const plate = document.querySelector('.frontplatte').getBoundingClientRect();
    const bars = [...document.querySelectorAll('.fp-drawsektion .fp-bahn')].map((e) => e.getBoundingClientRect());
    const ride = document.querySelector('[data-id="ride"] .fp-schalter').getBoundingClientRect();
    const dim = [...document.querySelectorAll('.fp-drawsektion .fp-zelle.fp-ruht')].map((e) => e.dataset.id);
    return { tops: bars.map((r) => Math.round(r.top)), lefts: bars.map((r) => Math.round(r.left)), width: Math.min(...bars.map((r) => r.width)),
      right: Math.max(...bars.map((r) => r.right)) - plate.left, plate: plate.width, ride: ride.bottom - plate.top, dim };
  })()`);
  if (process.env.PICTURE) await b.bild(process.env.PICTURE);
  assert.equal(m.tops.length, 16);
  assert.equal(new Set(m.tops).size, 1, `one line of bars: ${m.tops}`);
  assert.deepEqual(m.lefts, [...m.lefts].sort((x, y) => x - y), 'step 1 to 16 from left to right');
  assert.ok(m.width >= 18 && m.right <= m.plate, `bars wide enough and inside the plate: ${m.width}, ${m.right} of ${m.plate}`);
  assert.ok(m.ride < 440, `the Ride switch without scrolling, also on a small screen: ${m.ride} px below the plate's top`);
  assert.deepEqual(m.dim, ['s13', 's14', 's15', 's16'], 'the bars past the twelve playing steps are dimmed');
});
