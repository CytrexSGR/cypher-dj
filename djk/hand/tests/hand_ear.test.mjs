// The live ear (tool ohr): cutting the tail of a growing WAV, the schedule, the budget stop, the answer parsing, and the tool against a mocked Astra and studio.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

// A mocked Astra endpoint: the module reads its URL and key file at import, so both are set before it is imported.
const SCHLUESSEL = 'sk-or-test-KEY1234567890';
const astraGesehen = [];
let astraAntwort = () => [200, { model: 'openai/mock', choices: [{ message: { content: 'Mock heard a kick.' } }], usage: { cost: 0.0421 } }];
const astraServer = http.createServer((q, a) => {
  let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
    astraGesehen.push({ auth: q.headers.authorization, body: JSON.parse(b) });
    const [code, j] = astraAntwort(); a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
  });
});
await new Promise((ok) => astraServer.listen(0, '127.0.0.1', ok));
const keyDatei = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ohr-key-')), 'k.key');
fs.writeFileSync(keyDatei, `${SCHLUESSEL}\n`);
process.env.DJK_OHR_URL = `http://127.0.0.1:${astraServer.address().port}/v1/chat/completions`;
process.env.DJK_OHR_SCHLUESSEL_DATEI = keyDatei;
const { wavKopf, schneideEnde, spitzeDb, leseAstra, msBisPhrase, geaendertSeit, baueKontext, Ohr, ohrLauf, astraRuf, kodiereMp3 } = await import('../hand_ear.ts');
test.after(() => astraServer.close());

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ohr-test-'));
const RATE = 8000;
/** A float32 stereo WAV like the recorder writes it; `offen` leaves the sizes at the placeholder of a file that is still written. */
function schreibeWav(datei, sekunden, { offen = false, wert = (i) => 0.25 * Math.sin(i / 20) } = {}) {
  const n = Math.round(sekunden * RATE), daten = Buffer.alloc(n * 8);
  for (let i = 0; i < n; i++) { daten.writeFloatLE(wert(i), i * 8); daten.writeFloatLE(wert(i), i * 8 + 4); }
  const k = Buffer.alloc(44);
  k.write('RIFF', 0); k.writeUInt32LE(offen ? 0xffffffff : 36 + daten.length, 4); k.write('WAVEfmt ', 8); k.writeUInt32LE(16, 16);
  k.writeUInt16LE(3, 20); k.writeUInt16LE(2, 22); k.writeUInt32LE(RATE, 24); k.writeUInt32LE(RATE * 8, 28); k.writeUInt16LE(8, 32); k.writeUInt16LE(32, 34);
  k.write('data', 36); k.writeUInt32LE(offen ? 0 : daten.length, 40);
  fs.writeFileSync(datei, Buffer.concat([k, daten]));
}

test('wavKopf reads the format and the start of the data, also of a file with placeholder sizes', () => {
  const d = tmp(), f = path.join(d, 'a.wav');
  schreibeWav(f, 1, { offen: true });
  const k = wavKopf(fs.readFileSync(f).subarray(0, 4096));
  assert.deepEqual({ ...k }, { format: 'f32le', kanaele: 2, rate: RATE, datenStart: 44, rahmenByte: 8 });
  assert.equal(wavKopf(Buffer.from('not a wav file at all')), null);
});

test('schneideEnde takes exactly the last seconds of the tail', () => {
  const d = tmp(), f = path.join(d, 'a.wav');
  schreibeWav(f, 10, { offen: true, wert: (i) => i / (10 * RATE) });   // a ramp: the value tells the position
  const s = schneideEnde([f], 3);
  assert.equal(s.sekunden, 3);
  assert.equal(s.pcm.length, 3 * RATE * 8);
  assert.ok(Math.abs(s.pcm.readFloatLE(0) - 0.7) < 1e-3, `starts at 7 s, got ${s.pcm.readFloatLE(0)}`);
});

