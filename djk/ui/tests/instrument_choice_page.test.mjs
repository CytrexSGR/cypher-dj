// The one instrument picker surface (public/instrument_choice.js) against the DOM stand-in: typing filters at once, the keys, Recent, the groups, Show all and the star.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const E = (name, f = {}) => ({ name, art: 'instrument', kategorie: 'bass', prinzip: 'analog', text: `${name} text`, ...f });
const EINTRAEGE = [
  E('bass-acid', { tags: ['acid', '303'], text: 'Squelchy acid bass.' }), E('lead-acid', { kategorie: 'lead', text: 'Acid lead.' }), E('synth-poly', { stufe: 'flagship', kategorie: 'pad', text: 'Poly synth.' }),
  E('fm-bass', { prinzip: 'fm' }), E('saite', { kategorie: 'keys', prinzip: 'physik' }),
  E('smp-perc-3-aa37', { kategorie: 'sampler', prinzip: 'sampler', sample: true, anzeige: 'Perc 3' }), E('smp-kick-1111', { kategorie: 'drums', prinzip: 'sampler', sample: true, anzeige: 'Kick · Wobble Kit' }),
  E('vcsl-grand-piano', { kategorie: 'keys', prinzip: 'sampler', sample: true, anzeige: 'Grand Piano (VCSL)' }),
  E('tk-perc-3-aa37', { kategorie: 'sampler', prinzip: 'sampler', sample: true, verborgen: true, anzeige: 'Perc 3 (TAKT)' }), E('falter-demo', { verborgen: true, kategorie: 'textur' }),
];
const KITS = { id: 'kits', name: 'Kits', eintraege: [{ name: 'drumkit-a', kit: true, text: 'drumkit-a' }, { name: 'pruef-impuls', kit: true, text: 'pruef-impuls' }] };
const OFF = { id: 'zusatz', name: 'Instrument', oben: true, eintraege: [{ name: '', text: 'Off' }] };

let wahl, gruppen;
let fenster, gewaehlt, stern, favoriten;
const sleep = (ms = 0) => new Promise((r) => setTimeout(r, ms));
before(async () => {
  installiere({});
  wahl = await import('../public/instrument_choice.js');
  gruppen = await import('../public/instrument_groups.js');
});
beforeEach(() => {
  wahl.schliesseInstrumentWahl();
  installiere({});
  attrappe.body.children = [];
  gewaehlt = []; stern = [];
  const hoerer = {};
  fenster = { innerWidth: 1200, innerHeight: 900, addEventListener: (a, f) => { (hoerer[a] ??= []).push(f); }, removeEventListener: (a, f) => { hoerer[a] = (hoerer[a] ?? []).filter((x) => x !== f); }, hoerer };
  favoriten = { gesetzt: new Set(['fm-bass']), antwort: { ok: true }, async lies() { return new Set(this.gesetzt); }, async setze(n, an) { stern.push([n, an]); if (this.antwort.ok) { if (an) this.gesetzt.add(n); else this.gesetzt.delete(n); } return this.antwort; } };
  gruppen.merkeAchse('prinzip');
});

const oeffne = async (extra = {}) => {
  const r = wahl.oeffneInstrumentWahl({ eintraege: EINTRAEGE, beiWahl: (e) => gewaehlt.push(e), favoriten, fenster, x: 20, y: 40, ...extra });
  await sleep(0);
  return r.wurzel;
};
const eingabe = (w) => w.querySelector('.iw-suche');
const tippe = (w, t) => { eingabe(w).value = t; eingabe(w).dispatch('input'); };
const taste = (w, key, extra = {}) => eingabe(w).dispatch('keydown', { key, ...extra });
const kopfZeilen = (w) => w.querySelectorAll('.iw-gruppe').map((e) => e.textContent.replace(/\s+/g, ' ').trim());
const zeilen = (w) => w.querySelectorAll('.iw-zeile').map((e) => e.querySelector('.iw-name').textContent);
const fokus = (w) => { const e = w.querySelector('.fokus'); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; };

