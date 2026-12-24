// Route area `inhalt` (content model slice 1, task 6): /inhalt/*, /proj/clip/:id/inhalt and the job routes against the InhaltAnalyse interface.
// No studio server and no shared test instance: the area is built with a stub BereichKontext, a stub project access and a temp store, and
// served by a small HTTP server on port 0 that dispatches like areas/server/anfrage.ts (router.finde, then the fremdePost check).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Router } from '../http/router.ts';
import { postAbgewiesen } from '../http/transport.ts';
import { inhaltBereich } from '../areas/inhalt/area.ts';
import { keineAnalyse } from '../areas/inhalt/analysis_schnitt.ts';
import { InhaltAblage } from '../inhalt/storage.ts';
import { InhaltZugang } from '../inhalt/access.ts';
import { bereichsSicht } from '../inhalt/area_view.ts';

const SHA = 'cd' + '0123456789abcdef'.repeat(3) + '0123456789abcd';
const ANDERE = 'cd' + '0123456789abcdef'.repeat(2) + 'fedcba9876543210' + '0123456789abcd';   // same first 16 characters as SHA
const JETZT = new Date('2026-12-02T08:00:00Z');
const umschlag = (art, eintraege, sha = SHA) => ({
  format: 'cypherdj-inhalt/1', art, quelle_sha: sha, ara: ['noten', 'tempo', 'takte', 'stimmung', 'tonarten', 'akkorde'].includes(art),
  erzeuger: { name: 'test', version: '1' }, grad: 'erkannt', erzeugt: '2026-12-02T07:00:00Z', eintraege,
});
const beat = (s, eins = false) => ({ s, eins, konf: null });
const tempo120 = () => umschlag('tempo', [{ s: 0, viertel: 0 }, { s: 10, viertel: 20 }]);
const audioClip = (extra = {}) => ({ id: 'c1', art: 'audio', name: 'x', start_beat: 8, laenge_beats: 16, quelle: { sha256: SHA, pfad_hinweis: 'x.wav' }, dekodiert: 'fertig',
  offset_s: 2, gain_db: 0, fade_ein_beats: 0, fade_aus_beats: 0, ...extra });
const warp = () => ({ an: true, modus: 'complex', marker: [[0, 0], [4, 8], [8, 24]], versatz_beats: 2, quelle: 'werkstatt', transpose_st: 0, detune_ct: 0 });

async function aufbau(t, { projekt = null, analyse, quellPfad } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'inhalt-routen-'));
  const ablage = new InhaltAblage({ ordner: path.join(d, 'inhalt') });
  const zugang = new InhaltZugang({ ablage, jetzt: () => JETZT });
  const ereignisse = []; let quelle = 'andreas';
  const ctx = { verteile: (e) => ereignisse.push(e), quelle: () => quelle, log: () => {}, sende: () => 0, warteQuittung: async () => null, kiGestoppt: () => false };
  const stand = { projekt };
  const proj = { offen: () => (stand.projekt ? { slug: 'p', ordner: d, projekt: stand.projekt, verlauf: {} } : null) };
  const bereich = inhaltBereich(ctx, proj, { inhalt: zugang, ablage, ...(analyse ? { analyse } : {}), ...(quellPfad ? { quellPfad } : {}) });
  const router = new Router();
  router.melde(bereich);
  let port = 0;
  const srv = http.createServer(async (q, a) => {
    const url = new URL(q.url, 'http://127.0.0.1');
    const r = router.finde(q.method, url.pathname);
    if (!r) { a.writeHead(404); return a.end(); }
    if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
    await r.handler(q, a, url);
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  port = srv.address().port;
  t.after(() => { srv.closeAllConnections(); srv.close(); fs.rmSync(d, { recursive: true, force: true }); });
  const ruf = async (m, p, body, kopf = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: m, headers: m === 'POST' ? { 'content-type': 'application/json', ...kopf } : kopf,
      ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) });
    return { code: r.status, j: await r.json() };
  };
  return { d, ablage, zugang, ruf, router, ereignisse, stand, setzeQuelle: (q) => { quelle = q; }, port: () => port };
}

const projektMit = (...clips) => ({ tempo_bpm: 120, spuren: [{ id: 's1', clips }] });
const fehlerVon = (r) => [r.code, r.j.fehler];

