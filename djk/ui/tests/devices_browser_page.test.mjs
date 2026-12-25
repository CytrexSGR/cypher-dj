// The two device browsers (PRODUCTION devices_browser.js, BROWSER sektion_devices.js) against the DOM stand-in: search, folding, Show all, the Type / Role switch,
// the star and the double click all work on the entry a row stands for, whatever the list shows.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const R = (name, f = {}) => ({ geraet: 'bk', titel: name, ziel: 'spur_neu', graph: name, kategorie: 'bass', prinzip: 'analog', ...f });
const KATALOG = {
  instrumente: [{ geraet: 'rb338', titel: 'RB-338', ziel: 'spur_neu' }, R('ms20-bass', { text: 'Gritty bass.', tags: ['acid'] }), R('fm-bass', { prinzip: 'fm' }),
    R('smp-perc-3-aa37', { kategorie: 'sampler', prinzip: 'sampler', sample: true, anzeige: 'Perc 3' }), R('vcsl-grand-piano', { kategorie: 'keys', prinzip: 'sampler', sample: true, anzeige: 'Grand Piano (VCSL)' }),
    R('tk-perc-3-aa37', { kategorie: 'sampler', prinzip: 'sampler', sample: true, verborgen: true, anzeige: 'Perc 3 (TAKT)' })],
  effekte: [{ geraet: 'komp', titel: 'Compressor', ziel: 'insert', aktiv: true }],
};
let gruppen, prod, sektion, aendere, sterne, ctx;
const sleep = (ms = 10) => new Promise((r) => setTimeout(r, ms));
before(async () => { installiere({}); gruppen = await import('../public/instrument_groups.js'); prod = await import('../public/production/devices_browser.js'); sektion = await import('../public/browser/sektion_devices.js'); });
beforeEach(() => {
  installiere({ antworten: { 'GET /presets/katalog': { j: KATALOG }, 'GET /kollektionen': { j: [{ slug: 'favourites', name: 'Favourites' }] }, 'GET /kollektionen/favourites': { j: { posten: [{ art: 'geraet', geraet: 'bk:fm-bass' }] } } } });
  attrappe.body.children = [];
  gruppen.merkeAchse('prinzip');
  aendere = []; sterne = [];
  const hole = async (u) => { const r = await fetch(u); return { status: r.status, j: await r.json() }; };
  ctx = { holeGet: hole, holeJson: async (u, k) => { sterne.push([u, k]); return { status: 200, j: {} }; }, aendere: (l, b) => aendere.push([l, b]), melde() {}, beimSichtwechsel: [], antwortText: () => '', st: {} };
});
const kopfNamen = (w) => w.querySelectorAll('.geraete-gruppe').map((e) => e.querySelector('h5').textContent);
const zeilenNamen = (w) => w.querySelectorAll('.geraete-zeile[data-geraet-i]').map((e) => e.querySelector('.geraete-name').textContent);

const bindeProd = async () => {
  const w = attrappe.doc?.getElementById?.('geraete-browser') ?? document.getElementById('geraete-browser');
  prod.bindeGeraeteBrowser(ctx); ctx.beimSichtwechsel[0](true); await sleep(30);
  return { w, teil: w.querySelector('[data-teil="geraete"]'), suche: w.querySelector('.geraete-suche'), kopf: w.querySelector('.geraete-kopf') };
};

test('PRODUCTION: the list is grouped, Samples is closed, a search finds a sample by its readable name and Escape clears it', async () => {
  const { teil, suche } = await bindeProd();
  assert.deepEqual(kopfNamen(teil), ['Favourites', 'Analog', 'FM', 'Samples']);
  assert.ok(!zeilenNamen(teil).includes('Perc 3'), 'Samples is closed');
  suche.value = 'piano'; suche.dispatch('input');
  assert.deepEqual(kopfNamen(teil), ['Samples']);
  assert.deepEqual(zeilenNamen(teil), ['Grand Piano (VCSL)']);
  suche.dispatch('keydown', { key: 'Escape' });
  assert.equal(suche.value, '');
  assert.deepEqual(kopfNamen(teil), ['Favourites', 'Analog', 'FM', 'Samples']);
});

test('PRODUCTION: a click on a head folds and opens the group and keeps the choice; Show all lists the hidden twin', async () => {
  const { teil } = await bindeProd();
  teil.querySelector('[data-gruppe="samples"]').click();
  assert.ok(zeilenNamen(teil).includes('Perc 3') && !zeilenNamen(teil).includes('Perc 3 (TAKT)'));
  assert.equal(gruppen.istOffen(gruppen.offenLesen('prinzip'), 'samples'), true, 'the choice is kept for the pickers too');
  teil.querySelector('[data-gruppe="analog"]').click();
  assert.ok(!zeilenNamen(teil).includes('ms20-bass'), 'Analog is folded');
  assert.equal(teil.querySelector('[data-gruppe="analog"]').getAttribute('aria-expanded'), 'false');
  teil.querySelector('[data-alle]').click();
  assert.ok(zeilenNamen(teil).includes('Perc 3 (TAKT)'));
  assert.equal(teil.querySelector('[data-alle]').textContent, 'Hide extras');
});