test('schneideEnde goes back into the earlier file when the open one is shorter than the window', () => {
  const d = tmp(), a = path.join(d, 'x-01.wav'), b = path.join(d, 'x-02.wav');
  schreibeWav(a, 5, { wert: () => 0.5 }); schreibeWav(b, 2, { offen: true, wert: () => 0.1 });
  const s = schneideEnde([a, b], 4);
  assert.equal(s.sekunden, 4);
  assert.ok(Math.abs(s.pcm.readFloatLE(0) - 0.5) < 1e-6, 'the first two seconds come from the closed file');
  assert.ok(Math.abs(s.pcm.readFloatLE(2 * RATE * 8) - 0.1) < 1e-6, 'the last two from the open one');
});

test('schneideEnde answers what exists when the recording is shorter, and null for no usable file', () => {
  const d = tmp(), f = path.join(d, 'a.wav');
  schreibeWav(f, 2, { offen: true });
  assert.equal(schneideEnde([f], 60).sekunden, 2);
  assert.equal(schneideEnde([path.join(d, 'missing.wav')], 5), null);
});

test('spitzeDb: a silent cut reads very low, a quarter scale sine about -12 dBFS', () => {
  const d = tmp(), f = path.join(d, 'a.wav'), g = path.join(d, 'b.wav');
  schreibeWav(f, 1, { wert: () => 0 }); schreibeWav(g, 1);
  assert.ok(spitzeDb(schneideEnde([f], 1)) < -100);
  assert.ok(Math.abs(spitzeDb(schneideEnde([g], 1)) + 12) < 0.3);
});

test('leseAstra: text, real cost and the model; the error text never carries a key', () => {
  const ok = leseAstra(200, JSON.stringify({ model: 'openai/x', choices: [{ message: { content: 'Kick is loud.' } }], usage: { cost: 0.0731 } }));
  assert.deepEqual(ok, { text: 'Kick is loud.', kosten: 0.0731, modell: 'openai/x' });
  assert.equal(leseAstra(200, JSON.stringify({ choices: [{ message: { content: [{ type: 'text', text: 'a' }, { text: 'b' }] } }] })).text, 'ab');
  assert.equal(leseAstra(200, JSON.stringify({ choices: [{ message: { content: 'x' } }], usage: {} })).kosten, undefined);
  assert.throws(() => leseAstra(401, JSON.stringify({ error: { message: 'bad Bearer sk-or-v1-abcdef123456 token' } })), (e) => !/abcdef123456/.test(e.message) && /http 401/.test(e.message));
  assert.throws(() => leseAstra(200, 'not json'), /without JSON/);
  assert.throws(() => leseAstra(200, JSON.stringify({ choices: [{ message: { content: '  ' } }] })), /without an answer text/);
});

test('msBisPhrase: the time to the next phrase boundary from the clock of /lage', () => {
  // beat 30.0 of a 4/4 piece, the next phrase starts at bar 9 = beat 32: 2 beats at 120 BPM = 1000 ms
  assert.equal(msBisPhrase({ uhr: { beat: 30, naechste_phrase_takt: 9, bpm: 120 } }), 1000);
  assert.equal(msBisPhrase({ uhr: { beat: 20, naechste_phrase_takt: 9, bpm: 120 }, taktart: [3, 4] }), 2000, 'a 3/4 bar has 3 beats: boundary at beat 24');
  assert.equal(msBisPhrase(null), null);
  assert.equal(msBisPhrase({ uhr: { beat: 40, naechste_phrase_takt: 9, bpm: 120 } }), null, 'a boundary in the past is no boundary');
});

