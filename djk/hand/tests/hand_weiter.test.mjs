// djk-hand weiter (voice journey plan, task 1): stand-in server only. The studio is a small state object the tests mutate;
// every request is recorded, so the closed write set (spec 3.6) is checked on the real traffic of every test.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { bezugVon, freiesDeck, waehlePosten } from '../hand_weiter.ts';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const ALLE_SCHREIBEN = [];   // every POST of every test: [pfad, body, deck the answer named]

const posten = (id, titel, bpm, camelot, energie, o = {}) => ({ id: `p${id}`, art: 'track', material_id: `lib${id}`, titel, kuenstler: `K${id}`,
  bpm, camelot, energie, genre: 'techno', status: 'ready', laden_mid: `m${id}`, ...o });
const A = () => posten('A', 'Alpha', 128, '8A', 6);
const B = () => posten('B', 'Bravo', 129, '8A', 6);
const C = () => posten('C', 'Charlie', 140, '3B', 6);
const deckLage = (deck, o = {}) => ({ deck, status: 0, material_id: '', titel: '', camelot: null, takt_im_track: null, offen: false, ...o });

// o.decks: the four deck entries; o.posten: the set items; o.plaetze: places or null
function studio(t, o) {
  const S = { beat: 100, bpm: 600, gestoppt: false, gestartet: null, geladenNach: new Map(), posten: o.posten, decks: o.decks,
    plaetze: o.plaetze === undefined ? ['track', 'track', 'leer', 'leer'].map((typ) => ({ typ })) : o.plaetze,
    zeilen: [], vorbereitet: 0, hoerenAntwort: null, startAntwort: null };
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      const koerper = b ? JSON.parse(b) : null;
      S.zeilen.push({ methode: q.method, pfad: q.url, quelle: q.headers['x-djk-quelle'], werkzeug: q.headers['x-djk-werkzeug'], koerper });
      const [code, j] = antworte(S, q.method, q.url, koerper);
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  return new Promise((ok) => s.listen(0, '127.0.0.1', async () => {
    const c = new Client({ name: 'test', version: '0' });
    await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
    t.after(async () => { await c.close(); s.closeAllConnections(); s.close(); });
    const rufe = async (args) => {
      const r = await c.callTool({ name: 'weiter', arguments: args });
      return { fehler: r.isError === true, j: JSON.parse(r.content[0].text) };
    };
    ok({ c, S, rufe });
  }));
}

function antworte(S, m, u, k) {
  if (m === 'GET' && u === '/lage') {
    if (S.gestartet) S.beat += 8;
    for (const [deck, mid] of S.geladenNach) { S.decks[deck - 1].material_id = mid; S.decks[deck - 1].titel = mid; }
    S.geladenNach.clear();
    if (S.gestartet && S.gestartet.status0 === undefined) { S.decks[S.gestartet.deck - 1].status = 2; S.gestartet.status0 = true; }
    return [200, { uhr: { beat: S.beat, takt: Math.floor(S.beat / 4) + 1, bpm: S.bpm }, ki: { gestoppt: S.gestoppt }, decks: S.decks, plaetze: S.plaetze }];
  }
  if (m === 'GET' && u === '/sammlungen?art=set') return [200, [{ slug: 's', name: 'S', art: 'set', posten: S.posten.length }]];
  if (m === 'GET' && u === '/sammlungen/s') return [200, { slug: 's', name: 'S', art: 'set', posten: S.posten, uebersicht: {} }];
  if (m === 'POST' && u === '/mediathek/vorbereiten') {
    S.vorbereitet++;
    for (const p of S.posten) if (p.material_id === k.material_id) { p.status = 'ready'; p.laden_mid = `m${p.id.slice(1)}`; }
    return [202, { status: 'laeuft' }];
  }
  if (m === 'GET' && u.startsWith('/mediathek/vorbereiten?')) { S.beiVorbereiten?.(); return [200, { status: 'neu' }]; }
  if (m === 'POST' && u === '/laden' && S.ladenAntwort) return S.ladenAntwort;
  if (m === 'POST' && u === '/laden') { S.geladenNach.set(k.deck, k.material_id); return [200, { ok: true }]; }
  if (m === 'POST' && u === '/deck/start') {
    S.gestartet = { deck: k.deck };
    return S.startAntwort ?? [200, { ok: true, felder: { ab_beat: S.beat + 4 }, quittung: { status: 3, grund: 'ok' } }];
  }
  if (m === 'GET' && u.startsWith('/hoeren?')) S.beiHoeren?.();
  if (m === 'GET' && u.startsWith('/hoeren?')) return S.hoerenAntwort ?? [200, { urteil: 'ok', vergleich: { trim_vorschlag_db: -1.5 } }];
  if (m === 'POST' && u === '/regler') return [200, { ok: true }];
  return [404, { fehler: 'unbekannt', pfad: u }];
}

