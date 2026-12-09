// Machine place: the MACHINE key and its choice menu, the compact frame on a DJ place, the stand and the events.
// Runs the real page (app.js with index.html) on the DOM stand-in; fake fetch, no studio port. Elements are compared with `a === b`, never with assert.equal.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe, sendeStrom } from './helpers/pages_mock.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const zelle = (n) => ({ id: `z${n}`, name: `cell ${n}`, farbe: n, laenge_beats: 4 });
const lauf = (extra = {}) => ({ muster: 1, ab_beat: 8, wartend: { muster: 3, ab_beat: 12 }, durchlauf: 0, ...extra });
const eintrag = () => ({ gruppe_id: 'g1', typ: 'rb338', raster: 'takt', swing: 0, perform: false, laenge_steps: 16, fill: 0, lauf: lauf(),
  spuren: [{ spur_id: 's1', name: 'RB 1', zellen: [zelle(1), null, zelle(3), ...Array(13).fill(null)] }] });
let lagePlaetze, stand, startAntwort = { code: 200, j: { ok: true } }, standNr = 0, modulAntwort = { j: { ok: true } };
const LEER = [{ typ: 'leer' }, { typ: 'maschine', gruppe: 'g1' }, { typ: 'leer' }, { typ: 'leer' }];
const kopf = (p) => attrappe.body.querySelectorAll('.platzkopf').find((x) => x.dataset.platzKopf === String(p));
const taste = (p, typ) => kopf(p).querySelectorAll(`[data-platz-typ="${typ}"]`)[0];
const kopfText = (p) => kopf(p).querySelectorAll('[data-platz-text]')[0].textContent;
const knoten = (n) => attrappe.body.querySelectorAll(`section.maschplatz[data-maschine="${n}"]`)[0];
const sel = (n, s) => knoten(n).querySelectorAll(s);
const musterTaste = (n, r) => sel(n, `button.ma-muster[data-muster="${r}"]`)[0];
const posts = () => attrappe.anrufe.filter((a) => a.methode === 'POST').map((a) => [a.url, a.koerper]);
const frisch = () => { attrappe.anrufe.length = 0; };
const warte = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const menue = () => attrappe.body.querySelectorAll('.ma-wahl')[0] ?? null;
let dokTasten, dokKlick, ansicht, zustand, live, platz;

before(async () => {
  lagePlaetze = LEER; stand = { 1: null, 2: eintrag(), 3: null, 4: null };
  installiere({
    html: fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8'),
    antworten: {
      'GET /bestand': { j: [] }, 'GET /loops': { j: [] },
      'GET /lage': () => ({ j: { plaetze: lagePlaetze, container: [{ art: 'modul' }, { art: 'player' }, { art: 'leer' }, { art: 'modul' }] } }),
      'GET /maschine/stand': () => { standNr++; return { j: stand }; },
      'POST /maschine/neu': { j: { ok: true } }, 'POST /maschine/stopp': { j: { ok: true } }, 'POST /maschine/raster': { j: { ok: true } },
      'POST /maschine/fill': { j: { ok: true } }, 'POST /maschine/befehle': { j: { ok: true } }, 'POST /plaetze': { j: { ok: true } },
      'POST /maschine/start': () => startAntwort,
      'GET /maschine/boxen': { j: { boxen: [{ slug: 'acid-box', name: 'Acid box', typ: 'rb338', einheiten: 2, geaendert: '2026-12-03T10:00:00.000Z' }] } },
      'POST /maschine/modul': () => modulAntwort,
    },
  });
  dokTasten = new Set(); dokKlick = new Set();
  document.addEventListener = (art, f) => { (art === 'keydown' ? dokTasten : art === 'click' ? dokKlick : new Set()).add(f); };
  document.removeEventListener = (art, f) => { (art === 'keydown' ? dokTasten : art === 'click' ? dokKlick : new Set()).delete(f); };
  const El = attrappe.body.constructor;
  if (!('cells' in El.prototype)) Object.defineProperty(El.prototype, 'cells', { get() { return this.children.filter((c) => typeof c !== 'string'); } });
  await import('../public/app.js');
  zustand = (await import('../public/page_state.js')).zustand;
  live = (await import('../public/live_view.js')).live;
  ansicht = await import('../public/slots_view.js');
  platz = await import('../public/maschine/platz.js');
  zustand.regler = {};
  live.projekt = { gruppen: [{ id: 'g1', name: 'Drums', maschine: { typ: 'rb338', raster: 'takt' } }, 
   { id: 'g9', name: 'Bass', maschine: { typ: 'takt16', raster: '1' } },
    { id: 'g3', name: 'Other' }] };
  await ansicht.holeLage();
  await warte();
});

