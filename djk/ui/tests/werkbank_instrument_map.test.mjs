// INSTRUMENT MAP window (shelf button MAP): opens one window per instrument, reads the zone table, draws the grid, click cycles round-robin zones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

installiere();
const { bindeWerkbank } = await import('../public/werkbank/werkbank.js');
const { bindeInstrumente } = await import('../public/werkbank/regal_instruments.js');

const post = (w, k) => fetch(w, { method: 'POST', body: JSON.stringify(k) });
const ruhe = async () => { for (let i = 0; i < 12; i++) await new Promise((ok) => setImmediate(ok)); };
const GETS = (weg) => attrappe.anrufe.filter((a) => a.methode === 'GET' && a.url.split('?')[0] === weg);
const zone = (nr, extra = {}) => ({ nr, datei: `a${nr}.wav`, laenge: 48000, grund: 60, lo: 48, hi: 72, vlo: 1, vhi: 127, gain_db: 0, pan: 0, ...extra });
const DREI_RR = { id: 'ins-1', name: 'Grand Piano', frames: 144000, zonen: [zone(0, { rr: 1 }), zone(1, { rr: 2 }), zone(2, { rr: 3 })] };
const modul = { name: 'M', rev: 3, werkbank: { schema: 1 }, tempo_bpm: 130, taktart: [4, 4], loop: { an: true, von_beat: 0, bis_beat: 16 }, spuren: [] };
const LISTE = { instrumente: [{ id: 'ins-1', name: 'Grand Piano', noten: 3, zonen: 3, bytes: 2048, erstellt: '2026-11-16T10:00:00Z' }] };

let wurzel, w;
function aufbau({ zonen = { j: DREI_RR }, projekt = null } = {}) {
  installiere({ speicher: { 'djk-wb-regal-tab': 'instrumente' }, antworten: {
    'GET /proj/aktuell': { j: projekt ? { slug: 'm', projekt } : { slug: null } }, 'GET /proj/liste': { j: [] }, 'GET /proj/werkbank/vorlagen': { j: { vorlagen: [] } },
    'GET /sampler/instrumente': { j: LISTE }, 'GET /sampler/instrument/zonen': zonen } });
  wurzel = document.createElement('section');
  w = bindeWerkbank({ post, wurzel, frage: () => true });
}
const fenster = (id = 'map:ins-1') => wurzel.querySelectorAll(`[data-w="fenster"][data-fenster-id="${id}"]`);
const wd = (n) => fenster()[0].querySelectorAll(`[data-w="${n}"]`)[0];
const knopf = async () => { w.zeige(); await ruhe(); return wurzel.querySelectorAll('[data-w="instrument-karte"]')[0]; };
const klickeZelle = (x = 10, y = 10) => wd('instrument-karte-raster').dispatch('pointerdown', { offsetX: x, offsetY: y });

test('MAP opens one window per instrument and reads its zones; a second click opens no second window', async () => {
  aufbau();
  const k = await knopf();
  assert.equal(k.textContent, 'MAP');
  assert.equal(k.disabled, false, 'enabled without a module');
  assert.equal(k.getAttribute('title'), 'Show the zones of this instrument');
  k.dispatch('click'); await ruhe();
  assert.equal(fenster().length, 1);
  assert.deepEqual(GETS('/sampler/instrument/zonen').map((a) => a.url), ['/sampler/instrument/zonen?id=ins-1']);
  k.dispatch('click'); await ruhe();
  assert.equal(fenster().length, 1);
  assert.equal(GETS('/sampler/instrument/zonen').length, 1, 'the open window is raised, not read again');
  assert.ok(wd('instrument-karte-kopf').textContent.includes('3 zones'));
  assert.ok(wd('instrument-karte-kopf').textContent.includes('round robin x3'));
});

