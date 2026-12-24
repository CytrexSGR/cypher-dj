// Library section, preparation line (library plan task 15): the texts from a fixed state object, the buttons and the routes they post, the poll
// intervals (2 s while a run is active, 30 s otherwise), the hidden line when the area is not there, and the mount in the LIBRARY section.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiereDom } from './support/dom_mock.mjs';
import { zeilenText, baueVorbereitungZeile, POLL_AKTIV_MS, POLL_RUHE_MS } from '../public/browser/vorbereitung_line.js';
import { baueBibliothekAbschnitt } from '../public/browser/sektion_library.js';

const SHA = 'a'.repeat(64);
const JETZT = new Date(2026, 11, 8, 20, 0);
const um = (tag, h, min = 0) => new Date(2026, 11, tag, h, min).toISOString();   // a local time: the line shows local clock times
const auftrag = (o = {}) => ({ offen: 6000, laeuft: 0, fertig: 4210, fehler: 0, ohne_datei: 5, ausgeschlossen: 40, gesamt: 10255, ...o });
const stand = (o = {}) => ({
  ok: true, laeuft: false, einheit: null, lauf: null, auftrag: auftrag(), pause: false, ruhe: null, timer: { geplant: true }, ...o,
});
const lauf = (o = {}) => ({ laeuft: true, nacht: true, aktuell: [{ sha: SHA, titel: 'Song A', stufe: 'inhalt', seit: um(9, 1) }], tempo_s_je_track: 72, ...o });
const aktiv = (o = {}, l = {}) => stand({ laeuft: true, einheit: 'cypherdj-vorbereitung-nacht', lauf: lauf(l), ...o });

const finde = (e, pr) => (pr(e) ? e : (e.kinder ?? []).map((k) => finde(k, pr)).find(Boolean));
const taste = (w, text) => finde(w, (e) => e.textContent === text && e.ereignisse?.click);
const nach = (w, kl) => finde(w, (e) => e.className?.split(' ').includes(kl));
const klick = async (b) => { await b.ereignisse.click[0]({ stopPropagation() {} }); await new Promise((r) => setTimeout(r, 5)); };

test('zeilenText: tracks without a beat are named apart, stay out of the base and are no failure in last night', () => {
  const t = zeilenText(stand({ auftrag: auftrag({ ohne_takt: 12 }) }));
  assert.equal(t.fortschritt, 'Prepared 4,210 of 10,210 · 12 without a beat');
  assert.equal(zeilenText(stand({ auftrag: auftrag({ ohne_takt: 0 }) })).fortschritt, 'Prepared 4,210 of 10,210');
  const n = zeilenText(stand({ lauf: { laeuft: false, aktuell: [], letzte_nacht: { fertig: 1214, fehler: 0, ohne_takt: 9 } } }));
  assert.equal(n.letzte, 'Last run: 1,214 prepared, 0 failed, 9 without a beat');
  assert.equal(n.fehler, 0);
});

test('zeilenText: the progress counts the queue without excluded and unreachable rows', () => {
  const t = zeilenText(stand());
  assert.equal(t.fortschritt, 'Prepared 4,210 of 10,210');
  assert.equal(Math.round(t.balken * 1000), Math.round(4210 / 10210 * 1000));
  const leer = zeilenText(stand({ auftrag: auftrag({ offen: 0, fertig: 0, fehler: 0, laeuft: 0 }) }));
  assert.equal(leer.fortschritt, 'Nothing queued for preparation');
  assert.equal(leer.balken, null);
  assert.equal(zeilenText(stand({ auftrag: auftrag({ offen: 0, laeuft: 0, fertig: 80, fehler: 20 }) })).balken, 0.8);
  const ohneAuftrag = zeilenText(stand({ auftrag: null }));
  assert.doesNotMatch(`${ohneAuftrag.fortschritt} ${ohneAuftrag.status}`, /NaN|null|undefined/);
});

