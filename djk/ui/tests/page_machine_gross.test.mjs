// Machine pop-up: the full frame above the DJ view (track select, face slot), shared page state with the place, events, close behaviour.
// Runs the real page (app.js with index.html) on the DOM stand-in; fake fetch, no studio port. Elements are compared with `a === b`, never with assert.equal.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe, sendeStrom } from './helpers/pages_mock.mjs';
import { voll } from './helpers/places.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const zelle = (n) => ({ id: `z${n}`, name: `cell ${n}`, farbe: n, laenge_beats: 4 });
const lauf = (extra = {}) => ({ muster: 1, ab_beat: 8, wartend: null, durchlauf: 0, ...extra });
const spur = (n) => ({ spur_id: `s${n}`, name: `T${n}`, zellen: [zelle(n), null, zelle(3), ...Array(13).fill(null)] });
const rb = () => ({ gruppe_id: 'g1', typ: 'rb338', raster: 'takt', swing: 0, perform: false, laenge_steps: 16, fill: 0, lauf: lauf(), spuren: [spur(1)] });
const takt = () => ({ gruppe_id: 'g2', typ: 'takt16', raster: '1', swing: 0, perform: false, laenge_steps: 16, fill: 0, lauf: lauf(), spuren: Array.from({ length: 16 }, (_, i) => spur(i + 1)) });
let stand, standNr = 0;
const LAGE = [{ typ: 'maschine', gruppe: 'g1' }, { typ: 'maschine', gruppe: 'g2' }, { typ: 'leer' }, { typ: 'leer' }];
const warte = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const frisch = () => { attrappe.anrufe.length = 0; };
const posts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url !== '/controller/fokus').map((a) => [a.url, a.koerper]);
const fokusPosts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/controller/fokus').map((a) => a.koerper);
const platzKnoten = (n) => attrappe.body.querySelectorAll(`section.maschplatz[data-maschine="${n}"]`)[0];
const gross = (n) => platzKnoten(n).querySelectorAll('button.ma-gross')[0];
const overlays = () => attrappe.body.querySelectorAll('.ma-overlay');
const panel = () => attrappe.body.querySelectorAll('.ma-panel')[0];
const pq = (s) => panel().querySelectorAll(s);
let dokTasten, ansicht, platz, zustand, live, fokusSender;
const taste = (key) => { for (const f of [...dokTasten]) f({ key, target: attrappe.body, preventDefault() {}, stopPropagation() {} }); };

before(async () => {
  stand = { 1: rb(), 2: takt(), 3: null, 4: null };
  installiere({
    html: fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8'),
    antworten: {
      'GET /bestand': { j: [] }, 'GET /loops': { j: [] },
      'GET /lage': () => ({ j: { plaetze: voll(LAGE), container: [{ art: 'modul' }, { art: 'player' }, { art: 'leer' }, { art: 'modul' }] } }),
      'GET /maschine/stand': () => { standNr++; return { j: stand }; },
      'POST /maschine/start': { j: { ok: true } }, 'POST /maschine/stopp': { j: { ok: true } }, 'POST /maschine/muster': { j: { ok: true } },
    },
  });
  dokTasten = new Set();
  document.addEventListener = (art, f) => { if (art === 'keydown') dokTasten.add(f); };
  document.removeEventListener = (art, f) => { if (art === 'keydown') dokTasten.delete(f); };
  const El = attrappe.body.constructor;
  if (!('cells' in El.prototype)) Object.defineProperty(El.prototype, 'cells', { get() { return this.children.filter((c) => typeof c !== 'string'); } });
  await import('../public/app.js');
  zustand = (await import('../public/page_state.js')).zustand;
  live = (await import('../public/live_view.js')).live;
  ansicht = await import('../public/slots_view.js');
  platz = await import('../public/maschine/platz.js');
  fokusSender = (await import('../public/controller_fokus.js')).fokus;
  zustand.regler = {};
  live.projekt = { gruppen: [{ id: 'g1', name: 'Drums', maschine: { typ: 'rb338', raster: 'takt' } }, { id: 'g2', name: 'Lead', maschine: { typ: 'takt16', raster: '1' } }],
    spuren: Array.from({ length: 16 }, (_, i) => ({ id: `t${i + 1}`, nr: i + 1, ausgang: { art: 'gruppe', id: 'g2' }, mzellen: Array(16).fill(null), geraet: { art: 'intern', name: 'bk', graph: 'takt-stimme', parameter: {} } })) };
  await ansicht.holeLage();
  await warte();
});

