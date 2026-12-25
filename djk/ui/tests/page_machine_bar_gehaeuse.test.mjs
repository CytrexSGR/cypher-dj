// TAKT-16 face in the housing: 16 track rows, the face, the strip of the selected track, the master column. Runs the real faces on the DOM stand-in.
// Elements are compared with `a === b`, never with assert.equal.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

let baueTaktGehaeuse, baueRahmen, neuerSchreiber, proj, stand, seite, face, wurzelKnoten, aenderungen;
const fokusIds = [];
const warte = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const alle = (s) => wurzelKnoten.querySelectorAll(s);
const eins = (s) => wurzelKnoten.querySelectorAll(s)[0];
const kanalPosts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/kanal');
const livePosts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/live');
const kanalStand = (extra = {}) => ({ fader_db: -6, pan: 0, mute: false, delay: -200, delay_frei: true, ...extra });

const RB = { art: 'intern', name: 'rb338' }, BK = (graph) => ({ art: 'intern', name: 'bk', graph });
// geraete: the device of each track of a free box (typ frei); absent = a takt16 machine of 16 tracks without a device entry
async function aufbau({ spuren = {}, geraete = null } = {}) {
  face?.schliesse();
  const n = geraete ? geraete.length : 16;
  proj = { spuren: Array.from({ length: n }, (_, i) => ({ id: `s${i + 1}`, nr: i + 1, ausgang: { art: 'gruppe', id: 'g1' }, mzellen: Array(16).fill(null),
    ...(geraete ? { geraet: geraete[i] } : {}) })) };
  stand = { gruppe_id: 'g1', typ: geraete ? 'frei' : 'takt16', raster: 'takt', lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: 0 },
    spuren: Array.from({ length: n }, (_, i) => ({ spur_id: `s${i + 1}`, name: `M1.${i + 1}`, zellen: [], werte: {}, ...(spuren[i + 1] ?? {}) })),
    kanal: { ...Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), kanalStand()])), master: kanalStand({ delay_fb: 0.4 }) } };
  seite = { gewaehlt: null, spur: 1 }; aenderungen = 0;
  attrappe.anrufe.length = 0; fokusIds.length = 0;
  const schreiber = neuerSchreiber({ melde: () => {}, nachher: async () => {} });
  wurzelKnoten = new attrappe.body.constructor('div');
  const ctx = { platz: 1, typ: stand.typ, projekt: () => proj, stand: () => stand, editMuster: () => 1, spur: () => seite.spur, seite,
    beiAenderung: () => { aenderungen++; face.zeichne(); }, sende: schreiber.sende, melde: () => {}, beat: () => 0, bpm: () => 124,
    fokus: (id) => fokusIds.push(id) };
  face = baueTaktGehaeuse(wurzelKnoten, ctx);
  face.zeichne();
}

before(async () => {
  installiere({ html: '', antworten: { 'POST /maschine/kanal': () => ({ j: { ok: true } }), 'POST /maschine/live': () => ({ j: { ok: true } }),
    'POST /maschine/aufnahme': () => ({ j: { ok: true } }), 'POST /maschine/aufnahme_zurueck': () => ({ j: { ok: true } }),
    'POST /maschine/note': () => ({ j: { ok: true } }) } });
  ({ baueTaktGehaeuse } = await import('../public/maschine/bar_gehaeuse.js'));
  ({ baueRahmen } = await import('../public/maschine/frame.js'));
  ({ neuerSchreiber } = await import('../public/maschine/write.js'));
});