test('zeilenText: while a run is active it names the track, the stage, the jobs and the pace', () => {
  const t = zeilenText(aktiv());
  assert.equal(t.modus, 'laeuft');
  assert.equal(t.status, 'Preparing: Song A (key and chords) · 1 running · about 1.2 min per track');
  const beide = [{ sha: SHA, titel: 'Song A', stufe: 'analyse' }, { sha: 'b'.repeat(64), titel: 'Song B', stufe: 'welle_cue' }];
  const zwei = zeilenText(aktiv({}, { aktuell: beide }));
  assert.equal(zwei.status, 'Preparing: Song A (analysis) · 2 running · about 1.2 min per track');
  const ohneTempo = zeilenText(aktiv({}, { tempo_s_je_track: null }));
  assert.equal(ohneTempo.status, 'Preparing: Song A (key and chords) · 1 running');
  const zwischen = zeilenText(aktiv({}, { aktuell: [] }));
  assert.equal(zwischen.status, 'Preparing · about 1.2 min per track');
  const unbekannt = zeilenText(aktiv({}, { aktuell: [{ sha: SHA, titel: 'X', stufe: 'neue_stufe' }] }));
  assert.match(unbekannt.status, /^Preparing: X \(neue_stufe\)/);
});

test('zeilenText: waiting for music, the pause switch, the idle line with the next start, and last night', () => {
  const musik = zeilenText(aktiv({}, { pause_grund: 'musik' }));
  assert.equal(musik.modus, 'wartet');
  assert.equal(musik.status, 'Waiting: music is playing');
  assert.equal(zeilenText(aktiv({}, { pause_grund: 'kern' })).status, 'Waiting: music is playing');
  assert.equal(zeilenText(aktiv({}, { pause_grund: 'cdj' })).status, 'Waiting: a CDJ export is running');
  const still = zeilenText(stand(), JETZT);
  assert.equal(still.modus, 'bereit');
  assert.equal(still.status, 'Runs while the computer is on');
  assert.equal(zeilenText(stand({ timer: { geplant: false } })).status, 'The automatic run is not installed');
  assert.equal(zeilenText(aktiv({}, { pause_grund: 'messung' })).status, 'Waiting: a measurement or test core is running');
  const pause = zeilenText(stand({ pause: true }));
  assert.equal(pause.modus, 'pause');
  assert.equal(pause.status, 'Paused: no run starts until you resume');
  const nacht = zeilenText(stand({ lauf: { laeuft: false, letzte_nacht: { fertig: 1214, fehler: 3, nacht: true, dauer_s: 25000 }, aktuell: [] } }));
  assert.equal(nacht.letzte, 'Last run: 1,214 prepared, 3 failed');
  assert.equal(nacht.fehler, 3);
  assert.equal(zeilenText(stand({ lauf: { laeuft: false, letzte_nacht: { fertig: 1, fehler: 0 } } })).letzte, 'Last run: 1 prepared, 0 failed');
  assert.equal(zeilenText(aktiv({}, { letzte_nacht: { fertig: 9, fehler: 1 } })).letzte, null);   // not while a run is active
  assert.equal(zeilenText(stand()).letzte, null);
});

test('zeilenText: the morning detail names the duration, the wait for music and the kinds of failure; nothing when the state has none of it', () => {
  const n = (o) => zeilenText(stand({ lauf: { laeuft: false, aktuell: [], letzte_nacht: { fertig: 1214, fehler: 3, ...o } } }));
  assert.equal(n({ dauer_s: 25920, pausiert_s: 1500, gruende: { zeitlimit: 2, RuntimeError: 1 } }).zusatz,
    '7 h 12 min · waited 25 min for music · failed: 2 time limit, 1 RuntimeError');
  assert.equal(n({ dauer_s: 2700, pausiert_s: 59, gruende: {} }).zusatz, '45 min');
  assert.equal(n({ dauer_s: 7200, pausiert_s: 0 }).zusatz, '2 h 0 min');
  assert.equal(n({}).zusatz, null, 'a state of an older runner has no detail');
  assert.equal(n({ dauer_s: 'x', pausiert_s: -5, gruende: { a: 'x', b: 0, c: 1 } }).zusatz, 'failed: 1 c');
  assert.equal(n({ gruende: { a: 5, b: 4, c: 3, d: 2 } }).zusatz, 'failed: 5 a, 4 b, 3 c');
  assert.equal(zeilenText(aktiv({}, { letzte_nacht: { fertig: 9, fehler: 1, dauer_s: 600 } })).zusatz, null);   // not while a run is active
  assert.equal(n({ dauer_s: 600 }).letzte, 'Last run: 1,214 prepared, 3 failed', 'the first line stays as it is');
});