test('every head has seven type keys and the MACHINE key with its title; place 2 shows the machine head', () => {
  for (const p of [1, 2, 3, 4]) assert.equal(kopf(p).querySelectorAll('[data-platz-typ]').length, 7, `head ${p}`);
  const t = taste(1, 'maschine');
  assert.equal(t.textContent, 'MACHINE');
  assert.equal(t.title, 'Show machine here');
  assert.equal(taste(2, 'maschine').classList.contains('an'), true);
  assert.equal(kopfText(2), 'RB-338 2 · pattern 1 playing');
  assert.equal(kopfText(1), 'EMPTY');
});

test('clicking MACHINE opens the menu (RB-338, TAKT-16, LOWLINE, the parked group); a second click and Esc close it', async () => {
  taste(1, 'maschine').click();
  const m = menue();
  assert.ok(m !== null);
  assert.equal(m.getAttribute('role'), 'menu');
  assert.deepEqual(m.querySelectorAll('button').map((b) => b.textContent), ['RB-338', 'TAKT-16', 'LOWLINE', 'TAKT-16 (parked: Bass)']);
  assert.equal(attrappe.body.querySelectorAll('.ma-wahl').length, 1);
  taste(1, 'maschine').click();
  assert.ok(menue() === null, 'a second click closes');
  taste(1, 'maschine').click();
  assert.ok(menue() !== null);
  for (const f of [...dokTasten]) f({ key: 'Escape', target: attrappe.body });
  assert.ok(menue() === null, 'Esc closes');
  taste(1, 'maschine').click();
  for (const f of [...dokKlick]) f({ target: attrappe.body });
  assert.ok(menue() === null, 'a click outside closes');
  taste(1, 'maschine').click();
  taste(3, 'maschine').click();
  assert.equal(attrappe.body.querySelectorAll('.ma-wahl').length, 1, 'one open at a time');
  for (const f of [...dokTasten]) f({ key: 'Escape', target: attrappe.body });
});

test('RB-338 sends /maschine/neu and reads /lage; the parked entry sends /plaetze with the group', async () => {
  frisch(); taste(1, 'maschine').click();
  menue().querySelectorAll('[data-ma-typ="rb338"]')[0].click(); await warte();
  assert.deepEqual(posts(), [['/maschine/neu', { platz: 1, typ: 'rb338' }]]);
  assert.ok(attrappe.anrufe.some((a) => a.url === '/lage'), 'reads /lage after the write');
  assert.ok(menue() === null, 'closed after the choice');
  frisch(); taste(3, 'maschine').click();
  menue().querySelectorAll('[data-ma-gruppe="g9"]')[0].click(); await warte();
  assert.deepEqual(posts(), [['/plaetze', { platz: 3, typ: 'maschine', gruppe_id: 'g9' }]]);
  assert.ok(attrappe.anrufe.some((a) => a.url === '/lage'));
});

test('place menu lists boxes below the types; a box posts /maschine/modul, a refusal shows its sentence', async () => {
  taste(1, 'maschine').click(); await warte();
  assert.deepEqual(menue().querySelectorAll('button').map((b) => b.textContent), ['RB-338', 'TAKT-16', 'LOWLINE', 'TAKT-16 (parked: Bass)', 'Acid box (box)']);
  frisch();
  menue().querySelectorAll('[data-ma-box="acid-box"]')[0].click(); await warte();
  assert.deepEqual(posts(), [['/maschine/modul', { slug: 'acid-box', platz: 1 }]]);
  assert.ok(menue() === null, 'closed after the choice');
  modulAntwort = { code: 409, j: { fehler: 'platz_belegt', text: 'place 1 is occupied' } };
  taste(1, 'maschine').click(); await warte();
  menue().querySelectorAll('[data-ma-box="acid-box"]')[0].click(); await warte();
  assert.ok(attrappe.body.querySelectorAll('#meldung')[0].textContent.includes('place 1 is occupied'));
  modulAntwort = { j: { ok: true } };
});

