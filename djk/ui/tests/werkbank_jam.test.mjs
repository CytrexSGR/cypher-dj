// STUDIO jam, package C1: a track with a pattern source. jam_logic.js is tested pure; the field, the status line, the chip and the read-only grid run through
// bindeWerkbank against the DOM stand-in. The server routes (I-S) are answered with fixed JSON; nothing here talks to a server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

installiere();
const { bindeWerkbank } = await import('../public/werkbank/werkbank.js');
const { JAM_TEXT, jamQuelle, statusZeile, musterKoerper, kopfText, naechsterName, fehlerMeldung } = await import('../public/werkbank/jam_logic.js');
const { zustand } = await import('../public/werkbank/grid.js');

const post = (w, k) => fetch(w, { method: 'POST', body: JSON.stringify(k) });
const ruhe = async () => { for (let i = 0; i < 12; i++) await new Promise((ok) => setImmediate(ok)); };
const POSTS = (weg) => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === weg);
const GETS = (weg) => attrappe.anrufe.filter((a) => a.methode === 'GET' && a.url === weg);

const NOTEN = [{ id: 'n1', beat: 0, laenge: 0.5, ton: 60, vel: 100 }];
const clip = (extra = {}) => ({ id: 'c1', art: 'midi', name: 'Lead', start_beat: 0, laenge_beats: 64, loop_beats: 16, noten: [], ...extra });
const spur = (id, nr, c) => ({ id, nr, name: `T${nr}`, farbe: '#2fd6c3', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'lead', parameter: {} }, clips: c ? [c] : [] });
const projektMit = (spuren) => ({ name: 'M', rev: 1, werkbank: { schema: 1 }, tempo_bpm: 130, taktart: [4, 4], loop: { an: true, von_beat: 0, bis_beat: 64 }, spuren });
const LAGE = (spuren = [], extra = {}) => ({ modul: { slug: 'm1', name: 'M' }, tempo_bpm: 130, laenge_takte: 4, laeuft: true, take: 1, takt: 2, spuren, szenen: [], ...extra });
const lageSpur = (spur_id, extra = {}) => ({ spur_id, nr: 1, name: 'T1', instrument: 'bk:lead', quelle: 'strudel', ruht: false, noten_zahl: 4, loop_takte: 1, ...extra });

let wurzel, w, frageText, frageAntwort, lage, zeigeProduktionAnzahl;
const $w = (n) => wurzel.querySelector(`[data-w="${n}"]`);
const alle = (n) => wurzel.querySelectorAll(`[data-w="${n}"]`);
function aufbau(p, { antworten = {}, frage = true } = {}) {
  lage = LAGE();
  installiere({
    antworten: {
      'GET /proj/aktuell': { j: { slug: 'm1', projekt: p } }, 'GET /proj/liste': { j: [] }, 'GET /proj/werkbank/vorlagen': { j: { vorlagen: [] } },
      'GET /seq/geraet': { j: { art: 'bk', regler: [], klaenge: [] } }, 'GET /geraete/panel': { j: {} },
      'GET /proj/jam': () => ({ j: lage }),
      ...antworten,
    },
  });
  wurzel = document.createElement('section');
  frageText = [];
  frageAntwort = frage;
  zeigeProduktionAnzahl = 0;
  w = bindeWerkbank({ post, wurzel, zeigeProduktion: () => { zeigeProduktionAnzahl++; }, frage: (t) => { frageText.push(t); return typeof frageAntwort === 'function' ? frageAntwort(t) : frageAntwort; } });
}
const zeigen = async () => { w.zeige(); await ruhe(); };
const feld = () => $w('jam-text');
const chip = (id) => alle('spur').find((r) => r.dataset.spurId === id).querySelector('[data-w="spur-quelle"]');
const strg = (text) => { feld().value = text; feld().dispatch('keydown', { key: 'Enter', ctrlKey: true }); };

// imported before the first test: node ends a file whose registered tests are done while a later top-level import is still under way (seen under load)
const { takeZeile, zeitKurz } = await import('../public/werkbank/jam_logic.js');
const { zurueckTakt, zurueckAntwort } = await import('../public/werkbank/jam_logic.js');

// ----- pure -----
test('statusZeile: playing, pending, error and ignored parts', () => {
  const l = lageSpur('s1', { bezeichnung: 'kick', autor: 'andreas' });
  assert.deepEqual(statusZeile(l, null), { text: 'plays · kick · you', art: 'spielt' });
  assert.equal(statusZeile(lageSpur('s1', { bezeichnung: 'kick', autor: 'cypher' }), null).text, 'plays · kick · Cypher');
  assert.equal(statusZeile(lageSpur('s1'), null).text, 'plays');
  assert.deepEqual(statusZeile(l, { takt_ab: 5, sofort: false, ohne_ziel: [] }), { text: 'lands at bar 5', art: 'wartet' });
  assert.deepEqual(statusZeile(lageSpur('s1', { ausstehend: { art: 'muster', takt_ab: 6, autor: 'cypher' } }), null), { text: 'lands at bar 6', art: 'wartet' });
  assert.deepEqual(statusZeile(l, { fehler: 'muster_fehler', text: 'x is not defined' }), { text: 'x is not defined', art: 'fehler' });
  assert.equal(statusZeile(l, { takt_ab: null, sofort: true, ohne_ziel: ['room', 'delay'] }).text, 'plays · kick · you · ignored: room, delay');
  assert.equal(JAM_TEXT.ignoriert(['room', 'delay']), 'ignored: room, delay');
});

test('the status line names the reason', () => {
  const l = lageSpur('s1');
  const a = { takt_ab: null, sofort: true, ohne_ziel: ['room', 'cutoff'], ohne_ziel_gruende: { room: 'kein_send', cutoff: 'kein_filter' } };
  assert.equal(statusZeile(l, a).text, 'plays · ignored: room (no send to a hall return), cutoff (no filter knob)');
});

test('a field without reason as today', () => {
  const l = lageSpur('s1');
  const a = { takt_ab: null, sofort: true, ohne_ziel: ['room', 'orbit'], ohne_ziel_gruende: { room: 'kein_send' } };
  assert.equal(statusZeile(l, a).text, 'plays · ignored: room (no send to a hall return), orbit');
  assert.equal(statusZeile(l, { ...a, ohne_ziel_gruende: undefined }).text, 'plays · ignored: room, orbit');
});

test('jamQuelle: strudel iff muster without hand, hand iff notes otherwise, leer else', () => {
  assert.equal(jamQuelle(spur('a', 1, null)), 'leer');
  assert.equal(jamQuelle(spur('a', 1, clip())), 'leer');
  assert.equal(jamQuelle(spur('a', 1, clip({ noten: NOTEN }))), 'hand');
  assert.equal(jamQuelle(spur('a', 1, clip({ noten: NOTEN, muster: { code: 's("bd")', abdruck: 'x' } }))), 'strudel');
  assert.equal(jamQuelle(spur('a', 1, clip({ noten: NOTEN, muster: { code: 's("bd")', abdruck: 'x', hand: true } }))), 'hand');
  assert.equal(jamQuelle(spur('a', 1, clip({ muster: { code: 's("bd")', abdruck: 'x', hand: true } }))), 'leer');
});

test('musterKoerper carries ueberschreiben only when set', () => {
  assert.deepEqual(musterKoerper('s1', 'a', false), { spur_id: 's1', code: 'a' });
  assert.deepEqual(musterKoerper('s1', 'a', true), { spur_id: 's1', code: 'a', ueberschreiben: true });
});

test('the grid state of a STRUDEL track is "strudel", a hand track stays "muster"', () => {
  assert.equal(zustand(spur('a', 1, clip({ noten: NOTEN, muster: { code: 'c', abdruck: 'x' } }))), 'strudel');
  assert.equal(zustand(spur('a', 1, clip({ noten: NOTEN, muster: { code: 'c', abdruck: 'x', hand: true } }))), 'muster');
  assert.equal(zustand(spur('a', 1, clip({ noten: NOTEN }))), 'muster');
});

