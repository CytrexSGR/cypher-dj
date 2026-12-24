// The browser column in a real headless Chrome with a full library (page files, mock routes, no core, no sound): the open LIBRARY list scrolls in
// itself, so the PRESETS section stays in sight, and the PRESETS head has one key for listening, which says how many new sounds wait.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { starteBrowser } from '../check/cdp.mjs';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const PUB = path.resolve(import.meta.dirname, '../public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = Array.from({ length: 200 }, (_, i) => ({ typ: 'oneshot', name: `Sample ${i + 1}`, pfad_da: true, sha: `sha${i}`, pfad: `/m/s${i}.wav` }));
const ANSWERS = {
  '/bestand': [], '/loops': [], '/kollektionen': [], '/presets': [], '/presets/geraete': [], '/presets/vokabular': { arten: [], tags: [] },
  '/lage': { plaetze: [], container: [], decks: [], studio: { stroeme: [] } },
  '/bibliothek/stand': { phase: 'ruht', leer: false, letzter_bau: { dateien: 5231, zeit: '2026-01-01T09:00:00' } },
  '/presets/hoerbank/entwuerfe': { ok: true, anzahl: 3, ungehoert: 2, entwuerfe: [{ id: 'entwurf:rb338/a', urteil: null }, { id: 'entwurf:rb338/b', urteil: null }, { id: 'entwurf:rb338/c', urteil: { urteil: 'verwerfen' } }] },
  '/bibliothek/quellen': { quellen: [{ pfad: '/m', typ: 'auto' }] },
  '/stoebern': { gesamt: 5231, treffer: rows },
};

async function server(t) {
  const srv = http.createServer((q, a) => {
    const u = new URL(q.url, 'http://x');
    const json = (o, c = 200) => { a.writeHead(c, { 'content-type': 'application/json' }); a.end(JSON.stringify(o)); };
    if (u.pathname === '/strom') { a.writeHead(200, { 'content-type': 'text/event-stream' }); a.write(': open\n\n'); return; }
    if (u.pathname in ANSWERS) return json(ANSWERS[u.pathname]);
    const f = path.join(PUB, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname));
    if (f.startsWith(PUB + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile()) { a.writeHead(200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream' }); a.end(fs.readFileSync(f)); return; }
    json({ fehler: 'nicht_da' }, 404);
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  return `http://127.0.0.1:${srv.address().port}/`;
}

test('with the LIBRARY open the PRESETS section stays in sight, with one key for the bench and the number of new sounds beside it', { skip: !CHROME && 'no Chrome', timeout: 60000 }, async (t) => {
  const url = await server(t);
  for (const [breite, hoehe] of [[2560, 1440], [1920, 1080]]) {
    const b = await starteBrowser({ breite, hoehe });
    try {
      await b.oeffne(url, 20000);
      const until = async (ausdruck) => { for (let i = 0; i < 400; i++) { if (await b.werte(ausdruck)) return true; await warte(25); } return false; };
      assert.ok(await until(`!!document.querySelector('#browser-knopf')`));
      await warte(300);
      await b.klick('#browser-knopf');
      assert.ok(await until(`document.querySelectorAll('#browser .b-bib').length === 200`), 'the library list is there');
      const m = await b.werte(`(() => { const w = document.getElementById('browser'), liste = w.querySelector('.b-bib-liste'), head = w.querySelector('[data-abschnitt="presets"] > .b-kopf');
        const row = liste.querySelector('.b-bib').getBoundingClientRect();
        return { headBottom: head.getBoundingClientRect().bottom, drawerBottom: w.getBoundingClientRect().bottom, list: liste.clientHeight, content: liste.scrollHeight, row: row.height }; })()`);
      assert.ok(m.headBottom <= m.drawerBottom, `${breite}: PRESETS in sight without scrolling the column (${JSON.stringify(m)})`);
      assert.ok(m.content > m.list && m.list > 200, `${breite}: the list scrolls in itself (${JSON.stringify(m)})`);
      assert.ok(m.row >= 18, `${breite}: the rows keep their height (${m.row})`);
      await b.klick('[data-abschnitt="presets"] > .b-kopf');
      assert.ok(await until(`[...document.querySelectorAll('[data-abschnitt="presets"] button')].some((x) => x.textContent === 'LISTENING BENCH' && x.offsetParent)`));
      const k = await b.werte(`(() => { const all = [...document.querySelectorAll('[data-abschnitt="presets"] button')], r = (s) => { const x = all.find((e) => e.textContent.startsWith(s)).getBoundingClientRect(); return { l: x.left, r: x.right, t: x.top, b: x.bottom }; };
        return { bench: r('LISTENING BENCH'), imp: r('IMPORT PRESET'), drafts: all.filter((e) => /DRAFTS/.test(e.textContent)).length }; })()`);
      assert.equal(k.drafts, 0, 'no second key that opens the same bench with another list');
      assert.ok(k.bench.t - k.imp.b >= 4 || k.bench.l - k.imp.r >= 4, `${breite}: the keys do not touch (${JSON.stringify(k)})`);
      assert.ok(await until(`[...document.querySelectorAll('[data-abschnitt="presets"] label')].some((x) => x.textContent.includes('unheard only (2 new)') && x.querySelector('input').checked)`), `${breite}: unheard only is on and names the new sounds`);
    } finally { await b.zu(); }
  }
});
