// The row of the visible plan on the DJ view (real page server, headless Chrome, no core, no sound): without a plan the header is as before; with one
// it shows the next step, START, NOT and the LEARN button, at 2560, 1920 and 1366 wide; a used up plan leaves no row. FAHRPLAN_SHOTS=<folder> keeps a picture per width.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { starteBrowser } from '../check/cdp.mjs';

belegeTestInstanz();
const CHROME = fs.existsSync('/usr/bin/google-chrome');
const SHOTS = process.env.FAHRPLAN_SHOTS;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// keeps the first-start wizard away
const SPY = `(() => { const f = window.fetch.bind(window);
  window.fetch = async (u, o) => (/erststart/i.test(String(u)) && (!o || !o.method || o.method === 'GET')
    ? new Response('{"zeigen":false}', { headers: { 'content-type': 'application/json' } }) : f(u, o)); })()`;
const fahrten = (nach) => [{ ziel: 'deck/1/filter', ab_takt: 1, takte: 2, nach }];
const step = (akt, energie, text, more = {}) => ({ akt, energie, takte: 16, text, fahrten: fahrten(0.5), ...more });
const PLAN = [
  step('opening', 2, 'Open the hats and let the kick carry it on its own', { statt: { text: 'Ride the filter down instead, hats stay closed', fahrten: fahrten(-0.5) } }),
  step('opening', 1, 'Bring the rumble bass under the kick and leave it there'),
  step('peak', 5, 'Full drums and the acid line, filter open'),
  step('peak', 4, 'Take the clap out for a long breath'),
];
const ROW = `(() => { const r = document.getElementById('fahrplan'), n = document.getElementById('fpl-not'), b = n.getBoundingClientRect(), k = document.getElementById('kopf');
  const row = r.getBoundingClientRect(), track = r.querySelector('.fpl-bahn').getBoundingClientRect(), mid = r.querySelector('.fpl-mitte').getBoundingClientRect();
  return { hidden: r.hidden, height: row.height, header: k.getBoundingClientRect().height, not: { left: b.left, right: b.right, w: b.width, h: b.height },
    text: r.innerText.replace(/\\s+/g, ' '), learn: !!r.querySelector('[data-lern-platz="modul/cypher/not"] button'),
    track: { w: track.width, h: track.height, mid: mid.width },
    outside: [...r.querySelectorAll('.fpl-schritt, .fpl-zeile, button')].map((e) => e.getBoundingClientRect()).filter((c) => c.width > 0 && (c.top < row.top - 1 || c.bottom > row.bottom + 1)).length,
    over: r.scrollWidth - r.clientWidth, page: document.documentElement.scrollWidth - window.innerWidth }; })()`;