test('place 2 shows the node with 16 bank keys; the states come from the stand', () => {
  const n = knoten(2);
  assert.ok(n !== undefined && !n.hidden);
  assert.equal(sel(2, 'button.ma-muster').length, 16);
  assert.ok(musterTaste(2, 1).classList.contains('spielt'));
  assert.ok(musterTaste(2, 2).classList.contains('leer'));
  assert.ok(musterTaste(2, 3).classList.contains('wartend'), 'pending wins over a full pattern');
  assert.ok(musterTaste(2, 1).classList.contains('bearbeitet'), 'the playing pattern is the edit pattern at first');
  assert.equal(sel(2, '.ma-gruppe')[0].textContent, 'Drums');
  assert.ok(knoten(1) === undefined || knoten(1).hidden, 'the other nodes stay hidden');
  assert.equal(sel(2, 'button.ma-r').length, 6);
  assert.ok(sel(2, 'button.ma-r[data-raster="takt"]')[0].classList.contains('an'));
  assert.ok(sel(2, 'button.ma-r[data-raster="ende"]')[0].textContent === 'END');
});

test('a click on a full pattern starts it; an empty one only moves the outline; shift selects only', async () => {
  frisch(); musterTaste(2, 3).click(); await warte();
  assert.deepEqual(posts(), [['/maschine/start', { platz: 2, muster: 3 }]]);
  assert.ok(musterTaste(2, 3).classList.contains('bearbeitet'));
  frisch(); musterTaste(2, 2).click(); await warte();
  assert.deepEqual(posts(), []);
  assert.ok(musterTaste(2, 2).classList.contains('bearbeitet'));
  assert.ok(!musterTaste(2, 3).classList.contains('bearbeitet'));
  assert.ok(sel(2, 'button.ma-play')[0].disabled, 'PLAY is off on an empty edit pattern');
  frisch(); musterTaste(2, 1).dispatch('click', { shiftKey: true }); await warte();
  assert.deepEqual(posts(), []);
  assert.ok(musterTaste(2, 1).classList.contains('bearbeitet'));
  assert.ok(!sel(2, 'button.ma-play')[0].disabled);
  frisch(); sel(2, 'button.ma-play')[0].click(); await warte();
  assert.deepEqual(posts(), [['/maschine/start', { platz: 2, muster: 1 }]]);
});

test('STOP, a grid key, FILL down and up, LATCH and PERFORM send their commands', async () => {
  frisch(); sel(2, 'button.ma-stopp')[0].click(); await warte();
  assert.deepEqual(posts(), [['/maschine/stopp', { platz: 2 }]]);
  frisch(); sel(2, 'button.ma-r[data-raster="ende"]')[0].click(); await warte();
  assert.deepEqual(posts(), [['/maschine/raster', { platz: 2, raster: 'ende' }]]);
  frisch(); const fill = sel(2, 'button.ma-fill')[0];
  fill.dispatch('pointerdown', { pointerId: 1 }); await warte();
  fill.dispatch('pointerup', { pointerId: 1 }); await warte();
  assert.deepEqual(posts(), [['/maschine/fill', { platz: 2, an: 1 }], ['/maschine/fill', { platz: 2, an: 0 }]]);
  frisch(); const halt = sel(2, 'button.ma-fill-halt')[0];
  halt.click(); await warte();
  fill.dispatch('pointerdown', { pointerId: 1 }); fill.dispatch('pointerup', { pointerId: 1 }); await warte();
  assert.deepEqual(posts(), [['/maschine/fill', { platz: 2, an: 1 }]], 'latched: the key does not release it');
  halt.click(); await warte();
  assert.deepEqual(posts().at(-1), ['/maschine/fill', { platz: 2, an: 0 }]);
  frisch(); sel(2, 'button.ma-perform')[0].click(); await warte();
  assert.deepEqual(posts(), [['/maschine/befehle', { platz: 2, label: 'Perform', befehle: [{ befehl: 'maschine_aendern', platz: 2, perform: true }] }]]);
});

test('FILL by Enter ignores key repeats; the PERFORM tooltip names the kit snapshot', async () => {
  frisch(); const fill = sel(2, 'button.ma-fill')[0];
  fill.dispatch('keydown', { key: 'Enter' });
  fill.dispatch('keydown', { key: 'Enter', repeat: true });
  fill.dispatch('keydown', { key: ' ', repeat: true }); await warte();
  assert.deepEqual(posts(), [['/maschine/fill', { platz: 2, an: 1 }]], 'one toggle, repeats ignored');
  fill.dispatch('keydown', { key: 'Enter' }); await warte();
  assert.deepEqual(posts().at(-1), ['/maschine/fill', { platz: 2, an: 0 }]);
  assert.match(sel(2, 'button.ma-perform')[0].title, /does not apply its kit/);
});

