// The SNAP popover (public/snap/snap_view.js) against a DOM stand-in and a fake studio: the list, save, replace, delete, preview and load of the
// two tabs, the question before a load while something plays, the refusals in plain words, and how the window opens and closes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

installiere({});
const { bindeSnap } = await import('../public/snap/snap_view.js');
const fertig = () => new Promise((ok) => setImmediate(ok));

const SZENE = {
  v: 1, geschrieben: null, takt: 12, bpm: 126, muster: { 1: 's("bd*4")', 2: 'silence' }, regler: { 'deck/1/fader': -3 }, graphen: { 'erz/2': 'saw' }, fx: [], fx_zuweisung: [], klang: {}, spuren: [],
};
const LISTE = { ok: true, szenen: [
  { name: '_vor_laden', geschrieben: null, takt: 9, automatisch: true },
  { name: 'warm', geschrieben: null, takt: 12, automatisch: false },
  { name: 'peak', geschrieben: null, takt: 30, automatisch: false },
] };

/** A fake studio: `antworten` maps "METHOD /path" (or "POST /szene liste") to an answer or a function of the body. Every call is recorded. */
function studio({ antworten = {}, lage = {}, muster = {} } = {}) {
  const anrufe = [];
  const ruf = async (methode, pfad, body) => {
    anrufe.push({ methode, pfad, body });
    const schluessel = body?.aktion ? `${methode} ${pfad} ${body.aktion}` : `${methode} ${pfad}`;
    if (pfad.startsWith('/strudel?strom=')) return { code: 200, j: { text: muster[Number(pfad.split('=')[1])] ?? '' } };
    if (pfad === '/graphen') return { code: 200, j: { geladen: lage.graphen ?? {} } };
    if (pfad === '/loopdeck/stand') return { code: 200, j: lage.loopdeck ?? { player: null } };
    if (pfad === '/maschine/stand') return lage.maschinenKaputt ? { code: 500, j: {} } : { code: 200, j: lage.maschinen ?? {} };
    const a = antworten[schluessel] ?? antworten[`${methode} ${pfad}`];
    if (a === undefined) throw new Error(`no fake answer for ${schluessel}`);
    return typeof a === 'function' ? a(body) : a;
  };
  const knopf = document.createElement('button'), fenster = document.createElement('div'), huelle = document.createElement('div');
  fenster.hidden = true; huelle.append(knopf, fenster); document.body.append(huelle);
  const ds = {};
  const doc = { addEventListener: (a, f) => { (ds[a] ??= []).push(f); }, removeEventListener: (a, f) => { ds[a] = (ds[a] ?? []).filter((x) => x !== f); }, ausloesen: (a, ev) => (ds[a] ?? []).forEach((f) => f(ev)) };
  const lageFn = () => ({ regler: lage.regler ?? {}, decks: lage.decks ?? {}, bpm: lage.bpm ?? 128, liveOffen: lage.liveOffen ?? true, seq: lage.seq ?? {} });
  const s = bindeSnap({ knopf, fenster, ruf, lage: lageFn, doc });
  const nenne = (k) => anrufe.filter((a) => a.body?.aktion === k).map((a) => `${a.pfad} ${a.body.aktion}${a.body.name ? ` ${a.body.name}` : ''}`);
  const zeilen = () => fenster.querySelectorAll('.snap-zeile');
  const knopfIn = (zeile, aktion) => zeile.querySelector(`[data-aktion="${aktion}"]`);
  const zeile = (name) => zeilen().find((z) => z.dataset.name === name);
  const meldung = () => fenster.querySelector('.snap-meldung')?.textContent ?? '';
  const detail = () => fenster.querySelector('.snap-detail');
  const oeffnen = async () => { knopf.click(); await fertig(); };
  return { knopf, fenster, doc, anrufe, nenne, zeilen, knopfIn, zeile, meldung, detail, oeffnen, s };
}

const SZENEN = { 'POST /szene liste': { code: 200, j: LISTE } };

