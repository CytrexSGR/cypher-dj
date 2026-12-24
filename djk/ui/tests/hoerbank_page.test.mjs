// The listening bench on the page (public/browser/hoerbank.js and hoerbank_logic.js) without a browser: the pure key and card logic, then the
// controller with a fake document whose host talks HTTP to the REAL presets area (fake preview service and outputs).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen } from '../http/transport.ts';
import { presetsBereich } from '../presets/area.ts';
import { element } from './support/dom_mock.mjs';
import { speicherMit, rendererAttrappe, ausgangAttrappe, entwurf, WARTE, DEMO_GRAPHEN } from './support/hoerbank_attrappen.mjs';
import { tasteAktion, notizTaste, notizZiel, transportHtml, karteHtml, ausgangHtml, startKoerper, urteilText, befoerdertText, newDrafts, benchIds } from '../public/browser/hoerbank_logic.js';
import { oeffneHoerbank } from '../public/browser/hoerbank.js';
import { bauePresetsAbschnitt, presetZusatzHtml } from '../public/browser/sektion_presets.js';

const T = (key, o = {}) => ({ key, ...o });

test('keys: space, arrows, 1 2 3, N and Escape; modifiers and other keys stay with the page', () => {
  assert.deepEqual(tasteAktion(T(' ')), { aktion: 'umschalten' });
  for (const k of ['ArrowRight', 'ArrowDown']) assert.deepEqual(tasteAktion(T(k)), { aktion: 'weiter' });
  for (const k of ['ArrowLeft', 'ArrowUp']) assert.deepEqual(tasteAktion(T(k)), { aktion: 'zurueck' });
  assert.deepEqual(tasteAktion(T('1')), { aktion: 'urteil', urteil: 'behalten', wiederholt: false });
  assert.equal(tasteAktion(T('2')).urteil, 'ueberarbeiten'); assert.equal(tasteAktion(T('3')).urteil, 'verwerfen');
  assert.equal(tasteAktion(T('1', { repeat: true })).wiederholt, true);
  assert.deepEqual(tasteAktion(T('n')), { aktion: 'notiz_oeffnen' }); assert.deepEqual(tasteAktion(T('Escape')), { aktion: 'schliessen' });
  for (const e of [T('1', { ctrlKey: true }), T(' ', { metaKey: true }), T('ArrowRight', { altKey: true }), T('x'), T('4'), T('Enter')]) assert.equal(tasteAktion(e), null, JSON.stringify(e));
});

test('comment field: Enter finishes, Escape leaves, digits rate only while the field is empty (Alt always)', () => {
  assert.deepEqual(notizTaste(T('Enter'), 'x'), { aktion: 'notiz_fertig' });
  assert.deepEqual(notizTaste(T('Escape'), 'x'), { aktion: 'notiz_verlassen' });
  assert.deepEqual(notizTaste(T('2'), ''), { aktion: 'urteil', urteil: 'ueberarbeiten' });
  assert.equal(notizTaste(T('2'), 'a'), null);
  assert.deepEqual(notizTaste(T('3', { altKey: true }), 'abc'), { aktion: 'urteil', urteil: 'verwerfen' });
  assert.equal(notizTaste(T('a'), ''), null);
  const mit = (u) => ({ aktuell: { urteil: u } });
  assert.equal(notizZiel(mit({ urteil: 'behalten', aktuell: true })), 'speichern');
  assert.equal(notizZiel(mit({ urteil: 'behalten', aktuell: false })), 'warten');   // the sound changed: it counts as unheard
  assert.equal(notizZiel(mit(null)), 'warten');
});

const STAND = { ok: true, aktiv: true, spielt: true, ausgang: 'kopfhoerer', kopfhoerer_da: true, lautsprecher_da: true, master_belegt: false, grund: null, index: 11, anzahl: 48, bewertet: 11,
  zaehlung: { behalten: 6, ueberarbeiten: 3, verwerfen: 2 }, uebersprungen: [],
  aktuell: { id: 'werk:rb338/a', name: 'Acid <Bass>', geraet: 'rb338', art: 'bass', unterart: 'acid', genre: ['deep_house', 'acid'], charakter: ['dirty'], text: 'Squelchy line.', bereit: true,
    bpm: 124, takte: 4, phrase_genre: 'deep_house', lufs_i: -18.02, urteil: { urteil: 'ueberarbeiten', notiz: 'too "thin"', wann: 'x', aktuell: true } } };

