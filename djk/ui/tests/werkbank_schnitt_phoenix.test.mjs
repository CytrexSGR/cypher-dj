// Phoenix task 14: the PHOENIX button on the cut strip (public/werkbank/schnitt_phoenix.js). Run against the DOM stand-in; the requests
// the page sends are asserted, not only the markup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

installiere();
const { bindeWerkbank } = await import('../public/werkbank/werkbank.js');

const bk = (nr, graph) => ({
  id: `s${nr}`, nr, name: `T${nr}`, farbe: '#2fd6c3', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph, parameter: {} }, clips: [],
});
const projektMit = (spuren, rev = 1) => ({
  name: 'M', rev, werkbank: { schema: 1 }, tempo_bpm: 130, taktart: [4, 4], loop: { an: true, von_beat: 0, bis_beat: 16 }, spuren,
});
const post = (w, k) => fetch(w, { method: 'POST', body: JSON.stringify(k) });
const ruhe = async () => { for (let i = 0; i < 12; i++) await new Promise((ok) => setImmediate(ok)); };
const GETS = (weg) => attrappe.anrufe.filter((a) => a.methode === 'GET' && a.url.split('?')[0] === weg);
const POSTS = (weg) => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === weg);
const letzter = (kopf) => { const [m, u] = kopf.split(' '); return attrappe.anrufe.filter((a) => a.methode === m && a.url === u).at(-1); };

let schnittQuelle = { art: 'loop', ref: 'break' };   // the source the stand-in server reports for every cut
const schnittJson = (id, n = 16) => ({
  schema: 1, id, name: `Break ${id}`, quelle: schnittQuelle, bpm: 128, beats: 16, frames: n * 5625, methode: 'raster',
  grenzen: Array.from({ length: n + 1 }, (_, k) => k * 5625),
  guete: Array.from({ length: n }, () => ({ staerke: null, raster_abstand_beats: 0 })),
});
function welle() {
  const spalten = 600, b = new ArrayBuffer(16 + spalten * 4), v = new DataView(b);
  'DJKW'.split('').forEach((c, i) => v.setUint8(i, c.charCodeAt(0)));
  v.setUint32(4, 1, true); v.setUint32(8, 150, true); v.setUint32(12, spalten, true);
  for (let i = 0; i < spalten * 4; i++) v.setUint8(16 + i, 40 + (i % 90));
  return b;
}
const WELLE = welle();
let wurzel, w;
const $w = (n) => wurzel.querySelector(`[data-w="${n}"]`);
const streifen = () => $w('schnitt');
const scheibeEl = (i) => {
  const e = streifen().querySelectorAll('[data-w="schnitt-scheibe"]').find((x) => x.dataset.scheibe === String(i));
  assert.ok(e, `no slice ${i}`);
  return e;
};
const knopf = (text) => streifen().querySelectorAll('[data-w="schnitt-aktion"]').find((b) => b.textContent === text);
const klick = (el, ev = {}) => el.dispatch('click', ev);
const box = () => $w('ton');
const wahlSelect = () => box().querySelectorAll('[data-w="ton-grund"]')[0];
const erkanntText = () => box().querySelectorAll('[data-w="ton-erkannt"]')[0].textContent;

// s1 plays the cut x (a slice track), s2 plays a tone, s3 plays another tone
function aufbau(projekt, quelle = { art: 'loop', ref: 'break' }) {
  schnittQuelle = quelle;
  installiere({
    antworten: {
      'GET /proj/aktuell': { j: { slug: 'm1', projekt } }, 'GET /proj/liste': { j: [] },
      'GET /proj/werkbank/vorlagen': { j: { vorlagen: [] } }, 'GET /geraete/panel': { j: {} },
    },
  });
  const info = { s1: { schnitt: { id: 'x', scheiben: 16, laengen_beats: [] } } };
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, opt) => {
    const r = await orig(url, opt), u = String(url), q = new URLSearchParams(u.split('?')[1] ?? '');
    if (u.startsWith('/welle')) return { ...r, status: 200, ok: true, arrayBuffer: async () => WELLE };
    if (u.startsWith('/seq/geraet')) {
      const s = info[q.get('spur_id')];
      return { ...r, json: async () => ({ art: 'bk', regler: [], klaenge: [], ...(s ? { schnitt: s.schnitt } : {}) }) };
    }
    if (u.startsWith('/sampler/schnitt') && (opt?.method ?? 'GET') === 'GET') {
      return { ...r, status: 200, ok: true, json: async () => ({ schnitt: schnittJson(q.get('id')) }) };
    }
    return r;
  };
  wurzel = document.createElement('section');
  w = bindeWerkbank({ post, wurzel, frage: () => true });
}
const mitToenen = () => projektMit([bk(1, 'smp-x')]);
const ANTWORT = { graph: 'phx-1-1', datei: 'phx-1-1.phx', f0_ref: 220, f0_quelle: 'detected', dauer_s: 1.25, teiltoene: 32, lebendig_mittel: 12.5 };
const phxBox = () => $w('phoenix');
const phxText = () => phxBox().querySelectorAll('[data-w="phoenix-text"]')[0].textContent;
const phxSpur = () => phxBox().querySelectorAll('[data-w="phoenix-spur"]')[0];