const decksEins = (extra = {}) => [deckLage(1, { status: 2, material_id: 'mA', titel: 'Alpha', camelot: '8A', takt_im_track: 20, offen: true }),
  deckLage(2, extra), deckLage(3), deckLage(4)];
const merke = (S) => S.zeilen.filter((z) => z.methode === 'POST').forEach((z) => ALLE_SCHREIBEN.push({ pfad: z.pfad, koerper: z.koerper }));

test('weiter loads the best fitting unplayed track on the free closed deck and trims it', async (t) => {
  const { S, rufe } = await studio(t, { decks: decksEins(), posten: [A(), B(), C()] });
  const { fehler, j } = await rufe({ set: 's' });
  merke(S);
  assert.equal(fehler, false, JSON.stringify(j));
  assert.equal(j.deck, 2);
  assert.equal(j.posten.titel, 'Bravo');
  assert.equal(j.bezug.deck, 1);
  assert.equal(j.wahl.grund, 'anschluss');
  assert.equal(typeof j.start.takt, 'number');
  assert.equal(typeof j.start.zeit_ms, 'number');
  assert.deepEqual(j.hoeren, { urteil: 'ok', trim_db: -1.5 });
  assert.match(j.andreas, /Deck 2 runs closed/);
  assert.equal(j.vorbereitet, false);
  // the order of the calls (consecutive polls of /lage collapse to one entry)
  const folge = S.zeilen.map((z) => `${z.methode} ${z.pfad}`).filter((x, i, l) => x !== l[i - 1]);
  assert.deepEqual(folge, ['GET /lage', 'GET /sammlungen/s', 'GET /lage', 'POST /laden', 'GET /lage', 'POST /deck/start', 'GET /lage',
    'GET /hoeren?deck=2&takte=4', 'GET /lage', 'POST /regler']);
  assert.deepEqual(S.zeilen.find((z) => z.pfad === '/laden').koerper, { deck: 2, material_id: 'mB' });
  assert.deepEqual(S.zeilen.find((z) => z.pfad === '/deck/start').koerper, { deck: 2, ab: 'takt' });
  assert.deepEqual(S.zeilen.find((z) => z.pfad === '/regler').koerper, { pfad: 'deck/2/trim', nach: -1.5 });
  for (const z of S.zeilen) { assert.equal(z.quelle, 'cypher'); assert.equal(z.werkzeug, 'weiter'); }
});

test('played tracks are left out: a second call does not choose A or B again', async (t) => {
  const D = () => posten('D', 'Delta', 130, '8A', 6);
  const { S, rufe } = await studio(t, { decks: decksEins(), posten: [A(), B(), C(), D()],
    plaetze: ['track', 'track', 'track', 'track'].map((typ) => ({ typ })) });
  const eins = await rufe({ set: 's' });
  assert.equal(eins.j.posten.titel, 'Bravo');
  S.decks[1].offen = false;   // B keeps running closed on deck 2, Andreas has not brought it in
  const zwei = await rufe({});   // the set is remembered by the process
  merke(S);
  assert.equal(zwei.fehler, false, JSON.stringify(zwei.j));
  assert.equal(zwei.j.posten.titel, 'Delta');
  assert.equal(zwei.j.deck, 3);
});

test('energie heben prefers the higher energy class', async (t) => {
  const lo = posten('L', 'Low', 128, '8A', 6), hi = posten('H', 'High', 128, '8A', 8);
  const { S, rufe } = await studio(t, { decks: decksEins(), posten: [A(), lo, hi] });
  const { j } = await rufe({ set: 's', energie: 'heben' });
  merke(S);
  assert.equal(j.posten.titel, 'High');
  assert.equal(j.wahl.energie, 'heben');
});

