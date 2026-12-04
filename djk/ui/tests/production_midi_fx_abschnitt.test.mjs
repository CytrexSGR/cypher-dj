// Wave 23 M1: the MIDI FX strip is mounted where the instrument of a track is edited (the dock instrument window and the device window), as a collapsible
// section closed by default with a mark on the head. The strip module itself (midi_stufe_operation.js) is unchanged. Run against the DOM stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installiere } from './helpers/pages_mock.mjs';

installiere();
const { baueMidiFxAbschnitt } = await import('../public/production/midi_fx_abschnitt.js');
const { midiFxMarke } = await import('../public/production/midi_stufe.js');

const lies = (p) => fs.readFileSync(new URL(`../public/${p}`, import.meta.url), 'utf8');
const ARP = { muster: 'up', sync: true, rate: '1/16', oktaven: 1, gate: 0.5 };
const projektMit = (...spuren) => ({ spuren });
const inst = (id, midi) => ({ id, name: id, art: 'instrument', ...(midi ? { midi } : {}) });

function aufbau(spuren) {
  const ctx = { st: { projekt: projektMit(...spuren) }, aenderungen: [] };
  ctx.aendere = (label, befehle) => { ctx.aenderungen.push({ label, befehle }); return Promise.resolve(true); };
  const a = baueMidiFxAbschnitt(ctx);
  return { ctx, a };
}
const kopf = (a) => a.el.querySelector('.w-mfx-kopf');
const marke = (a) => a.el.querySelector('.w-mfx-marke');
const koerper = (a) => a.el.querySelector('.w-mfx-koerper');

test('the mark: stages that are on, in chain order; bypassed says so; a seed alone and no stage show nothing', () => {
  assert.deepEqual(midiFxMarke(inst('s1')), { text: '', art: '' });
  assert.deepEqual(midiFxMarke(inst('s1', { saat: 5 })), { text: '', art: '' });
  assert.deepEqual(midiFxMarke(inst('s1', { groove: { swing: 60, raster: '1/16', humanise: 0 }, arp: ARP, chance: 70 })), { text: 'Arp · Chance · Groove', art: 'an' });
  assert.deepEqual(midiFxMarke(inst('s1', { arp: ARP, aus: true })), { text: 'Bypassed', art: 'aus' });
  assert.deepEqual(midiFxMarke({ id: 'a', art: 'audio' }), { text: '', art: '' });
});

test('W24 U4 the mark follows the chain order chord, scale, arp, velocity, chance, groove; a neutral groove is not on', () => {
  const alle = { groove: { swing: 60, raster: '1/16', humanise: 0 }, chance: 70, velocity: { kurve: 0, zufall: 10, fest: 0 }, arp: ARP,
    skala: { grundton: 0, skala: 'minor' }, akkord: { intervalle: [4, 7] } };
  assert.deepEqual(midiFxMarke(inst('s1', alle)), { text: 'Chord · Scale · Arp · Velocity · Chance · Groove', art: 'an' }, 'the order of the keys in the object does not matter');
  assert.deepEqual(midiFxMarke(inst('s1', { arp: ARP, skala: { grundton: 0, skala: 'minor' } })), { text: 'Scale · Arp', art: 'an' });
  const neutral = { swing: 50, raster: '1/16', humanise: 0 };
  assert.deepEqual(midiFxMarke(inst('s1', { groove: neutral })), { text: '', art: '' }, 'swing 50 and humanise 0 change nothing: no mark');
  assert.deepEqual(midiFxMarke(inst('s1', { groove: neutral, aus: true })), { text: '', art: '' }, 'nothing on, so nothing to say bypassed');
  assert.deepEqual(midiFxMarke(inst('s1', { groove: neutral, arp: ARP })), { text: 'Arp', art: 'an' }, 'only the real stages are named');
  assert.deepEqual(midiFxMarke(inst('s1', { groove: { ...neutral, swing: 55 } })), { text: 'Groove', art: 'an' });
  assert.deepEqual(midiFxMarke(inst('s1', { groove: { ...neutral, humanise: 3 } })), { text: 'Groove', art: 'an' });
});

test('closed by default: the head says MIDI FX, the strip is not shown, no mark without a stage', () => {
  const { a } = aufbau([inst('s1')]);
  a.zeige(inst('s1'));
  assert.equal(a.el.hidden, false);
  assert.equal(kopf(a).getAttribute('aria-expanded'), 'false');
  assert.match(kopf(a).textContent, /MIDI FX/);
  assert.equal(koerper(a).hidden, true);
  assert.equal(marke(a).hidden, true);
});

