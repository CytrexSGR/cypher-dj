// The spectrum on the device page of a stream, in the real public/app.js on the DOM stand-in: a stream has no spectrum of its own, it sounds through the
// place of the Strudel module. The page borrows the selector for that strip, says so when no place plays the stream, and never shows another channel
// as "this channel".
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installiere, attrappe, sendeStrom } from './helpers/pages_mock.mjs';
import { pultPlaceNumbers, pultContainerPfad, pultModulePlaces } from '../public/pult.js';
import { spektrumIndex, SPEKTRUM_BAENDER } from '../public/spectrum.js';

const HIER = new URL('..', import.meta.url);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const PLATZ = pultModulePlaces[0];   // the place of the Strudel module in this set
const strip = pultContainerPfad[PLATZ - 1];
let modulPlatz = PLATZ;
const lage = () => ({ j: { plaetze: pultPlaceNumbers.map((n) => (n === modulPlatz ? { typ: 'strudel', gruppe: 'g1' } : { typ: 'leer' })) } });
const projekt = { live: true, plaetze: [], gruppen: [{ id: 'g1', strudel: {} }], spuren: [{ id: 's1', art: 'strom', strom: 2, ausgang: { art: 'gruppe', id: 'g1' } }] };
const writes = (from) => attrappe.anrufe.slice(from).filter((a) => a.url === '/regler').map((a) => a.koerper.nach);
const frame = (kanal) => ({ kanal, rahmen: 7, pegel: Array(SPEKTRUM_BAENDER).fill(-2000).join(',') });   // 0.1 dB: silence
let G, B, host, info;

before(async () => {
  installiere({ html: fs.readFileSync(new URL('public/index.html', HIER), 'utf8'), speicher: {},
    antworten: { 'GET /bestand': { j: [] }, 'GET /loops': { j: [] }, 'GET /lage': lage, 'GET /proj/aktuell': { j: { slug: 'live', rev: 1, projekt } },
      'GET /modul/stand': { j: {} } } });
  await import('../public/app.js');
  [G, B] = await Promise.all([import('../public/effects_gemeinsam.js'), import('../public/effects_bindung.js')]);
  await pause(40);
  sendeStrom('stand', { regler: { 'spektrum/kanal': 0 }, decks: {}, geladen: {} });
  await pause(40);
});

/** The strip under a plate on the device page (every panel without a spectrum control of its own gets it). */
function oeffnePlatte() {
  host = new attrappe.body.constructor('div');
  document.querySelector('#instrumente').append(host);
  G.platteBauen(host, { panel: { geraet: { art: 'bk' }, sections: [] }, adapter: { get: () => undefined, set() {} } });
  info = host.querySelector('.fp-spektrum-info');
}

test('the device page of a stream borrows the spectrum of the strip that plays it', async () => {
  G.setzeBereich('instrumente');
  B.instrumenteAnsicht.waehle('erz/2');
  const from = attrappe.anrufe.length;
  G.setzeGeraeteseite(true);
  await pause(20);
  assert.deepEqual(writes(from), [spektrumIndex(strip)]);
  sendeStrom('/e/regler', { pfad: 'spektrum/kanal', wert: spektrumIndex(strip) });
  oeffnePlatte();
  sendeStrom('/zustand/spektrum', frame(strip));
  assert.match(info.textContent, /^CONTAINER E: no signal · frame 7/);
});

test('a source somebody else picked is named, not shown as this channel', () => {
  sendeStrom('/e/regler', { pfad: 'spektrum/kanal', wert: 1 });
  sendeStrom('/zustand/spektrum', frame(pultContainerPfad[0]));
  assert.equal(info.textContent, 'The spectrum source is on CONTAINER A, not on this channel');
});

test('a stream on no place: a clear line, the borrowed row goes back, no frame is shown', async () => {
  const from = attrappe.anrufe.length;
  B.instrumenteAnsicht.waehle('erz/5');   // no track in the Strudel module
  await pause(20);
  assert.deepEqual(writes(from), [], 'the row was taken by somebody else: nothing to put back');
  oeffnePlatte();
  sendeStrom('/zustand/spektrum', frame(pultContainerPfad[0]));
  assert.equal(info.textContent, 'This stream is not on any place right now');
});

test('the module moves to another place, and away: the page follows', async () => {
  B.instrumenteAnsicht.waehle('erz/2');
  await pause(20);
  modulPlatz = PLATZ + 1;
  let from = attrappe.anrufe.length;
  sendeStrom('proj', {});   // a project change: the page reads /lage again
  await pause(400);
  assert.deepEqual(writes(from), [spektrumIndex(pultContainerPfad[PLATZ])]);
  sendeStrom('/e/regler', { pfad: 'spektrum/kanal', wert: spektrumIndex(pultContainerPfad[PLATZ]) });
  modulPlatz = null;
  from = attrappe.anrufe.length;
  sendeStrom('proj', {});
  await pause(400);
  assert.equal(writes(from).length, 1, 'the earlier value goes back');
  assert.notEqual(writes(from)[0], spektrumIndex(pultContainerPfad[PLATZ]));
  oeffnePlatte();
  assert.equal(info.textContent, 'This stream is not on any place right now');
});
