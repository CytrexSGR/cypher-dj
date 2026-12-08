// Live streaming, task 21: the OBS routes of the /sendung area on the real Router against the fake obs-websocket server of task 20, the owner switch for an
// agent's OBS stream start, the secret rules, and the OBS card of the Broadcast page on the DOM stand-in. Port 0 only, no real OBS, no systemd, no core.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { GRUND_TEXT } from '../http/reasons.ts';
import { fakeObs } from '../../sendung/tests/fakes/obs_ws.mjs';
import { element } from './support/dom_mock.mjs';
import { HAND, ICE, PW, stapel } from './support/sendung_stack.mjs';
import { baueSeite } from '../public/sendung/sendung.js';
import * as modell from '../public/sendung/model.js';

const OBS_PW = 'Obs-Geheim-5521';
const OBS_TEXT = 'an agent may not start the OBS stream; the owner allows it with the OBS switch in the Broadcast page';

/** A stack with a fake OBS; the page points the area at it (page routes only). */
async function bau(t, opt = {}) {
  const obs = await fakeObs(opt);
  t.after(() => obs.stopp());
  const s = await stapel(t);
  const r = await s.post('/sendung/obs/einstellung', { adresse: obs.adresse });
  assert.equal(r.code, 200, r.text);
  return { s, obs };
}
const ohneGeheimnis = (s, ...antworten) => {
  const alles = JSON.stringify([s.log, ...antworten.map((r) => r.text)]);
  for (const g of [OBS_PW, PW]) assert.ok(!alles.includes(g), 'a secret leaked into an answer or the log');
};
/** The requests the fake saw, without the GetVersion each login sends. */
const anfragen = (obs) => obs.anfragen.map((a) => a.requestType).filter((n) => n !== 'GetVersion');

test('GET /sendung/obs reads the connection, the version, the scenes and the two outputs, and is open to the agent', async (t) => {
  const { s, obs } = await bau(t);
  for (const kopf of [undefined, HAND]) {
    const r = await s.get('/sendung/obs', kopf);
    assert.equal(r.code, 200, r.text);
    assert.deepEqual(r.j, {
      verbunden: true, adresse: `ws://${obs.adresse}`, passwort_gesetzt: false, agent_darf_obs_senden: false, version: '30.0.2', rpc_version: 1,
      szene: 'Main', szenen: ['Main', 'Break'], sendung: { aktiv: false, wiederverbindet: false }, aufnahme: { aktiv: false, pausiert: false },
    });
  }
  assert.equal(obs.verbindungen, 1, 'one connection is kept for both calls');
});

test('an OBS that cannot be reached answers 200 with verbunden false and the reason, not an error status', async (t) => {
  const obs = await fakeObs();
  const adresse = obs.adresse;
  await obs.stopp();
  const s = await stapel(t);
  assert.equal((await s.post('/sendung/obs/einstellung', { adresse })).code, 200);
  const r = await s.get('/sendung/obs');
  assert.equal(r.code, 200, r.text);
  assert.equal(r.j.verbunden, false);
  assert.equal(r.j.grund, 'obs_nicht_erreichbar');
  assert.equal(r.j.text, GRUND_TEXT.obs_nicht_erreichbar);
  assert.equal(r.j.szenen, undefined);
  // the writing routes refuse with the status of the reason
  const w = await s.post('/sendung/obs/szene', { name: 'Main' });
  assert.deepEqual([w.code, w.j.grund], [502, 'obs_nicht_erreichbar']);
});