test('the mark sits on the closed head when a stage is on, and follows the project', () => {
  const s = inst('s1', { arp: ARP, groove: { swing: 60, raster: '1/8', humanise: 3 } });
  const { ctx, a } = aufbau([s]);
  a.zeige(s);
  assert.equal(marke(a).hidden, false);
  assert.equal(marke(a).textContent, 'Arp · Groove');
  assert.ok(marke(a).classList.contains('an'));
  ctx.st.projekt = projektMit(inst('s1', { arp: ARP, aus: true }));
  a.aktualisiere();
  assert.equal(marke(a).textContent, 'Bypassed');
  assert.ok(marke(a).classList.contains('aus'));
  ctx.st.projekt = projektMit(inst('s1'));
  a.aktualisiere();
  assert.equal(marke(a).hidden, true);
});

test('a click on the head opens and closes the section; the strip is there when open', () => {
  const s = inst('s1');
  const { a } = aufbau([s]);
  a.zeige(s);
  kopf(a).click();
  assert.equal(kopf(a).getAttribute('aria-expanded'), 'true');
  assert.equal(koerper(a).hidden, false);
  assert.equal(a.el.querySelector('.p-midistufe').hidden, false, 'the strip shows for an instrument track');
  assert.ok(a.el.querySelector('[data-m="groove_an"]'), 'the Groove switch is in the section');
  kopf(a).click();
  assert.equal(koerper(a).hidden, true);
  assert.equal(kopf(a).getAttribute('aria-expanded'), 'false');
});

test('a control of the open strip writes midi_stufe_setzen for this track (the handlers are the strip module\'s own)', () => {
  const s = inst('s1');
  const { ctx, a } = aufbau([s]);
  a.zeige(s);
  kopf(a).click();
  a.el.querySelector('[data-m="groove_an"]').click();
  assert.equal(ctx.aenderungen.length, 1);
  const b = ctx.aenderungen[0].befehle[0];
  assert.equal(b.befehl, 'midi_stufe_setzen'); assert.equal(b.spur_id, 's1');
  assert.deepEqual(b.midi, { groove: { swing: 50, raster: '1/16', humanise: 0 } });
  assert.match(ctx.aenderungen[0].label, /^MIDI FX: Groove/);
});

test('an audio track or no track hides the whole section', () => {
  const au = { id: 'a1', name: 'Audio', art: 'audio' };
  const { a } = aufbau([au, inst('s1')]);
  a.zeige(au);
  assert.equal(a.el.hidden, true);
  a.zeige(inst('s1'));
  assert.equal(a.el.hidden, false);
  a.zeige(null);
  assert.equal(a.el.hidden, true);
});

test('the open state stays when the window turns to another instrument track', () => {
  const x = inst('s1'), y = inst('s2', { chance: 40 });
  const { a } = aufbau([x, y]);
  a.zeige(x); kopf(a).click();
  a.zeige(y);
  assert.equal(koerper(a).hidden, false);
  assert.equal(marke(a).textContent, 'Chance');
});

test('mounted in the dock instrument window and in the device window; the dead mount in the detail panel is gone', () => {
  const dock = lies('dock/window.js'), gf = lies('device_window.js'), detail = lies('production/detail.js');
  assert.match(dock, /import \{ baueMidiFxAbschnitt \} from '\.\.\/production\/midi_fx_abschnitt\.js'/);
  assert.match(dock, /baueMidiFxAbschnitt\(/);
  assert.match(gf, /import \{ baueMidiFxAbschnitt \} from '\.\/production\/midi_fx_abschnitt\.js'/);
  assert.match(gf, /baueMidiFxAbschnitt\(/);
  assert.doesNotMatch(detail, /bindeMidiStufe|midistufe|midiTeil/, 'nobody calls geraetOeffnen of detail.js: its mount was dead');
});

test('a closed head stays in view at the bottom of a window that scrolls (the mark must not hide below the fold)', () => {
  const s = inst('s1');
  const { a } = aufbau([s]);
  a.zeige(s);
  assert.equal(a.el.dataset.offen, 'nein');
  kopf(a).click();
  assert.equal(a.el.dataset.offen, 'ja');
  assert.match(lies('production/production.css'), /\.w-mfx\[data-offen="nein"\] \{[^}]*position: sticky;[^}]*bottom: 0/);
});