test('router table: the job routes come before :sha, every path resolves to this area, POST routes carry fremdePost', async (t) => {
  const x = await aufbau(t);
  const liste = x.router.liste();
  assert.deepEqual(liste.slice(0, 3).map((r) => `${r.methode} ${r.pfad}`), ['GET /inhalt/analyse', 'POST /inhalt/analyse', 'POST /inhalt/analyse/abbrechen']);
  assert.ok(liste.every((r) => r.bereich === 'inhalt'));
  assert.ok(liste.filter((r) => r.methode === 'POST').every((r) => r.schutz === 'fremdePost'));
  for (const [m, p] of [['GET', `/inhalt/${SHA}`], ['GET', `/inhalt/${SHA}/beats`], ['POST', `/inhalt/${SHA}/beats/korrektur`], ['GET', '/proj/clip/c1/inhalt']]) {
    assert.equal(x.router.finde(m, p)?.methode, m, `${m} ${p}`);
  }
  assert.equal(x.router.finde('GET', '/inhalt/analyse').pfad, '/inhalt/analyse', 'analyse is the exact route, not a sha');
  assert.equal(x.router.finde('GET', '/proj/clips/c1/inhalt'), null);
  assert.equal(x.router.finde('POST', '/proj/clip/c1/inhalt'), null);
});

test('router table: the page modules under public/inhalt/ are left to the static server (found 2026-12-02: the page did not start)', async (t) => {
  const x = await aufbau(t);
  const dateien = fs.readdirSync(new URL('../public/inhalt/', import.meta.url)).filter((n) => n.endsWith('.js'));
  assert.ok(dateien.length >= 4, dateien.join(' '));
  for (const n of dateien) assert.equal(x.router.finde('GET', `/inhalt/${n}`), null, `/inhalt/${n} must reach the page's static files`);
  assert.equal(x.router.finde('GET', `/inhalt/${SHA}/beats.json`), null, 'a dotted path is never a source');
});

test('GET /inhalt/:sha: summary by full sha and by prefix; unknown, ambiguous and malformed shas are refused', async (t) => {
  const x = await aufbau(t);
  await x.zugang.schreibeErkannt(umschlag('beats', [beat(0), beat(1)]));
  await x.zugang.schreibeErkannt(umschlag('beats', [beat(0)], ANDERE));
  await x.ablage.quelleMerken(SHA, { frames: 480000, sr: 48000, kanaele: 2, pfad: '/tmp/x.wav' });
  const voll = await x.ruf('GET', `/inhalt/${SHA}`);
  assert.equal(voll.code, 200);
  assert.equal(voll.j.quelle_sha, SHA);
  assert.equal(voll.j.quelle.erster_pfad, '/tmp/x.wav');
  assert.deepEqual(voll.j.arten.beats, { grad: 'erkannt', erzeuger: { name: 'test', version: '1' }, eintraege: 2, korrigiert: 0 });
  const lang = await x.ruf('GET', `/inhalt/${SHA.slice(0, 40)}`);
  assert.equal(lang.j.quelle_sha, SHA, 'a prefix that names one source resolves');
  const mehr = await x.ruf('GET', `/inhalt/${SHA.slice(0, 16)}`);
  assert.deepEqual(fehlerVon(mehr), [409, 'sha_mehrdeutig']);
  assert.match(mehr.j.text, /2 sources start with/);
  assert.deepEqual(fehlerVon(await x.ruf('GET', `/inhalt/${'0'.repeat(64)}`)), [404, 'inhalt_unbekannt']);
  assert.deepEqual(fehlerVon(await x.ruf('GET', '/inhalt/abc')), [404, 'inhalt_unbekannt'], 'a prefix shorter than 16 characters names nothing');
  assert.deepEqual(fehlerVon(await x.ruf('GET', `/inhalt/${SHA.toUpperCase()}`)), [404, 'inhalt_unbekannt']);
});

