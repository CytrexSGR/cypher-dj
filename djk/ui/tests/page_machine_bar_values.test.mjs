// TAKT-16 knobs show their value like the LOWLINE / RAWLINE knobs do: the master column and the strip of the housing (channel.js), the TRIG knobs and the
// parameter knobs of the face (bar.js). Runs the real housing on the DOM stand-in. Elements are compared with `a === b`, never with assert.equal.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

let baueTaktGehaeuse, neuerSchreiber, vergissPanel, kanalWertText, proj, stand, seite, face, wurzelKnoten;
const warte = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const alle = (s) => wurzelKnoten.querySelectorAll(s);
const eins = (s) => wurzelKnoten.querySelectorAll(s)[0];
const zieh = (k, von, nach) => { k.dispatch('pointerdown', { clientY: von, pointerId: 1 }); for (const y of [].concat(nach)) k.dispatch('pointermove', { clientY: y }); k.dispatch('pointerup', {}); };
const kanalStand = (extra = {}) => ({ fader_db: -6, pan: 0, mute: false, delay: -200, delay_frei: true, dist: 0, komp: 0, pcf: { an: false, modus: 'lp', freq: 800, reso: 0.2 }, ...extra });
// the takt-stimme panel as the server sends it: real ranges and formats
const ctl = (nr, label, format, unit) => ({ id: `c${nr}`, type: 'knob', label, format, unit, bind: { param: `k${nr}` } });
const PANEL = { panel: {
  pages: [{ id: 'src', title: 'SRC' }, { id: 'fltr', title: 'FLTR' }, { id: 'amp', title: 'AMP' }],
  sections: [
    { id: 's1', page: 'src', controls: [ctl(3, 'Tune', 'raw', 'st')] },
    { id: 's2', page: 'fltr', controls: [ctl(9, 'Cutoff', 'hz'), ctl(10, 'Reso', 'percent')] },
    { id: 's3', page: 'amp', controls: [ctl(19, 'Attack', 'raw', 's'), ctl(23, 'Volume', 'raw', 'x')] },
  ] },
  regler: { 3: { min: -36, max: 36, log: false, vorgabe: 0.5, rastet: 1 }, 9: { min: 20, max: 20000, log: true, vorgabe: 1 }, 10: { min: 0, max: 1, log: false, vorgabe: 0 },
    19: { min: 0.001, max: 4, log: true, vorgabe: 0 }, 23: { min: 0, max: 2, log: false, vorgabe: 0.5 } } };

async function aufbau() {
  face?.schliesse();
  vergissPanel();
  proj = { spuren: Array.from({ length: 16 }, (_, i) => ({ id: `s${i + 1}`, nr: i + 1, ausgang: { art: 'gruppe', id: 'g1' }, mzellen: Array(16).fill(null),
    geraet: { art: 'intern', name: 'bk', graph: 'takt-stimme', parameter: {} } })) };
  stand = { gruppe_id: 'g1', typ: 'takt16', raster: 'takt', lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: 0 },
    spuren: Array.from({ length: 16 }, (_, i) => ({ spur_id: `s${i + 1}`, name: `M1.${i + 1}`, zellen: [], werte: {} })),
    kanal: { ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [String(i + 1), kanalStand()])), master: kanalStand({ delay_fb: 0.4, dist: 0.4, komp: 0.5, delay: -12, rev: -6, rev_free: true, rev_decay: 2.5, rev_lowcut: 250, rev_highcut: 6000,
      duck_from: 0, duck_release: 0, duck_key: 1, duck_tracks: 16 }) } };
  seite = { gewaehlt: null, spur: 1 };
  attrappe.anrufe.length = 0;
  const schreiber = neuerSchreiber({ melde: () => {}, nachher: async () => {} });
  wurzelKnoten = new attrappe.body.constructor('div');
  const ctx = { platz: 1, typ: stand.typ, projekt: () => proj, stand: () => stand, editMuster: () => 1, spur: () => seite.spur, seite,
    beiAenderung: () => face.zeichne(), sende: schreiber.sende, melde: () => {}, beat: () => 0, bpm: () => 124, fokus: () => {} };
  face = baueTaktGehaeuse(wurzelKnoten, ctx);
  face.zeichne();
  await warte();
}

before(async () => {
  installiere({ html: '', antworten: { 'POST /maschine/kanal': () => ({ j: { ok: true } }), 'POST /maschine/live': () => ({ j: { ok: true } }),
    'POST /maschine/zelle': () => ({ j: { ok: true } }), 'GET /graphen/panel': () => ({ j: PANEL }) } });
  ({ baueTaktGehaeuse } = await import('../public/maschine/bar_gehaeuse.js'));
  ({ vergissPanel } = await import('../public/maschine/bar.js'));
  ({ neuerSchreiber } = await import('../public/maschine/write.js'));
  ({ kanalWertText } = await import('../public/maschine/button_value.js'));
});