// ----- the region -----
test('the chip switches STEP to STRUDEL: the field shows and nothing is sent; Ctrl+Enter sends exactly one muster POST', async () => {
  aufbau(projektMit([spur('s1', 1, clip())]), { antworten: { 'POST /proj/jam/muster': { j: { takt_ab: null, sofort: true, periode_takte: 1, loop_takte: 1, naht: false, ohne_ziel: [] } } } });
  await zeigen();
  assert.ok($w('jam-feld').hidden, 'no field while the source is not STRUDEL');
  assert.equal(chip('s1').textContent, 'STEP');
  chip('s1').dispatch('click'); await ruhe();
  assert.ok(!$w('jam-feld').hidden);
  assert.equal(POSTS('/proj/jam/muster').length + POSTS('/proj/jam/quelle').length, 0, 'the switch alone sends nothing');
  strg('s("bd*4")'); await ruhe();
  assert.equal(POSTS('/proj/jam/muster').length, 1);
  assert.deepEqual(POSTS('/proj/jam/muster')[0].koerper, { spur_id: 's1', code: 's("bd*4")' });
});

test('STRUDEL to STEP: the chip sends quelle hand, the field then shows the text greyed and read-only', async () => {
  const p = projektMit([spur('s1', 1, clip({ noten: NOTEN, muster: { code: 's("bd*4")', abdruck: 'x' } }))]);
  aufbau(p, { antworten: { 'POST /proj/jam/quelle': { j: { ok: true } } } });
  await zeigen();
  assert.equal(chip('s1').textContent, 'STRUDEL');
  assert.ok(!$w('jam-feld').hidden);
  assert.equal(feld().value, 's("bd*4")');
  chip('s1').dispatch('click'); await ruhe();
  assert.equal(POSTS('/proj/jam/quelle').length, 1);
  assert.deepEqual(POSTS('/proj/jam/quelle')[0].koerper, { spur_id: 's1', quelle: 'hand' });
  const hand = projektMit([spur('s1', 1, clip({ noten: NOTEN, muster: { code: 's("bd*4")', abdruck: 'x', hand: true } }))]);
  hand.rev = 2;
  w.ctx.uebernimm('m1', hand); await ruhe();
  assert.equal(chip('s1').textContent, 'STEP');
  assert.ok(!$w('jam-feld').hidden);
  assert.equal(feld().value, 's("bd*4")');
  assert.ok($w('jam-feld').classList.contains('grau'));
  assert.ok(feld().hasAttribute('readonly'));
  strg('s("hh*8")'); await ruhe();
  assert.equal(POSTS('/proj/jam/muster').length, 0, 'a read-only field sends nothing');
});

test('hand work asks once: yes sends again with ueberschreiben, no sends nothing more', async () => {
  let n = 0;
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), {
    antworten: { 'POST /proj/jam/muster': (k) => (k.ueberschreiben ? { j: { takt_ab: 3, sofort: false, periode_takte: 1, loop_takte: 1, naht: false, ohne_ziel: [] } }
      : (n++, { code: 409, j: { fehler: 'handarbeit_vorhanden', text: 'notes made by hand' } })) },
  });
  await zeigen();
  chip('s1').dispatch('click'); await ruhe();
  strg('s("bd")'); await ruhe();
  assert.deepEqual(frageText, [JAM_TEXT.fragen]);
  assert.equal(POSTS('/proj/jam/muster').length, 2);
  assert.deepEqual(POSTS('/proj/jam/muster')[1].koerper, { spur_id: 's1', code: 's("bd")', ueberschreiben: true });
  // no
  attrappe.anrufe.length = 0; frageAntwort = false; frageText.length = 0;
  strg('s("hh")'); await ruhe();
  assert.equal(frageText.length, 1);
  assert.equal(POSTS('/proj/jam/muster').length, 1, 'only the first try, no second one');
});

test('an error keeps the text: the status line shows the evaluation text, the field keeps what was typed', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN, muster: { code: 's("bd")', abdruck: 'x' } }))]), {
    antworten: { 'POST /proj/jam/muster': { code: 400, j: { fehler: 'muster_fehler', text: 'foo is not defined' } } },
  });
  await zeigen();
  strg('foo(1)'); await ruhe();
  assert.equal($w('jam-status').textContent, 'foo is not defined');
  assert.ok($w('jam-status').classList.contains('fehler'));
  assert.equal(feld().value, 'foo(1)');
  w.ctx.uebernimm('m1', { ...projektMit([spur('s1', 1, clip({ noten: NOTEN, muster: { code: 's("bd")', abdruck: 'x' } }))]), rev: 2 }); await ruhe();
  assert.equal(feld().value, 'foo(1)', 'a project change does not overwrite the typed text');
});

test('pending and swapped: lands at bar 5, then the geschaltet event reads the lage once and the line says plays', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN, muster: { code: 's("bd")', abdruck: 'x' } }))]), {
    antworten: { 'POST /proj/jam/muster': { j: { takt_ab: 5, sofort: false, periode_takte: 1, loop_takte: 1, naht: false, ohne_ziel: [] } } },
  });
  await zeigen();
  lage = LAGE([lageSpur('s1', { bezeichnung: 'kick', autor: 'andreas', ausstehend: { art: 'muster', takt_ab: 5, autor: 'andreas' } })]);
  strg('s("bd*2")'); await ruhe();
  assert.equal($w('jam-status').textContent, 'lands at bar 5');
  lage = LAGE([lageSpur('s1', { bezeichnung: 'kick', autor: 'andreas' })]);
  attrappe.anrufe.length = 0;
  w.ereignis('jam', { art: 'geschaltet', spur_ids: ['s1'] }); await ruhe();
  assert.equal(GETS('/proj/jam').length, 1);
  assert.equal($w('jam-status').textContent, 'plays · kick · you');
  assert.ok($w('jam-status').classList.contains('spielt'));
  w.ereignis('jam', { art: 'takt', take: 1, takt: 3 }); await ruhe();
  assert.equal(GETS('/proj/jam').length, 1, 'a bar tick reads nothing');
});

test('the grid is read-only under STRUDEL: a click on a cell sends no request', async () => {
  const noten = [{ id: 'n1', beat: 0, laenge: 0.25, ton: 60, vel: 100 }];
  aufbau(projektMit([spur('s1', 1, clip({ noten, muster: { code: 's("bd")', abdruck: 'x' } }))]), { antworten: { 'POST /proj/aendern': { j: {} } } });
  await zeigen();
  assert.equal($w('r-text').textContent, 'The text plays this track. Switch to STEP to edit the notes.');
  const z = alle('zelle')[0];
  assert.ok(z);
  attrappe.anrufe.length = 0;
  z.dispatch('click'); z.dispatch('pointerdown', { button: 0 }); await ruhe();
  assert.equal(attrappe.anrufe.filter((a) => a.methode === 'POST').length, 0);
});

// ----- package C2: REST and the header -----
const ruheKnopf = (id) => alle('spur').find((r) => r.dataset.spurId === id).querySelector('[data-w="spur-ruhe"]');

test('kopfText: take and bar while a take runs, empty otherwise', () => {
  assert.equal(kopfText({ laeuft: true, take: 3, takt: 41 }), 'TAKE 3 \u00b7 BAR 41');
  assert.equal(kopfText({ laeuft: false, take: null, takt: null }), '');
  assert.equal(kopfText({ laeuft: true, take: null, takt: null }), '');
  assert.equal(kopfText(null), '');
});

test('REST sends one request and shows the pending bar', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/ruhe': { j: { takt_ab: 5, sofort: false } } } });
  await zeigen();
  const b = ruheKnopf('s1');
  assert.equal(b.textContent, 'REST');
  assert.equal(b.getAttribute('aria-pressed'), 'false');
  b.dispatch('click'); await ruhe();
  assert.equal(POSTS('/proj/jam/ruhe').length, 1);
  assert.deepEqual(POSTS('/proj/jam/ruhe')[0].koerper, { spur_id: 's1', ruht: true });
  assert.equal(ruheKnopf('s1').textContent, 'bar 5');
  assert.equal(ruheKnopf('s1').getAttribute('title'), 'rests from bar 5');
  assert.equal(POSTS('/proj/jam/muster').length + POSTS('/proj/jam/quelle').length, 0);
  w.ereignis('jam', { art: 'geschaltet', spur_ids: ['s1'] });
  w.ctx.uebernimm('m1', { ...projektMit([spur('s1', 1, clip({ noten: NOTEN, ruht: true }))]), rev: 2 }); await ruhe();
  assert.equal(ruheKnopf('s1').textContent, 'REST');
  assert.equal(ruheKnopf('s1').getAttribute('aria-pressed'), 'true', 'lit while the clip rests');
});

test('REST on a resting track lifts it', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN, ruht: true }))]), { antworten: { 'POST /proj/jam/ruhe': { j: { takt_ab: null, sofort: true } } } });
  await zeigen();
  assert.equal(ruheKnopf('s1').getAttribute('aria-pressed'), 'true');
  ruheKnopf('s1').dispatch('click'); await ruhe();
  assert.deepEqual(POSTS('/proj/jam/ruhe')[0].koerper, { spur_id: 's1', ruht: false });
});