test('an event with the run state relights without a request; an event with rev reads the stand', async () => {
  frisch();
  sendeStrom('maschine', { platz: 2, lauf: lauf({ muster: 3, wartend: null }) });
  assert.ok(musterTaste(2, 3).classList.contains('spielt'));
  assert.ok(!musterTaste(2, 1).classList.contains('spielt'));
  assert.deepEqual(attrappe.anrufe.map((a) => a.url), []);
  assert.equal(kopfText(2), 'RB-338 2 · pattern 3 playing');
  sendeStrom('maschine', { platz: 2, lauf: null }); assert.equal(kopfText(2), 'RB-338 2 · stopped');
  const vorher = standNr;
  sendeStrom('maschine', { platz: 2, rev: 5 }); await warte();
  assert.equal(standNr, vorher + 1);
});

test('a knob read-back event merges into the stand of the track without a request; a new core generation reads the stand again', async () => {
  await warte();
  frisch();
  stand[2].spuren[0].werte = { cutoff: 0.4 };
  sendeStrom('maschine', { platz: 2, rev: 7 }); await warte();   // read the stand with the value of the track
  frisch();
  const vorher = standNr;
  sendeStrom('maschine', { platz: 2, spur: 1, werte: { cutoff: 0.9, decay: 0.2 } }); await warte();
  assert.equal(standNr, vorher, 'no request');
  sendeStrom('maschine', { platz: 2, spur: 5, werte: { cutoff: 1 } });   // a track the stand does not know: ignored
  sendeStrom('maschine', { platz: 9, spur: 1, werte: { cutoff: 1 } });
  stand[2].spuren[0].werte = { cutoff: 0.5 };   // what the server answers after a restart
  sendeStrom('maschine', { platz: 2, lauf: null }); await warte();
  assert.equal(standNr, vorher + 1, 'the stand is read again');
});

test('a refused start shows the server text and sends nothing more', async () => {
  startAntwort = { code: 409, j: { ok: false, fehler: 'maschine_fehlt', text: 'no machine on place 2' } };
  frisch(); musterTaste(2, 1).click(); await warte();
  assert.deepEqual(posts(), [['/maschine/start', { platz: 2, muster: 1 }]]);
  const m = attrappe.body.querySelectorAll('#meldung')[0];
  assert.equal(m.textContent, 'no machine on place 2');
  assert.equal(m.className, 'fehler');
  assert.ok(attrappe.anrufe.some((a) => a.url === '/maschine/stand'), 'reads the stand again');
  startAntwort = { code: 200, j: { ok: true } };
});

test('the stand of a workbench module (modul: true) shows no machine on a DJ place', async () => {
  const vorher = stand;
  stand = { 1: eintrag(), 2: eintrag(), 3: null, 4: null, modul: true };
  sendeStrom('maschine', { platz: 2, rev: 6 }); await warte();
  assert.equal(kopfText(2), 'MACHINE 2', 'the machine of the module is not a machine of place 2');
  assert.deepEqual(Object.keys(platz.maschinenStand()).filter((k) => platz.maschinenStand()[k]), []);
  stand = vorher;
});

// ---------- compact unit rows (RB-338 only) ----------
const zweiEinheiten = () => ({ ...eintrag(), lauf: lauf({ muster: 3, wartend: null }),
  kanal: { 1: { fader_db: -6, mute: false, delay_frei: true }, 2: { fader_db: -12, mute: false, delay_frei: true }, master: { fader_db: 0 } },
  spuren: [
    { spur_id: 's1', name: 'RB 1', zellen: [zelle(1), null, zelle(3), ...Array(13).fill(null)], lauf: { muster: 3, ab_beat: 8, wartend: null, durchlauf: 0 },
      werte: { cutoff: 0.7, resonanz: 0.2, env_mod: 0.4, decay: 0.3 } },
    { spur_id: 's2', name: 'RB 2', zellen: Array(16).fill(null), lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: null },
      werte: { cutoff: 0.6, resonanz: 0.5, env_mod: 0.1, decay: 0.9 } }] });
