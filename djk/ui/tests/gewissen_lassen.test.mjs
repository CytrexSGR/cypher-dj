// Wave 28 S6: the counter per voice learns three things. (a) `lassen {strom, takte}` freezes one counter on purpose: the row reads `gelassen`, counts nothing
// for that many bars and counts on afterwards. (b) A sound ride resets the age of a frame or bass voice (their turn means a change of sound), not of the others.
// (c) Graphs named resonator-, pluck-, keys- and lead- are leads until a role is set. Pure book with a clock the test sets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Gewissen, GewissenFehler, standardRolle, istKlangFahrt, LASSEN_TAKTE } from '../areas/live/gewissen.ts';

const bau = (takt = 100) => { const uhr = { takt }; const g = new Gewissen({ takt: () => uhr.takt }); return { uhr, g }; };
const schreib = (g, strom, text) => g.muster(strom, { text, inhalt: text, spielt: true });
const zeile = (g, strom, vorschlag = () => 'figur') => g.stand(vorschlag).stand.find((z) => z.strom === strom);

test('(c) resonator-, pluck-, keys- and lead- graphs are leads; the other kinds keep their roles', () => {
  for (const graph of ['resonator-marimba', 'pluck-bell', 'keys-ep', 'lead-saw', 'Lead-Acid']) assert.equal(standardRolle({ strom: 5, ziel: null, graph }), 'lead', graph);
  assert.equal(standardRolle({ strom: 5, ziel: null, graph: 'pad-warm' }), 'textur');
  assert.equal(standardRolle({ strom: 5, ziel: null, graph: 'bass-sub' }), 'bass');
  assert.equal(standardRolle({ strom: 5, ziel: null, graph: 'kick-808' }), 'geruest');
  assert.equal(standardRolle({ strom: 5, ziel: null, graph: 'percussion-conga' }), 'perkussion');
  assert.equal(standardRolle({ strom: 5, ziel: null, graph: 'chime-x' }), 'figur');
  assert.equal(standardRolle({ strom: 5, ziel: null, graph: 'keysynth' }), 'figur', 'only the prefix with the hyphen');
});

test('(a) lassen freezes the counter: urteil gelassen, the number stays, the row says until which bar', () => {
  assert.equal(LASSEN_TAKTE, 32);
  const { uhr, g } = bau(100);
  schreib(g, 5, 'a');
  uhr.takt = 160;   // 60 bars x 3.0 x 1.5 = 270 as a lead
  const lead = () => 'lead';
  assert.equal(zeile(g, 5, lead).gewissen, 270);
  g.lassen(5);
  uhr.takt = 180;
  const z = zeile(g, 5, lead);
  assert.deepEqual([z.urteil, z.gewissen, z.takte_alt, z.gelassen_bis], ['gelassen', 270, 60, 192], 'frozen at bar 160 for 32 bars: until bar 192');
  uhr.takt = 191;
  assert.equal(zeile(g, 5, lead).urteil, 'gelassen');
});

test('(a) after the window the counter counts on from where it stood: the frozen bars are not counted', () => {
  const { uhr, g } = bau(100);
  schreib(g, 5, 'a');
  uhr.takt = 160;
  g.lassen(5, 8);
  uhr.takt = 168;
  let z = zeile(g, 5, () => 'lead');
  assert.deepEqual([z.urteil, z.gelassen_bis], ['ueberfaellig', undefined], 'the window is over at bar 168');
  assert.equal(z.takte_alt, 60);
  uhr.takt = 178;
  z = zeile(g, 5, () => 'lead');
  assert.deepEqual([z.takte_alt, z.gewissen], [70, 315]);
});

test('(a) a lassen of 1 bar and the longest are fine; every other number is refused with takte', () => {
  const { g } = bau(100);
  schreib(g, 5, 'a');
  g.lassen(5, 1); g.lassen(5, 128);
  for (const x of [0, -1, 129, 1.5, '8', NaN, null]) {
    assert.throws(() => g.lassen(5, x), (e) => e instanceof GewissenFehler && e.code === 400 && e.fehler === 'takte', String(x));
  }
});

test('(a) a silent stream cannot be left alone: 409 strom_still', () => {
  const { g } = bau(100);
  assert.throws(() => g.lassen(5), (e) => e instanceof GewissenFehler && e.code === 409 && e.fehler === 'strom_still');
  schreib(g, 5, 'a');
  g.muster(5, { text: 'silence', inhalt: null, spielt: false });
  assert.throws(() => g.lassen(5), (e) => e.fehler === 'strom_still');
});