test('zeilenText: a run that the safeguards stopped says so while no run is active (series of failures, changed code)', () => {
  const h = (halt, o = {}) => zeilenText(stand({ lauf: { laeuft: false, aktuell: [], halt, ...o } })).halt;
  assert.equal(h({ art: 'serienfehler', stufe: 'pruefen', grund: 'kein_ergebnis', zahl: 20 }),
    'Stopped: 20 tracks in a row failed in check (no result). They are back in the queue; the cause needs a look.');
  assert.equal(h({ art: 'serienfehler', stufe: 'analyse', grund: 'RuntimeError', zahl: 5 }),
    'Stopped: 5 tracks in a row failed in analysis (RuntimeError). They are back in the queue; the cause needs a look.');
  assert.equal(h({ art: 'code_geaendert' }), 'Stopped: the program was updated during the run. The next run starts with the new version.');
  assert.equal(h({ art: 'unbekannt' }), null, 'an unknown kind says nothing');
  assert.equal(h(null), null);
  assert.equal(h('x'), null);
  assert.equal(h({ art: 'serienfehler', stufe: 'pruefen', grund: 'kein_ergebnis', zahl: 'x' }), null, 'a count that is no number says nothing');
  assert.equal(zeilenText(stand()).halt, null);
  assert.equal(zeilenText(aktiv({}, { halt: { art: 'code_geaendert' } })).halt, null, 'not while a run is active');
});

test('the line draws the stop of the safeguards as its own row and keeps the morning line', mitDom(async () => {
  const halt = { art: 'serienfehler', stufe: 'pruefen', grund: 'kein_ergebnis', zahl: 20 };
  const w = wirt(() => ok(stand({ lauf: { laeuft: false, aktuell: [], halt, letzte_nacht: { fertig: 3, fehler: 0 } } })));
  const v = baueVorbereitungZeile(w, { ohneDom: true, jetzt: () => JETZT, plane: () => 0 });
  await v.lade();
  const zeile = nach(v.wurzel, 'b-vorb-halt');
  assert.ok(zeile, 'the row is there');
  assert.match(finde(zeile, (e) => e.className === 'b-vorb-letzte').textContent, /^Stopped: 20 tracks in a row failed in check/);
  assert.equal(finde(v.wurzel, (e) => e.textContent === 'Last run: 3 prepared, 0 failed') !== undefined, true);
}));

function wirt(zustaende, extra = {}) {
  const w = { gets: [], posts: [], meldungen: [], melde(t, f) { this.meldungen.push([t, f]); } };
  w.holeGet = async (url) => {
    w.gets.push(url);
    if (url.startsWith('/vorbereitung/fehler')) return extra.fehler ?? { status: 200, j: { ok: true, fehler: [], gesamt: 0 } };
    const z = typeof zustaende === 'function' ? zustaende() : zustaende;
    return z;
  };
  w.holeJson = async (url, body) => { w.posts.push([url, body]); return extra.post ? extra.post(url, body) : { status: 200, j: { ok: true } }; };
  return w;
}
function mitDom(fn) {
  return async () => {
    const rueck = installiereDom();
    try { await fn(); } finally { rueck(); }
  };
}
const ok = (j) => ({ status: 200, j });

test('the line shows the texts of the state and posts the right routes', mitDom(async () => {
  let z = stand();
  const w = wirt(() => ok(z));
  const v = baueVorbereitungZeile(w, { ohneDom: true, jetzt: () => JETZT, plane: () => 0 });
  await v.lade();
  assert.equal(nach(v.wurzel, 'b-vorb-fortschritt').textContent, 'Prepared 4,210 of 10,210');
  assert.equal(nach(v.wurzel, 'b-vorb-status').textContent, 'Runs while the computer is on');
  assert.equal(v.wurzel.hidden, false);
  assert.equal(taste(v.wurzel, 'STOP'), undefined);
  await klick(taste(v.wurzel, 'PREPARE NOW'));
  assert.deepEqual(w.posts.pop(), ['/vorbereitung/start', { jetzt: true }]);
  z = aktiv();
  await v.lade();
  assert.match(nach(v.wurzel, 'b-vorb-status').textContent, /^Preparing: Song A/);
  assert.equal(taste(v.wurzel, 'PREPARE NOW'), undefined);
  await klick(taste(v.wurzel, 'STOP'));
  assert.deepEqual(w.posts.pop(), ['/vorbereitung/stopp', {}]);
  await klick(taste(v.wurzel, 'PAUSE'));
  assert.deepEqual(w.posts.pop(), ['/vorbereitung/pause', { an: true }]);
  z = stand({ pause: true });
  await v.lade();
  assert.equal(taste(v.wurzel, 'PAUSE'), undefined);
  await klick(taste(v.wurzel, 'RESUME'));
  assert.deepEqual(w.posts.pop(), ['/vorbereitung/pause', { an: false }]);
  assert.equal(taste(v.wurzel, 'PREPARE NOW'), undefined, 'no start while the pause file is set');
}));

