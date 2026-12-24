// An external instrument on a place, on the page (spec 2026-12-23 3.1, 3.2; plan slices 3 and 4): RUN, the lead with - and +, ALIGN and its answer in words,
// the MIDI cable for an instrument set up without one, and the cable step of the setup dialog. DJ page in headless Chrome against the page mock; the studio's
// answers are a mock of this test. Screenshots: set INPUT_SHOTS to a folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { starteSeite, bis } from '../check/page_mock.mjs';
import { momentSkript } from '../check/page_moments.mjs';
import { instrumentText } from '../public/instrument_view.js';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const bilder = process.env.INPUT_SHOTS ?? null;

test('what the place says about its instrument', () => {
  const i = (x) => instrumentText({ run: 'stopped', lead_ms: 20.9, by: 'align', outdated: false, channel: 1, ...x });
  assert.deepEqual(i({}), { lead: '20.9 ms early', note: '' });
  assert.deepEqual(i({ lead_ms: null, by: null }), { lead: '– ms', note: 'Put a hit on step 1, stop the instrument, then press ALIGN once: the studio measures how early to send.' });
  assert.deepEqual(i({ outdated: true }), { lead: '20.9 ms early', note: 'Measured at another block size: press ALIGN again.' });
  assert.deepEqual(i({ run: 'waiting' }), { lead: '20.9 ms early', note: 'Starts on the next bar one.' });
});

// On top of the fixed moment M8: place D plays an instrument. window.__instrument is what /lage says about it (null: no MIDI cable yet).
const TESTED = 4;   // place D
const OVERRIDE = `(() => {
  const f = window.fetch.bind(window);
  const json = (j, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
  window.__posts = [];
  window.__align = { status: 200, j: { ok: true, samples: 1003, lead_ms: 20.9, how: 'start' } };
  window.__instrument = { run: 'stopped', channel: 10, lead_ms: null, by: null, outdated: false };
  window.__place = { typ: 'input', device: 'Electribe SX' };
  window.__geraete = [];
  window.fetch = async (u, o = {}) => {
    const w = String(u).replace(location.origin, ''), m = (o.method || 'GET').toUpperCase();
    if (m === 'GET' && w === '/lage') {
      const j = await (await f(u, o)).json();
      const d = ${TESTED} - 1;
      j.plaetze[d] = window.__place ?? { typ: 'leer' };
      if (window.__place) j.container[d] = { art: 'input' };
      return json({ ...j, inputs: window.__place ? [{ platz: ${TESTED}, device: window.__place.device, pair: 2, kind: 'instrument', ...(window.__instrument ? { instrument: window.__instrument } : {}) }] : [] });
    }
    if (m === 'GET' && w === '/geraete') return json({ eingaenge: window.__geraete, quellen: { midi_out: [{ port: 'Midi-Bridge:Traktor Kontrol S8 MIDI 1 (playback)' }, { port: 'Midi-Bridge:UM-ONE MIDI 1 (playback)' }] } });
    if (m === 'POST' && w.startsWith('/instrument/')) {
      const body = JSON.parse(o.body);
      window.__posts.push([w.slice(12), body]);
      if (w === '/instrument/run') { window.__instrument = { ...window.__instrument, run: body.an ? 'waiting' : 'stopped' }; return json({ ok: true }); }
      if (w === '/instrument/lead') { window.__instrument = { ...window.__instrument, lead_ms: body.ms, by: 'hand' }; return json({ ok: true }); }
      if (window.__align.status === 200) window.__instrument = { ...window.__instrument, lead_ms: window.__align.j.lead_ms, by: 'align' };
      return json(window.__align.j, window.__align.status);
    }
    if (m === 'POST' && w === '/geraete/midi_out') { window.__posts.push(['cable', JSON.parse(o.body)]); window.__instrument = { run: 'stopped', channel: 1, lead_ms: null, by: null, outdated: false }; return json({ ok: true }); }
    if (m === 'POST' && w === '/geraete/lauschen') {
      const i = (n, max_db) => ({ id: 's8#' + n, label: 'Traktor Kontrol S8 · channels '+ (2 * n - 1) + ' + ' + 2 * n, s8: true, now_db: max_db, max_db });
      return json({ ok: true, inputs: [i(1, -94), i(2, -12)], devices: [], slots: 4, names: { instrument: 'Synth', turntable: 'Turntable', mic: 'Microphone', guitar: 'Guitar', line: 'Line' },
        cables: [{ to: 'Midi-Bridge:UM-ONE MIDI 1 (playback)', label: 'UM-ONE MIDI 1', in_use: false, preset: false }, { to: 'Midi-Bridge:Traktor Kontrol S8 MIDI 1 (playback)', label: 'Traktor Kontrol S8 MIDI 1', in_use: false, preset: true }] });
    }
    if (m === 'POST' && w === '/geraete/neu') { window.__posts.push(['neu', JSON.parse(o.body)]); return json({ ok: true, device: JSON.parse(o.body).name, k: 1 }); }
    if (m === 'POST' && w === '/plaetze') return json({ ok: true });
    return f(u, o);
  };
})();`;