test('card: progress, name (escaped), instrument, kind, genre, text, rating, phrase facts, status', () => {
  const h = karteHtml(STAND);
  for (const t of ['12/48', '11 rated: 6 keep, 3 rework, 2 discard', 'Acid &lt;Bass&gt;', 'rb338', 'bass / acid', 'deep house, acid', 'Squelchy line.', '124 bpm', '4 bars', '-18.0 LUFS', 'playing on headphones', 'REWORK', 'too &quot;thin&quot;'])
    assert.ok(h.includes(t), t);
  assert.ok(!h.includes('<Bass>'));
  assert.match(h, /hb-ueberarbeiten hat/);
  assert.ok(karteHtml({ ...STAND, spielt: false, ausgang: 'lautsprecher' }).includes('stopped'));
  assert.ok(karteHtml({ ...STAND, spielt: false, aktuell: { ...STAND.aktuell, bereit: false } }).includes('Rendering'));
  assert.ok(karteHtml({ ...STAND, spielt: true, ausgang: 'lautsprecher' }).includes('playing on speakers'));
});

test('card: an old verdict (sound changed) reads as unheard, the end of the queue, a refusal and an error', () => {
  const alt = karteHtml({ ...STAND, aktuell: { ...STAND.aktuell, urteil: { urteil: 'behalten', notiz: '', wann: 'x', aktuell: false } } });
  assert.match(alt, /counts as unheard/); assert.ok(!/hb-behalten hat/.test(alt));
  assert.equal(urteilText(null), '');
  const ende = karteHtml({ ...STAND, index: 48, aktuell: null, fertig: true });
  assert.ok(ende.includes('End of the queue')); assert.ok(ende.includes('48/48'));
  assert.match(karteHtml({ ...STAND, grund: 'master_belegt', spielt: false }), /studio master carries a running set/);
  assert.match(karteHtml(null, { fehler: 'no preset matches' }), /no preset matches/);
  assert.match(karteHtml({ ...STAND, uebersprungen: [{ id: 'x', grund: 'y' }] }), /1 skipped/);
  const skip = karteHtml({ ...STAND, uebersprungen: [{ id: 'nutzer:eq/hall-return', grund: 'vorhoeren_nicht_moeglich' }, { id: 'werk:baukasten/clap <b>', grund: 'render_fehlgeschlagen' }, { id: 'werk:rb338/x', grund: 'neuer_grund' }] });
  assert.match(skip, /3 skipped/);
  assert.match(skip, /<b>hall-return<\/b>: this device has no preview/);
  assert.match(skip, /the offline render failed/);
  assert.match(skip, /neuer grund/, 'an unknown reason is shown as it is');
  assert.ok(!skip.includes('<b>clap <b>'), 'ids are escaped');
});

test('card: BACK, PLAY or STOP and NEXT are buttons; the first preset has no way back, the end of the queue only that', () => {
  const an = (html, a) => new RegExp(`data-hb-lauf="${a}"[^>]*>`).exec(html)[0].includes('disabled') === false;
  const html = karteHtml(STAND);
  assert.match(html, /STOP/); assert.ok(an(html, 'zurueck') && an(html, 'umschalten') && an(html, 'weiter'));
  assert.match(transportHtml({ ...STAND, spielt: false }), /PLAY/);
  assert.equal(an(transportHtml({ ...STAND, index: 0 }), 'zurueck'), false);
  const ende = karteHtml({ ...STAND, aktuell: null, index: 48, fertig: true });
  assert.ok(an(ende, 'zurueck')); assert.equal(an(ende, 'umschalten'), false); assert.equal(an(ende, 'weiter'), false);
});

