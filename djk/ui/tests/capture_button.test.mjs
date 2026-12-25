// Journey tours, task 2: the REC MIX header key against a DOM stand-in, a fake server and fake timers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { element } from './support/dom_mock.mjs';
import { bindeMitschnitt, uhrText, RUHE_TEXT } from '../public/capture_button.js';

function aufbau(antworten, opt = {}) {
  const knopf = element('button');
  const projektKnopf = opt.ohneProjektKnopf ? undefined : element('button');
  const geoeffnet = [];
  const aufrufe = [];
  const timer = { intervalle: new Map(), timeouts: new Map(), n: 0 };
  const zeit = {
    setInterval: (f) => { timer.intervalle.set(++timer.n, f); return timer.n; }, clearInterval: (id) => timer.intervalle.delete(id),
    setTimeout: (f, ms) => { timer.timeouts.set(++timer.n, { f, ms }); return timer.n; }, clearTimeout: (id) => timer.timeouts.delete(id),
  };
  let sichtbar = true;
  const ruf = async (methode, pfad, body) => { aufrufe.push(`${methode} ${pfad}`); const a = antworten[`${methode} ${pfad.split('?')[0]}`]; return typeof a === 'function' ? a(body) : a; };
  const melden = [], gewechselt = [];
  const speicher = opt.speicher ?? (() => { let v = null; return { lies: () => v, schreib: (x) => { v = x; } }; })();
  const k = bindeMitschnitt({ knopf, projektKnopf, ruf, zeit, sichtbar: () => sichtbar, speicher, melde: (t, f) => melden.push([t, f]), zeigeProduktion: () => gewechselt.push('produktion'),
    oeffne: opt.oeffne ?? (async (slug) => { geoeffnet.push(slug); return { ok: true }; }) });
  const fertig = () => new Promise((ok) => setImmediate(ok));
  return { knopf, projektKnopf, geoeffnet, melden, gewechselt, speicher, aufrufe, timer, k, fertig, setzeSichtbar: (v) => { sichtbar = v; }, taktTick: () => { for (const f of [...timer.intervalle.values()]) f(); }, meldungAblaufen: () => { for (const [id, t] of [...timer.timeouts]) { timer.timeouts.delete(id); t.f(); } } };
}
const STAND_AUS = { code: 200, j: { laeuft: false } };

test('uhrText: minutes and seconds, hours only when needed', () => {
  assert.equal(uhrText(0), '00:00');
  assert.equal(uhrText(754.9), '12:34');
  assert.equal(uhrText(3725), '1:02:05');
  assert.equal(uhrText(undefined), '00:00');
});

test('idle: the key says REC MIX and the first stand poll leaves it so', async () => {
  const a = aufbau({ 'GET /mitschnitt/stand': STAND_AUS });
  await a.fertig();
  assert.equal(a.knopf.textContent, RUHE_TEXT);
  assert.equal(a.knopf.classList.contains('laeuft'), false);
  assert.equal(a.timer.intervalle.size, 1, 'one timer: once a second while recording, every fifth second while idle');
});

test('start: the key shows a red dot and the elapsed time from stand, polled once a second while running', async () => {
  let sek = 0;
  const a = aufbau({
    'GET /mitschnitt/stand': () => ({ code: 200, j: sek === 0 ? { laeuft: false } : { laeuft: true, sekunden: sek, datei: '/x/set.wav' } }),
    'POST /mitschnitt/start': { code: 200, j: { ok: true, datei: '/x/set.wav', seit: 'x' } },
  });
  await a.fertig();
  await a.k.klick();
  assert.equal(a.knopf.textContent, '● 00:00');
  assert.equal(a.knopf.classList.contains('laeuft'), true);
  assert.equal(a.timer.intervalle.size, 1);
  sek = 754.4;
  a.taktTick(); await a.fertig();
  assert.equal(a.knopf.textContent, '● 12:34');
  assert.match(a.knopf.title, /\/x\/set\.wav/);
});

