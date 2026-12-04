// Mixer controls on group and return cards (public/dock/mischer.js): pure commands and the level state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mischerBefehl, levelZustand, mischerKopf, mischerZeile, untertitelEl, levelStand } from '../public/dock/mischer.js';
import { laneWert } from '../public/production/lanes.js';

const grp = { art: 'grp', id: 'g1', name: 'Drums' };
const ret = { art: 'ret', id: 'r1', name: 'Echo' };

test('mischerBefehl: group mute, solo and pan', () => {
  assert.deepEqual(mischerBefehl(grp, 'mute', true), { label: 'Mute group Drums', befehle: [{ befehl: 'gruppenspur_aendern', gruppe_id: 'g1', mute: true }] });
  assert.deepEqual(mischerBefehl(grp, 'mute', false), { label: 'Unmute group Drums', befehle: [{ befehl: 'gruppenspur_aendern', gruppe_id: 'g1', mute: false }] });
  assert.deepEqual(mischerBefehl(grp, 'solo', true), { label: 'Solo group Drums', befehle: [{ befehl: 'gruppenspur_aendern', gruppe_id: 'g1', solo: true }] });
  assert.deepEqual(mischerBefehl(grp, 'solo', false), { label: 'Unsolo group Drums', befehle: [{ befehl: 'gruppenspur_aendern', gruppe_id: 'g1', solo: false }] });
  assert.deepEqual(mischerBefehl(grp, 'pan', 0.25), { label: 'Balance group Drums', befehle: [{ befehl: 'gruppenspur_aendern', gruppe_id: 'g1', pan: 0.25 }] });
});

test('mischerBefehl: return mute, solo and pan', () => {
  assert.deepEqual(mischerBefehl(ret, 'mute', true), { label: 'Mute return Echo', befehle: [{ befehl: 'return_aendern', return_id: 'r1', mute: true }] });
  assert.deepEqual(mischerBefehl(ret, 'mute', false), { label: 'Unmute return Echo', befehle: [{ befehl: 'return_aendern', return_id: 'r1', mute: false }] });
  assert.deepEqual(mischerBefehl(ret, 'solo', true), { label: 'Solo return Echo', befehle: [{ befehl: 'return_aendern', return_id: 'r1', solo: true }] });
  assert.deepEqual(mischerBefehl(ret, 'solo', false), { label: 'Unsolo return Echo', befehle: [{ befehl: 'return_aendern', return_id: 'r1', solo: false }] });
  assert.deepEqual(mischerBefehl(ret, 'pan', -0.5), { label: 'Balance return Echo', befehle: [{ befehl: 'return_aendern', return_id: 'r1', pan: -0.5 }] });
});

const punkte = [{ beat: 0, wert: -20, form: 'linear' }, { beat: 8, wert: 0, form: 'linear' }];
test('levelZustand: no lane, a lane without a beat, a lane at a beat', () => {
  assert.deepEqual(levelZustand({ fader_db: -3 }, 4), { db: -3, auto: false, treibt: false });
  const g = { fader_db: -3, automation: [{ ziel: 'fader', punkte }] };
  assert.deepEqual(levelZustand(g, null), { db: -3, auto: true, treibt: false });
  const z = levelZustand(g, 4);
  assert.equal(z.auto, true); assert.equal(z.treibt, true);
  assert.equal(z.db, laneWert(punkte, 4, 'fader'));
  assert.deepEqual(levelZustand(null, 4), { db: undefined, auto: false, treibt: false });
});

test('the four parts return nothing while the mixer switch is off', () => {
  const host = { schalter: { mischer: false }, projekt: () => ({ gruppen: [], returns: [] }), kopfBeat: () => null, beimBild: () => {} };
  assert.deepEqual(mischerKopf(host, grp, []), []);
  assert.deepEqual(mischerZeile(host, grp, []), []);
  assert.equal(untertitelEl(host, grp), null);
  assert.deepEqual(levelStand(host, { ...grp, fader_db: -5 }), { db: -5, auto: false });
});