test('the ⤢ key of place 1 opens one overlay for machine 1; a second click opens no second', async () => {
  const b = gross(1);
  assert.ok(b !== undefined && !b.hidden, 'the key shows once the hook is set');
  const vorher = dokTasten.size;
  b.click(); await warte();
  assert.equal(overlays().length, 1);
  assert.equal(panel().getAttribute('role'), 'dialog');
  assert.equal(panel().getAttribute('aria-modal'), 'true');
  assert.equal(panel().getAttribute('aria-label'), 'Machine A');
  assert.equal(dokTasten.size, vorher + 1, 'one key listener while open');
  b.click(); await warte();
  assert.equal(overlays().length, 1, 'still one');
  assert.equal(pq('button.ma-muster').length, 16, 'the full frame has the bank');
  assert.equal(pq('button.ma-gross')[0].hidden, true, 'no ⤢ inside the pop-up');
});

test('Esc closes and removes the key listener; the x key and a click outside the panel close too', async () => {
  const vorher = dokTasten.size - 1;
  taste('Escape');
  assert.equal(overlays().length, 0);
  assert.equal(dokTasten.size, vorher, 'the listener is gone');
  gross(1).click(); await warte();
  pq('button.ma-zu')[0].click();
  assert.equal(overlays().length, 0);
  assert.equal(dokTasten.size, vorher);
  gross(1).click(); await warte();
  const o = overlays()[0];
  o.dispatch('click', { target: panel() });
  assert.equal(overlays().length, 1, 'a click inside the panel keeps it open');
  o.dispatch('click', { target: o });
  assert.equal(overlays().length, 0, 'a click on the overlay outside the panel closes');
  assert.equal(dokTasten.size, vorher);
});

test('rb338 shows no track keys and the RB-338 face in the face slot', async () => {
  gross(1).click(); await warte();
  assert.equal(pq('button.ma-spur').length, 0);
  assert.ok(pq('.ma-spuren')[0].hidden);
  assert.equal(pq('.ma-face .rb-face').length, 1, 'the RB-338 face fills the slot');
  assert.equal(pq('.ma-face button.rb-schritt').length, 16);
  taste('Escape');
});

test('takt16 shows 16 track keys; a key selects the track; the face slot holds the TAKT face', async () => {
  gross(2).click(); await warte();
  const t = pq('button.ma-spur');
  assert.equal(t.length, 16);
  assert.equal(t[0].textContent, 'T1');
  assert.equal(t[4].title, 'B.5');
  assert.ok(t[0].classList.contains('an'), 'track 1 is the default');
  t[4].click();
  assert.ok(pq('button.ma-spur')[4].classList.contains('an'));
  assert.ok(!pq('button.ma-spur')[0].classList.contains('an'));
  assert.equal(platz.maschinenSeite(2).spur, 5, 'the track is page state of the place');
  assert.equal(pq('.ma-face button.tk-trig').length, 16);
  taste('Escape');
});

test('pattern keys of the pop-up behave as on the place and share the edit pattern with it', async () => {
  gross(1).click(); await warte();
  frisch();
  pq('button.ma-muster[data-muster="3"]')[0].click(); await warte();
  assert.deepEqual(posts(), [['/maschine/start', { platz: 1, muster: 3 }]]);
  assert.ok(platzKnoten(1).querySelectorAll('button.ma-muster[data-muster="3"]')[0].classList.contains('bearbeitet'), 'the place follows');
  frisch();
  pq('button.ma-muster[data-muster="2"]')[0].click(); await warte();
  assert.deepEqual(posts(), [], 'an empty pattern only selects');
  assert.ok(pq('button.ma-muster[data-muster="2"]')[0].classList.contains('bearbeitet'));
  taste('Escape');
  gross(1).click(); await warte();
  assert.ok(pq('button.ma-muster[data-muster="2"]')[0].classList.contains('bearbeitet'), 'opening keeps the edit pattern');
  frisch();
  pq('button.ma-stopp')[0].click(); await warte();
  assert.deepEqual(posts(), [['/maschine/stopp', { platz: 1 }]], 'the write goes through the place chain');
  taste('Escape');
});

