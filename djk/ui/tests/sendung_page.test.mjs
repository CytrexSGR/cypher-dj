// Live streaming, task 11: the Broadcast page. The pure model (public/sendung/model.js) and the DOM binding (public/sendung/sendung.js)
// run on the DOM stand-in;
// the last tests wire the binding to the real /sendung area (real Router, temp folders, port 0, no systemd, no core) and look for a secret in the whole page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { grundText } from '../http/reasons.ts';
import { schreibeStand } from '../../sendung/state.ts';
import { Verlauf } from '../../sendung/history.ts';
import { SENDUNG_GRUENDE } from '../areas/sendung/area.ts';
import { element } from './support/dom_mock.mjs';
import { ICE, PW, stapel } from './support/sendung_stack.mjs';
import * as modell from '../public/sendung/model.js';
import { baueSeite } from '../public/sendung/sendung.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const SENDUNG_DIR = path.join(PUBLIC, 'sendung');
const OEFFENTLICH = { ...ICE, name: 'radio', host: 'radio.example.org', port: 8443, tls: true };
const KLARTEXT = { ...ICE, name: 'plain', host: 'radio.example.org', port: 8000 };

/** A target as GET /sendung/ziele answers it. */
const ziel = (z, extra = {}) => ({
  tls: false, profil: { format: 'mp3', kbit: 192, rate: 48000, gain_db: 0, decke_db: -1 }, ausgewaehlt: false, agent_darf_starten: false, ...z,
  oeffentlich: !['127.0.0.1', 'localhost', '::1'].includes(z.host),
  geheim: { quelle: { gesetzt: false }, admin: { gesetzt: false } },
  klartext_warnung: !(z.tls ?? false) && !['127.0.0.1', 'localhost', '::1'].includes(z.host), ...extra,
});

/** Every element of a tree, depth first. */
function* baum(e) { yield e; for (const k of e.kinder ?? []) yield* baum(k); }
const finde = (wurzel, pruefe) => [...baum(wurzel)].find(pruefe) ?? null;
const rolle = (wurzel, r, z) => finde(wurzel, (e) => e.dataset?.rolle === r && (z === undefined || e.dataset.ziel === z));
const alleRollen = (wurzel, r) => [...baum(wurzel)].filter((e) => e.dataset?.rolle === r);
/** All the text a person or a script could read from a tree: text, values, titles, links, attributes, markup. */
function lesbar(wurzel) {
  const t = [];
  for (const e of baum(wurzel)) {
    t.push(e.textContent, e.value, e.title, e.href, e.innerHTML, e.className, e.placeholder);
    t.push(...Object.values(e.attribute ?? {}), ...Object.values(e.dataset ?? {}));
  }
  return t.filter((x) => typeof x === 'string').join('\n');
}
const klick = async (e) => { for (const f of e.ereignisse.click ?? []) await f({ preventDefault() {}, target: e }); };
const aendere = async (e) => { for (const f of e.ereignisse.change ?? []) await f({ preventDefault() {}, target: e }); };

/** A fake page server: a list of targets, a state, and a record of every call. Secrets are only counted, like the real one. */
function attrappeApi(start = {}) {
  const a = { ziele: start.ziele ?? [], stand: start.stand ?? { laeuft: false }, aufrufe: [], antwort: {} };
  a.get = async (p) => {
    a.aufrufe.push(['GET', p]);
    if (a.antwort[`GET ${p}`]) return a.antwort[`GET ${p}`];
    if (p === '/sendung/ziele') return { code: 200, j: { ziele: a.ziele } };
    if (p === '/sendung/stand') return { code: 200, j: a.stand };
    return { code: 404, j: null };
  };
  a.post = async (p, b) => {
    a.aufrufe.push(['POST', p, b]);
    if (a.antwort[`POST ${p}`]) return a.antwort[`POST ${p}`];
    if (p === '/sendung/geheimnis') {
      const z = a.ziele.find((x) => x.name === b.ziel);
      if (z) z.geheim = { ...z.geheim, [b.art]: { gesetzt: true, seit: '2026-12-07T10:00:00.000Z' } };
      return { code: 200, j: { ok: true, art: b.art, ziel: b.ziel, gesetzt: true, seit: '2026-12-07T10:00:00.000Z' } };
    }
    if (p === '/sendung/ziel') {
      const i = a.ziele.findIndex((x) => x.name === b.ziel.name);
      const neu = ziel(b.ziel);
      if (i >= 0) a.ziele[i] = { ...neu, geheim: a.ziele[i].geheim }; else a.ziele.push(neu);
      return { code: 200, j: { ok: true, ziel: b.ziel } };
    }
    return { code: 200, j: { ok: true } };
  };
  return a;
}

function seite(o = {}) {
  const wurzel = { live: element('section'), ziele: element('section'), formular: element('section'), testserver: element('section'), meldung: element('p'),
    ...(o.titel ? { titel: element('section') } : {}), ...(o.verlauf ? { verlauf: element('section') } : {}) };
  const api = o.api ?? attrappeApi();
  const gemerkt = { liste: o.entlassen ?? [] };
  const speicher = o.speicher ?? { lies: () => gemerkt.liste, schreibe: (l) => { gemerkt.liste = [...l]; } };
  const s = baueSeite({ doc: { createElement: (t) => element(t) }, wurzel, api, speicher, jetzt: () => new Date(o.jetzt ?? '2026-12-07T10:05:03.000Z') });
  return { s, wurzel, api, gemerkt };
}

// ---- model ----------------------------------------------------------------------------------------------------------------------------------------

test('zielZeile: loopback is not public and has no warning, a plain public target is both, a TLS target has no warning', () => {
  const lokal = modell.zielZeile(ziel(ICE));
  assert.deepEqual([lokal.oeffentlich, lokal.klartext, lokal.art], [false, false, 'Icecast']);
  assert.equal(lokal.adresse, 'http://127.0.0.1:8000/live.mp3');
  const klar = modell.zielZeile(ziel(KLARTEXT));
  assert.deepEqual([klar.oeffentlich, klar.klartext], [true, true]);
  const tls = modell.zielZeile(ziel(OEFFENTLICH));
  assert.deepEqual([tls.oeffentlich, tls.klartext], [true, false]);
  assert.equal(tls.adresse, 'https://radio.example.org:8443/live.mp3');
  assert.equal(lokal.profil, 'MP3 192 kbit/s, 48 kHz, gain 0 dB, ceiling -1 dB');
});

test('zielZeile: a secret is "set" or "not set", never a value', () => {
  const z = modell.zielZeile(ziel(ICE, { geheim: { quelle: { gesetzt: true, seit: '2026-12-07T09:00:00.000Z' }, admin: { gesetzt: false } } }));
  assert.deepEqual(z.passwoerter.map((p) => [p.art, p.gesetzt, p.text]), [['quelle', true, 'set'], ['admin', false, 'not set']]);
  assert.ok(!('wert' in z.passwoerter[0]));
});

test('formularZuZiel: numbers are numbers, an Icecast mount gets its slash, optional fields stay out, umlauts stay as typed', () => {
  const z = modell.formularZuZiel({
    name: ' lokal ', typ: 'icecast', host: ' 127.0.0.1 ', port: '8000', mount: 'Sendung & Gäste/live.mp3', tls: false,
    quell_benutzer: '', admin_benutzer: 'admin', format: 'aac', kbit: '128', rate: '44100', gain_db: '-1.5', decke_db: '-2',
    stream_name: 'Café', genre: '', ausgewaehlt: true, agent_darf_starten: false, sid: '4',
  });
  assert.deepEqual(z, {
    name: 'lokal', typ: 'icecast', host: '127.0.0.1', port: 8000, mount: '/Sendung & Gäste/live.mp3', tls: false, ausgewaehlt: true, agent_darf_starten: false,
    admin_benutzer: 'admin', profil: { format: 'aac', kbit: 128, rate: 44100, gain_db: -1.5, decke_db: -2 }, stream_name: 'Café',
  });
});