test('start and stop of the OBS stream map to StartStream and StopStream; a second start and a stop of a stopped one are refused', async (t) => {
  const { s, obs } = await bau(t);
  let r = await s.post('/sendung/obs/sendung', { an: true });
  assert.deepEqual([r.code, r.j], [200, { ok: true, aktiv: true }]);
  assert.equal(obs.zustand.stream, true);
  assert.equal((await s.get('/sendung/obs')).j.sendung.aktiv, true);
  r = await s.post('/sendung/obs/sendung', { an: true });
  assert.deepEqual([r.code, r.j.grund, r.j.fehler], [409, 'obs_ausgabe_laeuft', 'obs_ausgabe_laeuft']);
  assert.equal(r.j.text, GRUND_TEXT.obs_ausgabe_laeuft);
  r = await s.post('/sendung/obs/sendung', { an: false });
  assert.deepEqual([r.code, r.j], [200, { ok: true, aktiv: false }]);
  r = await s.post('/sendung/obs/sendung', { an: false });
  assert.deepEqual([r.code, r.j.grund], [409, 'obs_ausgabe_laeuft_nicht']);
  assert.deepEqual(anfragen(obs).filter((n) => n.endsWith('Stream') && n !== 'GetStreamStatus'), ['StartStream', 'StartStream', 'StopStream', 'StopStream']);
});

test('recording: start, stop with the base name of the file only, the same refusals', async (t) => {
  const { s, obs } = await bau(t);
  let r = await s.post('/sendung/obs/aufnahme', { an: true });
  assert.deepEqual([r.code, r.j], [200, { ok: true, aktiv: true }]);
  assert.equal(obs.zustand.aufnahme, true);
  r = await s.post('/sendung/obs/aufnahme', { an: true });
  assert.deepEqual([r.code, r.j.grund], [409, 'obs_ausgabe_laeuft']);
  r = await s.post('/sendung/obs/aufnahme', { an: false });
  assert.deepEqual([r.code, r.j], [200, { ok: true, aktiv: false, datei: 'aufnahme.mkv' }]);
  assert.ok(!r.text.includes('/fake'), 'the folder of the file is the owner\'s');
  r = await s.post('/sendung/obs/aufnahme', { an: false });
  assert.deepEqual([r.code, r.j.grund], [409, 'obs_ausgabe_laeuft_nicht']);
});

test('scene change: a known scene is switched, an unknown one is obs_szene_unbekannt, a wrong body is argument_ungueltig', async (t) => {
  const { s, obs } = await bau(t);
  let r = await s.post('/sendung/obs/szene', { name: 'Break' });
  assert.deepEqual([r.code, r.j], [200, { ok: true, szene: 'Break' }]);
  assert.equal(obs.zustand.szene, 'Break');
  assert.equal((await s.get('/sendung/obs')).j.szene, 'Break');
  r = await s.post('/sendung/obs/szene', { name: 'Nope' });
  assert.deepEqual([r.code, r.j.grund], [404, 'obs_szene_unbekannt']);
  assert.equal(obs.zustand.szene, 'Break', 'the scene did not change');
  for (const body of [{}, { name: '' }, { name: 5 }]) {
    r = await s.post('/sendung/obs/szene', body);
    assert.deepEqual([r.code, r.j.grund], [400, 'argument_ungueltig'], JSON.stringify(body));
  }
});

test('a body of the wrong shape is refused before OBS is asked', async (t) => {
  const { s, obs } = await bau(t);
  for (const pfad of ['/sendung/obs/sendung', '/sendung/obs/aufnahme']) {
    for (const body of [{}, { an: 'ja' }, { an: 1 }, { an: null }]) {
      const r = await s.post(pfad, body);
      assert.deepEqual([r.code, r.j.grund], [400, 'argument_ungueltig'], `${pfad} ${JSON.stringify(body)}`);
    }
  }
  const r = await s.postRoh('/sendung/obs/sendung', '{kaputt');
  assert.deepEqual([r.code, r.j.grund], [400, 'json']);
  assert.deepEqual(anfragen(obs), [], 'no request reached OBS');
});

// ---- the owner switch ------------------------------------------------------------------------------------------------------------------------------