test('the plan row: not there without a plan, then the next step with START, NOT and LEARN, readable at three widths, gone when used up', { skip: !CHROME && 'no Chrome', timeout: 120000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fahrplan-page-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = await echterServer(t, 'fppage', 36);
  s.o.opt.preparedDir = path.join(dir, 'tracks');
  s.o.opt.fahrplanDatei = path.join(dir, 'fahrplan.json');
  const bar = (n) => { s.o.kern.uhr = { beat: (n - 1) * 4, bpm: 140, mono_ns: 0 }; };
  bar(5);
  s.o.warteQuittung = async () => ({ status: 1, grund: '' });
  const lay = (eintraege) => s.post('/fahrplan', { aktion: 'dazu', eintraege }, { 'x-djk-quelle': 'cypher' });
  const b = await starteBrowser({ breite: 1920, hoehe: 1080 });
  try {
    await b.sende('Page.addScriptToEvaluateOnNewDocument', { source: SPY });
    await b.oeffne(`${s.url}/index.html`, 60000);
    const until = async (expression, what) => { for (let i = 0; i < 200; i++) { if (await b.werte(expression)) return; await wait(50); } assert.fail(`never: ${what}`); };
    await wait(1500);
    const before = await b.werte(ROW);
    assert.equal(before.hidden, true, 'no plan, no row');
    assert.equal((await lay(PLAN)).code, 200);
    await until(`!document.getElementById('fahrplan').hidden`, 'the row appears with the plan');
    const ready = await b.werte(ROW);
    assert.match(ready.text, /ready:/i);
    assert.match(ready.text, /Open the hats/i);
    assert.ok(ready.learn, 'the LEARN button of NOT is in the row');
    const widths = async (name) => {
      for (const [w, h] of [[2560, 1440], [1920, 1080], [1366, 768]]) {
        await b.sende('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
        await wait(400);
        const m = await b.werte(ROW);
        assert.ok(m.not.w > 40 && m.not.h > 25 && m.not.left >= 0 && m.not.right <= w, `NOT is on screen at ${w}: ${JSON.stringify(m.not)}`);
        assert.ok(m.over <= 1 && m.page <= 1, `nothing sticks out at ${w}: row ${m.over}, page ${m.page}`);
        assert.ok(m.height <= 70, `the row stays low at ${w}: ${m.height}`);
        assert.equal(m.outside, 0, `every block and key stays inside the row at ${w}`);
        assert.ok(m.track.h <= 6 && m.track.w >= m.track.mid - 1, `the progress line is a line under the sentence at ${w}: ${JSON.stringify(m.track)}`);
        if (SHOTS) await b.bild(path.resolve(SHOTS, `${name}-${w}.png`));
        t.diagnostic(`${name} ${w}: header ${m.header}, row ${m.height}`);
      }
      await b.sende('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
      await wait(400);
    };
    await widths('ready');
    await b.klick('#fpl-start');
    await until(`/in \\d+ bars?:/i.test(document.getElementById('fpl-wann').textContent)`, 'START counts down');
    assert.equal(await b.werte(`document.getElementById('fpl-start').hidden && document.getElementById('fpl-leer').hidden`), true);
    await widths('running');
    await b.klick('#fpl-not');
    assert.notEqual(await b.werte(`document.activeElement?.id`), 'fpl-not', 'Space or Enter afterwards must not press NOT again');
    await until(`/Ride the filter down/.test(document.getElementById('fpl-satz').textContent)`, 'NOT puts the spare in');
    if (SHOTS) await b.bild(path.resolve(SHOTS, 'after-not-1920.png'));
    assert.equal((await s.post('/fahrplan', { aktion: 'halt' })).code, 200);
    await until(`/held:/i.test(document.getElementById('fpl-wann').textContent)`, 'held is said');
    if (SHOTS) await b.bild(path.resolve(SHOTS, 'held-1920.png'));
    await b.klick('#fpl-leer');
    await until(`document.getElementById('fahrplan').hidden`, 'CLEAR takes the row away');
    assert.equal((await b.werte(ROW)).header, before.header, 'the header is as before');
    if (SHOTS) await b.bild(path.resolve(SHOTS, 'no-plan-1920.png'));
    // The last step: the row stays while it runs and a phrase or four after it ("nothing planned"), so nothing jumps under his hand; then the plan
    // is over and the row is gone (a standing clock would hold it only after 3 s).
    await lay([step('closing', 2, 'Let the kick walk out on its own', { takte: 8 })]);
    assert.equal((await s.post('/fahrplan', { aktion: 'los' })).code, 200);
    bar(7);
    await until(`fetch('/fahrplan').then((r) => r.json()).then((p) => p.voraus[0]?.stand === 'scharf')`, 'the last step is armed');
    bar(9);
    await until(`/nothing planned/i.test(document.getElementById('fpl-satz').textContent) && !document.getElementById('fahrplan').hidden`, 'the row stays while the last step runs');
    bar(17);
    await until(`fetch('/fahrplan').then((r) => r.json()).then((p) => !p.laeuft)`, 'the last step is over');
    await wait(300);
    assert.equal((await b.werte(ROW)).hidden, false, 'the row does not pop out and in while the set runs');
    bar(49);
    await until(`document.getElementById('fahrplan').hidden`, 'the row goes when the plan is over');
    assert.equal(await b.werte(`fetch('/fahrplan').then((r) => r.json()).then((p) => p.zustand)`), 'bereit');
    assert.equal((await b.werte(ROW)).header, before.header);
    assert.deepEqual(b.konsole.filter((z) => z.typ === 'exception' && /fahrplan/.test(z.text)), []);
  } finally { await b.zu(); }
});