test('no free deck: an open deck 2 refuses without any write; a named running deck is not free', async (t) => {
  const { S, rufe } = await studio(t, { decks: decksEins({ offen: true }), posten: [A(), B()] });
  const r = await rufe({ set: 's' });
  merke(S);
  assert.equal(r.fehler, true);
  assert.equal(r.j.fehler, 'kein_freies_deck');
  assert.ok(Array.isArray(r.j.decks));
  assert.equal(S.zeilen.filter((z) => z.methode === 'POST').length, 0);
  const s2 = await studio(t, { decks: decksEins(), posten: [A(), B()] });
  const r2 = await s2.rufe({ set: 's', deck: 1 });
  assert.equal(r2.j.fehler, 'deck_nicht_frei');
  assert.equal(s2.S.zeilen.filter((z) => z.methode === 'POST').length, 0);
});

test('stop cypher: ki.gestoppt answers ki_gestoppt after exactly one request', async (t) => {
  const { S, rufe } = await studio(t, { decks: decksEins(), posten: [A(), B()] });
  S.gestoppt = true;
  const r = await rufe({ set: 's' });
  assert.equal(r.fehler, true);
  assert.equal(r.j.fehler, 'ki_gestoppt');
  assert.deepEqual(S.zeilen.map((z) => `${z.methode} ${z.pfad}`), ['GET /lage']);
});

test('not ready item is prepared first, then the set is read again for the load id', async (t) => {
  const b = posten('B', 'Bravo', 129, '8A', 6, { status: 'prepare', laden_mid: undefined });
  const { S, rufe } = await studio(t, { decks: decksEins(), posten: [A(), b, C()] });
  const { fehler, j } = await rufe({ set: 's' });
  merke(S);
  assert.equal(fehler, false, JSON.stringify(j));
  assert.equal(j.vorbereitet, true);
  const folge = S.zeilen.map((z) => `${z.methode} ${z.pfad}`).filter((x, i, l) => x !== l[i - 1]);
  assert.deepEqual(folge.slice(0, 7), ['GET /lage', 'GET /sammlungen/s', 'POST /mediathek/vorbereiten', 'GET /mediathek/vorbereiten?material_id=libB',
    'GET /sammlungen/s', 'GET /lage', 'POST /laden']);
  assert.deepEqual(S.zeilen.find((z) => z.pfad === '/laden').koerper, { deck: 2, material_id: 'mB' });
});

test('nothing fits: only C left with a narrow window answers kein_anschluss naming C, no write', async (t) => {
  const { S, rufe } = await studio(t, { decks: decksEins(), posten: [A(), C()] });
  const r = await rufe({ set: 's', fenster: 6 });
  merke(S);
  assert.equal(r.fehler, true);
  assert.equal(r.j.fehler, 'kein_anschluss');
  assert.deepEqual(r.j.rest.map((x) => x.titel), ['Charlie']);
  assert.equal(S.zeilen.filter((z) => z.methode === 'POST').length, 0);
});

test('set is exhausted: every item played answers set_durch', async (t) => {
  const { S, rufe } = await studio(t, { decks: decksEins(), posten: [A()] });
  const r = await rufe({ set: 's' });
  assert.equal(r.j.fehler, 'set_durch');
  assert.equal(S.zeilen.filter((z) => z.methode === 'POST').length, 0);
});

test('start refused after load: the tool error says geladen true, nothing is trimmed or stopped', async (t) => {
  const { S, rufe } = await studio(t, { decks: decksEins(), posten: [A(), B()] });
  S.startAntwort = [200, { ok: true, felder: { ab_beat: 104 }, quittung: { status: 6, grund: 'abgelehnt' } }];
  const r = await rufe({ set: 's' });
  merke(S);
  assert.equal(r.fehler, true);
  assert.equal(r.j.geladen, true);
  assert.equal(S.zeilen.filter((z) => z.pfad === '/regler').length, 0);
  assert.equal(S.zeilen.filter((z) => z.pfad.includes('stopp')).length, 0);
});