test('housing shows 16 track rows, the face and two strips', async () => {
  await aufbau();
  assert.equal(alle('.ma-spur-zeile').length, 16);
  assert.equal(alle('.tk-face').length, 1);
  const rechts = eins('.tg-streifen');
  const keys = (k) => [...k.querySelectorAll('[data-kz]')].map((x) => x.dataset.kz);
  assert.deepEqual(keys(rechts).sort(), ['delay', 'duck', 'mix', 'mute', 'pan', 'rev']);
  assert.equal(alle('.kz-master').length, 1);
  assert.ok(eins('.tg-master').querySelectorAll('[data-kz="delay_fb"]').length === 1, 'the master has DELAY FBACK');
  assert.ok(rechts.querySelectorAll('[data-kz="delay_fb"]').length === 0);
  for (const k of ['dist', 'pcf', 'komp']) assert.equal(rechts.querySelectorAll(`[data-kz="${k}"]`).length, 0, `no ${k} on a track strip`);
});

test('row MUTE writes the strip of that track', async () => {
  await aufbau();
  const zeile = alle('.ma-spur-zeile')[4];
  zeile.querySelectorAll('[data-kz="mute"]')[0].click();
  await warte();
  const p = kanalPosts();
  assert.equal(p.length, 1);
  assert.deepEqual(p[0].koerper, { platz: 1, ziel: 5, mute: true });
  assert.equal(livePosts().length, 0);
});

test('a track on a sample shows its name in the row; a track without one shows nothing there', async () => {
  await aufbau({ spuren: { 3: { klang: 'tk-snare-1', sample: 'Snare 909' } } });
  const namen = alle('.ma-spur-klang');
  assert.equal(namen.length, 16);
  assert.equal(namen[2].textContent, 'Snare 909');
  assert.equal(namen[2].hidden, false);
  assert.equal(namen[0].hidden, true);
  assert.equal(alle('.tg-klang').length, 1, 'the SAMPLE bar is part of the face');
});

test('row click selects the track', async () => {
  await aufbau();
  alle('.ma-spur-zeile')[2].click();
  assert.equal(seite.spur, 3);
  assert.equal(aenderungen, 1);
  assert.equal(eins('.tg-kopf').textContent, 'TRACK 3');
  assert.equal(alle('.ma-spur-zeile')[2].getAttribute('aria-pressed'), 'true');
  assert.ok(alle('.ma-spur-zeile')[2].classList.contains('an'));
  const mix = eins('.tg-streifen').querySelectorAll('[data-kz="mix"]')[0];
  mix.value = '0.5'; mix.dispatch('input');
  await warte();
  assert.ok(kanalPosts().length >= 1);
  assert.ok(kanalPosts().every((a) => a.koerper.ziel === 3));
});

test('a click on the row strip does not select the track', async () => {
  await aufbau();
  alle('.ma-spur-zeile')[3].querySelectorAll('[data-kz="mute"]')[0].click();
  assert.equal(seite.spur, 1);
});

test('row shows the playing slot of its track', async () => {
  await aufbau({ spuren: { 7: { lauf: { muster: 4, ab_beat: 0, wartend: null, durchlauf: 0 } }, 8: { lauf: { muster: 2, wartend: { muster: 5 } } } } });
  const z = alle('.ma-spur-zeile');
  assert.equal(z[6].querySelectorAll('.ma-spur-lauf')[0].textContent, '4');
  assert.equal(z[5].querySelectorAll('.ma-spur-lauf')[0].textContent, '·');
  assert.ok(z[7].querySelectorAll('.ma-spur-lauf')[0].classList.contains('wartend'));
});

test('master of an old stored box without stages reads defaults and does not throw', async () => {
  await aufbau();
  stand.kanal = {};
  face.zeichne();
  assert.equal(alle('.ma-spur-zeile').length, 16);
});

test('schliesse removes the housing', async () => {
  await aufbau();
  const w = eins('.tg-gehaeuse');
  assert.equal(w.dataset.ctlGrund, 'takt-stimme', 'the housing names its panel: the fixed box colours show without a controller (ADR 048)');
  face.schliesse();
  assert.ok(w.parent === null);
  face = null;
});