test('levelStand reads the strip of the project at the playhead', () => {
  const g = { id: 'g1', fader_db: -3, automation: [{ ziel: 'fader', punkte }] };
  const host = { schalter: { mischer: true }, projekt: () => ({ gruppen: [g], returns: [] }), kopfBeat: () => 8 };
  assert.deepEqual(levelStand(host, grp), { db: laneWert(punkte, 8, 'fader'), auto: true });
});

test('a group with a fader lane made by auto_neu shows treibt at the playhead and the lane value (W2-K1)', async () => {
  const { fuehreAus } = await import('../project/commands.ts');
  const { neuesProjekt } = await import('../project/model.ts');
  let p = fuehreAus(neuesProjekt('T'), { befehl: 'gruppenspur_neu', name: 'G' }).projekt;
  const gid = p.gruppen[0].id;
  p = fuehreAus(p, { befehl: 'auto_neu', strang_id: gid, ziel: 'fader', punkte }).projekt;
  const host = { schalter: { mischer: true }, projekt: () => p, kopfBeat: () => 8 };
  const z = levelZustand(p.gruppen[0], 8);
  assert.equal(z.treibt, true); assert.equal(z.auto, true);
  assert.deepEqual(levelStand(host, { art: 'grp', id: gid, name: 'G' }), { db: laneWert(punkte, 8, 'fader'), auto: true });
});

// A return card in PRODUCTION (mixer switch on) carries the delete control; it asks first and then sends return_loeschen (the same question as the card's right click menu).
async function fxKarteAufbau(host) {
  const { installiere } = await import('./helpers/pages_mock.mjs');
  installiere();
  const { fxKarte } = await import('../public/dock/karten.js');
  const { DOCK_TEXT } = await import('../public/dock/dock.js');
  const r = { id: 'r1', nr: 1, name: 'Echo', farbe: '#e0a33e', fader_db: 0, mute: false, hall: { an: true, pre: 0.04, decay: 0.5, groesse: 0.3, tief: 0.5, highcut: 0.8, fahne: 0.6 }, inserts: [] };
  const projekt = { returns: [r], spuren: [], gruppen: [] };
  const gesendet = [], gefragt = [];
  const h = { ansicht: 'production', schalter: { mischer: true }, projekt: () => projekt, kurz: () => 'R1', kopfBeat: () => null, beimBild: () => {}, adapterCtx: { st: { projekt } },
    frage: async (t) => { gefragt.push(t); return h.antwort; }, aendere: async (label, befehle) => { gesendet.push([label, befehle]); return true; }, antwort: true, ...host };
  const werk = { host: h, T: DOCK_TEXT, frisch: [], modell: null, gen: 0, returnVon: () => r, sendeVon: () => [], strangVon: () => r };
  const el = fxKarte(werk, r, 0);
  const weg = el.querySelector('[data-w="karte-weg"]');
  return { el, weg, gesendet, gefragt, h };
}
const ruhig = () => new Promise((ok) => setImmediate(ok));

test('PRODUCTION return card: the delete control is there and asks first (Cancel sends nothing, Delete sends return_loeschen)', async () => {
  const a = await fxKarteAufbau({});
  assert.ok(a.weg, 'the card head has a delete button');
  assert.equal(a.weg.title, 'Delete this return');
  a.h.antwort = false;
  a.weg.dispatch('click'); await ruhig();
  assert.deepEqual(a.gefragt, ['Delete the return Echo? (Undo brings it back)']);
  assert.deepEqual(a.gesendet, [], 'cancelled: nothing is written');
  a.h.antwort = true;
  a.weg.dispatch('click'); await ruhig();
  assert.deepEqual(a.gesendet, [['Delete return Echo', [{ befehl: 'return_loeschen', return_id: 'r1' }]]]);
});

test('return card: the live session (mixer on, no production) keeps deleting to the right click menu; STUDIO keeps its button and wording', async () => {
  const sitzung = await fxKarteAufbau({ ansicht: 'session' });
  assert.equal(sitzung.weg, null);
  const studio = await fxKarteAufbau({ ansicht: 'werkbank', schalter: { mischer: false } });
  assert.ok(studio.weg);
  assert.equal(studio.weg.title, 'Remove this effect from the rack');
  studio.weg.dispatch('click'); await ruhig();
  assert.match(studio.gefragt[0], /^Remove the effect Echo from the rack\?/);
});
