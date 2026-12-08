// LIBRARY section, library plan task 4: ADD FOLDER asks "Tracks" or "Samples and loops"; tracks go to /quellen/dazu and the scan line follows the job.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiereDom } from './support/dom_mock.mjs';
import {
  fuegeOrdnerHinzu, ordnerName, ordnerArtVorschlag, einleseZeile, verfolgeEinlesen, frageOrdnerArt, baueBibliothekAbschnitt,
} from '../public/browser/sektion_library.js';

const NAME_OK = /^[a-z0-9 _-]{1,40}$/;
const stand = (o = {}) => ({ phase: 'ruht', name: '', neu: 0, gesamt: 0, ohne_datei: 0, auftrag: 0, ausgeschlossen: 0, ...o });

const aktHost = (antworten = {}) => {
  const g = { posts: [], gets: [], meldungen: [] };
  g.holeJson = async (url, body) => { g.posts.push([url, body]); return antworten[url] ?? { status: 200, j: { ok: true } }; };
  g.holeGet = async (url) => {
    g.gets.push(url);
    const a = antworten[url];
    return typeof a === 'function' ? a() : a ?? { status: 200, j: {} };
  };
  g.melde = (t, f) => g.meldungen.push([t, f === true]);
  return g;
};

test('ordnerName: lower case, only [a-z0-9 _-], at most 40, numbered on collision', () => {
  assert.equal(ordnerName('/media/x/My Tracks'), 'my tracks');
  assert.equal(ordnerName('/media/x/Elektro_Techno-2024'), 'elektro_techno-2024');
  assert.equal(ordnerName('/m/Björk Ärger Straße'), 'bjork arger strasse');
  assert.equal(ordnerName("/m/DJ's best #1 (live)"), 'djs best 1 live');
  assert.equal(ordnerName('/m/x/'), 'x');
  assert.equal(ordnerName('/m/日本'), 'tracks');
  assert.equal(ordnerName('/'), 'tracks');
  // a leading '-' would be read as an option by the CLI: it is dropped
  assert.equal(ordnerName('/m/-live'), 'live');
  assert.equal(ordnerName('/m/-1 sets'), '1 sets');
  assert.equal(ordnerName('/m/--'), 'tracks');
  assert.equal(ordnerName('/m/- _x'), '_x');
  assert.equal(ordnerName('/m/-live', ['live']), 'live 2');
  for (const p of ['/m/-abc', '/m/-', '/m/--x', '/m/ -y', `/m/-${'c'.repeat(80)}`]) assert.doesNotMatch(ordnerName(p), /^[-\s]/);
  const lang = ordnerName(`/m/${'a'.repeat(80)}`);
  assert.equal(lang.length, 40);
  assert.equal(ordnerName('/m/techno', ['techno']), 'techno 2');
  assert.equal(ordnerName('/m/techno', ['techno', 'techno 2', 'Other']), 'techno 3');
  const k = ordnerName(`/m/${'b'.repeat(80)}`, ['b'.repeat(40)]);
  assert.equal(k.length, 40);
  assert.notEqual(k, 'b'.repeat(40));
  for (const n of [lang, k, ordnerName('/m/Ünï cödé!!')]) assert.match(n, NAME_OK);
});

test('ordnerArtVorschlag: tracks without a file list, samples when the names look like drum hits and loops', () => {
  assert.equal(ordnerArtVorschlag(), 'track');
  assert.equal(ordnerArtVorschlag([]), 'track');
  assert.equal(ordnerArtVorschlag(['Artist - Song.mp3', 'Other - Tune.flac', 'x.wav']), 'track');
  assert.equal(ordnerArtVorschlag(['Kick 01.wav', 'Snare 2.wav', 'Hat_closed.wav', 'bass loop 120.wav']), 'sample');
});