test('no running open deck: the set opens with its first unplayed track and no reference', async (t) => {
  const decks = [deckLage(1), deckLage(2), deckLage(3), deckLage(4)];
  const { S, rufe } = await studio(t, { decks, posten: [B(), A()] });
  const { fehler, j } = await rufe({ set: 's' });
  merke(S);
  assert.equal(fehler, false, JSON.stringify(j));
  assert.equal(j.posten.titel, 'Bravo');
  assert.equal(j.wahl.grund, 'eroeffnung');
  assert.equal(j.bezug, null);
});

test('hearing without a trim proposal: trim_unbekannt writes no /regler', async (t) => {
  const { S, rufe } = await studio(t, { decks: decksEins(), posten: [A(), B()] });
  S.hoerenAntwort = [200, { urteil: 'unsicher', vergleich: { trim_unbekannt: true } }];
  const { fehler, j } = await rufe({ set: 's' });
  merke(S);
  assert.equal(fehler, false, JSON.stringify(j));
  assert.equal(j.hoeren.trim_db, null);
  assert.equal(S.zeilen.filter((z) => z.pfad === '/regler').length, 0);
});

test('W26 E6: a clamped suggestion is still written (it is bounded) and its note reaches the answer', async (t) => {
  const { S, rufe } = await studio(t, { decks: decksEins(), posten: [A(), B()] });
  const hinweis = 'the listen was very quiet: check what you heard before trusting this trim; the suggestion was cut from +14.2 dB to +9 dB';
  S.hoerenAntwort = [200, { urteil: 'ok', vergleich: { trim_vorschlag_db: 9, trim_begrenzt: true, trim_hinweis: hinweis } }];
  const { fehler, j } = await rufe({ set: 's' });
  merke(S);
  assert.equal(fehler, false, JSON.stringify(j));
  assert.deepEqual(j.hoeren, { urteil: 'ok', trim_db: 9, trim_hinweis: hinweis });
  assert.match(j.andreas, /trim 9 dB/);
});

test('pure helpers: bezugVon takes the newest open running deck, freiesDeck skips running closed decks', () => {
  const lage = { decks: [deckLage(1, { status: 2, offen: true, takt_im_track: 40, material_id: 'mA' }),
    deckLage(3, { status: 2, offen: true, takt_im_track: 3, material_id: 'mB', camelot: '9A' }), deckLage(2, { status: 2, offen: false })],
  plaetze: ['track', 'track', 'track', 'leer'].map((typ) => ({ typ })) };
  const b = bezugVon(lage, [A(), B()]);
  assert.equal(b.deck, 3);
  assert.equal(b.merkmale.bpm, 129);
  assert.equal(bezugVon({ decks: [deckLage(1)] }, []), null);
  const f = freiesDeck({ ...lage, decks: [...lage.decks, deckLage(4)] });
  assert.equal(f.fehler, 'kein_freies_deck');
  assert.deepEqual(freiesDeck({ decks: [deckLage(1), deckLage(2)], plaetze: null }), { deck: 1 });
  assert.equal(waehlePosten([A()], null, new Set(['mA']), { energie: 'halten', fenster: 6 }).fehler, 'set_durch');
});

test('wahl takes the named item outside the window and reports its fit as null', async (t) => {
  const { S, rufe } = await studio(t, { decks: decksEins(), posten: [A(), B(), C()] });
  const { fehler, j } = await rufe({ set: 's', wahl: 'kc' });
  merke(S);
  assert.equal(fehler, false, JSON.stringify(j));
  assert.equal(j.deck, 2);
  assert.equal(j.posten.titel, 'Charlie');
  assert.equal(j.wahl.grund, 'wahl');
  assert.equal(j.wahl.punkte, null);
  assert.deepEqual(S.zeilen.find((z) => z.pfad === '/laden').koerper, { deck: 2, material_id: 'mC' });
});

test('wahl unknown: names the unplayed titles and writes nothing', async (t) => {
  const { S, rufe } = await studio(t, { decks: decksEins(), posten: [A(), B(), C()] });
  const { fehler, j } = await rufe({ set: 's', wahl: 'zulu' });
  assert.equal(fehler, true);
  assert.equal(j.fehler, 'wahl_unbekannt');
  assert.deepEqual(j.rest.map((r) => r.titel), ['Bravo', 'Charlie']);
  assert.equal(S.zeilen.filter((z) => z.methode === 'POST').length, 0);
});

