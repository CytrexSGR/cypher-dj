// Audit DJ-5: a list that is built again while an earlier build still waits for its answer must show each row once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const uebersicht = { tracks: 2, dauer_s: 200, bpm: null, camelot: {}, status: {}, genre: {} };
const posten = [1, 2].map((id) => ({ id, material_id: `m${id}`, titel: `T${id}`, art: 'track', status: 'ready' }));
installiere({
  html: readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'),
  antworten: { 'GET /bestand': { j: [] }, 'GET /loops': { j: [] }, 'GET /mediathek/listen': { j: [] },
    'GET /sammlungen': { j: [{ slug: 's1', name: 'S' }] }, 'GET /sammlungen/s1': { j: { slug: 's1', posten, uebersicht } } },
});
const El = attrappe.body.constructor;
if (!('cells' in El.prototype)) Object.defineProperty(El.prototype, 'cells', { get() { return this.children.filter((c) => typeof c !== 'string'); } });
await import('../public/app.js');
const bibliothek = await import('../public/library_view.js');
const { baueProjekteAbschnitt } = await import('../public/browser/sektion_projekte.js');
const { baueProjektAbschnitt } = await import('../public/browser/sektion_project.js');
const ruhe = () => new Promise((r) => setTimeout(r, 40));
await ruhe();

// as in a browser, setting an empty text leaves no child behind (the search asks firstChild)
const text = Object.getOwnPropertyDescriptor(El.prototype, 'textContent');
Object.defineProperty(El.prototype, 'textContent', { ...text, set(t) { this.children = t === '' ? [] : [String(t)]; } });

const host = (antworten) => ({ holeGet: async (url) => ({ status: 200, j: antworten[url.split('?')[0]] ?? {} }),
  holeJson: async (url) => ({ status: 200, j: antworten[url] ?? {} }), projekt: () => ({ slug: 'p' }), melde: () => {} });

test('set table: two builds at once', async () => {
  await Promise.all([bibliothek.ladeSetListe(), bibliothek.ladeSetListe()]);
  assert.equal(document.querySelector('#setliste').elemente.length, 2);
});

test('PROJECTS: two loads at once show each version once', async () => {
  const a = baueProjekteAbschnitt(host({ '/proj/liste': [{ slug: 'p', name: 'P' }], '/proj/versionen': { versionen: [{ id: 'v1', zeit: '2026-12-01T10:00:00.000Z' }] } }));
  await Promise.all([a.laden(), a.laden()]);
  await ruhe();
  assert.equal(a.wurzel.querySelectorAll('.b-version').length, 1);
});

test('THIS PROJECT: Enter twice in the library search shows each hit once', async () => {
  const a = baueProjektAbschnitt(host({ '/proj/dateien': { audio: [{ name: 'weg.wav', sha256: 'ab', clips: 1, fehlt: true }] },
    '/proj/finden': { grund: 'nicht_gefunden' }, '/stoebern': { treffer: [{ name: 'hit', sha: 'ab' }] } }));
  await a.laden();
  a.wurzel.querySelector('.b-fehlend').querySelector('button').click(); await ruhe();
  const feld = a.wurzel.querySelector('.b-wahl').querySelector('.b-name');
  feld.value = 'weg';
  feld.dispatch('keydown', { key: 'Enter' }); feld.dispatch('keydown', { key: 'Enter' });
  await ruhe();  assert.deepEqual(a.wurzel.querySelector('.b-wahlliste').elemente.map((b) => b.title), ['oneshot', 'loop', 'track'], 'one hit per kind');
});