test('outputs: the one in use is pressed; unusable ones are disabled with the reason', () => {
  const h = ausgangHtml(STAND);
  assert.match(h, /data-hb-ausgang="kopfhoerer" aria-pressed="true"/); assert.match(h, /data-hb-ausgang="lautsprecher" aria-pressed="false"/);
  const belegt = ausgangHtml({ ...STAND, ausgang: 'kopfhoerer', master_belegt: true });
  assert.match(belegt, /lautsprecher"[^>]* disabled[^>]*title="The studio master carries a running set/);
  assert.match(ausgangHtml({ ...STAND, kopfhoerer_da: false, ausgang: 'lautsprecher' }), /kopfhoerer"[^>]* disabled/);
  assert.equal(ausgangHtml({ aktiv: false }), '');
  assert.deepEqual(startKoerper(['a'], true), { ids: ['a'], nur_ungehoert: true }); assert.deepEqual(startKoerper(['a'], false), { ids: ['a'] });
});

// ---- the controller against the real server ---------------------------------------------------------------------------------------------------

function fakeDokument() {
  const dok = { ereignisse: {}, activeElement: null, body: element('body'), createElement: (t) => { const e = element(t); e.hidden = false; e.focus = () => { dok.activeElement = e; }; return e; },
    addEventListener(n, f) { (dok.ereignisse[n] ??= []).push(f); }, removeEventListener(n, f) { dok.ereignisse[n] = (dok.ereignisse[n] ?? []).filter((x) => x !== f); } };
  dok.druecke = async (ev) => { for (const f of [...(dok.ereignisse.keydown ?? [])]) await f({ preventDefault() {}, stopPropagation() {}, ...ev }); };
  return dok;
}
async function bench(t, o = {}) {
  const s = speicherMit(t);
  const kopf = ausgangAttrappe('kopfhoerer'), laut = ausgangAttrappe('lautsprecher');
  const router = new Router();
  o.prepare?.(s);
  router.melde(presetsBereich({ log: () => {}, quelle: () => 'cypher' }, { werk: path.join(s.d, 'werk'), nutzer: path.join(s.d, 'nutzer'), hoerbank: { kopfhoerer: kopf, lautsprecher: laut, klingt: () => false, renderer: o.renderer ?? rendererAttrappe(), wache_ms: 20, graphenOrdner: DEMO_GRAPHEN } }));
  let port = 0;
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
  const basis = `http://127.0.0.1:${port}`;
  // The bench polls: a request may be on its way when a test ends. End the bench, wait for its open requests, then close the server;
  // otherwise that request fails after the test and turns the whole file red (seen in many gate runs).
  const open = new Set();
  let b;
  t.after(async () => { await b?.schliesse(); await Promise.allSettled([...open]); server.close(); });
  const request = (p, o) => {
    const r = fetch(basis + p, o).then(async (x) => ({ code: x.status, j: await x.json() }));
    open.add(r); const done = () => open.delete(r); r.then(done, done);
    return r;
  };
  const host = {
    holen: (p) => request(p),
    senden: (p, d) => request(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d ?? {}) }),
  };
  const doc = fakeDokument();
  if (o.vorher) { await o.vorher(host); delete o.vorher; }
  b = oeffneHoerbank(host, { ids: s.ids, doc, pollMs: 30, ...o });
  for (let i = 0; i < 100 && !b.stand(); i++) await WARTE(10);
  return { b, doc, host, kopf, laut, ...s, basis };
}

test('controller: opens with the queue, keys play, move and rate, the next one starts at once, note goes with the verdict, Escape ends it', async (t) => {
  const { b, doc, host, kopf } = await bench(t);
  assert.equal(b.stand().anzahl, 5); assert.equal(b.stand().aktuell.name, 'Alpha'); assert.equal(b.stand().spielt, true);
  assert.equal(doc.body.kinder.length, 1);
  await doc.druecke({ key: ' ' }); assert.equal(b.stand().spielt, false);
  await doc.druecke({ key: ' ' }); assert.equal(b.stand().spielt, true);
  await doc.druecke({ key: 'ArrowRight' }); assert.equal(b.stand().aktuell.name, 'Bravo');
  await doc.druecke({ key: 'ArrowLeft' }); assert.equal(b.stand().aktuell.name, 'Alpha');
  await doc.druecke({ key: '1' });
  assert.equal(b.stand().aktuell.name, 'Bravo'); assert.equal(b.stand().spielt, true); assert.equal(b.stand().zaehlung.behalten, 1);
  assert.equal(kopf.zuletzt.pfad.includes('bravo'), true);
  // 3 held down rates only once
  await doc.druecke({ key: '3', repeat: true }); assert.equal(b.stand().aktuell.name, 'Bravo');
  // the comment field is always there; N goes to it, Enter keeps the text for the verdict and never rates by itself
  const feld = b.element.kinder[0].kinder[2].kinder[0];
  assert.equal(b.element.kinder[0].kinder[2].hidden, false);
  await doc.druecke({ key: 'n' }); assert.equal(doc.activeElement, feld);
  feld.value = 'lead too thin';
  await doc.druecke({ key: 'Enter', target: feld });
  assert.equal(b.stand().aktuell.name, 'Bravo'); assert.equal(feld.value, 'lead too thin');
  // paging away and back keeps the unsaved text, the preset in between starts empty
  await doc.druecke({ key: 'ArrowRight' }); assert.equal(feld.value, '');
  await doc.druecke({ key: 'ArrowLeft' }); assert.equal(feld.value, 'lead too thin');
  await doc.druecke({ key: '2' });
  assert.equal(b.stand().aktuell.name, 'Charlie'); assert.equal(feld.value, '');
  const u = (await host.holen('/presets/hoerbank/urteile')).j;
  assert.deepEqual(u.urteile.map((x) => [x.id, x.urteil, x.notiz]), [['nutzer:rb338/alpha', 'behalten', undefined], ['nutzer:rb338/bravo', 'ueberarbeiten', 'lead too thin']]);
  await doc.druecke({ key: 'Escape' });
  assert.equal(doc.body.kinder.length, 0); assert.equal((doc.ereignisse.keydown ?? []).length, 0);
  assert.equal((await host.holen('/presets/hoerbank/stand')).j.aktiv, false);
});

