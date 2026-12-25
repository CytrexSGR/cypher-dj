// A slider the owner dragged keeps the focus after the mouse is released. The redraw must follow what somebody else changes anyway, and only leave the slider
// alone while the hand is on it (real page in headless Chrome, a stand-in page server). Without a Chrome on the machine the test is skipped.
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
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const SLIDER = '.deck[data-deck="1"] [data-stem="bass"] .st-slider';

function pageServer() {
  const server = http.createServer((q, a) => {
    const url = new URL(q.url, 'http://x');
    const send = (code, type, body) => { a.writeHead(code, { 'content-type': type }); a.end(body); };
    const json = (j) => send(200, 'application/json', JSON.stringify(j));
    if (url.pathname === '/deck/stems') return json({ ok: true, deck: 1, material_id: 'aaaaaaaaaaaaaaaa', fassung: 1, stems: true, ready: false, fallback: false, job: null, levels: null });
    if (url.pathname === '/regler') { q.resume(); return json({ ok: true, felder: {}, quittung: { status: 2, grund: '' } }); }
    const f = path.join(PUBLIC, url.pathname === '/' ? 'index.html' : url.pathname);
    if (f.startsWith(PUBLIC) && fs.existsSync(f) && fs.statSync(f).isFile()) return send(200, TYPES[path.extname(f)] ?? 'application/octet-stream', fs.readFileSync(f));
    send(404, 'application/json', '{}');
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

test('a dragged stem slider follows a change from elsewhere after the release, and not while it is held', { skip: HAS_CHROME ? false : 'no Chrome on this machine' }, async () => {
  const server = await pageServer();
  const b = await starteBrowser({ breite: 1920, hoehe: 1080 });
  try {
    await b.oeffne(`http://127.0.0.1:${server.address().port}/`, 20000);
    await wait(1500);
    await b.werte(`(async () => {
      const z = await import('/seite_zustand.js'), s = await import('/deck_stems.js');
      window.__z = z;
      z.zustand.decks[1] = { material_id: 'aaaaaaaaaaaaaaaa', fassung: 1, status: 1 };
      const row = document.querySelector('.deck[data-deck="1"] [data-stemrow]');
      for (let e = row.parentElement; e && e !== document.body; e = e.parentElement) { e.hidden = false; e.classList.remove('platz-aus', 'ohne-track'); if (getComputedStyle(e).display === 'none') e.style.display = 'block'; }
      s.showStemRow(1);
      await new Promise((r) => setTimeout(r, 500));
    })()`);
    const elsewhere = (db) => b.werte(`(async () => { const k = (await import('/kanaele.js')).playerKanal(1); window.__z.zustand.regler[k + '/stem/bass'] = ${db}; })()`);
    const value = () => b.werte(`Number(document.querySelector('${SLIDER}').value)`);
    const expected = (db) => b.werte(`(async () => Number((await import('/deck_stems_model.js')).sliderOfDb(${db}).toFixed(2)))()`);

    await b.ziehe(SLIDER, -10, 0);
    assert.equal(await b.werte(`document.activeElement === document.querySelector('${SLIDER}')`), true, 'the drag leaves the focus on the slider');
    await wait(1800);   // past the time for which his own value is shown
    await elsewhere(-30);
    await wait(300);
    assert.ok(Math.abs(await value() - await expected(-30)) < 0.02, `shows the value from elsewhere, not ${await value()}`);

    const m = await b.mitte(SLIDER);
    await b.maus('mouseMoved', m.x, m.y, { buttons: 0 });
    await b.maus('mousePressed', m.x, m.y);
    await wait(1800);
    const held = await value();
    await elsewhere(-6);
    await wait(300);
    assert.equal(await value(), held, 'not moved under the hand');
    await b.maus('mouseReleased', m.x, m.y);
    await wait(1200);
    assert.ok(Math.abs(await value() - await expected(-6)) < 0.02, `repainted after the release, not ${await value()}`);
  } finally {
    await b.zu();
    server.close();
    server.closeAllConnections();
  }
});