test('GET /inhalt/:sha/:art: merged by default, one layer with ?schicht=, refusals', async (t) => {
  const x = await aufbau(t);
  await x.zugang.schreibeErkannt(umschlag('beats', [beat(0), beat(1), beat(2)]));
  const m = await x.ruf('GET', `/inhalt/${SHA.slice(0, 16)}/beats`);
  assert.equal(m.code, 200);
  assert.equal(m.j.eintraege.length, 3);
  assert.equal(m.j.korrigiert, 0);
  assert.ok(m.j.eintraege.every((e) => e.grad === 'erkannt'));
  const roh = await x.ruf('GET', `/inhalt/${SHA}/beats?schicht=erkannt`);
  assert.equal(roh.j.format, 'cypherdj-inhalt/1');
  assert.equal(roh.j.eintraege[0].grad, undefined, 'the stored layer carries no per-entry grade');
  assert.deepEqual(fehlerVon(await x.ruf('GET', `/inhalt/${SHA}/beats?schicht=korrektur`)), [404, 'inhalt_unbekannt']);
  assert.deepEqual(fehlerVon(await x.ruf('GET', `/inhalt/${SHA}/onsets`)), [404, 'inhalt_unbekannt'], 'nothing known for the kind');
  assert.deepEqual(fehlerVon(await x.ruf('GET', `/inhalt/${SHA}/gibtsnicht`)), [400, 'art_unbekannt']);
  assert.deepEqual(fehlerVon(await x.ruf('GET', `/inhalt/${SHA}/beats?schicht=merged`)), [400, 'argument_ungueltig']);
  assert.ok((await x.ruf('GET', `/inhalt/${SHA}/gibtsnicht`)).j.text.length > 3);
});