// Audit DJ-4: the recording can be started by an agent, so the idle key has to look too.
test('a recording someone else started shows within a few seconds; a hidden tab does not ask', async () => {
  let laeuft = false, abgefragt = 0;
  const a = aufbau({ 'GET /mitschnitt/stand': () => { abgefragt++; return { code: 200, j: laeuft ? { laeuft: true, sekunden: 7, datei: '/x/agent.wav' } : { laeuft: false } }; } });
  await a.fertig();
  laeuft = true;
  a.setzeSichtbar(false);
  for (let i = 0; i < 10; i++) a.taktTick();
  await a.fertig();
  assert.equal(abgefragt, 1, 'hidden: no request');
  a.setzeSichtbar(true);
  for (let i = 0; i < 5; i++) a.taktTick();
  await a.fertig();
  assert.equal(a.knopf.textContent, '● 00:07');
});

// /mitschnitt/stand tells once that a recording ended by itself, and that once belongs to the page that follows the recording: a page that only watches
// asks with ?peek=1, which takes nothing.
const gefragt = (a) => a.aufrufe.filter((x) => x.startsWith('GET /mitschnitt/stand')).map((x) => x.slice(4));
const ENDE = { datei: '/x/agent.wav', ende: 'disk_voll', sekunden: 5 };
const beideWege = (stand) => ({ 'GET /mitschnitt/stand': stand, 'POST /mitschnitt/start': { code: 200, j: { ok: true, datei: '/x/set.wav' } } });

test('a resting page only peeks, also while it watches a recording someone else runs, and offers TO PROJECT when it sees that one end', async () => {
  let j = { laeuft: false };
  const a = aufbau(beideWege(() => ({ code: 200, j })));
  await a.fertig();
  a.aufrufe.length = 0;
  j = { laeuft: true, sekunden: 7, datei: '/x/agent.wav' };
  for (let i = 0; i < 5; i++) a.taktTick();
  await a.fertig();
  a.taktTick(); await a.fertig();
  j = { laeuft: false, beendet: ENDE };
  a.taktTick(); await a.fertig();
  assert.deepEqual(gefragt(a), Array(3).fill('/mitschnitt/stand?peek=1'));
  assert.equal(a.projektKnopf.hidden, false);
});

test('a resting page that never saw the recording run offers nothing from a peek', async () => {
  let j = { laeuft: false };
  const a = aufbau(beideWege(() => ({ code: 200, j })));
  await a.fertig();
  j = { laeuft: false, beendet: ENDE };
  for (let i = 0; i < 5; i++) a.taktTick();
  await a.fertig();
  assert.equal(a.projektKnopf.hidden, true);
});

test('the page that started the recording, or found it running when it loaded, takes the notice', async () => {
  let j = { laeuft: false };
  const a = aufbau(beideWege(() => ({ code: 200, j })));
  await a.fertig();
  await a.k.klick();
  a.aufrufe.length = 0;
  j = { laeuft: true, sekunden: 1, datei: '/x/set.wav' };
  a.taktTick(); await a.fertig();
  const b = aufbau(beideWege(() => ({ code: 200, j })));
  await b.fertig();
  b.taktTick(); await b.fertig();
  assert.deepEqual(gefragt(a), ['/mitschnitt/stand']);
  assert.deepEqual(gefragt(b), ['/mitschnitt/stand', '/mitschnitt/stand']);
});

test('an idle answer that was asked before the own start does not take the recording off the key', async () => {
  let loese = null;
  const a = aufbau({ 'GET /mitschnitt/stand': () => (loese ? new Promise((ok) => { loese = ok; }) : STAND_AUS), 'POST /mitschnitt/start': { code: 200, j: { ok: true, datei: '/x/set.wav' } } });
  await a.fertig();
  loese = () => {};
  for (let i = 0; i < 5; i++) a.taktTick();
  await a.k.klick();
  loese(STAND_AUS); await a.fertig();
  assert.equal(a.knopf.textContent, '● 00:00');
});

test('a hidden tab does not poll', async () => {
  let abgefragt = 0;
  const a = aufbau({
    'GET /mitschnitt/stand': () => { abgefragt++; return { code: 200, j: { laeuft: true, sekunden: 5, datei: '/x/a.wav' } }; },
  });
  await a.fertig();
  assert.equal(a.knopf.textContent, '● 00:05', 'a page that loads during a recording shows it');
  const vorher = abgefragt;
  a.setzeSichtbar(false);
  a.taktTick(); await a.fertig();
  assert.equal(abgefragt, vorher, 'hidden: no request');
  a.setzeSichtbar(true);
  a.taktTick(); await a.fertig();
  assert.equal(abgefragt, vorher + 1);
});