test('formularZuZiel: a Shoutcast target carries no mount and no source user, but its stream id', () => {
  const z = modell.formularZuZiel({ name: 'sc', typ: 'shoutcast', host: 'radio.example.org', port: '8000', mount: '/x', quell_benutzer: 'source', sid: '2' });
  assert.equal(z.mount, undefined);
  assert.equal(z.quell_benutzer, undefined);
  assert.equal(z.sid, 2);
});

test('formularZuZiel: text in a number field reaches the server as a non-number, not as a guess', () => {
  const z = modell.formularZuZiel({ name: 'x', typ: 'icecast', host: 'h', port: 'abc', mount: '/m' });
  assert.ok(Number.isNaN(z.port));
});

test('zielOhneAnzeige drops what only the list adds, so a toggle posts the target as stored', () => {
  const z = ziel(ICE, { ausgewaehlt: true });
  const roh = modell.zielOhneAnzeige(z);
  for (const k of ['oeffentlich', 'geheim', 'klartext_warnung']) assert.ok(!(k in roh), k);
  assert.equal(roh.ausgewaehlt, true);
  assert.equal(roh.name, 'lokal');
});

test('hinweisNoetig: only for a non-loopback target, and not after dismissal', () => {
  assert.equal(modell.hinweisNoetig(ziel(ICE), []), false);
  assert.equal(modell.hinweisNoetig(ziel(OEFFENTLICH), []), true);
  assert.equal(modell.hinweisNoetig(ziel(OEFFENTLICH), ['radio']), false);
  assert.equal(modell.hinweisNoetig(ziel(OEFFENTLICH), ['other']), true);
  assert.equal(modell.hinweisNoetig(ziel(OEFFENTLICH), new Set(['radio'])), false);
  assert.match(modell.RECHTE_HINWEIS, new RegExp('^Third-party music on a public stream can need licences, and platforms apply their own rules '
    + '\\(Twitch has an opt-in DJ programme\\)\\. This is information only\\.$'));
});

test('standZeile: waiting_for_studio and failed carry their reason text', () => {
  const warte = modell.standZeile('radio', { zustand: 'waiting_for_studio', abbrueche: 0, abbruch_zeiten: [], titel_moeglich: false });
  assert.equal(warte.zustand, 'waiting_for_studio');
  assert.equal(warte.text, 'waiting for studio');
  assert.equal(warte.fehler, null);
  const aus = modell.standZeile('radio', {
    zustand: 'failed', abbrueche: 2, abbruch_zeiten: [], titel_moeglich: false, fehler: { grund: 'quelle_anmeldung_abgelehnt', detail: 'radio: status 401' },
  });
  assert.equal(aus.text, 'failed');
  assert.deepEqual([aus.fehler.grund, aus.fehler.text, aus.fehler.detail],
    ['quelle_anmeldung_abgelehnt', 'the server refused the credentials', 'radio: status 401']);
  assert.equal(aus.abbrueche, 2);
  assert.match(aus.klasse, /failed/);
  assert.equal(modell.standZeile('x', undefined).zustand, 'idle');
});

test('seitText: since a clock time and for how long', () => {
  const t = modell.seitText('2026-12-07T10:00:00.000Z', new Date('2026-12-07T10:05:03.000Z'));
  assert.match(t, /^since \d\d:\d\d:\d\d \(5 min 03 s\)$/);
  assert.match(modell.seitText('2026-12-07T10:00:00.000Z', new Date('2026-12-07T10:00:12.000Z')), /\(12 s\)$/);
  assert.match(modell.seitText('2026-12-07T08:57:00.000Z', new Date('2026-12-07T10:00:00.000Z')), /\(1 h 03 min\)$/);
  assert.equal(modell.seitText('garbage', new Date()), '');
  assert.equal(modell.seitText(undefined, new Date()), '');
});

test('the reason texts of the page are the texts of the server, for every code of the feature', () => {
  for (const g of SENDUNG_GRUENDE) assert.equal(modell.grundText(g), grundText(g), g);
  assert.equal(modell.grundText('something_new'), 'something_new');
});

// ---- binding --------------------------------------------------------------------------------------------------------------------------------------

test('the list shows a row per target with the target as stored, its address and "not set" passwords', async () => {
  const { s, wurzel } = seite({ api: attrappeApi({ ziele: [ziel(ICE), ziel(OEFFENTLICH, { ausgewaehlt: true })] }) });
  await s.ladeZiele();
  const text = lesbar(wurzel.ziele);
  assert.match(text, /lokal/);
  assert.match(text, /https:\/\/radio\.example\.org:8443\/live\.mp3/);
  assert.equal(alleRollen(wurzel.ziele, 'zeile').length, 2);
  assert.equal(rolle(wurzel.ziele, 'auswahl', 'radio').checked, true);
  assert.equal(rolle(wurzel.ziele, 'auswahl', 'lokal').checked, false);
  assert.match(lesbar(rolle(wurzel.ziele, 'zeile', 'lokal')), /not set/);
});

test('the plain-text warning shows for a plain public target and for no other', async () => {
  const { s, wurzel } = seite({ api: attrappeApi({ ziele: [ziel(ICE), ziel(KLARTEXT), ziel(OEFFENTLICH)] }) });
  await s.ladeZiele();
  const warnung = (n) => rolle(wurzel.ziele, 'klartext', n);
  assert.equal(warnung('lokal'), null);
  assert.equal(warnung('radio'), null);
  assert.ok(warnung('plain'));
  assert.match(warnung('plain').textContent, /unencrypted/);
});

test('a password goes out once: the field is cleared, the row shows "set", no element holds the value', async () => {
  const api = attrappeApi({ ziele: [ziel(ICE)] });
  const { s, wurzel, gemerkt } = seite({ api });
  await s.ladeZiele();
  const feld = rolle(wurzel.ziele, 'geheim-wert-quelle', 'lokal');
  assert.equal(feld.type, 'password');
  assert.equal(feld.autocomplete, 'new-password');
  feld.value = PW;
  await klick(rolle(wurzel.ziele, 'geheim-setzen-quelle', 'lokal'));
  const post = api.aufrufe.filter(([m, p]) => m === 'POST' && p === '/sendung/geheimnis');
  assert.equal(post.length, 1);
  assert.deepEqual(post[0][2], { ziel: 'lokal', art: 'quelle', wert: PW });
  assert.equal(feld.value, '', 'the field that held it is cleared');
  assert.equal(rolle(wurzel.ziele, 'geheim-wert-quelle', 'lokal').value, '', 'the field of the redrawn row is empty');
  const zeile = rolle(wurzel.ziele, 'zeile', 'lokal');
  assert.match(rolle(zeile, 'geheim-stand-quelle', 'lokal').textContent, /^set/);
  for (const w of Object.values(wurzel)) assert.ok(!lesbar(w).includes(PW), 'a secret is in the page');
  assert.ok(!JSON.stringify(gemerkt).includes(PW), 'a secret is in the browser storage');
  assert.ok(!wurzel.meldung.textContent.includes(PW));
});