test('a run state event relights the bank row of the pop-up without a request', async () => {
  gross(1).click(); await warte();
  assert.ok(pq('button.ma-muster[data-muster="1"]')[0].classList.contains('spielt'));
  frisch();
  sendeStrom('maschine', { platz: 1, lauf: lauf({ muster: 3 }) }); await warte();
  assert.ok(pq('button.ma-muster[data-muster="3"]')[0].classList.contains('spielt'));
  assert.ok(!pq('button.ma-muster[data-muster="1"]')[0].classList.contains('spielt'));
  assert.deepEqual(attrappe.anrufe.filter((a) => a.url === '/maschine/stand'), [], 'no stand read');
  taste('Escape');
});

test('closing during a pending stand read leaves no node and no hook', async () => {
  let frei; const bremse = new Promise((ok) => { frei = ok; });
  const echt = globalThis.fetch;
  let haengt = 0;
  globalThis.fetch = async (url, opt) => { if (String(url) === '/maschine/stand') { haengt++; await bremse; } return echt(url, opt); };
  const n0 = standNr;
  gross(1).click();
  await warte();
  assert.equal(overlays().length, 1);
  assert.equal(haengt, 1, 'opening started a stand read, still pending');
  taste('Escape');
  frei(); await warte();
  globalThis.fetch = echt;
  assert.ok(standNr > n0, 'the read finished after the close');
  assert.equal(overlays().length, 0);
  assert.equal(attrappe.body.querySelectorAll('.ma-panel').length, 0);
  sendeStrom('maschine', { platz: 1, lauf: lauf({ muster: 2 }) }); await warte();
  assert.equal(overlays().length, 0, 'an event after the close builds nothing');
});

test('live knob turns of the pop-up go to POST /maschine/live with place, track and param (RB-338: track 1; TAKT: the selected track and k<n>)', async () => {
  attrappe.antworten['POST /maschine/live'] = { j: { ok: true } };
  attrappe.antworten['GET /graphen/panel'] = () => ({ j: {
    panel: { pages: [{ id: 'fltr', title: 'FLTR' }], sections: [{ id: 's', page: 'fltr', controls: [{ id: 'c', type: 'knob', label: 'Drive', bind: { param: 'k11' } }] }] },
    regler: { 11: { rastet: 1, vorgabe: 0.3 } } } });
  (await import('../public/maschine/bar.js')).vergissPanel();
  const lives = () => attrappe.anrufe.filter((a) => a.url === '/maschine/live').map((a) => a.koerper);
  gross(1).click(); await warte();
  frisch();
  const rk = pq('.rb-knopf[data-regler="cutoff"]')[0];
  rk.dispatch('pointerdown', { clientY: 100, pointerId: 1 }); rk.dispatch('pointermove', { clientY: 80 }); rk.dispatch('pointerup', {}); await warte();
  assert.equal(lives().length, 1);
  assert.deepEqual({ ...lives()[0], wert: undefined }, { platz: 1, spur: 1, param: 'cutoff', wert: undefined });
  assert.ok(lives()[0].wert > 0 && lives()[0].wert <= 1);
  taste('Escape');
  gross(2).click(); await warte();
  pq('button.ma-spur')[4].click();
  frisch();
  const tk = pq('.tk-knopf[data-regler="k11"]')[0];
  tk.dispatch('pointerdown', { clientY: 100, pointerId: 1 }); tk.dispatch('pointermove', { clientY: 80 }); tk.dispatch('pointerup', {}); await warte();
  assert.equal(lives().length, 1);
  assert.deepEqual({ ...lives()[0], wert: undefined }, { platz: 2, spur: 5, param: 'k11', wert: undefined });
  taste('Escape');
});