test('a pending rest read from the lage shows the bar, and the mixer M is not touched', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]));
  await zeigen();
  lage = LAGE([lageSpur('s1', { ausstehend: { art: 'ruhe', takt_ab: 7, autor: 'cypher' } })]);
  w.ereignis('jam', { art: 'ausstehend', spur_ids: ['s1'], takt_ab: 7 }); await ruhe();
  assert.equal(ruheKnopf('s1').textContent, 'bar 7');
  assert.equal(ruheKnopf('s1').getAttribute('title'), 'rests from bar 7');
  const m = alle('spur')[0].querySelector('[data-w="spur-mute"]');
  assert.equal(m.getAttribute('aria-pressed'), 'false');
});

test('the header counts bars from the events', async () => {
  aufbau(projektMit([spur('s1', 1, clip())]));
  lage = LAGE([], { laeuft: false, take: null, takt: null });
  await zeigen();
  assert.equal($w('jam-kopf').textContent, '');
  w.ereignis('jam', { art: 'takt', take: 1, takt: 1 });
  w.ereignis('jam', { art: 'takt', take: 1, takt: 2 }); await ruhe();
  assert.equal($w('jam-kopf').textContent, 'TAKE 1 \u00b7 BAR 2');
  assert.equal(GETS('/proj/jam').length, 1, 'a bar tick reads nothing (the one read is the show)');
});

test('stopped: empty header', async () => {
  aufbau(projektMit([spur('s1', 1, clip())]));
  lage = LAGE([], { laeuft: false, take: null, takt: null });
  await zeigen();
  w.ereignis('jam', { art: 'takt', take: 2, takt: 9 }); await ruhe();
  assert.equal($w('jam-kopf').textContent, 'TAKE 2 \u00b7 BAR 9');
  w.ereignis('/zustand/arr', { status: 0, projekt_beat: 0 }); await ruhe();
  assert.equal($w('jam-kopf').textContent, '');
});

test('without a field the layout drops the jam row so a STEP track looks as before', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]));
  await zeigen();
  assert.ok($w('jam-feld').hidden);
  assert.ok(wurzel.classList.contains('ohne-jam'));
  chip('s1').dispatch('click'); await ruhe();
  assert.ok(!wurzel.classList.contains('ohne-jam'));
});

test('a pending rest names its direction when the lage carries ruht, else the clip is flipped', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN, ruht: true }))]));
  await zeigen();
  // the clip rests, another writer asked for REST again: the lage says so, no flip to "plays from"
  lage = LAGE([lageSpur('s1', { ausstehend: { art: 'ruhe', takt_ab: 6, autor: 'cypher', ruht: true } })]);
  w.ereignis('jam', { art: 'ausstehend', spur_ids: ['s1'], takt_ab: 6 }); await ruhe();
  assert.equal(ruheKnopf('s1').getAttribute('title'), 'rests from bar 6');
  lage = LAGE([lageSpur('s1', { ausstehend: { art: 'ruhe', takt_ab: 7, autor: 'cypher', ruht: false } })]);
  w.ereignis('jam', { art: 'ausstehend', spur_ids: ['s1'], takt_ab: 7 }); await ruhe();
  assert.equal(ruheKnopf('s1').getAttribute('title'), 'plays from bar 7');
  lage = LAGE([lageSpur('s1', { ausstehend: { art: 'ruhe', takt_ab: 8, autor: 'cypher' } })]);   // no ruht: the old guess
  w.ereignis('jam', { art: 'ausstehend', spur_ids: ['s1'], takt_ab: 8 }); await ruhe();
  assert.equal(ruheKnopf('s1').getAttribute('title'), 'plays from bar 8');
});

// ----- package C3: the scene row -----
const szeneLage = (szenen) => LAGE([], { szenen });
const szeneKnopf = (name) => alle('jam-szene').find((b) => b.dataset.name === name);
const plus = () => $w('jam-szene-neu');
const SZ = (name, extra = {}) => ({ id: `j${name.charCodeAt(0)}`, name, klingt: false, ...extra });

test('naechsterName: the first free letter A..P ignoring case, null at 16', () => {
  assert.equal(naechsterName([]), 'A');
  assert.equal(naechsterName([SZ('A'), SZ('B')]), 'C');
  assert.equal(naechsterName([SZ('b')]), 'A');
  assert.equal(naechsterName([SZ('A'), SZ('C')]), 'B');
  assert.equal(naechsterName([SZ('a'), SZ('Intro')]), 'B');
  const sechzehn = 'ABCDEFGHIJKLMNOP'.split('').map((c) => SZ(c));
  assert.equal(naechsterName(sechzehn), null);
});

test('+ saves A, then B', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/szene': { j: { ok: true } } } });
  await zeigen();
  assert.equal($w('jam-szenen').children.length > 0, true);
  lage = szeneLage([]);
  plus().dispatch('click'); await ruhe();
  assert.deepEqual(POSTS('/proj/jam/szene')[0].koerper, { aktion: 'sichern', name: 'A', nur_neu: true });
  lage = szeneLage([SZ('A')]);
  w.ereignis('jam', { art: 'geschaltet', spur_ids: [] }); await ruhe();
  assert.ok(szeneKnopf('A'));
  plus().dispatch('click'); await ruhe();
  assert.deepEqual(POSTS('/proj/jam/szene')[1].koerper, { aktion: 'sichern', name: 'B', nur_neu: true });
});

test('click launches: one POST starten, blinks with the answer bar, lit after geschaltet and the re-read', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/szene': { j: { takt_ab: 9, sofort: false, spuren: ['s1'] } } } });
  lage = szeneLage([SZ('A'), SZ('B', { klingt: true })]);
  await zeigen();
  lage = szeneLage([SZ('A'), SZ('B', { klingt: true })]);
  assert.ok(szeneKnopf('B').classList.contains('an'));
  assert.ok(!szeneKnopf('A').classList.contains('an'));
  szeneKnopf('A').dispatch('click', { detail: 1 }); await ruhe();
  assert.equal(POSTS('/proj/jam/szene').length, 1);
  assert.deepEqual(POSTS('/proj/jam/szene')[0].koerper, { aktion: 'starten', name: 'A' });
  assert.ok(szeneKnopf('A').classList.contains('wartet'));
  assert.ok(szeneKnopf('A').textContent.includes('bar 9'));
  lage = szeneLage([SZ('A', { klingt: true }), SZ('B')]);
  w.ereignis('jam', { art: 'geschaltet', spur_ids: ['s1'] }); await ruhe();
  assert.ok(szeneKnopf('A').classList.contains('an'));
  assert.ok(!szeneKnopf('A').classList.contains('wartet'));
  assert.ok(!szeneKnopf('A').textContent.includes('bar'));
  assert.ok(!szeneKnopf('B').classList.contains('an'));
});

test('a pending scene read from the lage blinks too', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]));
  lage = szeneLage([SZ('A', { ausstehend_takt: 12 })]);
  await zeigen();
  assert.ok(szeneKnopf('A').classList.contains('wartet'));
  assert.ok(szeneKnopf('A').textContent.includes('bar 12'));
});

test('a refused launch shows the error and does not blink', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/szene': { code: 400, j: { fehler: 'muster_fehler', text: 'boom', spur_id: 's1' } } } });
  lage = szeneLage([SZ('A')]);
  await zeigen();
  szeneKnopf('A').dispatch('click', { detail: 1 }); await ruhe();
  assert.ok(!szeneKnopf('A').classList.contains('wartet'));
  assert.ok($w('meldung').textContent.includes('boom'));
});

test('Shift-click overwrites: sichern with that name, no launch', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/szene': { j: { ok: true } } } });
  lage = szeneLage([SZ('A'), SZ('B')]);
  await zeigen();
  szeneKnopf('B').dispatch('click', { shiftKey: true, detail: 1 }); await ruhe();
  assert.equal(POSTS('/proj/jam/szene').length, 1);
  assert.deepEqual(POSTS('/proj/jam/szene')[0].koerper, { aktion: 'sichern', name: 'B' });
});

test('the second click of a double click does not launch again', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/szene': { j: { takt_ab: 5, sofort: false, spuren: [] } } } });
  lage = szeneLage([SZ('A')]);
  await zeigen();
  szeneKnopf('A').dispatch('click', { detail: 2 }); await ruhe();
  assert.equal(POSTS('/proj/jam/szene').length, 0);
});