for (const typ of ['takt16', 'frei']) test(`frame track keys are hidden for ${typ}`, async () => {
  wurzelKnoten = new attrappe.body.constructor('div');
  const r = baueRahmen(wurzelKnoten, 1, { kompakt: false, sende: async () => ({ ok: true }), seite: { gewaehlt: null, spur: 1 }, beiAenderung: () => {} });
  const { maschineAnsicht } = await import('../public/maschine/model.js');
  r.zeichne(maschineAnsicht({ gruppe_id: 'g1', typ, spuren: [{ spur_id: 's1', name: 'M1.1' }, { spur_id: 's2', name: 'M1.2' }] }, 1), {});
  assert.equal(eins('.ma-spuren').hidden, true);
});

// ---------- task 6: the free box ----------
const keysVon = (k) => [...k.querySelectorAll('[data-kz]')].map((x) => x.dataset.kz).sort();

test('free box shows the face of the selected track\'s kind', async () => {
  await aufbau({ geraete: [RB, BK('takt-stimme'), BK('takt-stimme')] });
  assert.equal(alle('.ma-spur-zeile').length, 3, 'the column lists all tracks');
  assert.equal(alle('.rb-einheit').length, 1, 'track 1 is an RB-338 unit');
  assert.equal(alle('.tk-face').length, 0);
  assert.equal(eins('.rb-einheit').dataset.einheit, '1');
  const voll = keysVon(eins('.rb-einheit'));
  for (const k of ['mix', 'pan', 'dist', 'komp', 'delay', 'mute']) assert.ok(voll.includes(k), `full strip has ${k}`);
  assert.equal(alle('.tg-rec-reihe').length, 0, 'the TAKT bar is not in the DOM while the unit has its own');
  assert.equal(alle('.al-leiste').length, 1, 'one play-in bar (the unit\'s)');
  assert.equal(alle('button').filter((b) => b.textContent === 'REC').length, 1, 'one REC key in the whole housing, not a hidden second one');
  assert.equal(alle('.tg-bank-block')[0].hidden, true, 'the unit has its own bank');
  assert.equal(alle('.kz-master').length, 1);
  await waehle(2);
  assert.equal(alle('.rb-einheit').length, 0);
  assert.equal(alle('.tk-face').length, 1, 'track 2 is a Cypher Modular track');
  assert.deepEqual(keysVon(eins('.tg-streifen')), ['delay', 'duck', 'mix', 'mute', 'pan', 'rev']);
  assert.equal(alle('.tg-rec-reihe').length, 1, 'the TAKT bar is back');
  assert.equal(alle('.tg-rec-reihe')[0].hidden, false);
  assert.equal(alle('.al-leiste').length, 1);
  assert.equal(alle('button').filter((b) => b.textContent === 'REC').length, 1);
  assert.equal(alle('.tg-bank-block')[0].hidden, false);
  assert.equal(eins('.tg-kopf').textContent, 'TRACK 2');
  const face2 = eins('.tk-face');
  await waehle(3);
  assert.ok(eins('.tk-face') === face2, 'the TAKT face is not rebuilt between two bk tracks');
  await waehle(1);
  assert.equal(alle('.rb-einheit').length, 1);
  assert.equal(alle('.tk-face').length, 0);
});

test('free box: an RB-338 unit edits its own track, the strip writes go to that track', async () => {
  await aufbau({ geraete: [BK('takt-stimme'), RB, RB] });
  assert.equal(alle('.rb-einheit').length, 0);
  await waehle(3);
  assert.equal(eins('.rb-einheit').dataset.einheit, '3');
  await waehle(2);
  assert.equal(alle('.rb-einheit').length, 1);
  assert.equal(eins('.rb-einheit').dataset.einheit, '2', 'the unit follows the selected track');
  eins('.rb-einheit').querySelectorAll('[data-kz="mix"]')[0].dispatch('input');
  await warte();
  assert.ok(kanalPosts().every((a) => a.koerper.ziel === 2));
  assert.equal(livePosts().length, 0);
});

