// The setup dialog of an audio input (plan slice 2): the pure parts (which input moves, what a switch in the wrong position looks like) and the DJ page in
// headless Chrome against the page mock: INPUT, New device, pick the kind, see where it arrives, save, the place plays it. The levels are a mock (the test
// answers /geraete/lauschen itself; the last test with what the devices area answers for a mock of the full studio). Screenshots: set INPUT_SHOTS to a folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { starteSeite, bis, sei } from '../check/page_mock.mjs';
import { momentSkript } from '../check/page_moments.mjs';
import { movingInput, signalHint } from '../public/input_setup.js';
import { Router } from '../http/router.ts';
import { geraeteBereich } from '../areas/devices/area.ts';
import { GeraeteSpeicher, standard } from '../areas/devices/store.ts';
import { setUpDevice } from '../areas/devices/setup.ts';
import { setzeMidiOut } from '../areas/devices/change.ts';
import { AUDIO, MASTER_SINK, S8_NODE, STUDIO } from './helpers/studio_devices.mjs';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const bilder = process.env.INPUT_SHOTS ?? null;

const E = (id, max_db, now_db = max_db) => ({ id, max_db, now_db });
test('the input that moves is picked, and kept while another is not clearly louder', () => {
  assert.equal(movingInput([E('a', -95), E('b', -92)], null), null, 'only the noise of the converters');
  assert.equal(movingInput([E('a', -95), E('b', -12), E('c', -30)], null), 'b');
  assert.equal(movingInput([E('a', -10), E('b', -12)], 'b'), 'b', 'a little louder does not move the pick');
  assert.equal(movingInput([E('a', -10), E('b', -40)], 'b'), 'a');
  assert.equal(movingInput([E('b', -95)], 'gone'), null);
  // a room microphone or a headset is never picked by itself, however loud the room is
  const room = { ...E('mic', -5), auto: false };
  assert.equal(movingInput([room, { ...E('a', -30), auto: true }], null), 'a');
  assert.equal(movingInput([room, { ...E('a', -95), auto: true }], null), null);
});

test('a phono or line switch in the wrong position is named', () => {
  const h = (kind, max_db, s8 = true) => signalHint({ kind, s8, max_db })?.text ?? null;
  assert.equal(h('turntable', -45), 'Very quiet: check the PH switch on the back of the S8.');
  assert.equal(h('turntable', -10), null);
  assert.equal(h('turntable', 0), 'Distorting: set the switch on the back of the S8 to LN.');
  assert.equal(h('instrument', -0.2), 'Distorting: set the switch on the back of the S8 to LN.');
  assert.equal(h('instrument', -45), null, 'a quiet synth is no switch');
  assert.equal(h('line', -6), null);
  assert.equal(h('mic', 0), 'Distorting: turn the microphone down.');
  assert.equal(h('turntable', 0, false), 'Distorting: turn it down.', 'another card: no switch to name');
  assert.equal(h('turntable', -45, false), 'Very quiet: a turntable needs a phono input.');
  assert.equal(h(null, -45), null, 'no kind yet: only clipping is certain');
  assert.equal(signalHint({ kind: 'instrument', s8: true, max_db: -90 }).text, 'Nothing yet: make a sound on the device. Also light the TRAKTOR button of its channel on the S8.');
  assert.equal(signalHint({ kind: 'instrument', s8: true, max_db: -90 }).warn, false);
  assert.equal(signalHint({ kind: 'turntable', s8: true, max_db: 0 }).warn, true);
});