const menue = (w2) => $w(w2);
test('the context menu has Rename and Delete; Delete asks first', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/szene': { j: { ok: true } } } });
  lage = szeneLage([SZ('A')]);
  await zeigen();
  frageAntwort = false;
  szeneKnopf('A').dispatch('contextmenu'); await ruhe();
  assert.equal(menue('jam-szene-umbenennen').textContent, 'Rename');
  assert.equal(menue('jam-szene-loeschen').textContent, 'Delete');
  menue('jam-szene-loeschen').dispatch('click'); await ruhe();
  assert.equal(frageText.length, 1);
  assert.equal(POSTS('/proj/jam/szene').length, 0);
  assert.ok(!menue('jam-szene-menue'), 'the menu closed');
  frageAntwort = true;
  szeneKnopf('A').dispatch('contextmenu'); await ruhe();
  menue('jam-szene-loeschen').dispatch('click'); await ruhe();
  assert.deepEqual(POSTS('/proj/jam/szene')[0].koerper, { aktion: 'loeschen', name: 'A' });
});

test('Rename: Enter sends umbenennen, Escape sends nothing, a re-read does not rebuild the row while the field is open', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/szene': { j: { ok: true } } } });
  lage = szeneLage([SZ('A')]);
  await zeigen();
  szeneKnopf('A').dispatch('dblclick'); await ruhe();
  assert.ok(!$w('jam-szene-name'), 'double click no longer renames');
  szeneKnopf('A').dispatch('contextmenu'); menue('jam-szene-umbenennen').dispatch('click'); await ruhe();
  const f = $w('jam-szene-name');
  assert.ok(f && f.value === 'A');
  lage = szeneLage([SZ('A'), SZ('B')]);
  w.ereignis('jam', { art: 'szenen' }); await ruhe();
  assert.ok($w('jam-szene-name') === f, 'the open field stays');
  f.value = 'Drop';
  f.dispatch('keydown', { key: 'Escape' }); await ruhe();
  assert.equal(POSTS('/proj/jam/szene').length, 0);
  assert.ok(!$w('jam-szene-name'));
  assert.ok(szeneKnopf('B'), 'the row caught up after the field closed');
  szeneKnopf('A').dispatch('contextmenu'); menue('jam-szene-umbenennen').dispatch('click'); await ruhe();
  $w('jam-szene-name').value = 'Drop';
  $w('jam-szene-name').dispatch('keydown', { key: 'Enter' }); await ruhe();
  assert.deepEqual(POSTS('/proj/jam/szene')[0].koerper, { aktion: 'umbenennen', name: 'A', neu: 'Drop' });
});

test('Rename in a real browser (a field has no property `parent`): Escape, click-away and Enter without a change bring the scene button back', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/szene': { j: { ok: true } } } });
  lage = szeneLage([SZ('A')]);
  await zeigen();
  const enden = [(f) => f.dispatch('keydown', { key: 'Escape' }), (f) => f.dispatch('blur'), (f) => f.dispatch('keydown', { key: 'Enter' })];
  for (const ende of enden) {
    szeneKnopf('A').dispatch('contextmenu'); menue('jam-szene-umbenennen').dispatch('click'); await ruhe();
    const f = $w('jam-szene-name'), reihe = f.parentElement;
    f.remove = () => reihe.entferne(f);
    Object.defineProperty(f, 'parent', { value: undefined, configurable: true });   // as in a browser element
    ende(f); await ruhe();
    assert.ok(!$w('jam-szene-name'), 'the field is gone');
    assert.ok(szeneKnopf('A'), 'the scene button is back');
  }
  assert.equal(POSTS('/proj/jam/szene').length, 0);
});

test('16 scenes: + is disabled and sends nothing', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/szene': { j: { ok: true } } } });
  lage = szeneLage('ABCDEFGHIJKLMNOP'.split('').map((c) => SZ(c)));
  await zeigen();
  assert.equal(alle('jam-szene').length, 16);
  assert.ok(plus().disabled);
  plus().dispatch('click'); await ruhe();
  assert.equal(POSTS('/proj/jam/szene').length, 0);
});

// ----- review round 1 -----
const MUSTER = (code) => ({ code, abdruck: 'x' });
const strudelSpur = (id, nr, code) => spur(id, nr, clip({ noten: NOTEN, muster: MUSTER(code) }));
const stand = (spuren, rev, slug = 'm1') => { w.ctx.uebernimm(slug, { ...projektMit(spuren), rev }); };
const tippe = (t) => { feld().value = t; feld().dispatch('input'); };

test('1 a draft survives a track switch there and back, also after an error', async () => {
  aufbau(projektMit([strudelSpur('s1', 1, 'A1'), strudelSpur('s2', 2, 'B1')]), { antworten: { 'POST /proj/jam/muster': { code: 400, j: { fehler: 'muster_fehler', text: 'bad' } } } });
  await zeigen();
  tippe('typed one');
  w.ctx.waehle('s2'); await ruhe();
  assert.equal(feld().value, 'B1');
  w.ctx.waehle('s1'); await ruhe();
  assert.equal(feld().value, 'typed one');
  strg('typed one'); await ruhe();   // error
  w.ctx.waehle('s2'); await ruhe(); w.ctx.waehle('s1'); await ruhe();
  assert.equal(feld().value, 'typed one');
});

test('1 a draft survives the chip click STRUDEL to STEP and back, and a project reload of the same module', async () => {
  aufbau(projektMit([strudelSpur('s1', 1, 'A1')]), { antworten: { 'POST /proj/jam/quelle': { j: { ok: true } } } });
  await zeigen();
  tippe('my draft');
  chip('s1').dispatch('click'); await ruhe();
  stand([spur('s1', 1, clip({ noten: NOTEN, muster: { ...MUSTER('A1'), hand: true } }))], 2); await ruhe();
  assert.equal(feld().value, 'A1', 'greyed: the project text');
  chip('s1').dispatch('click'); await ruhe();
  assert.equal(feld().value, 'my draft');
  stand([spur('s1', 1, clip({ noten: NOTEN, muster: { ...MUSTER('A1'), hand: true } }))], 3); await ruhe();
  assert.equal(feld().value, 'my draft', 'a reload does not take it');
});

test('1 drafts of a gone track and of another module are dropped', async () => {
  aufbau(projektMit([strudelSpur('s1', 1, 'A1'), strudelSpur('s2', 2, 'B1')]));
  await zeigen();
  tippe('d1'); w.ctx.waehle('s2'); await ruhe();
  stand([strudelSpur('s2', 2, 'B1')], 2); await ruhe();   // s1 is gone
  stand([strudelSpur('s1', 1, 'A1'), strudelSpur('s2', 2, 'B1')], 3); await ruhe();   // s1 is back with the same id
  w.ctx.waehle('s1'); await ruhe();
  assert.equal(feld().value, 'A1', 'the draft of the gone track is not resurrected');
  tippe('d2');
  stand([strudelSpur('s1', 1, 'A9')], 1, 'm2'); await ruhe();
  assert.equal(feld().value, 'A9', 'another module: no draft');
});

test('1 a 200 answer drops the draft', async () => {
  aufbau(projektMit([strudelSpur('s1', 1, 'A1')]), { antworten: { 'POST /proj/jam/muster': { j: { takt_ab: 4, sofort: false, periode_takte: 1, loop_takte: 1, naht: false, ohne_ziel: [] } } } });
  await zeigen();
  lage = LAGE([lageSpur('s1', { ausstehend: { art: 'muster', takt_ab: 4, autor: 'andreas' } })]);
  strg('sent'); await ruhe();
  assert.equal(feld().value, 'sent', 'the field shows what was sent while the project has not moved');
  assert.ok(!$w('jam-status').textContent.includes('not sent'));
  stand([strudelSpur('s1', 1, 'A1')], 2); await ruhe();
  assert.equal(feld().value, 'sent');
});