test('controller: a comment on a rated preset is saved at once, keeps the verdict and stays; the poll follows the server', async (t) => {
  const { b, doc, host } = await bench(t);
  await host.senden('/presets/hoerbank/urteil', { urteil: 'verwerfen' });   // another client rated Alpha: the page follows the server on its next poll
  for (let i = 0; i < 100 && b.stand().index !== 1; i++) await WARTE(10);
  assert.equal(b.stand().index, 1);
  await doc.druecke({ key: 'ArrowLeft' });
  await doc.druecke({ key: 'n' });
  const feld = b.element.kinder[0].kinder[2].kinder[0];
  feld.value = 'worse than I thought';
  await doc.druecke({ key: 'Enter', target: feld });
  const u = (await host.holen('/presets/hoerbank/urteile')).j.urteile[0];
  assert.deepEqual([u.urteil, u.notiz], ['verwerfen', 'worse than I thought']); assert.equal(b.stand().index, 0);
  await doc.druecke({ key: 'ArrowRight' }); await doc.druecke({ key: 'ArrowLeft' }); assert.equal(feld.value, 'worse than I thought');
});

test('controller: the playback buttons do what the keys do', async (t) => {
  const { b } = await bench(t);
  await klickAuf(b, { hbLauf: 'umschalten' }); assert.equal(b.stand().spielt, false);
  await klickAuf(b, { hbLauf: 'umschalten' }); assert.equal(b.stand().spielt, true);
  await klickAuf(b, { hbLauf: 'weiter' }); assert.equal(b.stand().aktuell.name, 'Bravo');
  await klickAuf(b, { hbLauf: 'zurueck' }); assert.equal(b.stand().aktuell.name, 'Alpha');
});

test('controller: a refused start shows the sentence of the server and the keys do nothing harmful', async (t) => {
  const { b, doc } = await bench(t, { ids: ['nutzer:rb338/gibtsnicht'] });
  for (let i = 0; i < 100 && !b.zustand.fehler; i++) await WARTE(10);
  assert.ok(b.zustand.fehler.length > 0);
  await doc.druecke({ key: '1' }); await doc.druecke({ key: ' ' });
  assert.ok(b.zustand.fehler.length > 0);
});

// ---- effects: dry and wet (key D, two buttons in the card) --------------------------------------------------------------------------------------------

test('key D asks for the other side of an effect; modifiers keep it for the page', () => {
  assert.deepEqual(tasteAktion(T('d')), { aktion: 'dry', wiederholt: false }); assert.equal(tasteAktion(T('D', { repeat: true })).wiederholt, true);
  assert.equal(tasteAktion(T('d', { ctrlKey: true })), null);
});