test('POST correction: justiert shows in the merged GET, bestaetigt replaces it, von follows the caller, take-back', async (t) => {
  const x = await aufbau(t);
  await x.zugang.schreibeErkannt(umschlag('beats', [beat(0), beat(1), beat(2), beat(3), beat(4)]));
  const url = `/inhalt/${SHA.slice(0, 16)}/beats/korrektur`;
  const r = await x.ruf('POST', url, { bereich: [1.5, 3.5], eintraege: [beat(2.1, true), beat(3.1)], grad: 'justiert' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.eintraege.map((e) => [e.s, e.grad]), [[0, 'erkannt'], [1, 'erkannt'], [2.1, 'justiert'], [3.1, 'justiert'], [4, 'erkannt']]);
  assert.equal(r.j.korrigiert, 1, 'the answer is the merged envelope');
  const get = await x.ruf('GET', `/inhalt/${SHA}/beats`);
  assert.deepEqual(get.j.eintraege.map((e) => e.grad), ['erkannt', 'erkannt', 'justiert', 'justiert', 'erkannt']);
  let k = await x.zugang.lies(SHA, 'beats', { schicht: 'korrektur' });
  assert.deepEqual([k.stuecke.length, k.stuecke[0].von, k.stuecke[0].achse, k.stuecke[0].zeit], [1, 'andreas', 's', '2026-12-02T08:00:00Z']);
  x.setzeQuelle('cypher');
  assert.equal((await x.ruf('POST', url, { bereich: [1.5, 3.5], eintraege: [beat(2.1, true), beat(3.1)], grad: 'bestaetigt' })).code, 200);
  k = await x.zugang.lies(SHA, 'beats', { schicht: 'korrektur' });
  assert.deepEqual([k.stuecke.length, k.stuecke[0].grad, k.stuecke[0].von], [1, 'bestaetigt', 'cypher'], 'the same range replaces the piece');
  const mit = await x.ruf('POST', url, { bereich: [3.6, 9], eintraege: [], grad: 'justiert', von: 'werkstatt' });
  assert.equal(mit.code, 200);
  assert.deepEqual(mit.j.eintraege.map((e) => e.s), [0, 1, 2.1, 3.1], 'an empty piece deletes the detected entries of its range');
  const weg = await x.ruf('POST', url, { bereich: [3.6, 9], zuruecknehmen: true });
  assert.equal(weg.code, 200);
  assert.deepEqual(weg.j.eintraege.map((e) => e.s), [0, 1, 2.1, 3.1, 4]);
  assert.equal(weg.j.korrigiert, 1);
});

// The page sends every beat of the view as one piece; a long track is well past the 32768 characters of the small reader
test('POST correction takes the beats of a long track (more than 32768 characters)', async (t) => {
  const x = await aufbau(t);
  const beats = Array.from({ length: 2400 }, (_, i) => beat(i));
  await x.zugang.schreibeErkannt(umschlag('beats', beats));
  const body = { bereich: [0, 3000], eintraege: beats, grad: 'bestaetigt' };
  assert.ok(JSON.stringify(body).length > 32768);
  const r = await x.ruf('POST', `/inhalt/${SHA}/beats/korrektur`, body);
  assert.equal(r.code, 200, JSON.stringify(r.j).slice(0, 200));
  assert.equal(r.j.eintraege.length, 2400);
});

test('POST correction refusals carry the rule code of the contract', async (t) => {
  const x = await aufbau(t);
  await x.zugang.schreibeErkannt(umschlag('beats', [beat(0), beat(1)]));
  const url = `/inhalt/${SHA}/beats/korrektur`;
  const aus = await x.ruf('POST', url, { bereich: [0, 1], eintraege: [beat(5)], grad: 'justiert' });
  assert.deepEqual(fehlerVon(aus), [400, 'korrektur_ungueltig']);
  assert.match(aus.j.text, /^stueck_ausserhalb: /);
  const ord = await x.ruf('POST', url, { bereich: [0, 9], eintraege: [beat(2), beat(1)], grad: 'justiert' });
  assert.match(ord.j.text, /^reihenfolge: /);
  const eintrag = await x.ruf('POST', url, { bereich: [0, 9], eintraege: [{ s: 1 }], grad: 'justiert' });
  assert.deepEqual(fehlerVon(eintrag), [400, 'korrektur_ungueltig']);
  assert.match((await x.ruf('POST', url, { bereich: [0, 9], eintraege: [], grad: 'erkannt' })).j.text, /^stueck_grad: /);
  assert.deepEqual(fehlerVon(await x.ruf('POST', url, { bereich: [0, 9], grad: 'justiert' })), [400, 'korrektur_ungueltig'], 'no eintraege');
  const einzel = await x.ruf('POST', `/inhalt/${SHA}/stimmung/korrektur`, { bereich: [0, 9], eintraege: [], grad: 'justiert' });
  assert.deepEqual(fehlerVon(einzel), [400, 'korrektur_ungueltig']);
  assert.match(einzel.j.text, /^bereich_einzelwert: /);
  assert.deepEqual(fehlerVon(await x.ruf('POST', url, { eintraege: [], grad: 'justiert' })), [400, 'argument_ungueltig'], 'bereich is required');
  assert.deepEqual(fehlerVon(await x.ruf('POST', url, { bereich: 'x', eintraege: [], grad: 'justiert' })), [400, 'argument_ungueltig']);
  assert.deepEqual(fehlerVon(await x.ruf('POST', url, { bereich: null, eintraege: [], grad: 'justiert', extra: 1 })), [400, 'argument_ungueltig']);
  assert.deepEqual(fehlerVon(await x.ruf('POST', url, '{"a":')), [400, 'argument_ungueltig']);
  assert.deepEqual(fehlerVon(await x.ruf('POST', `/inhalt/${SHA}/gibtsnicht/korrektur`, { bereich: null })), [400, 'art_unbekannt']);
  assert.deepEqual(fehlerVon(await x.ruf('POST', `/inhalt/${'1'.repeat(64)}/beats/korrektur`, { bereich: [0, 1], eintraege: [], grad: 'justiert' })), [404, 'inhalt_unbekannt']);
  assert.equal(await x.zugang.lies(SHA, 'beats', { schicht: 'korrektur' }), null, 'every refusal left the store alone');
});

test('POST without an own origin or without JSON is refused before the handler (fremdePost)', async (t) => {
  const x = await aufbau(t);
  await x.zugang.schreibeErkannt(umschlag('beats', [beat(0), beat(1)]));
  const body = { bereich: [0, 9], eintraege: [], grad: 'justiert' };
  const fremd = await x.ruf('POST', `/inhalt/${SHA}/beats/korrektur`, body, { origin: 'https://boese.example' });
  assert.deepEqual(fehlerVon(fremd), [403, 'fremde_herkunft']);
  const text = await fetch(`http://127.0.0.1:${x.port()}/inhalt/${SHA}/beats/korrektur`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'text/plain' } });
  assert.equal(text.status, 415);
  for (const p of ['/inhalt/analyse', '/inhalt/analyse/abbrechen']) {
    assert.equal((await x.ruf('POST', p, {}, { origin: 'https://boese.example' })).code, 403, p);
  }
  assert.equal(await x.zugang.lies(SHA, 'beats', { schicht: 'korrektur' }), null);
  const eigen = await x.ruf('POST', `/inhalt/${SHA}/beats/korrektur`, body, { origin: `http://127.0.0.1:${x.port()}` });
  assert.equal(eigen.code, 200, 'positive control: the own origin passes');
});