test('2 a second send while one is in flight, a key repeat, a double REST, a double launch and a double + send once', async () => {
  aufbau(projektMit([strudelSpur('s1', 1, 'A1')]), { antworten: {
    'POST /proj/jam/muster': { j: { takt_ab: 4, sofort: false, periode_takte: 1, loop_takte: 1, naht: false, ohne_ziel: [] } },
    'POST /proj/jam/ruhe': { j: { takt_ab: 5, sofort: false } }, 'POST /proj/jam/szene': { j: { takt_ab: 5, sofort: false, spuren: [] } } } });
  lage = szeneLage([SZ('A')]);
  await zeigen();
  feld().value = 'x'; feld().dispatch('keydown', { key: 'Enter', ctrlKey: true }); feld().dispatch('keydown', { key: 'Enter', ctrlKey: true }); await ruhe();
  assert.equal(POSTS('/proj/jam/muster').length, 1);
  feld().dispatch('keydown', { key: 'Enter', ctrlKey: true, repeat: true }); await ruhe();
  assert.equal(POSTS('/proj/jam/muster').length, 1, 'a held key sends nothing');
  ruheKnopf('s1').dispatch('click'); ruheKnopf('s1').dispatch('click'); await ruhe();
  assert.equal(POSTS('/proj/jam/ruhe').length, 1);
  szeneKnopf('A').dispatch('click', { detail: 1 }); szeneKnopf('A').dispatch('click', { detail: 1 }); await ruhe();
  assert.equal(POSTS('/proj/jam/szene').length, 1);
  attrappe.anrufe.length = 0;
  plus().dispatch('click'); plus().dispatch('click'); await ruhe();
  assert.equal(POSTS('/proj/jam/szene').length, 1);
});

test('3 without a draft the field follows the project text, also when another author wrote', async () => {
  aufbau(projektMit([strudelSpur('s1', 1, 'A1')]));
  await zeigen();
  stand([strudelSpur('s1', 1, 'from cypher')], 2); await ruhe();
  assert.equal(feld().value, 'from cypher');
});

test('3 with a draft the draft stays and the status line says so', async () => {
  aufbau(projektMit([strudelSpur('s1', 1, 'A1')]));
  await zeigen();
  tippe('mine');
  stand([strudelSpur('s1', 1, 'from cypher')], 2); await ruhe();
  assert.equal(feld().value, 'mine');
  assert.equal($w('jam-status').textContent, 'plays \u00b7 your edit is not sent');
});

test('4 a REST or chip error goes to the message line, not to the pattern status', async () => {
  aufbau(projektMit([strudelSpur('s1', 1, 'A1')]), { antworten: { 'POST /proj/jam/ruhe': { code: 409, j: { fehler: 'ki_gestoppt', text: 'Cypher is stopped' } }, 'POST /proj/jam/quelle': { code: 409, j: { fehler: 'live_laeuft', text: 'live runs' } } } });
  await zeigen();
  ruheKnopf('s1').dispatch('click'); await ruhe();
  assert.equal($w('meldung').textContent, 'Cypher is stopped');
  assert.ok($w('meldung').classList.contains('fehler'));
  assert.ok(!$w('jam-status').classList.contains('fehler'));
  chip('s1').dispatch('click'); await ruhe();
  assert.equal($w('meldung').textContent, 'live runs');
  assert.ok(!$w('jam-status').classList.contains('fehler'));
});

test('4 an old pattern error goes when the track gets a new text, whoever wrote it', async () => {
  aufbau(projektMit([strudelSpur('s1', 1, 'A1')]), { antworten: { 'POST /proj/jam/muster': { code: 400, j: { fehler: 'muster_fehler', text: 'bad' } } } });
  await zeigen();
  strg('oops'); await ruhe();
  assert.equal($w('jam-status').textContent, 'bad');
  stand([strudelSpur('s1', 1, 'A1')], 2); await ruhe();
  assert.equal($w('jam-status').textContent, 'bad', 'same text: the error stays');
  stand([strudelSpur('s1', 1, 'new from cypher')], 3); await ruhe();
  assert.ok(!$w('jam-status').textContent.includes('bad'));
});

test('5a a szenen event reads the lage again and the row follows', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]));
  lage = szeneLage([SZ('A')]);
  await zeigen();
  assert.equal(alle('jam-szene').length, 1);
  lage = szeneLage([SZ('A'), SZ('B')]);
  w.ereignis('jam', { art: 'szenen' }); await ruhe();
  assert.equal(alle('jam-szene').length, 2);
});

test('5b a project change reads the lage; the newest read wins', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]));
  lage = szeneLage([SZ('A')]);
  await zeigen();
  attrappe.anrufe.length = 0;
  stand([spur('s1', 1, clip({ noten: NOTEN }))], 2); await ruhe();
  assert.equal(GETS('/proj/jam').length, 1);
  // two reads in flight: the older answer arrives last and must not win
  const echt = globalThis.fetch, offene = [];
  globalThis.fetch = (url, opt) => (String(url) === '/proj/jam' ? new Promise((ok) => offene.push(ok)) : echt(url, opt));
  w.ereignis('jam', { art: 'szenen' }); w.ereignis('jam', { art: 'szenen' }); await ruhe();
  assert.equal(offene.length, 2);
  const antwort = (l) => ({ status: 200, ok: true, json: async () => l });
  offene[1](antwort(szeneLage([SZ('Neu')]))); await ruhe();
  offene[0](antwort(szeneLage([SZ('Alt')]))); await ruhe();
  globalThis.fetch = echt;
  assert.ok(szeneKnopf('Neu') && !szeneKnopf('Alt'));
});

test('5c + reads the lage first and saves under the first free name', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/szene': { j: { ok: true } } } });
  lage = szeneLage([]);
  await zeigen();
  lage = szeneLage([SZ('A')]);   // somebody else saved A; the page has not heard yet
  plus().dispatch('click'); await ruhe();
  assert.deepEqual(POSTS('/proj/jam/szene')[0].koerper, { aktion: 'sichern', name: 'B', nur_neu: true });
});

test('6 without a module the bar is hidden and + is disabled', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]));
  await zeigen();
  assert.ok(!$w('jam-leiste').hidden);
  assert.ok(!plus().disabled);
  w.ctx.uebernimm(null, null); await ruhe();
  assert.ok($w('jam-leiste').hidden);
  assert.ok(plus().disabled);
  assert.ok(wurzel.classList.contains('ohne-leiste'));
});

test('8 the REST button shows only the bar, the long text is the title', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]));
  await zeigen();
  lage = LAGE([lageSpur('s1', { ausstehend: { art: 'ruhe', takt_ab: 7, autor: 'cypher', ruht: true } })]);
  w.ereignis('jam', { art: 'ausstehend', spur_ids: ['s1'], takt_ab: 7 }); await ruhe();
  assert.equal(ruheKnopf('s1').textContent, 'bar 7');
  assert.equal(ruheKnopf('s1').getAttribute('title'), 'rests from bar 7');
});

test('9 the bar holds the header and the scenes, names are cut to 12 characters, the bar number sits in its own badge', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]));
  lage = szeneLage([SZ('A very long scene name', { ausstehend_takt: 4 })]);
  await zeigen();
  assert.ok($w('jam-leiste').contains($w('jam-kopf')) && $w('jam-leiste').contains($w('jam-szenen')));
  assert.ok(!$w('kopf').contains($w('jam-szenen')), 'not inside the top bar');
  const b = szeneKnopf('A very long scene name');
  assert.equal(b.querySelector('.w-szene-name').textContent, 'A very long\u2026'.slice(0, 11) + '\u2026');
  assert.ok(b.getAttribute('title').includes('A very long scene name'));
  assert.equal(b.querySelector('.w-szene-bar').textContent, 'bar 4');
});

test('minor: the status line tells a pending scene from a pending pattern', () => {
  assert.equal(statusZeile(lageSpur('s1', { ausstehend: { art: 'szene', takt_ab: 9, autor: 'cypher' } }), null).text, 'scene at bar 9');
  assert.equal(statusZeile(lageSpur('s1', { ausstehend: { art: 'muster', takt_ab: 9, autor: 'cypher' } }), null).text, 'lands at bar 9');
});

// ----- review round 2 -----
test('Rename opens its field in a real browser too: there querySelectorAll gives a NodeList, which has no find', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]));
  lage = szeneLage([SZ('A'), SZ('B')]);
  await zeigen();
  const reihe = szeneKnopf('A').parentElement ?? szeneKnopf('A').parent, alt = reihe.querySelectorAll.bind(reihe);
  reihe.querySelectorAll = (sel) => { const l = alt(sel); return { length: l.length, item: (i) => l[i] ?? null, forEach: (f) => l.forEach(f), [Symbol.iterator]: () => l[Symbol.iterator]() }; };
  szeneKnopf('B').dispatch('contextmenu'); menue('jam-szene-umbenennen').dispatch('click'); await ruhe();
  assert.equal($w('jam-szene-name')?.value, 'B');
  $w('jam-szene-name').dispatch('keydown', { key: 'Escape' }); await ruhe();
  delete reihe.querySelectorAll;
});