test('free box: a track of an unknown device is a Cypher Modular track, a takt16 machine keeps its TAKT face', async () => {
  await aufbau({ geraete: [{ art: 'intern', name: 'kit', kit: 'x' }, BK('hydra')] });
  assert.equal(alle('.tk-face').length, 1);
  assert.equal(alle('.rb-einheit').length, 0);
  await aufbau();
  assert.equal(alle('.tk-face').length, 1);
  assert.equal(alle('.rb-einheit').length, 0);
});

// ---------- task 2: REC on a TAKT track, trig keys as pads ----------
const posts = (u) => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === u);
const trig = (i) => alle('button.tk-trig')[i];
const scharf = (nr, a = {}) => { stand.spuren[nr - 1].aufnahme = { modus: 'overdub', offen: 0, schritte: 0, ...a }; face.zeichne(); };
const waehle = async (nr) => { seite.spur = nr; face.zeichne(); await warte(); };

test('REC arms the selected track', async () => {
  await aufbau();
  await waehle(4);
  eins('button.tg-rec').click();
  await warte();
  assert.deepEqual(posts('/maschine/aufnahme').map((a) => a.koerper), [{ platz: 1, spur: 4, an: true, modus: 'overdub' }]);
  assert.deepEqual(fokusIds, ['s4']);
});

test('pads play the track while REC is lit', async () => {
  await aufbau();
  await waehle(4);
  const n = eins('select.tk-note'); n.value = '48'; n.dispatch('change');   // the TRIG default note of track 4
  scharf(4);
  trig(0).dispatch('pointerdown', {}); await warte();
  assert.deepEqual(posts('/maschine/note').map((a) => a.koerper), [{ platz: 1, spur: 4, ton: 48, vel: 100 }]);
  trig(0).dispatch('pointerup', {}); await warte();
  assert.deepEqual(posts('/maschine/note').map((a) => a.koerper.vel), [100, 0]);
  assert.equal(posts('/maschine/zelle').length, 0);
  assert.equal(posts('/maschine/noten').length, 0);
  trig(0).dispatch('click'); await warte();
  assert.equal(posts('/maschine/zelle').length + posts('/maschine/noten').length, 0, 'the click after a pad edits nothing');
});

test('without REC a trig key still edits the cell', async () => {
  await aufbau();
  await waehle(4);
  trig(2).dispatch('pointerdown', {}); trig(2).dispatch('pointerup', {}); await warte();
  assert.equal(posts('/maschine/note').length, 0);
  assert.equal(posts('/maschine/zelle').length, 1);
});

test('leaving REC releases held pads before the disarm', async () => {
  await aufbau();
  await waehle(4);
  scharf(4);
  trig(1).dispatch('pointerdown', {}); await warte();
  eins('button.tg-rec').click(); await warte();
  const u = attrappe.anrufe.filter((a) => a.methode === 'POST' && /^\/maschine\/(note|aufnahme)$/.test(a.url)).map((a) => `${a.url}:${a.koerper.vel ?? a.koerper.an}`);
  assert.deepEqual(u, ['/maschine/note:100', '/maschine/note:0', '/maschine/aufnahme:false']);
});

test('REC going off in the stand and closing the housing release held pads', async () => {
  await aufbau();
  await waehle(4);
  scharf(4);
  trig(1).dispatch('pointerdown', {}); await warte();
  stand.spuren[3].aufnahme = null; face.zeichne(); await warte();
  assert.equal(posts('/maschine/note').at(-1).koerper.vel, 0);
  scharf(4);
  trig(3).dispatch('pointerdown', {}); await warte();
  const vorher = posts('/maschine/note').length;
  face.schliesse(); face = null; await warte();
  assert.equal(posts('/maschine/note').length, vorher + 1);
  assert.equal(posts('/maschine/note').at(-1).koerper.vel, 0);
});