const einheiten = (n) => sel(n, '.ma-einheit');
const regler = (n, nr, key) => einheiten(n)[nr - 1].querySelectorAll(`[data-regler="${key}"]`)[0];

test('rb338 place shows two unit rows with MUTE, MIX and four knobs; the playing slot and the real values show', async () => {
  const vorher = stand;
  stand = { ...stand, 2: zweiEinheiten(), 4: { ...eintrag(), typ: 'takt16' } };
  sendeStrom('maschine', { platz: 2, rev: 20 }); await warte();
  assert.equal(einheiten(2).length, 2);
  for (const e of einheiten(2)) {
    assert.equal(e.querySelectorAll('button.kz-mute').length, 1);
    assert.equal(e.querySelectorAll('[data-kz="mix"]').length, 1);
    assert.deepEqual(['cutoff', 'resonanz', 'env_mod', 'decay'].map((k) => e.querySelectorAll(`[data-regler="${k}"]`)[0].getAttribute('aria-label')),
      ['CUTOFF', 'RESO', 'ENV MOD', 'DECAY']);
  }
  assert.deepEqual(einheiten(2).map((e) => e.querySelectorAll('.ma-einheit-nr')[0].textContent), ['U1', 'U2']);
  assert.deepEqual(einheiten(2).map((e) => e.querySelectorAll('.ma-einheit-lauf')[0].textContent), ['3', '·']);
  assert.equal(regler(2, 1, 'cutoff').getAttribute('aria-valuenow'), '0.70');
  assert.equal(regler(2, 2, 'decay').getAttribute('aria-valuenow'), '0.90');
  stand = { ...vorher, 2: zweiEinheiten(), 4: stand[4] };
  sendeStrom('maschine', { platz: 2, spur: 1, werte: { cutoff: 0.25 } });
  assert.equal(regler(2, 1, 'cutoff').getAttribute('aria-valuenow'), '0.25', 'a read-back event moves the knob');
});

test('compact knob is a live write: no project write, no strip write', async () => {
  const gesendet = [];
  platz.setzeMaschineLive((...a) => gesendet.push(a));
  frisch();
  const k = regler(2, 2, 'decay');
  k.dispatch('pointerdown', { clientY: 100, pointerId: 1 }); k.dispatch('pointermove', { clientY: 80 }); k.dispatch('pointerup', {}); await warte();
  assert.equal(gesendet.length, 1);
  assert.deepEqual(gesendet[0].slice(0, 3), [2, 2, 'decay']);
  assert.ok(typeof gesendet[0][3] === 'number' && gesendet[0][3] > 0.9 && gesendet[0][3] <= 1);
  assert.deepEqual(posts().filter(([u]) => u === '/maschine/kanal' || u === '/maschine/zelle'), []);
});

test('compact MUTE writes the strip of its unit; a refused mute shows the sentence', async () => {
  attrappe.antworten['POST /maschine/kanal'] = { j: { ok: true } };
  frisch();
  einheiten(2)[0].querySelectorAll('button.kz-mute')[0].click(); await warte();
  assert.deepEqual(posts().filter(([u]) => u === '/maschine/kanal'), [['/maschine/kanal', { platz: 2, ziel: 1, mute: true }]]);
  attrappe.antworten['POST /maschine/kanal'] = { code: 409, j: { ok: false, fehler: 'kanal_gesperrt', text: 'the strip cannot be written' } };
  einheiten(2)[1].querySelectorAll('button.kz-mute')[0].click(); await warte();
  const m = attrappe.body.querySelectorAll('#meldung')[0];
  assert.equal(m.textContent, 'the strip cannot be written');
  assert.ok(!einheiten(2)[1].querySelectorAll('button.kz-mute')[0].classList.contains('an'), 'the key returns to the stand');
});

test('takt16 place has no unit rows', () => {
  assert.equal(einheiten(4).length, 0);
});