test('R2-1 Rename from a menu that was open while the row was rebuilt still works and the row keeps updating', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/szene': { j: { ok: true } } } });
  lage = szeneLage([SZ('A')]);
  await zeigen();
  szeneKnopf('A').dispatch('contextmenu'); await ruhe();
  lage = szeneLage([SZ('A'), SZ('B')]);
  w.ereignis('jam', { art: 'szenen' }); await ruhe();   // the row is rebuilt: the old button is detached, the menu closes
  assert.ok(!$w('jam-szene-menue'), 'a rebuilt row closes the menu');
  szeneKnopf('A').dispatch('contextmenu'); await ruhe();
  lage = szeneLage([SZ('B')]);   // A is deleted by somebody else while the menu is open
  w.ereignis('jam', { art: 'szenen' }); await ruhe();
  assert.ok(!$w('jam-szene-menue'));
  // a menu that survives (opened after the rebuild) finds its button by name
  szeneKnopf('B').dispatch('contextmenu'); await ruhe();
  $w('jam-szene-umbenennen').dispatch('click'); await ruhe();
  assert.ok($w('jam-szene-name'));
  $w('jam-szene-name').dispatch('keydown', { key: 'Escape' }); await ruhe();
  lage = szeneLage([SZ('B'), SZ('C')]);
  w.ereignis('jam', { art: 'szenen' }); await ruhe();
  assert.ok(szeneKnopf('C'), 'the row still follows after the field closed');
});

test('R2-1 a menu action for a scene that is gone closes the menu and does nothing', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/szene': { j: { ok: true } } } });
  lage = szeneLage([SZ('A')]);
  await zeigen();
  szeneKnopf('A').dispatch('contextmenu'); await ruhe();
  const umb = $w('jam-szene-umbenennen');
  lage = szeneLage([]);
  w.ereignis('jam', { art: 'szenen' }); await ruhe();
  umb.dispatch('click'); await ruhe();   // a stale item still clicked
  assert.ok(!$w('jam-szene-name'));
  assert.equal(POSTS('/proj/jam/szene').length, 0);
  lage = szeneLage([SZ('Z')]);
  w.ereignis('jam', { art: 'szenen' }); await ruhe();
  assert.ok(szeneKnopf('Z'));
});

test('R2-2 + sends nur_neu', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/szene': { j: { ok: true } } } });
  lage = szeneLage([]);
  await zeigen();
  plus().dispatch('click'); await ruhe();
  assert.deepEqual(POSTS('/proj/jam/szene')[0].koerper, { aktion: 'sichern', name: 'A', nur_neu: true });
});

test('R2-2 the retry after szene_vorhanden uses the fresh lage; a second refusal is reported', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/szene': () => {
    lage = szeneLage([SZ('A'), SZ('B')]);   // the lage moves on while the first request is answered
    return { code: 409, j: { fehler: 'szene_vorhanden', text: 'taken' } };
  } } });
  lage = szeneLage([]);
  await zeigen();
  plus().dispatch('click'); await ruhe();
  const namen = POSTS('/proj/jam/szene').map((a) => a.koerper.name);
  assert.deepEqual(namen, ['A', 'C'], 'once more with the next free name, then it gives up');
  assert.ok(POSTS('/proj/jam/szene').every((a) => a.koerper.nur_neu === true));
  assert.equal($w('meldung').textContent, 'taken');
});

test('R2-2 Shift-click overwrites without nur_neu', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/szene': { j: { ok: true } } } });
  lage = szeneLage([SZ('A')]);
  await zeigen();
  szeneKnopf('A').dispatch('click', { shiftKey: true, detail: 1 }); await ruhe();
  assert.deepEqual(POSTS('/proj/jam/szene')[0].koerper, { aktion: 'sichern', name: 'A' });
});

test('R2-2 an overtaken read hands the caller the newest lage', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/szene': { j: { ok: true } } } });
  lage = szeneLage([]);
  await zeigen();
  const echt = globalThis.fetch, offene = [];
  globalThis.fetch = (url, opt) => (String(url) === '/proj/jam' ? new Promise((ok) => offene.push(ok)) : echt(url, opt));
  plus().dispatch('click'); await ruhe();                  // read 1 (the + read) in flight
  w.ereignis('jam', { art: 'szenen' }); await ruhe();      // read 2 in flight, overtakes read 1
  const antwort = (l) => ({ status: 200, ok: true, json: async () => l });
  offene[1](antwort(szeneLage([SZ('A'), SZ('B')]))); await ruhe();
  offene[0](antwort(szeneLage([SZ('A')]))); await ruhe();   // the old answer arrives last
  globalThis.fetch = echt;
  assert.deepEqual(POSTS('/proj/jam/szene').map((a) => a.koerper.name), ['C'], 'names the first free letter of the newest lage');
});

const MUSTER2 = (code) => ({ code, abdruck: 'x' });
const sp2 = (id, nr, code) => spur(id, nr, clip({ noten: NOTEN, muster: MUSTER2(code) }));
const stand2 = (spuren, rev, slug = 'm1') => { w.ctx.uebernimm(slug, { ...projektMit(spuren), rev }); };
const MUSTER_OK = { 'POST /proj/jam/muster': { j: { takt_ab: 5, sofort: false, periode_takte: 1, loop_takte: 1, naht: false, ohne_ziel: [] } } };

test('R2-3 a sent text that is discarded comes back as a draft and the status says so', async () => {
  aufbau(projektMit([sp2('s1', 1, 'P')]), { antworten: MUSTER_OK });
  await zeigen();
  lage = LAGE([lageSpur('s1', { ausstehend: { art: 'muster', takt_ab: 5, autor: 'andreas' } })]);
  strg('X'); await ruhe();
  assert.equal(feld().value, 'X');
  assert.equal($w('jam-status').textContent, 'lands at bar 5');
  lage = LAGE([lageSpur('s1')]);
  w.ereignis('jam', { art: 'verworfen', spur_ids: ['s1'] }); await ruhe();
  assert.equal(feld().value, 'X', 'nothing is lost');
  assert.equal($w('jam-status').textContent, 'plays \u00b7 your edit is not sent');
});

test('R2-3 swapped: the field follows the project text again, also P to X to P with the track not selected', async () => {
  aufbau(projektMit([sp2('s1', 1, 'P'), sp2('s2', 2, 'Q')]), { antworten: MUSTER_OK });
  await zeigen();
  lage = LAGE([lageSpur('s1', { ausstehend: { art: 'muster', takt_ab: 5, autor: 'andreas' } })]);
  strg('X'); await ruhe();
  w.ctx.waehle('s2'); await ruhe();
  lage = LAGE([lageSpur('s1')]);
  w.ereignis('jam', { art: 'geschaltet', spur_ids: ['s1'] }); await ruhe();
  stand2([sp2('s1', 1, 'X'), sp2('s2', 2, 'Q')], 2); await ruhe();
  stand2([sp2('s1', 1, 'P'), sp2('s2', 2, 'Q')], 3); await ruhe();   // somebody put P back
  w.ctx.waehle('s1'); await ruhe();
  assert.equal(feld().value, 'P');
  assert.equal($w('jam-status').textContent, 'plays');
});

test('R2-3 a lage without a pending pattern drops the sent text', async () => {
  aufbau(projektMit([sp2('s1', 1, 'P')]), { antworten: MUSTER_OK });
  await zeigen();
  lage = LAGE([lageSpur('s1', { ausstehend: { art: 'muster', takt_ab: 5, autor: 'andreas' } })]);
  strg('X'); await ruhe();
  assert.equal(feld().value, 'X');
  lage = LAGE([lageSpur('s1')]);
  w.ereignis('jam', { art: 'ausstehend', spur_ids: ['s1'] }); await ruhe();
  assert.equal(feld().value, 'P');
});

test('R2-4 typing the project text back after a send is not replaced while the field has the focus', async () => {
  aufbau(projektMit([sp2('s1', 1, 'P')]), { antworten: MUSTER_OK });
  await zeigen();
  lage = LAGE([lageSpur('s1', { ausstehend: { art: 'muster', takt_ab: 5, autor: 'andreas' } })]);
  strg('X'); await ruhe();
  feld().focus();
  feld().value = 'P'; feld().dispatch('input');
  w.ereignis('jam', { art: 'ausstehend', spur_ids: ['s1'] }); await ruhe();
  assert.equal(feld().value, 'P');
  stand2([sp2('s1', 1, 'P')], 2); await ruhe();
  assert.equal(feld().value, 'P');
});

test('R2 the scene title and the header width', async () => {
  assert.equal(JAM_TEXT.szeneTitel, 'Click launches at the next bar; right click: rename, delete; shift click: overwrite');
});