test('GET /proj/clip/:id/inhalt: the answer equals bereichsSicht called directly (warped clip, loop copies)', async (t) => {
  const clip = audioClip({ warp: warp(), loop_beats: 8 });
  const x = await aufbau(t, { projekt: projektMit(clip) });
  const onsets = umschlag('onsets', [0, 2, 4, 6, 8].map((s) => ({ s, staerke: 1 })));
  const tonarten = umschlag('tonarten', [0, 3, 9].map((s, i) => ({ grundton: i, intervalle: [0, 2, 4, 5, 7, 9, 11, 0, 0, 0, 0, 0], name: `k${i}`, s, viertel: s * 2 })));
  for (const u of [tempo120(), onsets, tonarten, umschlag('beats', [beat(2), beat(4)])]) await x.zugang.schreibeErkannt(u);
  await x.zugang.schreibeKorrektur(SHA, 'onsets', { bereich: [3.5, 4.5], eintraege: [{ s: 4.1, staerke: 0.5 }], grad: 'justiert', von: 'andreas' });
  const r = await x.ruf('GET', '/proj/clip/c1/inhalt');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.clip_id, 'c1');
  assert.equal(r.j.quelle_sha, SHA);
  assert.equal(r.j.start_beat, 8, 'the song beat where the clip starts (the hand tool picks the key segment at the clip start with it)');
  assert.deepEqual(Object.keys(r.j.arten).sort(), ['beats', 'onsets', 'tempo', 'tonarten'], 'only the kinds that are present');
  for (const art of ['onsets', 'tonarten', 'beats', 'tempo']) {
    const erwartet = bereichsSicht(clip, 120, await x.zugang.lies(SHA, art), await x.zugang.lies(SHA, 'tempo'));
    assert.deepEqual(r.j.arten[art], JSON.parse(JSON.stringify(erwartet)), art);
  }
  // warp: 2 s -> clip beat 4 - 2 = 2; 4.1 s -> 8 + 0.1 * 4 - 2 = 6.4; song beat = start_beat 8 + copy start (0, 8) + clip beat
  const h = r.j.arten.onsets.eintraege.map((e) => [e.kopie, Math.round(e.beat * 1e9) / 1e9, e.quell_s, e.grad]);
  assert.deepEqual(h, [[0, 10, 2, 'erkannt'], [0, 14.4, 4.1, 'justiert'], [1, 18, 2, 'erkannt'], [1, 22.4, 4.1, 'justiert']]);
  assert.equal(r.j.arten.onsets.korrigiert, 1);
  const eng = await x.ruf('GET', '/proj/clip/c1/inhalt?art=beats,tempo');
  assert.deepEqual(Object.keys(eng.j.arten).sort(), ['beats', 'tempo']);
});

test('GET /proj/clip/:id/inhalt: unwarped single-value kind, quarter kind without a tempo, empty answer, refusals', async (t) => {
  const clip = audioClip();
  const x = await aufbau(t, { projekt: projektMit(clip, { id: 'm1', art: 'midi', name: 'n', start_beat: 0, laenge_beats: 4, noten: [] }) });
  assert.deepEqual((await x.ruf('GET', '/proj/clip/c1/inhalt')).j, { clip_id: 'c1', quelle_sha: SHA, start_beat: 8, arten: {} }, 'a source without content answers an empty list');
  await x.zugang.schreibeErkannt(umschlag('stimmung', [{ a4_hz: 440, cent: Array(12).fill(0), grundton: 0, name: 'x' }]));
  await x.zugang.schreibeErkannt(umschlag('takte', [{ zaehler: 4, nenner: 4, s: 2, viertel: 0 }, { zaehler: 4, nenner: 4, s: 4, viertel: 4 }]));
  const r = await x.ruf('GET', '/proj/clip/c1/inhalt');
  assert.deepEqual(r.j.arten.stimmung.eintraege.map((e) => [e.beat, e.kopie, e.quell_s]), [[8, 0, undefined]], 'single value: once, at the clip start, no source second');
  assert.equal(r.j.arten.takte.grund, 'tempo_fehlt');
  assert.deepEqual(r.j.arten.takte.eintraege.map((e) => [e.quell_s, e.beat]), [[2, 8], [4, 12]], 'placed by s, the quarter stays as stored');
  assert.deepEqual(fehlerVon(await x.ruf('GET', '/proj/clip/m1/inhalt')), [409, 'kein_audioclip']);
  assert.deepEqual(fehlerVon(await x.ruf('GET', '/proj/clip/zz/inhalt')), [404, 'clip_unbekannt']);
  assert.deepEqual(fehlerVon(await x.ruf('GET', '/proj/clip/c1/inhalt?art=beats,nein')), [400, 'art_unbekannt']);
  x.stand.projekt = null;
  assert.deepEqual(fehlerVon(await x.ruf('GET', '/proj/clip/c1/inhalt')), [409, 'kein_projekt']);
});

