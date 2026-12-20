// The play-in bar of the drum rack in the large Strudel view, in a real Chrome (the DOM stand-in has no layout): the bar sits in the kit column between the pads and the knobs, shows REC, ODUB,
// UNDO PASS, QUANT LAST and the chips, asks GET /rack/aufnahme about once a second, a REC click posts {strom, aktion: 'start'} and the answer lights the key. At 1920, 2560 and 1366
// px wide the bar stays inside the column (no horizontal overflow, nothing wider than its container). The server answer is a stand in the page (fetch is replaced for /rack/aufnahme);
// the server side has its own tests (rack_recording.test.mjs). Without google-chrome the browser tests are skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { starteSeite, bis, warte } from '../check/page_mock.mjs';
import { starteRackAttrappe } from '../check/rack_mock.ts';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const MUSTER = 's("bd*4, ~ sd ~ sd, hh*8").bank("RolandTR909").gain(.9)';

// /rack/aufnahme is a small state machine in the page: start / stopp / einstellen change the stand, every request is recorded in window.__aufn
const vorher = `(() => {
  const f = window.fetch.bind(window);
  const json = (j, status = 200) => Promise.resolve(new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } }));
  const stand = { strom: 1, an: false, art: 'odub', raster: '1/16', vel: 'roh', takte: 1, start: 'sofort', ab_beat: null, einzaehl: null, pass: 0, offen: 0, schritte: 0, letzter_take: false, klick: false, fehler: null };
  window.__aufn = [];
  window.fetch = (u, o = {}) => {
    const w = String(u).replace(location.origin, '');
    if (w === '/graphen') return json({ graphen: [], geladen: { 'fx/3': 'plate_reverb', 'fx/4': 'tape_echo' } });
    if (/^\\/strudel\\?strom=1/.test(w)) return json({ text: ${JSON.stringify(MUSTER)}, von: 'cypher', zeit: Date.now() - 60000, bezeichnung: null, ziel: 'kit:techno', autonom: true,
      status: { nr: 4, ab_beat: 40592, fehler: null, taub: [], taub_muster: 4, taub_gruende: {}, noten: 'kit', zeit: Date.now() } });
    if (w.startsWith('/rack/aufnahme')) {
      const k = o.body ? JSON.parse(o.body) : null;
      window.__aufn.push({ methode: o.method ?? 'GET', pfad: w, koerper: k });
      if (k) {
        if (k.aktion === 'start') { stand.an = true; stand.pass = 1; if (k.art) stand.art = k.art; }
        if (k.aktion === 'stopp') stand.an = false;
        if (k.aktion === 'einstellen') for (const x of ['art', 'raster', 'vel', 'takte', 'start', 'klick']) if (k[x] !== undefined) stand[x] = k[x];
      }
      return json({ ok: true, ...stand });
    }
    return f(u, o);
  };
})();`;

async function seite(t, breite) {
  const attrappe = await starteRackAttrappe({ ziel: 'techno' });
  const s = await starteSeite({ breite, hoehe: 1080 });
  t.after(async () => { await s.stoppe(); await attrappe.stoppe(); });
  await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: attrappe.umleitung() });
  await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: vorher });   // the outer fetch: /rack/aufnahme is answered here, the rest goes on to the attrappe
  await s.b.oeffne(s.url);
  await bis(s, `!!document.querySelector('#deck-c .strom-reiter-tab[data-strom-reiter="1"]')`);
  await s.w(`document.querySelector('[data-strudel-gross]').click()`);
  await bis(s, `!!document.querySelector('#deck-c.gross .re-leiste')`);
  return s;
}
const fehler = (s) => s.b.konsole.filter((k) => k.typ === 'exception' || /is not defined|Cannot read|before initialization/.test(k.text ?? ''));