test('the detail line starts on the first played zone and a click cycles RR 1, 2, 3, 1', async () => {
  aufbau();
  (await knopf()).dispatch('click'); await ruhe();
  const detail = () => wd('instrument-karte-detail').textContent;
  assert.ok(detail().includes('RR 1'), detail());
  klickeZelle(); assert.ok(detail().includes('RR 2'), detail());
  klickeZelle(); assert.ok(detail().includes('RR 3'), detail());
  klickeZelle(); assert.ok(detail().includes('RR 1'), detail());
  const vorher = detail();
  klickeZelle(100000, 100000);
  assert.equal(detail(), vorher, 'a click outside every zone changes nothing');
});

test('a refusal shows its text in the body', async () => {
  aufbau({ zonen: { code: 404, j: { fehler: 'instrument_unbekannt', text: 'the instrument does not exist' } } });
  (await knopf()).dispatch('click'); await ruhe();
  assert.ok(fenster()[0].textContent.includes('the instrument does not exist'));
});

test('with no module open the window opens and stays after a project event', async () => {
  aufbau();
  (await knopf()).dispatch('click'); await ruhe();
  for (const h of w.ctx.beimProjekt) h(null, true);
  assert.equal(fenster().length, 1);
  for (const h of w.ctx.beimProjekt) h(modul, true);
  assert.equal(fenster().length, 1, 'a module switch keeps it too');
});

test('the MAP button is also on a search hit row', async () => {
  aufbau();
  const host = document.createElement('div');
  const b = bindeInstrumente(w.ctx, { host: document.createElement('div') });
  const zeile = b.zeileFuer({ id: 'ins-1', name: 'Grand Piano', noten: 3, zonen: 3 }, host);
  const m = zeile.querySelectorAll('[data-w="instrument-karte"]')[0];
  assert.ok(m, 'MAP on the hit row');
  b.zeigeKnoepfe();
  assert.equal(m.disabled, false);
  m.dispatch('click'); await ruhe();
  assert.equal(fenster().length, 1);
});

// Task 7: the wave of the selected zone under the grid
const ZWEI = { id: 'ins-1', name: 'Grand Piano', frames: 96000, zonen: [zone(0, { lo: 48, hi: 59 }), zone(1, { lo: 60, hi: 71, loop: [100, 200] })] };
const spitzenAntwort = (zone, extra = {}) => ({ id: 'ins-1', zone, laenge: 48000, punkte: 600, min: [-0.5, -0.4], max: [0.5, 0.4], ...extra });
const SPITZEN = () => GETS('/sampler/instrument/spitzen').map((a) => new URL(a.url, 'http://x'));

test('opening the window requests the peaks of the first selected zone, sized to the canvas', async () => {
  aufbau({ zonen: { j: ZWEI } });
  attrappe.antworten['GET /sampler/instrument/spitzen'] = { j: spitzenAntwort(0) };
  (await knopf()).dispatch('click'); await ruhe();
  const u = SPITZEN();
  assert.equal(u.length, 1);
  assert.equal(u[0].searchParams.get('id'), 'ins-1');
  assert.equal(u[0].searchParams.get('zone'), '0');
  assert.equal(u[0].searchParams.get('punkte'), '600');
  assert.ok(wd('instrument-karte-welle').children.length > 0, 'the wave canvas is in its slot');
});

test('a click on another cell requests that zone', async () => {
  aufbau({ zonen: { j: ZWEI } });
  attrappe.antworten['GET /sampler/instrument/spitzen'] = { j: spitzenAntwort(0) };
  (await knopf()).dispatch('click'); await ruhe();
  klickeZelle(590, 10); await ruhe();
  assert.deepEqual(SPITZEN().map((x) => x.searchParams.get('zone')), ['0', '1']);
});