test('free box reads FREE BOX and the menu has no empty free entry', async () => {
  const vorher = stand, projektVorher = live.projekt;
  const frei = { ...eintrag(), typ: 'frei', spuren: [0, 1, 2].map((i) => ({ spur_id: `f${i}`, name: `M4.${i + 1}`, zellen: [], werte: {} })) };
  stand = { 1: null, 2: eintrag(), 3: null, 4: frei };
  lagePlaetze = [{ typ: 'leer' }, { typ: 'maschine', gruppe: 'g1' }, { typ: 'leer' }, { typ: 'maschine', gruppe: 'g7' }];
  await ansicht.holeLage();
  sendeStrom('maschine', { platz: 4, rev: 41 }); await warte();
  live.projekt = { gruppen: [{ id: 'g1', name: 'Drums', maschine: { typ: 'rb338', raster: 'takt' } },
    { id: 'g7', name: 'Mix', maschine: { typ: 'frei', raster: 'takt' } },
    { id: 'g8', name: 'Spare', maschine: { typ: 'frei', raster: 'takt' } }] };
  assert.ok(kopfText(4).startsWith('FREE BOX 4'), kopfText(4));
  assert.equal(einheiten(4).length, 0, 'a free box has the TAKT-16 compact frame, no unit rows');
  nurEnglisch(kopf(4)); nurEnglisch(knoten(4));
  taste(1, 'maschine').click();
  const namen = menue().querySelectorAll('button').map((b) => b.textContent);
  assert.deepEqual(namen.slice(0, 3), ['RB-338', 'TAKT-16', 'LOWLINE']);
  assert.ok(!namen.includes('FREE BOX'), 'no entry makes an empty free box');
  assert.equal(menue().querySelectorAll('[data-ma-typ="frei"]').length, 0);
  assert.ok(namen.includes('FREE BOX (parked: Spare)'), namen.join('|'));
  for (const f of [...dokTasten]) f({ key: 'Escape', target: attrappe.body });
  live.projekt = projektVorher;
  stand = vorher;
});

test('feldLabel: T<nr> for no name, T<nr> and the default M<place>.<nr>; any other name is shortened', async () => {
  const { feldLabel } = await import('../public/maschine/tracks_field.js');
  assert.equal(feldLabel({ name: '' }, 3, 2), 'T3');
  assert.equal(feldLabel(undefined, 3, 2), 'T3');
  assert.equal(feldLabel({ name: 'T3' }, 3, 2), 'T3');
  assert.equal(feldLabel({ name: 'M2.3' }, 3, 2), 'T3');
  assert.equal(feldLabel({ name: 'M2.3' }, 3), 'T3', 'without a place number any M<n>.<nr> of that track is a default');
  assert.equal(feldLabel({ name: 'M2.3' }, 4, 2), 'M2.3', 'the number after the dot must be the track number');
  assert.equal(feldLabel({ name: 'M3.3' }, 3, 2), 'M3.3', 'another place number is the own name of the track');
  assert.equal(feldLabel({ name: 'Kickdrum' }, 3, 2), 'Kick…');
  assert.equal(feldLabel({ name: 'Bass' }, 3, 2), 'Bass');
});

test('takt16 place shows a compact track field: 16 tiles, lit by cells, dimmed when muted, a click posts MUTE, no knobs', async () => {
  const vorher = stand;
  const spuren = Array.from({ length: 16 }, (_, i) => ({ spur_id: `t${i}`, name: i === 1 ? 'Kickdrum' : i === 2 ? 'M4.3' : i === 3 ? 'M2.4' : `T${i + 1}`, werte: {},
    zellen: i === 0 ? [zelle(1)] : [] }));
  stand = { 1: null, 2: eintrag(), 3: null, 4: { ...eintrag(), typ: 'takt16', lauf: lauf({ wartend: null }), spuren, kanal: { 3: { mute: true } } } };
  lagePlaetze = [{ typ: 'leer' }, { typ: 'maschine', gruppe: 'g1' }, { typ: 'leer' }, { typ: 'maschine', gruppe: 'g9' }];
  await ansicht.holeLage();
  sendeStrom('maschine', { platz: 4, rev: 50 }); await warte();
  const kacheln = sel(4, '.ma-spur-feld button.ma-spur-kachel');
  assert.equal(kacheln.length, 16);
  assert.equal(kacheln[0].textContent, 'T1');
  assert.equal(kacheln[1].textContent, 'Kick…', 'a long name is shortened');
  assert.equal(kacheln[2].textContent, 'T3', 'the default name M<place>.<nr> shows as T<nr>');
  assert.equal(kacheln[3].textContent, 'T4', 'a default name of another place (a box carried over) shows as T<nr> too');
  assert.ok(kacheln[0].classList.contains('an'), 'T1 has a cell in the running pattern 1');
  assert.ok(!kacheln[1].classList.contains('an'));
  assert.ok(kacheln[2].classList.contains('stumm'), 'a muted track is dimmed');
  assert.equal(sel(4, '.ma-spur-feld .knopf').length, 0, 'no knobs');
  assert.equal(einheiten(4).length, 0);
  frisch();
  kacheln[2].click(); await warte();
  assert.deepEqual(posts().filter(([u]) => u === '/maschine/kanal'), [['/maschine/kanal', { platz: 4, ziel: 3, mute: false }]]);
  frisch();
  kacheln[0].click(); await warte();
  assert.deepEqual(posts().filter(([u]) => u === '/maschine/kanal'), [['/maschine/kanal', { platz: 4, ziel: 1, mute: true }]]);
  // fewer tracks, fewer tiles; an RB-338 place has no field
  stand = { ...stand, 4: { ...stand[4], spuren: spuren.slice(0, 3) } };
  sendeStrom('maschine', { platz: 4, rev: 51 }); await warte();
  assert.equal(sel(4, 'button.ma-spur-kachel').length, 3);
  assert.equal(sel(2, 'button.ma-spur-kachel').length, 0);
  assert.ok(sel(2, '.ma-spur-feld')[0]?.hidden !== false);
  stand = vorher;
});