test('PRODUCTION: the Type / Role switch regroups and marks the pressed key', async () => {
  const { teil, kopf } = await bindeProd();
  kopf.querySelector('[data-achse="rolle"]').click();
  assert.equal(gruppen.leseAchse(), 'rolle');
  assert.deepEqual(kopfNamen(teil), ['Favourites', 'Bass', 'Samples']);
  assert.equal(kopf.querySelector('[data-achse="rolle"]').getAttribute('aria-pressed'), 'true');
  assert.equal(kopf.querySelector('[data-achse="prinzip"]').getAttribute('aria-pressed'), 'false');
});

test('PRODUCTION: a double click on a found row adds the right instrument and puts it under Recent; the star writes the same collection key', async () => {
  const { teil, suche } = await bindeProd();
  suche.value = 'acid'; suche.dispatch('input');
  const zeile = teil.querySelector('.geraete-zeile[data-geraet-i]');
  assert.equal(zeile.querySelector('.geraete-name').textContent, 'ms20-bass');
  zeile.dispatch('dblclick');
  assert.equal(aendere.length, 1);
  assert.ok(JSON.stringify(aendere[0][1]).includes('ms20-bass'));
  assert.deepEqual(gruppen.zuletztLesen().slice(0, 1), ['ms20-bass']);
  zeile.querySelector('[data-stern]').click();
  await sleep();
  assert.deepEqual(sterne.at(-1), ['/kollektionen/favourites/posten', { hinzu: [{ art: 'geraet', geraet: 'bk:ms20-bass' }] }]);
});

test('BROWSER section: the same search, folding and star as PRODUCTION; the field is outside the redrawn list', async () => {
  const host = { ...ctx, projekt: () => ({}), spurWahl: () => new Set() };
  const s = sektion.baueGeraeteAbschnitt(host);
  attrappe.body.append(s.wurzel);
  await s.laden(); await sleep(30);
  const teil = s.wurzel.querySelector('.b-geraete'), suche = s.wurzel.querySelector('.geraete-suche');
  assert.ok(suche, 'the search field is in the section');
  assert.ok(!teil.contains(suche), 'and not in the redrawn part');
  assert.deepEqual(kopfNamen(teil), ['Favourites', 'Analog', 'FM', 'Samples']);
  suche.value = 'perc'; suche.dispatch('input');
  assert.deepEqual(zeilenNamen(teil), ['Perc 3']);
  assert.equal(suche.value, 'perc', 'the field kept its text');
  suche.value = ''; suche.dispatch('input');
  teil.querySelector('[data-gruppe="samples"]').click();
  assert.ok(zeilenNamen(teil).includes('Grand Piano (VCSL)'));
  s.wurzel.querySelector('[data-achse="rolle"]').click();
  assert.equal(gruppen.leseAchse(), 'rolle');
  assert.deepEqual(kopfNamen(teil).slice(-2), ['Bass', 'Samples']);
  const alt = zeilenNamen(teil).indexOf('ms20-bass');
  teil.querySelectorAll('.geraete-zeile[data-geraet-i]')[alt].dispatch('dblclick');
  assert.ok(JSON.stringify(aendere.at(-1)[1]).includes('ms20-bass'));
  s.ab?.();
});

test('BROWSER section: "Search everything" filters instruments and effects too, together with the own field', async () => {
  const host = { ...ctx, projekt: () => ({}), spurWahl: () => new Set() };
  const s = sektion.baueGeraeteAbschnitt(host);
  attrappe.body.append(s.wurzel);
  await s.laden(); await sleep(30);
  const teil = s.wurzel.querySelector('.b-geraete'), suche = s.wurzel.querySelector('.geraete-suche');
  s.filtere('perc');
  assert.deepEqual(zeilenNamen(teil), ['Perc 3'], 'a hit opens its group, everything else is gone, effects too');
  s.filtere('compr');
  assert.deepEqual(zeilenNamen(teil), ['Compressor']);
  suche.value = 'piano'; suche.dispatch('input');
  assert.deepEqual(zeilenNamen(teil), []);
  s.filtere('');
  assert.deepEqual(zeilenNamen(teil), ['Grand Piano (VCSL)']);
  s.ab?.();
});