test('(a) a change of material ends the freeze; silence and a new start end it too', () => {
  const { uhr, g } = bau(100);
  schreib(g, 5, 'a');
  uhr.takt = 150;
  g.lassen(5);
  uhr.takt = 160;
  schreib(g, 5, 'b');
  let z = zeile(g, 5);
  assert.deepEqual([z.urteil, z.takte_alt, z.gelassen_bis], ['frisch', 0, undefined]);
  g.lassen(5);
  g.muster(5, { text: 'silence', inhalt: null, spielt: false });
  uhr.takt = 165;
  schreib(g, 5, 'c');
  z = zeile(g, 5);
  assert.equal(z.gelassen_bis, undefined);
});

test('(a) gelobt keeps the freeze (the age restarts at 0, the stream is still left alone); zu_viel on a left stream ends it', () => {
  const { uhr, g } = bau(100);
  schreib(g, 5, 'a');
  uhr.takt = 150;
  g.lassen(5, 40);
  g.gelobt();
  uhr.takt = 160;
  assert.equal(zeile(g, 5).urteil, 'gelassen');
  g.zuViel(5);
  const z = zeile(g, 5);
  assert.deepEqual([z.urteil, z.gewissen, z.gelassen_bis], ['ueberfaellig', 72, undefined]);
});

test('(a) a left stream is no overdue hint and not the voice of the line; the line goes on to the next one', () => {
  const { uhr, g } = bau(100);
  schreib(g, 5, 'a'); schreib(g, 6, 'b');
  uhr.takt = 200;
  const rolle = (n) => (n === 5 ? 'lead' : 'figur');
  assert.match(g.hinweis(null, rolle), /^stream 5 \(lead\)/);
  g.lassen(5);
  assert.match(g.hinweis(null, rolle), /^stream 6 \(figur\)/);
  const st = g.stand(rolle);
  assert.match(st.zeile, /^Stream 6 \(figur\) is next/);
  g.lassen(6);
  assert.equal(g.hinweis(null, rolle), null);
  assert.match(g.stand(rolle).zeile, /^Nothing is due: every voice is left alone/);
});

test('(b) a sound ride resets the age of a frame or bass voice, and not of a lead, a figure, a texture or a percussion voice', () => {
  const { uhr, g } = bau(100);
  const rollen = { 1: 'geruest', 2: 'bass', 3: 'lead', 5: 'figur', 6: 'textur', 7: 'perkussion' };
  const vorschlag = (n) => rollen[n];
  for (const n of Object.keys(rollen)) schreib(g, Number(n), `m${n}`);
  uhr.takt = 150;
  for (const n of Object.keys(rollen)) g.fahrt(Number(n), vorschlag);
  const alt = (n) => zeile(g, n, vorschlag).takte_alt;
  assert.deepEqual([alt(1), alt(2)], [0, 0], 'frame and bass restart');
  assert.deepEqual([alt(3), alt(5), alt(6), alt(7)], [50, 50, 50, 50], 'the others do not');
  assert.equal(zeile(g, 2, vorschlag).quelle, 'klang');
});

test('(b) the role the agent set wins over the guess; a ride on a silent stream does nothing', () => {
  const { uhr, g } = bau(100);
  schreib(g, 3, 'a');
  g.rolle(3, 'bass');
  uhr.takt = 140;
  g.fahrt(3, () => 'lead');
  assert.equal(zeile(g, 3).takte_alt, 0);
  g.fahrt(9, () => 'bass');
  assert.equal(g.stand(() => 'bass').stand.find((z) => z.strom === 9), undefined);
});

test('(b) what is a sound ride: fahre of any parameter but Volume, setze of a filter parameter; nothing else', () => {
  assert.equal(istKlangFahrt({ aktion: 'fahre', parameter: 'Filter 1 Cutoff', ziel: 40, sekunden: 8 }), true);
  assert.equal(istKlangFahrt({ aktion: 'fahre', parameter: 'Osc 1 Pitch', ziel: 3, sekunden: 8 }), true);
  assert.equal(istKlangFahrt({ aktion: 'fahre', parameter: 'Volume', ziel: -12, sekunden: 8 }), false, 'a level is no sound ride');
  assert.equal(istKlangFahrt({ aktion: 'setze', werte: { 'Filter 1 Cutoff': 40 } }), true);
  assert.equal(istKlangFahrt({ aktion: 'setze', werte: { 'Osc 1 Pitch': 2 } }), false);
  assert.equal(istKlangFahrt({ aktion: 'lade', name: 'x' }), false, 'lade has its own rule');
  assert.equal(istKlangFahrt({ aktion: 'param', name: 'Knob 1', wert: 0.5 }), false);
  assert.equal(istKlangFahrt({}), false);
});