test('the readout texts of the strip knobs: units per control', () => {
  assert.equal(kanalWertText('dist', 0), '0 %');
  assert.equal(kanalWertText('dist', 0.4), '40 %');
  assert.equal(kanalWertText('komp', 1), '100 %');
  assert.equal(kanalWertText('pcf-reso', 0.2), '20 %');
  assert.equal(kanalWertText('pcf-freq', 800), '800 Hz');
  assert.equal(kanalWertText('pcf-freq', 12000), '12.0 kHz');
  assert.equal(kanalWertText('delay', -200), 'off');
  assert.equal(kanalWertText('delay', -12), '-12.0 dB');
  assert.equal(kanalWertText('delay_fb', 0.4), '40 %');
  assert.equal(kanalWertText('pan', 0), 'C');
  assert.equal(kanalWertText('pan', -0.3), 'L 30');
  assert.equal(kanalWertText('pan', 1), 'R 100');
  assert.equal(kanalWertText('unknown', Number.NaN), '-');
});

test('every knob of the master column shows a value text with its unit', async () => {
  await aufbau();
  const m = eins('.tg-master');
  const boxen = m.querySelectorAll('.kz-box').filter((b) => b.querySelectorAll('.knopf').length > 0);
  assert.deepEqual(boxen.map((b) => b.dataset.box), ['dist', 'pcf-freq', 'pcf-reso', 'komp', 'delay', 'delay_fb', 'rev', 'rev_decay', 'rev_lowcut',
    'rev_highcut', 'duck_release']);
  const text = (k) => m.querySelectorAll(`[data-box="${k}"] .kz-wert`)[0]?.textContent;
  assert.equal(text('dist'), '40 %');
  assert.equal(text('pcf-freq'), '800 Hz');
  assert.equal(text('pcf-reso'), '20 %');
  assert.equal(text('komp'), '50 %');
  assert.equal(text('delay'), '-12.0 dB');
  assert.equal(text('delay_fb'), '40 %');
  assert.deepEqual(['rev', 'rev_decay', 'rev_lowcut', 'rev_highcut', 'duck_release'].map(text), ['-6.0 dB', '2.5 s', '250 Hz', '6.00 kHz', 'SYNC']);
  const key = m.querySelectorAll('[data-kz="duck_from"]')[0];
  assert.deepEqual([key.querySelectorAll('option').length, key.querySelectorAll('option')[0].textContent], [17, 'KICK']);
});

test('the strip of the selected track shows PAN and DELAY; a turned knob follows the hand', async () => {
  await aufbau();
  const r = eins('.tg-streifen');
  assert.equal(r.querySelectorAll('[data-box="pan"] .kz-wert')[0].textContent, 'C');
  assert.equal(r.querySelectorAll('[data-box="delay"] .kz-wert')[0].textContent, 'off');
  const dist = eins('.tg-master [data-kz="dist"]');
  zieh(dist, 100, [90, 60]);
  const t = eins('.tg-master [data-box="dist"] .kz-wert').textContent;
  assert.notEqual(t, '40 %', 'the readout moved with the knob');
  assert.match(t, /^\d+ %$/);
  stand.kanal['2'].pan = 0.5;
  seite.spur = 2; face.zeichne();
  assert.equal(eins('.tg-streifen [data-box="pan"] .kz-wert').textContent, 'R 50', 'the strip follows the stand of the selected track');
});

test('the TRIG knobs show VEL, PROB and VFAD', async () => {
  await aufbau();
  const t = (k) => eins(`.tk-knopf-box[data-regler="${k}"] .tk-knopf-wert`).textContent;
  assert.equal(t('vel'), '100');
  assert.equal(t('prob'), '100 %');
  assert.equal(t('vfad'), '0');
  zieh(eins('.tk-knopf[data-regler="vel"]'), 100, [90, 80]);
  assert.notEqual(t('vel'), '100', 'follows the drag');
});

test('every parameter knob of the face shows a value from the panel range and unit', async () => {
  await aufbau();
  const boxen = alle('.tk-pknoepfe .tk-knopf-box');
  assert.equal(boxen.length, 5);
  for (const b of boxen) assert.ok((b.querySelectorAll('.tk-knopf-wert')[0]?.textContent ?? '').length > 0, `value text on ${b.dataset.regler}`);
  const t = (nr) => eins(`.tk-knopf-box[data-regler="k${nr}"] .tk-knopf-wert`).textContent;
  assert.equal(t(9), '20.0 kHz', 'Cutoff, hz format, default position 1');
  assert.equal(t(10), '0 %', 'Reso, percent');
  assert.equal(t(3), '0.00 st', 'Tune: unit st');
  assert.equal(t(23), '1.00 x', 'Volume, unit x');
  zieh(eins('.tk-knopf[data-regler="k10"]'), 100, [60]);
  assert.notEqual(t(10), '0 %', 'follows the drag');
});

test('a track without a panel (no graph) keeps the face free of readouts it cannot name', async () => {
  await aufbau();
  proj.spuren[0].geraet = { art: 'intern', name: 'bk', graph: null, parameter: {} };
  face.zeichne(); await warte();
  assert.equal(alle('.tk-pknoepfe .tk-knopf-box').length, 0);
  assert.ok(eins('.tk-knopf-box[data-regler="vel"] .tk-knopf-wert').textContent.length > 0, 'the TRIG knobs stay');
});