test('a pad still ends on its own track after the selection changed', async () => {
  await aufbau();
  await waehle(4);
  scharf(4);
  trig(0).dispatch('pointerdown', {}); await warte();
  await waehle(5);
  trig(0).dispatch('pointerup', {}); await warte();
  assert.deepEqual(posts('/maschine/note').map((a) => [a.koerper.spur, a.koerper.vel]), [[4, 100], [4, 0]]);
});

test('REPL and UNDO PASS', async () => {
  await aufbau();
  await waehle(4);
  eins('button.tg-modus').click();
  assert.equal(eins('button.tg-modus').textContent, 'REPL');
  eins('button.tg-rec').click(); await warte();
  assert.equal(posts('/maschine/aufnahme').at(-1).koerper.modus, 'ersetzen');
  scharf(4, { modus: 'ersetzen', schritte: 0 });
  assert.equal(eins('button.tg-undo-pass').disabled, true);
  scharf(4, { modus: 'ersetzen', schritte: 1 });
  assert.equal(eins('button.tg-undo-pass').disabled, false);
  eins('button.tg-undo-pass').click(); await warte();
  assert.deepEqual(posts('/maschine/aufnahme_zurueck').map((a) => a.koerper), [{ platz: 1, spur: 4 }]);
});

test('REC lights its key and disables LEN and SPEED', async () => {
  await aufbau();
  await waehle(4);
  assert.equal(eins('select.tk-len').disabled, false);
  assert.ok(!eins('button.tg-rec').classList.contains('an'));
  scharf(4);
  assert.ok(eins('button.tg-rec').classList.contains('an'));
  assert.equal(eins('select.tk-len').disabled, true);
  assert.equal(eins('select.tk-speed').disabled, true);
  assert.equal(eins('select.tk-len').title, 'Stop REC to change the length');
  stand.spuren[3].aufnahme = null; face.zeichne();
  assert.equal(eins('select.tk-len').disabled, false);
});

// ---------- task 3: track bank, CHAIN, COPY and CLEAR per track ----------
const bankTaste = (i) => alle('button.tg-muster')[i];
const fuellen = (nr, slots) => { const z = Array(16).fill(null); for (const s of slots) z[s - 1] = { farbe: 0 }; stand.spuren[nr - 1].zellen = z; face.zeichne(); };
const startPosts = () => posts('/maschine/start').map((a) => a.koerper);
const musterPosts = () => posts('/maschine/muster').map((a) => a.koerper);
const aufbau3 = async (nr = 6) => {
  await aufbau();
  attrappe.antworten['POST /maschine/start'] = () => ({ j: { ok: true } });
  attrappe.antworten['POST /maschine/stopp'] = () => ({ j: { ok: true } });
  attrappe.antworten['POST /maschine/muster'] = () => ({ j: { ok: true } });
  await waehle(nr);
};

test('track bank has 16 keys that follow the cells and the run state of the selected track', async () => {
  await aufbau3();
  assert.equal(alle('button.tg-muster').length, 16);
  fuellen(6, [3]);
  stand.spuren[5].lauf = { muster: 5, ab_beat: 0, wartend: { muster: 9 }, durchlauf: 0 }; face.zeichne();
  assert.ok(bankTaste(2).classList.contains('voll'));
  assert.ok(bankTaste(4).classList.contains('spielt'));
  assert.ok(bankTaste(8).classList.contains('wartend'));
  assert.ok(bankTaste(0).classList.contains('leer'));
  await waehle(7);
  assert.ok(bankTaste(2).classList.contains('leer'), 'another track shows its own cells');
});

test('track bank launches the selected track only', async () => {
  await aufbau3();
  fuellen(6, [3]);
  bankTaste(2).click(); await warte();
  assert.deepEqual(startPosts(), [{ platz: 1, muster: 3, spur: 6 }]);
});