test('einleseZeile: reading, new tracks queued, nothing new, unreachable, failures', () => {
  assert.equal(einleseZeile(stand()), '');
  assert.equal(einleseZeile(null), '');
  assert.equal(einleseZeile(stand({ phase: 'scan', gesamt: 1240 })), 'Reading 1,240 files ...');
  assert.equal(einleseZeile(stand({ phase: 'scan' })), 'Reading files ...');
  assert.equal(einleseZeile(stand({ phase: 'katalog', gesamt: 5 })), 'Updating the catalogue ...');
  assert.equal(einleseZeile(stand({ phase: 'fertig', neu: 312, gesamt: 312, auftrag: 312 })), '312 new tracks, queued for preparation');
  assert.equal(einleseZeile(stand({ phase: 'fertig', neu: 1, gesamt: 1, auftrag: 1 })), '1 new track, queued for preparation');
  assert.equal(einleseZeile(stand({ phase: 'fertig', neu: 3, gesamt: 3, auftrag: 3, ausgeschlossen: 1 })),
    '3 new tracks, 2 queued for preparation, 1 excluded');
  assert.equal(einleseZeile(stand({ phase: 'fertig', neu: 1, gesamt: 1, auftrag: 1, ausgeschlossen: 1 })),
    '1 new track, none queued for preparation, 1 excluded');
  assert.equal(einleseZeile(stand({ phase: 'fertig', neu: 0, gesamt: 40 })), 'No new tracks');
  assert.match(einleseZeile(stand({ phase: 'fertig', neu: 3, gesamt: 3, auftrag: 0, grund: 'queue: boom' })), /3 new tracks, not queued: queue: boom/);
  const mit = stand({ phase: 'fertig', neu: 2, gesamt: 9, auftrag: 2, ohne_datei: 4 });
  assert.match(einleseZeile(mit), /2 new tracks, queued for preparation.*4 files not reachable/);
  assert.match(einleseZeile(stand({ phase: 'fehler', grund: 'root_offline' })), /not reachable.*drive/);
  assert.match(einleseZeile(stand({ phase: 'fehler', grund: 'ordner_unerreichbar' })), /not reachable/);
  assert.match(einleseZeile(stand({ phase: 'fehler', grund: 'ordner_scan_laeuft' })), /another folder/i);
  assert.equal(einleseZeile(stand({ phase: 'fehler', grund: 'exit 3: bad' })), 'Reading the folder failed: exit 3: bad');
  assert.equal(einleseZeile(stand({ phase: 'fehler' })), 'Reading the folder failed');
  for (const s of [stand({ phase: 'fertig', neu: 5, auftrag: 5 }), stand({ phase: 'scan' }), stand({ phase: 'fehler', grund: 'x' })]) {
    assert.doesNotMatch(einleseZeile(s), /null|undefined|NaN/);
  }
});

test('ADD FOLDER: the choice is offered with the guess; tracks post /quellen/dazu with a valid name', async () => {
  const h = aktHost({
    '/quellen': { status: 200, j: { datei: 'q.toml', wurzeln: [{ name: 'my music' }] } },
    '/quellen/dazu': { status: 200, j: { wurzeln: [], einlesen: stand({ phase: 'scan', name: 'my music 2' }) } },
  });
  const gefragt = [];
  const waehleArt = async (pfad, vorschlag) => { gefragt.push([pfad, vorschlag]); return 'track'; };
  const r = await fuegeOrdnerHinzu(h, { waehleOrdner: async () => '/media/x/My Music', waehleArt });
  assert.deepEqual(gefragt, [['/media/x/My Music', 'track']]);
  assert.equal(r.status, 'ok');
  assert.equal(r.art, 'track');
  assert.equal(r.name, 'my music 2');
  assert.deepEqual(h.posts, [['/quellen/dazu', { name: 'my music 2', pfad: '/media/x/My Music', art: 'track' }]]);
  assert.match(r.name, NAME_OK);
  assert.equal(r.einlesen.phase, 'scan');
  assert.equal(h.posts.some(([u]) => u.startsWith('/bibliothek/')), false);
});

test('ADD FOLDER: the file list of the picker feeds the guess', async () => {
  const h = aktHost();
  const gefragt = [];
  const waehleOrdner = async () => ({ pfad: '/m/Drums', dateien: ['Kick 1.wav', 'Snare 1.wav', 'Clap.wav'] });
  await fuegeOrdnerHinzu(h, { waehleOrdner, waehleArt: async (p, v) => { gefragt.push([p, v]); return null; } });
  assert.deepEqual(gefragt, [['/m/Drums', 'sample']]);
});