test('the pop-up takes the page keys while open; a project event does not redraw the face before the live project was read again', async () => {
  const { istGrossOffen } = await import('../public/seitenrahmen.js');
  const { zeichneLive } = await import('../public/live_view.js');
  assert.ok(!istGrossOffen());
  gross(1).click(); await warte();
  assert.ok(istGrossOffen(), 'the document key handler stands down like for the loop deck pop-up');
  const gruppe = () => pq('.ma-gruppe')[0].textContent;
  assert.equal(gruppe(), 'Drums');
  const alt = live.projekt;
  live.projekt = { ...alt, gruppen: [{ id: 'g1', name: 'Renamed', maschine: { typ: 'rb338', raster: 'takt' } }, alt.gruppen[1]] };
  sendeStrom('maschine', { platz: 1, rev: 99 });
  assert.equal(gruppe(), 'Drums', 'no redraw from the event itself');
  zeichneLive();
  assert.equal(gruppe(), 'Renamed', 'the redraw follows the re-read of the live project');
  taste('Escape');
  assert.ok(!istGrossOffen(), 'closing gives the keys back');
  live.projekt = alt; await warte();
});

test('TO STUDIO: name prompt, one POST /maschine/ins_studio, one line; the pop-up stays open and nothing else is sent', async () => {
  const meldung = () => attrappe.body.querySelectorAll('#meldung')[0].textContent;
  attrappe.antworten['POST /maschine/ins_studio'] = (k) => ({ j: { ok: true, slug: 'm1', name: k.name ?? 'Machine B TAKT-16' } });
  gross(2).click(); await warte();
  assert.equal(pq('button.ma-studio').length, 1);
  assert.equal(pq('button.ma-studio')[0].textContent, 'TO STUDIO');
  frisch();
  globalThis.prompt = () => '  My Hats ';
  pq('button.ma-studio')[0].click(); await warte();
  assert.deepEqual(posts(), [['/maschine/ins_studio', { platz: 2, name: 'My Hats' }]]);
  assert.equal(meldung(), 'Copied to the studio as My Hats; open it from the shelf');
  assert.equal(overlays().length, 1, 'the DJ view stays, the pop-up is still open');
  frisch();
  globalThis.prompt = () => '';
  pq('button.ma-studio')[0].click(); await warte();
  assert.deepEqual(posts(), [['/maschine/ins_studio', { platz: 2 }]], 'empty name: the server takes the default name');
  assert.equal(meldung(), 'Copied to the studio as Machine B TAKT-16; open it from the shelf');
  frisch();
  globalThis.prompt = () => null;
  pq('button.ma-studio')[0].click(); await warte();
  assert.deepEqual(posts(), [], 'cancel sends nothing');
  attrappe.antworten['POST /maschine/ins_studio'] = { code: 409, j: { fehler: 'maschine_fehlt', text: 'place 2 holds no machine' } };
  globalThis.prompt = () => '';
  pq('button.ma-studio')[0].click(); await warte();
  assert.equal(meldung(), 'TO STUDIO refused: place B holds no machine');
  taste('Escape'); await warte();
  delete globalThis.prompt;
});

test('SAVE BOX: asks the name of the box, one POST /maschine/ins_studio, says Saved as; cancel sends nothing; a refusal shows its text', async () => {
  const meldung = () => attrappe.body.querySelectorAll('#meldung')[0].textContent;
  attrappe.antworten['POST /maschine/ins_studio'] = (k) => ({ j: { ok: true, slug: 'b1', name: k.name ?? 'Machine 2 TAKT-16' } });
  gross(2).click(); await warte();
  assert.equal(pq('button.ma-box').length, 1);
  assert.equal(pq('button.ma-box')[0].textContent, 'SAVE BOX');
  frisch();
  let gefragt = '';
  globalThis.prompt = (t) => { gefragt = t; return ' Acid box '; };
  pq('button.ma-box')[0].click(); await warte();
  assert.equal(gefragt, 'Name of the box');
  assert.deepEqual(posts(), [['/maschine/ins_studio', { platz: 2, name: 'Acid box' }]]);
  assert.equal(meldung(), 'Saved as Acid box');
  frisch();
  globalThis.prompt = () => null;
  pq('button.ma-box')[0].click(); await warte();
  assert.deepEqual(posts(), [], 'cancel sends nothing');
  attrappe.antworten['POST /maschine/ins_studio'] = { code: 409, j: { fehler: 'maschine_fehlt', text: 'place 2 holds no machine' } };
  globalThis.prompt = () => 'x';
  pq('button.ma-box')[0].click(); await warte();
  assert.equal(meldung(), 'SAVE BOX refused: place B holds no machine');
  taste('Escape'); await warte();
  delete globalThis.prompt;
});