test('opens with a search field, the axis switch and the groups with their counts; Samples is closed; Flagship comes first', async () => {
  const w = await oeffne();
  assert.equal(eingabe(w).getAttribute('placeholder'), 'Search instruments');
  assert.deepEqual(w.querySelectorAll('.iw-achse-knopf').map((k) => k.textContent), ['Type', 'Role']);
  const k = kopfZeilen(w);
  assert.match(k[0], /^▾ Favourites \(1\)$/, 'the star of fm-bass is in the collection');
  assert.ok(k.some((t) => /^▾ Flagship \(1\)$/.test(t)));
  assert.match(k.at(-1), /^▸ Samples \(3\)$/, 'closed, with the count, last');
  assert.ok(!zeilen(w).includes('Perc 3'), 'the rows of a closed group are not drawn');
  assert.ok(!zeilen(w).some((n) => /TAKT/.test(n)) && !zeilen(w).includes('falter-demo'), 'hidden entries are not offered');
  assert.equal(attrappe.body.children.includes(w), true);
});

test('typing filters at once (name, display name, tags); every group with a hit is open; the first hit has the cursor', async () => {
  const w = await oeffne();
  tippe(w, 'acid');
  assert.deepEqual(zeilen(w), ['bass-acid', 'lead-acid']);
  tippe(w, 'perc');
  assert.deepEqual(zeilen(w), ['Perc 3'], 'the closed Samples group opens for a hit; the hidden TAKT twin is not found');
  tippe(w, '303');
  assert.deepEqual(zeilen(w), ['bass-acid']);
  tippe(w, 'zzzz');
  assert.equal(w.querySelectorAll('.iw-leer').length, 1);
  assert.equal(w.querySelectorAll('.iw-zeile').length, 0);
  tippe(w, '');
  assert.ok(zeilen(w).length > 5);
});

test('Arrow Down and Enter choose the entry under the cursor: beiWahl gets the entry, Recent keeps it, the picker closes', async () => {
  const w = await oeffne();
  tippe(w, 'acid');
  assert.match(fokus(w), /bass-acid/);
  taste(w, 'ArrowDown');
  assert.match(fokus(w), /lead-acid/);
  taste(w, 'ArrowUp'); taste(w, 'ArrowDown');
  taste(w, 'Enter');
  assert.equal(gewaehlt.length, 1);
  assert.equal(gewaehlt[0], EINTRAEGE[1], 'the very entry that was passed in');
  assert.deepEqual(gruppen.zuletztLesen(), ['lead-acid']);
  assert.equal(attrappe.body.children.includes(w), false, 'closed');
  // the next time it opens, Recent leads
  const w2 = await oeffne();
  assert.match(kopfZeilen(w2)[0], /^▾ Recent \(1\)$/);
  assert.equal(zeilen(w2)[0], 'lead-acid');
});

test('Recent holds at most eight, newest first, and stays per browser (djk-instrument-zuletzt)', async () => {
  for (const n of ['bass-acid', 'lead-acid', 'synth-poly', 'fm-bass', 'saite', 'bass-acid', 'lead-acid', 'synth-poly', 'fm-bass', 'saite']) {
    const w = await oeffne();
    tippe(w, n); taste(w, 'Enter');
  }
  assert.deepEqual(gruppen.zuletztLesen(), ['saite', 'fm-bass', 'synth-poly', 'lead-acid', 'bass-acid']);
  assert.equal(JSON.parse(localStorage.getItem('djk-instrument-zuletzt')).length, 5);
  assert.deepEqual(gewaehlt.map((e) => e.name).slice(0, 3), ['bass-acid', 'lead-acid', 'synth-poly']);
});

test('Escape clears the search first and closes the second time', async () => {
  const w = await oeffne();
  tippe(w, 'acid');
  taste(w, 'Escape');
  assert.equal(eingabe(w).value, '');
  assert.ok(zeilen(w).length > 2, 'the full list is back');
  assert.equal(attrappe.body.children.includes(w), true, 'still open');
  taste(w, 'Escape');
  assert.equal(attrappe.body.children.includes(w), false);
  assert.deepEqual(gewaehlt, []);
});

