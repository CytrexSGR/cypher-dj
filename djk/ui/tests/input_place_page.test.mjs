// The page part of an audio input on a place (spec 2026-12-23, plan slice 1): the pure model of the body and of the device choice, and the DJ page in
// headless Chrome against the page mock: the INPUT key, the head, the meter in front of the strip, "not connected", the pick that writes the place.
// The signal is a mock (/pegel and /zustand/ein are sent by the test). Screenshots: set INPUT_SHOTS to a folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { starteSeite, bis, sei } from '../check/page_mock.mjs';
import { momentSkript } from '../check/page_moments.mjs';
import { inputStand, inputChoices } from '../public/input_view.js';
import { pultContainerPfad } from '../public/pult.js';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const bilder = process.env.INPUT_SHOTS ?? null;

test('inputStand: device, pair and link state of an input place; null for any other place', () => {
  const plaetze = [{ typ: 'track' }, { typ: 'input', device: 'Turntable 1' }, { typ: 'input', device: 'Gone' }];
  const inputs = [{ platz: 2, device: 'Turntable 1', pair: 2 }, { platz: 3, device: 'Gone', pair: null }];
  assert.equal(inputStand(plaetze, inputs, 0, 1), null);
  assert.equal(inputStand(null, inputs, 0, 2), null);
  assert.deepEqual(inputStand(plaetze, inputs, 0b10, 2), { device: 'Turntable 1', pair: 2, linked: true });
  assert.deepEqual(inputStand(plaetze, inputs, 0b01, 2), { device: 'Turntable 1', pair: 2, linked: false });
  assert.deepEqual(inputStand(plaetze, inputs, null, 2), { device: 'Turntable 1', pair: 2, linked: null }, 'no report of the core yet');
  assert.deepEqual(inputStand(plaetze, inputs, 0b11, 3), { device: 'Gone', pair: null, linked: false }, 'no such device is set up');
});

test('inputChoices: only the devices assigned to a capture pair', () => {
  const geraete = { eingaenge: [{ k: 1, name: 'Turntable 1', audio: {}, da: true, verbunden: true }, { k: 2, name: 'Input 2', audio: null }, { k: 3, name: 'Electribe', audio: {}, da: false }] };
  assert.deepEqual(inputChoices(geraete), [{ device: 'Turntable 1', pair: 1, linked: true }, { device: 'Electribe', pair: 3, linked: false }]);
  assert.deepEqual(inputChoices(null), []);
});

// On top of the fixed moment M8: place D holds an input, the device list knows two devices, the writes of a place are recorded.
const OVERRIDE = `(() => {
  const f = window.fetch.bind(window);
  const json = (j) => new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } });
  window.__posts = [];
  window.__inputs = [{ platz: 4, device: 'Turntable 1', pair: 1 }];
  window.fetch = async (u, o = {}) => {
    const w = String(u).replace(location.origin, ''), m = (o.method || 'GET').toUpperCase();
    if (m === 'GET' && w === '/lage') {
      const j = await (await f(u, o)).json();
      for (const x of window.__inputs) { j.plaetze[x.platz - 1] = { typ: 'input', device: x.device }; j.container[x.platz - 1] = { art: 'input' }; }
      return json({ ...j, inputs: window.__inputs });
    }
    if (m === 'GET' && w === '/geraete') return json({ eingaenge: [{ k: 1, name: 'Turntable 1', audio: {}, da: true, verbunden: true }, { k: 2, name: 'Electribe', audio: {}, da: true, verbunden: false }] });
    if (m === 'POST' && w === '/plaetze') { window.__posts.push(JSON.parse(o.body)); return json({ ok: true }); }
    return f(u, o);
  };
})();`;

async function mitSeite(f, { breite = 2560, hoehe = 1440 } = {}) {
  const s = await starteSeite({ breite, hoehe });
  try {
    await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: momentSkript('M8') });
    await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: OVERRIDE });
    await s.b.oeffne(s.url);
    assert.equal(await bis(s, `!!document.querySelector('.inputplatz[data-input="4"]:not([hidden])')`, (v) => v === true, 20000), true, 'the input place shows');
    await f(s);
  } finally { await s.stoppe(); }
}
const D = '.inputplatz[data-input="4"]';
const kopf = (p) => `.platzkopf[data-platz-kopf="${p}"]`;
const ereignis = (s, a, f) => s.w(`window.__ereignis(${JSON.stringify(a)}, ${JSON.stringify(f)})`);
const balken = (s) => s.w(`parseFloat(document.querySelector('${D} .in-meter > i').style.width || '0')`);