test('panel fills the window and TO STUDIO is a head key', async () => {
  const css = fs.readFileSync(path.join(PUBLIC, 'maschine', 'machine.css'), 'utf8');
  const regel = (sel) => new RegExp(`${sel.replace('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
  const pn = regel('.ma-panel'), fc = regel('.ma-panel .ma-face');
  assert.ok(/inset:\s*12px/.test(pn) || (/calc\(100vw - 24px\)/.test(pn) && /calc\(100vh - 24px\)/.test(pn)), 'the panel fills the window minus 12 px');
  assert.ok(!/min\(90vw/.test(css), 'no capped panel width any more');
  assert.ok(fc.length > 0 && !/dashed/.test(fc) && !/justify-content:\s*center/.test(fc), 'the face slot has no dashed frame and is not centred');
  gross(1).click(); await warte();
  const st = pq('button.ma-studio')[0];
  assert.ok(st.parent === pq('button.ma-play')[0].parent, 'TO STUDIO sits in the head row next to PLAY');
  assert.ok(st.parent !== panel(), 'not a direct child of the panel');
  taste('Escape');
});

test('machine CHAIN launches without spur', async () => {
  gross(1).click(); await warte();
  assert.equal(pq('button.ma-kette').length, 1);
  assert.ok(pq('button.ma-kette')[0].parent === pq('button.ma-play')[0].parent, 'CHAIN sits in the head row');
  frisch();
  pq('button.ma-kette')[0].click();
  for (const r of [1, 3, 3]) pq(`button.ma-muster[data-muster="${r}"]`)[0].click();
  await warte();
  assert.deepEqual(posts(), [], 'no launch while collecting');
  assert.equal(pq('button.ma-kette')[0].textContent, 'CHAIN 1 3 3');
  pq('button.ma-kette')[0].click(); await warte();
  assert.deepEqual(posts(), [['/maschine/start', { platz: 1, kette: [1, 3, 3] }]]);
  sendeStrom('maschine', { platz: 1, kette: { maschine: { muster: [1, 3, 3], pos: 1 }, spuren: [null] } }); await warte();
  assert.equal(pq('button.ma-kette')[0].textContent, 'CHAIN 1 [3] 3');
  sendeStrom('maschine', { platz: 1, kette: { maschine: null, spuren: [null] } });
  taste('Escape');
});

test('frame COPY copies a row', async () => {
  gross(1).click(); await warte();
  const k = (text) => pq('button.ma-kopie').filter((b) => b.textContent === text)[0];
  assert.ok(k('COPY') !== undefined && k('CLEAR') !== undefined && k('COPY').parent === pq('button.ma-play')[0].parent, 'COPY and CLEAR sit in the head row');
  frisch();
  k('COPY').click();
  pq('button.ma-muster[data-muster="1"]')[0].click();
  pq('button.ma-muster[data-muster="6"]')[0].click(); await warte();
  assert.deepEqual(posts(), [['/maschine/muster', { platz: 1, aktion: 'kopieren', muster: 1, nach: 6 }]]);
  frisch();
  k('CLEAR').click();
  pq('button.ma-muster[data-muster="6"]')[0].click(); await warte();
  assert.deepEqual(posts(), [['/maschine/muster', { platz: 1, aktion: 'leeren', muster: 6 }]]);
  taste('Escape');
});

test('the pop-up makes the chosen track the controller focus: on open, on a track key, on a touch of the face', async () => {
  fokusSender.vomServer({ fokus: null }); frisch();
  platz.maschinenSeite(2).spur = 1;
  gross(2).click(); await warte();
  assert.deepEqual(fokusPosts(), [{ spur_id: 's1' }], 'opening reports the chosen track at once');
  frisch(); pq('button.ma-spur')[4].click(); await warte();
  assert.deepEqual(fokusPosts(), [{ spur_id: 's5' }], 'a track key of the frame reports that track');
  frisch(); pq('.ma-face')[0].dispatch('pointerdown', { pointerId: 1 }); await warte();
  assert.deepEqual(fokusPosts(), [], 'a touch on the face names the same track: nothing new');
  pq('button.ma-spur')[1].click(); await warte();
  frisch(); fokusSender.vomServer({ fokus: null });
  pq('.ma-face')[0].dispatch('pointerdown', { pointerId: 1 }); await warte();
  assert.deepEqual(fokusPosts(), [{ spur_id: 's2' }], 'after the server lost it, a touch on the face brings it back');
  taste('Escape');
});

test('the pop-up: a touch on the head or the pattern keys of the frame reports the chosen track too; a track key press reports nothing before its click', async () => {
  fokusSender.vomServer({ fokus: null }); frisch();
  platz.maschinenSeite(2).spur = 3;
  gross(2).click(); await warte();
  frisch(); fokusSender.vomServer({ fokus: null });
  pq('.ma-kopf')[0].dispatch('pointerdown', { pointerId: 1 }); await warte();
  assert.deepEqual(fokusPosts(), [{ spur_id: 's3' }], 'a touch on the head reports the chosen track');
  frisch(); fokusSender.vomServer({ fokus: null });
  pq('button.ma-muster')[0].dispatch('pointerdown', { pointerId: 1 }); await warte();
  assert.deepEqual(fokusPosts(), [{ spur_id: 's3' }], 'a touch on a pattern key reports it as well');
  frisch(); fokusSender.vomServer({ fokus: null });
  pq('button.ma-spur')[4].dispatch('pointerdown', { pointerId: 1 }); await warte();
  assert.deepEqual(fokusPosts(), [], 'a track key reports its own track on the click, not the old one on the press');
  taste('Escape');
});

// Audit G2: a row CLEAR of the frame is a step of every track; UNDO of the housing takes it back from the cell the answer names, and writes nothing over a
// note recorded afterwards.
test('UNDO after a row CLEAR of the frame: from the cell of the answer, and never over a note recorded afterwards', async () => {
  const note = (ton) => ({ id: `n${ton}`, beat: 0, ton, laenge: 0.25, vel: 100 });
  const zelleMit = (...noten) => ({ id: 'mz', name: 'P6', farbe: 5, art: 'midi', laenge_beats: 4, noten });
  // the project as the page holds it: the tracks of machine 2 (earlier tests may have dropped the stand-in of `before`)
  live.projekt = { gruppen: [{ id: 'g2', name: 'Lead', maschine: { typ: 'takt16', raster: '1' } }], spuren: Array.from({ length: 16 }, (_, i) => (
    { id: `t${i + 1}`, nr: i + 1, ausgang: { art: 'gruppe', id: 'g2' }, mzellen: Array(16).fill(null), geraet: { art: 'intern', name: 'bk', graph: 'takt-stimme', parameter: {} } })) };
  const spurS3 = live.projekt.spuren.at(2);
  attrappe.antworten['POST /maschine/muster'] = () => {
    spurS3.mzellen[5] = zelleMit();
    return { j: { ok: true, zellen: [{ spur: 3, slot: 6, zelle: zelleMit() }] } };
  };
  // like the server, the answer names the written cell (the note writer sends again while it does not learn what it wrote)
  const geschrieben = { j: { ok: true, zellen: [{ spur: 3, slot: 6, zelle: zelleMit(note(36)) }] } };
  attrappe.antworten['POST /maschine/zelle'] = geschrieben;
  attrappe.antworten['POST /maschine/noten'] = geschrieben;
  const schreibPosts = () => posts().filter(([u]) => u === '/maschine/zelle' || u === '/maschine/noten');
  for (const eingespielt of [[], [note(50)]]) {
    spurS3.mzellen[5] = zelleMit(note(36));
    platz.maschinenSeite(2).spur = 3;
    gross(2).click(); await warte();
    pq('button.ma-muster[data-muster="6"]')[0].click(); await warte();
    pq('button.ma-kopie').filter((b) => b.textContent === 'CLEAR')[0].click();
    pq('button.ma-muster[data-muster="6"]')[0].click(); await warte();
    spurS3.mzellen[5] = zelleMit(...eingespielt);
    platz.maschinenAenderung(2); frisch();
    pq('.ma-face button.tg-undo')[0].click(); await warte();
    assert.equal(schreibPosts().length, eingespielt.length ? 0 : 1, `recorded ${eingespielt.length} note(s)`);
    taste('Escape'); await warte();
  }
});