test('card: an effect says which side sounds, on what, and what the preset does to the level by itself; an instrument shows none of it', () => {
  const fx = { dry: false, material: '909 <groove>', vs_dry_lu: 3.2, vs_dry_peak_db: -1.5 };
  const wet = karteHtml({ ...STAND, aktuell: { ...STAND.aktuell, effect: fx } });
  assert.match(wet, /data-hb-dry="0"[^>]*aria-pressed="true"/); assert.match(wet, /data-hb-dry="1"[^>]*aria-pressed="false"/);
  assert.ok(wet.includes('playing through the effect on headphones'), wet);
  assert.ok(wet.includes('909 &lt;groove&gt;') && !wet.includes('<groove>'));
  assert.ok(wet.includes('+3.2 LU') && wet.includes('peak -1.5 dB') && wet.includes('matched to the same loudness'), wet);
  const dry = karteHtml({ ...STAND, aktuell: { ...STAND.aktuell, effect: { ...fx, dry: true } } });
  assert.match(dry, /data-hb-dry="1"[^>]*aria-pressed="true"/);
  assert.ok(dry.includes('playing DRY, without the effect, on headphones'), dry);
  assert.ok(karteHtml({ ...STAND, spielt: false, aktuell: { ...STAND.aktuell, effect: { ...fx, dry: true } } }).includes('stopped, set to DRY'));
  const ohne = karteHtml(STAND);
  assert.ok(!ohne.includes('data-hb-dry') && !ohne.includes('hb-ab'));
});

test('controller: D and the two buttons switch dry and wet on the running bench; D on an instrument does nothing', async (t) => {
  const renderer = rendererAttrappe(), vorhoer = renderer.vorhoer;
  renderer.vorhoer = async (id, opt) => ({ ...(await vorhoer(id, opt)), ...(id.includes(':eq/') ? { effect: { material: 'groove', title: '909 groove', loop_s: 7.5, wet_s: 7.54, vs_dry_lu: 2, vs_dry_peak_db: 1 } } : {}) });
  const prepare = (s) => s.speicher.speichere({ name: 'Tilt', geraet: 'eq', werte: { out: 1 }, beschreibung: { art: 'eq', unterart: 'tilt', charakter: ['warm'], genre: ['techno'], einsatz: ['drop'], energie: 3, text: 'An EQ for the bench.' } });
  const { b, doc, kopf } = await bench(t, { renderer, prepare, ids: ['nutzer:eq/tilt', 'nutzer:rb338/alpha'] });
  const switched = [];
  kopf.switchSection = (a) => switched.push(a.from_s);
  assert.equal(b.stand().aktuell.effect.dry, false);
  await doc.druecke({ key: 'd' }); assert.equal(b.stand().aktuell.effect.dry, true);
  await doc.druecke({ key: 'd', repeat: true }); assert.equal(b.stand().aktuell.effect.dry, true, 'held down: once');
  await klickAuf(b, { hbDry: '0' }); assert.equal(b.stand().aktuell.effect.dry, false);
  await klickAuf(b, { hbDry: '0' }); assert.equal(b.stand().aktuell.effect.dry, false, 'a button names the side it wants');
  await klickAuf(b, { hbDry: '1' }); assert.equal(b.stand().aktuell.effect.dry, true);
  assert.deepEqual(switched, [0, 7.54, 7.54, 0]);
  await doc.druecke({ key: 'ArrowRight' }); assert.equal(b.stand().aktuell.name, 'Alpha');
  await doc.druecke({ key: 'd' }); assert.equal(b.zustand.fehler, ''); assert.equal(switched.length, 4);
});

// ---- take a verdict back (key U, a button in the card) and jump to a place of the queue (a click) ----------------------------------------------------

test('key U takes the verdict back; modifiers keep it for the page', () => {
  assert.deepEqual(tasteAktion(T('u')), { aktion: 'zuruecknehmen' }); assert.deepEqual(tasteAktion(T('U')), { aktion: 'zuruecknehmen' });
  assert.equal(tasteAktion(T('u', { ctrlKey: true })), null);
});