test('ADD FOLDER: samples keep the old path; cancelling the choice or the picker posts nothing', async () => {
  let h = aktHost();
  const r = await fuegeOrdnerHinzu(h, { waehleOrdner: async () => '/media/x/Loops', waehleArt: async () => 'sample' });
  assert.equal(r.status, 'ok');
  assert.equal(r.art, 'sample');
  assert.deepEqual(h.posts, [['/bibliothek/quellen/dazu', { pfad: '/media/x/Loops', typ: 'auto' }]]);
  h = aktHost();
  assert.equal((await fuegeOrdnerHinzu(h, { waehleOrdner: async () => '/x', waehleArt: async () => null })).status, 'abgebrochen');
  assert.equal((await fuegeOrdnerHinzu(h, { waehleOrdner: async () => null, waehleArt: async () => 'track' })).status, 'abgebrochen');
  assert.deepEqual(h.posts, []);
});

test('ADD FOLDER: a refusal of /quellen/dazu shows its text, a missing route is not available', async () => {
  let h = aktHost({ '/quellen/dazu': { status: 400, j: { grund: 'argument_ungueltig', text: 'pfad: not a folder' } } });
  const f = await fuegeOrdnerHinzu(h, { waehleOrdner: async () => '/nope', waehleArt: async () => 'track' });
  assert.equal(f.status, 'fehler');
  assert.deepEqual(h.meldungen, [['pfad: not a folder', true]]);
  h = aktHost({ '/quellen/dazu': { status: 404 } });
  assert.equal((await fuegeOrdnerHinzu(h, { waehleOrdner: async () => '/x', waehleArt: async () => 'track' })).status, 'nicht_da');
  h = aktHost({ '/quellen': { status: 404 } });   // a failed name list still adds the folder with the plain name
  await fuegeOrdnerHinzu(h, { waehleOrdner: async () => '/m/Techno', waehleArt: async () => 'track' });
  assert.equal(h.posts[0][1].name, 'techno');
});

test('without a choice service and without a document the old behaviour stays (auto source)', async () => {
  const h = aktHost();
  const r = await fuegeOrdnerHinzu(h, { waehleOrdner: async () => '/media/x/Music' });
  assert.equal(r.status, 'ok');
  assert.deepEqual(h.posts, [['/bibliothek/quellen/dazu', { pfad: '/media/x/Music', typ: 'auto' }]]);
});

test('verfolgeEinlesen: polls once a second while the scan runs and ends at fertig', async () => {
  const folge = [stand({ phase: 'scan', gesamt: 1240 }), stand({ phase: 'katalog', gesamt: 1240 }),
    stand({ phase: 'fertig', neu: 312, gesamt: 312, auftrag: 312 })];
  let i = 0;
  const h = aktHost({ '/quellen/einlesen': () => ({ status: 200, j: folge[Math.min(i++, folge.length - 1)] }) });
  const zeilen = [], pausen = [];
  const ende = await verfolgeEinlesen(h, stand({ phase: 'scan', name: 'x' }), (t) => zeilen.push(t), { warte: async (ms) => { pausen.push(ms); } });
  assert.equal(ende.phase, 'fertig');
  assert.deepEqual(zeilen, ['Reading files ...', 'Reading 1,240 files ...', 'Updating the catalogue ...', '312 new tracks, queued for preparation']);
  assert.deepEqual(pausen, [1000, 1000, 1000]);
  assert.equal(h.gets.every((u) => u === '/quellen/einlesen'), true);
});

test('verfolgeEinlesen: an error ends it, a start that still reads ruht gets a few more reads, a failing read ends it with a line', async () => {
  let h = aktHost({ '/quellen/einlesen': { status: 200, j: stand({ phase: 'fehler', grund: 'root_offline' }) } });
  const zeilen = [];
  const e = await verfolgeEinlesen(h, stand({ phase: 'scan' }), (t) => zeilen.push(t), { warte: async () => {} });
  assert.equal(e.phase, 'fehler');
  assert.match(zeilen.at(-1), /not reachable/);
  let n = 0;
  h = aktHost({ '/quellen/einlesen': () => ({ status: 200, j: ++n < 3 ? stand() : stand({ phase: 'fertig', neu: 0, gesamt: 5 }) }) });
  const e2 = await verfolgeEinlesen(h, stand(), () => {}, { warte: async () => {} });
  assert.equal(e2.phase, 'fertig');
  h = aktHost({ '/quellen/einlesen': { status: 503, j: { text: 'not available' } } });
  const z3 = [];
  const e3 = await verfolgeEinlesen(h, stand({ phase: 'scan' }), (t) => z3.push(t), { warte: async () => {} });
  assert.equal(e3.phase, 'fehler');
  assert.match(z3.at(-1), /failed/);
  h = aktHost({ '/quellen/einlesen': { status: 200, j: stand() } });   // never leaves ruht: gives up and shows nothing
  const e4 = await verfolgeEinlesen(h, stand(), () => {}, { warte: async () => {} });
  assert.equal(e4.phase, 'ruht');
});