test('geaendertSeit names the parts that changed and ignores the clock; baueKontext carries section, bar and changes', () => {
  const a = { uhr: { takt: 1 }, regler: { 'deck/1/gain': 0.5, 'deck/2/gain': 0.5 }, strudel: { 1: 'a' }, decks: { x: 1 } };
  const b = { uhr: { takt: 9 }, regler: { 'deck/1/gain': 0.9, 'deck/2/gain': 0.5 }, strudel: { 1: 'a' }, decks: { x: 2 } };
  assert.deepEqual(geaendertSeit(a, b), ['deck/1']);
  assert.deepEqual(geaendertSeit(null, b), []);
  const k = baueKontext({ ansage: 'Break, pads in', lage: { uhr: { takt: 17, bpm: 126 } }, geaendert: ['deck/1', 'strudel'] });
  assert.match(k, /Break, pads in/); assert.match(k, /bar 17, 126 BPM/); assert.match(k, /deck\/1, strudel/);
  assert.match(baueKontext({ ansage: null, lage: null, geaendert: null }), /none yet.*first window/);
});

// ---- the listener against a mocked studio and a mocked Astra ----

function bau({ antwort, fenster = 4, intervall = 30, studio = {}, still = false, ...rest } = {}) {
  const d = tmp(), datei = path.join(d, 'live.wav');
  schreibeWav(datei, 10, { offen: true, ...(still ? { wert: () => 0 } : {}) });
  const log = { astra: [], ansagen: [], timer: [], gestartet: [], gestoppt: 0, geloescht: [] };
  const st = {
    lage: async () => ({ uhr: { takt: 5, bpm: 120, beat: 16, naechste_phrase_takt: 5 } }),
    ansage: async () => 'Drop: kick and bass',
    ansageSetzen: async (t) => { log.ansagen.push(t); },
    mitschnittStand: async () => ({ laeuft: true, dateien: [datei] }),
    mitschnittStart: async (n) => { log.gestartet.push(n); return { ok: true }; },
    mitschnittStopp: async (name) => { log.gestoppt++; log.stoppName = name; },
    ...studio,
  };
  const ohr = new Ohr({
    studio: st, jetzt: () => 1_700_000_000_000 + log.astra.length * 1000, setzeTimer: (f, ms) => { const t = { f, ms }; log.timer.push(t); return t; }, loescheTimer: () => {},
    astra: async (a, frist) => { log.astra.push({ frage: a.frage, system: a.system, bytes: a.mp3.length, frist }); return (antwort ?? (() => ({ text: 'Kick dominates. Cut the low mids.', kosten: 0.12 })))(log.astra.length, frist); },
    kodiere: async () => Buffer.alloc(1000, 1), schneide: schneideEnde, loescheDatei: (f) => { log.geloescht.push(f); }, ...rest,
  });
  return { ohr, log, datei, opt: { intervallS: intervall, fensterS: fenster, budgetUsd: 3, phrase: false } };
}
const abwarten = () => new Promise((ok) => setImmediate(ok));

test('one cycle cuts the window, asks with context and stores the answer with the real cost', async () => {
  const { ohr, log, opt } = bau();
  assert.deepEqual(await ohr.start(opt), { ok: true, mitschnitt: 'vorhanden' });
  const e = await ohr.tick();
  assert.equal(e.nr, 1); assert.equal(e.antwort, 'Kick dominates. Cut the low mids.');
  assert.equal(e.kosten_usd, 0.12); assert.equal(e.kosten_quelle, 'openrouter'); assert.equal(e.fenster_s, 4); assert.equal(e.takt, 5);
  assert.match(log.astra[0].frage, /Drop: kick and bass/); assert.match(log.astra[0].frage, /last 4 seconds/); assert.match(log.astra[0].frage, /bar 5, 120 BPM/);
  assert.equal(log.astra[0].bytes, 1000);
  const l = ohr.lesen(0);
  assert.equal(l.eintraege.length, 1); assert.equal(l.ausgegeben_usd, 0.12); assert.equal(l.letzte_nr, 1);
  assert.equal(ohr.lesen(1).eintraege.length, 0, 'seit returns only newer entries');
  await ohr.stopp();
});

test('without a cost from OpenRouter the estimate per minute is counted', async () => {
  const { ohr, opt } = bau({ antwort: () => ({ text: 'ok' }), fenster: 6 });
  await ohr.start(opt);
  const e = await ohr.tick();
  assert.equal(e.kosten_quelle, 'schaetzung'); assert.ok(Math.abs(e.kosten_usd - 0.15 * 6 / 60) < 1e-9);
  await ohr.stopp();
});