// On top of the fixed moment M8: place D is empty, the server offers three free inputs, the second one moves.
const TESTED = 4;   // place D
const OVERRIDE = `(() => {
  const f = window.fetch.bind(window);
  const json = (j, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
  window.__posts = [];
  window.__lauschen = 0;
  window.__geraete = [];
  window.__level = -12;
  window.__slots = 4;
  window.fetch = async (u, o = {}) => {
    const w = String(u).replace(location.origin, ''), m = (o.method || 'GET').toUpperCase();
    if (m === 'GET' && w === '/lage') {
      const j = await (await f(u, o)).json();
      const d = ${TESTED} - 1;   // place D
      j.plaetze[d] = window.__platz4 ?? { typ: 'leer' };
      if (window.__platz4) j.container[d] = { art: 'input' };
      return json({ ...j, inputs: window.__platz4 ? [{ platz: 4, device: window.__platz4.device, pair: 1, kind: 'turntable', unaligned: true }] : [] });
    }
    if (m === 'GET' && w === '/geraete') return json({ eingaenge: window.__geraete });
    if (m === 'POST' && w === '/geraete/lauschen') {
      window.__lauschen++;
      const i = (n, max_db) => ({ id: 's8#' + n, label: 'S8 input ' + String.fromCharCode(64 + n), pair: 'channels '+ (2 * n - 1) + ' + ' + 2 * n, s8: true, now_db: max_db, max_db });
      return json({ ok: true, inputs: window.__gone ? [] : [i(1, -94), i(2, window.__level), i(3, -93)], card_missing: !!window.__gone, master_s8: true,
        devices: window.__geraete.map((g) => ({ k: g.k, name: g.name })), slots: window.__slots,
        names: { instrument: 'Synth', turntable: 'Turntable', mic: 'Microphone', guitar: 'Guitar', line: 'Line' } });
    }
    if (m === 'POST' && w === '/geraete/neu') {
      const body = JSON.parse(o.body);
      window.__posts.push(['neu', body]);
      window.__geraete = [{ k: 1, name: body.name, audio: {}, da: true, verbunden: true }];
      return json({ ok: true, device: body.name, k: 1 });
    }
    if (m === 'POST' && w === '/geraete/eingang') { window.__posts.push(['forget', JSON.parse(o.body)]); window.__geraete = []; window.__slots = 4; return json({ ok: true }); }
    if (m === 'POST' && w === '/plaetze') { const body = JSON.parse(o.body); window.__posts.push(['platz', body]); window.__platz4 = { typ: body.typ, device: body.device }; return json({ ok: true }); }
    return f(u, o);
  };
})();`;

async function mitSeite(f, { breite = 2560, hoehe = 1440, script = null } = {}) {
  const s = await starteSeite({ breite, hoehe });
  try {
    await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: momentSkript('M8') });
    await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: OVERRIDE });
    if (script) await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: script });
    await s.b.oeffne(s.url);
    assert.equal(await bis(s, `!!document.querySelector('.platzleer[data-platz-leer="4"]:not([hidden])')`, (v) => v === true, 20000), true, 'place D is empty');
    await f(s);
  } finally { await s.stoppe(); }
}
const KOPF = '.platzkopf[data-platz-kopf="4"]';
const D = 'dialog.in-setup';
const text = (q) => `document.querySelector('${D} ${q}')?.textContent ?? null`;
async function oeffne(s) {
  // The page still lays itself out after the first /lage: a click at the old place of a key misses, so it is tried again until the choice stands.
  for (let i = 0; i < 5 && !(await s.w(`!!document.querySelector('.in-wahl')`)); i++) {
    // a narrow head shows only the active type; its ▾ key opens the others
    if (await s.w(`document.querySelector('${KOPF} [data-platz-typ="input"]').getBoundingClientRect().width === 0`)) await s.b.klick(`${KOPF} [data-platz-menu]`);
    await s.b.klick(`${KOPF} [data-platz-typ="input"]`);
    await bis(s, `!!document.querySelector('.in-wahl')`, (v) => v === true, 1000);
  }
  await sei(s, `!!document.querySelector('.in-wahl .in-wahl-neu')`, true, 'the choice offers a new device');
  await s.b.klick('.in-wahl .in-wahl-neu');
  await sei(s, `!!document.querySelector('${D}[open]')`, true, 'the dialog');
}