test('frageOrdnerArt: two buttons and CANCEL, the preselected one is marked, a click answers', async () => {
  const weg = installiereDom();
  try {
    const wurzel = globalThis.document.createElement('div');
    const p = frageOrdnerArt({ pfad: '/m/x', vorschlag: 'sample', in: wurzel });
    const huelle = wurzel.kinder[0];
    const knoepfe = [];
    const sammle = (e) => { if (e.tag === 'button') knoepfe.push(e); (e.kinder ?? []).forEach(sammle); };
    sammle(huelle);
    assert.deepEqual(knoepfe.map((b) => b.textContent), ['Tracks', 'Samples and loops', 'CANCEL']);
    assert.equal(knoepfe[1].klassen.has('an'), true);
    assert.equal(knoepfe[0].klassen.has('an'), false);
    knoepfe[0].ereignisse.click[0]({ stopPropagation() {} });
    assert.equal(await p, 'track');
    assert.equal(wurzel.kinder.length, 0);
    const q = frageOrdnerArt({ pfad: '/m/x', vorschlag: 'track', in: wurzel });
    const k2 = [];
    const s2 = (e) => { if (e.tag === 'button') k2.push(e); (e.kinder ?? []).forEach(s2); };
    s2(wurzel.kinder[0]);
    k2[2].ereignisse.click[0]({ stopPropagation() {} });
    assert.equal(await q, null);
  } finally { weg(); }
});

test('section: ADD FOLDER with tracks shows the scan line and ends with the new-track line', async () => {
  const rueck = installiereDom();
  const roh = globalThis.document.createElement;
  globalThis.document.createElement = (t) => { const e = roh(t); e.style = {}; return e; };
  try {
    const folge = [stand({ phase: 'scan', name: 'songs', gesamt: 3 }), stand({ phase: 'fertig', name: 'songs', neu: 3, gesamt: 3, auftrag: 3 })];
    let i = 0;
    const host = {
      meldungen: [], posts: [], melde(t, f) { this.meldungen.push([t, f]); },
      holeJson: async (url, body) => {
        host.posts.push([url, body]);
        return { status: 200, j: { wurzeln: [], einlesen: stand({ phase: 'scan', name: 'songs' }) } };
      },
      holeGet: async (url) => {
        if (url === '/bibliothek/stand') return { status: 200, j: { phase: 'ruht', fertig: 0, gesamt: null, letzter_bau: null, fremd: false, leer: false } };
        if (url === '/bibliothek/quellen') return { status: 200, j: { datei: 'b.json', quellen: [{ pfad: '/m', typ: 'auto', fehlt: false }] } };
        if (url === '/quellen') return { status: 200, j: { wurzeln: [] } };
        if (url === '/quellen/einlesen') return { status: 200, j: folge[Math.min(i++, folge.length - 1)] };
        return { status: 200, j: { gesamt: 0, treffer: [], dateien: [] } };
      },
    };
    const dienste = { ohneDom: true, waehleOrdner: async () => '/media/x/Songs', waehleArt: async () => 'track', warteEinlesen: async () => {} };
    const a = baueBibliothekAbschnitt(host, dienste);
    await a.laden();
    const finde = (e, text) => (e.textContent === text && e.ereignisse?.click ? e : (e.kinder ?? []).map((k) => finde(k, text)).find(Boolean));
    const nach = (e, kl) => (e.className?.split(' ').includes(kl) ? e : (e.kinder ?? []).map((k) => nach(k, kl)).find(Boolean));
    finde(a.wurzel, 'ADD FOLDER').ereignisse.click[0]({ stopPropagation() {} });
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(host.posts[0], ['/quellen/dazu', { name: 'songs', pfad: '/media/x/Songs', art: 'track' }]);
    assert.equal(nach(a.wurzel, 'b-bib-einlesen').textContent, '3 new tracks, queued for preparation');
  } finally { rueck(); }
});