test('an agent may not start the OBS stream by default: obs_agent_gesperrt with the OBS text, and OBS is never asked', async (t) => {
  const { s, obs } = await bau(t);
  const r = await s.post('/sendung/obs/sendung', { an: true }, HAND);
  assert.deepEqual([r.code, r.j.grund, r.j.fehler], [403, 'obs_agent_gesperrt', 'obs_agent_gesperrt']);
  assert.equal(r.j.text, OBS_TEXT);
  assert.equal(GRUND_TEXT.obs_agent_gesperrt, OBS_TEXT);
  assert.notEqual(r.j.text, GRUND_TEXT.sendung_agent_gesperrt, 'not the per-target text');
  assert.doesNotMatch(r.j.text, /target/);
  assert.equal(obs.zustand.stream, false);
  assert.deepEqual(anfragen(obs), []);
  assert.equal(obs.versuche, 0, 'the gate comes before any connection');
});

test('the page allows it with the switch, then the agent may start; the switch survives a page restart; the agent cannot set it', async (t) => {
  const { s, obs } = await bau(t);
  // the agent cannot set the switch or the address
  for (const body of [{ agent_darf_obs_senden: true }, { adresse: '127.0.0.1:4455' }]) {
    const r = await s.post('/sendung/obs/einstellung', body, HAND);
    assert.deepEqual([r.code, r.j.grund], [403, 'nur_andreas'], JSON.stringify(body));
  }
  assert.equal((await s.post('/sendung/obs/sendung', { an: true }, HAND)).j.grund, 'obs_agent_gesperrt');
  // the page sets it
  const e = await s.post('/sendung/obs/einstellung', { agent_darf_obs_senden: true });
  assert.deepEqual([e.code, e.j.ok, e.j.agent_darf_obs_senden], [200, true, true]);
  assert.equal(e.j.adresse, `ws://${obs.adresse}`, 'the address stays');
  assert.equal((await s.get('/sendung/obs')).j.agent_darf_obs_senden, true);
  const r = await s.post('/sendung/obs/sendung', { an: true }, HAND);
  assert.deepEqual([r.code, r.j], [200, { ok: true, aktiv: true }]);
  // a page server over the same folders reads it back from obs.json
  const s2 = await stapel(t, { ordner: s.d });
  assert.equal((await s2.get('/sendung/obs')).j.agent_darf_obs_senden, true);
  const datei = JSON.parse(fs.readFileSync(path.join(s.konfig, 'obs.json'), 'utf8'));
  assert.deepEqual(datei, { adresse: `ws://${obs.adresse}`, agent_darf_obs_senden: true });
  // and the page can switch it off again
  assert.equal((await s.post('/sendung/obs/einstellung', { agent_darf_obs_senden: false })).j.agent_darf_obs_senden, false);
  assert.equal((await s.post('/sendung/obs/sendung', { an: false }, HAND)).code, 200, 'stop was never gated');
  assert.equal((await s.post('/sendung/obs/sendung', { an: true }, HAND)).j.grund, 'obs_agent_gesperrt');
});

test('the gate is for the start only: an agent may stop the OBS stream, start and stop a recording and switch the scene without the switch', async (t) => {
  const { s, obs } = await bau(t);
  assert.equal((await s.post('/sendung/obs/sendung', { an: true })).code, 200);   // the page starts it
  assert.equal((await s.post('/sendung/obs/sendung', { an: false }, HAND)).code, 200);
  assert.equal(obs.zustand.stream, false);
  assert.equal((await s.post('/sendung/obs/aufnahme', { an: true }, HAND)).code, 200);
  assert.equal((await s.post('/sendung/obs/aufnahme', { an: false }, HAND)).code, 200);
  assert.equal((await s.post('/sendung/obs/szene', { name: 'Break' }, HAND)).code, 200);
  assert.equal((await s.get('/sendung/obs', HAND)).code, 200);
});