test('stop: the key says SAVED with the full path in the title for 10 s, the message line names the file, then REC MIX again', async () => {
  let gestoppt = false;
  const a = aufbau({
    'GET /mitschnitt/stand': () => ({ code: 200, j: gestoppt ? { laeuft: false } : { laeuft: true, sekunden: 3, datei: '/home/x/werke/mitschnitte/set-1.wav' } }),
    'POST /mitschnitt/stopp': () => { gestoppt = true; return { code: 200, j: { ok: true, datei: '/home/x/werke/mitschnitte/set-1.wav', sekunden: 12, luecken: 0, spruenge: 0 } }; },
  });
  await a.fertig();
  await a.k.klick();
  assert.deepEqual([a.knopf.textContent, a.melden.at(-1)], ['SAVED', ['Saved: set-1.wav', false]]);
  assert.equal(a.knopf.title, '/home/x/werke/mitschnitte/set-1.wav');
  assert.equal(a.knopf.classList.contains('laeuft'), false);
  assert.equal(a.timer.intervalle.size, 1);
  const t = [...a.timer.timeouts.values()];
  assert.equal(t.length, 1);
  assert.equal(t[0].ms, 10000);
  // the stand after the stop says idle
  a.meldungAblaufen(); await a.fertig();
  assert.equal(a.knopf.textContent, RUHE_TEXT);
});

test('stop of a recording that was cut into segments: the line names the first file and how many more, the title lists every path', async () => {
  let gestoppt = false;
  const o = '/home/x/werke/mitschnitte/';
  const a = aufbau({
    'GET /mitschnitt/stand': () => ({ code: 200, j: gestoppt ? { laeuft: false } : { laeuft: true, sekunden: 3, datei: `${o}lang.wav` } }),
    'POST /mitschnitt/stopp': () => { gestoppt = true; return { code: 200, j: { ok: true, datei: `${o}lang.wav`, sekunden: 7300, luecken: 0, spruenge: 0,
      segmente: [{ datei: `${o}lang-01.wav`, sekunden: 3600 }, { datei: `${o}lang-02.wav`, sekunden: 3600 }, { datei: `${o}lang-03.wav`, sekunden: 100 }] } }; },
  });
  await a.fertig();
  await a.k.klick();
  assert.deepEqual([a.knopf.textContent, a.melden.at(-1)], ['SAVED', ['Saved: lang-01.wav and 2 more files', false]]);
  assert.equal(a.knopf.title, `${o}lang-01.wav\n${o}lang-02.wav\n${o}lang-03.wav`);
});

test('a refusal shows its reason on the message line and in the title, the key turns to the error colour', async () => {
  const a = aufbau({
    'GET /mitschnitt/stand': STAND_AUS,
    'POST /mitschnitt/start': { code: 503, j: { ok: false, grund: 'kern_fehlt', text: 'the audio core is not running, so there is nothing to record; start the studio first', detail: 'ring missing' } },
  });
  await a.fertig();
  await a.k.klick();
  assert.deepEqual([a.knopf.textContent, a.melden.at(-1)], [RUHE_TEXT, ['the audio core is not running, so there is nothing to record; start the studio first', true]]);
  assert.equal(a.knopf.title, 'ring missing');
  assert.equal(a.knopf.classList.contains('fehler'), true);
  assert.equal(a.knopf.classList.contains('laeuft'), false);
  a.meldungAblaufen(); await a.fertig();
  assert.equal(a.knopf.textContent, RUHE_TEXT);
  assert.equal(a.knopf.classList.contains('fehler'), false);
});

test('a page server that does not answer shows a line, not a thrown error', async () => {
  const a = aufbau({ 'GET /mitschnitt/stand': STAND_AUS, 'POST /mitschnitt/start': () => { throw new Error('x'); } });
  await a.fertig();
  await a.k.klick();
  assert.match(a.melden.at(-1)[0], /did not answer/);
});