test('the input place: head, device name, level in front of the strip, "not connected"', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(async (s) => {
    await sei(s, `document.querySelector('${kopf(4)} [data-platz-text]').textContent`, 'INPUT D · Turntable 1', 'head');
    await sei(s, `document.querySelector('${kopf(4)} [data-platz-typ="input"]').classList.contains('an')`, true, 'the INPUT key is the active one');
    await sei(s, `document.querySelector('${D} .in-name').textContent`, 'Turntable 1', 'name');
    await ereignis(s, '/zustand/ein', { verbunden: 1 });
    await sei(s, `[document.querySelector('${D} .in-status').hidden, document.querySelector('${D} .in-meter').dataset.kanal]`, [true, 'ein/1'], 'linked, no notice');
    await ereignis(s, '/pegel', { kanal: 'ein/1', spitze_db: -6 });
    assert.ok(await bis(s, `parseFloat(document.querySelector('${D} .in-meter > i').style.width || '0')`, (v) => v > 50), 'the level of the pair is drawn');
    const [, , , stripD] = pultContainerPfad;
    assert.ok(await s.w(`document.querySelector('.zug[data-kanalzug="${stripD}"]').getBoundingClientRect().width > 0`), 'the strip of the place is there');
    if (bilder) await s.b.bild(path.join(bilder, `input-place-${await s.w('innerWidth')}.png`));
    await ereignis(s, '/zustand/ein', { verbunden: 0 });
    await sei(s, `[document.querySelector('${D} .in-status').hidden, document.querySelector('${D} .in-status').textContent]`, [false, 'not connected'], 'unplugged');
    assert.ok(await balken(s) >= 0);
  });
});

test('the INPUT key opens the devices by name; a pick writes the place with that device', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(async (s) => {
    await ereignis(s, '/zustand/ein', { verbunden: 1 });
    await s.b.klick(`${kopf(4)} [data-platz-typ="input"]`);
    await sei(s, `[...document.querySelectorAll('.in-wahl button')].map((b) => [b.textContent, b.getAttribute('aria-current')])`,
      [['Turntable 1', 'true'], ['Electribe (not connected)', null], ['New device …', null]], 'the choice');
    if (bilder) await s.b.bild(path.join(bilder, `input-choice-${await s.w('innerWidth')}.png`));
    await s.b.klick('.in-wahl [data-input-device="Electribe"]');
    await sei(s, `window.__posts`, [{ platz: 4, typ: 'input', device: 'Electribe', pair: 2 }], 'the write');
    await sei(s, `!!document.querySelector('.in-wahl')`, false, 'closed after the pick');
    // a place with an open strip offers no INPUT: the input would be heard at once
    await sei(s, `document.querySelector('${kopf(2)} [data-platz-typ="input"]').disabled`, true, 'an open strip');
  });
});

test('1920 and 1366: the place and its head stay inside their box', { skip: !CHROME && 'no Chrome' }, async () => {
  for (const [breite, hoehe] of [[1920, 1080], [1366, 768]]) {
    await mitSeite(async (s) => {
      await ereignis(s, '/zustand/ein', { verbunden: 1 });
      await ereignis(s, '/pegel', { kanal: 'ein/1', spitze_db: -12 });
      await bis(s, `parseFloat(document.querySelector('${D} .in-meter > i').style.width || '0')`, (v) => v > 0);
      const masse = await s.w(`(() => { const b = (q) => document.querySelector(q).getBoundingClientRect();
        const k = b('${D}'), m = b('${D} .in-meter'), n = b('${D} .in-name'), h = document.querySelector('${kopf(4)}'), w = h.querySelector('.platzwahl').getBoundingClientRect();
        return { meter: m.width > 0 && m.bottom <= k.bottom + 0.5 && m.right <= k.right + 0.5, name: n.height > 0 && n.bottom <= k.bottom, keys: w.right <= h.getBoundingClientRect().right + 0.5 }; })()`);
      assert.deepEqual(masse, { meter: true, name: true, keys: true }, `${breite}x${hoehe}`);
      if (bilder) await s.b.bild(path.join(bilder, `input-place-${breite}.png`));
    }, { breite, hoehe });
  }
});