const FENSTER = [0, 1, 2, 3].map((i) => ({ index: i, id: `nutzer:rb338/p${i}`, name: `p${i} <x>`, urteil: i === 0 ? 'behalten' : null }));
test('card: TAKE BACK only for a preset that has a verdict; the queue lists places to jump to, the current one marked, a verdict shown', () => {
  const mit = karteHtml({ ...STAND, warteschlange: FENSTER, index: 1 });
  assert.match(mit, /<button[^>]*data-hb-zuruecknehmen[^>]*><kbd>U<\/kbd> TAKE BACK<\/button>/);
  assert.ok(!karteHtml({ ...STAND, aktuell: { ...STAND.aktuell, urteil: null } }).includes('data-hb-zuruecknehmen'), 'nothing to take back');
  assert.match(karteHtml({ ...STAND, warteschlange: FENSTER }, { busy: true }), /data-hb-zuruecknehmen disabled/, 'disabled while a request runs');
  assert.deepEqual([...mit.matchAll(/data-hb-gehe="(\d+)"/g)].map((m) => m[1]), ['0', '1', '2', '3']);
  assert.match(mit, /data-hb-gehe="1"[^>]*aria-current="true"/);
  assert.ok(!/data-hb-gehe="2"[^>]*aria-current/.test(mit));
  assert.match(mit, /data-hb-gehe="0"[^>]*>[^]*?KEEP/, 'the verdict of a place is shown');
  assert.ok(mit.includes('p0 &lt;x&gt;') && !mit.includes('<x>'), 'names are escaped');
  assert.ok(!karteHtml(STAND).includes('data-hb-gehe'), 'no window, no list');
  assert.ok(karteHtml({ ...STAND, index: 4, aktuell: null, fertig: true, warteschlange: FENSTER }).includes('data-hb-gehe="3"'), 'at the end of the queue the last places can still be jumped to');
});

const klickAuf = (b, daten) => { const ziel = { dataset: daten, disabled: false, blur() {}, closest: () => ziel }; return b.element.ereignisse.click.at(-1)({ target: ziel }); };

test('controller: key U takes the verdict of the shown preset back and stays on it; the card follows the server', async (t) => {
  const { b, doc, host } = await bench(t);
  await doc.druecke({ key: '1' });
  assert.equal(b.stand().aktuell.name, 'Bravo'); assert.equal(b.stand().bewertet, 1);
  await doc.druecke({ key: 'ArrowLeft' });
  assert.equal(b.stand().aktuell.name, 'Alpha'); assert.equal(b.stand().aktuell.urteil.urteil, 'behalten');
  await doc.druecke({ key: 'u' });
  assert.equal(b.stand().aktuell.name, 'Alpha', 'it stays on the preset');
  assert.equal(b.stand().aktuell.urteil, null); assert.equal(b.stand().bewertet, 0);
  assert.deepEqual((await host.holen('/presets/hoerbank/urteile')).j.urteile, []);
  await doc.druecke({ key: 'u' });   // nothing to take back: no error shown, nothing changes
  assert.equal(b.zustand.fehler, ''); assert.equal(b.stand().aktuell.name, 'Alpha');
});

test('controller: key U right after a verdict takes the LAST verdict back and jumps to that preset', async (t) => {
  const { b, doc, host } = await bench(t);
  await doc.druecke({ key: 'ArrowRight' });   // Bravo
  await doc.druecke({ key: '2' });            // rework: the card is on Charlie now
  assert.equal(b.stand().aktuell.name, 'Charlie'); assert.equal(b.stand().bewertet, 1);
  await doc.druecke({ key: 'u' });
  assert.equal(b.stand().aktuell.name, 'Bravo', 'back on the rated preset');
  assert.equal(b.stand().aktuell.urteil, null); assert.equal(b.stand().bewertet, 0);
  assert.deepEqual((await host.holen('/presets/hoerbank/urteile')).j.urteile, []);
  await doc.druecke({ key: 'u' });   // the last verdict is gone: nothing more to take back
  assert.equal(b.zustand.fehler, ''); assert.equal(b.stand().aktuell.name, 'Bravo');
});