// ---- TO PROJECT (gap rank 1): after the stop a second key turns the recording into a project, then offers to open it ----
const O = '/home/x/werke/mitschnitte/';
const stoppAufbau = (extra = {}, opt = {}) => {
  let gestoppt = false;
  return aufbau({
    'GET /mitschnitt/stand': () => ({ code: 200, j: gestoppt ? { laeuft: false } : { laeuft: true, sekunden: 3, datei: `${O}set-1.wav` } }),
    'POST /mitschnitt/stopp': () => { gestoppt = true; return { code: 200, j: { ok: true, datei: `${O}set-1.wav`, sekunden: 12, luecken: 0, spruenge: 0 } }; },
    ...extra,
  }, opt);
};
const PROJEKT_OK = { code: 200, j: { slug: 'set-set-1', name: 'Set set-1', takte: 64, tempo_bpm: 128, versatz_s: 0.4, abschnitte: [{ name: 'A', von_takt: 1, bis_takt: 33 }, { name: 'B', von_takt: 33, bis_takt: 65 }],
  spuren: [{ spur_id: 's1', name: 'Kick', quelle: 'strudel 1', clips: 3 }], hinweise: ['2 of 9 pattern texts could not be evaluated'] } };

test('TO PROJECT: hidden at first and while a recording runs, shown after the stop', async () => {
  const a = stoppAufbau();
  await a.fertig();
  assert.equal(a.projektKnopf.hidden, true, 'running (the stand says so): no key');
  await a.k.klick();
  assert.equal(a.projektKnopf.hidden, false);
});

test('TO PROJECT: after a stop the key shows, a click posts the recording name and announces the new project', async () => {
  const a = stoppAufbau({ 'POST /mitschnitt/projekt': PROJEKT_OK });
  await a.fertig();
  await a.k.klick();   // the first click while running = stop (the stand says running)
  assert.equal(a.projektKnopf.hidden, false);
  assert.equal(a.projektKnopf.textContent, 'TO PROJECT');
  a.aufrufe.length = 0;
  await a.projektKnopf.ereignisse.click[0]();
  assert.deepEqual(a.aufrufe, ['POST /mitschnitt/projekt']);
  assert.equal(a.knopf.textContent, 'DONE', 'the key keeps its width: a short word on it');
  assert.deepEqual(a.melden.at(-1), ['Project "Set set-1": 64 bars, 128 BPM, 2 sections', false], 'the full announcement goes to the message line');
  assert.match(a.knopf.title, /Project "Set set-1": 64 bars/);
  assert.match(a.knopf.title, /Kick/);
  assert.match(a.knopf.title, /2 of 9 pattern texts/);
  assert.equal(a.projektKnopf.textContent, 'OPEN PROJECT');
  assert.equal(a.projektKnopf.hidden, false);
});

test('TO PROJECT: the body carries the plain recording name, the first segment of a cut set', async () => {
  let body;
  let gestoppt = false;
  const a = aufbau({
    'GET /mitschnitt/stand': () => ({ code: 200, j: gestoppt ? { laeuft: false } : { laeuft: true, sekunden: 3, datei: `${O}lang.wav` } }),
    'POST /mitschnitt/stopp': () => { gestoppt = true; return { code: 200, j: { ok: true, datei: `${O}lang.wav`, sekunden: 7300, segmente: [{ datei: `${O}lang-01.wav` }, { datei: `${O}lang-02.wav` }] } }; },
    'POST /mitschnitt/projekt': (b) => { body = b; return PROJEKT_OK; },
  });
  await a.fertig();
  await a.k.klick();
  await a.projektKnopf.ereignisse.click[0]();
  assert.deepEqual(body, { datei: 'lang-01.wav' });
});

test('TO PROJECT: the key is busy during the call (a second click does nothing)', async () => {
  let n = 0, frei;
  const a = stoppAufbau({ 'POST /mitschnitt/projekt': () => { n++; return new Promise((ok) => { frei = () => ok(PROJEKT_OK); }); } });
  await a.fertig();
  await a.k.klick();
  const klick = a.projektKnopf.ereignisse.click[0];
  const p1 = klick();
  await a.fertig();
  assert.equal(a.projektKnopf.disabled, true);
  await klick();
  assert.equal(n, 1);
  frei(); await p1;
  assert.equal(a.projektKnopf.disabled, false);
});