test('a click outside closes, a click inside does not', async () => {
  const w = await oeffne();
  const zu = fenster.hoerer.pointerdown[0];
  zu({ type: 'pointerdown', target: w.querySelector('.iw-suche') });
  assert.equal(attrappe.body.children.includes(w), true);
  zu({ type: 'pointerdown', target: attrappe.body });
  assert.equal(attrappe.body.children.includes(w), false);
  assert.equal((fenster.hoerer.pointerdown ?? []).length, 0, 'the listener is gone');
});

test('Samples is closed; Arrow Right on its head opens it, Arrow Left closes it; the choice is kept per axis', async () => {
  const w = await oeffne();
  const nachKopf = (text) => { for (let i = 0; i < 40 && !new RegExp(text).test(fokus(w) ?? ''); i++) taste(w, 'ArrowDown'); };
  nachKopf('Samples');
  assert.match(fokus(w), /^▸ Samples \(3\)$/);
  taste(w, 'ArrowRight');
  assert.ok(zeilen(w).includes('Perc 3') && zeilen(w).includes('Grand Piano (VCSL)'));
  assert.match(fokus(w), /^▾ Samples \(3\)$/, 'the cursor stays on the head');
  assert.deepEqual(gruppen.offenLesen('prinzip'), { samples: true });
  taste(w, 'ArrowLeft');
  assert.ok(!zeilen(w).includes('Perc 3'));
  assert.deepEqual(gruppen.offenLesen('prinzip'), { samples: false });
  taste(w, 'Enter');   // Enter on a head toggles too
  assert.ok(zeilen(w).includes('Perc 3'));
  // a click on the head toggles as well
  w.querySelector('[data-gruppe="samples"]').click();
  assert.ok(!zeilen(w).includes('Perc 3'));
});

test('the open state survives the next opening', async () => {
  let w = await oeffne();
  w.querySelector('[data-gruppe="samples"]').click();
  assert.ok(zeilen(w).includes('Perc 3'));
  wahl.schliesseInstrumentWahl();
  w = await oeffne();
  assert.ok(zeilen(w).includes('Perc 3'), 'remembered');
});

test('Show all (n) lists the hidden entries (TAKT twin, falter-demo, test kits) and Hide extras takes them away again', async () => {
  const w = await oeffne({ zusatz: [KITS] });
  const alle = w.querySelector('.iw-alle');
  assert.equal(alle.textContent, 'Show all (3)', 'tk, falter-demo and pruef-impuls');
  assert.ok(!zeilen(w).includes('falter-demo') && !zeilen(w).includes('pruef-impuls') && zeilen(w).includes('drumkit-a'));
  alle.click();
  assert.ok(zeilen(w).includes('falter-demo') && zeilen(w).includes('pruef-impuls'));
  assert.equal(w.querySelector('.iw-alle').textContent, 'Hide extras');
  w.querySelector('.iw-gruppe[data-gruppe="samples"]').click();
  assert.ok(zeilen(w).includes('Perc 3 (TAKT)'));
  w.querySelector('.iw-alle').click();
  assert.ok(!zeilen(w).includes('falter-demo'));
});

test('the playing graph (behalte) stays offered even when hidden, and is marked as current', async () => {
  const w = await oeffne({ behalte: 'falter-demo' });
  assert.ok(zeilen(w).includes('falter-demo'));
  assert.equal(w.querySelector('.aktuell').querySelector('.iw-name').textContent, 'falter-demo');
  assert.match(fokus(w), /falter-demo/, 'the cursor starts on the current instrument');
});

test('a playing sample (behalte in the closed group Samples): the group is open and the cursor stands on it; closing it again is the user\'s choice', async () => {
  const w = await oeffne({ behalte: 'smp-kick-1111' });
  assert.match(kopfZeilen(w).at(-1), /^▾ Samples \(3\)$/);
  assert.ok(zeilen(w).includes('Kick · Wobble Kit'));
  assert.match(fokus(w), /Kick · Wobble Kit/, 'the cursor starts on the playing sample');
  assert.equal(w.querySelector('.aktuell').querySelector('.iw-name').textContent, 'Kick · Wobble Kit');
  w.querySelector('.iw-gruppe[data-gruppe="samples"]').click();
  assert.match(kopfZeilen(w).at(-1), /^▸ Samples/, 'a click closes it');
  const w2 = await oeffne({});
  assert.match(kopfZeilen(w2).at(-1), /^▸ Samples/, 'without a playing sample Samples stays closed');
});