test('a refused agent start for a public Icecast target still answers sendung_agent_gesperrt with the per-target text', async (t) => {
  const { s } = await bau(t);
  assert.equal((await s.post('/sendung/ziel', { ziel: { ...ICE, name: 'radio', host: 'radio.example.org', mount: '/radio.mp3' }, neu: true })).code, 200);
  assert.equal((await s.post('/sendung/geheimnis', { ziel: 'radio', art: 'quelle', wert: PW })).code, 200);
  assert.equal((await s.post('/sendung/obs/einstellung', { agent_darf_obs_senden: true })).code, 200);   // the OBS switch does not open a target
  const r = await s.post('/sendung/start', { ziele: ['radio'] }, HAND);
  assert.deepEqual([r.code, r.j.grund], [403, 'sendung_agent_gesperrt']);
  assert.equal(r.j.text, GRUND_TEXT.sendung_agent_gesperrt);
  assert.match(r.j.text, /this target/);
  assert.notEqual(r.j.text, OBS_TEXT);
});

// ---- address, password, secrets --------------------------------------------------------------------------------------------------------------------

test('the address: default, validation, normalisation, and a change moves the area to the new OBS', async (t) => {
  const s = await stapel(t);
  let r = await s.get('/sendung/obs');
  assert.equal(r.j.adresse, 'ws://127.0.0.1:4455', 'default address');
  assert.equal(r.j.agent_darf_obs_senden, false);
  for (const adresse of ['', 5, null, 'ws://', 'ws://host:99999', 'http://host:4455', 'host:4455/path', 'user@host:4455', 'a b:4455', 'ws://host:4455?x=1']) {
    r = await s.post('/sendung/obs/einstellung', { adresse });
    assert.deepEqual([r.code, r.j.grund], [400, 'argument_ungueltig'], JSON.stringify(adresse));
  }
  r = await s.post('/sendung/obs/einstellung', { agent_darf_obs_senden: 'ja' });
  assert.deepEqual([r.code, r.j.grund], [400, 'argument_ungueltig']);
  r = await s.post('/sendung/obs/einstellung', {});
  assert.deepEqual([r.code, r.j.grund], [400, 'argument_ungueltig'], 'nothing to change');
  const a = await fakeObs({ szenen: ['Eins'] });
  const b = await fakeObs({ szenen: ['Zwei'] });
  t.after(() => Promise.all([a.stopp(), b.stopp()]));
  r = await s.post('/sendung/obs/einstellung', { adresse: a.adresse });
  assert.equal(r.j.adresse, `ws://${a.adresse}`);
  assert.deepEqual((await s.get('/sendung/obs')).j.szenen, ['Eins']);
  r = await s.post('/sendung/obs/einstellung', { adresse: `ws://${b.adresse}` });
  assert.equal(r.j.adresse, `ws://${b.adresse}`);
  assert.deepEqual((await s.get('/sendung/obs')).j.szenen, ['Zwei']);
});

test('the OBS password: set from the page, used for the login, never returned; a wrong one is obs_anmeldung_abgelehnt', async (t) => {
  const { s, obs } = await bau(t, { passwort: OBS_PW });
  // no password yet: OBS asks for one
  let r = await s.get('/sendung/obs');
  assert.deepEqual([r.code, r.j.verbunden, r.j.grund, r.j.passwort_gesetzt], [200, false, 'obs_anmeldung_abgelehnt', false]);
  r = await s.post('/sendung/obs/szene', { name: 'Main' });
  assert.deepEqual([r.code, r.j.grund], [502, 'obs_anmeldung_abgelehnt']);
  // a wrong password
  let w = await s.post('/sendung/geheimnis', { art: 'obs', wert: 'falsch-falsch' });
  assert.equal(w.code, 200, w.text);
  r = await s.get('/sendung/obs');
  assert.deepEqual([r.j.verbunden, r.j.grund, r.j.passwort_gesetzt], [false, 'obs_anmeldung_abgelehnt', true]);
  // the right one: the area logs in again at once (the old client is dropped)
  w = await s.post('/sendung/geheimnis', { art: 'obs', wert: OBS_PW });
  assert.deepEqual([w.code, w.j.ok, w.j.art, w.j.gesetzt], [200, true, 'obs', true]);
  assert.ok(!w.text.includes(OBS_PW));
  r = await s.get('/sendung/obs');
  assert.deepEqual([r.j.verbunden, r.j.passwort_gesetzt], [true, true]);
  assert.ok(!r.text.includes(OBS_PW));
  assert.ok(obs.verbindungen >= 1);
  // the agent cannot set or remove it
  for (const pfad of ['/sendung/geheimnis', '/sendung/geheimnis/loeschen']) {
    const x = await s.post(pfad, { art: 'obs', wert: 'x' }, HAND);
    assert.deepEqual([x.code, x.j.grund], [403, 'nur_andreas'], pfad);
  }
  // removing it: the next call is refused again
  const l = await s.post('/sendung/geheimnis/loeschen', { art: 'obs' });
  assert.equal(l.code, 200);
  r = await s.get('/sendung/obs');
  assert.deepEqual([r.j.verbunden, r.j.grund, r.j.passwort_gesetzt], [false, 'obs_anmeldung_abgelehnt', false]);
  ohneGeheimnis(s, r, w);
});