test('TO PROJECT: a refusal shows its reason text on the main key and the key stays for another try', async () => {
  const a = stoppAufbau({ 'POST /mitschnitt/projekt': { code: 404, j: { ok: false, grund: 'kein_journal', text: 'this recording has no set journal', detail: 'set-1.set.jsonl' } } });
  await a.fertig();
  await a.k.klick();
  await a.projektKnopf.ereignisse.click[0]();
  assert.deepEqual([a.knopf.textContent, a.melden.at(-1)], [RUHE_TEXT, ['this recording has no set journal', true]]);
  assert.equal(a.knopf.classList.contains('fehler'), true);
  assert.equal(a.knopf.title, 'set-1.set.jsonl');
  assert.equal(a.projektKnopf.hidden, false);
  assert.equal(a.projektKnopf.textContent, 'TO PROJECT');
});

test('TO PROJECT: OPEN PROJECT opens the new slug through the host and hides the key; a refusal keeps it', async () => {
  const a = stoppAufbau({ 'POST /mitschnitt/projekt': PROJEKT_OK });
  await a.fertig();
  await a.k.klick();
  await a.projektKnopf.ereignisse.click[0]();
  await a.projektKnopf.ereignisse.click[0]();
  assert.deepEqual(a.geoeffnet, ['set-set-1']);
  assert.deepEqual(a.gewechselt, ['produktion'], 'after OPEN PROJECT the page switches to the PRODUCTION view');
  assert.equal(a.projektKnopf.hidden, true);
  assert.equal(a.speicher.lies(), null, 'the stored offer is gone once the project is open');
  assert.deepEqual([a.knopf.textContent, a.melden.at(-1)], ['OPENED', ['Opened: set-set-1', false]]);
});

test('TO PROJECT: a refused open shows the text and keeps OPEN PROJECT', async () => {
  const a = stoppAufbau({ 'POST /mitschnitt/projekt': PROJEKT_OK }, { oeffne: async () => ({ ok: false, text: 'a freeze is running' }) });
  await a.fertig();
  await a.k.klick();
  await a.projektKnopf.ereignisse.click[0]();
  await a.projektKnopf.ereignisse.click[0]();
  assert.deepEqual([a.knopf.textContent, a.melden.at(-1)], [RUHE_TEXT, ['a freeze is running', true]]);
  assert.deepEqual(a.gewechselt, [], 'a refused open does not switch the view');
  assert.equal(a.projektKnopf.hidden, false);
  assert.equal(a.projektKnopf.textContent, 'OPEN PROJECT');
});

test('TO PROJECT: a new recording hides the key again', async () => {
  const a = stoppAufbau({ 'POST /mitschnitt/start': { code: 200, j: { ok: true, datei: `${O}set-2.wav` } } });
  await a.fertig();
  await a.k.klick();
  assert.equal(a.projektKnopf.hidden, false);
  a.meldungAblaufen(); await a.fertig();
  await a.k.klick();   // start
  assert.equal(a.projektKnopf.hidden, true);
});

test('TO PROJECT: a recording that ended by itself (stand: beendet) offers the key too', async () => {
  const a = aufbau({ 'GET /mitschnitt/stand': { code: 200, j: { laeuft: false, beendet: { datei: `${O}voll.wav`, ende: 'disk_voll', sekunden: 5 } } } });
  await a.fertig();
  assert.equal(a.projektKnopf.hidden, false);
});

test('without a TO PROJECT key in the page the REC MIX key works as before', async () => {
  const a = stoppAufbau({}, { ohneProjektKnopf: true });
  await a.fertig();
  await a.k.klick();
  assert.deepEqual([a.knopf.textContent, a.melden.at(-1)], ['SAVED', ['Saved: set-1.wav', false]]);
});

const neuerSpeicher = () => { let v = null; return { lies: () => v, schreib: (x) => { v = x; } }; };