test('the budget stops the listener before a request would pass the cap, and a new start is refused', async () => {
  const { ohr, log, opt } = bau({ antwort: () => ({ text: 'a', kosten: 0.14 }) });
  await ohr.start({ ...opt, budgetUsd: 0.3 });
  assert.ok(await ohr.tick());                        // 0.14 spent; the next one is estimated at the last real cost: 0.28 <= 0.3
  assert.ok(await ohr.tick());                        // 0.28 spent
  assert.equal(await ohr.tick(), null);               // 0.28 + 0.14 would pass 0.3
  assert.equal(log.astra.length, 2, 'no third request was made');
  assert.equal(ohr.laeuft, false); assert.equal(ohr.lesen(0).beendet_wegen, 'budget_erreicht');
  assert.ok(ohr.ausgegebenUsd <= 0.3);
  const r = await ohrLauf(ohr, { aktion: 'start', budget_usd: 0.3 });
  assert.equal(r.code, 409); assert.equal(r.j.fehler, 'budget_erreicht');
  assert.equal((await ohrLauf(ohr, { aktion: 'start', budget_usd: 3 })).code, 200, 'a higher cap is the human\'s choice and starts again');
  await ohr.stopp();
});

test('never more than one request in flight: a tick that finds one running is skipped', async () => {
  let frei; const warte = new Promise((ok) => { frei = ok; });
  const { ohr, log, opt } = bau({ antwort: () => warte.then(() => ({ text: 'late', kosten: 0.01 })) });
  await ohr.start(opt);
  const erste = ohr.tick();
  await abwarten(); await abwarten();
  assert.equal(await ohr.tick(), null);
  assert.equal(ohr.uebersprungen, 1); assert.equal(log.astra.length, 1);
  frei(); assert.equal((await erste).antwort, 'late');
  await ohr.stopp();
});

test('a request that does not answer in time is aborted, counted at the estimate, and the listener goes on', async () => {
  const { ohr, log, opt } = bau({ antwort: (n, frist) => new Promise((_, nein) => { frist.addEventListener('abort', () => nein(new Error('aborted'))); }) });
  await ohr.start(opt);
  const t = ohr.tick();
  for (let i = 0; i < 20 && !log.timer.some((x) => x.ms === 90000); i++) await abwarten();
  log.timer.find((x) => x.ms === 90000).f();          // the deadline fires
  const e = await t;
  assert.match(e.fehler, /^timeout/); assert.equal(e.kosten_quelle, 'schaetzung'); assert.ok(e.kosten_usd > 0);
  assert.equal(ohr.laeuft, true);
  await ohr.stopp();
});

test('three failures in a row end the listener; an error text carries no key', async () => {
  const { ohr, opt } = bau({ antwort: () => { throw new Error('astra http 500: boom Bearer sk-or-v1-secretsecret123'); } });
  await ohr.start(opt);
  for (let i = 0; i < 3; i++) await ohr.tick();
  const l = ohr.lesen(0);
  assert.equal(l.beendet_wegen, 'fehler_serie'); assert.equal(l.eintraege.length, 3); assert.equal(l.ausgegeben_usd, 0);
  assert.ok(!JSON.stringify(l).includes('secretsecret123'));
});

test('a silent window is not sent', async () => {
  const { ohr, log, opt } = bau({ still: true });
  await ohr.start(opt);
  assert.equal(await ohr.tick(), null);
  assert.equal(log.astra.length, 0); assert.equal(ohr.uebersprungen, 1);
  await ohr.stopp();
});

test('mirroring: the first answer line becomes the announcement line and is not taken for the section afterwards', async () => {
  let ansage = 'Break: pads in';
  const { ohr, log, opt } = bau({ studio: { ansage: async () => ansage } });
  await ohr.start({ ...opt, spiegeln: true });
  await ohr.tick();
  assert.deepEqual(log.ansagen, ['Astra: Kick dominates. Cut the low mids.']);
  ansage = log.ansagen[0];                            // the page now shows the mirrored line
  await ohr.tick();
  assert.match(log.astra[1].frage, /section \(last announcement of the player\): Break: pads in/);
  await ohr.stopp();
});

