// The controls of the stems place (gaps 2, 15, 16, 33 of the UI gap list): KEY (POST /modul/tonart), FADE OUT (POST /modul/leeren, 0..16 bars),
// SAVE AS MODULE (POST /modul/speichern) and SEPARATE AGAIN (POST /modul/stems, only at an error status). stems_steuerung.js is the pure model and the
// calls (an injected holeJson); stems_view.js draws them. The view runs here against the DOM stand-in (tests/helpers/pages_mock.mjs).
import test, { before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

let M, V, Z, L;   // model, view, page state, live view
const modulGruppe = { id: 'g_m', name: 'Module A', modul: { titel: 'Night Drive', kuenstler: 'X', bpm: 128, tonart: '8A', laenge_beats: 64 } };
const projekt = (extra = {}) => ({
  live: true, rev: 4, spuren: [{ id: 's1', name: 'Loop', art: 'audio', ausgang: { art: 'gruppe', id: 'g_m' }, fader_db: 0 }],
  gruppen: [modulGruppe], plaetze: [{ typ: 'stems', gruppe: 'g_m' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }], ...extra,
});
const stand = (a = {}, extra = {}) => ({ A: { gruppe_id: 'g_m', stems: { stems: 'fertig' }, tonart_abstand: 3, deck_tonart: '11A', deck: 1, ...a }, B: null, C: null, D: null, leeren: {}, blend: {}, ...extra });

before(async () => {
  installiere({ html: '<body><div id="meldung"></div><div id="pult"></div></body>' });
  M = await import('../public/stems_steuerung.js');
  V = await import('../public/stems_view.js');
  Z = await import('../public/page_state.js');
  L = await import('../public/live_view.js');
  V.baueStemsPlaetze();
});
beforeEach(() => {
  attrappe.anrufe.length = 0; attrappe.antworten = { 'GET /modul/stand': { j: stand() }, 'GET /proj/aktuell': { j: { slug: 'live', rev: 4 } } };   // each call reads the stand again and asks for the revision
  Z.$('#meldung').textContent = '';
  setze(projekt(), stand());
});
function setze(p, s, stems = null) {
  L.live.projekt = p; L.live.slug = 'live'; L.live.rev = p?.rev ?? null; L.live.stand = s; L.live.stems = stems; Z.zustand.plaetze = p?.plaetze ?? null;
  V.zeichneStems();
}
const platz = (n = 1) => Z.$(`section.stemsplatz[data-stems="${n}"]`);
const taste = (name, n = 1) => Z.$(`[data-st="${name}"]`, platz(n));
const warte = async () => { for (let i = 0; i < 60; i++) await new Promise((ok) => setImmediate(ok)); };
const posts = () => attrappe.anrufe.filter((a) => a.methode === 'POST').map((a) => [a.url, a.koerper]);

// ---------- the model ----------
test('stemsSteuerung: a place without a module group has no controls', () => {
  assert.equal(M.stemsSteuerung(null, {}, null, 1), null, 'no project');
  assert.equal(M.stemsSteuerung({ live: true, gruppen: [] }, {}, null, 1), null, 'a live project that has no places yet');
  assert.equal(M.stemsSteuerung(projekt({ plaetze: [{ typ: 'leer' }, {}, {}, {}] }), stand(), null, 1), null, 'not a stems place');
  assert.equal(M.stemsSteuerung(projekt({ gruppen: [{ id: 'g_m', name: 'Plain group' }] }), stand(), null, 1), null, 'a group that is no module');
});

test('stemsSteuerung: the place n is the container slot A..D', () => {
  const p = projekt({ plaetze: [{ typ: 'leer' }, { typ: 'stems', gruppe: 'g_m' }, { typ: 'leer' }, { typ: 'leer' }] });
  assert.equal(M.stemsSteuerung(p, stand(), null, 2).slot, 'B');
  assert.equal(M.stemsSteuerung(projekt(), stand(), null, 1).slot, 'A');
  assert.equal(M.stemsSteuerung(projekt(), stand(), null, 1).gruppeId, 'g_m');
});

test('stemsSteuerung: KEY is the tonartAnsicht model; off when the key is known and equal or unknown', () => {
  assert.deepEqual([M.stemsSteuerung(projekt(), stand(), null, 1).key.text, M.stemsSteuerung(projekt(), stand(), null, 1).key.aus], ['KEY +3', false]);
  assert.equal(M.stemsSteuerung(projekt(), stand({ tonart_abstand: 0 }), null, 1).key.aus, true);
  assert.equal(M.stemsSteuerung(projekt(), stand({ tonart_abstand: null, tonart_grund: 'kein_deck' }), null, 1).key.aus, true);
});

test('stemsSteuerung: SEPARATE AGAIN shows only at an error status (failed or never separated), never while it runs or when it is done', () => {
  const sicht = (a) => M.stemsSteuerung(projekt(), stand(a), null, 1).neuTrennen.sichtbar;
  assert.equal(sicht({ stems: { stems: 'fehler', grund: 'audio_fehlt', text: 'the loop was not decoded' } }), true);
  assert.equal(sicht({ stems: { stems: 'fehler', grund: 'unbekannt', text: 'never separated in this session' } }), true, 'the server reports a restart this way and names /modul/stems as the retry');
  assert.equal(sicht({ stems: { stems: 'fertig' } }), false);
  assert.equal(sicht({ stems: { stems: 'wartet' } }), false);
  assert.equal(sicht({ stems: { stems: 'laeuft', auftrag_id: 3 } }), false);
  const mitStems = projekt({ gruppen: [modulGruppe, { id: 'g_d', name: 'Drums', ausgang: { art: 'gruppe', id: 'g_m' } }],
    spuren: [{ id: 's9', name: 'Drums', art: 'audio', ausgang: { art: 'gruppe', id: 'g_d' }, fader_db: 0 }] });
  assert.equal(M.stemsSteuerung(mitStems, stand({ stems: { stems: 'fehler', grund: 'unbekannt' } }), null, 1).neuTrennen.sichtbar, false, 'the project holds the stems: they are there');
});

test('stemsSteuerung: the status line names the module and the state; a running fade-out is shown and blocks a second one', () => {
  const s = M.stemsSteuerung(projekt(), stand({ stems: { stems: 'fehler', text: 'the GPU is busy' } }), null, 1);
  assert.match(s.status.text, /Night Drive/);
  assert.match(s.status.text, /the GPU is busy/);
  assert.equal(s.status.art, 'fehler');
  const r = M.stemsSteuerung(projekt(), stand({}, { leeren: { A: { zustand: 'rampe', takte: 4 } } }), null, 1);
  assert.equal(r.leeren.laeuft, true);
  assert.match(r.status.text, /FADING OUT 4 bars/);
  assert.equal(M.stemsSteuerung(projekt(), stand({}, { leeren: { A: { zustand: 'fehler', takte: 4, text: 'the clock stopped' } } }), null, 1).leeren.laeuft, false);
});

test('FADE_TAKTE are the bar counts the server accepts', () => { assert.deepEqual(M.FADE_TAKTE, [0, 1, 2, 4, 8, 16]); });

test('the calls: each posts its route with the arguments of the server and reports in words', async () => {
  const gesendet = [];
  const hole = (antwort) => async (weg, d) => { gesendet.push([weg, d]); return antwort; };
  assert.deepEqual(await M.passeTonartAn(hole({ status: 200, j: { abstand: 3, bewegt: 3, deck_tonart: '11A' } }), 'A'), { ok: true, text: 'Module A adapted to 11A: +3 semitones' });
  assert.deepEqual(await M.passeTonartAn(hole({ status: 200, j: { abstand: 0, bewegt: 0, deck_tonart: '8A' } }), 'A'), { ok: true, text: 'Module A is already in key with 8A' });
  assert.deepEqual(await M.passeTonartAn(hole({ status: 409, j: { fehler: 'kein_deck' } }), 'B'), { ok: false, text: 'KEY refused: kein_deck' });
  assert.deepEqual(await M.blendeAus(hole({ status: 200, j: { zustand: 'rampe' } }), 'A', 4), { ok: true, text: 'Module A fades out over 4 bars' });
  assert.deepEqual(await M.blendeAus(hole({ status: 200, j: { zustand: 'fertig' } }), 'A', 0), { ok: true, text: 'Module A cleared' });
  assert.deepEqual(await M.sichereModul(hole({ status: 200, j: { modul_id: 'm_1' } }), 'g_m'), { ok: true, text: 'Module saved (m_1)' });
  assert.match((await M.sichereModul(hole({ status: 200, j: { modul_id: 'm_1', audio_fehlt: ['a.wav'] } }), 'g_m')).text, /audio missing/);
  assert.deepEqual(await M.trenneNeu(hole({ status: 200, j: {} }), 'A'), { ok: true, text: 'Separating the stems of module A again' });
  assert.deepEqual(await M.trenneNeu(hole({ status: 409, j: { fehler: 'stems_laeuft', text: 'busy' } }), 'A'), { ok: false, text: 'SEPARATE AGAIN refused: busy' });
  assert.deepEqual(gesendet.map((g) => g[0]).filter((w, i, a) => a.indexOf(w) === i), ['/modul/tonart', '/modul/leeren', '/modul/speichern', '/modul/stems']);
  assert.deepEqual(gesendet[0], ['/modul/tonart', { slot: 'A' }]);
  assert.deepEqual(gesendet.find((g) => g[0] === '/modul/leeren'), ['/modul/leeren', { slot: 'A', takte: 4 }]);
  assert.deepEqual(gesendet.find((g) => g[0] === '/modul/speichern'), ['/modul/speichern', { gruppe_id: 'g_m' }]);
});

// ---------- the view ----------
test('the controls draw once per module place: KEY shows the distance, the others carry their words', () => {
  assert.equal(taste('key').textContent, 'KEY +3');
  assert.equal(taste('key').disabled, false);
  assert.equal(taste('ausblenden').textContent, 'FADE OUT');
  assert.equal(taste('speichern').textContent, 'SAVE AS MODULE');
  assert.equal(taste('neu-trennen').hidden, true, 'stems are ready: no SEPARATE AGAIN');
  for (const n of ['key', 'ausblenden', 'speichern', 'neu-trennen']) assert.ok(taste(n).classList.contains('tb'), `${n} is a master key (.tb)`);
});

test('the controls hide for a stems group that is no module and for an empty place', () => {
  setze(projekt({ gruppen: [{ id: 'g_m', name: 'Plain' }] }), stand());
  assert.equal(Z.$('.st-steuer', platz()).hidden, true);
  setze(projekt(), stand());
  assert.equal(Z.$('.st-steuer', platz()).hidden, false);
});

test('KEY: the click posts /modul/tonart for the slot, the key follows the new distance', async () => {
  attrappe.antworten['POST /modul/tonart'] = { j: { abstand: 3, bewegt: 3, deck_tonart: '11A' } };
  attrappe.antworten['GET /modul/stand'] = { j: stand({ tonart_abstand: 0 }) };
  taste('key').click();
  await warte();
  assert.deepEqual(posts()[0], ['/modul/tonart', { slot: 'A' }]);
  assert.match(Z.$('#meldung').textContent, /adapted to 11A: \+3 semitones/);
  assert.equal(taste('key').textContent, 'KEY 0', 'the stand is read again after the call');
  assert.equal(taste('key').disabled, true);
});

test('KEY is disabled when there is nothing to adapt, and says why', () => {
  setze(projekt(), stand({ tonart_abstand: null, tonart_grund: 'kein_deck' }));
  assert.equal(taste('key').disabled, true);
  assert.match(taste('key').title, /kein_deck/);
});

test('KEY: a refusal of the server is shown as a refusal', async () => {
  attrappe.antworten['POST /modul/tonart'] = { code: 409, j: { fehler: 'tonart_unbekannt' } };
  taste('key').click();
  await warte();
  assert.match(Z.$('#meldung').textContent, /KEY refused: tonart_unbekannt/);
  assert.equal(Z.$('#meldung').classList.contains('fehler'), true);
});

test('FADE OUT: the chips choose the bars (default 4), the key posts /modul/leeren with them', async () => {
  const chips = Z.$$('[data-st-takte]', platz());
  assert.deepEqual(chips.map((c) => c.textContent), ['0', '1', '2', '4', '8', '16']);
  assert.deepEqual(chips.filter((c) => c.classList.contains('an')).map((c) => c.textContent), ['4']);
  taste('ausblenden').click();
  await warte();
  assert.deepEqual(posts()[0], ['/modul/leeren', { slot: 'A', takte: 4 }]);
  attrappe.anrufe.length = 0;
  chips[4].click();
  taste('ausblenden').click();
  await warte();
  assert.deepEqual(posts()[0], ['/modul/leeren', { slot: 'A', takte: 8 }]);
  attrappe.anrufe.length = 0;
  chips[0].click();
  taste('ausblenden').click();
  await warte();
  assert.deepEqual(posts()[0], ['/modul/leeren', { slot: 'A', takte: 0 }], '0 clears at once');
});

test('FADE OUT: while a fade runs the key waits and the status says so', () => {
  setze(projekt(), stand({}, { leeren: { A: { zustand: 'rampe', takte: 8 } } }));
  assert.equal(taste('ausblenden').disabled, true);
  assert.match(Z.$('.st-status', platz()).textContent, /FADING OUT 8 bars/);
  setze(projekt(), stand());
  assert.equal(taste('ausblenden').disabled, false);
});

test('modulStandNach: the fade-out events of the server join the stand without dropping the slots, the blend or the fade of another slot', async () => {
  const { modulStandNach } = await import('../public/live_module.js');
  const alt = stand({}, { leeren: { B: { zustand: 'fertig', takte: 1 } }, blend: { A: { drums: 0.5 } } });
  const neu = modulStandNach(alt, { leeren: { A: { zustand: 'rampe', takte: 2 } } });
  assert.equal(neu.leeren.A.zustand, 'rampe');
  assert.equal(neu.leeren.B.zustand, 'fertig', 'the other slot stays');
  assert.equal(neu.A.gruppe_id, 'g_m', 'the slots stay');
  assert.deepEqual(neu.blend, { A: { drums: 0.5 } });
  const mitSlots = modulStandNach(alt, { stand: { A: { gruppe_id: 'g_x' }, B: null, C: null, D: null } });
  assert.equal(mitSlots.A.gruppe_id, 'g_x', 'a slots event replaces the slots');
  assert.equal(mitSlots.leeren.A, undefined);
  assert.equal(mitSlots.leeren.B.zustand, 'fertig', 'and keeps the fade-out and blend state of the page');
  assert.deepEqual(mitSlots.blend, { A: { drums: 0.5 } });
  assert.deepEqual(modulStandNach(undefined, { leeren: { A: { zustand: 'rampe', takte: 1 } } }).leeren.A, { zustand: 'rampe', takte: 1 });
  setze(projekt(), neu);
  assert.equal(taste('ausblenden').disabled, true, 'the view follows');
});

test('SAVE AS MODULE: posts /modul/speichern with the top group and reports the id', async () => {
  attrappe.antworten['POST /modul/speichern'] = { j: { modul_id: 'm_42', pfad: '/x' } };
  taste('speichern').click();
  await warte();
  assert.deepEqual(posts()[0], ['/modul/speichern', { gruppe_id: 'g_m' }]);
  assert.match(Z.$('#meldung').textContent, /Module saved \(m_42\)/);
});

test('SEPARATE AGAIN: only at an error status; the click posts /modul/stems for the slot', async () => {
  setze(projekt(), stand({ stems: { stems: 'fehler', grund: 'audio_fehlt', text: 'the loop was not decoded' } }));
  assert.equal(taste('neu-trennen').hidden, false);
  assert.match(Z.$('.st-status', platz()).textContent, /the loop was not decoded/);
  taste('neu-trennen').click();
  await warte();
  assert.deepEqual(posts()[0], ['/modul/stems', { slot: 'A' }]);
  setze(projekt(), stand({ stems: { stems: 'laeuft', auftrag_id: 1 } }), { zustand: 'laeuft', auftrag_id: 1, prozent: 40 });
  assert.equal(taste('neu-trennen').hidden, true, 'hidden again while it runs');
  assert.match(Z.$('.st-status', platz()).textContent, /SEPARATING 40 %/);
});

test('a place 2 module talks to slot B', async () => {
  const p = projekt({ plaetze: [{ typ: 'leer' }, { typ: 'stems', gruppe: 'g_m' }, { typ: 'leer' }, { typ: 'leer' }] });
  setze(p, { ...stand(), A: null, B: stand().A });
  taste('key', 2).click();
  await warte();
  assert.deepEqual(posts()[0], ['/modul/tonart', { slot: 'B' }]);
});

// ---------- BLEND (UI gap: POST /modul/blend, a slider per stem with a new instrument path) ----------
const mitPfad = (blend = 0.25, extra = {}) => projekt({
  gruppen: [modulGruppe,
    { id: 'g_d', name: 'Drums', ausgang: { art: 'gruppe', id: 'g_m' }, blend },
    { id: 'g_v', name: 'Vocals', ausgang: { art: 'gruppe', id: 'g_m' } }],
  spuren: [
    { id: 's_do', name: 'Drums', art: 'audio', ausgang: { art: 'gruppe', id: 'g_d' }, fader_db: 0 },
    { id: 's_dn', name: 'Drums 909', art: 'instrument', ausgang: { art: 'gruppe', id: 'g_d' }, fader_db: -60 },
    { id: 's_vo', name: 'Vocals', art: 'audio', ausgang: { art: 'gruppe', id: 'g_v' }, fader_db: 0 }],
  ...extra,
});
const regler = (stem = 'drums', n = 1) => Z.$(`[data-st="blend"][data-stem="${stem}"]`, platz(n));

test('stemsSteuerung: blend rows only for the stems that have a new path; a running ramp is marked', () => {
  assert.deepEqual(M.stemsSteuerung(projekt(), stand(), null, 1).blend, [], 'no stem group: no rows');
  const s = M.stemsSteuerung(mitPfad(), stand(), null, 1);
  assert.deepEqual(s.blend, [{ stem: 'drums', name: 'Drums', wert: 0.25, laeuft: false }], 'Vocals has no new path: no row');
  const l = M.stemsSteuerung(mitPfad(), stand({}, { blend: { A: { drums: { zustand: 'rampe', stem: 'drums', wert: 1, takte: 4 } } } }), null, 1);
  assert.equal(l.blend[0].laeuft, true);
  const fertig = M.stemsSteuerung(mitPfad(), stand({}, { blend: { A: { drums: { zustand: 'fertig' } } } }), null, 1);
  assert.equal(fertig.blend[0].laeuft, false);
});

test('BLEND_TAKTE are the bar counts the server accepts', () => { assert.deepEqual(M.BLEND_TAKTE, [0, 1, 2, 4, 8, 16]); });

test('setzeBlend: posts /modul/blend with the slot, the stem and the value; the bars only when there is a ramp', async () => {
  const gesendet = [];
  const hole = (antwort) => async (weg, d) => { gesendet.push([weg, d]); return antwort; };
  assert.deepEqual(await M.setzeBlend(hole({ status: 200, j: { zustand: 'fertig', blend: 0.7 } }), 'A', 'drums', 0.7, 0), { ok: true, text: 'Drums of module A blended to 70% new' });
  assert.deepEqual(await M.setzeBlend(hole({ status: 200, j: { zustand: 'rampe' } }), 'B', 'bass', 1, 4), { ok: true, text: 'Bass of module B blends to 100% new over 4 bars' });
  assert.deepEqual(await M.setzeBlend(hole({ status: 409, j: { fehler: 'kein_neuer_pfad' } }), 'A', 'drums', 0.5, 0), { ok: false, text: 'BLEND refused: kein_neuer_pfad' });
  assert.deepEqual(gesendet[0], ['/modul/blend', { slot: 'A', stem: 'drums', wert: 0.7 }]);
  assert.deepEqual(gesendet[1], ['/modul/blend', { slot: 'B', stem: 'bass', wert: 1, takte: 4 }]);
});

test('BLEND view: a slider per stem with a new path, its position is the blend, nothing for a module without one', () => {
  assert.equal(Z.$('[data-st="blend"]', platz()), null, 'no new path, no slider');
  setze(mitPfad(0.25), stand());
  assert.equal(regler().tagName, 'INPUT');
  assert.equal(regler().value, '25');
  assert.equal(Z.$('.st-blend-wert', platz()).textContent, '25%');
  assert.equal(regler('vocals'), null);
  setze(mitPfad(0.8), stand());
  assert.equal(regler().value, '80', 'the slider follows the project');
  assert.equal(Z.$('.st-blend', platz()).hidden, false);
});

test('BLEND: moving the slider posts /modul/blend once (at once, bars 0), the chips choose a ramp', async () => {
  setze(mitPfad(0.25), stand());
  attrappe.antworten['POST /modul/blend'] = { j: { zustand: 'fertig', blend: 0.6 } };
  regler().value = '60'; regler().dispatch('change');
  await warte();
  assert.deepEqual(posts().find((p) => p[0] === '/modul/blend'), ['/modul/blend', { slot: 'A', stem: 'drums', wert: 0.6 }]);
  assert.match(Z.$('#meldung').textContent, /Drums of module A blended to 60% new/);
  attrappe.anrufe.length = 0;
  Z.$('[data-st-blend-takte="4"]', platz()).click();
  regler().value = '100'; regler().dispatch('change');
  await warte();
  assert.deepEqual(posts().find((p) => p[0] === '/modul/blend'), ['/modul/blend', { slot: 'A', stem: 'drums', wert: 1, takte: 4 }]);
});

test('BLEND: while a ramp runs the slider waits; a refusal is shown as a refusal', async () => {
  setze(mitPfad(0.25), stand({}, { blend: { A: { drums: { zustand: 'rampe' } } } }));
  assert.equal(regler().disabled, true);
  setze(mitPfad(0.25), stand());
  assert.equal(regler().disabled, false);
  attrappe.antworten['POST /modul/blend'] = { code: 409, j: { fehler: 'rampe_laeuft' } };
  Z.$('[data-st-blend-takte="0"]', platz()).click();
  regler().value = '90'; regler().dispatch('change');
  await warte();
  assert.match(Z.$('#meldung').textContent, /BLEND refused: rampe_laeuft/);
});

test('modulStandNach: the blend events of the server join the stand (a ramp runs, then it is done)', async () => {
  const { modulStandNach } = await import('../public/live_module.js');
  const alt = stand({}, { blend: { A: { bass: { zustand: 'fertig' } } } });
  const neu = modulStandNach(alt, { blend: { A: { drums: { zustand: 'rampe', takte: 4 } } } });
  assert.equal(neu.blend.A.drums.zustand, 'rampe');
  assert.equal(neu.blend.A.bass.zustand, 'fertig', 'another stem of the slot stays');
  const ende = modulStandNach(neu, { blend: { A: { drums: { zustand: 'fertig' } } } });
  assert.equal(ende.blend.A.drums.zustand, 'fertig');
  assert.equal(ende.A.gruppe_id, 'g_m', 'the slots stay');
  assert.equal(modulStandNach(undefined, { blend: { B: { bass: { zustand: 'rampe' } } } }).blend.B.bass.zustand, 'rampe');
});