test('wahl ambiguous: two items share a word, both are named, nothing is written', async (t) => {
  const { S, rufe } = await studio(t, { decks: decksEins(), posten: [A(), posten('B', 'Night Bravo', 129, '8A', 6), posten('C', 'Night Charlie', 140, '3B', 6)] });
  const { fehler, j } = await rufe({ set: 's', wahl: 'night' });
  assert.equal(fehler, true);
  assert.equal(j.fehler, 'wahl_mehrdeutig');
  assert.deepEqual(j.treffer.map((r) => r.titel), ['Night Bravo', 'Night Charlie']);
  assert.equal(S.zeilen.filter((z) => z.methode === 'POST').length, 0);
});

test('unknown is not free: a deck entry without offen is refused, nothing is written', async (t) => {
  const ohne = (n) => { const d = deckLage(n); delete d.offen; return d; };
  assert.equal(freiesDeck({ decks: [ohne(1), ohne(2)], plaetze: null }).fehler, 'kein_freies_deck');
  assert.equal(freiesDeck({ decks: [{ deck: 1, status: 0 }], plaetze: null }, 1).fehler, 'deck_nicht_frei');
  assert.equal(freiesDeck({ decks: [ohne(1), deckLage(2)], plaetze: null }).deck, 2);
  const { S, rufe } = await studio(t, { decks: [{ deck: 1, status: 0 }, { deck: 2, status: 0 }, ohne(3), ohne(4)], posten: [A(), B()] });
  const r = await rufe({ set: 's' });
  merke(S);
  assert.equal(r.j.fehler, 'kein_freies_deck');
  assert.equal(r.j.decks[0].offen, null);
  assert.equal(S.zeilen.filter((z) => z.methode === 'POST').length, 0);
});

// W28 S8: the places 3 and 4 are the strips pad/1 and pad/2 of the pult; deck/3/trim does not exist, so the trim goes to the real strip
for (const [platz, streifen] of [[1, 'deck/1/trim'], [2, 'deck/2/trim'], [3, 'pad/1/trim'], [4, 'pad/2/trim']]) {
  test(`the trim of place ${platz} is written on the strip ${streifen}`, async (t) => {
    const decks = [1, 2, 3, 4].map((n) => deckLage(n, n === platz ? {} : { status: 2, material_id: `m${n}`, titel: `T${n}`, camelot: '8A', takt_im_track: 20, offen: true }));
    const { S, rufe } = await studio(t, { decks, posten: [A(), B(), C()], plaetze: ['track', 'track', 'track', 'track'].map((typ) => ({ typ })) });
    const { fehler, j } = await rufe({ set: 's', deck: platz });
    merke(S);
    assert.equal(fehler, false, JSON.stringify(j));
    assert.equal(j.deck, platz);
    assert.deepEqual(S.zeilen.find((z) => z.pfad === '/regler').koerper, { pfad: streifen, nach: -1.5 });
    assert.equal(j.hoeren.trim_db, -1.5);
  });
}

test('Andreas brings the deck in during the 4 bars: the trim is not written and the answer says so', async (t) => {
  const { S, rufe } = await studio(t, { decks: decksEins(), posten: [A(), B()] });
  S.beiHoeren = () => { S.decks[1].offen = true; };
  const { fehler, j } = await rufe({ set: 's' });
  merke(S);
  assert.equal(fehler, false, JSON.stringify(j));
  assert.equal(S.zeilen.filter((z) => z.pfad === '/regler').length, 0);
  assert.equal(j.hoeren.trim_db, null);
  assert.equal(j.hoeren.trim_aus, 'deck_nicht_geschlossen');
  assert.match(j.andreas, /trim left alone/);
});

test('the deck is taken during the workshop wait: no load, the track stays unplayed', async (t) => {
  const b = posten('B', 'Bravo', 129, '8A', 6, { status: 'prepare', laden_mid: undefined });
  const { S, rufe } = await studio(t, { decks: decksEins(), posten: [A(), b, C()] });
  S.beiVorbereiten = () => { S.decks[1].status = 2; };   // Andreas loaded and started deck 2 meanwhile
  const r = await rufe({ set: 's' });
  merke(S);
  assert.equal(r.fehler, true);
  assert.equal(r.j.fehler, 'deck_nicht_frei');
  assert.equal(r.j.geladen, false);
  assert.equal(S.zeilen.filter((z) => z.pfad === '/laden').length, 0);
});