// ---------- English only ----------
const DEUTSCH = /\b(MASCHINE|stopp|Stopp|spielt|leer|wartend|Muster|Spur)\b/;
function texte(e, aus = []) {
  if (typeof e === 'string') { aus.push(e); return aus; }
  if (e.attrs?.title) aus.push(e.attrs.title);
  if (e.title) aus.push(e.title);
  for (const c of e.children) texte(c, aus);
  return aus;
}
const nurEnglisch = (was) => { const t = texte(was).filter((x) => DEUTSCH.test(x)); assert.deepEqual(t, [], 'German words reach the page'); };

test('no German words in the machine place and pop-up', async () => {
  const vorher = stand;
  const zustaende = {
    empty: { lauf: lauf({ muster: null, wartend: null }), leer: true },
    playing: { lauf: lauf({ muster: 3, wartend: null }) },
    waiting: { lauf: lauf({ muster: 1, wartend: { muster: 3, ab_beat: 12 } }) },
    stopped: { lauf: lauf({ muster: null, wartend: null }) },
  };
  for (const [name, z] of Object.entries(zustaende)) {
    const rb = { ...zweiEinheiten(), lauf: z.lauf };
    if (z.leer) rb.spuren = rb.spuren.map((s) => ({ ...s, zellen: Array(16).fill(null) }));
    const tk = { ...eintrag(), typ: 'takt16', lauf: z.lauf };
    stand = { 1: null, 2: rb, 3: null, 4: tk };
    lagePlaetze = [{ typ: 'leer' }, { typ: 'maschine', gruppe: 'g1' }, { typ: 'leer' }, { typ: 'maschine', gruppe: 'g9' }];
    await ansicht.holeLage();
    sendeStrom('maschine', { platz: 2, rev: 40 }); await warte();
    for (const n of [2, 4]) {
      nurEnglisch(kopf(n)); nurEnglisch(knoten(n));
      assert.ok(kopfText(n).startsWith(n === 2 ? 'RB-338 2' : 'TAKT-16 4'), `${name}: head ${kopfText(n)}`);
      knoten(n).querySelectorAll('button.ma-gross')[0].click(); await warte();
      assert.equal(attrappe.body.querySelectorAll('.ma-panel').length, 1, `${name}: pop-up ${n} open`);
      nurEnglisch(attrappe.body.querySelectorAll('.ma-overlay')[0]);
      attrappe.body.querySelectorAll('.ma-zu')[0].click(); await warte();
    }
  }
  stand = vorher;
});

test('place shows the running chain', async () => {
  const vorher = stand;
  stand = { ...stand, 2: zweiEinheiten() };
  sendeStrom('maschine', { platz: 2, rev: 30 }); await warte();
  assert.equal(sel(2, '.ma-kette')[0].textContent, '', 'no chain, no text');
  assert.equal(sel(2, 'button.ma-kette').length, 0, 'no entry on the place');
  sendeStrom('maschine', { platz: 2, kette: { maschine: { muster: [1, 2], pos: 0 }, spuren: [{ muster: [2, 3], pos: 1 }, null] } }); await warte();
  assert.equal(sel(2, '.ma-kette')[0].textContent, 'CHAIN [1] 2');
  assert.deepEqual(einheiten(2).map((e) => e.querySelectorAll('.ma-einheit-kette')[0].textContent), ['CHAIN 2 [3]', '']);
  assert.equal(einheiten(2)[0].querySelectorAll('.ma-einheit-lauf')[0].textContent, '3');
  sendeStrom('maschine', { platz: 2, kette: { maschine: null, spuren: [null, null] }, fehler: 'kette_abgelehnt',
    text: 'the chain stopped: the core refused its next launch' });
  await warte();
  assert.equal(sel(2, '.ma-kette')[0].textContent, '');
  assert.equal(attrappe.body.querySelectorAll('#meldung')[0].textContent, 'the chain stopped: the core refused its next launch');
  stand = vorher;
});

