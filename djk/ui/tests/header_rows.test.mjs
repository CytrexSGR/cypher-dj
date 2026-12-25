// The header of the page in a real headless Chrome (page mock, no core): no key moves while the mix is recorded, stopped and offered as a project. At 1920 the header
// has two rows; the recording key used to grow with its text and TO PROJECT came in beside it, which pushed whole groups into the other row, STOP CYPHER with them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { starteSeite, bis } from '../check/page_mock.mjs';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const SHOTS = process.env.HEADER_SHOTS ?? null;
// the recorder of the page server, answered in the page: start, stop, and a set of more than an hour in between
const RECORDER = `(() => { const real = window.fetch; let on = false; window.askedStand = 0; const file = '/home/me/cypherdj/recordings/2026-12-23_14-38-15.wav';
  const answer = (j) => Promise.resolve(new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } }));
  window.fetch = (u, o) => { const p = new URL(u, location.href).pathname;
    if (p === '/mitschnitt/stand') return window.askedStand++, answer(on ? { laeuft: true, sekunden: 3753, datei: file } : { laeuft: false });
    if (p === '/mitschnitt/start') { on = true; return answer({ ok: true, datei: file }); }
    if (p === '/mitschnitt/stopp') { on = false; return answer({ ok: true, datei: file, sekunden: 3753 }); }
    return real(u, o); }; return true; })()`;
// where every key stands; the height of the header only where a row has room for the offer (below about 1700 px it takes a row of its own, which moves no key)
const PLACES = `(() => { const r = (e) => { const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width)]; };
  const out = innerWidth < 1700 ? {} : { header: Math.round(document.getElementById('kopf').getBoundingClientRect().height) };
  for (const e of document.querySelectorAll('#kopf :is(button, a.tb, .uhr, .marke, .punkt)')) if (e.getClientRects().length && e.id !== 'mitschnitt-projekt-knopf') out[e.id || e.textContent.trim().slice(0, 24)] = r(e);
  return out; })()`;

// The SCENES keys as with SEQ decks on the desk (the mock has none) and the counters of a studio that has run since yesterday: bar 42217. In the one row of
// a wide screen the box is padded to the 321 px it has with four SEQ scene rows; what is left goes to the event line.
const SCENES = `(() => { const s = document.getElementById('seq-szenen'); s.hidden = false; const line = document.getElementById('ansage');
  if (innerWidth >= 2100) { const w = document.createElement('span'); w.style.cssText = 'display:inline-block;height:28px;width:' + (315 - s.getBoundingClientRect().width) + 'px'; s.append(w); }
  document.getElementById('takt').textContent = '42217'; document.getElementById('phrase').textContent = '5278';
  return Math.round(line.getBoundingClientRect().width); })()`;
for (const [breite, hoehe] of [[2560, 1390], [1920, 1080]]) {
  test(`header at ${breite}: RESTORE WINDOWS comes and goes without moving a key or growing the header`, { skip: !CHROME && 'no Chrome', timeout: 120000 }, async () => {
    const s = await starteSeite({ breite, hoehe });
    try {
      await s.b.oeffne(s.url);
      await s.w('document.fonts.ready.then(() => true)');
      assert.ok(await bis(s, `!!document.querySelector('#seq-szenen')`));
      const room = await s.w(SCENES);
      if (breite >= 2100) assert.ok(room >= 66 && room <= 126, `the row is full: ${room} px for the event line`);
      const idle = await s.w(PLACES);
      await s.w(`localStorage.setItem('djk-windows', '["E"]'), true`);   // a remembered window that is not open
      assert.equal(await bis(s, `document.querySelector('#fenster-zurueck').getClientRects().length`, (v) => v > 0), 1, 'the key shows');
      const with_ = await s.w(PLACES);
      delete with_['fenster-zurueck'];
      assert.deepEqual(with_, idle);
      // an event of the core in the line of the header moves nothing; in the one row of a wide screen it takes more lines of the little width it has
      const line = await s.w(`(() => { const a = document.getElementById('ansage'); a.textContent = 'Bar 1132: EMERGENCY LOOP playing'; return getComputedStyle(a).webkitLineClamp; })()`);
      assert.equal(line, breite >= 2100 ? '3' : 'none');
      assert.deepEqual(await s.w(PLACES).then((p) => (delete p['fenster-zurueck'], p)), idle, 'the message moves nothing either');
    } finally { await s.stoppe(); }
  });
}