test('no route answers the OBS password and no log line carries it, also not the Identify body the fake saw in clear', async (t) => {
  const { s, obs } = await bau(t, { passwort: OBS_PW });
  assert.equal((await s.post('/sendung/geheimnis', { art: 'obs', wert: OBS_PW })).code, 200);
  const antworten = [
    await s.get('/sendung/obs'), await s.get('/sendung/ziele'), await s.get('/sendung/stand'),
    await s.post('/sendung/obs/szene', { name: 'Nope' }), await s.post('/sendung/obs/sendung', { an: true }, HAND),
    await s.post('/sendung/obs/einstellung', { adresse: 'user:pass@host' }),
  ];
  ohneGeheimnis(s, ...antworten);
  assert.ok(!JSON.stringify(obs.identifiziert).includes(OBS_PW), 'the login sent the hash, not the password');
  assert.ok(obs.identifiziert.length >= 1 && typeof obs.identifiziert[0].authentication === 'string');
});

test('OBS going away: the next read says so, and the area connects again when OBS is back on the same address', async (t) => {
  const { s, obs } = await bau(t);
  assert.equal((await s.get('/sendung/obs')).j.verbunden, true);
  obs.kappe();
  await new Promise((ok) => setTimeout(ok, 50));
  const r = await s.get('/sendung/obs');
  // either the client has already re-established the connection by itself, or it reports the loss; never a hang or a crash
  assert.equal(r.code, 200);
  assert.ok(r.j.verbunden === true || r.j.grund === 'obs_nicht_erreichbar', r.text);
});

// ---- the page ---------------------------------------------------------------------------------------------------------------------------------------

function* baum(e) { yield e; for (const k of e.kinder ?? []) yield* baum(k); }
const rolle = (wurzel, r) => [...baum(wurzel)].find((e) => e.dataset?.rolle === r) ?? null;
const alle = (wurzel, r) => [...baum(wurzel)].filter((e) => e.dataset?.rolle === r);
const text = (wurzel) => [...baum(wurzel)].flatMap((e) => [e.textContent, e.value, e.title]).filter((x) => typeof x === 'string').join('\n');
const klick = async (e) => { for (const f of e.ereignisse.click ?? []) await f({ preventDefault() {}, target: e }); };
const aendere = async (e) => { for (const f of e.ereignisse.change ?? []) await f({ preventDefault() {}, target: e }); };

const OBS_STAND = {
  verbunden: true, adresse: 'ws://127.0.0.1:4455', passwort_gesetzt: false, agent_darf_obs_senden: false, version: '30.0.2', rpc_version: 1,
  szene: 'Main', szenen: ['Main', 'Break'], sendung: { aktiv: false, wiederverbindet: false }, aufnahme: { aktiv: false, pausiert: false },
};