test('the play-in bar is part of the rack, asks the page server and REC posts and lights', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const s = await seite(t, 1920);
  const m = await s.w(`(() => {
    const r = document.querySelector('#deck-c.gross .rack'), l = r.querySelector('.re-leiste');
    const tasten = [...l.querySelectorAll('button.tb')].map((b) => b.textContent);
    return { tasten, vorKnoepfen: !!(r.querySelector('.rack-knoepfe').compareDocumentPosition(l) & Node.DOCUMENT_POSITION_PRECEDING), nachPads: !!(r.querySelector('.rack-mitte').compareDocumentPosition(l) & Node.DOCUMENT_POSITION_FOLLOWING), chips: l.querySelectorAll('.chip').length,
      raster: [...l.querySelectorAll('.chip[data-raster]')].map((c) => c.textContent) };
  })()`);
  assert.deepEqual(m.tasten, ['REC', 'ODUB', 'UNDO PASS', 'QUANT LAST']);
  assert.ok(m.vorKnoepfen && m.nachPads, 'the bar sits between the pads and the knobs of the pad, so the raster is in sight while playing in');
  assert.deepEqual(m.raster, ['1/4', '1/8', '1/8T', '1/16', '1/16T', '1/32']);
  const sicht = await s.w(`(() => { const c = document.querySelector('#deck-c.gross .re-leiste .chip[data-raster="1/16"]').getBoundingClientRect(); return { unten: c.bottom, hoch: window.innerHeight, breit: c.width }; })()`);
  assert.ok(sicht.breit > 0 && sicht.unten <= sicht.hoch, `the raster chips are on screen without scrolling (bottom ${sicht.unten} of ${sicht.hoch})`);
  await bis(s, `window.__aufn.some((x) => x.methode === 'GET' && x.pfad === '/rack/aufnahme?strom=1')`);
  await s.b.klick('#deck-c.gross .re-leiste .re-rec');
  await bis(s, `document.querySelector('#deck-c.gross .re-rec').classList.contains('an')`);
  assert.deepEqual(await s.w(`window.__aufn.filter((x) => x.methode === 'POST').map((x) => x.koerper)`), [{ strom: 1, aktion: 'start' }]);
  assert.equal(await s.w(`document.querySelector('#deck-c.gross .re-status').textContent`), 'PASS 1');
  await s.b.klick('#deck-c.gross .re-leiste .chip[data-raster="1/8T"]');
  await bis(s, `document.querySelector('#deck-c.gross .re-leiste .chip[data-raster="1/8T"]').classList.contains('an')`);
  await s.b.klick('#deck-c.gross .re-leiste .re-art');
  await bis(s, `document.querySelector('#deck-c.gross .re-art').textContent === 'REPL'`);
  await s.b.klick('#deck-c.gross .re-leiste .re-rec');
  await bis(s, `!document.querySelector('#deck-c.gross .re-rec').classList.contains('an')`);
  assert.deepEqual(fehler(s), []);
});

for (const breite of [2560, 1920, 1366]) {
  test(`the bar stays inside the column at ${breite} px (no horizontal overflow)`, { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
    const s = await seite(t, breite);
    await warte(300);
    const m = await s.w(`(() => {
      const l = document.querySelector('#deck-c.gross .re-leiste'), r = l.parentElement, b = l.getBoundingClientRect(), rb = r.getBoundingClientRect();
      const breiter = [...l.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > b.right + 1).map((e) => e.className);
      return { links: b.left >= rb.left - 1, rechts: b.right <= rb.right + 1, breiter, seite: document.documentElement.scrollWidth <= window.innerWidth, sichtbar: b.height > 20 && b.width > 100 };
    })()`);
    assert.ok(m.sichtbar, 'the bar is drawn');
    assert.ok(m.links && m.rechts, 'inside the rack');
    assert.deepEqual(m.breiter, [], 'no element of the bar sticks out');
    assert.ok(m.seite, 'no horizontal page scroll');
    assert.deepEqual(fehler(s), []);
  });
}