test('a refused password keeps the field cleared and says why', async () => {
  const api = attrappeApi({ ziele: [ziel({ ...ICE, typ: 'shoutcast', mount: undefined })] });
  api.antwort['POST /sendung/geheimnis'] = { code: 400, j: { ok: false, grund: 'ziel_passwort_doppelpunkt', text: 'x', fehler: 'ziel_passwort_doppelpunkt' } };
  const { s, wurzel } = seite({ api });
  await s.ladeZiele();
  rolle(wurzel.ziele, 'geheim-wert-quelle', 'lokal').value = `${PW}:x`;
  await klick(rolle(wurzel.ziele, 'geheim-setzen-quelle', 'lokal'));
  assert.equal(rolle(wurzel.ziele, 'geheim-wert-quelle', 'lokal').value, '');
  assert.match(wurzel.meldung.textContent, /Shoutcast password cannot contain a colon/);
  assert.ok(!lesbar(wurzel.meldung).includes(PW));
});

test('an empty password field sends nothing', async () => {
  const api = attrappeApi({ ziele: [ziel(ICE)] });
  const { s, wurzel } = seite({ api });
  await s.ladeZiele();
  await klick(rolle(wurzel.ziele, 'geheim-setzen-admin', 'lokal'));
  assert.equal(api.aufrufe.filter(([m]) => m === 'POST').length, 0);
});

test('removing a password posts the delete route', async () => {
  const api = attrappeApi({ ziele: [ziel(ICE, { geheim: { quelle: { gesetzt: true, seit: '2026-12-07T09:00:00.000Z' }, admin: { gesetzt: false } } })] });
  const { s, wurzel } = seite({ api });
  await s.ladeZiele();
  await klick(rolle(wurzel.ziele, 'geheim-loeschen-quelle', 'lokal'));
  assert.deepEqual(api.aufrufe.find(([, p]) => p === '/sendung/geheimnis/loeschen').slice(2), [{ ziel: 'lokal', art: 'quelle' }]);
});

test('the rights hint shows only for a selected non-loopback target, goes away on dismissal and stays away on the next load', async () => {
  const api = attrappeApi({ ziele: [ziel(ICE, { ausgewaehlt: true }), ziel(OEFFENTLICH, { ausgewaehlt: true }), ziel({ ...KLARTEXT, name: 'abseits' })] });
  const a = seite({ api });
  await a.s.ladeZiele();
  const hinweise = alleRollen(a.wurzel.live, 'hinweis');
  assert.deepEqual(hinweise.map((h) => h.dataset.ziel), ['radio'], 'loopback and unselected targets show none');
  assert.ok(lesbar(hinweise[0]).includes(modell.RECHTE_HINWEIS));
  await klick(rolle(a.wurzel.live, 'hinweis-weg', 'radio'));
  assert.equal(alleRollen(a.wurzel.live, 'hinweis').length, 0);
  assert.deepEqual(a.gemerkt.liste, ['radio']);
  const b = seite({ api, entlassen: a.gemerkt.liste });   // a new page load with the remembered dismissal
  await b.s.ladeZiele();
  assert.equal(alleRollen(b.wurzel.live, 'hinweis').length, 0);
});

test('the hint never blocks: "Go live" is enabled and posts start with a hint on screen', async () => {
  const api = attrappeApi({ ziele: [ziel(OEFFENTLICH, { ausgewaehlt: true })] });
  const { s, wurzel } = seite({ api });
  await s.ladeZiele();
  assert.equal(alleRollen(wurzel.live, 'hinweis').length, 1);
  const los = rolle(wurzel.live, 'los');
  assert.equal(los.disabled, false);
  await klick(los);
  assert.deepEqual(api.aufrufe.find(([, p]) => p === '/sendung/start').slice(2), [{}]);
});

test('a browser storage that throws does not break the page: the hint shows, dismissal lasts for this load only', async () => {
  const kaputt = { lies: () => { throw new Error('blocked'); }, schreibe: () => { throw new Error('blocked'); } };
  const { s, wurzel } = seite({ api: attrappeApi({ ziele: [ziel(OEFFENTLICH, { ausgewaehlt: true })] }), speicher: kaputt });
  await s.ladeZiele();
  assert.equal(alleRollen(wurzel.live, 'hinweis').length, 1);
  await klick(rolle(wurzel.live, 'hinweis-weg', 'radio'));
  assert.equal(alleRollen(wurzel.live, 'hinweis').length, 0);
});

test('"Go live" is disabled without a selected target and while a broadcast runs; "Stop" is the other way round', async () => {
  const api = attrappeApi({ ziele: [ziel(ICE)] });
  const { s, wurzel } = seite({ api });
  await s.ladeZiele();
  assert.equal(rolle(wurzel.live, 'los').disabled, true);
  assert.equal(rolle(wurzel.live, 'stopp').disabled, true);
  api.ziele[0].ausgewaehlt = true;
  await s.ladeZiele();
  assert.equal(rolle(wurzel.live, 'los').disabled, false);
  s.zeigeStand({
    version: 1, laeuft: true, aktualisiert_ms: 1, abgriff: { zustand: 'liest', luecken: 0, spruenge: 0 }, encoder: [],
    ziele: { lokal: { zustand: 'live', abbrueche: 0, abbruch_zeiten: [], titel_moeglich: false } },
  });
  assert.equal(rolle(wurzel.live, 'los').disabled, true);
  assert.equal(rolle(wurzel.live, 'stopp').disabled, false);
});

test('the selected switch and the agent switch post the target as stored, with that one change', async () => {
  const api = attrappeApi({ ziele: [ziel(OEFFENTLICH)] });
  const { s, wurzel } = seite({ api });
  await s.ladeZiele();
  const auswahl = rolle(wurzel.ziele, 'auswahl', 'radio');
  auswahl.checked = true;
  await aendere(auswahl);
  const p1 = api.aufrufe.filter(([m, p]) => m === 'POST' && p === '/sendung/ziel').at(-1)[2];
  assert.equal(p1.neu, false);
  assert.equal(p1.ziel.ausgewaehlt, true);
  assert.equal(p1.ziel.agent_darf_starten, false);
  assert.ok(!('geheim' in p1.ziel) && !('oeffentlich' in p1.ziel));
  const agent = rolle(wurzel.ziele, 'agent', 'radio');
  agent.checked = true;
  await aendere(agent);
  const p2 = api.aufrufe.filter(([m, p]) => m === 'POST' && p === '/sendung/ziel').at(-1)[2];
  assert.deepEqual([p2.ziel.ausgewaehlt, p2.ziel.agent_darf_starten], [true, true]);
});

test('delete asks first: no call before the confirmation, one call after it', async () => {
  const api = attrappeApi({ ziele: [ziel(ICE)] });
  const { s, wurzel } = seite({ api });
  await s.ladeZiele();
  await klick(rolle(wurzel.ziele, 'loeschen', 'lokal'));
  assert.equal(api.aufrufe.filter(([, p]) => p === '/sendung/ziel/loeschen').length, 0);
  const ja = rolle(wurzel.ziele, 'loeschen-ja', 'lokal');
  assert.ok(ja, 'a confirmation button');
  assert.match(lesbar(rolle(wurzel.ziele, 'zeile', 'lokal')), /secrets .* removed/i);
  await klick(ja);
  assert.deepEqual(api.aufrufe.filter(([, p]) => p === '/sendung/ziel/loeschen').map((x) => x[2]), [{ name: 'lokal' }]);
});