test('track START and STOP address the selected track', async () => {
  await aufbau3();
  fuellen(6, [1]);
  eins('button.tg-stopp').click(); await warte();
  assert.deepEqual(posts('/maschine/stopp').map((a) => a.koerper), [{ platz: 1, spur: 6 }]);
  eins('button.tg-start').click(); await warte();
  assert.deepEqual(startPosts(), [{ platz: 1, muster: 1, spur: 6 }]);
});

test('edit target follows the track', async () => {
  await aufbau3();
  fuellen(6, [5, 7]); fuellen(2, [2]);
  stand.lauf = { muster: 1, ab_beat: 0, wartend: null, durchlauf: 0 };
  stand.spuren[5].lauf = { muster: 5, ab_beat: 0, wartend: null, durchlauf: 0 };
  face.zeichne();
  const bearbeitet = () => alle('button.tg-muster').findIndex((b) => b.classList.contains('bearbeitet')) + 1;
  assert.equal(bearbeitet(), 5);
  trig(0).click(); await warte();
  assert.equal(posts('/maschine/zelle').at(-1).koerper.slot, 5, 'the face edits cell 5 of track 6');
  assert.equal(posts('/maschine/zelle').at(-1).koerper.spur, 6);
  bankTaste(6).dispatch('click', { shiftKey: true }); await warte();
  assert.equal(bearbeitet(), 7);
  assert.equal(startPosts().length, 0, 'a shift-click launches nothing');
  trig(1).click(); await warte();
  assert.equal(posts('/maschine/zelle').at(-1).koerper.slot, 7);
  bankTaste(1).click(); await warte();   // an empty key pins too
  assert.equal(bearbeitet(), 2);
  bankTaste(4).click(); await warte();   // a filled key launches and clears the pin
  assert.equal(bearbeitet(), 5);
  assert.equal(seite.einheiten[6].gewaehlt, null);
});

test('track CHAIN collects and launches', async () => {
  await aufbau3();
  fuellen(6, [1, 2]);
  eins('button.tg-kette').click();
  bankTaste(0).click(); bankTaste(0).click(); bankTaste(1).click();
  assert.equal(startPosts().length, 0);
  eins('button.tg-kette').click(); await warte();
  assert.deepEqual(startPosts(), [{ platz: 1, kette: [1, 1, 2], spur: 6 }]);
});

test('a refused chain keeps the latch with its entries', async () => {
  await aufbau3();
  attrappe.antworten['POST /maschine/start'] = () => ({ code: 409, j: { fehler: 'argument_ungueltig', text: 'A chain needs filled patterns' } });
  eins('button.tg-kette').click();
  bankTaste(2).click();
  eins('button.tg-kette').click(); await warte();
  assert.equal(eins('button.tg-kette').textContent, 'CHAIN 3');
  assert.ok(eins('button.tg-kette').classList.contains('an'));
});

test('track COPY and CLEAR', async () => {
  await aufbau3();
  fuellen(6, [1, 2]);
  eins('button.tg-kopie').click(); bankTaste(0).click(); bankTaste(3).click(); await warte();
  assert.deepEqual(musterPosts(), [{ platz: 1, aktion: 'kopieren', muster: 1, nach: 4, spur: 6, nach_spur: 6 }]);
  eins('button.tg-leeren').click(); bankTaste(1).click(); await warte();
  assert.deepEqual(musterPosts().at(-1), { platz: 1, aktion: 'leeren', muster: 2, spur: 6, nach_spur: 6 });
  assert.equal(startPosts().length, 0, 'the latches launch nothing');
});