test('it starts its own recording when none runs and removes it again at stopp (only its own files)', async () => {
  const { ohr, log, opt, datei } = bau();
  let laeuft = false;
  const stand = async () => ({ laeuft, dateien: laeuft ? [datei.replace('live', `${log.gestartet[0]}-01`), datei.replace('live', `${log.gestartet[0]}-02`), '/elsewhere/set.wav'] : [] });
  const o2 = new Ohr({ ...ohr.d, studio: { ...ohr.d.studio, mitschnittStand: stand, mitschnittStart: async (n) => { log.gestartet.push(n); laeuft = true; return { ok: true }; } } });
  const r = await o2.start(opt);
  assert.equal(r.mitschnitt, 'eigener'); assert.match(log.gestartet[0], /^ohr-\d{8}\d{6}$/);
  await o2.stopp();
  assert.equal(log.gestoppt, 1);
  assert.equal(log.stoppName, log.gestartet[0], 'the stop names the own recording, so the page server never ends another one');
  assert.ok(log.geloescht.every((f) => path.basename(f).startsWith('ohr-')), `deleted only ohr- files: ${log.geloescht}`);
  assert.ok(!log.geloescht.includes('/elsewhere/set.wav'));
  // the start sidecar the recorder writes beside every WAV goes with it
  for (const nr of ['01', '02']) {
    const wav = log.geloescht.find((f) => f.endsWith(`${log.gestartet[0]}-${nr}.wav`));
    assert.ok(wav, `wav ${nr} deleted`);
    assert.ok(log.geloescht.includes(`${wav}.start.json`), `${wav}.start.json deleted: ${log.geloescht}`);
  }
});

test('a recording that already runs is reused and never stopped', async () => {
  const { ohr, log, opt } = bau();
  assert.equal((await ohr.start(opt)).mitschnitt, 'vorhanden');
  await ohr.stopp();
  assert.equal(log.gestartet.length, 0); assert.equal(log.gestoppt, 0);
});

test('schedule: the first window comes after a second on a running recording, then every intervall_s; the phrase boundary is awaited when it is near', async () => {
  const { ohr, log, opt } = bau({ intervall: 40, studio: { lage: async () => ({ uhr: { takt: 4, bpm: 120, beat: 14, naechste_phrase_takt: 5 } }) } });
  await ohr.start({ ...opt, phrase: true });
  assert.equal(log.timer[0].ms, 1000);
  log.timer[0].f();                                   // the timer fires: a tick runs; the boundary is 2 beats = 1000 ms away
  for (let i = 0; i < 50 && !log.timer.some((x) => x.ms === 1000 && x !== log.timer[0]); i++) await abwarten();
  const warte = log.timer.find((x) => x.ms === 1000 && x !== log.timer[0]);
  assert.ok(warte, 'it waits for the phrase boundary');
  assert.equal(log.astra.length, 0, 'nothing is asked before the boundary');
  warte.f();
  for (let i = 0; i < 100 && log.astra.length === 0; i++) await abwarten();
  assert.equal(log.astra.length, 1); assert.ok(log.timer.some((x) => x.ms === 40000), 'the next cycle is planned in intervall_s');
  await ohr.stopp();
});

test('a far phrase boundary is not awaited', async () => {
  const { ohr, log, opt } = bau({ studio: { lage: async () => ({ uhr: { takt: 4, bpm: 60, beat: 4, naechste_phrase_takt: 9 } }) } });   // 28 beats at 60 BPM = 28 s away
  await ohr.start({ ...opt, phrase: true });
  assert.ok(await ohr.tick());
  assert.ok(!log.timer.some((x) => x.ms === 28000));
  await ohr.stopp();
});