test('controller: a verdict refused because the preset changed says so on the card', async (t) => {
  const { b, doc, speicher } = await bench(t);
  const g = speicher.lies('nutzer', 'rb338', 'alpha');
  speicher.speichere({ name: 'Alpha', geraet: 'rb338', werte: { cutoff: 2400 }, beschreibung: g.beschreibung }, { ueberschreiben: true });
  await doc.druecke({ key: '3' });
  assert.equal(b.stand().aktuell.name, 'Alpha'); assert.equal(b.stand().aktuell.urteil, null);
  assert.match(b.zustand.warnung, /changed since you heard it/);
  await WARTE(80);   // the poll keeps the line
  assert.match(b.zustand.warnung, /changed since you heard it/);
  assert.match(karteHtml(b.stand(), { warnung: b.zustand.warnung }), /hb-warn" role="alert">this preset changed/);
  await doc.druecke({ key: '3' });
  assert.equal(b.zustand.warnung, ''); assert.equal(b.stand().aktuell.name, 'Bravo');
});

test('controller: the TAKE BACK button does the same as U', async (t) => {
  const { b, doc } = await bench(t);
  await doc.druecke({ key: '3' }); await doc.druecke({ key: 'ArrowLeft' });
  assert.equal(b.stand().aktuell.urteil.urteil, 'verwerfen');
  await klickAuf(b, { hbZuruecknehmen: '' });
  assert.equal(b.stand().aktuell.urteil, null); assert.equal(b.stand().zaehlung.verwerfen, 0);
});

test('controller: a click on a place of the queue jumps there (the verdict stays untouched)', async (t) => {
  const { b, doc } = await bench(t);
  await doc.druecke({ key: '1' });
  await klickAuf(b, { hbGehe: '3' });
  assert.equal(b.stand().index, 3); assert.equal(b.stand().aktuell.name, 'Delta'); assert.equal(b.stand().bewertet, 1);
  assert.equal(b.stand().warteschlange.find((e) => e.index === 0).urteil, 'behalten');
  await klickAuf(b, { hbGehe: '0' });
  assert.equal(b.stand().aktuell.name, 'Alpha');
});

test('the page section: the row shows DISCARDED for a discarded preset', () => {
  assert.match(presetZusatzHtml({ verworfen_bank: true }, 'nutzer:rb338/x'), /preset-verworfen/);
  assert.ok(!presetZusatzHtml({}, 'nutzer:rb338/x').includes('preset-verworfen'));
  assert.equal(typeof bauePresetsAbschnitt, 'function');
});

test('card: a draft carries the DRAFT badge, a library preset does not; the line after a kept draft names the new preset', () => {
  const d = karteHtml({ ...STAND, aktuell: { ...STAND.aktuell, herkunft: 'entwurf', id: 'entwurf:baukasten/x' } });
  assert.match(d, /<span class="hb-entwurf"[^>]*>DRAFT<\/span>/);
  assert.ok(!karteHtml({ ...STAND, aktuell: { ...STAND.aktuell, herkunft: 'nutzer' } }).includes('hb-entwurf'));
  assert.match(karteHtml(STAND, { hinweis: 'Kept: <b>' }), /hb-gut[^>]*>Kept: &lt;b&gt;/);
  assert.equal(befoerdertText({ befoerdert: { von: 'entwurf:baukasten/x', nach: 'nutzer:baukasten/x-2' } }), 'Kept: the draft is now the preset x-2 in your library.');
  assert.equal(befoerdertText({ ok: true }), '');
  const drafts = newDrafts({ entwuerfe: [{ id: 'entwurf:baukasten/a', urteil: null }, { id: 'entwurf:baukasten/b', urteil: { urteil: 'verwerfen' } }] });
  assert.deepEqual(drafts.map((e) => e.id), ['entwurf:baukasten/a']);
  assert.deepEqual(benchIds(['werk:rb338/x', 'nutzer:rb338/y'], drafts, true), ['entwurf:baukasten/a', 'werk:rb338/x', 'nutzer:rb338/y'], 'the new ones first');
  assert.deepEqual(benchIds(['werk:rb338/x'], drafts, false), ['werk:rb338/x'], 'without "unheard only" the list as it stands');
  assert.deepEqual(newDrafts({}), []);
});

test('controller: a bench the hand already started with drafts is joined as it is; keeping a draft shows where it went', async (t) => {
  const vorher = async (host) => { const r = await host.senden('/presets/hoerbank/entwurf', { entwuerfe: [entwurf('Joined Draft')] }); assert.equal(r.j.ok, true); };
  const { b, doc, host } = await bench(t, { vorher, anhaengen: true, ids: [] });
  assert.equal(b.stand().anzahl, 1, 'the running queue was not replaced');
  assert.equal(b.stand().aktuell.herkunft, 'entwurf');
  await doc.druecke({ key: '1' });
  assert.match(b.zustand.hinweis, /x?joined-draft/);
  assert.equal((await host.holen('/presets/hoerbank/entwuerfe')).j.anzahl, 0);
});

test('controller: without a running bench the attach mode starts it with the given ids', async (t) => {
  const { b } = await bench(t, { anhaengen: true });
  assert.equal(b.stand().anzahl, 5);
});