test('STOP says that the automatic run starts again by itself and that PAUSE holds it, on the button and after the click', mitDom(async () => {
  const stopp = async (z, extra) => {
    const w = wirt(() => ok(z), extra);
    const v = baueVorbereitungZeile(w, { ohneDom: true, plane: () => 0 });
    await v.lade();
    const titel = taste(v.wurzel, 'STOP').title;
    await klick(taste(v.wurzel, 'STOP'));
    return { titel, meldungen: w.meldungen };
  };
  const an = await stopp(aktiv());
  assert.match(an.titel, /starts again by itself.*PAUSE/);
  assert.equal(an.meldungen.length, 1);
  assert.match(an.meldungen[0][0], /starts again by itself.*PAUSE/);
  assert.equal(an.meldungen[0][1], false);
  const ohne = await stopp({ ...aktiv(), timer: { geplant: false } });
  assert.doesNotMatch(ohne.titel, /by itself/, 'without an installed automatic run nothing starts again');
  assert.deepEqual(ohne.meldungen, []);
  const nein = await stopp(aktiv(), { post: async () => ({ status: 403, j: { ok: false, text: 'not from here' } }) });
  assert.deepEqual(nein.meldungen, [['not from here', true]]);
}));

test('the button reads the state again after the post; a refusal shows its text and keeps the line', mitDom(async () => {
  let z = stand();
  const w = wirt(() => ok(z), { post: async () => ({ status: 403, j: { ok: false, text: 'this device may not start a run' } }) });
  const v = baueVorbereitungZeile(w, { ohneDom: true, jetzt: () => JETZT, plane: () => 0 });
  await v.lade();
  const vorher = w.gets.length;
  await klick(taste(v.wurzel, 'PREPARE NOW'));
  assert.deepEqual(w.meldungen.pop(), ['this device may not start a run', true]);
  assert.ok(w.gets.length > vorher, 'the state was read again');
  assert.equal(nach(v.wurzel, 'b-vorb-status').textContent, 'Runs while the computer is on');
  const w2 = wirt(() => ok(z), { post: async () => ({ status: 0, j: null }) });
  const v2 = baueVorbereitungZeile(w2, { ohneDom: true, jetzt: () => JETZT, plane: () => 0 });
  await v2.lade();
  await klick(taste(v2.wurzel, 'PREPARE NOW'));
  assert.match(w2.meldungen.pop()[0], /request failed/i);
  z = aktiv();
}));

test('poll intervals: 2 s while a run is active, 30 s otherwise; the chain ends when the section is gone', mitDom(async () => {
  assert.equal(POLL_AKTIV_MS, 2000);
  assert.equal(POLL_RUHE_MS, 30000);
  let z = stand();
  const w = wirt(() => ok(z));
  const plan = [];
  const plane = (fn, ms) => { plan.push([fn, ms]); return plan.length; };
  const v = baueVorbereitungZeile(w, { ohneDom: true, jetzt: () => JETZT, plane, abbrechen: () => {} });
  await v.lade();
  assert.equal(plan.at(-1)[1], 30000);
  z = aktiv();
  await plan.at(-1)[0]();
  assert.equal(plan.at(-1)[1], 2000);
  z = aktiv({}, { pause_grund: 'musik' });
  await plan.at(-1)[0]();
  assert.equal(plan.at(-1)[1], 2000, 'a waiting run is still a run');
  z = stand({ lauf: { laeuft: false, aktuell: [] } });
  await plan.at(-1)[0]();
  assert.equal(plan.at(-1)[1], 30000);
  // a second lade() does not leave two chains behind
  const abgebrochen = [];
  const v2 = baueVorbereitungZeile(w, { ohneDom: true, jetzt: () => JETZT, plane: () => 7, abbrechen: (h) => abgebrochen.push(h) });
  await v2.lade(); await v2.lade();
  assert.deepEqual(abgebrochen, [7]);
  // without ohneDom a detached line stops polling
  const v3 = baueVorbereitungZeile(w, { plane: (fn, ms) => { plan.push([fn, ms]); return 1; }, abbrechen: () => {} });
  const n = plan.length;
  await v3.lade();
  assert.equal(plan.length, n, 'a line that is not in the document schedules nothing');
}));

