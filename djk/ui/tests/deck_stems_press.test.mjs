// A stem key of a track deck in the real page (headless Chrome, a stand-in page server): a press the core refuses, or does not answer, is said on the
// message line and the key shows what still sounds. The answer of /regler is 200 in both cases, so without this a press did nothing and said nothing.
// Without a Chrome on the machine the test is skipped.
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

function pageServer(receipt) {
  const server = http.createServer((q, a) => {
    const url = new URL(q.url, 'http://x');
    const send = (code, type, body) => { a.writeHead(code, { 'content-type': type }); a.end(body); };
    const json = (j) => send(200, 'application/json', JSON.stringify(j));
    if (url.pathname === '/deck/stems') return json({ ok: true, deck: 1, material_id: 'aaaaaaaaaaaaaaaa', fassung: 1, stems: true, ready: false, fallback: false, job: null, levels: null });
    if (url.pathname === '/regler') { q.resume(); return json({ ok: true, felder: {}, quittung: receipt.now }); }
    const f = path.join(PUBLIC, url.pathname === '/' ? 'index.html' : url.pathname);
    if (f.startsWith(PUBLIC) && fs.existsSync(f) && fs.statSync(f).isFile()) return send(200, TYPES[path.extname(f)] ?? 'application/octet-stream', fs.readFileSync(f));
    send(404, 'application/json', '{}');
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

test('a refused or unanswered stem key says so and shows the stem as still open', { skip: HAS_CHROME ? false : 'no Chrome on this machine' }, async () => {
  const receipt = { now: null };
  const server = await pageServer(receipt);
  const b = await starteBrowser({ breite: 1920, hoehe: 1080 });
  try {
    await b.oeffne(`http://127.0.0.1:${server.address().port}/`, 20000);
    await wait(1500);
    await b.werte(`(async () => {
      const z = await import('/seite_zustand.js'), s = await import('/deck_stems.js');
      z.zustand.decks[1] = { material_id: 'aaaaaaaaaaaaaaaa', fassung: 1, status: 1 };
      const row = document.querySelector('.deck[data-deck="1"] [data-stemrow]');
      for (let e = row.parentElement; e && e !== document.body; e = e.parentElement) { e.hidden = false; e.classList.remove('platz-aus', 'ohne-track'); if (getComputedStyle(e).display === 'none') e.style.display = 'block'; }
      s.showStemRow(1);
      await new Promise((r) => setTimeout(r, 500));
    })()`);
    const press = async (answer) => {
      receipt.now = answer;
      await b.werte(`document.querySelector('#meldung').textContent = ''`);
      await b.klick('.deck[data-deck="1"] [data-stem="bass"] .st-key');
      await wait(400);   // well inside the 1.5 s for which a sent value is shown
      return b.werte(`JSON.stringify([document.querySelector('.deck[data-deck="1"] [data-stem="bass"] .st-key').getAttribute('aria-pressed'), document.querySelector('#meldung').textContent])`).then(JSON.parse);
    };
    assert.deepEqual(await press({ status: 6, grund: 'keine_stems' }), ['true', 'Stem BASS refused by the audio core: keine_stems']);
    assert.deepEqual(await press({ status: 4, grund: 'zu_spaet' }), ['true', 'Stem BASS refused by the audio core: zu_spaet']);
    assert.deepEqual(await press(null), ['true', 'Stem BASS: no answer from the audio core']);
    assert.deepEqual(await press({ status: 2, grund: '' }), ['false', ''], 'an accepted press says nothing');
  } finally {
    await b.zu();
    server.close();
    server.closeAllConnections();
  }
});