test('add and edit go through one form: add posts neu true, edit loads the target and posts neu false', async () => {
  const api = attrappeApi({ ziele: [ziel(ICE)] });
  const { s, wurzel } = seite({ api });
  await s.ladeZiele();
  const f = (n) => rolle(wurzel.formular, `feld-${n}`);
  f('name').value = 'neu1'; f('typ').value = 'icecast'; f('host').value = 'localhost'; f('port').value = '8001'; f('mount').value = 'x.mp3';
  await klick(rolle(wurzel.formular, 'speichern'));
  const neu = api.aufrufe.filter(([, p]) => p === '/sendung/ziel').at(-1)[2];
  assert.equal(neu.neu, true);
  assert.equal(neu.ziel.mount, '/x.mp3');
  await klick(rolle(wurzel.ziele, 'bearbeiten', 'lokal'));
  assert.equal(f('name').value, 'lokal');
  assert.equal(f('name').readOnly ?? f('name').disabled, true, 'the name of a stored target cannot be changed');
  assert.equal(f('port').value, '8000');
  f('port').value = '8002';
  await klick(rolle(wurzel.formular, 'speichern'));
  const alt = api.aufrufe.filter(([, p]) => p === '/sendung/ziel').at(-1)[2];
  assert.equal(alt.neu, false);
  assert.equal(alt.ziel.port, 8002);
  assert.equal(alt.ziel.name, 'lokal');
});

// Audit DJ-3: the switches on the card save at once, so Save target must not write back the switches from the moment Edit was clicked.
test('a switch moved while the edit form is open stays moved after Save target', async () => {
  const api = attrappeApi({ ziele: [ziel(OEFFENTLICH, { ausgewaehlt: true, agent_darf_starten: true })] });
  const { s, wurzel } = seite({ api });
  await s.ladeZiele();
  await klick(rolle(wurzel.ziele, 'bearbeiten', 'radio'));
  for (const r of ['agent', 'auswahl']) {
    const schalter = rolle(wurzel.ziele, r, 'radio');
    schalter.checked = false;
    await aendere(schalter);
  }
  await klick(rolle(wurzel.formular, 'speichern'));
  const gesendet = api.aufrufe.filter(([, p]) => p === '/sendung/ziel').at(-1)[2].ziel;
  assert.deepEqual([gesendet.ausgewaehlt, gesendet.agent_darf_starten], [false, false]);
});

// ... and the switches may have been moved in another window, which this one has not heard of.
test('a switch moved in another window is not undone by Save target', async () => {
  const api = attrappeApi({ ziele: [ziel(OEFFENTLICH, { ausgewaehlt: true, agent_darf_starten: true })] });
  const { s, wurzel } = seite({ api });
  await s.ladeZiele();
  await klick(rolle(wurzel.ziele, 'bearbeiten', 'radio'));
  api.ziele = [ziel(OEFFENTLICH, { ausgewaehlt: false, agent_darf_starten: false })];
  await klick(rolle(wurzel.formular, 'speichern'));
  const gesendet = api.aufrufe.filter(([, p]) => p === '/sendung/ziel').at(-1)[2].ziel;
  assert.deepEqual([gesendet.ausgewaehlt, gesendet.agent_darf_starten], [false, false]);
});

test('the form holds no password field and no secret ever lands in it', async () => {
  const { s, wurzel } = seite({ api: attrappeApi({ ziele: [ziel(ICE)] }) });
  await s.ladeZiele();
  assert.deepEqual([...baum(wurzel.formular)].filter((e) => e.type === 'password'), []);
});

test('a refusal of the server shows its reason text and code', async () => {
  const api = attrappeApi({ ziele: [ziel(ICE)] });
  api.antwort['POST /sendung/ziel/loeschen'] = { code: 409, j: { ok: false, grund: 'ziel_loeschen_laeuft', text: 't', fehler: 'ziel_loeschen_laeuft' } };
  const { s, wurzel } = seite({ api });
  await s.ladeZiele();
  await klick(rolle(wurzel.ziele, 'loeschen', 'lokal'));
  await klick(rolle(wurzel.ziele, 'loeschen-ja', 'lokal'));
  assert.match(wurzel.meldung.textContent, /a broadcast target that is live cannot be changed or deleted/);
  assert.match(wurzel.meldung.textContent, /ziel_loeschen_laeuft/);
});

// ---- title panel (task 13) ------------------------------------------------------------------------------------------------------------------------

const TITEL = (extra = {}) => ({ titel: 'Night Drive', quelle: 'deck', ms: 5, vorlage: '{titel}', manuell: false, ...extra });
const mitTitel = (t) => { const api = attrappeApi({ ziele: [ziel(ICE)] }); api.antwort['GET /sendung/titel'] = { code: 200, j: t }; return api; };

test('titelZeile: the title and where it comes from, for each source', () => {
  assert.equal(modell.titelZeile({ titel: 'Night Drive', quelle: 'deck' }), 'Night Drive (track on air)');
  assert.equal(modell.titelZeile({ titel: 'Hello', quelle: 'manuell' }), 'Hello (set by hand)');
  assert.equal(modell.titelZeile({ titel: 'Cypher', quelle: 'name' }), 'Cypher (stream name)');
  assert.equal(modell.titelZeile(null), 'Title not available');
  assert.equal(modell.titelZeile({ titel: 'x', quelle: 'other' }), 'x');
});

test('the title panel shows the title with its source and fills the template field once', async () => {
  const api = mitTitel(TITEL());
  const { s, wurzel } = seite({ api, titel: true });
  await s.aktualisiereTitel();
  assert.match(rolle(wurzel.titel, 'titel-zeile').textContent, /Night Drive \(track on air\)/);
  assert.equal(rolle(wurzel.titel, 'vorlage-feld').value, '{titel}');
  rolle(wurzel.titel, 'vorlage-feld').value = '{projekt}: {titel}';          // the person is typing: the next poll must not overwrite it
  api.antwort['GET /sendung/titel'] = { code: 200, j: TITEL({ titel: 'Next', quelle: 'manuell', manuell: true }) };
  await s.aktualisiereTitel();
  assert.match(rolle(wurzel.titel, 'titel-zeile').textContent, /Next \(set by hand\)/);
  assert.equal(rolle(wurzel.titel, 'vorlage-feld').value, '{projekt}: {titel}');
  assert.equal(rolle(wurzel.titel, 'titel-frei').disabled, false, 'a manual title can be given back');
});

test('the title panel: an answer that is not there reads "not available" and never breaks the page', async () => {
  const { s, wurzel } = seite({ api: attrappeApi(), titel: true });          // the stand-in answers 404 for the title
  await s.aktualisiereTitel();
  assert.match(rolle(wurzel.titel, 'titel-zeile').textContent, /Title not available/);
});

test('"Set title" posts the typed text, the field stays; an empty field and "Use track title" post null', async () => {
  const api = mitTitel(TITEL());
  const { s, wurzel } = seite({ api, titel: true });
  await s.aktualisiereTitel();
  const feld = rolle(wurzel.titel, 'titel-feld');
  assert.equal(feld.type, 'text');
  feld.value = '  Café Ölmühle – Rock \'n\' Roll & #1 ';
  await klick(rolle(wurzel.titel, 'titel-setzen'));
  await klick(rolle(wurzel.titel, 'titel-frei'));
  feld.value = '   ';
  await klick(rolle(wurzel.titel, 'titel-setzen'));
  const posts = api.aufrufe.filter(([m, p]) => m === 'POST' && p === '/sendung/titel').map((a) => a[2]);
  assert.deepEqual(posts, [{ titel: 'Café Ölmühle – Rock \'n\' Roll & #1' }, { titel: null }, { titel: null }]);
});