test('the tool: start, lesen and stopp answer the documented shapes', async () => {
  const { ohr, opt } = bau({ antwort: () => ({ text: 'hello', kosten: 0.05 }) });
  assert.deepEqual(await ohrLauf(ohr, { aktion: 'bogus' }), { code: 400, j: { fehler: 'aktion_unbekannt', text: 'aktion must be one of start, stopp, lesen' } });
  const s = await ohrLauf(ohr, { aktion: 'start', intervall_s: opt.intervallS, fenster_s: 4, budget_usd: 1 });
  assert.equal(s.code, 200); assert.equal(s.j.mitschnitt, 'vorhanden'); assert.equal(s.j.budget_usd, 1);
  assert.equal((await ohrLauf(ohr, { aktion: 'start' })).code, 409);
  await ohr.tick();
  const l = await ohrLauf(ohr, {});
  assert.equal(l.j.laeuft, true); assert.equal(l.j.eintraege[0].antwort, 'hello'); assert.equal((await ohrLauf(ohr, { seit: l.j.letzte_nr })).j.eintraege.length, 0);
  const x = await ohrLauf(ohr, { aktion: 'stopp' });
  assert.equal(x.j.war, true); assert.equal(x.j.laeuft, false); assert.equal(x.j.eintraege, undefined);
});

// ---- the real call against the mocked endpoint ----

test('astraRuf sends the key and the audio as astra-ohr does, and reads text and real cost', async () => {
  astraAntwort = () => [200, { model: 'openai/mock', choices: [{ message: { content: 'Mock heard a kick.' } }], usage: { cost: 0.0421 } }];
  const r = await astraRuf({ mp3: Buffer.from('MP3DATA'), frage: 'what?', system: 'sys' }, AbortSignal.timeout(5000));
  assert.deepEqual(r, { text: 'Mock heard a kick.', kosten: 0.0421, modell: 'openai/mock' });
  const g = astraGesehen.at(-1);
  assert.equal(g.auth, `Bearer ${SCHLUESSEL}`);
  assert.equal(g.body.model, 'openai/gpt-6.3-astra'); assert.deepEqual(g.body.usage, { include: true });
  const u = g.body.messages[1].content;
  assert.deepEqual(u[0], { type: 'text', text: 'what?' });
  assert.deepEqual(u[1], { type: 'input_audio', input_audio: { data: Buffer.from('MP3DATA').toString('base64'), format: 'mp3' } });
});

test('astraRuf: an HTTP error and a hung server end in an error without the key', async () => {
  astraAntwort = () => [500, { error: { message: `upstream down for Bearer ${SCHLUESSEL}` } }];
  await assert.rejects(astraRuf({ mp3: Buffer.from('x'), frage: 'q', system: 's' }, AbortSignal.timeout(5000)), (e) => /http 500/.test(e.message) && !e.message.includes(SCHLUESSEL));
  const frist = new AbortController(); frist.abort();
  await assert.rejects(astraRuf({ mp3: Buffer.from('x'), frage: 'q', system: 's' }, frist.signal));
});

test('kodiereMp3 encodes a cut with ffmpeg (skipped where ffmpeg is missing)', async (t) => {
  const { status } = (await import('node:child_process')).spawnSync('ffmpeg', ['-version']);
  if (status !== 0) return t.skip('no ffmpeg');
  const d = tmp(), f = path.join(d, 'a.wav'); schreibeWav(f, 2);
  const mp3 = await kodiereMp3(schneideEnde([f], 2));
  assert.ok(mp3.length > 1000 && (mp3[0] === 0xff || mp3.toString('latin1', 0, 3) === 'ID3'));
});

// ---- review fixes ----