// like the server: a /plaetze write changes what the next /lage reads
const setzt = (k) => {
  const neu = lagePlaetze.map((x) => ({ ...x }));
  neu[k.platz - 1] = k.gruppe_id ? { typ: k.typ, gruppe: k.gruppe_id } : { typ: k.typ };
  lagePlaetze = neu;
  return { j: { ok: true } };
};

test('the key on a machine place opens the menu too: TAKT-16 parks the RB-338 (EMPTY) and then creates the new machine', async () => {
  attrappe.antworten['POST /plaetze'] = setzt;
  assert.ok(platz.geparkteMaschinen().every((g) => g.id !== 'g1'), 'a held group is not offered as parked');
  frisch(); taste(2, 'maschine').click(); await warte();
  assert.ok(menue() !== null);
  menue().querySelectorAll('[data-ma-typ="takt16"]')[0].click(); await warte();
  assert.deepEqual(posts(), [['/plaetze', { platz: 2, typ: 'leer' }], ['/maschine/neu', { platz: 2, typ: 'takt16' }]]);
  lagePlaetze = LEER; await ansicht.holeLage(); await warte();
});

test('a refused machine puts the parked content back; an EMPTY place is not parked first', async () => {
  lagePlaetze = [{ typ: 'leer' }, { typ: 'maschine', gruppe: 'g1' }, { typ: 'leer' }, { typ: 'seq', gruppe: 'g7' }];
  await ansicht.holeLage(); await warte();
  zustand.regler = {};
  const alt = attrappe.antworten['POST /maschine/neu'];
  attrappe.antworten['POST /maschine/neu'] = { code: 409, j: { fehler: 'zu_viele_bk', text: 'a takt16 machine takes 16 Cypher Modular tracks' } };
  frisch(); taste(4, 'maschine').click(); await warte();
  menue().querySelectorAll('[data-ma-typ="takt16"]')[0].click(); await warte();
  assert.deepEqual(posts(), [['/plaetze', { platz: 4, typ: 'leer' }], ['/maschine/neu', { platz: 4, typ: 'takt16' }],
    ['/plaetze', { platz: 4, typ: 'seq', gruppe_id: 'g7' }]]);
  assert.ok(attrappe.body.querySelectorAll('#meldung')[0].textContent.includes('16 Cypher Modular tracks'));
  attrappe.antworten['POST /maschine/neu'] = alt;
  frisch(); taste(1, 'maschine').click(); await warte();
  menue().querySelectorAll('[data-ma-typ="rb338"]')[0].click(); await warte();
  assert.deepEqual(posts(), [['/maschine/neu', { platz: 1, typ: 'rb338' }]]);
  lagePlaetze = LEER; await ansicht.holeLage(); await warte();
});

test('a place that does not become EMPTY (not silent) gets no machine and no restore', async () => {
  lagePlaetze = [{ typ: 'leer' }, { typ: 'maschine', gruppe: 'g1' }, { typ: 'leer' }, { typ: 'seq', gruppe: 'g7' }];
  await ansicht.holeLage(); await warte();
  attrappe.antworten['POST /plaetze'] = { code: 409, j: { fehler: 'nicht_still', text: 'place 4 is not silent' } };
  frisch(); taste(4, 'maschine').click(); await warte();
  menue().querySelectorAll('[data-ma-typ="takt16"]')[0].click(); await warte();
  assert.deepEqual(posts(), [['/plaetze', { platz: 4, typ: 'leer' }]]);
  assert.ok(attrappe.body.querySelectorAll('#meldung')[0].textContent.includes('place 4 is not silent'));
  attrappe.antworten['POST /plaetze'] = { j: { ok: true } };
  lagePlaetze = LEER; await ansicht.holeLage(); await warte();
});
