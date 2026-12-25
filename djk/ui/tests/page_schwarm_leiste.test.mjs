// The SWARM row of the Strudel deck in a real Chrome: it is there with two knobs and one line, a turned knob posts /schwarm/knopf and the line follows,
// the large view shows it with full size knobs, a window up to 1300 px high keeps the compact deck free of it. The page runs against the project stub
// (check/page_mock.mjs); a script answers /schwarm/knopf. Without google-chrome the test is skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { starteSeite, bis } from '../check/page_mock.mjs';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const VORHER = `(() => {
  const f = window.fetch.bind(window);
  window.__sent = [];
  let st = { an: false, startet: false, menge: 0, weite: 0.4, strom: null, platz: null, schlaege: null, frei: null, budget: null };
  window.fetch = (u, o = {}) => {
    if (String(u).replace(location.origin, '') !== '/schwarm/knopf') return f(u, o);
    if (o.method === 'POST') { const d = JSON.parse(o.body); window.__sent.push(d); st = { ...st, ...d, an: true, strom: 5, platz: 3, schlaege: 5, frei: 9, budget: 5 }; }
    return Promise.resolve(new Response(JSON.stringify(st), { status: 200, headers: { 'content-type': 'application/json' } }));
  };
})();`;
const ROW = `document.querySelector('#deck-c > .sw-leiste')`;
const height = (sel) => `${ROW}.querySelector('${sel}').getBoundingClientRect().height`;

async function page(t, width, high) {
  const s = await starteSeite({ breite: width, hoehe: high });
  t.after(() => s.stoppe());
  await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: VORHER });
  await s.b.oeffne(s.url);
  await bis(s, `!!${ROW}`);
  return s;
}

test('the row: two knobs, the state line, a turned knob posts and the line follows', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const s = await page(t, 2560, 1440);
  assert.deepEqual(await s.w(`[...${ROW}.querySelectorAll('.kl-name')].map((e) => e.textContent)`), ['MENGE', 'WEITE']);
  await bis(s, `${ROW}.querySelector('.sw-text').textContent === 'turn MENGE to start'`);
  assert.deepEqual(await s.w(`[...${ROW}.querySelectorAll('[data-lern-platz]')].map((e) => e.dataset.lernPlatz)`), ['modul/schwarm/menge', 'modul/schwarm/weite']);
  assert.equal(await s.w(`${ROW}.querySelector('.sw-kopf').textContent`), 'off');
  assert.ok(await s.w(`${ROW}.getBoundingClientRect().height`) <= 48, 'a flat row in the compact deck');
  assert.equal(await s.w(`(() => { const b = document.querySelector('#deck-c > .instanzen'); return b.scrollHeight - b.clientHeight; })()`), 0, 'the streams still fit');
  await s.w(`(() => { const k = ${ROW}.querySelector('.kl-knopf'); for (let i = 0; i < 30; i++) k.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })); })()`);
  await bis(s, `window.__sent.length > 0`);
  const sent = await s.w(`window.__sent.at(-1)`);
  assert.ok(sent.menge > 0 && sent.menge <= 1 && sent.weite === undefined, JSON.stringify(sent));
  await bis(s, `${ROW}.querySelector('.sw-kopf').textContent === 'playing · 5 hits'`);
  assert.equal(await s.w(`${ROW}.querySelector('.sw-text').textContent`), 'stream 5 · 9 free steps · never on the kick');
  await s.w(`document.querySelector('[data-strudel-gross]').click()`);
  await bis(s, `document.querySelector('#deck-c').classList.contains('gross')`);
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(await s.w(height('.kl-knopf')) >= 50, 'full size knobs in the large view');
  const [bottom, inner] = await s.w(`[${ROW}.getBoundingClientRect().bottom, innerHeight]`);
  assert.ok(bottom <= inner + 1, `the row ends at ${bottom} of ${inner}`);
});

test('a 1080 window: the compact deck keeps its room, the large view has the row', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const s = await page(t, 1920, 1080);
  assert.equal(await s.w(`${ROW}.getBoundingClientRect().height`), 0);
  await s.w(`document.querySelector('[data-strudel-gross]').click()`);
  await bis(s, `${ROW}.getBoundingClientRect().height > 0`);
});

test('the texts of the row name the reason why nothing sounds', async () => {
  const { swarmTexts } = await import('../public/schwarm_leiste.js');
  assert.deepEqual(swarmTexts({ an: false, hinweis: 'kein_freier_strom' }), ['off', 'no free stream: the swarm takes none of yours']);
  assert.deepEqual(swarmTexts({ an: true, hinweis: 'platz_zu', platz: 3 })[1], 'the swarm plays into nothing');
  assert.deepEqual(swarmTexts({ an: true, schlaege: 0, menge: 0, strom: 5, frei: 3 }), ['resting', 'goes off after 32 bars']);
  assert.equal(swarmTexts({ startet: true, an: false })[0], 'starting');
  assert.equal(swarmTexts({ an: false, steht: true, menge: 0.6 })[0], 'holding');
});