test('the line is hidden when the area is not there or answers something else', mitDom(async () => {
  const fremde = [{ status: 404, j: null }, { status: 500, j: { ok: false } }, { status: 200, j: { gesamt: 0, treffer: [] } }, { status: 200, j: null }];
  for (const antwort of fremde) {
    const v = baueVorbereitungZeile(wirt(() => antwort), { ohneDom: true, jetzt: () => JETZT, plane: () => 0 });
    await v.lade();
    assert.equal(v.wurzel.hidden, true, JSON.stringify(antwort));
  }
  let kaputt = true;
  const w = wirt(() => (kaputt ? { status: 404, j: null } : ok(stand())));
  const v = baueVorbereitungZeile(w, { ohneDom: true, jetzt: () => JETZT, plane: () => 0 });
  await v.lade();
  kaputt = false;
  await v.lade();
  assert.equal(v.wurzel.hidden, false);
}));

test('last night: SHOW lists the failed tracks as text; a title is never markup', mitDom(async () => {
  const z = stand({ lauf: { laeuft: false, aktuell: [], letzte_nacht: { fertig: 1214, fehler: 3, nacht: true } } });
  const fehler = ok({ ok: true, gesamt: 2, fehler: [
    { material_id: 'a'.repeat(16), titel: '<b>Bad</b> Song', stufe: 'analyse', grund: 'zeitlimit', versuche: 2 },
    { material_id: 'b'.repeat(16), titel: 'Other', stufe: 'inhalt', grund: 'format', versuche: 2 },
  ] });
  const w = wirt(() => ok(z), { fehler });
  const v = baueVorbereitungZeile(w, { ohneDom: true, jetzt: () => JETZT, plane: () => 0 });
  await v.lade();
  assert.equal(nach(v.wurzel, 'b-vorb-letzte').textContent, 'Last run: 1,214 prepared, 3 failed');
  assert.equal(nach(v.wurzel, 'b-vorb-fehler'), undefined);
  const zeige = taste(v.wurzel, 'SHOW');
  await klick(zeige);
  assert.ok(w.gets.some((u) => u.startsWith('/vorbereitung/fehler')));
  const liste = nach(v.wurzel, 'b-vorb-fehler');
  assert.equal(liste.kinder.length, 2);
  const text0 = nach(liste.kinder[0], 'b-text');
  assert.equal(text0.textContent, '<b>Bad</b> Song · analysis · time limit');
  assert.equal(text0.innerHTML, '');
  await klick(taste(v.wurzel, 'HIDE'));
  assert.equal(nach(v.wurzel, 'b-vorb-fehler'), undefined);
  // no failures: no SHOW button
  const w2 = wirt(() => ok(stand({ lauf: { laeuft: false, aktuell: [], letzte_nacht: { fertig: 5, fehler: 0 } } })));
  const v2 = baueVorbereitungZeile(w2, { ohneDom: true, jetzt: () => JETZT, plane: () => 0 });
  await v2.lade();
  assert.equal(taste(v2.wurzel, 'SHOW'), undefined);
}));