// a recording stand-in of the job interface (task 9 implements the real one)
function attrappeAnalyse() {
  const a = { aufrufe: [], laeuft: false, antwort: { auftrag_id: 'a1' }, abgebrochen: 0, hat: null,
    laeuft_() { return a.laeuft; } };
  return Object.assign(a, {
    laeuft: () => a.laeuft_run, stand: () => (a.aufrufe.length ? { auftrag_id: 'a1', sha: a.aufrufe.at(-1).sha, laeuft: true } : null),
    starte(x) { a.aufrufe.push(x); return a.antwort; }, abbrechen() { a.abgebrochen++; return a.abgebrochen === 1; },
    beiStand(f) { a.hat = f; }, laeuft_run: false,
  });
}

test('job routes with the stub: state answers not running, a start is refused with 503 analyse_fehlt, an abort changes nothing', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'inhalt-quelle-')); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const datei = path.join(d, 'x.wav'); fs.writeFileSync(datei, 'x');
  const x = await aufbau(t, { projekt: projektMit(audioClip()), quellPfad: () => datei });
  assert.deepEqual((await x.ruf('GET', '/inhalt/analyse')).j, { laeuft: false, stand: null });
  const r = await x.ruf('POST', '/inhalt/analyse', { clip_id: 'c1' });
  assert.deepEqual(fehlerVon(r), [503, 'analyse_fehlt']);
  assert.deepEqual((await x.ruf('POST', '/inhalt/analyse/abbrechen', {})).j, { ok: true, abgebrochen: false });
  assert.equal(keineAnalyse.laeuft(), false);
});