test('the key opens the window and lists the snapshots: yours first, the automatic ones last with a plain label, no REPLACE or DELETE on those', async () => {
  const t = studio({ antworten: SZENEN });
  assert.equal(t.fenster.hidden, true);
  await t.oeffnen();
  assert.equal(t.fenster.hidden, false);
  assert.equal(t.knopf.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(t.zeilen().map((z) => z.dataset.name), ['peak', 'warm', '_vor_laden']);
  assert.match(t.zeile('_vor_laden').textContent, /before the last load/);
  assert.equal(t.knopfIn(t.zeile('_vor_laden'), 'ersetzen'), null);
  assert.equal(t.knopfIn(t.zeile('_vor_laden'), 'loeschen'), null);
  assert.ok(t.knopfIn(t.zeile('_vor_laden'), 'laden'));
  assert.ok(t.knopfIn(t.zeile('warm'), 'ersetzen') && t.knopfIn(t.zeile('warm'), 'loeschen') && t.knopfIn(t.zeile('warm'), 'zeige'));
  assert.match(t.zeile('warm').textContent, /bar 12/);
});

test('the key toggles: a second click closes the window', async () => {
  const t = studio({ antworten: SZENEN });
  await t.oeffnen();
  await t.oeffnen();
  assert.equal(t.fenster.hidden, true);
  assert.equal(t.knopf.getAttribute('aria-expanded'), 'false');
});

test('without an open live set the snapshot tab says so in words, the save key is off, and the SETUPS tab still lists', async () => {
  const t = studio({ antworten: {
    'POST /szene liste': { code: 409, j: { fehler: 'kein_liveprojekt' } },
    'POST /aufbau liste': { code: 200, j: { ok: true, aufbauten: [{ name: 'club', geschrieben: null, bpm: 126 }] } },
  } });
  await t.oeffnen();
  assert.match(t.meldung(), /Open the live set first/);
  assert.equal(t.zeilen().length, 0);
  assert.equal(t.fenster.querySelector('[data-aktion="sichern"]').disabled, true);
  t.fenster.querySelector('[data-snap-reiter="aufbau"]').click(); await fertig();
  assert.deepEqual(t.zeilen().map((z) => z.dataset.name), ['club']);
  assert.equal(t.fenster.querySelector('[data-aktion="sichern"]').disabled, false);
});

test('save: the name is normalised, POST sichern goes out, the answer is told in one line and the list is read again', async () => {
  let liste = 0;
  const t = studio({ antworten: {
    'POST /szene liste': () => { liste++; return { code: 200, j: LISTE }; },
    'POST /szene sichern': { code: 200, j: { ok: true, name: 'warm-up', takt: 14, muster: [1], regler: 40, graphen: [], klang: [], spuren: [] } },
  } });
  await t.oeffnen();
  t.fenster.querySelector('.snap-name').value = '  Warm Up ';
  t.fenster.querySelector('[data-aktion="sichern"]').click(); await fertig();
  const g = t.anrufe.find((a) => a.body?.aktion === 'sichern');
  assert.deepEqual(g.body, { aktion: 'sichern', name: 'warm-up' });
  assert.equal(g.pfad, '/szene');
  assert.equal(t.meldung(), 'Saved "warm-up" at bar 14: 1 stream, 40 controls');
  assert.equal(liste, 2, 'the list is read again');
  assert.equal(t.fenster.querySelector('.snap-name').value, '', 'the field is empty for the next one');
});

test('save with a name the rule refuses sends nothing and says why', async () => {
  const t = studio({ antworten: SZENEN });
  await t.oeffnen();
  t.fenster.querySelector('.snap-name').value = '_vor_laden';
  t.fenster.querySelector('[data-aktion="sichern"]').click(); await fertig();
  assert.equal(t.nenne('sichern').length, 0);
  assert.match(t.meldung(), /automatic/);
});

test('save over a name that exists asks first, then replaces; CANCEL leaves it', async () => {
  const t = studio({ antworten: { ...SZENEN, 'POST /szene ersetzen': { code: 200, j: { ok: true, name: 'warm', takt: 20, muster: [1, 2], regler: 5, graphen: [], klang: [], spuren: [] } } } });
  await t.oeffnen();
  t.fenster.querySelector('.snap-name').value = 'warm';
  t.fenster.querySelector('[data-aktion="sichern"]').click(); await fertig();
  assert.equal(t.nenne('sichern').length + t.nenne('ersetzen').length, 0, 'nothing is written before the answer');
  assert.match(t.detail().textContent, /Replace "warm"/);
  t.detail().querySelector('[data-aktion="abbrechen"]').click(); await fertig();
  assert.equal(t.nenne('ersetzen').length, 0);
  t.fenster.querySelector('[data-aktion="sichern"]').click(); await fertig();
  t.detail().querySelector('[data-aktion="bestaetigen"]').click(); await fertig();
  assert.deepEqual(t.nenne('ersetzen'), ['/szene ersetzen warm']);
  assert.match(t.meldung(), /^Saved "warm" at bar 20/);
});

test('REPLACE on a row asks first and then sends ersetzen', async () => {
  const t = studio({ antworten: { ...SZENEN, 'POST /szene ersetzen': { code: 200, j: { ok: true, name: 'peak', takt: 31, muster: [], regler: 0, graphen: [], klang: [], spuren: [] } } } });
  await t.oeffnen();
  t.knopfIn(t.zeile('peak'), 'ersetzen').click(); await fertig();
  assert.equal(t.nenne('ersetzen').length, 0);
  assert.match(t.detail().textContent, /Replace "peak" with the studio as it is now/);
  t.detail().querySelector('[data-aktion="bestaetigen"]').click(); await fertig();
  assert.deepEqual(t.nenne('ersetzen'), ['/szene ersetzen peak']);
});

test('DELETE of a snapshot says it is gone for good, asks, and only then sends loeschen; the row leaves the list', async () => {
  let geloescht = false;
  const t = studio({ antworten: {
    'POST /szene liste': () => ({ code: 200, j: { ok: true, szenen: LISTE.szenen.filter((s) => !(geloescht && s.name === 'warm')) } }),
    'POST /szene loeschen': () => { geloescht = true; return { code: 200, j: { ok: true, name: 'warm' } }; },
  } });
  await t.oeffnen();
  t.knopfIn(t.zeile('warm'), 'loeschen').click(); await fertig();
  assert.equal(t.nenne('loeschen').length, 0);
  assert.match(t.detail().textContent, /Delete "warm"/);
  assert.match(t.detail().textContent, /cannot be undone/);
  t.detail().querySelector('[data-aktion="abbrechen"]').click(); await fertig();
  assert.equal(t.nenne('loeschen').length, 0);
  t.knopfIn(t.zeile('warm'), 'loeschen').click(); await fertig();
  t.detail().querySelector('[data-aktion="bestaetigen"]').click(); await fertig();
  assert.deepEqual(t.nenne('loeschen'), ['/szene loeschen warm']);
  assert.equal(t.zeile('warm'), undefined);
  assert.match(t.meldung(), /Deleted "warm"/);
});

test('PREVIEW reads zeige and shows what is inside, nothing else is called', async () => {
  const t = studio({ antworten: { ...SZENEN, 'POST /szene zeige': { code: 200, j: { ok: true, name: 'warm', szene: SZENE } } } });
  await t.oeffnen();
  t.knopfIn(t.zeile('warm'), 'zeige').click(); await fertig();
  assert.match(t.detail().textContent, /Bar 12, 126 BPM/);
  assert.match(t.detail().textContent, /DRUMS: s\("bd\*4"\)/);
  assert.match(t.detail().textContent, /erz\/2: graph saw/);
  assert.deepEqual(t.nenne('laden'), []);
});

test('LOAD while nothing plays goes out at once and tells what moved and what the server left out', async () => {
  const t = studio({
    antworten: { ...SZENEN,
      'POST /szene zeige': { code: 200, j: { ok: true, name: 'warm', szene: SZENE } },
      'POST /szene laden': { code: 200, j: { ok: true, name: 'warm', anker_takt: 16, muster: [1], regler: ['a'], graphen: [], fx: [], klang: [], ausgelassen: [{ ziel: 'strom:5', grund: 'auto_aus' }] } },
    },
    muster: {},
  });
  await t.oeffnen();
  t.knopfIn(t.zeile('warm'), 'laden').click(); await fertig();
  assert.deepEqual(t.nenne('laden'), ['/szene laden warm']);
  assert.match(t.meldung(), /Loaded "warm", takes effect at bar 16: 1 stream, 1 control/);
  assert.match(t.detail().textContent, /S5: AUTO is off on that stream/);
  assert.match(t.detail().textContent, /before the last load/, 'the way back is named');
});

test('LOAD while a stream plays asks first, lists what changes, and sends nothing until LOAD NOW; CANCEL sends nothing', async () => {
  const t = studio({
    antworten: { ...SZENEN,
      'POST /szene zeige': { code: 200, j: { ok: true, name: 'warm', szene: SZENE } },
      'POST /szene laden': { code: 200, j: { ok: true, name: 'warm', anker_takt: 16, muster: [1], regler: [], graphen: [], fx: [], klang: [], ausgelassen: [] } },
      'POST /szene plan': { code: 200, j: { ok: true, name: 'warm', anker_takt: 16, muster: [{ strom: 1, art: 'text' }, { strom: 5, art: 'still' }], ausgelassen: [] } },
    },
    muster: { 1: 's("hh*8")', 5: 'note("c3")' },
    lage: { graphen: { 'erz/2': 'sub' }, regler: { 'deck/1/fader': -12 } },
  });
  await t.oeffnen();
  t.knopfIn(t.zeile('warm'), 'laden').click(); await fertig();
  assert.deepEqual(t.nenne('laden'), [], 'asked first');
  const d = t.detail().textContent;
  assert.match(d, /Something is playing/);
  assert.match(d, /DRUMS: pattern replaced/);
  assert.match(d, /S5: goes silent/);
  assert.doesNotMatch(d, /may be incomplete/, 'the server plan answered, so the list is exact');
  assert.deepEqual(t.nenne('plan'), ['/szene plan warm']);
  assert.match(d, /erz\/2: graph saw/);
  assert.match(d, /1 control moves/);
  t.detail().querySelector('[data-aktion="abbrechen"]').click(); await fertig();
  assert.deepEqual(t.nenne('laden'), []);
  assert.equal(t.detail().textContent.includes('Something is playing'), false);
  t.knopfIn(t.zeile('warm'), 'laden').click(); await fertig();
  t.detail().querySelector('[data-aktion="bestaetigen"]').click(); await fertig();
  assert.deepEqual(t.nenne('laden'), ['/szene laden warm']);
  assert.match(t.meldung(), /Loaded "warm"/);
  assert.equal(t.anrufe.find((a) => a.body?.aktion === 'laden').body.bestaetigt, undefined, 'a snapshot load carries no confirm flag');
});

test('a playing deck counts as playing too', async () => {
  const t = studio({
    antworten: { ...SZENEN, 'POST /szene zeige': { code: 200, j: { ok: true, name: 'warm', szene: SZENE } } },
    lage: { decks: { 1: { status: 2 } } },
  });
  await t.oeffnen();
  t.knopfIn(t.zeile('warm'), 'laden').click(); await fertig();
  assert.deepEqual(t.nenne('laden'), []);
  assert.match(t.detail().textContent, /Something is playing/);
});

test('a refused load shows the reason in words and keeps the window', async () => {
  const t = studio({ antworten: { ...SZENEN,
    'POST /szene zeige': { code: 200, j: { ok: true, name: 'warm', szene: SZENE } },
    'POST /szene laden': { code: 409, j: { fehler: 'ki_gestoppt' } } } });
  await t.oeffnen();
  t.knopfIn(t.zeile('warm'), 'laden').click(); await fertig();
  assert.match(t.meldung(), /Stop Cypher is set/);
  assert.equal(t.fenster.hidden, false);
  assert.ok(t.fenster.querySelector('.snap-meldung').classList.contains('fehler'));
});

test('a network failure is told, never thrown', async () => {
  const t = studio({ antworten: { 'POST /szene liste': () => { throw new Error('offline'); } } });
  await t.oeffnen();
  assert.match(t.meldung(), /did not answer/);
});

test('SETUPS: save sends sichern on /aufbau, warns about closed strips; LOAD goes through zeige and then laden with the setup block', async () => {
  const AUFBAU = { v: 1, geschrieben: null, aufbau: { bpm: 124, kanaele: { 'deck/1': -4 }, graphen: {}, live_oeffnen: true }, szene: SZENE };
  const t = studio({
    antworten: {
      'POST /szene liste': { code: 200, j: LISTE },
      'POST /aufbau liste': { code: 200, j: { ok: true, aufbauten: [{ name: 'club', geschrieben: null, bpm: 124 }] } },
      'POST /aufbau sichern': { code: 200, j: { ok: true, name: 'bar', bpm: 126, kanaele: 1, graphen: 0, muster: 2, warnung: [{ kanal: 'pad/2', grund: 'geschlossen_nicht_gesichert' }] } },
      'POST /aufbau zeige': { code: 200, j: { ok: true, name: 'club', aufbau: AUFBAU } },
      'POST /aufbau laden': { code: 200, j: { ok: true, name: 'club', anker_takt: 8, muster: [1], regler: [], graphen: [], fx: [], klang: [], bpm: 124, live_geoeffnet: false, kanaele: [{ kanal: 'deck/1' }], ausgelassen: [] } },
    },
    lage: { bpm: 128, regler: { 'deck/1/fader': -10 } },
  });
  await t.oeffnen();
  t.fenster.querySelector('[data-snap-reiter="aufbau"]').click(); await fertig();
  t.fenster.querySelector('.snap-name').value = 'bar';
  t.fenster.querySelector('[data-aktion="sichern"]').click(); await fertig();
  assert.deepEqual(t.nenne('sichern'), ['/aufbau sichern bar']);
  assert.match(t.meldung(), /Saved setup "bar": 126 BPM, 1 container fader, 2 streams/);
  assert.match(t.detail().textContent, /Container D is closed/);
  t.knopfIn(t.zeile('club'), 'laden').click(); await fertig();
  assert.deepEqual(t.nenne('laden'), ['/aufbau laden club']);
  assert.match(t.meldung(), /Loaded "club", takes effect at bar 8: tempo 124 BPM, 1 container fader, 1 stream/);
});

test('SETUPS: LOAD with a stream playing lists tempo and fader moves in the question', async () => {
  const AUFBAU = { v: 1, geschrieben: null, aufbau: { bpm: 124, kanaele: { 'deck/1': -4 }, graphen: {}, live_oeffnen: true }, szene: { ...SZENE, muster: {}, regler: {}, graphen: {} } };
  const t = studio({
    antworten: {
      'POST /szene liste': { code: 200, j: LISTE },
      'POST /aufbau liste': { code: 200, j: { ok: true, aufbauten: [{ name: 'club', geschrieben: null, bpm: 124 }] } },
      'POST /aufbau zeige': { code: 200, j: { ok: true, name: 'club', aufbau: AUFBAU } },
    },
    muster: { 1: 's("bd*4")' }, lage: { bpm: 128, regler: { 'deck/1/fader': -10 } },
  });
  await t.oeffnen();
  t.fenster.querySelector('[data-snap-reiter="aufbau"]').click(); await fertig();
  t.knopfIn(t.zeile('club'), 'laden').click(); await fertig();
  assert.deepEqual(t.nenne('laden'), []);
  assert.match(t.detail().textContent, /Tempo: 128 → 124 BPM/);
  assert.match(t.detail().textContent, /Container A fader: -10 → -4 dB/);
  assert.match(t.detail().textContent, /DRUMS: goes silent/);
});

test('SETUPS: DELETE says the setup goes to the trash folder (it can be fetched back)', async () => {
  const t = studio({ antworten: {
    'POST /szene liste': { code: 200, j: LISTE },
    'POST /aufbau liste': { code: 200, j: { ok: true, aufbauten: [{ name: 'club', geschrieben: null, bpm: 124 }] } },
    'POST /aufbau loeschen': { code: 200, j: { ok: true, name: 'club', papierkorb: '/x/papierkorb/club.json' } },
  } });
  await t.oeffnen();
  t.fenster.querySelector('[data-snap-reiter="aufbau"]').click(); await fertig();
  t.knopfIn(t.zeile('club'), 'loeschen').click(); await fertig();
  assert.match(t.detail().textContent, /trash folder/);
  t.detail().querySelector('[data-aktion="bestaetigen"]').click(); await fertig();
  assert.deepEqual(t.nenne('loeschen'), ['/aufbau loeschen club']);
});

test('a second click on a key while a call runs does not send twice', async () => {
  let frei;
  const t = studio({ antworten: { ...SZENEN, 'POST /szene zeige': () => new Promise((ok) => { frei = () => ok({ code: 200, j: { ok: true, name: 'warm', szene: SZENE } }); }) } });
  await t.oeffnen();
  const k = t.knopfIn(t.zeile('warm'), 'zeige');
  k.click(); k.click(); await fertig();
  assert.equal(t.nenne('zeige').length, 1);
  assert.equal(t.knopfIn(t.zeile('warm'), 'zeige').disabled, true);
  frei(); await fertig();
  assert.equal(t.nenne('zeige').length, 1);
  assert.equal(t.knopfIn(t.zeile('warm'), 'zeige').disabled, false);
});

test('Escape closes the window and gives the focus back to the key; a click outside closes it; a click inside does not', async () => {
  const t = studio({ antworten: SZENEN });
  await t.oeffnen();
  t.doc.ausloesen('click', { target: t.zeile('warm') });
  assert.equal(t.fenster.hidden, false);
  t.doc.ausloesen('keydown', { key: 'Escape' });
  assert.equal(t.fenster.hidden, true);
  await t.oeffnen();
  t.doc.ausloesen('click', { target: document.body });
  assert.equal(t.fenster.hidden, true);
  assert.equal(t.knopf.getAttribute('aria-expanded'), 'false');
});

test('an answer that arrives after the window was closed is dropped', async () => {
  let frei;
  const t = studio({ antworten: { 'POST /szene liste': () => new Promise((ok) => { frei = () => ok({ code: 200, j: LISTE }); }) } });
  t.knopf.click(); await fertig();
  t.doc.ausloesen('keydown', { key: 'Escape' });
  frei(); await fertig();
  assert.equal(t.zeilen().length, 0);
});

test('the live head bar carries the SNAP key and window after PAIR TABLET, outside the REC MIX .. BROADCAST run; the sheet is linked and app.js binds it', async () => {
  const { readFileSync } = await import('node:fs');
  const lies = (p) => readFileSync(new URL(`../public/${p}`, import.meta.url), 'utf8');
  const html = lies('index.html');
  const kopf = html.slice(html.indexOf('<header id="kopf">'), html.indexOf('</header>'));
  assert.match(kopf, /<button id="snap-knopf" class="kopplung-knopf tb"[^>]*aria-controls="snap-fenster"[^>]*>SNAP<\/button>/);
  assert.match(kopf, /<div id="snap-fenster" class="snap-fenster" hidden><\/div>/);
  assert.ok(kopf.indexOf('id="kopplung-knopf"') < kopf.indexOf('id="snap-knopf"'), 'after PAIR TABLET');
  assert.ok(kopf.indexOf('id="snap-knopf"') > kopf.indexOf('id="sendung-knopf"'), 'not between REC MIX and BROADCAST');
  assert.match(html, /<link rel="stylesheet" href="snap\/snap\.css">/);
  assert.match(lies('style.css'), /#kopf > \.snap \{ order: 5; \}/);
  assert.match(lies('app.js'), /bindeSnap\(\{ knopf, fenster, lage:/);
});


const PLAN_LEER = { code: 200, j: { ok: true, name: 'warm', anker_takt: 16, muster: [], ausgelassen: [] } };
const LADEN_OK = { code: 200, j: { ok: true, name: 'warm', anker_takt: 16, muster: [], regler: [], graphen: [], fx: [], klang: [], ausgelassen: [] } };

test('the list is exact when the server plan answers: a stream sent again for its phase or label is listed, and "nothing differs" only stands for an empty plan', async () => {
  const mit = (muster) => studio({
    antworten: { ...SZENEN, 'POST /szene zeige': { code: 200, j: { ok: true, name: 'warm', szene: { ...SZENE, muster: { 1: 's("hh*8")' }, regler: {}, graphen: {} } } },
      'POST /szene plan': { code: 200, j: { ok: true, name: 'warm', anker_takt: 16, muster, ausgelassen: [] } } },
    muster: { 1: 's("hh*8")' },
  });
  const a = mit([{ strom: 1, art: 'phase' }]);
  await a.oeffnen();
  a.knopfIn(a.zeile('warm'), 'laden').click(); await fertig();
  assert.match(a.detail().textContent, /DRUMS: same pattern, set again in phase with the bar/);
  assert.doesNotMatch(a.detail().textContent, /Nothing differs/);
  const b = mit([]);
  await b.oeffnen();
  b.knopfIn(b.zeile('warm'), 'laden').click(); await fertig();
  assert.match(b.detail().textContent, /Nothing differs from what the studio shows right now/);
});

test('without an answer of the server plan the list says it may be incomplete and never claims that nothing differs', async () => {
  const t = studio({
    antworten: { ...SZENEN, 'POST /szene zeige': { code: 200, j: { ok: true, name: 'warm', szene: { ...SZENE, muster: { 1: 's("hh*8")' }, regler: {}, graphen: {} } } },
      'POST /szene plan': { code: 409, j: { fehler: 'keine_uhr' } } },
    muster: { 1: 's("hh*8")' },
  });
  await t.oeffnen();
  t.knopfIn(t.zeile('warm'), 'laden').click(); await fertig();
  assert.deepEqual(t.nenne('laden'), [], 'it still asks first');
  assert.match(t.detail().textContent, /may be incomplete/);
  assert.doesNotMatch(t.detail().textContent, /Nothing differs/);
});

test('a running groove machine, the loop player or a SEQ deck makes the page ask before a load; all three nothing, no question', async () => {
  const zeige = { 'POST /szene zeige': { code: 200, j: { ok: true, name: 'warm', szene: SZENE } }, 'POST /szene plan': PLAN_LEER, 'POST /szene laden': LADEN_OK };
  for (const lage of [
    { maschinen: { 1: { typ: 'rb338', spuren: [], lauf: { muster: 3 } } } },
    { loopdeck: { player: { tracks: [{ track: 1, name: 'L1', zellen: [], lauf: { zelle: 2 } }] } } },
    { seq: { 2: true } },
  ]) {
    const t = studio({ antworten: { ...SZENEN, ...zeige }, lage });
    await t.oeffnen();
    t.knopfIn(t.zeile('warm'), 'laden').click(); await fertig();
    assert.deepEqual(t.nenne('laden'), [], JSON.stringify(lage));
    assert.match(t.detail().textContent, /Something is playing/);
  }
  const still = studio({ antworten: { ...SZENEN, ...zeige } });
  await still.oeffnen();
  still.knopfIn(still.zeile('warm'), 'laden').click(); await fertig();
  assert.deepEqual(still.nenne('laden'), ['/szene laden warm'], 'nothing plays: loaded at once');
  assert.deepEqual(still.nenne('plan'), [], 'and the plan is not even asked');
});

test('a read the page could not complete asks to be safe instead of loading at once', async () => {
  const t = studio({
    antworten: { ...SZENEN, 'POST /szene zeige': { code: 200, j: { ok: true, name: 'warm', szene: SZENE } }, 'POST /szene plan': PLAN_LEER, 'POST /szene laden': LADEN_OK },
    lage: { maschinenKaputt: true },
  });
  await t.oeffnen();
  t.knopfIn(t.zeile('warm'), 'laden').click(); await fertig();
  assert.deepEqual(t.nenne('laden'), [], 'asked first');
  assert.match(t.detail().textContent, /could not be read completely/);
});

test('loading the entry "before the last load" itself says that no copy of the studio is kept, in the question and in the result', async () => {
  const t = studio({
    antworten: { ...SZENEN, 'POST /szene zeige': { code: 200, j: { ok: true, name: '_vor_laden', szene: SZENE } }, 'POST /szene plan': PLAN_LEER,
      'POST /szene laden': { code: 200, j: { ok: true, name: '_vor_laden', anker_takt: 16, muster: [], regler: [], graphen: [], fx: [], klang: [], ausgelassen: [] } } },
    muster: { 1: 's("hh*8")' },
  });
  await t.oeffnen();
  t.knopfIn(t.zeile('_vor_laden'), 'laden').click(); await fertig();
  assert.match(t.detail().textContent, /You are loading "before the last load" itself/);
  assert.doesNotMatch(t.detail().textContent, /is kept as/);
  t.detail().querySelector('[data-aktion="bestaetigen"]').click(); await fertig();
  assert.match(t.detail().textContent, /You are loading "before the last load" itself/);
  assert.doesNotMatch(t.detail().textContent, /The studio before the load is kept/);
});

test('a load of any other entry still names the way back', async () => {
  const t = studio({
    antworten: { ...SZENEN, 'POST /szene zeige': { code: 200, j: { ok: true, name: 'warm', szene: SZENE } }, 'POST /szene plan': PLAN_LEER, 'POST /szene laden': LADEN_OK },
    muster: { 1: 's("hh*8")' },
  });
  await t.oeffnen();
  t.knopfIn(t.zeile('warm'), 'laden').click(); await fertig();
  assert.match(t.detail().textContent, /kept as .*before the last load/);
});

test('SETUPS: the page sends the confirm of the person with the load (his LOAD is the confirm); a snapshot load does not', async () => {
  const AUFBAU = { v: 1, geschrieben: null, aufbau: { bpm: 124, kanaele: {}, graphen: {}, live_oeffnen: true }, szene: SZENE };
  const t = studio({ antworten: {
    'POST /szene liste': { code: 200, j: LISTE },
    'POST /aufbau liste': { code: 200, j: { ok: true, aufbauten: [{ name: 'club', geschrieben: null, bpm: 124 }] } },
    'POST /aufbau zeige': { code: 200, j: { ok: true, name: 'club', aufbau: AUFBAU } },
    'POST /aufbau laden': { code: 200, j: { ok: true, name: 'club', anker_takt: 8, muster: [], regler: [], graphen: [], fx: [], klang: [], bpm: 124, live_geoeffnet: true, kanaele: [], ausgelassen: [] } },
  } });
  await t.oeffnen();
  t.fenster.querySelector('[data-snap-reiter="aufbau"]').click(); await fertig();
  t.knopfIn(t.zeile('club'), 'laden').click(); await fertig();
  assert.equal(t.anrufe.find((a) => a.pfad === '/aufbau' && a.body?.aktion === 'laden').body.bestaetigt, true);
});

test('a refusal of the load never shows wording meant for Cypher: the page says it in its own words', async () => {
  for (const [fehler, erwartet] of [['live_laeuft', /live container is running/i], ['transport_laeuft', /transport is running/i]]) {
    const t = studio({ antworten: { ...SZENEN,
      'POST /szene zeige': { code: 200, j: { ok: true, name: 'warm', szene: SZENE } },
      'POST /szene laden': { code: 409, j: { fehler, text: 'Andreas must confirm, Cypher cannot' } } } });
    await t.oeffnen();
    t.knopfIn(t.zeile('warm'), 'laden').click(); await fertig();
    assert.match(t.meldung(), erwartet, fehler);
    assert.doesNotMatch(t.meldung(), /Cypher|Andreas/, fehler);
  }
});