/** A page with a recording API: `antwort` maps "GET /path" or "POST /path" to an answer. */
function seite(antwort = {}, o = {}) {
  const wurzel = { live: element('section'), ziele: element('section'), formular: element('section'), testserver: element('section'), meldung: element('p'),
    obs: element('section') };
  const aufrufe = [];
  const api = {
    async get(p) {
      aufrufe.push(['GET', p]);
      return antwort[`GET ${p}`] ?? { code: p === '/sendung/obs' ? 200 : 404, j: p === '/sendung/obs' ? OBS_STAND : null };
    },
    async post(p, b) { aufrufe.push(['POST', p, b]); return antwort[`POST ${p}`] ?? { code: 200, j: { ok: true } }; },
  };
  const gemerkt = { liste: o.entlassen ?? [] };
  const speicher = { lies: () => gemerkt.liste, schreibe: (l) => { gemerkt.liste = [...l]; } };
  const s = baueSeite({ doc: { createElement: (t) => element(t) }, wurzel, api, speicher, jetzt: () => new Date('2026-12-07T10:05:03.000Z') });
  return { s, wurzel, aufrufe, gemerkt };
}

test('the OBS card shows the connection, the scene, both outputs and their buttons', async () => {
  const { s, wurzel } = seite();
  await s.aktualisiereObs();
  const st = text(rolle(wurzel.obs, 'obs-status'));
  assert.match(st, /connected/i);
  assert.match(st, /30\.0\.2/);
  assert.match(st, /Main/);
  const wahl = rolle(wurzel.obs, 'obs-szene');
  assert.deepEqual(wahl.kinder.map((o) => o.value), ['Main', 'Break']);
  assert.equal(wahl.value, 'Main');
  assert.equal(rolle(wurzel.obs, 'obs-sendung-an').disabled, false);
  assert.equal(rolle(wurzel.obs, 'obs-sendung-aus').disabled, true);
  assert.equal(rolle(wurzel.obs, 'obs-aufnahme-an').disabled, false);
  assert.equal(rolle(wurzel.obs, 'obs-aufnahme-aus').disabled, true);
});

test('a running OBS stream flips the buttons; an OBS that is not there shows the reason and disables the controls', async () => {
  const laeuft = { ...OBS_STAND, sendung: { aktiv: true, wiederverbindet: false }, aufnahme: { aktiv: true, pausiert: false } };
  const a = seite({ 'GET /sendung/obs': { code: 200, j: laeuft } });
  await a.s.aktualisiereObs();
  assert.equal(rolle(a.wurzel.obs, 'obs-sendung-an').disabled, true);
  assert.equal(rolle(a.wurzel.obs, 'obs-sendung-aus').disabled, false);
  assert.equal(rolle(a.wurzel.obs, 'obs-aufnahme-aus').disabled, false);
  const weg = seite({ 'GET /sendung/obs': { code: 200, j: { verbunden: false, adresse: 'ws://127.0.0.1:4455', passwort_gesetzt: false,
    agent_darf_obs_senden: false,
    grund: 'obs_nicht_erreichbar', text: GRUND_TEXT.obs_nicht_erreichbar } } });
  await weg.s.aktualisiereObs();
  assert.match(text(rolle(weg.wurzel.obs, 'obs-status')), /OBS could not be reached on the configured address/);
  assert.match(text(rolle(weg.wurzel.obs, 'obs-status')), /obs_nicht_erreichbar/);
  for (const r of ['obs-sendung-an', 'obs-sendung-aus', 'obs-aufnahme-an', 'obs-aufnahme-aus']) assert.equal(rolle(weg.wurzel.obs, r).disabled, true, r);
  assert.equal(rolle(weg.wurzel.obs, 'obs-szene').disabled, true);
  const keine = seite({ 'GET /sendung/obs': { code: 0, j: null } });
  await keine.s.aktualisiereObs();
  assert.match(text(rolle(keine.wurzel.obs, 'obs-status')), /not available/i);
});