test('a running track chain shows as text in the track row and on the CHAIN key', async () => {
  await aufbau3();
  stand.spuren[5].kette = { muster: [1, 1, 2], pos: 1 }; face.zeichne();
  assert.equal(alle('.ma-spur-zeile')[5].querySelectorAll('.ma-spur-kette')[0].textContent, 'CHAIN 1 [1] 2');
  assert.equal(alle('.ma-spur-zeile')[4].querySelectorAll('.ma-spur-kette')[0].textContent, '');
  assert.equal(eins('button.tg-kette').textContent, 'CHAIN 1 [1] 2');
});

test('frame bank still launches the row', async () => {
  wurzelKnoten = new attrappe.body.constructor('div');
  attrappe.anrufe.length = 0;
  const r = baueRahmen(wurzelKnoten, 1, { kompakt: false, sende: async (u, k) => { attrappe.anrufe.push({ methode: 'POST', url: u, koerper: k }); return { ok: true }; },
    seite: { gewaehlt: null, spur: 6 }, beiAenderung: () => {} });
  const { maschineAnsicht } = await import('../public/maschine/model.js');
  r.zeichne(maschineAnsicht({ gruppe_id: 'g1', typ: 'takt16', spuren: [{ spur_id: 's1', name: 'M1.1', zellen: [null, {}] }] }, 1), {});
  wurzelKnoten.querySelectorAll('button.ma-muster')[1].click();
  assert.deepEqual(startPosts(), [{ platz: 1, muster: 2 }]);
});

test('choosing a track (row or touch on the housing) makes it the controller focus', async () => {
  await aufbau();
  alle('.ma-spur-zeile')[2].click(); await warte();
  assert.deepEqual(fokusIds, ['s3'], 'the track row reports the new track after the page state changed');
  fokusIds.length = 0;
  wurzelKnoten.querySelectorAll('.tg-gehaeuse')[0].dispatch('pointerdown', { pointerId: 1 });
  assert.deepEqual(fokusIds, ['s3'], 'a touch reports the selected track');
  assert.equal(eins('.tg-kopf').dataset.ctlSpuren, 's3', 'the head carries the track id for the CTL mark');
});

test('a touch on a track row of the housing reports nothing at the pointerdown (the click reports the new track once); the housing elsewhere reports the selected one', async () => {
  await aufbau();
  alle('.ma-spur-zeile')[0].click(); await warte();
  fokusIds.length = 0;
  alle('.ma-spur-zeile')[3].dispatch('pointerdown', { pointerId: 1 });
  assert.deepEqual(fokusIds, [], 'no report of the old track before the click');
  alle('.ma-spur-zeile')[3].click(); await warte();
  assert.deepEqual(fokusIds, ['s4'], 'the click reports the new track: one message');
  fokusIds.length = 0;
  eins('.tg-kopf').dispatch('pointerdown', { pointerId: 1 });
  assert.deepEqual(fokusIds, ['s4'], 'the head of the housing reports the selected track');
});

test('ghost steps of the selected track are dashed keys and cells of the overview; REC ALL is in the bar; one visible REC in the housing', async () => {
  await aufbau();
  await waehle(4);
  scharf(4, { geister: [{ schritt: 2, ton: 36 }, { schritt: 9, ton: 36 }], einzaehl: 2 });
  assert.deepEqual(alle('button.tk-trig').map((b, i) => (b.classList.contains('geist') ? i : -1)).filter((i) => i >= 0), [2, 9]);
  const leiste = eins('.al-leiste');
  assert.equal(eins('button.al-alle').hidden, false, 'REC ALL belongs to TAKT-16');
  assert.equal(alle('button.tg-rec').length, 1, 'one REC key');
  assert.equal(alle('.al-leiste').length, 1, 'one bar');
  assert.ok(leiste);
  assert.equal(eins('.al-einzaehl').hidden, false);
  assert.ok(alle('.tu-gitter button.sz').some((b) => b.classList.contains('geist')), 'the overview shows the ghost of the track');
  scharf(4, { geister: [], einzaehl: null });
  assert.equal(alle('button.tk-trig').filter((b) => b.classList.contains('geist')).length, 0);
});