test('a refused load does not mark the track played: wahl can name it again', async (t) => {
  const { S, rufe } = await studio(t, { decks: decksEins(), posten: [A(), B(), C()] });
  S.ladenAntwort = [409, { fehler: 'deck_hoerbar', text: 'no' }];
  const eins = await rufe({ set: 's', wahl: 'kc' });
  assert.equal(eins.fehler, true);
  S.ladenAntwort = null;
  const zwei = await rufe({ wahl: 'kc' });
  merke(S);
  assert.equal(zwei.fehler, false, JSON.stringify(zwei.j));
  assert.equal(zwei.j.posten.titel, 'Charlie');
});

test('write set is closed: over every test above only the four routes of spec 3.6 were written', () => {
  // the closed write set over every test above (spec 3.6, Review Focus): four routes, /regler only on the trim of the chosen deck
  const erlaubt = new Set(['/mediathek/vorbereiten', '/laden', '/deck/start', '/regler']);
  assert.ok(ALLE_SCHREIBEN.length > 0);
  for (const w of ALLE_SCHREIBEN) {
    assert.ok(erlaubt.has(w.pfad), `unexpected write ${w.pfad}`);
    if (w.pfad === '/regler') assert.match(w.koerper.pfad, /^(deck\/[12]|pad\/[12])\/trim$/);
  }
});

// --- fix round: every refusal of a named deck says what is true about THAT place, one sentence per case -----------------------------------------------
test('a named deck that is refused names the true cause: empty place, other kind of place, open, running, unknown, out of range', async (t) => {
  const plaetze = ['track', 'track', 'leer', 'strudel'].map((typ) => ({ typ }));
  const { S, rufe } = await studio(t, { decks: decksEins({ offen: true }), plaetze, posten: [A(), B()] });
  const text = async (deck) => { const r = await rufe({ set: 's', deck }); return { code: r.j.fehler, text: r.j.text }; };
  assert.deepEqual(await text(3), { code: 'deck_kein_track', text: 'place 3 is empty and has no track deck; weiter only loads a track deck' });
  assert.deepEqual(await text(4), { code: 'deck_kein_track', text: 'place 4 is a strudel place, not a track deck; weiter only loads a track deck' });
  assert.deepEqual(await text(1), { code: 'deck_nicht_frei', text: 'deck 1 is not free: its channel is open and it is running; weiter only loads a free closed deck' });
  assert.deepEqual(await text(2), { code: 'deck_nicht_frei', text: 'deck 2 is not free: its channel is open; weiter only loads a free closed deck' });
  assert.equal(S.zeilen.filter((z) => z.methode === 'POST').length, 0, 'nothing is written');
  // a deck that runs closed, and one whose channel state is unknown
  const l = (decks) => ({ decks, plaetze: null });
  assert.equal(freiesDeck(l([deckLage(1), deckLage(2, { status: 2 })]), 2).text, 'deck 2 is not free: it is running; weiter only loads a free closed deck');
  assert.equal(freiesDeck(l([deckLage(1), { deck: 2, status: 0 }]), 2).text,
    'deck 2 is not free: whether its channel is closed is not known; weiter only loads a free closed deck');
  // the places without a player (E to H and the loop player L, number 9) have no track deck
  for (const n of [5, 9]) assert.equal(freiesDeck(l([deckLage(1), deckLage(2)]), n).text, `place ${n} has no player and so no track deck; weiter only loads a track deck`);
  for (const n of [10, 0, 1.5]) {
    const f = freiesDeck(l([deckLage(1), deckLage(2)]), n);
    assert.equal(f.fehler, 'argument_ungueltig');
    assert.equal(f.text, `deck ${n}: there are only the places 1 to 9`);
  }
});

test('an unknown set answers set_unbekannt with a sentence, nothing is written', async (t) => {
  const { S, rufe } = await studio(t, { decks: decksEins(), posten: [A(), B()] });
  const r = await rufe({ set: 'gibt-es-nicht' });
  assert.equal(r.fehler, true);
  assert.equal(r.j.fehler, 'set_unbekannt');
  assert.equal(r.j.text, 'there is no set named gibt-es-nicht; name an existing set (tool sets lists them)');
  assert.equal(S.zeilen.filter((z) => z.methode === 'POST').length, 0);
});
