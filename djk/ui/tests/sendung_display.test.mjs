// Live streaming, task 22: the "Prepare sources" part of the OBS card, the display page and its model. The model (public/sendung/model.js) and the DOM binding
// (public/sendung/sendung.js) run on the DOM stand-in; one test wires the display page to the real /sendung area (real Router, temp folders, port 0).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { element } from './support/dom_mock.mjs';
import { stapel } from './support/sendung_stack.mjs';
import * as modell from '../public/sendung/model.js';
import { baueAnzeige, baueSeite } from '../public/sendung/sendung.js';

const SENDUNG_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'sendung');
const ANZEIGE = 'http://127.0.0.1:47199/sendung/anzeige.html';
const ANTWORT = { monitor: 'cypherdj_master_c.monitor', anzeige: ANZEIGE, obs_erreichbar: true, neu: true };

function* baum(e) { yield e; for (const k of e.kinder ?? []) yield* baum(k); }
const rolle = (w, r) => [...baum(w)].find((e) => e.dataset?.rolle === r) ?? null;
const lesbar = (w) => [...baum(w)].flatMap((e) => [e.textContent, e.href, e.title, e.innerHTML]).filter((x) => typeof x === 'string').join('\n');
const klick = async (e) => { for (const f of e.ereignisse.click ?? []) await f({ preventDefault() {}, target: e }); };

// ---- model ----------------------------------------------------------------------------------------------------------------------------------------

test('anzeigeZeile: the title, its source, the level as a share of -60 to 0 dBFS, and the words for silence and for no signal', () => {
  const z = modell.anzeigeZeile({ titel: 'Sunrise Set', quelle: 'manuell', pegel_db: -30, sender: true });
  assert.deepEqual([z.titel, z.quelleText, z.anteil, z.pegelText, z.stumm], ['Sunrise Set', 'set by hand', 0.5, '-30.0 dBFS', false]);
  assert.equal(modell.anzeigeZeile({ titel: 'x', quelle: 'deck', pegel_db: 0 }).anteil, 1);
  assert.equal(modell.anzeigeZeile({ titel: 'x', quelle: 'deck', pegel_db: 6.2 }).anteil, 1, 'above full scale is full');
  const still = modell.anzeigeZeile({ titel: 'x', quelle: 'deck', pegel_db: -200 });
  assert.deepEqual([still.anteil, still.pegelText, still.stumm], [0, 'silence', true]);
  const keiner = modell.anzeigeZeile({ titel: 'x', quelle: 'deck', pegel_db: null });
  assert.deepEqual([keiner.anteil, keiner.pegelText, keiner.stumm], [0, 'no signal', true]);
});

test('anzeigeZeile: no answer or a broken one shows an empty title and no signal, never a throw', () => {
  for (const j of [null, undefined, 5, 'x', {}, { titel: 7 }]) {
    const z = modell.anzeigeZeile(j);
    assert.deepEqual([z.titel, z.pegelText, z.stumm, z.anteil], ['', 'no signal', true, 0], JSON.stringify(j));
  }
  assert.equal(modell.anzeigeZeile({ titel: 'x', quelle: 'zzz', pegel_db: -10 }).quelleText, '');
  assert.equal(modell.anzeigeZeile({ titel: 'x', pegel_db: 'laut' }).pegelText, 'no signal');
});

test('quellenAntwort: the monitor, the display address and the way to add both in OBS; a hint when OBS did not answer', () => {
  const a = modell.quellenAntwort(ANTWORT);
  assert.equal(a.monitor, 'cypherdj_master_c.monitor');
  assert.equal(a.anzeige, ANZEIGE);
  assert.ok(a.zeilen.some((z) => z.includes('cypherdj_master_c.monitor')));
  assert.equal(a.obsHinweis, null);
  assert.match(modell.quellenAntwort({ ...ANTWORT, neu: false }).zeilen[0], /already/);
  assert.match(modell.quellenAntwort({ ...ANTWORT, obs_erreichbar: false }).obsHinweis, /OBS did not answer/);
});

test('quellenAntwort: an address or a monitor name of any other shape is dropped, so the page never links to something the server did not name', () => {
  assert.equal(modell.quellenAntwort({ ...ANTWORT, anzeige: 'javascript:alert(1)' }).anzeige, null);
  assert.equal(modell.quellenAntwort({ ...ANTWORT, anzeige: 'http://example.org/sendung/anzeige.html' }).anzeige, null);
  assert.equal(modell.quellenAntwort({ ...ANTWORT, monitor: 'alsa_output.pci' }).monitor, null);
  assert.equal(modell.quellenAntwort({ ...ANTWORT, monitor: 'cypherdj_master.monitor' }).monitor, 'cypherdj_master.monitor');
  assert.equal(modell.quellenAntwort(null), null);
  assert.equal(modell.quellenAntwort({}), null);
});