test('TO PROJECT: the offer survives a page reload; a project already made comes back as OPEN PROJECT', async () => {
  const speicher = neuerSpeicher();
  const a = stoppAufbau({ 'POST /mitschnitt/projekt': PROJEKT_OK }, { speicher });
  await a.fertig();
  await a.k.klick();
  assert.deepEqual(speicher.lies(), { datei: 'set-1.wav', slug: null });
  const b = aufbau({ 'GET /mitschnitt/stand': STAND_AUS, 'POST /mitschnitt/projekt': PROJEKT_OK }, { speicher });   // the reloaded page
  await b.fertig();
  assert.equal(b.projektKnopf.hidden, false);
  assert.equal(b.projektKnopf.textContent, 'TO PROJECT');
  b.aufrufe.length = 0;
  await b.projektKnopf.ereignisse.click[0]();
  assert.deepEqual(b.aufrufe, ['POST /mitschnitt/projekt'], 'the stored recording name is posted');
  assert.deepEqual(speicher.lies(), { datei: 'set-1.wav', slug: 'set-set-1' });
  const c = aufbau({ 'GET /mitschnitt/stand': STAND_AUS }, { speicher });   // reloaded again after the project was made
  await c.fertig();
  assert.equal(c.projektKnopf.textContent, 'OPEN PROJECT');
  await c.projektKnopf.ereignisse.click[0]();
  assert.deepEqual(c.geoeffnet, ['set-set-1']);
  assert.equal(speicher.lies(), null);
});

test('the recording of the ear is not shown as REC: the key says EAR, keeps the offer of the last set, and a click starts a real recording', async () => {
  const speicher = neuerSpeicher();
  speicher.schreib({ datei: 'alt.wav', slug: null });
  let datei = `${O}ohr-20261223150000.wav`, sekunden = 65;
  const a = aufbau({
    'GET /mitschnitt/stand': () => ({ code: 200, j: { laeuft: true, sekunden, datei } }),
    'POST /mitschnitt/start': () => { datei = `${O}set-2.wav`; sekunden = 0; return { code: 200, j: { ok: true, datei } }; },
  }, { speicher });
  await a.fertig();
  assert.equal(a.knopf.textContent, 'EAR 01:05');
  assert.equal(a.knopf.classList.contains('an'), false, 'not the record colour');
  assert.equal(a.knopf.classList.contains('laeuft'), false);
  assert.match(a.knopf.title, /not a recording of your set/i);
  assert.equal(a.projektKnopf.hidden, false, 'the offer of the last set stays');
  a.aufrufe.length = 0;
  await a.k.klick();
  assert.deepEqual(a.aufrufe, ['POST /mitschnitt/start'], 'no stop: the page server lets the ear recording make way');
  assert.equal(a.knopf.textContent, '● 00:00');
  assert.equal(a.projektKnopf.hidden, true);
});

test('TO PROJECT: a stored offer is dropped when a recording runs (the page was reloaded during a new one)', async () => {
  const speicher = neuerSpeicher();
  speicher.schreib({ datei: 'alt.wav', slug: null });
  const a = aufbau({ 'GET /mitschnitt/stand': { code: 200, j: { laeuft: true, sekunden: 4, datei: `${O}neu.wav` } } }, { speicher });
  await a.fertig();
  assert.equal(a.projektKnopf.hidden, true);
  assert.equal(speicher.lies(), null);
});

test('a failed write while recording: the key shows its error state and says so once, and stays a running recording', async () => {
  let kaputt = false;
  const a = aufbau({
    'GET /mitschnitt/stand': () => ({ code: 200, j: { laeuft: true, sekunden: 60, datei: '/x/set.wav', ...(kaputt ? { schreibfehler: true } : {}) } }),
    'POST /mitschnitt/stopp': { code: 500, j: { ok: false, grund: 'mitschnitt_fehler' } },
  });
  await a.fertig();
  assert.equal(a.knopf.classList.contains('fehler'), false);
  kaputt = true;
  a.taktTick(); await a.fertig();
  a.taktTick(); await a.fertig();
  assert.equal(a.knopf.classList.contains('fehler'), true);
  assert.equal(a.knopf.classList.contains('laeuft'), true);
  assert.equal(a.knopf.textContent, '● 01:00');
  assert.match(a.knopf.title, /WRITE ERROR.*Click to stop/s);
  assert.equal(a.melden.length, 1);
  assert.equal(a.melden[0][1], true);
});