test('the buttons post to the routes; a refusal shows its reason text', async () => {
  const { s, wurzel, aufrufe } = seite({
    'POST /sendung/obs/szene': { code: 404, j: { ok: false, grund: 'obs_szene_unbekannt', fehler: 'obs_szene_unbekannt' } },
  });
  await s.aktualisiereObs();
  await klick(rolle(wurzel.obs, 'obs-sendung-an'));
  await klick(rolle(wurzel.obs, 'obs-aufnahme-an'));
  const wahl = rolle(wurzel.obs, 'obs-szene');
  wahl.value = 'Break';
  await aendere(wahl);
  const posts = aufrufe.filter((a) => a[0] === 'POST').map((a) => [a[1], a[2]]);
  assert.deepEqual(posts, [['/sendung/obs/sendung', { an: true }], ['/sendung/obs/aufnahme', { an: true }], ['/sendung/obs/szene', { name: 'Break' }]]);
  assert.match(wurzel.meldung.textContent, /OBS has no scene with that name/);
  assert.equal(wurzel.meldung.className, 'meldung fehler');
});

test('the rights hint stands beside the OBS stream start, is dismissible under its own entry and never blocks the start', async () => {
  const { s, wurzel, aufrufe, gemerkt } = seite();
  await s.aktualisiereObs();
  const hinweis = rolle(wurzel.obs, 'obs-hinweis');
  assert.ok(hinweis, 'the hint is there');
  assert.equal(text(hinweis).includes(modell.RECHTE_HINWEIS), true);
  assert.equal(rolle(wurzel.obs, 'obs-sendung-an').eltern, hinweis.eltern, 'hint and start button share a container');
  await klick(rolle(wurzel.obs, 'obs-sendung-an'));
  assert.ok(aufrufe.some((a) => a[1] === '/sendung/obs/sendung'), 'the start went out with the hint showing');
  await klick(rolle(wurzel.obs, 'obs-hinweis-weg'));
  assert.equal(rolle(wurzel.obs, 'obs-hinweis'), null, 'dismissed');
  assert.deepEqual(gemerkt.liste, ['@obs'], 'its own entry, which no target name can have');
  // a later page load with that entry stored does not show it
  const spaeter = seite({}, { entlassen: ['@obs'] });
  await spaeter.s.aktualisiereObs();
  assert.equal(rolle(spaeter.wurzel.obs, 'obs-hinweis'), null);
  // a target that is called obs is not dismissed by it
  assert.equal(modell.hinweisNoetig({ name: 'obs', host: 'radio.example.org' }, ['@obs']), true);
});

test('settings: the address and the owner switch post to the settings route, the password goes in once and the field is cleared first', async () => {
  const { s, wurzel, aufrufe } = seite();
  await s.aktualisiereObs();
  const adr = rolle(wurzel.obs, 'obs-adresse');
  assert.equal(adr.value, 'ws://127.0.0.1:4455');
  adr.value = '192.0.2.7:4455';
  await klick(rolle(wurzel.obs, 'obs-adresse-speichern'));
  const schalter = rolle(wurzel.obs, 'obs-agent');
  assert.equal(schalter.type, 'checkbox');
  assert.equal(schalter.checked, false);
  schalter.checked = true;
  await aendere(schalter);
  const feld = rolle(wurzel.obs, 'obs-passwort-wert');
  assert.equal(feld.type, 'password');
  feld.value = OBS_PW;
  let gesehen = null;
  const alt = [...aufrufe];
  await klick(rolle(wurzel.obs, 'obs-passwort-setzen'));
  gesehen = aufrufe.slice(alt.length);
  assert.equal(feld.value, '', 'the field is empty after the click');
  const posts = aufrufe.filter((a) => a[0] === 'POST').map((a) => [a[1], a[2]]);
  assert.deepEqual(posts, [
    ['/sendung/obs/einstellung', { adresse: '192.0.2.7:4455' }],
    ['/sendung/obs/einstellung', { agent_darf_obs_senden: true }],
    ['/sendung/geheimnis', { art: 'obs', wert: OBS_PW }],
  ]);
  assert.ok(gesehen.length >= 1);
  assert.ok(!text(wurzel.obs).includes(OBS_PW), 'no element holds the password');
  assert.ok(!JSON.stringify(wurzel.meldung).includes(OBS_PW));
});