test('the reason texts of the source are English sentences the page can show', () => {
  assert.match(modell.grundText('quelle_senke_fehlt'), /virtual master source/);
  assert.match(modell.grundText('sendung_studio_fehlt'), /\w+ \w+/);
});

// ---- OBS card -------------------------------------------------------------------------------------------------------------------------------------

function obsSeite(antworten = {}, langsam = null) {
  const wurzel = { live: element('section'), ziele: element('section'), formular: element('section'), testserver: element('section'), meldung: element('p'),
    obs: element('section') };
  const aufrufe = [];
  const api = {
    get: async (p) => {
      aufrufe.push(['GET', p]);
      return antworten[`GET ${p}`] ?? (p === '/sendung/ziele' ? { code: 200, j: { ziele: [] } } : { code: 404, j: null });
    },
    post: async (p, b) => { aufrufe.push(['POST', p, b]); if (langsam) return langsam(); return antworten[`POST ${p}`] ?? { code: 200, j: { ok: true } }; },
  };
  const s = baueSeite({ doc: { createElement: (t) => element(t) }, wurzel, api, speicher: { lies: () => [], schreibe() {} }, jetzt: () => new Date() });
  return { s, wurzel, aufrufe };
}

test('the OBS card has "Prepare sources" and "Remove sources", enabled without a connection to OBS', () => {
  const { wurzel } = obsSeite();
  for (const r of ['quellen-vorbereiten', 'quellen-entfernen']) {
    const k = rolle(wurzel.obs, r);
    assert.ok(k, r);
    assert.equal(k.disabled, false, r);
  }
  assert.equal(rolle(wurzel.obs, 'quellen-vorbereiten').textContent, 'Prepare sources');
  assert.equal(rolle(wurzel.obs, 'quellen-antwort').kinder.length, 0, 'no answer before the click');
});

test('Prepare sources posts to the route, shows the monitor and a link to the display page, and says when OBS did not answer', async () => {
  const { wurzel, aufrufe } = obsSeite({ 'POST /sendung/quellen_vorbereiten': { code: 200, j: { ...ANTWORT, obs_erreichbar: false } } });
  await klick(rolle(wurzel.obs, 'quellen-vorbereiten'));
  assert.deepEqual(aufrufe.filter((x) => x[0] === 'POST').map((x) => x[1]), ['/sendung/quellen_vorbereiten']);
  const antwort = rolle(wurzel.obs, 'quellen-antwort');
  const text = lesbar(antwort);
  assert.match(text, /cypherdj_master_c\.monitor/);
  const link = rolle(antwort, 'quellen-anzeige');
  assert.equal(link.href, ANZEIGE);
  assert.equal(link.attribute.rel, 'noopener');
  assert.match(text, /OBS did not answer/);
  assert.equal(wurzel.meldung.className.includes('fehler'), false);
});

test('a refusal of Prepare sources shows the reason in the message line and in the answer, with the unit\'s own detail', async () => {
  const j = { ok: false, grund: 'quelle_senke_fehlt', text: 'x', fehler: 'quelle_senke_fehlt', detail: 'Connection refused' };
  const { wurzel } = obsSeite({ 'POST /sendung/quellen_vorbereiten': { code: 503, j } });
  await klick(rolle(wurzel.obs, 'quellen-vorbereiten'));
  assert.match(wurzel.meldung.textContent, /quelle_senke_fehlt: Connection refused/);
  assert.equal(wurzel.meldung.className, 'meldung fehler');
  assert.match(lesbar(rolle(wurzel.obs, 'quellen-antwort')), /quelle_senke_fehlt: Connection refused/);
  assert.equal(rolle(wurzel.obs, 'quellen-anzeige'), null);
});

test('Remove sources posts to its route, empties the answer and reports it', async () => {
  const { wurzel, aufrufe } = obsSeite({ 'POST /sendung/quellen_vorbereiten': { code: 200, j: ANTWORT } });
  await klick(rolle(wurzel.obs, 'quellen-vorbereiten'));
  assert.ok(rolle(wurzel.obs, 'quellen-anzeige'));
  await klick(rolle(wurzel.obs, 'quellen-entfernen'));
  assert.deepEqual(aufrufe.filter((x) => x[0] === 'POST').map((x) => x[1]), ['/sendung/quellen_vorbereiten', '/sendung/quellen_entfernen']);
  assert.equal(rolle(wurzel.obs, 'quellen-antwort').kinder.length, 0);
  assert.equal(wurzel.meldung.textContent, 'Sources removed');
});

test('a second click while the first runs asks once (a slow start must not be started twice)', async () => {
  let frei;
  const warte = new Promise((ok) => { frei = ok; });
  const { wurzel, aufrufe } = obsSeite({}, async () => { await warte; return { code: 200, j: ANTWORT }; });
  const k = rolle(wurzel.obs, 'quellen-vorbereiten');
  const eins = klick(k);
  const zwei = klick(k);
  frei();
  await Promise.all([eins, zwei]);
  assert.equal(aufrufe.filter((x) => x[0] === 'POST').length, 1);
});