test('PHOENIX button is drawn after FIT, active for a loop cut, with a title', async () => {
  aufbau(mitToenen());
  w.zeige(); await ruhe();
  assert.ok(knopf('PHOENIX'), 'the button is drawn');
  assert.match(knopf('PHOENIX').getAttribute('title'), /Phoenix/);
  assert.equal(knopf('PHOENIX').disabled, false, 'it takes the whole cut, no selection needed');
  assert.equal(phxBox().hidden, true);
});

test('PHOENIX posts the source of the current cut and shows f0_ref, length and partial count', async () => {
  aufbau(mitToenen());
  w.zeige(); await ruhe();
  attrappe.antworten['POST /sampler/phoenix'] = { j: ANTWORT };
  klick(knopf('PHOENIX')); await ruhe();
  assert.deepEqual(letzter('POST /sampler/phoenix').koerper, { quelle: { art: 'loop', ref: 'break' } });
  assert.equal(phxBox().hidden, false);
  const t = phxText();
  assert.match(t, /220 Hz/); assert.match(t, /1\.25 s/); assert.match(t, /32 partials/);
  assert.ok(!$w('meldung').classList.contains('fehler'));
});

test('PHOENIX refusal shows the text of the answer, keeps the box hidden and leaves the project alone', async () => {
  aufbau(mitToenen());
  w.zeige(); await ruhe();
  attrappe.antworten['POST /sampler/phoenix'] = { code: 500, j: { fehler: 'analyse_fehlgeschlagen', text: 'the analysis child failed: no partials' } };
  const vor = POSTS('/proj/aendern').length;
  klick(knopf('PHOENIX')); await ruhe();
  assert.equal(phxBox().hidden, true);
  assert.ok($w('meldung').classList.contains('fehler'));
  assert.match($w('meldung').textContent, /analysis child failed/);
  assert.equal(POSTS('/proj/aendern').length, vor);
});

test('PUT ON A TRACK adds an instrument track with the Phoenix graph in one command and selects it', async () => {
  aufbau(mitToenen());
  w.zeige(); await ruhe();
  attrappe.antworten['POST /sampler/phoenix'] = { j: ANTWORT };
  klick(knopf('PHOENIX')); await ruhe();
  const neu = { ...mitToenen(), rev: 2, spuren: [...mitToenen().spuren, bk(2, 'phx-1-1')] };
  attrappe.antworten['POST /proj/aendern'] = { j: { rev: 2, projekt: neu } };
  klick(phxSpur()); await ruhe();
  const p = letzter('POST /proj/aendern');
  const b = JSON.stringify(p.koerper);
  assert.match(b, /werkbank_spur_neu/); assert.match(b, /"graph":"phx-1-1"/); assert.match(b, /"name":"bk"/);
  assert.equal(w.ctx.st.projekt.rev, 2);
});

test('the box goes away when another track is selected', async () => {
  aufbau(projektMit([bk(1, 'smp-x'), bk(2, 'synth-x')]));
  w.zeige(); await ruhe();
  attrappe.antworten['POST /sampler/phoenix'] = { j: ANTWORT };
  klick(knopf('PHOENIX')); await ruhe();
  assert.equal(phxBox().hidden, false);
  w.ctx.waehle('s2'); await ruhe();
  assert.equal(phxBox().hidden, true);
});

test('the root word follows the names of the route: given, detected, harmonic, estimate, none', async () => {
  aufbau(mitToenen());
  w.zeige(); await ruhe();
  const wort = {
    given: /set by hand/, detected: /detected before the analysis/, harmonic: /found by the analysis/, estimate: /estimated/, none: /unpitched/,
  };
  for (const [name, re] of Object.entries(wort)) {
    attrappe.antworten['POST /sampler/phoenix'] = { j: { ...ANTWORT, f0_quelle: name, ...(name === 'none' ? { f0_ref: 0 } : {}) } };
    klick(knopf('PHOENIX')); await ruhe();
    assert.match(phxText(), re, name);
  }
});

test('a cut of a catalogue file: PHOENIX is inactive with a title that says why, and no request is sent', async () => {
  aufbau(mitToenen(), { art: 'katalog', ref: 'a'.repeat(64) });
  w.zeige(); await ruhe();
  assert.equal(knopf('PHOENIX').disabled, true);
  assert.match(knopf('PHOENIX').getAttribute('title'), /catalogue/);
  klick(knopf('PHOENIX')); await ruhe();
  assert.equal(POSTS('/sampler/phoenix').length, 0);
});

test('the result is reported in a message when the track was changed while the analysis ran', async () => {
  aufbau(projektMit([bk(1, 'smp-x'), bk(2, 'synth-x')]));
  w.zeige(); await ruhe();
  attrappe.antworten['POST /sampler/phoenix'] = { j: ANTWORT };
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, opt) => {
    const r = await orig(url, opt);
    if (String(url) === '/sampler/phoenix') w.ctx.waehle('s2');   // the user selects another track while the request is out
    return r;
  };
  klick(knopf('PHOENIX')); await ruhe();
  assert.equal(phxBox().hidden, true, 'the box belongs to nothing');
  assert.match($w('meldung').textContent, /phx-1-1/);
  assert.match($w('meldung').textContent, /another track/);
  assert.ok(!$w('meldung').classList.contains('fehler'));
});