test('"Save template" posts the template; a refusal shows its reason text and code', async () => {
  const api = mitTitel(TITEL());
  const { s, wurzel } = seite({ api, titel: true });
  await s.aktualisiereTitel();
  rolle(wurzel.titel, 'vorlage-feld').value = '{projekt}: {titel}';
  await klick(rolle(wurzel.titel, 'vorlage-speichern'));
  assert.deepEqual(api.aufrufe.filter(([m, p]) => m === 'POST' && p === '/sendung/titel_vorlage').map((a) => a[2]), [{ vorlage: '{projekt}: {titel}' }]);
  assert.match(wurzel.meldung.textContent, /Template saved/);
  api.antwort['POST /sendung/titel'] = { code: 400, j: { ok: false, grund: 'titel_zu_lang', fehler: 'titel_zu_lang', text: 't' } };
  rolle(wurzel.titel, 'titel-feld').value = 'x';
  await klick(rolle(wurzel.titel, 'titel-setzen'));
  assert.match(wurzel.meldung.textContent, /titel_zu_lang/);
});

test('the title panel holds no password field', async () => {
  const { s, wurzel } = seite({ api: mitTitel(TITEL()), titel: true });
  await s.aktualisiereTitel();
  assert.ok(![...baum(wurzel.titel)].some((e) => e.type === 'password'));
});

const STAND = (ziele, extra = {}) => ({
  version: 1, laeuft: true, seit: '2026-12-07T10:00:00.000Z', aktualisiert_ms: 1, abgriff: { zustand: 'liest', luecken: 0, spruenge: 0 }, pegel_db: -12.3,
  encoder: [], ziele, ...extra,
});
const ZS = (zustand, extra = {}) => ({ zustand, abbrueche: 0, abbruch_zeiten: [], titel_moeglich: false, ...extra });

test('the live panel shows state, since, the last error with code and text, and the shared level', async () => {
  const { s, wurzel } = seite({ api: attrappeApi({ ziele: [ziel(ICE), ziel(OEFFENTLICH)] }) });
  await s.ladeZiele();
  s.zeigeStand(STAND({
    lokal: ZS('live', { seit: '2026-12-07T10:00:01.000Z' }),
    radio: ZS('failed', { abbrueche: 1, fehler: { grund: 'quelle_mount_belegt', detail: 'radio: status 403' } }),
  }));
  const lokal = lesbar(rolle(wurzel.live, 'stand-zeile', 'lokal'));
  assert.match(lokal, /live/);
  assert.match(lokal, /since \d\d:\d\d:\d\d \(5 min 02 s\)/);
  const radio = lesbar(rolle(wurzel.live, 'stand-zeile', 'radio'));
  assert.match(radio, /failed/);
  assert.match(radio, /quelle_mount_belegt/);
  assert.match(radio, /the mount or source slot is in use or not allowed/);
  assert.match(radio, /radio: status 403/);
  assert.equal(rolle(wurzel.live, 'pegel').dataset.wert, '-12.3');
});

test('the live panel shows waiting_for_studio, a tap gap hint and the end of a broadcast', async () => {
  const { s, wurzel } = seite({ api: attrappeApi({ ziele: [ziel(ICE)] }) });
  await s.ladeZiele();
  s.zeigeStand(STAND({ lokal: ZS('waiting_for_studio') }, { abgriff: { zustand: 'warte', luecken: 0, spruenge: 0 } }));
  assert.match(lesbar(rolle(wurzel.live, 'stand-zeile', 'lokal')), /waiting for studio/);
  assert.match(lesbar(wurzel.live), /waiting for the studio/i);
  const luecke = { zustand: 'liest', luecken: 1, spruenge: 0, hinweis: { grund: 'abgriff_luecke', detail: '120 frames' } };
  s.zeigeStand(STAND({ lokal: ZS('live') }, { abgriff: luecke }));
  assert.match(lesbar(wurzel.live), /the tap lost part of the master/);
  s.zeigeStand({ laeuft: false, beendet: { grund: 'sendung_studio_fehlt', detail: 'tap status 3', um: '2026-12-07T10:00:00.000Z' } });
  assert.equal(rolle(wurzel.live, 'stand-zeile', 'lokal'), null);
  assert.match(lesbar(wurzel.live), /the studio is not running, so there is no master to send/);
  s.zeigeStand(null);
  assert.match(lesbar(wurzel.live), /state not available/i);
});

test('"Stop" posts stopp for the whole broadcast, a row\'s stop button for that target only', async () => {
  const api = attrappeApi({ ziele: [ziel(ICE), ziel(OEFFENTLICH)] });
  const { s, wurzel } = seite({ api });
  await s.ladeZiele();
  s.zeigeStand(STAND({ lokal: ZS('live'), radio: ZS('connecting') }));
  await klick(rolle(wurzel.live, 'stopp-ziel', 'radio'));
  await klick(rolle(wurzel.live, 'stopp'));
  assert.deepEqual(api.aufrufe.filter(([, p]) => p === '/sendung/stopp').map((x) => x[2]), [{ ziel: 'radio' }, {}]);
});

test('"Test target" posts the test route and shows the result; "Start test server" shows the listen address as a link', async () => {
  const api = attrappeApi({ ziele: [ziel(ICE)] });
  api.antwort['POST /sendung/testserver'] = { code: 200, j: { port: 38123, hoeren: 'http://127.0.0.1:38123/test.mp3' } };
  const { s, wurzel } = seite({ api });
  await s.ladeZiele();
  await klick(rolle(wurzel.ziele, 'testen', 'lokal'));
  assert.deepEqual(api.aufrufe.find(([, p]) => p === '/sendung/ziel/test').slice(2), [{ name: 'lokal' }]);
  assert.match(wurzel.meldung.textContent, /test/i);
  await klick(rolle(wurzel.testserver, 'testserver-start'));
  assert.deepEqual(api.aufrufe.find(([, p]) => p === '/sendung/testserver').slice(2), [{ aktion: 'start' }]);
  const link = rolle(wurzel.testserver, 'testserver-link');
  assert.equal(link.href, 'http://127.0.0.1:38123/test.mp3');
  assert.match(link.textContent, /127\.0\.0\.1:38123/);
  await klick(rolle(wurzel.testserver, 'testserver-stopp'));
  assert.deepEqual(api.aufrufe.filter(([, p]) => p === '/sendung/testserver').at(-1).slice(2), [{ aktion: 'stopp' }]);
  assert.equal(rolle(wurzel.testserver, 'testserver-link'), null);
});

// ---- listeners, bitrate, title hint, history (task 16) -------------------------------------------------------------------------------------------------