async function mitSeite(f, { breite = 2560, hoehe = 1440 } = {}) {
  const s = await starteSeite({ breite, hoehe });
  try {
    await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: momentSkript('M8') });
    await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: OVERRIDE });
    await s.b.oeffne(s.url);
    assert.equal(await bis(s, `!!document.querySelector('.inputplatz[data-input="4"]:not([hidden])')`, (v) => v === true, 20000), true, 'place D plays the input');
    await f(s);
  } finally { await s.stoppe(); }
}
const D = '.inputplatz[data-input="4"]';
const text = (s, sel) => s.w(`(document.querySelector('${D} ${sel}')?.textContent ?? '')`);
const shown = (s, sel) => s.w(`(() => { const e = document.querySelector('${D} ${sel}'); return !!e && e.offsetParent !== null; })()`);
const click = (s, sel) => s.w(`(() => { document.querySelector('${D} ${sel}').click(); return true; })()`);
const posts = (s) => s.w('JSON.stringify(window.__posts)').then(JSON.parse);
const shot = async (s, name) => { if (!bilder) return; fs.mkdirSync(bilder, { recursive: true }); const r = await s.b.sende('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(bilder, `${name}.png`), Buffer.from(r.data, 'base64')); };

test('RUN, the lead and ALIGN of an instrument on its place', { skip: !CHROME, timeout: 90000 }, async () => {
  await mitSeite(async (s) => {
    assert.equal(await bis(s, `document.querySelector('${D} .in-run')?.offsetParent !== null`, (v) => v === true), true);
    assert.equal(await text(s, '.in-lead-wert'), '– ms');
    assert.match(await text(s, '.in-instrument-note'), /press ALIGN once/);
    await click(s, '.in-run');
    assert.equal(await bis(s, `document.querySelector('${D} .in-run').getAttribute('aria-pressed')`, (v) => v === 'true'), 'true');
    assert.match(await text(s, '.in-instrument-note'), /next bar one/);
    await click(s, '.in-run');
    assert.equal(await bis(s, `document.querySelector('${D} .in-run').getAttribute('aria-pressed')`, (v) => v === 'false'), 'false');
    await click(s, '.in-align');
    assert.equal(await bis(s, `document.querySelector('${D} .in-lead-wert').textContent`, (v) => v === '20.9 ms early'), '20.9 ms early');
    await click(s, '.in-lead-plus');
    assert.equal(await bis(s, `document.querySelector('${D} .in-lead-wert').textContent`, (v) => v === '21.9 ms early'), '21.9 ms early');
    await click(s, '.in-lead-minus');
    assert.equal(await bis(s, `document.querySelector('${D} .in-lead-wert').textContent`, (v) => v === '20.9 ms early'), '20.9 ms early');
    assert.deepEqual(await posts(s), [['run', { platz: 4, an: true }], ['run', { platz: 4, an: false }], ['align', { platz: 4 }], ['lead', { platz: 4, ms: 21.9 }], ['lead', { platz: 4, ms: 20.9 }]]);
    await s.w(`(() => { window.__align = { status: 409, j: { fehler: 'input_silent', text: 'ALIGN heard nothing on this input.' } }; return true; })()`);
    await click(s, '.in-align');
    assert.equal(await bis(s, `document.querySelector('${D} .in-instrument-note').textContent`, (v) => v === 'ALIGN heard nothing on this input.'), 'ALIGN heard nothing on this input.');
    await shot(s, 'instrument-2560');
    // what the last press answered goes as soon as the run or the link of the device changes
    const redraw = (change) => s.w(`(async () => { const z = await import('/seite_zustand.js'), v = await import('/input_view.js'); ${change}; v.zeichneInputs(); return true; })()`);
    const note = () => text(s, '.in-instrument-note');
    await redraw(`z.zustand.einMaske = 0b10`);
    assert.doesNotMatch(await note(), /heard nothing/, 'the link changed');
    await click(s, '.in-align');
    assert.equal(await bis(s, `document.querySelector('${D} .in-instrument-note').textContent`, (v) => v === 'ALIGN heard nothing on this input.'), 'ALIGN heard nothing on this input.');
    await redraw(`z.zustand.inputs[0].instrument = { ...z.zustand.inputs[0].instrument, run: 'running' }`);
    assert.doesNotMatch(await note(), /heard nothing/, 'it runs now');
  });
});

test('an instrument set up without a cable asks for it on the place: one choice', { skip: !CHROME, timeout: 90000 }, async () => {
  await mitSeite(async (s) => {
    await s.w(`(async () => { window.__instrument = null; const z = await import('/seite_zustand.js'), v = await import('/input_view.js'); delete z.zustand.inputs[0].instrument; v.zeichneInputs(); return true; })()`);
    assert.equal(await bis(s, `document.querySelector('${D} .in-cable')?.options.length`, (v) => v === 3), 3, 'the two sockets and the prompt');
    assert.equal(await shown(s, '.in-run'), false, 'nothing to start without a cable');
    await shot(s, 'instrument-cable-1920');
    await s.w(`(() => { const c = document.querySelector('${D} .in-cable'); c.value = 'Midi-Bridge:Traktor Kontrol S8 MIDI 1 (playback)'; c.dispatchEvent(new Event('change')); return true; })()`);
    assert.equal(await bis(s, `document.querySelector('${D} .in-run')?.offsetParent !== null`, (v) => v === true), true);
    assert.deepEqual(await posts(s), [['cable', { k: 2, to: 'Midi-Bridge:Traktor Kontrol S8 MIDI 1 (playback)' }]]);
  }, { breite: 1920, hoehe: 1080 });
});

test('at 1366 wide the keys of an instrument stay inside its place', { skip: !CHROME, timeout: 90000 }, async () => {
  await mitSeite(async (s) => {
    assert.equal(await bis(s, `document.querySelector('${D} .in-run')?.offsetParent !== null`, (v) => v === true), true);
    const inside = `(() => { const b = document.querySelector('${D}').getBoundingClientRect(); return ['.in-run', '.in-align', '.in-lead-plus'].every((k) => {
      const r = document.querySelector('${D} ' + k).getBoundingClientRect(); return r.width > 0 && r.left >= b.left && r.right <= b.right; }); })()`;
    assert.equal(await s.w(inside), true);
    await shot(s, 'instrument-1366');
  }, { breite: 1366, hoehe: 768 });
});

test('setting an instrument up: the S8 cable and channel 1 are chosen already', { skip: !CHROME, timeout: 90000 }, async () => {
  await mitSeite(async (s) => {
    await s.w(`(async () => { const v = await import('/input_setup.js'); v.openInputSetup({ place: 'D', onDone: () => {} }); return true; })()`);
    const d = 'dialog.in-setup';
    assert.equal(await bis(s, `document.querySelectorAll('${d} .in-setup-input').length`, (v) => v === 2), 2);
    assert.equal(await s.w(`document.querySelector('${d} .in-setup-cable-step').offsetParent === null`), true, 'the cable is only asked for an instrument');
    await s.w(`(() => { document.querySelector('${d} [data-kind="instrument"]').click(); return true; })()`);
    assert.equal(await bis(s, `document.querySelector('${d} .in-setup-cables [aria-pressed="true"]')?.textContent`, (v) => v === 'Traktor Kontrol S8 MIDI 1'), 'Traktor Kontrol S8 MIDI 1');
    assert.equal(await s.w(`document.querySelector('${d} .in-setup-channel').value`), '1');
    await shot(s, 'setup-instrument-1920');
    await s.w(`(() => { document.querySelector('${d} .in-setup-save').click(); return true; })()`);
    assert.equal(await bis(s, `window.__posts.length`, (v) => v === 1), 1);
    assert.deepEqual((await posts(s))[0], ['neu', { input: 's8#2', kind: 'instrument', name: 'Synth', midi_to: 'Midi-Bridge:Traktor Kontrol S8 MIDI 1 (playback)', midi_channel: 1 }]);
  }, { breite: 1920, hoehe: 1080 });
});