// ---- display page ---------------------------------------------------------------------------------------------------------------------------------

function anzeigeSeite(antwort) {
  const wurzel = element('main');
  const api = { get: async (p) => (antwort === undefined ? { code: 0, j: null } : typeof antwort === 'function' ? antwort(p) : { code: 200, j: antwort }) };
  const s = baueAnzeige({ doc: { createElement: (t) => element(t) }, wurzel, api });
  return { s, wurzel };
}

test('the display page shows the title and the level; it asks only /sendung/anzeige', async () => {
  const gefragt = [];
  const j = { titel: 'Sunrise Set', quelle: 'deck', pegel_db: -12, sender: true };
  const { s, wurzel } = anzeigeSeite((p) => { gefragt.push(p); return { code: 200, j }; });
  await s.aktualisiere();
  assert.deepEqual(gefragt, ['/sendung/anzeige']);
  assert.equal(rolle(wurzel, 'anzeige-titel').textContent, 'Sunrise Set');
  const pegel = rolle(wurzel, 'anzeige-pegel');
  assert.equal(pegel.dataset.wert, '0.8');
  assert.match(rolle(wurzel, 'anzeige-pegeltext').textContent, /-12\.0 dBFS/);
  assert.equal(wurzel.klassen.has('stumm'), false);
});

test('the display page marks silence and an unreachable server without throwing, and recovers on the next good answer', async () => {
  let antwort = { code: 200, j: { titel: 'A', quelle: 'deck', pegel_db: null, sender: false } };
  const { s, wurzel } = anzeigeSeite(() => antwort);
  await s.aktualisiere();
  assert.equal(wurzel.klassen.has('stumm'), true);
  assert.equal(rolle(wurzel, 'anzeige-pegeltext').textContent, 'no signal');
  antwort = { code: 0, j: null };
  await s.aktualisiere();
  assert.equal(rolle(wurzel, 'anzeige-titel').textContent, '', 'a lost server shows no old title as if it were current');
  assert.equal(wurzel.klassen.has('stumm'), true);
  antwort = { code: 200, j: { titel: 'B', quelle: 'manuell', pegel_db: -3, sender: true } };
  await s.aktualisiere();
  assert.deepEqual([rolle(wurzel, 'anzeige-titel').textContent, wurzel.klassen.has('stumm')], ['B', false]);
});

test('the display page shows a title as text, never as markup', async () => {
  const { s, wurzel } = anzeigeSeite({ titel: '<img src=x onerror=alert(1)>', quelle: 'manuell', pegel_db: -3 });
  await s.aktualisiere();
  assert.equal(rolle(wurzel, 'anzeige-titel').textContent, '<img src=x onerror=alert(1)>');
  assert.ok(![...baum(wurzel)].some((e) => /<img/.test(e.innerHTML)), 'markup written');
});

test('the display page against the real area: the title the observer holds and a level from the unit file', async (t) => {
  const s = await stapel(t);
  assert.equal((await s.post('/sendung/titel', { titel: 'Live Now' })).code, 200);
  fs.writeFileSync(path.join(s.shm, 'anzeige.json'), JSON.stringify({ pegel_db: -18, aktualisiert_ms: Date.now() }));
  const w = element('main');
  const seite = baueAnzeige({ doc: { createElement: (x) => element(x) }, wurzel: w, api: { get: (p) => s.get(p) } });
  await seite.aktualisiere();
  assert.equal(rolle(w, 'anzeige-titel').textContent, 'Live Now');
  assert.match(rolle(w, 'anzeige-pegeltext').textContent, /-18\.0 dBFS/);
});

// ---- files ----------------------------------------------------------------------------------------------------------------------------------------

test('display.html loads the shared script and style by relative path, has no inline script, no external address and a mount point', () => {
  const html = fs.readFileSync(path.join(SENDUNG_DIR, 'display.html'), 'utf8');
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<link rel="stylesheet" href="sendung\.css">/);
  assert.match(html, /<script type="module" src="sendung\.js"><\/script>/);
  assert.ok(!/<script(?![^>]*\ssrc=)[^>]*>/.test(html), 'an inline script');
  assert.match(html, /id="anzeige-wurzel"/);
  assert.ok(!/https?:\/\//.test(html), 'an absolute address');
  assert.ok(!/\sstyle=/.test(html), 'an inline style');
});

test('the shared script starts the Broadcast page only where its mount point is, and the display only where its own is', () => {
  const js = fs.readFileSync(path.join(SENDUNG_DIR, 'sendung.js'), 'utf8');
  assert.match(js, /getElementById\('anzeige-wurzel'\)/);
  assert.match(js, /if \(!w\('live'\)\) return;/);
});