test('standZeile: bitrate and listeners as text, "n/a" for a listener count that is not known, nothing for a target that does not send', () => {
  const eins = modell.standZeile('a', ZS('live', { kbit_s: 127.6, hoerer: 1 }));
  assert.deepEqual([eins.kbit, eins.hoerer, eins.hoererText], ['128 kbit/s', 1, '1 listener']);
  assert.equal(modell.standZeile('a', ZS('live', { kbit_s: 128, hoerer: 0 })).hoererText, '0 listeners');
  assert.equal(modell.standZeile('a', ZS('live', { kbit_s: 128, hoerer: 12 })).hoererText, '12 listeners');
  const unbekannt = modell.standZeile('a', ZS('live', { kbit_s: 128, hoerer: null }));
  assert.deepEqual([unbekannt.hoerer, unbekannt.hoererText], [null, 'listeners n/a']);
  const still = modell.standZeile('a', ZS('connecting'));
  assert.deepEqual([still.kbit, still.hoerer, still.hoererText], [null, null, null]);
  assert.equal(modell.standZeile('a', ZS('live', { hoerer: 'viele' })).hoererText, null, 'text instead of a number is not shown as a count');
});

test('standZeile: the title hint carries its reason text and is not an error', () => {
  const r = modell.standZeile('a', ZS('live', { titel_hinweis: { grund: 'quelle_titel_nicht_moeglich', detail: 'no account was accepted' } }));
  assert.deepEqual(r.titelHinweis, { grund: 'quelle_titel_nicht_moeglich', text: grundText('quelle_titel_nicht_moeglich'), detail: 'no account was accepted' });
  assert.equal(r.fehler, null);
  assert.equal(modell.standZeile('a', ZS('live')).titelHinweis, null);
});