for (const [breite, hoehe] of [[1920, 1080], [2560, 1440], [1600, 900]]) {
  test(`header at ${breite}: recording, stopping and the project offer move no key`, { skip: !CHROME && 'no Chrome', timeout: 120000 }, async () => {
    const s = await starteSeite({ breite, hoehe });
    const shot = async (name) => { if (SHOTS) await s.b.bild(`${SHOTS}/header-${breite}-${name}.png`); };
    try {
      await s.b.oeffne(s.url);
      await s.w(RECORDER);
      assert.ok(await bis(s, 'window.askedStand'), 'the key is bound: it asks for the state of the recorder (at once, then every fifth second)');
      await s.w('document.fonts.ready.then(() => true)');
      const idle = await s.w(PLACES);
      assert.equal(await s.w(`document.querySelector('#fenster-zurueck').getClientRects().length`), 0, 'no RESTORE WINDOWS while no window is missing');
      await shot('idle');
      await s.b.klick('#mitschnitt-knopf');
      assert.equal(await bis(s, `document.querySelector('#mitschnitt-knopf').textContent`, (v) => v === '● 1:02:33'), '● 1:02:33');
      assert.ok(await s.w(`(() => { const k = document.querySelector('#mitschnitt-knopf'); return k.scrollWidth <= k.clientWidth; })()`), 'an hour of recording still fits on the key');
      assert.deepEqual(await s.w(PLACES), idle, 'while recording');
      await shot('recording');
      await s.b.klick('#mitschnitt-knopf');
      assert.equal(await bis(s, `document.querySelector('#mitschnitt-projekt-knopf').getClientRects().length`, (v) => v > 0), 1, 'TO PROJECT is offered');
      assert.equal(await s.w(`document.querySelector('#mitschnitt-knopf').textContent`), 'SAVED');
      assert.deepEqual(await s.w(PLACES), idle, 'after the stop');
      const line = await bis(s, `document.querySelector('#meldung').textContent`, (v) => v.includes('Saved:'));
      assert.match(line, /Saved: 2026-12-23_14-38-15\.wav/, 'the message line names the file');
      await shot('saved');
    } finally { await s.stoppe(); }
  });
}

test('header at 2560: five-digit counters, RESTORE WINDOWS and TO PROJECT at once stay in one row', { skip: !CHROME && 'no Chrome', timeout: 120000 }, async () => {
  const s = await starteSeite({ breite: 2560, hoehe: 1390 });
  try {
    await s.b.oeffne(s.url);
    await s.w(RECORDER);
    await s.w('document.fonts.ready.then(() => true)');
    const height = () => s.w(`Math.round(document.getElementById('kopf').getBoundingClientRect().height)`);
    await bis(s, `!!document.querySelector('#seq-szenen')`);
    await s.w(SCENES);
    const idle = await height();
    await s.w(`localStorage.setItem('djk-windows', '["E"]'), true`);
    assert.equal(await bis(s, `document.querySelector('#fenster-zurueck').getClientRects().length`, (v) => v > 0), 1);
    await s.b.klick('#mitschnitt-knopf');
    await bis(s, `document.querySelector('#mitschnitt-knopf').textContent`, (v) => v === '● 1:02:33');
    await s.b.klick('#mitschnitt-knopf');
    assert.equal(await bis(s, `document.querySelector('#mitschnitt-projekt-knopf').getClientRects().length`, (v) => v > 0), 1);
    assert.equal(await height(), idle);
  } finally { await s.stoppe(); }
});