test('the password state reads "set" or "not set", never a value, and Remove is for a set one only', async () => {
  const a = seite();
  await a.s.aktualisiereObs();
  assert.match(text(rolle(a.wurzel.obs, 'obs-passwort-stand')), /not set/);
  assert.equal(rolle(a.wurzel.obs, 'obs-passwort-loeschen').disabled, true);
  const b = seite({ 'GET /sendung/obs': { code: 200, j: { ...OBS_STAND, passwort_gesetzt: true } } });
  await b.s.aktualisiereObs();
  assert.match(text(rolle(b.wurzel.obs, 'obs-passwort-stand')), /^set$/m);
  assert.equal(rolle(b.wurzel.obs, 'obs-passwort-loeschen').disabled, false);
  await klick(rolle(b.wurzel.obs, 'obs-passwort-loeschen'));
  assert.deepEqual(b.aufrufe.filter((x) => x[0] === 'POST').map((x) => [x[1], x[2]]), [['/sendung/geheimnis/loeschen', { art: 'obs' }]]);
});

test('the page without an OBS container still builds (the card is optional like the title panel)', async () => {
  const wurzel = { live: element('section'), ziele: element('section'), formular: element('section'), testserver: element('section'), meldung: element('p') };
  const api = { get: async () => ({ code: 404, j: null }), post: async () => ({ code: 200, j: { ok: true } }) };
  const s = baueSeite({ doc: { createElement: (t) => element(t) }, wurzel, api, speicher: { lies: () => [], schreibe: () => {} }, jetzt: () => new Date() });
  await s.aktualisiereObs();
});

test('the page texts of the two OBS reasons match the server texts, and the page file has the OBS container', () => {
  assert.equal(modell.grundText('obs_agent_gesperrt'), GRUND_TEXT.obs_agent_gesperrt);
  assert.equal(modell.grundText('obs_anfrage_abgelehnt'), GRUND_TEXT.obs_anfrage_abgelehnt);
  const html = fs.readFileSync(new URL('../public/sendung/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="sendung-obs"/);
});

test('the page against the real area and the fake OBS: start the OBS stream, switch the scene, nothing leaks', async (t) => {
  const { s, obs } = await bau(t, { passwort: OBS_PW });
  const wurzel = { live: element('section'), ziele: element('section'), formular: element('section'), testserver: element('section'), meldung: element('p'),
    obs: element('section') };
  const api = {
    get: async (p) => { const r = await s.get(p); return { code: r.code, j: r.j }; },
    post: async (p, b) => { const r = await s.post(p, b); return { code: r.code, j: r.j }; },
  };
  const speicher = { lies: () => [], schreibe: () => {} };
  const seiteEcht = baueSeite({ doc: { createElement: (x) => element(x) }, wurzel, api, speicher, jetzt: () => new Date() });
  await seiteEcht.aktualisiereObs();
  assert.match(text(rolle(wurzel.obs, 'obs-status')), /obs_anmeldung_abgelehnt/);
  const feld = rolle(wurzel.obs, 'obs-passwort-wert');
  feld.value = OBS_PW;
  await klick(rolle(wurzel.obs, 'obs-passwort-setzen'));
  await seiteEcht.aktualisiereObs();
  assert.match(text(rolle(wurzel.obs, 'obs-status')), /connected/i);
  await klick(rolle(wurzel.obs, 'obs-sendung-an'));
  assert.equal(obs.zustand.stream, true);
  assert.equal(rolle(wurzel.obs, 'obs-sendung-aus').disabled, false);
  const wahl = rolle(wurzel.obs, 'obs-szene');
  wahl.value = 'Break';
  await aendere(wahl);
  assert.equal(obs.zustand.szene, 'Break');
  assert.equal(alle(wurzel.obs, 'obs-hinweis').length, 1);
  assert.ok(!text(wurzel.obs).includes(OBS_PW));
  assert.ok(!JSON.stringify(s.log).includes(OBS_PW));
});
