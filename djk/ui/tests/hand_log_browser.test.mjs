// AGENT LOG in the real page in headless Chrome: the open log lies over everything (nothing cuts it off), every cell is whole, it scrolls, and Esc, a click
// beside it and the key close it. The page server is a stand-in that serves the public folder and 30 log lines; no core, no sound.
// HAND_LOG_SHOTS=<folder> keeps a picture per width. Without a Chrome on the machine the test is skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { starteBrowser } from '../check/cdp.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const HAS_CHROME = (() => { try { execFileSync('google-chrome', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const SHOTS = process.env.HAND_LOG_SHOTS;

const CALLS = [['ueberblick', null], ['laden', 'deck'], ['regler', 'setze'], ['strudel', 'schreibe'], ['pegel', null], ['maschine', 'start'], ['fx', 'echo'],
  ['deck_start', null], ['klang', 'speichere'], ['proj_export', 'stems'], ['hoeren', 'master'], ['szene', 'speichere'], ['loopdeck', 'starte'], ['spektrum', null], ['mischung', 'pruefe']];
const LONG = { werkzeug: 'presets_speichern_with_a_very_long_tool_name_that_has_no_place_to_break_at_all_0123456789', aktion: 'save_every_preset_of_the_evening_under_a_new_name',
  name: 'agent key of the living room tablet (second seat)', ok: false, fehler: 'kein_hoerschein_fuer_diesen_container_die_stelle_wurde_noch_nicht_gehoert' };
const LINES = Array.from({ length: 30 }, (_, i) => {
  const [werkzeug, aktion] = CALLS[i % CALLS.length];
  return { t: new Date(2026, 11, 23, 21, 4, i).getTime(), id: 'k1', name: 'local', werkzeug, aktion, ok: i % 7 !== 3, ...(i % 7 === 3 ? { fehler: 'musik_laeuft' } : {}), ...(i === 28 ? LONG : {}) };
});

function pageServer() {
  const server = http.createServer((q, a) => {
    const url = new URL(q.url, 'http://x');
    const send = (code, type, body) => { a.writeHead(code, { 'content-type': type }); a.end(body); };
    if (url.pathname === '/hand/log') return send(200, 'application/json', JSON.stringify({ ok: true, zeilen: LINES }));
    const f = path.join(PUBLIC, url.pathname === '/' ? 'index.html' : url.pathname);
    if (f.startsWith(PUBLIC) && fs.existsSync(f) && fs.statSync(f).isFile()) return send(200, TYPES[path.extname(f)] ?? 'application/octet-stream', fs.readFileSync(f));
    send(404, 'application/json', '{}');
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const STATE = `(() => { const p = document.querySelector('#agentlog'), r = p.getBoundingClientRect();
  return { open: r.width > 0 && getComputedStyle(p).display !== 'none', expanded: document.querySelector('#t-agentlog').getAttribute('aria-expanded') }; })()`;
// what a person can read: the panel inside the window, every cell whole, and the pixel at the middle of each visible cell belongs to the log
const MEASURE = `(() => { const p = document.querySelector('#agentlog'), r = p.getBoundingClientRect();
  const rows = [...p.querySelectorAll('tbody tr')], head = p.querySelector('thead th').getBoundingClientRect();
  const cut = [], hidden = [];
  for (const [i, tr] of rows.entries()) for (const [k, td] of [...tr.cells].entries()) {
    const c = td.getBoundingClientRect();
    if (td.scrollWidth > td.clientWidth + 1 || c.left < r.left - 0.5 || c.right > r.right + 0.5) cut.push(i + ':' + k);
    if (c.top >= head.bottom && c.bottom <= r.bottom && !p.contains(document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2))) hidden.push(i + ':' + k);
  }
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, rows: rows.length, cells: rows[0]?.cells.length, cut, hidden,
    sideways: p.scrollWidth - p.clientWidth, more: p.scrollHeight > p.clientHeight, head: [...p.querySelectorAll('thead th')].map((e) => e.textContent) }; })()`;

for (const [width, height] of [[1280, 720], [1920, 1080], [2560, 1440]]) {
  test(`AGENT LOG at ${width}x${height}: whole, readable, scrollable and closable`, { skip: HAS_CHROME ? false : 'no Chrome on this machine' }, async () => {
    const server = await pageServer();
    const b = await starteBrowser({ breite: width, hoehe: height });
    try {
      await b.oeffne(`http://127.0.0.1:${server.address().port}/`, 20000);
      await wait(1500);
      await b.klick('#t-agentlog');
      await wait(400);
      const m = await b.werte(MEASURE);
      if (SHOTS) await b.bild(path.join(SHOTS, `agent-log-${width}.png`));
      assert.equal(m.rows, 30);
      assert.deepEqual(m.head, ['TIME', 'WHO', 'WHAT', 'RESULT']);
      assert.ok(m.left >= 0 && m.right <= width && m.top >= 0 && m.bottom <= height, `the log is inside the window: ${JSON.stringify([m.left, m.top, m.right, m.bottom])}`);
      assert.ok(m.width >= 900, `the log is wide: ${m.width}`);
      assert.deepEqual([m.cut, m.hidden, m.sideways], [[], [], 0]);
      if (m.more) {
        const last = await b.werte(`(() => { const p = document.querySelector('#agentlog'); p.scrollTop = p.scrollHeight;
          const c = p.querySelector('tbody tr:last-child td').getBoundingClientRect(); return p.contains(document.elementFromPoint(c.left + 2, c.top + c.height / 2)); })()`);
        assert.equal(last, true, 'the oldest line is reached by scrolling');
        await wait(2300);   // the refresh must not jump back while the person reads further down
        assert.ok(await b.werte(`document.querySelector('#agentlog').scrollTop`) > 0, 'the refresh keeps the place');
      }
      await b.taste('Escape', 'Escape');
      await wait(200);
      assert.deepEqual(await b.werte(STATE), { open: false, expanded: 'false' }, 'Esc closes');
      await b.klick('#t-agentlog');
      await wait(300);
      await b.maus('mousePressed', 5, height - 5);
      await b.maus('mouseReleased', 5, height - 5);
      await wait(200);
      assert.deepEqual(await b.werte(STATE), { open: false, expanded: 'false' }, 'a click beside it closes');
      await b.klick('#t-agentlog');
      await wait(300);
      assert.deepEqual(await b.werte(STATE), { open: true, expanded: 'true' });
      await b.klick('#t-agentlog');
      await wait(200);
      assert.deepEqual(await b.werte(STATE), { open: false, expanded: 'false' }, 'the key closes it again');
      await b.klick('#t-agentlog');
      await wait(300);
      await b.klick('#agentlog [data-close]');
      await wait(200);
      assert.deepEqual(await b.werte(STATE), { open: false, expanded: 'false' }, 'CLOSE closes');
    } finally {
      await b.zu();
      server.close();
      server.closeAllConnections();
    }
  });
}