test('POST /inhalt/analyse with an interface stand-in: clip_id and sha, grund, arten, every refusal', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'inhalt-quelle-')); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const datei = path.join(d, 'x.wav'); fs.writeFileSync(datei, 'x');
  const an = attrappeAnalyse();
  const gefragt = [];
  const x = await aufbau(t, { analyse: an, projekt: projektMit(audioClip(), { id: 'm1', art: 'midi', name: 'n', start_beat: 0, laenge_beats: 4, noten: [] }),
    quellPfad: (sha, hinweis) => { gefragt.push([sha, hinweis]); return datei; } });
  const r = await x.ruf('POST', '/inhalt/analyse', { clip_id: 'c1', arten: ['beats', 'beats', 'onsets'] });
  assert.deepEqual([r.code, r.j.ok, r.j.auftrag_id, r.j.sha], [200, true, 'a1', SHA], JSON.stringify(r.j));
  assert.deepEqual(an.aufrufe[0], { sha: SHA, pfad: datei, arten: ['beats', 'onsets'], clip_id: 'c1', grund: 'seite' });
  assert.deepEqual(gefragt, [[SHA, 'x.wav']], 'the path comes from the session resolver, with the clip hint');
  assert.deepEqual(x.ereignisse.at(-1), { a: 'proj', f: { inhalt: { auftrag_id: 'a1', sha: SHA, laeuft: true } } }, 'a start is announced over SSE');
  x.setzeQuelle('cypher');
  await x.ruf('POST', '/inhalt/analyse', { clip_id: 'c1' });
  assert.deepEqual([an.aufrufe[1].grund, 'arten' in an.aufrufe[1]], ['hand', false]);
  // by sha: path from quelle.json
  await x.ablage.quelleMerken(SHA, { frames: 10, sr: 48000, kanaele: 1, pfad: datei });
  const s = await x.ruf('POST', '/inhalt/analyse', { sha: SHA.slice(0, 20) });
  assert.equal(s.code, 200, JSON.stringify(s.j));
  assert.deepEqual([an.aufrufe[2].sha, an.aufrufe[2].pfad], [SHA, datei]);
  // pushed progress goes out as SSE
  an.hat({ auftrag_id: 'a1', laeuft: false });
  assert.deepEqual(x.ereignisse.at(-1), { a: 'proj', f: { inhalt: { auftrag_id: 'a1', laeuft: false } } });
  // refusals of the job
  an.antwort = { fehler: 'analyse_laeuft' };
  assert.deepEqual(fehlerVon(await x.ruf('POST', '/inhalt/analyse', { clip_id: 'c1' })), [409, 'analyse_laeuft']);
  an.antwort = { fehler: 'aufnahme_laeuft' };
  assert.deepEqual(fehlerVon(await x.ruf('POST', '/inhalt/analyse', { clip_id: 'c1' })), [409, 'aufnahme_laeuft']);
  const n = an.aufrufe.length;
  // refusals of the door: the job is never asked
  assert.deepEqual(fehlerVon(await x.ruf('POST', '/inhalt/analyse', { clip_id: 'm1' })), [409, 'kein_audioclip']);
  assert.deepEqual(fehlerVon(await x.ruf('POST', '/inhalt/analyse', { clip_id: 'zz' })), [404, 'clip_unbekannt']);
  assert.deepEqual(fehlerVon(await x.ruf('POST', '/inhalt/analyse', {})), [400, 'argument_ungueltig']);
  assert.deepEqual(fehlerVon(await x.ruf('POST', '/inhalt/analyse', { clip_id: 'c1', sha: SHA })), [400, 'argument_ungueltig']);
  assert.deepEqual(fehlerVon(await x.ruf('POST', '/inhalt/analyse', { clip_id: 'c1', frisch: true })), [400, 'argument_ungueltig']);
  assert.deepEqual(fehlerVon(await x.ruf('POST', '/inhalt/analyse', { clip_id: 'c1', arten: ['nein'] })), [400, 'art_unbekannt']);
  assert.deepEqual(fehlerVon(await x.ruf('POST', '/inhalt/analyse', { clip_id: 'c1', arten: ['groove'] })), [400, 'art_unbekannt'], 'a kind without a producer');
  assert.deepEqual(fehlerVon(await x.ruf('POST', '/inhalt/analyse', { clip_id: 'c1', arten: [] })), [400, 'argument_ungueltig']);
  assert.deepEqual(fehlerVon(await x.ruf('POST', '/inhalt/analyse', { sha: '0'.repeat(64) })), [404, 'inhalt_unbekannt']);
  x.stand.projekt = null;
  assert.deepEqual(fehlerVon(await x.ruf('POST', '/inhalt/analyse', { clip_id: 'c1' })), [409, 'kein_projekt']);
  assert.equal(an.aufrufe.length, n, 'no refusal reached the job');
  // abort
  assert.deepEqual((await x.ruf('POST', '/inhalt/analyse/abbrechen', {})).j, { ok: true, abgebrochen: true });
  assert.deepEqual((await x.ruf('POST', '/inhalt/analyse/abbrechen', {})).j, { ok: true, abgebrochen: false });
  assert.deepEqual(fehlerVon(await x.ruf('POST', '/inhalt/analyse/abbrechen', { x: 1 })), [400, 'argument_ungueltig']);
});

test('POST /inhalt/analyse: a source file that is gone is refused with quelle_fehlt before the job is asked', async (t) => {
  const an = attrappeAnalyse();
  const x = await aufbau(t, { analyse: an, projekt: projektMit(audioClip()), quellPfad: () => '/nicht/da.wav' });
  assert.deepEqual(fehlerVon(await x.ruf('POST', '/inhalt/analyse', { clip_id: 'c1' })), [409, 'quelle_fehlt']);
  await x.zugang.schreibeErkannt(umschlag('beats', [beat(0)]));
  assert.deepEqual(fehlerVon(await x.ruf('POST', '/inhalt/analyse', { sha: SHA })), [409, 'quelle_fehlt'], 'no quelle.json');
  assert.equal(an.aufrufe.length, 0);
});