test('stopp does not stop a recording of someone else that runs after the own one ended', async () => {
  const { ohr, log, opt, datei } = bau();
  let stand = { laeuft: false, dateien: [] };
  const o2 = new Ohr({ ...ohr.d, studio: { ...ohr.d.studio, mitschnittStand: async () => stand, mitschnittStart: async (n) => { log.gestartet.push(n); stand = { laeuft: true, dateien: [datei.replace('live', `${n}-01`)] }; return { ok: true }; } } });
  await o2.start(opt);
  stand = { laeuft: true, dateien: ['/x/andreas-set.wav'] };   // the human stopped REC MIX and started his own
  await o2.stopp();
  assert.equal(log.gestoppt, 0, 'the foreign recording keeps running');
});

test('the tool clamps intervall_s, fenster_s and budget_usd to the promised ranges', async () => {
  const { ohr } = bau();
  const r = await ohrLauf(ohr, { aktion: 'start', intervall_s: 0.2, fenster_s: 5000, budget_usd: 1000 });
  assert.equal(r.j.intervall_s, 20); assert.equal(r.j.fenster_s, 180); assert.equal(r.j.budget_usd, 10);
  await ohr.stopp();
  const r2 = await ohrLauf(ohr, { aktion: 'start', budget_usd: 0.1, intervall_s: NaN });
  assert.equal(r2.j.budget_usd, 0.2); assert.equal(r2.j.intervall_s, 60);
  await ohr.stopp();
});

test('stopp then start while a request is in flight leaves one timer chain and the period is intervall_s', async () => {
  const { ohr, log, opt } = bau({ intervall: 40 });
  await ohr.start(opt);
  const alt = log.timer[0];
  await ohr.stopp();
  await ohr.start(opt);
  const neu = log.timer[log.timer.length - 1];
  const vorher = log.timer.length;
  alt.f();                                            // the timer of the ended session fires late: it does nothing
  await abwarten();
  assert.equal(log.timer.length, vorher);
  neu.f();                                            // the next cycle is planned at once, not after the request
  assert.ok(log.timer.some((x, i) => i >= vorher && x.ms === 40000));
  await ohr.stopp();
});

test('a set recorded over the ear recording: the ear deletes its own files (seen or not), keeps listening on the set and never stops it', async () => {
  for (const mitTick of [true, false]) {
    const { ohr, log, opt } = bau();
    const d = tmp(), set = path.join(d, 'set.wav');
    let stand = { laeuft: false, dateien: [] };
    const o2 = new Ohr({ ...ohr.d, loescheDatei: (f) => fs.rmSync(f, { force: true }), studio: { ...ohr.d.studio, mitschnittStand: async () => stand,
      mitschnittStart: async (n) => {
        for (const x of [`${n}-01.wav`, `${n}-02.wav`, `${n}.segmente.json`, `${n}.wav.log`]) fs.writeFileSync(path.join(d, x), 'x');
        stand = { laeuft: true, dateien: [path.join(d, `${n}-01.wav`)] };
        return { ok: true, datei: path.join(d, `${n}.wav`) };
      } } });
    await o2.start(opt);
    schreibeWav(set, 10, { offen: true });
    stand = { laeuft: true, dateien: [set] };   // the ear recording made way
    if (mitTick) {
      assert.ok((await o2.tick())?.antwort, 'keeps listening');
      assert.deepEqual(fs.readdirSync(d), ['set.wav'], 'own files are gone at once');
    }
    await o2.stopp();
    assert.equal(log.gestoppt, 0);
    assert.deepEqual(fs.readdirSync(d), ['set.wav']);
  }
});

test('an own recording keeps enough closed files for the window', async () => {
  const { ohr, log, opt, datei } = bau();
  const fs = ['01', '02', '03', '04', '05', '06'].map((n) => datei.replace('live', `ohr-x-${n}`));
  const o2 = new Ohr({ ...ohr.d, studio: { ...ohr.d.studio, mitschnittStand: async () => ({ laeuft: true, dateien: fs }) } });
  o2.eigeneAufnahme = 'ohr-x'; o2.opt = { ...opt, fensterS: 150 };
  o2.raeumeGeschlossene(fs);
  assert.deepEqual(log.geloescht, fs.slice(0, 2));   // 150 s = 3 files + the open one stay (4 of 6)
});