test('from empty to a sounding place in three choices: kind, the input that moves (picked already), save', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(async (s) => {
    await oeffne(s);
    await sei(s, `document.querySelectorAll('${D} .in-setup-input').length`, 3, 'every free input is listed');
    await sei(s, `document.querySelector('${D} .in-setup-input[aria-pressed="true"]')?.dataset.input`, 's8#2', 'the moving one is picked');
    await sei(s, `parseFloat(document.querySelector('${D} .in-setup-input[data-input="s8#2"] .meter > i').style.width) > 50`, true, 'its level runs');
    await sei(s, `document.querySelector('${D} .in-setup-save').disabled`, true, 'no kind yet');
    await s.b.klick(`${D} [data-kind="turntable"]`);
    await sei(s, `document.querySelector('${D} .in-setup-name').value`, 'Turntable', 'the name is there already');
    await sei(s, `document.querySelector('${D} .in-setup-save').disabled`, false, 'ready');
    await s.w('window.__level = -45');
    await sei(s, text('.in-setup-hint'), 'Very quiet: check the PH switch on the back of the S8.', 'the wrong switch is named');
    await s.w('window.__level = 0');
    await sei(s, text('.in-setup-hint'), 'Distorting: set the switch on the back of the S8 to LN.', 'and the other one');
    await s.w('window.__gone = true');
    await sei(s, text('.in-setup-none'), 'No sound card input found. Is the S8 plugged in and switched on? If it is, start the studio again while nothing else plays on it.', 'the card is gone');
    await s.w('window.__gone = false');
    await sei(s, `document.querySelector('${D} .in-setup-input[aria-pressed="true"]')?.dataset.input`, 's8#2', 'back again');
    await sei(s, `[document.querySelector('${D} .in-setup-thru').hidden, document.querySelector('${D} .in-setup-thru').textContent.includes('TRAKTOR')]`, [false, true], 'heard twice on the S8');
    if (bilder) await s.b.bild(path.join(bilder, `setup-dialog-${await s.w('innerWidth')}.png`));
    await s.b.klick(`${D} .in-setup-save`);
    await sei(s, `window.__posts`, [['neu', { input: 's8#2', kind: 'turntable', name: 'Turntable' }], ['platz', { platz: 4, typ: 'input', device: 'Turntable', pair: 1 }]], 'set up and put on the place');
    await sei(s, `!!document.querySelector('${D}')`, false, 'the dialog is gone');
    await sei(s, `document.querySelector('${KOPF} [data-platz-text]').textContent`, 'INPUT D · Turntable', 'the place plays it');
    await sei(s, `document.querySelector('.inputplatz[data-input="4"] .in-note')?.hidden`, false, 'the page says that recordings are not time-corrected');
    await sei(s, `document.querySelector('.inputplatz[data-input="4"] .in-note')?.textContent`, 'Recorded loops of this input may sit a few milliseconds late.', 'in words of the consequence');
    const n = await s.w('window.__lauschen');
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(await s.w('window.__lauschen'), n, 'no dialog, no listening');
  });
});

test('all inputs taken: the dialog says so and forgets one on request; Escape closes it', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(async (s) => {
    await s.w(`window.__geraete = [{ k: 1, name: 'Old deck', audio: {}, da: true, verbunden: true }]; window.__slots = 0`);
    await oeffne(s);
    await s.b.klick(`${D} [data-kind="line"]`);
    await sei(s, text('.in-setup-full'), 'Every input of the studio carries a device: forget one to set this one up.', 'full');
    await sei(s, `document.querySelector('${D} .in-setup-save').disabled`, true, 'nothing to save to');
    await s.b.klick(`${D} [data-forget="1"]`);
    await sei(s, `window.__posts`, [['forget', { k: 1, profil: null }]], 'forgotten');
    await sei(s, `document.querySelector('${D} .in-setup-save').disabled`, false, 'room again');
    await s.b.sende('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sei(s, `!!document.querySelector('${D}')`, false, 'closed');
  });
});