test('a playing test kit (behalte = kit name) stays in the Kits section; another test kit does not', async () => {
  const kits = { id: 'kits', name: 'Kits', eintraege: [{ name: 'drumkit-a', kit: true, text: 'drumkit-a' }, { name: 'th-vox', kit: true, text: 'th-vox' }, { name: 'rec', kit: true, text: 'rec' }] };
  const w = await oeffne({ zusatz: [kits], behalte: 'th-vox' });
  assert.ok(zeilen(w).includes('th-vox') && zeilen(w).includes('drumkit-a'));
  assert.ok(!zeilen(w).includes('rec'));
  assert.equal(w.querySelector('.aktuell').querySelector('.iw-name').textContent, 'th-vox');
});

test('a row of an extra section wraps its description, so name, tempo and feel of a break stay readable', async () => {
  const breaks = { id: 'breaks', name: 'Breaks', eintraege: [{ name: 'amen.wav', text: 'Amen chopped · 170 BPM · rolling and busy' }] };
  const w = await oeffne({ zusatz: [breaks] });
  tippe(w, 'amen');
  const row = w.querySelectorAll('.iw-zeile').map((z) => z.querySelector('.iw-name')).find((n) => n.textContent.startsWith('Amen chopped'));
  assert.ok(row.classList.contains('iw-umbruch'));
});

test('extra sections: Off above everything, kits below the groups and before Samples; choosing one gives its entry and writes no Recent', async () => {
  const w = await oeffne({ zusatz: [OFF, KITS] });
  const k = kopfZeilen(w);
  assert.match(k[0], /^▾ Instrument \(1\)$/);
  assert.match(k.at(-1), /^▸ Samples/);
  assert.match(k.at(-2), /^▾ Kits \(1\)$/);
  assert.equal(zeilen(w)[0], 'Off');
  tippe(w, 'drumkit'); taste(w, 'Enter');
  assert.equal(gewaehlt[0].name, 'drumkit-a');
  assert.deepEqual(gruppen.zuletztLesen(), []);
  const w2 = await oeffne({ zusatz: [OFF, KITS] });
  w2.querySelectorAll('.iw-zeile')[0].click();
  assert.equal(gewaehlt[1].text, 'Off', 'the empty choice is selectable');
});

test('the star writes the shared collection (set and remove) and shows at once; Favourites lists the starred ones', async () => {
  const w = await oeffne();
  const zeileVon = (n, ab = w) => ab.querySelectorAll('.iw-zeile').find((z) => z.querySelector('.iw-name').textContent === n);
  const sternVon = (z) => z.querySelector('.iw-stern');
  const lead = zeileVon('lead-acid');
  assert.equal(sternVon(lead).textContent, '☆');
  sternVon(lead).click();
  await sleep(0);
  assert.deepEqual(stern, [['lead-acid', true]]);
  assert.ok(favoriten.gesetzt.has('lead-acid'));
  assert.match(kopfZeilen(w)[0], /^▾ Favourites \(2\)$/);
  assert.equal(gewaehlt.length, 0, 'a star click chooses nothing');
  assert.equal(attrappe.body.children.includes(w), true, 'and does not close');
  const favZeilen = w.querySelectorAll('.iw-zeile').filter((z) => z.querySelector('.iw-stern')?.getAttribute('aria-pressed') === 'true');
  assert.ok(favZeilen.length >= 4, 'fm-bass and lead-acid, each in Favourites and in its group');
  const st = w.querySelectorAll('.iw-stern').find((b) => b.dataset.stern === 'fm-bass' && b.textContent === '★');
  st.click(); await sleep(0);
  assert.deepEqual(stern.at(-1), ['fm-bass', false]);
  assert.ok(!favoriten.gesetzt.has('fm-bass'));
});