test('two quick clicks leave the second answer on screen even when the first answers last', async () => {
  aufbau({ zonen: { j: ZWEI } });
  const offen = [];
  const echt = globalThis.fetch;
  globalThis.fetch = (url, opt) => {
    if (!String(url).startsWith('/sampler/instrument/spitzen')) return echt(url, opt);
    attrappe.anrufe.push({ url: String(url), methode: 'GET' });
    const zone = new URL(url, 'http://x').searchParams.get('zone');
    return new Promise((ok) => offen.push((j) => ok({ status: 200, ok: true, json: async () => j, text: async () => '', headers: { get: () => null } }), zone));
  };
  const gemalt = [];
  try {
    (await knopf()).dispatch('click'); await ruhe();
    klickeZelle(590, 10); await ruhe();
    assert.equal(offen.length, 4, 'two pending requests (answer fn + zone each)');
    const [a0, , a1] = offen;
    a1(spitzenAntwort(1)); await ruhe();   // the newer one answers first
    const nachZweiter = wd('instrument-karte-welle').children.map((c) => c.attrs?.['data-zone']).join(',');
    a0(spitzenAntwort(0, { max: [0.9], min: [-0.9] })); await ruhe();   // the older one answers last and must be dropped
    const am_ende = wd('instrument-karte-welle').children.map((c) => c.attrs?.['data-zone']).join(',');
    assert.equal(nachZweiter, '1');
    assert.equal(am_ende, '1', 'the late answer of zone 0 is ignored');
    gemalt.push(nachZweiter);
  } finally { globalThis.fetch = echt; }
  assert.equal(gemalt.length, 1);
});

test('a pack_fehlt refusal shows its text under the grid in place of the wave', async () => {
  aufbau({ zonen: { j: ZWEI } });
  const text = 'the sample pack of instrument ins-1 is missing or shorter than its zones';
  attrappe.antworten['GET /sampler/instrument/spitzen'] = { code: 404, j: { fehler: 'pack_fehlt', text } };
  (await knopf()).dispatch('click'); await ruhe();
  const slot = wd('instrument-karte-welle');
  assert.ok(slot.textContent.includes('the sample pack of instrument ins-1 is missing'), slot.textContent);
  assert.equal(slot.querySelectorAll('canvas').length, 0, 'no wave canvas beside the text');
});

test('the detail line names the count of a cell that several zones share', async () => {
  aufbau();
  (await knopf()).dispatch('click'); await ruhe();
  assert.ok(wd('instrument-karte-detail').textContent.endsWith('RR 1 · 3 zones in this cell'), wd('instrument-karte-detail').textContent);
});

test('a window shorter than its content shrinks the grid first; a click still hits by the new height', async () => {
  aufbau({ zonen: { j: ZWEI } });
  attrappe.antworten['GET /sampler/instrument/spitzen'] = { j: spitzenAntwort(0) };
  const k = await knopf();
  k.dispatch('click');
  const koerper = fenster()[0].querySelectorAll('[data-w="fenster-koerper"]')[0];
  Object.defineProperty(koerper, 'scrollHeight', { value: 402 });
  Object.defineProperty(koerper, 'clientHeight', { value: 342 });
  await ruhe();
  assert.equal(wd('instrument-karte-raster').style.height, '160px', 'the body overflows by 60: the grid gives them up');
  assert.equal(wd('instrument-karte-streifen').style.height, '28px', 'the key strip keeps its size');
  klickeZelle(590, 150); await ruhe();   // inside the grid at the new height, at the bottom (low velocity) of the right cell
  assert.deepEqual(SPITZEN().map((x) => x.searchParams.get('zone')), ['0', '1']);
});

test('a very short window: the grid is at its minimum and the wave slot gives the rest, but not below its minimum', async () => {
  aufbau({ zonen: { j: ZWEI } });
  attrappe.antworten['GET /sampler/instrument/spitzen'] = { j: spitzenAntwort(0) };
  (await knopf()).dispatch('click');
  const koerper = fenster()[0].querySelectorAll('[data-w="fenster-koerper"]')[0];
  Object.defineProperty(koerper, 'scrollHeight', { value: 402 + 200 });
  Object.defineProperty(koerper, 'clientHeight', { value: 402 });
  await ruhe();
  assert.equal(wd('instrument-karte-raster').style.height, '60px');
  assert.equal(wd('instrument-karte-welle').style.minHeight, '52px', 'overflow 200: the grid gave 160, the wave gives the other 40 (90 to 50, its minimum)');
});