// The answers the real devices area gives for the full studio of 2026-12-23 (helpers/studio_devices.mjs): the webcam and S8 input C move. No real device: the
// detection and the listener are doubles, the files lie in a temporary folder.
const MOVING = new Map([[AUDIO[0].knoten, [0, 1]], [S8_NODE, [4, 5]]]);
const QUIET = new Map();
async function studioAnswers({ erk = STUDIO, sink = MASTER_SINK, konfig = null, moving = MOVING } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-studio-dialog-'));
  const lauscher = { levels: (sources) => new Map(sources.map((s) => [s.node, Array.from({ length: s.channels }, (_, c) => {
    const db = moving.get(s.node)?.includes(c) ? -20 : -92;
    return { now_db: db, max_db: db };
  })])) };
  const router = new Router();
  if (konfig) new GeraeteSpeicher(path.join(dir, 'geraete.json')).schreibe(konfig);
  router.melde(geraeteBereich({ log: () => {}, quelle: () => 'andreas' },
    { konfigPfad: path.join(dir, 'geraete.json'), kantenPfad: path.join(dir, 'kanten'), erkenne: async () => erk, lauscher, masterSink: () => sink, echteGeraete: true }));
  const server = http.createServer(async (q, a) => { await router.finde(q.method, q.url).handler(q, a, new URL(q.url, 'http://x')); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const ask = async (others) => (await fetch(`http://127.0.0.1:${server.address().port}/geraete/lauschen`,
    { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify({ others }) })).json();
  try { return { folded: await ask(false), open: await ask(true) }; } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}
const studioScript = (answers) => `(() => {
  const f = window.fetch.bind(window);
  window.__answers = ${JSON.stringify(answers)};
  window.__asked = [];
  window.__known = [];
  window.__levels = {};   // by input id, over what the area answered
  window.__taken = [];    // ids of inputs that carry a device meanwhile
  window.__posts = [];
  window.fetch = async (u, o = {}) => {
    const w = String(u).replace(location.origin, '');
    if (w === '/geraete/neu') { window.__posts.push(JSON.parse(o.body)); return new Response('{"fehler":"not in this test"}', { status: 409 }); }
    if (w !== '/geraete/lauschen') return f(u, o);
    const others = JSON.parse(o.body).others === true;
    window.__asked.push(others);
    const j = window.__answers[others ? 'open' : 'folded'];
    const inputs = j.inputs.filter((i) => !window.__taken.includes(i.id))
      .map((i) => (i.id in window.__levels ? { ...i, now_db: window.__levels[i.id], max_db: window.__levels[i.id] } : i));
    return new Response(JSON.stringify({ ...j, inputs, devices: window.__known }), { headers: { 'content-type': 'application/json' } });
  };
})();`;
// every visible part of the dialog: inside the window and nothing to scroll
const FITS = `(() => { const d = document.querySelector('${D}'), r = d.getBoundingClientRect(), b = d.querySelector('.in-setup-save').getBoundingClientRect();
  return { inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, roll: [d.scrollHeight - d.clientHeight, d.scrollWidth - d.clientWidth],
    save: b.height > 0 && b.bottom <= r.bottom }; })()`;
const FITTING = { inside: true, roll: [0, 0], save: true };
const visible = (q, what) => `[...document.querySelectorAll('${D} ${q}')].filter((e) => e.getClientRects().length).map((e) => ${what})`;
const ROWS = visible('.in-setup-input', `[e.querySelector('.in-setup-label').textContent, e.querySelector('.in-setup-pair').textContent]`);
const CUT = visible(`.in-setup-input[data-input^="${S8_NODE}"] :is(.in-setup-label, .in-setup-pair)`, 'e.scrollWidth > e.clientWidth');
const CABLES = visible('[data-cable]', 'e.textContent');
const PICKED = `[document.querySelector('${D} .in-setup-input[aria-pressed="true"] .in-setup-label')?.textContent, document.querySelector('${D} [data-cable][aria-pressed="true"]')?.textContent]`;
const S8_ROWS = [['S8 input A', 'channels 1 + 2'], ['S8 input B', 'channels 3 + 4'], ['S8 input C', 'channels 5 + 6'], ['S8 input D', 'channels 7 + 8'],
  ['S8 mic (probably)', 'channels 9 + 10']];
const S8_DIN_LABEL = 'Traktor Kontrol S8: MIDI 1 (DIN out)';
const SOCKETS = ['LC3 1: To DIN Out', 'LC3 1: To DIN Out 2', S8_DIN_LABEL];
const FOLDS = `[...document.querySelectorAll('${D} .in-setup-more')].map((b) => [b.textContent, b.getAttribute('aria-expanded')])`;

test('the full studio: short input names with their numbers, only instrument sockets, the rest folded; it fits at 2560, 1920 and 1366', { skip: !CHROME && 'no Chrome' }, async () => {
  const answers = await studioAnswers();
  for (const [breite, hoehe] of [[2560, 1440], [1920, 1080], [1366, 768]]) {
    await mitSeite(async (s) => {
      await oeffne(s);
      // the centred dialog moves as it grows: a click waits for what the step before it shows
      await sei(s, ROWS, S8_ROWS, 'the inputs of the studio card');
      await s.b.klick(`${D} [data-kind="instrument"]`);
      await sei(s, CABLES, SOCKETS, 'sockets an instrument can hang on');
      assert.deepEqual(await s.w(CUT), Array(10).fill(false), `no name and no number is cut off at ${breite}`);
      await sei(s, PICKED, ['S8 input C', S8_DIN_LABEL], 'the moving input of the card, not the webcam; the DIN output of the S8');
      await sei(s, FOLDS, [['other inputs (3)', 'false'], ['other sockets (11)', 'false']], 'the rest is folded away');
      assert.equal(await s.w('window.__asked.includes(true)'), false, 'no other card is listened to while folded');
      assert.deepEqual(await s.w(FITS), FITTING, `${breite}x${hoehe} folded`);
      if (bilder) await s.b.bild(path.join(bilder, `dialog-${breite}.png`));

      await s.b.klick(`${D} [data-more="inputs"]`);
      await sei(s, ROWS, [...S8_ROWS, ['Logitech Webcam C925e Analoges Stereo', ''], ['Razer Seiren V3 Mini Mono', ''], ['soundcore Space 2', '']], 'the other cards');
      await s.b.klick(`${D} [data-more="sockets"]`);
      await sei(s, `${CABLES}.length`, 14, 'every socket');
      await sei(s, PICKED, ['S8 input C', S8_DIN_LABEL], 'the picks stay');
      await sei(s, FOLDS, [['hide other inputs (3)', 'true'], ['hide other sockets (11)', 'true']], 'the same keys say that they close');
      await s.w(`window.__known = [1, 2, 3, 4].map((k) => ({ k, name: 'Device ' + k }))`);
      await sei(s, `document.querySelectorAll('${D} [data-forget]').length`, 4, 'four devices set up already');
      assert.deepEqual(await s.w(FITS), FITTING, `${breite}x${hoehe} unfolded`);
      if (bilder) await s.b.bild(path.join(bilder, `dialog-${breite}-open.png`));

      await s.b.klick(`${D} [data-more="inputs"]`);
      await sei(s, ROWS, S8_ROWS, 'folded again');
      await sei(s, 'window.__asked.at(-1)', false, 'and not listened to any more');
      await s.b.klick(`${D} [data-more="sockets"]`);
      await sei(s, CABLES, SOCKETS, 'folded again');
    }, { breite, hoehe, script: studioScript(answers) });
  }
});

// ---------- where the dialog led the wrong way (check of 2026-12-23) ----------
const out = (name) => ({ port: `Midi-Bridge:${name} (playback)`, alias: name });
const [CAM, S8_AUDIO, RAZER] = AUDIO;
const S8_C = `${S8_NODE}#3`, S8_D = `${S8_NODE}#4`;
const LINE = (q) => visible(q, 'e.textContent');
const NONE = LINE('.in-setup-none'), HINT = text('.in-setup-hint'), NOCABLE = LINE('.in-setup-nocable');
const LABELS = visible('.in-setup-input', `e.querySelector('.in-setup-label').textContent`);
const picked = `document.querySelector('${D} .in-setup-input[aria-pressed="true"]')?.dataset.input ?? null`;
const level = (id, db) => `window.__levels[${JSON.stringify(id)}] = ${db}`;
const NOTHING = 'Nothing yet: make a sound on the device. Also light the TRAKTOR button of its channel on the S8.';
const elsewhere = ' On another card, such as a USB microphone? Open “other inputs”.';
const MOVES = 'Click the input whose bar moves.';
async function scene(options, f) {
  const answers = await studioAnswers(options);
  await mitSeite(async (s) => { await oeffne(s); await f(s); }, { breite: 1920, hoehe: 1080, script: studioScript(answers) });
}
const shot = async (s, name) => { if (bilder) await s.b.bild(path.join(bilder, `${name}.png`)); };
const studioWithout = (audio) => ({ ...STUDIO, audio: STUDIO.audio.filter((q) => q !== audio) });

test('the studio plays on HDMI: the inputs of the S8 stay, the one that moves is picked, no card is reported as missing', { skip: !CHROME && 'no Chrome' }, async () => {
  await scene({ sink: 'alsa_output.pci-0000_01_00.1.hdmi-stereo:playback_F' }, async (s) => {
    await sei(s, picked, S8_C, 'picked by itself');
    await sei(s, LABELS, S8_ROWS.map((r) => r[0]), 'the S8 alone, the webcam is not the studio card');
    await sei(s, NONE, [], 'nothing is missing');
    await shot(s, 'state-master-hdmi');
  });
});

test('the card of the studio is not there: the text names the other inputs and stops claiming that none exists once they are listed', { skip: !CHROME && 'no Chrome' }, async () => {
  const gone = 'The S8 offers no input: is it plugged in and switched on? If it is, start the studio again while nothing else plays on it.';
  await scene({ erk: studioWithout(S8_AUDIO) }, async (s) => {
    await sei(s, NONE, [`${gone} Inputs of other cards are under “other inputs”.`], 'folded');
    await s.b.klick(`${D} [data-more="inputs"]`);
    await sei(s, `${LABELS}.length`, 3, 'the other cards');
    await sei(s, NONE, [`${gone} The inputs listed are on other cards.`], 'unfolded');
    await shot(s, 'state-s8-gone');
  });
  await scene({ erk: studioWithout(S8_AUDIO), sink: 'alsa_output.pci-0000_01_00.1.hdmi-stereo:playback_F' }, async (s) => {
    await sei(s, NONE, ['The card the studio plays on offers no input. Inputs of other cards are under “other inputs”.'], 'a card without inputs is not "plugged in"');
  });
});

test('only controllers and software ports: it is said that the instrument gets no cable, until one is picked by hand', { skip: !CHROME && 'no Chrome' }, async () => {
  await scene({ erk: { ...STUDIO, midi_out: [out('Midi Through: Port-0'), out('LPD8: MIDI 1')] } }, async (s) => {
    await sei(s, picked, S8_C, 'the input');
    await s.b.klick(`${D} [data-kind="instrument"]`);
    const words = 'No MIDI socket for an instrument found: it is heard, but the studio cannot start it. Controllers and software ports are under “other sockets”.';
    await sei(s, NOCABLE, [words], 'said before saving');
    await shot(s, 'state-no-socket');
    await s.b.klick(`${D} [data-more="sockets"]`);
    await sei(s, `${CABLES}.length`, 2, 'unfolded');
    await s.b.klick(`${D} [data-cable="${out('LPD8: MIDI 1').port}"]`);
    await sei(s, NOCABLE, [], 'a cable is picked');
  });
});

test('a device on another card: the text says where to look, and that the moving one has to be clicked', { skip: !CHROME && 'no Chrome' }, async () => {
  await scene({ moving: QUIET }, async (s) => {
    await s.b.klick(`${D} [data-kind="mic"]`);
    await sei(s, HINT, NOTHING + elsewhere, 'folded');
    await s.b.klick(`${D} [data-more="inputs"]`);
    await sei(s, `${LABELS}.length`, 8, 'unfolded');
    await sei(s, HINT, NOTHING, 'nothing to point to any more');
    await s.w(level(`${RAZER.knoten}#1`, -20));
    await sei(s, HINT, MOVES, 'its bar moves');
    await sei(s, picked, null, 'another card is still not picked by itself');
    await shot(s, 'state-mic-elsewhere');
    await s.b.klick(`${D} [data-input="${RAZER.knoten}#1"]`);
    await sei(s, `[document.querySelector('${D} .in-setup-hint').textContent, document.querySelector('${D} .in-setup-save').disabled]`, ['', false], 'taken');
  });
});

test('a hand pick that is folded away does not stop the automatic: it follows the signal again', { skip: !CHROME && 'no Chrome' }, async () => {
  await scene({ moving: QUIET }, async (s) => {
    await s.b.klick(`${D} [data-more="inputs"]`);
    await sei(s, `${LABELS}.length`, 8, 'unfolded');
    await s.b.klick(`${D} [data-input="${CAM.knoten}#1"]`);
    await sei(s, picked, `${CAM.knoten}#1`, 'by hand');
    await s.b.klick(`${D} [data-more="inputs"]`);
    await sei(s, `${LABELS}.length`, 5, 'folded');
    await s.w(level(S8_C, -20));
    await sei(s, picked, S8_C, 'follows');
    await s.w(`(${level(S8_C, -92)}, ${level(S8_D, -20)})`);
    await sei(s, picked, S8_D, 'and keeps following');
  });
});

test('a forgotten device: its input comes back where it belongs', { skip: !CHROME && 'no Chrome' }, async () => {
  await scene({}, async (s) => {
    await s.w(`window.__taken = [${JSON.stringify(`${S8_NODE}#1`)}]`);
    await sei(s, `${LABELS}.length`, 4, 'input A carries a device');
    await s.w('window.__taken = []');
    await sei(s, LABELS, S8_ROWS.map((r) => r[0]), 'A to D, then the fifth pair');
  });
});

// devices set up already, with a cable each: [input of the S8, MIDI destination]
function cabled(...cables) {
  let k = standard();
  cables.forEach(([input, to], i) => {
    k = setUpDevice(k, 'andreas', { input: `${S8_NODE}#${input}`, kind: 'instrument' }, STUDIO, [], true).konfig;
    k = setzeMidiOut(k, 'andreas', { k: i + 1, to: out(to).port });
  });
  return k;
}
const CHIPS = visible('[data-cable]', `[e.textContent, e.disabled, e.getAttribute('aria-pressed')]`);

test('a cable in use is marked and not chosen again; with both outputs taken the free ones cannot be picked', { skip: !CHROME && 'no Chrome' }, async () => {
  await scene({ konfig: cabled([1, 'Traktor Kontrol S8: MIDI 1']) }, async (s) => {
    await s.b.klick(`${D} [data-kind="instrument"]`);
    await sei(s, CHIPS, [['LC3 1: To DIN Out', false, 'true'], ['LC3 1: To DIN Out 2', false, 'false'], [`${S8_DIN_LABEL} · in use`, false, 'false']], 'marked');
    await sei(s, NOCABLE, [], 'a free socket is chosen');
    await shot(s, 'state-cable-in-use');
  });
  await scene({ konfig: cabled([1, 'LC3 1: To DIN Out'], [2, 'LC3 1: To DIN Out 2']) }, async (s) => {
    await s.b.klick(`${D} [data-kind="instrument"]`);
    await sei(s, CHIPS, [['LC3 1: To DIN Out · in use', false, 'false'], ['LC3 1: To DIN Out 2 · in use', false, 'false'], [S8_DIN_LABEL, true, 'false']], 'no third cable');
    await sei(s, NOCABLE, ['Every MIDI socket left carries an instrument: pick one marked “in use” to share it over a MIDI Thru box, or save without a cable.'], 'said');
    await shot(s, 'state-outputs-taken');
    await s.b.klick(`${D} .in-setup-save`);
    await sei(s, `window.__posts.map((p) => [p.kind, p.midi_to ?? null])`, [['instrument', null]], 'nothing that would be refused is sent');
  });
});

test('two cards of one name: said by name instead of no card at all', { skip: !CHROME && 'no Chrome' }, async () => {
  const twin = (n) => ({ ...CAM, knoten: `alsa_input.usb-Codec-0${n}.analog-stereo`, beschreibung: 'USB Audio CODEC', ports: [] });
  const words = 'Two sound cards are called “USB Audio CODEC”: the studio cannot tell them apart and offers neither. Unplug one.';
  await scene({ erk: { ...STUDIO, audio: [twin(0), twin(1)] }, sink: 'alsa_output.usb-Codec-00.analog-stereo:playback_F' }, async (s) => {
    await sei(s, NONE, [words], 'the studio card is one of the two');
    await shot(s, 'state-two-cards');
  });
});