test('a refused star writes nothing: the row shows the old state again and says so', async () => {
  favoriten.antwort = { ok: false, text: 'The server said no' };
  const w = await oeffne();
  const lead = w.querySelectorAll('.iw-zeile').find((z) => z.querySelector('.iw-name').textContent === 'lead-acid');
  lead.querySelector('.iw-stern').click();
  await sleep(0);
  const nachher = w.querySelectorAll('.iw-zeile').find((z) => z.querySelector('.iw-name').textContent === 'lead-acid');
  assert.equal(nachher.querySelector('.iw-stern').textContent, '☆');
  assert.equal(w.querySelector('.iw-text').textContent, 'The server said no');
});

test('the default favourites go to /kollektionen/favourites with the key bk:<graph> (the one the device browsers use)', async () => {
  attrappe.antworten['GET /kollektionen/favourites'] = { j: { posten: [{ art: 'geraet', geraet: 'bk:saite' }, { art: 'geraet', geraet: 'rb338' }, { art: 'sample', sha: 'x' }] } };
  attrappe.antworten['POST /kollektionen/favourites/posten'] = { j: {} };
  const { serverFavoriten, favoritenKey } = wahl;
  assert.equal(favoritenKey('saite'), 'bk:saite');
  assert.deepEqual([...await serverFavoriten.lies()], ['saite']);
  assert.deepEqual(await serverFavoriten.setze('fm-bass', true), { ok: true });
  assert.deepEqual(attrappe.anrufe.at(-1).koerper, { hinzu: [{ art: 'geraet', geraet: 'bk:fm-bass' }] });
  await serverFavoriten.setze('fm-bass', false);
  assert.deepEqual(attrappe.anrufe.at(-1).koerper, { weg: [{ art: 'geraet', geraet: 'bk:fm-bass' }] });
  attrappe.antworten['POST /kollektionen/favourites/posten'] = { code: 500, j: { text: 'disk full' } };
  assert.deepEqual(await serverFavoriten.setze('fm-bass', true), { ok: false, text: 'disk full' });
});

test('the axis switch regroups (Role groups) and is the page-wide choice', async () => {
  const w = await oeffne();
  assert.ok(kopfZeilen(w).some((t) => /Analog/.test(t)));
  w.querySelectorAll('.iw-achse-knopf')[1].click();
  assert.equal(gruppen.leseAchse(), 'rolle');
  assert.ok(kopfZeilen(w).some((t) => /Bass \(/.test(t)) && !kopfZeilen(w).some((t) => /Analog/.test(t)));
  assert.equal(w.querySelectorAll('.iw-achse-knopf')[1].getAttribute('aria-pressed'), 'true');
});

test('a click on a row chooses it; the file name is the tooltip and the display name is shown', async () => {
  const w = await oeffne();
  w.querySelector('[data-gruppe="samples"]').click();
  const z = w.querySelectorAll('.iw-zeile').find((r) => r.querySelector('.iw-name').textContent === 'Perc 3');
  assert.match(z.getAttribute('title'), /^smp-perc-3-aa37/);
  z.click();
  assert.equal(gewaehlt[0].name, 'smp-perc-3-aa37');
  assert.deepEqual(gruppen.zuletztLesen(), ['smp-perc-3-aa37']);
});

test('the footer shows the description of the row under the cursor', async () => {
  const w = await oeffne();
  tippe(w, 'acid');
  assert.equal(w.querySelector('.iw-text').textContent, 'Squelchy acid bass.');
  taste(w, 'ArrowDown');
  assert.equal(w.querySelector('.iw-text').textContent, 'Acid lead.');
});

test('opening a second picker closes the first; the popover is pushed into the window', async () => {
  const a = await oeffne();
  const b = await oeffne({ x: 5000, y: 5000 });
  assert.equal(attrappe.body.children.includes(a), false);
  assert.equal(attrappe.body.children.filter((c) => c.className.includes('iw')).length, 1);
  assert.ok(parseInt(b.style.left, 10) <= 1200 - 330 + 10, `left ${b.style.left}`);
  assert.ok(parseInt(b.style.top, 10) <= 900 - 200, `top ${b.style.top}`);
});