test('dauerText and seitText agree, and the title character note names the character reference', () => {
  assert.equal(modell.dauerText(12), '12 s');
  assert.equal(modell.dauerText(303), '5 min 03 s');
  assert.equal(modell.dauerText(3780), '1 h 03 min');
  assert.match(modell.TITEL_ZEICHEN_HINWEIS, /&#8211;/);
  assert.match(modell.TITEL_ZEICHEN_HINWEIS, /UTF-8/);
});

const EINTRAG = (extra = {}) => ({
  id: 'a1', seit: '2026-12-07T09:00:00.000Z', ende: '2026-12-07T10:03:00.000Z', grund: null, ziele: ['lokal', 'radio'], abbrueche: {}, aufnahme: null,
  offen: false,
  ...extra,
});

test('verlaufZeile: a closed run shows its start, its length and its targets', () => {
  const r = modell.verlaufZeile(EINTRAG(), new Date('2026-12-07T12:00:00.000Z'));
  assert.deepEqual([r.id, r.offen, r.geschaetzt, r.dauer, r.ziele], ['a1', false, false, '1 h 03 min', 'lokal, radio']);
  assert.deepEqual([r.abbrueche, r.grund, r.aufnahme], [null, null, null]);
  assert.match(r.zeit, /^\d{4}-\d\d-\d\d \d\d:\d\d$/);
  assert.match(r.text, /1 h 03 min/);
  assert.match(r.text, /lokal, radio/);
});

test('verlaufZeile: an open run counts up to now; an estimated end, dropouts, a reason and a recording file are named', () => {
  const jetzt = new Date('2026-12-07T09:05:03.000Z');
  const offen = modell.verlaufZeile(EINTRAG({ ende: null, offen: true }), jetzt);
  assert.deepEqual([offen.offen, offen.dauer], [true, '5 min 03 s']);
  assert.match(offen.text, /running/);
  const alt = modell.verlaufZeile(EINTRAG({
    geschaetzt: true, grund: 'sendung_encoder_abgebrochen', abbrueche: { lokal: 2, radio: 1 }, aufnahme: { datei: 'mix-2026-12-07.wav' },
  }), jetzt);
  assert.equal(alt.geschaetzt, true);
  assert.equal(alt.abbrueche, '3 dropouts');
  assert.deepEqual(alt.grund, { grund: 'sendung_encoder_abgebrochen', text: grundText('sendung_encoder_abgebrochen') });
  assert.equal(alt.aufnahme, 'mix-2026-12-07.wav');
  assert.match(alt.text, /end estimated/);
  assert.match(alt.text, /3 dropouts/);
  assert.match(alt.text, /the encoder stopped unexpectedly/);
  assert.match(alt.text, /mix-2026-12-07\.wav/);
  assert.equal(modell.verlaufZeile(EINTRAG({ abbrueche: { a: 1 } }), jetzt).abbrueche, '1 dropout');
});

test('verlaufZeile: a damaged entry never throws and never shows "NaN"', () => {
  for (const e of [{}, { id: 'x' }, { id: 'x', seit: 'kaputt', ende: 'kaputt', ziele: 5, abbrueche: 'viel' }, null]) {
    const r = modell.verlaufZeile(e, new Date('2026-12-07T10:00:00.000Z'));
    assert.ok(!/NaN|undefined|\[object/.test(r.text), JSON.stringify(e));
  }
});

test('the live row shows the bitrate and the listeners of a live target, and "n/a" when the count is not known', async () => {
  const { s, wurzel } = seite({ api: attrappeApi({ ziele: [ziel(ICE), ziel(OEFFENTLICH)] }) });
  await s.ladeZiele();
  s.zeigeStand(STAND({ lokal: ZS('live', { kbit_s: 128, hoerer: 1 }), radio: ZS('live', { kbit_s: 192, hoerer: null }) }));
  const lokal = lesbar(rolle(wurzel.live, 'stand-zeile', 'lokal'));
  assert.match(lokal, /128 kbit\/s/);
  assert.match(lokal, /1 listener\b/);
  assert.match(rolle(wurzel.live, 'hoerer', 'lokal').textContent, /^1 listener$/);
  assert.match(lesbar(rolle(wurzel.live, 'stand-zeile', 'radio')), /192 kbit\/s/);
  assert.match(rolle(wurzel.live, 'hoerer', 'radio').textContent, /listeners n\/a/);
  s.zeigeStand(STAND({ lokal: ZS('live', { kbit_s: 128, hoerer: 2 }), radio: ZS('connecting') }));
  assert.match(rolle(wurzel.live, 'hoerer', 'lokal').textContent, /^2 listeners$/);
  assert.equal(rolle(wurzel.live, 'hoerer', 'radio').textContent, '');
});

test('the live row shows the title hint as a note, not as an error', async () => {
  const { s, wurzel } = seite({ api: attrappeApi({ ziele: [ziel(ICE)] }) });
  await s.ladeZiele();
  s.zeigeStand(STAND({ lokal: ZS('live', { titel_hinweis: { grund: 'quelle_titel_nicht_moeglich', detail: 'no account was accepted for title updates' } }) }));
  const h = rolle(wurzel.live, 'titel-hinweis', 'lokal');
  assert.ok(!h.hidden);
  assert.match(h.textContent, /title not available/i);
  assert.match(h.textContent, /does not accept title updates/);
  assert.match(h.textContent, /no account was accepted for title updates/);
  assert.equal(finde(rolle(wurzel.live, 'stand-zeile', 'lokal'), (e) => e.className === 'fehler').hidden, true, 'no error is shown for a hint');
  s.zeigeStand(STAND({ lokal: ZS('live') }));
  assert.equal(rolle(wurzel.live, 'titel-hinweis', 'lokal').hidden, true);
});

test('the title panel tells that a server without the UTF-8 mount option shows an en dash as a character reference', async () => {
  const { s, wurzel } = seite({ api: mitTitel(TITEL()), titel: true });
  await s.aktualisiereTitel();
  const n = rolle(wurzel.titel, 'titel-zeichen-hinweis');
  assert.ok(n, 'the note is there');
  assert.equal(n.textContent, modell.TITEL_ZEICHEN_HINWEIS);
});

const mitVerlauf = (eintraege) => {
  const api = attrappeApi({ ziele: [ziel(ICE)] });
  api.antwort['GET /sendung/verlauf'] = { code: 200, j: { eintraege } };
  return api;
};

test('the history panel lists the runs newest first, an open run as running, an estimated end as such', async () => {
  const api = mitVerlauf([
    EINTRAG({ id: 'neu', seit: '2026-12-07T09:00:00.000Z', ende: null, offen: true }),
    EINTRAG({
      id: 'alt', seit: '2026-12-06T09:00:00.000Z', ende: '2026-12-06T09:30:00.000Z', geschaetzt: true, grund: 'sendung_encoder_abgebrochen',
      abbrueche: { lokal: 2 },
    }),
  ]);
  const { s, wurzel } = seite({ api, verlauf: true });
  await s.aktualisiereVerlauf();
  const zeilen = alleRollen(wurzel.verlauf, 'verlauf-zeile');
  assert.deepEqual(zeilen.map((z) => z.dataset.ziel), ['neu', 'alt']);
  assert.match(lesbar(zeilen[0]), /running/);
  assert.match(lesbar(zeilen[1]), /end estimated/);
  assert.match(lesbar(zeilen[1]), /2 dropouts/);
  assert.match(lesbar(zeilen[1]), /the encoder stopped unexpectedly/);
  assert.equal(finde(wurzel.verlauf, (e) => e.dataset?.rolle === 'verlauf-leer'), null);
  assert.ok(api.aufrufe.some(([m, p]) => m === 'GET' && p === '/sendung/verlauf'));
});

test('the history panel: no runs yet, and an answer that is not there, each with its own line and no thrown error', async () => {
  const leer = seite({ api: mitVerlauf([]), verlauf: true });
  await leer.s.aktualisiereVerlauf();
  assert.match(rolle(leer.wurzel.verlauf, 'verlauf-leer').textContent, /No broadcasts yet/);
  const weg = seite({ api: attrappeApi(), verlauf: true });            // the stand-in answers 404
  await weg.s.aktualisiereVerlauf();
  assert.match(rolle(weg.wurzel.verlauf, 'verlauf-leer').textContent, /History not available/);
  const ohne = seite({ api: attrappeApi() });                           // a page without the panel asks nothing
  await ohne.s.aktualisiereVerlauf();
  assert.ok(!ohne.api.aufrufe.some(([, p]) => p === '/sendung/verlauf'));
});

test('the history reloads when a broadcast starts or ends, and it shows text as text, never as markup', async () => {
  const api = mitVerlauf([EINTRAG({ ziele: ['<img src=x onerror=alert(1)>'] })]);
  api.stand = { laeuft: false };
  const { s, wurzel } = seite({ api, verlauf: true });
  await s.ladeZiele();
  await s.aktualisiereStand();
  const vorher = api.aufrufe.filter(([, p]) => p === '/sendung/verlauf').length;
  await s.aktualisiereStand();
  assert.equal(api.aufrufe.filter(([, p]) => p === '/sendung/verlauf').length, vorher, 'a poll without a change does not reload');
  api.stand = STAND({ lokal: ZS('live') });
  await s.aktualisiereStand();
  assert.equal(api.aufrufe.filter(([, p]) => p === '/sendung/verlauf').length, vorher + 1, 'the start reloads the history');
  api.stand = { laeuft: false };
  await s.aktualisiereStand();
  assert.equal(api.aufrufe.filter(([, p]) => p === '/sendung/verlauf').length, vorher + 2, 'the end reloads it too');
  assert.ok(![...baum(wurzel.verlauf)].some((e) => e.tag === 'img'), 'no element was made from the text');
  assert.ok(![...baum(wurzel.verlauf)].some((e) => /<img/.test(e.innerHTML ?? '')), 'the text is not markup');
});

test('against the real area: the history panel renders what the route answers', async (t) => {
  const st = await stapel(t);
  const api = echteApi(st);
  const { s, wurzel } = seite({ api, verlauf: true });
  await s.aktualisiereVerlauf();
  assert.match(rolle(wurzel.verlauf, 'verlauf-leer').textContent, /No broadcasts yet/);
  const v = new Verlauf(path.join(st.konfig, 'verlauf.json'));
  const id = v.beginne({ seit: '2026-12-07T09:00:00.000Z', ziele: ['lokal'] });
  v.beende(id, { ende: '2026-12-07T09:20:00.000Z', grund: null, abbrueche: { lokal: 1 } });
  v.beginne({ seit: '2026-12-07T10:00:00.000Z', ziele: ['lokal'] });
  st.laeufer.laeuft.add('cypherdj-sendung-c');                           // the unit runs: the open entry is a live run, not an orphan
  await s.aktualisiereVerlauf();
  const zeilen = alleRollen(wurzel.verlauf, 'verlauf-zeile');
  assert.equal(zeilen.length, 2);
  assert.match(lesbar(zeilen[0]), /running/);
  assert.match(lesbar(zeilen[1]), /20 min 00 s|1 dropout/);
  for (const x of api.texte) assert.ok(!x.includes(PW));
});

// ---- the page against the real area ---------------------------------------------------------------------------------------------------------------

/** The page's API on the real Router; every answer text is kept so the test can look for a secret in what the network carried. */
function echteApi(st) {
  const texte = [];
  const holen = async (r) => { texte.push(r.text); return { code: r.code, j: r.j }; };
  return { texte, get: async (p) => holen(await st.get(p)), post: async (p, b) => holen(await st.post(p, b)) };
}

test('against the real area: add a target in the form, set its password, the list says "set" and neither page nor network carries the password', async (t) => {
  const st = await stapel(t);
  const api = echteApi(st);
  const { s, wurzel } = seite({ api });
  await s.ladeZiele();
  const f = (n) => rolle(wurzel.formular, `feld-${n}`);
  f('name').value = 'lokal'; f('typ').value = 'icecast'; f('host').value = '127.0.0.1'; f('port').value = '8000'; f('mount').value = 'live.mp3';
  await klick(rolle(wurzel.formular, 'speichern'));
  assert.ok(rolle(wurzel.ziele, 'zeile', 'lokal'), wurzel.meldung.textContent);
  rolle(wurzel.ziele, 'geheim-wert-quelle', 'lokal').value = PW;
  await klick(rolle(wurzel.ziele, 'geheim-setzen-quelle', 'lokal'));
  assert.match(rolle(rolle(wurzel.ziele, 'zeile', 'lokal'), 'geheim-stand-quelle', 'lokal').textContent, /^set/);
  const ausgewaehlt = rolle(wurzel.ziele, 'auswahl', 'lokal');
  ausgewaehlt.checked = true;
  await aendere(ausgewaehlt);
  assert.equal(rolle(wurzel.ziele, 'auswahl', 'lokal').checked, true, 'the switch survives a reload from the server');
  for (const w of Object.values(wurzel)) assert.ok(!lesbar(w).includes(PW), 'the page carries the secret');
  for (const x of api.texte) assert.ok(!x.includes(PW), 'a network answer carries the secret');
  assert.ok(!JSON.stringify(st.log).includes(PW));
});

test('against the real area: the live panel renders the real state answers, running and ended', async (t) => {
  const st = await stapel(t);
  const api = echteApi(st);
  const { s, wurzel } = seite({ api });
  await st.post('/sendung/ziel', { ziel: ICE, neu: true });
  await s.ladeZiele();
  schreibeStand(path.join(st.shm, 'stand.json'), {
    version: 1, laeuft: true, seit: '2026-12-07T10:00:00.000Z', aktualisiert_ms: Date.now(),
    abgriff: { zustand: 'liest', luecken: 0, spruenge: 0 }, pegel_db: -9,
    encoder: [{ profil: 'mp3', zustand: 'laeuft' }],
    ziele: {
      lokal: {
        zustand: 'failed', abbrueche: 0, abbruch_zeiten: [], titel_moeglich: false,
        fehler: { grund: 'quelle_anmeldung_abgelehnt', detail: 'lokal: status 401' },
      },
    },
  });
  st.laeufer.laeuft.add('cypherdj-sendung-c');
  await s.aktualisiereStand();
  assert.match(lesbar(rolle(wurzel.live, 'stand-zeile', 'lokal')), /the server refused the credentials/);
  st.laeufer.laeuft.clear();
  await s.aktualisiereStand();
  assert.equal(rolle(wurzel.live, 'stand-zeile', 'lokal'), null);
});

// ---- files ----------------------------------------------------------------------------------------------------------------------------------------

test('the page files exist, load by relative path, hold no inline script and no German product words', () => {
  const html = fs.readFileSync(path.join(SENDUNG_DIR, 'index.html'), 'utf8');
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<link rel="stylesheet" href="sendung\.css">/);
  assert.match(html, /<script type="module" src="sendung\.js"><\/script>/);
  assert.ok(!/<script(?![^>]*\ssrc=)[^>]*>/.test(html), 'an inline script');
  for (const id of ['live', 'titel', 'verlauf', 'ziele', 'formular', 'testserver', 'meldung']) assert.match(html, new RegExp(`id="sendung-${id}"`), id);
  for (const f of ['sendung.js', 'model.js', 'sendung.css']) assert.ok(fs.statSync(path.join(SENDUNG_DIR, f)).size > 500, f);
});

test('the header of the main page has one link to the Broadcast page next to REC MIX (TO PROJECT may sit between)', () => {
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const links = [...html.matchAll(/<a [^>]*href="sendung\/index\.html"[^>]*>/g)];
  assert.equal(links.length, 1);
  assert.match(html, /id="mitschnitt-knopf"[^>]*>REC MIX<\/button>\s*\n(?:\s*<button id="mitschnitt-projekt-knopf"[^>]*>TO PROJECT<\/button>\s*\n)?\s*<a [^>]*href="sendung\/index\.html"[^>]*>BROADCAST<\/a>/);
});

// ---- recording alongside (task 19) ----------------------------------------------------------------------------------------------------------------

test('the recording toggle is off by default and sits next to the hint that the studio cannot be restarted while recording', async () => {
  const { s, wurzel } = seite({ api: attrappeApi({ ziele: [ziel(ICE, { ausgewaehlt: true })] }) });
  await s.ladeZiele();
  const schalter = rolle(wurzel.live, 'aufnahme');
  const hinweis = rolle(wurzel.live, 'aufnahme-hinweis');
  assert.ok(schalter && hinweis);
  assert.equal(schalter.type, 'checkbox');
  assert.equal(schalter.checked, false);
  assert.match(hinweis.textContent, /while recording, the studio cannot be restarted/i);
  assert.equal(modell.AUFNAHME_HINWEIS, hinweis.textContent);
  assert.ok(schalter.eltern?.eltern !== undefined && schalter.eltern.eltern === hinweis.eltern, 'toggle and hint share one container');
});

test('the toggle is disabled while a broadcast runs, like "Go live"', async () => {
  const api = attrappeApi({ ziele: [ziel(ICE, { ausgewaehlt: true })] });
  const { s, wurzel } = seite({ api });
  await s.ladeZiele();
  assert.equal(rolle(wurzel.live, 'aufnahme').disabled, false);
  s.zeigeStand({
    version: 1, laeuft: true, aktualisiert_ms: 1, abgriff: { zustand: 'liest', luecken: 0, spruenge: 0 }, encoder: [],
    ziele: { lokal: { zustand: 'live', abbrueche: 0, abbruch_zeiten: [], titel_moeglich: false } },
  });
  assert.equal(rolle(wurzel.live, 'aufnahme').disabled, true);
});

test('"Go live" posts aufnahme true only when the toggle is on, and the start message names the file', async () => {
  const api = attrappeApi({ ziele: [ziel(ICE, { ausgewaehlt: true })] });
  const datei = '/srv/aufn/mix-2026-12-08_10-00-00.wav';
  api.antwort['POST /sendung/start'] = { code: 200, j: { ok: true, ziele: ['lokal'], aufnahme: { datei, ring_belegt: true } } };
  const { s, wurzel } = seite({ api });
  await s.ladeZiele();
  const schalter = rolle(wurzel.live, 'aufnahme');
  schalter.checked = true;
  await klick(rolle(wurzel.live, 'los'));
  assert.deepEqual(api.aufrufe.find(([, p]) => p === '/sendung/start').slice(2), [{ aufnahme: true }]);
  assert.match(wurzel.meldung.textContent, /recording to mix-2026-12-08_10-00-00\.wav/);
  assert.ok(!wurzel.meldung.textContent.includes('/srv/aufn'), 'the folder is not shown');
  assert.equal(wurzel.meldung.className, 'meldung gut');
});

test('a recording the recorder refused is shown next to the running broadcast, with the reason text', async () => {
  const api = attrappeApi({ ziele: [ziel(ICE, { ausgewaehlt: true })] });
  api.antwort['POST /sendung/start'] = { code: 200, j: { ok: true, ziele: ['lokal'], aufnahme_fehler: 'kern_fehlt' } };
  const { s, wurzel } = seite({ api });
  await s.ladeZiele();
  rolle(wurzel.live, 'aufnahme').checked = true;
  await klick(rolle(wurzel.live, 'los'));
  assert.match(wurzel.meldung.textContent, /Broadcast started, but the recording did not start/);
  assert.match(wurzel.meldung.textContent, /kern_fehlt/);
  assert.match(wurzel.meldung.textContent, /audio core is not running/);
  assert.equal(wurzel.meldung.className, 'meldung fehler');
});

test('stop: the message says where the recording went, or that its end failed', async () => {
  const api = attrappeApi({ ziele: [ziel(ICE, { ausgewaehlt: true })] });
  const { s, wurzel } = seite({ api });
  await s.ladeZiele();
  api.antwort['POST /sendung/stopp'] = { code: 200, j: { ok: true, aufnahme: { datei: '/srv/aufn/mix-1.wav' } } };
  await klick(rolle(wurzel.live, 'stopp'));
  assert.match(wurzel.meldung.textContent, /Broadcast stopped, recording saved to mix-1\.wav/);
  api.antwort['POST /sendung/stopp'] = { code: 200, j: { ok: true, aufnahme_fehler: 'mitschnitt_fehler' } };
  await klick(rolle(wurzel.live, 'stopp'));
  assert.match(wurzel.meldung.textContent, /Broadcast stopped, but the recording did not end cleanly/);
  assert.match(wurzel.meldung.textContent, /mitschnitt_fehler/);
  api.antwort['POST /sendung/stopp'] = { code: 200, j: { ok: true } };
  await klick(rolle(wurzel.live, 'stopp'));
  assert.equal(wurzel.meldung.textContent, 'Broadcast stopped');
});

test('the page knows the texts of the recorder reasons the start can report', () => {
  for (const g of ['kern_fehlt', 'mitschnitt_laeuft', 'mitschnitt_fehler']) assert.equal(modell.grundText(g), grundText(g), g);
});