// ----- review round: the place of an error, a launch that is in flight or one that waits while other tracks swap -----
test('R3 fehlerMeldung: the reason first, the place after; without a place the general text', () => {
  assert.equal(fehlerMeldung({ fehler: 'muster_fehler', text: 'the Strudel pattern does not run', detail: 'Line 1: Unexpected token' }), 'does not run: Line 1: Unexpected token');
  assert.equal(fehlerMeldung({ fehler: 'muster_fehler', text: 'the Strudel pattern does not run' }), 'the Strudel pattern does not run');
  assert.equal(fehlerMeldung({ fehler: 'szene_unbekannt', text: 'no such scene', detail: 'break' }), 'no such scene: break');
  assert.equal(fehlerMeldung({ fehler: 'x', text: 'general', detail: '' }), 'general');
  assert.deepEqual(statusZeile(lageSpur('s1'), { fehler: 'muster_fehler', text: 'general', detail: 'Line 2: boom' }), { text: 'does not run: Line 2: boom', art: 'fehler' });
});

test('R3 a refused pattern shows the place in the status line, a refused scene or REST shows it in the message', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN, muster: { code: 's("bd")', abdruck: 'x' } }))]), {
    antworten: { 'POST /proj/jam/muster': { code: 400, j: { fehler: 'muster_fehler', text: 'the Strudel pattern does not run; the message names the line', detail: 'Line 1: Unexpected token' } },
      'POST /proj/jam/szene': { code: 400, j: { fehler: 'muster_fehler', text: 'the Strudel pattern does not run', detail: 'Line 3: boom', spur_id: 's1' } } },
  });
  lage = szeneLage([SZ('A')]);
  await zeigen();
  strg('foo(('); await ruhe();
  assert.equal($w('jam-status').textContent, 'does not run: Line 1: Unexpected token');
  szeneKnopf('A').dispatch('click', { detail: 1 }); await ruhe();
  assert.equal($w('meldung').textContent, 'does not run: Line 3: boom');
  assert.ok($w('meldung').classList.contains('fehler'));
});

test('R3 a launch blinks at once while the answer is on its way, and stops when it is refused', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/szene': { code: 400, j: { fehler: 'szene_unbekannt', text: 'gone' } } } });
  lage = szeneLage([SZ('A'), SZ('B')]);
  await zeigen();
  const echt = globalThis.fetch;
  let frei; const tor = new Promise((ok) => { frei = ok; });
  globalThis.fetch = (u, o) => (o?.method === 'POST' && u === '/proj/jam/szene' ? tor.then(() => echt(u, o)) : echt(u, o));
  szeneKnopf('A').dispatch('click', { detail: 1 }); await ruhe();
  assert.ok(szeneKnopf('A').classList.contains('wartet'), 'blinks before the answer');
  assert.ok(!szeneKnopf('B').classList.contains('wartet'));
  frei(); await ruhe();
  globalThis.fetch = echt;
  assert.ok(!szeneKnopf('A').classList.contains('wartet'), 'a refusal ends it');
});

test('R3 a waiting scene keeps its bar when other tracks swap, and ends with its own tracks', async () => {
  aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN })), spur('s2', 2, clip({ noten: NOTEN }))]), { antworten: { 'POST /proj/jam/szene': { j: { takt_ab: 9, sofort: false, spuren: ['s1'] } } } });
  lage = szeneLage([SZ('A')]);   // the server read does not (yet) carry the bar: the page's own answer does
  await zeigen();
  szeneKnopf('A').dispatch('click', { detail: 1 }); await ruhe();
  assert.ok(szeneKnopf('A').textContent.includes('bar 9'));
  w.ereignis('jam', { art: 'geschaltet', spur_ids: ['s2'], takt_ab: 7 }); await ruhe();
  assert.ok(szeneKnopf('A').classList.contains('wartet'), 'a swap of another track does not end the wait');
  assert.ok(szeneKnopf('A').textContent.includes('bar 9'));
  lage = szeneLage([SZ('A', { klingt: true })]);
  w.ereignis('jam', { art: 'geschaltet', spur_ids: ['s1'], takt_ab: 9 }); await ruhe();
  assert.ok(!szeneKnopf('A').classList.contains('wartet'));
  assert.ok(szeneKnopf('A').classList.contains('an'));
});

// ----- stage 2, E5: TO PRODUCTION and the list of takes -----
const TAKES = [
  { take: 1, zeit: new Date(2026, 10, 27, 9, 5).toISOString(), takte: 1, wer: ['andreas'], laeuft: false },
  { take: 2, zeit: new Date(2026, 10, 28, 14, 30).toISOString(), takte: 24, wer: ['andreas', 'cypher'], laeuft: false },
  { take: 3, zeit: new Date(2026, 10, 28, 15, 0).toISOString(), takte: 6, wer: ['cypher'], laeuft: true },
];
const knopf = () => $w('jam-produktion');
const pop = () => $w('jam-produktion-liste');
const zeilen = () => alle('jam-produktion-zeile');
const bauAufbau = (extra = {}, takes = TAKES) => aufbau(projektMit([spur('s1', 1, clip({ noten: NOTEN }))]), {
  antworten: { 'GET /proj/jam/takes': () => ({ j: { takes } }), 'POST /proj/jam/produktion': { j: { slug: 'm1-take-2', name: 'M take 2', takte: 24 } }, ...extra },
});
let docL;
const docHaken = () => { docL = {}; document.addEventListener = (a, f) => { (docL[a] ??= []).push(f); }; };
const doc = (a, ev) => { for (const f of docL[a] ?? []) f({ target: wurzel, key: '', ...ev }); };

test('takeZeile and zeitKurz: number, bars, date, who; the running take says so', () => {
  assert.equal(zeitKurz(new Date(2026, 10, 28, 14, 5).toISOString()), 'Nov 28, 14:05');
  assert.equal(zeitKurz(''), '');
  assert.equal(takeZeile(TAKES[0]), 'TAKE 1 · 1 bar · Nov 27, 09:05 · you');
  assert.equal(takeZeile(TAKES[1]), 'TAKE 2 · 24 bars · Nov 28, 14:30 · you + Cypher');
  assert.equal(takeZeile(TAKES[2]), 'TAKE 3 · 6 bars · Nov 28, 15:00 · Cypher · running');
});

test('E5 the button sits in the bar, right of the scenes, labelled TO PRODUCTION, hidden with the bar', async () => {
  bauAufbau();
  await zeigen();
  assert.ok($w('jam-leiste').contains(knopf()));
  assert.equal(knopf().textContent, 'TO PRODUCTION');
  assert.ok($w('jam-leiste').children.indexOf(knopf()) > $w('jam-leiste').children.indexOf($w('jam-szenen')));
  assert.equal(pop(), null, 'no list before the click');
  w.ctx.uebernimm(null, null); await ruhe();
  assert.ok($w('jam-leiste').hidden, 'no module: the bar and with it the button are hidden');
});

test('E5 stopped: a click reads the takes fresh; newest on top, the last one preselected, running marked', async () => {
  bauAufbau();
  await zeigen();
  knopf().dispatch('click'); await ruhe();
  assert.equal(GETS('/proj/jam/takes').length, 1);
  assert.deepEqual(zeilen().map((z) => z.textContent), TAKES.slice().reverse().map(takeZeile));
  assert.ok(zeilen()[0].textContent.includes('running'));
  assert.ok(zeilen()[0].classList.contains('vor'), 'the last take is preselected');
  assert.ok(!zeilen()[1].classList.contains('vor'));
  assert.equal(alle('jam-produktion-szenen').length, 0, 'no scenes: no scene row');
  knopf().dispatch('click'); await ruhe();   // closes
  assert.equal(pop(), null);
  knopf().dispatch('click'); await ruhe();
  assert.equal(GETS('/proj/jam/takes').length, 2, 'every opening reads again');
});