test('last night: RETRY puts one failed track back with the flag neu, tells so and reads the list again', mitDom(async () => {
  const z = stand({ lauf: { laeuft: false, aktuell: [], letzte_nacht: { fertig: 10, fehler: 2, nacht: true, dauer_s: 600, gruende: { zeitlimit: 2 } } } });
  let vorhanden = [
    { material_id: 'a'.repeat(16), titel: 'One', stufe: 'analyse', grund: 'zeitlimit', versuche: 2 },
    { material_id: 'b'.repeat(16), titel: 'Two', stufe: 'inhalt', grund: 'format', versuche: 2 },
  ];
  const w = wirt(() => ok(z));
  const hole = w.holeGet;
  w.holeGet = async (url) => {
    if (!url.startsWith('/vorbereitung/fehler')) return hole(url);
    w.gets.push(url);
    return ok({ ok: true, gesamt: vorhanden.length, fehler: vorhanden });
  };
  w.holeJson = async (url, body) => {
    w.posts.push([url, body]);
    if (url === '/vorbereitung/auftrag') vorhanden = vorhanden.filter((f) => !body.material_ids.includes(f.material_id));
    return { status: 200, j: { ok: true, erneut: 1 } };
  };
  const v = baueVorbereitungZeile(w, { ohneDom: true, jetzt: () => JETZT, plane: () => 0 });
  await v.lade();
  assert.equal(nach(v.wurzel, 'b-vorb-nachtzusatz').textContent, '10 min · failed: 2 time limit');
  await klick(taste(v.wurzel, 'SHOW'));
  const knoepfe = [];
  const sammle = (e) => { if (e.textContent === 'RETRY' && e.ereignisse?.click) knoepfe.push(e); (e.kinder ?? []).forEach(sammle); };
  sammle(nach(v.wurzel, 'b-vorb-fehler'));
  assert.equal(knoepfe.length, 2);
  const vorher = w.gets.filter((u) => u.startsWith('/vorbereitung/fehler')).length;
  await klick(knoepfe[1]);
  assert.deepEqual(w.posts.at(-1), ['/vorbereitung/auftrag', { material_ids: ['b'.repeat(16)], prioritaet: 'jetzt', neu: true }]);
  assert.match(w.meldungen.at(-1)[0], /queue/i);
  assert.equal(w.meldungen.at(-1)[1], false);
  assert.ok(w.gets.filter((u) => u.startsWith('/vorbereitung/fehler')).length > vorher, 'the list is read again');
  const rest = nach(v.wurzel, 'b-vorb-fehler');
  assert.equal(rest.kinder.length, 1);
  assert.equal(nach(rest.kinder[0], 'b-text').textContent, 'One · analysis · time limit');
  await klick(taste(v.wurzel, 'RETRY'));
  assert.equal(nach(v.wurzel, 'b-vorb-fehler').kinder[0].textContent, 'No failed tracks');
}));

test('last night: a RETRY that the page refuses shows the reason and keeps the list', mitDom(async () => {
  const z = stand({ lauf: { laeuft: false, aktuell: [], letzte_nacht: { fertig: 1, fehler: 1 } } });
  const fehler = ok({ ok: true, gesamt: 1, fehler: [{ material_id: 'a'.repeat(16), titel: 'One', stufe: 'analyse', grund: 'zeitlimit', versuche: 2 }] });
  const w = wirt(() => ok(z), { fehler });
  w.holeJson = async (url, body) => { w.posts.push([url, body]); return { status: 500, j: { ok: false, text: 'queue not reachable' } }; };
  const v = baueVorbereitungZeile(w, { ohneDom: true, jetzt: () => JETZT, plane: () => 0 });
  await v.lade();
  await klick(taste(v.wurzel, 'SHOW'));
  await klick(taste(v.wurzel, 'RETRY'));
  assert.deepEqual(w.meldungen.at(-1), ['queue not reachable', true]);
  assert.equal(nach(v.wurzel, 'b-vorb-fehler').kinder.length, 1);
}));

test('the LIBRARY section mounts the line and keeps working when the area is absent', mitDom(async () => {
  const roh = globalThis.document.createElement;
  globalThis.document.createElement = (t) => { const e = roh(t); e.style = {}; return e; };
  const bau = (vorb) => {
    const host = {
      meldungen: [], melde() {}, holeJson: async () => ({ status: 200, j: {} }),
      holeGet: async (url) => {
        if (url === '/bibliothek/stand') return ok({ phase: 'ruht', fertig: 0, gesamt: null, letzter_bau: null, fremd: false, leer: false });
        if (url === '/bibliothek/quellen') return ok({ datei: 'b.json', quellen: [{ pfad: '/m', typ: 'auto', fehlt: false }] });
        if (url === '/vorbereitung/stand') return vorb;
        return ok({ gesamt: 0, treffer: [], dateien: [] });
      },
    };
    return baueBibliothekAbschnitt(host, { ohneDom: true });
  };
  const mit = bau(ok(stand()));
  await mit.laden();
  const z = nach(mit.wurzel, 'b-bib-vorbereitung');
  assert.ok(z, 'the line is in the section');
  assert.equal(z.hidden, false);
  assert.equal(nach(z, 'b-vorb-fortschritt').textContent, 'Prepared 4,210 of 10,210');
  const ohne = bau({ status: 404, j: null });
  await ohne.laden();
  assert.equal(nach(ohne.wurzel, 'b-bib-vorbereitung').hidden, true);
}));