test('E5 a click on a take row sends {take}, shows building and then the ready line with OPEN and STAY', async (t) => {
  let frei; const warte = new Promise((ok) => { frei = ok; });
  bauAufbau();
  const echt = globalThis.fetch;   // the stand-in answers at once: hold only this one request
  let gesendet = 0;
  globalThis.fetch = async (u, o) => { if (u === '/proj/jam/produktion') { gesendet++; await warte; } return echt(u, o); };
  t.after(() => { globalThis.fetch = echt; });
  await zeigen();
  knopf().dispatch('click'); await ruhe();
  zeilen()[1].dispatch('click'); await ruhe();
  zeilen()[1].dispatch('click'); await ruhe();   // a second click meanwhile is not sent
  assert.equal(gesendet, 1);
  assert.ok(pop().textContent.includes('building…'));
  frei(); await ruhe();
  assert.equal(POSTS('/proj/jam/produktion').length, 1);
  assert.deepEqual(POSTS('/proj/jam/produktion')[0].koerper, { take: 2 });
  assert.ok(pop().textContent.includes('Draft "M take 2" is ready'));
  assert.equal(zeilen().length, 0);
  assert.ok($w('jam-produktion-oeffnen') && $w('jam-produktion-bleiben'));
  assert.equal($w('jam-produktion-oeffnen').textContent, 'OPEN');
  assert.equal($w('jam-produktion-bleiben').textContent, 'STAY');
  assert.equal(POSTS('/proj/oeffnen').length, 0, 'the page never opens the draft by itself');
});

test('E5 From scenes: offered only with scenes, sends the names in order', async () => {
  bauAufbau();
  lage = szeneLage([SZ('A'), SZ('Drop'), SZ('C')]);
  await zeigen();
  knopf().dispatch('click'); await ruhe();
  const s = alle('jam-produktion-szenen');
  assert.equal(s.length, 1);
  assert.equal(s[0].textContent, 'From scenes');
  s[0].dispatch('click'); await ruhe();
  assert.deepEqual(POSTS('/proj/jam/produktion')[0].koerper, { szenen: ['A', 'Drop', 'C'] });
});

test('E5 no take in the log: the list says so and still offers the scenes', async () => {
  bauAufbau({}, []);
  lage = szeneLage([SZ('A')]);
  await zeigen();
  knopf().dispatch('click'); await ruhe();
  assert.equal(zeilen().length, 0);
  assert.equal(alle('jam-produktion-szenen').length, 1);
  assert.ok(pop().textContent.includes('No takes yet'));
});

test('E5 a refusal shows the server text and the list stays', async () => {
  bauAufbau({ 'POST /proj/jam/produktion': { code: 400, j: { fehler: 'muster_fehler', text: 'a pattern does not run', detail: 'x is not defined' } } });
  await zeigen();
  knopf().dispatch('click'); await ruhe();
  zeilen()[0].dispatch('click'); await ruhe();
  assert.equal(zeilen().length, 3, 'back to the list');
  assert.ok(!pop().textContent.includes('building'));
  assert.equal($w('meldung').textContent, 'does not run: x is not defined');
  assert.ok($w('meldung').classList.contains('fehler'));
});

test('E5 OPEN goes through the confirmation: no sends nothing more, yes opens and closes the list', async () => {
  const antw = { 'POST /proj/oeffnen': (k) => (k.bestaetigt ? { j: { slug: 'm1-take-2', projekt: projektMit([spur('s1', 1, clip())]) } } : { code: 409, j: { fehler: 'live_laeuft', text: 'Live is running' } }) };
  bauAufbau(antw);
  await zeigen();
  knopf().dispatch('click'); await ruhe();
  zeilen()[1].dispatch('click'); await ruhe();
  frageAntwort = false;
  $w('jam-produktion-oeffnen').dispatch('click'); await ruhe();
  assert.equal(frageText.length, 1);
  assert.ok(POSTS('/proj/oeffnen').every((p) => !p.koerper.bestaetigt), 'no: nothing confirmed was sent');
  assert.ok(pop(), 'declined: the ready line stays');
  frageAntwort = true;
  $w('jam-produktion-oeffnen').dispatch('click'); await ruhe();
  assert.equal(POSTS('/proj/oeffnen').at(-1).koerper.slug, 'm1-take-2');
  assert.equal(pop(), null, 'opened: the list closes');
});

test('E5 OPEN switches to the PRODUCTION view once, only when the project really opened', async () => {
  const antw = { 'POST /proj/oeffnen': (k) => (k.bestaetigt ? { j: { slug: 'm1-take-2', projekt: projektMit([spur('s1', 1, clip())]) } } : { code: 409, j: { fehler: 'live_laeuft', text: 'Live is running' } }) };
  bauAufbau(antw);
  await zeigen();
  knopf().dispatch('click'); await ruhe();
  zeilen()[1].dispatch('click'); await ruhe();
  frageAntwort = false;
  $w('jam-produktion-oeffnen').dispatch('click'); await ruhe();
  assert.equal(zeigeProduktionAnzahl, 0, 'declined: the view stays');
  frageAntwort = true;
  $w('jam-produktion-oeffnen').dispatch('click'); await ruhe();
  assert.equal(zeigeProduktionAnzahl, 1, 'opened: switched once');
  assert.equal(pop(), null);
});

test('E5 STAY closes the list and sends nothing', async () => {
  bauAufbau();
  await zeigen();
  knopf().dispatch('click'); await ruhe();
  zeilen()[0].dispatch('click'); await ruhe();
  const vorher = attrappe.anrufe.length;
  $w('jam-produktion-bleiben').dispatch('click'); await ruhe();
  assert.equal(pop(), null);
  assert.equal(attrappe.anrufe.length, vorher);
});

test('E5 Escape and a click beside the list close it; a click inside does not; a bar tick does not rebuild it', async () => {
  docHaken();
  bauAufbau();
  await zeigen();
  knopf().dispatch('click'); await ruhe();
  const eins = pop();
  w.ereignis('jam', { art: 'takt', take: 3, takt: 9 }); w.ereignis('jam', { art: 'szenen' }); await ruhe();
  assert.ok(pop() === eins, 'the same list element after ticks and a scene event');
  assert.equal(zeilen().length, 3);
  doc('pointerdown', { target: zeilen()[0] }); await ruhe();
  assert.ok(pop() === eins, 'a click inside keeps it');
  doc('pointerdown', { target: wurzel }); await ruhe();
  assert.equal(pop(), null, 'a click beside closes');
  knopf().dispatch('click'); await ruhe();
  doc('keydown', { key: 'Escape' }); await ruhe();
  assert.equal(pop(), null, 'Escape closes');
});

// ----- BACK: the bar field under the take list (POST /proj/jam/zurueck) -----

test('zurueckTakt: a whole bar number from 1, nothing else; zurueckAntwort says where it goes back to and when it lands', () => {
  assert.deepEqual(['3', ' 12 ', '0', '', 'x', '2.5', '-1', null].map(zurueckTakt), [3, 12, null, null, null, null, null, null]);
  assert.equal(zurueckAntwort({ takt: 5, take: 2, takt_ab: 9 }), 'Back to bar 5 of take 2: lands at bar 9');
  assert.equal(zurueckAntwort({ takt: 5, take: 2, sofort: true, takt_ab: 7 }), 'Back to bar 5 of take 2: plays now');
  assert.equal(zurueckAntwort({ takt: 5, take: 2, takt_ab: null, hinweis: 'nothing differs from what plays now' }), 'Back to bar 5 of take 2: nothing differs from what plays now');
});

test('BACK sits under the take list only when takes exist; a bar and the key send {takt}, the answer is told and the list closes', async () => {
  bauAufbau({ 'POST /proj/jam/zurueck': { j: { ok: true, takt: 5, take: 3, takt_ab: 9, spuren: ['s1'] } } });
  await zeigen();
  knopf().dispatch('click'); await ruhe();
  const feld = $w('jam-zurueck-takt');
  assert.ok(feld && $w('jam-zurueck-los').textContent === 'BACK');
  feld.value = '5';
  $w('jam-zurueck-los').dispatch('click'); await ruhe();
  assert.deepEqual(POSTS('/proj/jam/zurueck').map((a) => a.koerper), [{ takt: 5 }]);
  assert.equal(pop(), null, 'the list closes after the launch');
  bauAufbau({}, []);
  await zeigen();
  knopf().dispatch('click'); await ruhe();
  assert.equal($w('jam-zurueck-takt'), null, 'no takes: no BACK row');
});

test('BACK with an empty or wrong bar sends nothing; a refusal of the server is shown and the list stays', async () => {
  bauAufbau({ 'POST /proj/jam/zurueck': { code: 400, j: { fehler: 'takt_ungueltig', text: 'bar out of the take' } } });
  await zeigen();
  knopf().dispatch('click'); await ruhe();
  $w('jam-zurueck-los').dispatch('click'); await ruhe();
  assert.equal(POSTS('/proj/jam/zurueck').length, 0);
  $w('jam-zurueck-takt').value = '99';
  $w('jam-zurueck-los').dispatch('click'); await ruhe();
  assert.equal(POSTS('/proj/jam/zurueck').length, 1);
  assert.ok(pop(), 'a refusal leaves the list open');
});
