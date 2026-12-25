// Effekt-Sektion: Kennlinie wie komp_dsp (Gl. 4), Presets der Seite gleich denen des VST3.
import { liesApp } from './helpers/app_source.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GERAETE } from '../presets/devices.ts';
import { WERK_FELDER, WERK_STREIFEN, werkText, werkzeugStreifenHtml, werkzeugKlickNach, werkzeugAnfrage, setzeWerkzeug,
  BUS_FELDER, BUS_KANAELE, busStreifenHtml, limiterZustand, LIMITER_GRUND, mixAufnehmen, mixLesung, MIX_FRIST_MS,
  GATE_KANAELE, gateAufnehmen, mixAblaufIn, MIX_FELDER } from '../public/effects.js';
import { kanalArtVon, kernGeraetAnfragen, kernGeraetWerte } from '../public/presets.js';
import { FX_KANAELE, FX_INDEX } from '../public/live_kanaele.js';
import { CONTAINER, STROEME, fxIndex, stromKanal } from '../public/kanaele.js';
import { REGLER } from '../../conductor/src/controls_info.ts';
import { pultPlaces, pultMixIndexListe } from '../public/pult.js';
import { GRAPH_KANAL_ART, BK_KNOB_KANAELE, BK_KNOB_MIT_GRAPH, GRAPH_HOST_KANAELE } from '../public/effects.js';
import { SC_KICK, kennlinie, kennlinienPfad, KOMP_PRESETS, fxInhaltText } from '../public/effects.js';
import { knobListe, KNOB_GRUPPE, htmlText, bkKnobListe, bkKnobNummern, bkLernNummern, knopfErsatzName, graphWahlOptionen, graphWahlHtml, instrumentWahlHtml, instrumentKnopfText, instrumentQuellen, hostName, GRAPH_KATEGORIEN, lernKnopfHtml, lernStand } from '../public/effects.js';
import { pultContainerPfad } from '../public/pult.js';

test('Cypher Modular S2 knobListe: alle gemeldeten Knobs bleiben bedienbar (benannt oder nicht), Namen aus dem Graphen, ohne Namen „Param n“, nie „Knob n“; Surge ohne Knobs → leer', () => {
  const l = knobListe({ Volume: 0.75, 'Knob 1': 0.25, 'Knob 2': 1.5, 'Knob 8': 0 }, { 'Knob 1': 'Cutoff' });
  assert.deepEqual(l, [
    { nr: 1, param: 'Knob 1', name: 'Cutoff', wert: 0.25 },
    { nr: 2, param: 'Knob 2', name: 'Param 2', wert: 1 },
    { nr: 8, param: 'Knob 8', name: 'Param 8', wert: 0 },
  ], 'the host parameter stays "Knob n" (what /klang param takes), the shown name is the graph\'s, a knob without a name is still listed');
  const ohne = knobListe({ 'Knob 1': 0.25, 'Knob 2': 1.5 });
  assert.deepEqual(ohne.map((x) => [x.param, x.name, x.wert]), [['Knob 1', 'Param 1', 0.25], ['Knob 2', 'Param 2', 1]]);
  assert.deepEqual(knobListe({ 'Knob 1': 0.5 }, { 'Knob 1': '' }).map((x) => x.name), ['Param 1'], 'an empty name is no name');
  assert.deepEqual(knobListe({ volume: -12, a_filter1_cutoff: 0.4 }), []);
  assert.deepEqual(knobListe(undefined), []);
  assert.deepEqual(knobListe({ 'Knob 3': 'x', 'Knob 4': NaN }), []);
  assert.deepEqual(KNOB_GRUPPE, { 'erz/2': 'bass', 'erz/3': 'melodie' });
});

test('bkKnobListe: a knob that still carries a MIDI assignment stays in the list (named Param n when the graph does not define it), so the assignment can be seen and removed', () => {
  const zu = [{ pfad: 'deck/2/bk/6', kanal: 1, nr: 74 }, { pfad: 'deck/1/bk/2', kanal: 1, nr: 1 }, { pfad: 'deck/2/bk/x', kanal: 1, nr: 2 }, { pfad: 'deck/2/bk/99', kanal: 1, nr: 3 }, { pfad: 'deck/2/host/6', kanal: 1, nr: 4 }];
  assert.deepEqual(bkLernNummern('deck/2', zu), [6]);
  const ohneGraph = bkKnobListe('deck/2', {}, { graph: null, zuordnungen: zu });
  assert.deepEqual(ohneGraph.map((k) => [k.pfad, k.name]), [['deck/2/bk/6', 'Param 6']], 'no graph: only the assigned knob');
  const mitGraph = bkKnobListe('deck/2', { 'deck/2/bk/6': 0.3 }, { graph: { name: 'a', regler_namen: { 1: 'Rate', 6: 'Depth' } }, zuordnungen: zu });
  assert.deepEqual(mitGraph.map((k) => [k.pfad, k.name]), [['deck/2/bk/1', 'Rate'], ['deck/2/bk/6', 'Depth']], 'a knob the graph defines is listed once');
  assert.deepEqual(bkKnobListe('deck/2', {}, { graph: null, zuordnungen: [] }), []);
  assert.deepEqual(bkKnobListe('erz/4', {}, { graph: null, zuordnungen: [{ pfad: 'erz/4/bk/1' }] }), [], 'a channel without graph knobs stays without');
});

test('Kennlinie: unter dem Knie unverändert, darüber 1/R, Knie stetig (Werte wie comp_dsp/tests/komp.rs)', () => {
  assert.equal(kennlinie(-40, -20, 4, 10), -40);
  assert.ok(Math.abs(kennlinie(0, -20, 4, 10) - -15) < 1e-9);
  assert.ok(Math.abs(kennlinie(-20, -20, 4, 10) - (-20 - 0.9375)) < 1e-9);
  assert.ok(Math.abs(kennlinie(-15, -20, 4, 10) - (-20 + 5 / 4)) < 1e-9);
  assert.ok(Math.abs(kennlinie(-16, -20, 4, 0) - -19) < 1e-9);
});

test('Kennlinienpfad: 121 Punkte, beginnt links unten, Makeup hebt', () => {
  const p = kennlinienPfad(-20, 4, 0, 120, 84);
  assert.equal(p.split(' L').length, 121);
  assert.ok(p.startsWith('M0.0,84.0'));
  assert.notEqual(kennlinienPfad(-20, 4, 6, 120, 84), p);
});

test('Presets der Seite = Presets des VST3; Sidechain = der Container des Kick (SC_KICK, beim Anwenden aufgelöst), sonst ausdrücklich 0', () => {
  const vst = JSON.parse(readFileSync(new URL('../../instruments/comp/presets/presets.json', import.meta.url), 'utf8'));
  const feld = { thresh: 'schwelle', ratio: 'ratio', attack: 'attack', release: 'release', makeup: 'makeup', mix: 'mix' };
  const alle = Object.entries(vst).filter(([n]) => !n.startsWith('_'));
  assert.deepEqual(Object.keys(KOMP_PRESETS).sort(), alle.map(([n]) => n).sort());
  for (const [n, w] of alle) {
    for (const [a, b] of Object.entries(feld)) assert.equal(KOMP_PRESETS[n][b], w[a], `${n} ${b}`);
    assert.equal(KOMP_PRESETS[n].sc, w.extsc ? SC_KICK : 0, `${n} sc`);
  }
});

test('Inhalt je Kanal aus der Lage: Container aus plaetze (Typ und Modul je Platz), Strudel mit Klang', () => {
  const lage = { decks: [{ deck: 1, status: 3, titel: 'Uppermost', camelot: '1A' }, { deck: 2, status: 0 }],
    boxen: { 1: { status: 3, name: 'stale-loop', beats: 8 } },   // the retired loop boxes are not read any more
    plaetze: [{ typ: 'track' }, { typ: 'seq', gruppe: 'g-seq' }, { typ: 'loops', gruppe: 'g-loops' }, { typ: 'leer' }],
    studio: { stroeme: [{ strom: 1, autonom: true, text_kurz: 'stack(s("bd*4"))' }, { strom: 2, autonom: false, text_kurz: 'silence' }], klang: { bass: 'vst3:rb338' } } };
  assert.equal(fxInhaltText('deck/1', lage), '▶ Uppermost · 1A');   // place A holds a track: the deck title
  assert.equal(fxInhaltText('deck/2', lage), 'seq · g-seq', 'a SEQ deck in place B is not "empty"');
  assert.equal(fxInhaltText('pad/1', lage), 'loops · g-loops', 'place C reads its place, not boxen');
  assert.equal(fxInhaltText('pad/2', lage), 'empty');
  assert.equal(fxInhaltText('pad/2', { plaetze: [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'stems', gruppe: 'g-st' }] }), 'stems · g-st');
  assert.equal(fxInhaltText('deck/2', { decks: [] }), 'empty', 'no live project: empty');
  assert.equal(fxInhaltText('erz/1', lage), '▶ stack(s("bd*4"))');
  assert.equal(fxInhaltText('erz/2', lage), 'rb338 · silence · AUTO off');
});

test('Cypher Modular S2 htmlText: Knob-Namen aus der Graphdatei gehen als Text, nicht als HTML auf die Seite (Review F2)', () => {
  assert.equal(htmlText('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(htmlText(`a"b'c&d`), 'a&quot;b&#39;c&amp;d');
  assert.equal(htmlText('Cutoff'), 'Cutoff');
});

test('S5r bkKnobListe: only the knobs the graph defines, value from the control state (default 0.5), none without a graph and none for host channels', () => {
  const g = { name: 'a', regler_namen: { 1: 'Rate', 3: 'Depth', 4: 'Mix' } };
  const l = bkKnobListe('deck/2', { 'deck/2/bk/3': 0.8, 'deck/2/bk/4': 7, 'deck/1/bk/1': 0.1, 'deck/2/bk/5': 'x' }, { graph: g });
  assert.deepEqual(l.map((k) => k.pfad), ['deck/2/bk/1', 'deck/2/bk/3', 'deck/2/bk/4']);
  assert.deepEqual(l.map((k) => k.name), ['Rate', 'Depth', 'Mix']);
  assert.deepEqual(l.map((k) => k.wert), [0.5, 0.8, 1]);   // 7 is clamped, a missing state falls back to the default
  assert.deepEqual(bkKnobListe('pad/1', undefined, { graph: g }).map((k) => k.wert), [0.5, 0.5, 0.5]);
  assert.equal(bkKnobListe(stromKanal(1), {}, { graph: g }).length, 3);
  // no graph, no knobs: there is no "Knob 1..8" row list any more
  for (const k of ['deck/2', 'pad/1', stromKanal(1)]) assert.deepEqual(bkKnobListe(k, {}), [], k);
  // channels with an instrument host block (Knob 1..8 through /klang) get none here
  for (const k of ['erz/4', 'bus/1']) assert.deepEqual(bkKnobListe(k, {}, { graph: g }), [], k);
  // an effect chain has them in every slot, also on the master and the loop player
  for (const k of ['deck/2.2', 'place/5.4', 'loops/1.3', 'master', 'master.2']) assert.deepEqual(bkKnobListe(k, {}, { graph: g }).map((x) => x.pfad), [1, 3, 4].map((n) => `${k}/bk/${n}`), k);
});

test('S5r no placeholder names: a knob without a name gets the substitute "Param n", never "Knob n"; knobs follow regler_namen and the ranges of the panel answer', () => {
  assert.equal(knopfErsatzName(5), 'Param 5');
  const n = (g) => bkKnobNummern(g);
  assert.deepEqual(n({ name: 'a', regler_namen: {} }), []);
  assert.deepEqual(n(null), []);
  assert.deepEqual(n({ name: 'a', regler_namen: { 1: 'x', 8: 'y' } }), [1, 8], 'no padding up to eight');
  assert.deepEqual(n({ name: 'a', regler_namen: { 64: 'last', 65: 'over', 0: 'zero', x: 'nope' } }), [64], 'outside 1..64 does not count');
  assert.deepEqual(n({ name: 'a', regler_namen: { 2: 'two' }, regler: { 12: { min: 0, max: 1, log: false }, 2: { min: 0, max: 1, log: false } } }), [2, 12], 'the ranges of a panel answer count too');
  const l = bkKnobListe('erz/5', { 'erz/5/bk/9': 0.2, 'erz/5/bk/32': 0.9 }, { graph: { name: 'a', regler_namen: { 64: 'Last' }, regler: { 9: { min: 0, max: 4, log: false, vorgabe: 0.25 }, 32: { min: 0, max: 1, log: false, vorgabe: 0.5 } } } });
  assert.deepEqual(l.map((k) => [k.pfad, k.name, k.wert]), [['erz/5/bk/9', 'Param 9', 0.2], ['erz/5/bk/32', 'Param 32', 0.9], ['erz/5/bk/64', 'Last', 0.5]]);
  assert.deepEqual(l[0].bereich, { min: 0, max: 4, log: false, vorgabe: 0.25 }, 'the range travels with the knob (real units in the readout)');
  assert.equal(bkKnobListe('deck/1', {}, { graph: { name: 'a', regler_namen: {}, regler: { 3: { min: 0, max: 1, log: false, vorgabe: 0.8 } } } })[0].wert, 0.8, 'without a stored value the default of the range');
  for (const k of l) assert.doesNotMatch(k.name, /^Knob/);
});

// ---- Baukasten S12 task 3: graph picker and named graph knobs --------------------------------------------------------------
const GRAPHEN = [
  { name: 'sampler-fairlight', art: 'instrument', regler_namen: { 1: 'Rate', 2: 'Reverse (top third)' } },
  { name: 'saite', art: 'instrument', regler_namen: {} },
  { name: 'fx-bandecho', art: 'effekt', regler_namen: { 1: 'Time' } },
  { name: 'fx-takt-pump', art: 'effekt', regler_namen: {} },
];

test('S12 bkKnobListe: erz/3 with a loaded graph lists the knobs it defines, named from regler_namen; without a graph none (Surge knobs stay)', () => {
  const g = { name: 's', regler_namen: { 1: 'Rate', 2: 'Depth' } };
  const l = bkKnobListe('erz/3', { 'erz/3/bk/2': 0.25 }, { graph: g });
  assert.equal(l.length, 2);
  assert.equal(l[0].name, 'Rate');
  assert.equal(l[1].name, 'Depth');
  assert.equal(l[1].wert, 0.25);
  assert.equal(l[0].pfad, 'erz/3/bk/1');
  assert.deepEqual(bkKnobListe('erz/3', {}), [], 'no graph: the Surge knobs stay');
  assert.deepEqual(bkKnobListe('erz/3', {}, { graph: null }), []);
  assert.equal(bkKnobListe('erz/2', {}, { graph: g }).length, 2);
  assert.equal(bkKnobListe('deck/1', {}, { graph: g })[0].name, 'Rate', 'effect channels name their knobs too');
  assert.deepEqual(bkKnobListe('deck/1', {}), [], 'a channel without graph info has no knobs');
  // S14: the send returns fx/3, fx/4 have the kern knobs fx/<n>/bk/<nr> (flipped from [] in S12)
  const f3 = bkKnobListe('fx/3', { 'fx/3/bk/2': 0.8 }, { graph: g });
  assert.deepEqual(f3.map((x) => x.pfad), ['fx/3/bk/1', 'fx/3/bk/2']);
  assert.equal(f3[0].name, 'Rate');
  assert.equal(f3[1].wert, 0.8);
  assert.deepEqual(bkKnobListe('fx/4', {}), [], 'no graph info: no knobs');
  assert.deepEqual(bkKnobListe('fx/2', {}, { graph: g }), [], 'fx/2 is the hall: no graph knobs');
  assert.deepEqual(bkKnobListe('fx/1', {}, { graph: g }), []);
});

test('S12 graphWahlOptionen: first option "—", instruments only on erz/2, erz/3, effects only on deck, master and fx returns, none on erz/1', () => {
  const namen = (k, geladen) => graphWahlOptionen(k, GRAPHEN, geladen).map((o) => o.wert);
  assert.deepEqual(namen('erz/3'), ['', 'saite', 'sampler-fairlight']);   // ordered by the title (here the file name)
  assert.deepEqual(namen('erz/2'), ['', 'saite', 'sampler-fairlight']);
  assert.deepEqual(namen('deck/1'), ['', 'fx-bandecho', 'fx-takt-pump']);
  assert.deepEqual(namen('fx/3'), ['', 'fx-bandecho', 'fx-takt-pump']);
  assert.deepEqual(namen('fx/4'), ['', 'fx-bandecho', 'fx-takt-pump']);
  assert.deepEqual(namen('erz/1'), [], 'stream 1 is a drum kit: no instrument picker');
  assert.deepEqual(namen('master'), ['', 'fx-bandecho', 'fx-takt-pump'], 'the DJ master sum takes effects');
  assert.equal(graphWahlOptionen('erz/3', GRAPHEN)[0].text, 'Surge XT', 'the empty entry of erz/2, erz/3 is the host');
  assert.equal(graphWahlOptionen('deck/1', GRAPHEN)[0].text, '—', 'effects keep the dash');
  const o = graphWahlOptionen('erz/3', GRAPHEN, 'saite');
  assert.deepEqual(o.map((x) => x.gewaehlt), [false, true, false]);
  assert.equal(graphWahlOptionen('erz/3', GRAPHEN, '')[0].gewaehlt, true, 'nothing loaded: the host entry is chosen');
  // a loaded graph that is not in the list (file gone) still shows up, so the picker does not lie
  const fremd = graphWahlOptionen('erz/3', GRAPHEN, 'weg');
  assert.deepEqual(fremd.at(-1), { wert: 'weg', text: 'weg', gewaehlt: true, kategorie: 'sonst' });
});

test('S12 graphWahlHtml: option texts and values are escaped', () => {
  const html = graphWahlHtml('deck/1', [{ name: '<b>x', art: 'effekt', regler_namen: {} }], '');
  assert.ok(html.startsWith('<select') && html.includes('data-graphwahl="deck/1"'), html);
  assert.ok(!html.includes('<b>'), html);
  assert.ok(html.includes('&lt;b&gt;x'), html);
  assert.equal(graphWahlHtml('erz/1', GRAPHEN, ''), '', 'no picker where no graph can go');
});

// S14: the wiring in app.js is DOM code that no unit test runs; this pins by text that the pieces are connected (the live
// behaviour was not measured in a browser in this slice, see docs/architecture/stand/baukasten-s14.md)
test('S14 app.js wiring (text check): the knobs of every .sendzeile row are bound after every graph refresh and follow /e/regler', () => {
  const app = liesApp();
  assert.ok(!/fixed at 0\.5/.test(app));
  const rumpf = (name) => { const i = app.indexOf(`function ${name}(`); assert.ok(i >= 0, name); return app.slice(i, app.indexOf('\n}\n', i)); };
  for (const f of ['holeGraphen', 'setzeGraphenGeladen']) assert.ok(rumpf(f).includes('baueSendKnobs();'), `${f} binds the send knobs`);
  // the expression is built from the send targets of pult.js (^(?:fx/3|fx/4)/bk/); tests/one_source_page_paths.test.mjs proves it equal to the old literal
  assert.ok(/if \(SEND_KNOB_ECHO\.test\(f\.pfad\)\) zeigeSendKnobs\(\);/.test(app), '/e/regler refreshes the send knobs');
  assert.ok(/const SEND_KNOB_ECHO = new RegExp\(String\.raw`\^\(\?:\$\{pultStreamSendTargets\.join\('\|'\)\}\)\\\/bk\\\/`\);/.test(app), 'the send knob echo follows the send targets');
});

// ---- S19: learn button and badge on the graph knobs ----

test('S19 lernKnopfHtml: a free knob gets an enabled M button with the data-lern path and the learn tooltip', () => {
  const h = lernKnopfHtml('erz/5/bk/3', null, { midi: true, wartet: null });
  assert.match(h, /<button[^>]*data-lern="erz\/5\/bk\/3"/);
  assert.match(h, />M<\/button>/);
  assert.match(h, /title="Learn: click, then move a knob on your MIDI controller"/);
  assert.doesNotMatch(h, /disabled/);
  assert.doesNotMatch(h, /data-lern-weg/);
  assert.doesNotMatch(h, /class="[^"]*wartet/);
});

test('S19 lernKnopfHtml: a learned knob shows the badge "CC74 ch1" and a remove control that names the path', () => {
  const h = lernKnopfHtml('erz/5/bk/3', { kanal: 1, nr: 74 }, { midi: true, wartet: null });
  assert.match(h, /class="lern-badge chip chip-fest chip-klein"[^>]*>CC74 ch1</);
  assert.match(h, /data-lern-weg="erz\/5\/bk\/3"/);
  assert.match(h, /title="[^"]*erz\/5\/bk\/3[^"]*"/);
});

test('W24 U5 lernKnopfHtml: a learned knob on channel 0 reads "ch any" in the badge, the title and the remove control, never "ch0"', () => {
  const h = lernKnopfHtml('erz/5/bk/3', { kanal: 0, nr: 74 }, { midi: true, wartet: null });
  assert.match(h, /class="lern-badge chip chip-fest chip-klein"[^>]*>CC74 ch any</);
  assert.match(h, /is driven by CC74 ch any"/);
  assert.match(h, /\(CC74 ch any\)"/);
  assert.doesNotMatch(h, /ch0/);
  assert.match(lernKnopfHtml('erz/5/bk/3', { kanal: 16, nr: 1 }, { midi: true }), />CC1 ch16</, 'a real channel stays a number');
});

test('S19 lernKnopfHtml: without a MIDI input the button is disabled and says where to assign one', () => {
  const h = lernKnopfHtml('erz/5/bk/3', null, { midi: false, wartet: null });
  assert.match(h, /disabled/);
  assert.match(h, /title="Assign a MIDI input under Devices first"/);
});

test('S19 lernKnopfHtml: the waiting knob blinks and asks for a move; another knob is not waiting', () => {
  const h = lernKnopfHtml('erz/5/bk/3', null, { midi: true, wartet: 'erz/5/bk/3' });
  assert.match(h, /class="lern tb tb-klein wartend wartet"/);
  assert.match(h, /move a knob…/);
  assert.doesNotMatch(h, /disabled/);
  const andere = lernKnopfHtml('erz/5/bk/4', null, { midi: true, wartet: 'erz/5/bk/3' });
  assert.doesNotMatch(andere, /wartet/);
});

test('S19 lernKnopfHtml: a hostile path does not break out of the attributes (the function does not trust its input)', () => {
  const pfad = 'erz/5/bk/3"><img onerror=x>';
  for (const h of [lernKnopfHtml(pfad, null, { midi: true, wartet: null }), lernKnopfHtml(pfad, { kanal: 1, nr: 74 }, { midi: true, wartet: pfad })]) {
    assert.doesNotMatch(h, /<img/);
    assert.doesNotMatch(h, /"><img/);
    assert.ok(h.includes('&quot;'), 'the quote is escaped');
  }
});

test('S19 lernStand: the assignment of a path, or null', () => {
  const z = [{ pfad: 'erz/5/bk/3', kanal: 1, nr: 74 }, { pfad: 'deck/1/bk/2', kanal: 2, nr: 10 }];
  assert.deepEqual(lernStand(z, 'deck/1/bk/2'), z[1]);
  assert.equal(lernStand(z, 'deck/1/bk/9'), null);
  assert.equal(lernStand(undefined, 'deck/1/bk/2'), null);
});

// S17: the saved/differs marker of the graph picker and the SAVE SOUND button (pure functions, no polling)
import { bkMarke, bkSpeichernHtml } from '../public/effects.js';

test('64 knobs bkMarke: an old 8-number entry reads knobs 9..64 as 0.5 (or the graph vorgabe); a moved knob 9, 32 or 64 differs; a stored 64 array compares all', () => {
  const live = (o = {}) => ({ ...Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`erz/2/bk/${i + 1}`, 0.5])), ...o });
  const alt = [{ id: 'erz2', graph: 'juno', regler: Array(8).fill(0.5) }];
  assert.equal(bkMarke('erz/2', alt, 'juno', live()), 'gespeichert');
  assert.equal(bkMarke('erz/2', alt, 'juno', live({ 'erz/2/bk/9': 0.7 })), 'abweichend', 'knob 9 moved against an old entry');
  assert.equal(bkMarke('erz/2', alt, 'juno', live({ 'erz/2/bk/32': 0.1 })), 'abweichend', 'knob 32 moved against an old entry');
  const voll = Array(32).fill(0.5); voll[31] = 0.1;
  assert.equal(bkMarke('erz/2', [{ id: 'erz2', graph: 'juno', regler: voll }], 'juno', live({ 'erz/2/bk/32': 0.1 })), 'gespeichert');
  assert.equal(bkMarke('erz/2', [{ id: 'erz2', graph: 'juno', regler: voll }], 'juno', live()), 'abweichend');
  assert.equal(bkMarke('erz/2', alt, 'juno', live({ 'erz/2/bk/64': 0.1 })), 'abweichend', 'knob 64 moved against an old entry');
  // a knob the stored array does not carry reads as the graph's vorgabe, not as 0.5
  const bereiche = { 28: { vorgabe: 0.25 } };
  assert.equal(bkMarke('erz/2', alt, 'juno', live({ 'erz/2/bk/28': 0.25 }), bereiche), 'gespeichert');
  assert.equal(bkMarke('erz/2', alt, 'juno', live({ 'erz/2/bk/28': 0.25 })), 'abweichend', 'without the ranges the old 0.5 reading stays');
  assert.equal(bkMarke('erz/2', alt, 'juno', live({ 'erz/2/bk/28': 0.5 }), bereiche), 'abweichend');
});

test('S17 T5.1 bkMarke: no entry gives nothing, equal gives saved, any difference gives abweichend', () => {
  const alle = (w) => Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`erz/2/bk/${i + 1}`, w]));
  const gesp = [{ id: 'erz2', graph: 'juno', regler: Array(8).fill(0.5) }];
  assert.equal(bkMarke('erz/2', null, 'juno', alle(0.5)), '', 'no project');
  assert.equal(bkMarke('erz/2', [], 'juno', alle(0.5)), '', 'no entry');
  assert.equal(bkMarke('erz/3', gesp, 'juno', alle(0.5)), '', 'entry of another channel only');
  assert.equal(bkMarke('erz/2', gesp, 'juno', alle(0.5)), 'gespeichert');
  assert.equal(bkMarke('erz/2', gesp, 'juno', { ...alle(0.5), 'erz/2/bk/4': 0.51 }), 'abweichend', 'one knob off by 0.01');
  assert.equal(bkMarke('erz/2', gesp, 'juno', { ...alle(0.5), 'erz/2/bk/4': 0.5004 }), 'gespeichert', 'within 0.0005');
  assert.equal(bkMarke('erz/2', gesp, 'other', alle(0.5)), 'abweichend', 'another graph');
  assert.equal(bkMarke('erz/2', gesp, '', alle(0.5)), 'abweichend', 'nothing loaded');
  assert.equal(bkMarke('erz/2', gesp, undefined, alle(0.5)), 'abweichend');
  const unbekannt = alle(0.5); delete unbekannt['erz/2/bk/6'];
  assert.equal(bkMarke('erz/2', gesp, 'juno', unbekannt), 'gespeichert', 'an unknown live value is not a difference on the page');
  delete unbekannt['erz/2/bk/1']; unbekannt['erz/2/bk/2'] = 0.9;
  assert.equal(bkMarke('erz/2', gesp, 'juno', unbekannt), 'abweichend', 'a known difference still counts');
  assert.equal(bkMarke('fx/3', [{ id: 'fx3', graph: 'echo', regler: Array(8).fill(0.5) }], 'echo', {}), 'gespeichert', 'a channel without kern knobs compares the graph only');
});

test('S17 T5.2 bkSpeichernHtml: button only with a project and a loaded graph; marker text; the channel is escaped', () => {
  assert.equal(bkSpeichernHtml('erz/2', '', false, 'juno'), '', 'no project');
  assert.equal(bkSpeichernHtml('erz/2', '', true, ''), '', 'no graph loaded');
  assert.equal(bkSpeichernHtml('erz/2', '', true, undefined), '');
  const h = bkSpeichernHtml('erz/2', '', true, 'juno');
  assert.match(h, /<button[^>]*data-bkmerken="erz\/2"[^>]*>SAVE SOUND<\/button>/);
  assert.ok(!h.includes('bkmarke'), 'no marker without an entry');
  assert.match(bkSpeichernHtml('erz/2', 'gespeichert', true, 'juno'), /<span class="bkmarke gespeichert">saved<\/span>/);
  assert.match(bkSpeichernHtml('erz/2', 'abweichend', true, 'juno'), /<span class="bkmarke abweichend">differs from project<\/span>/);
  const boese = bkSpeichernHtml('"><img src=x>', '', true, 'juno');
  assert.ok(!boese.includes('<img'), boese);
  assert.ok(boese.includes('&quot;&gt;&lt;img'), boese);
});

test('LOAD SOUND beside SAVE SOUND: only when the channel has a saved sound; the channel is escaped; it sits next to the marker', () => {
  assert.ok(!bkSpeichernHtml('erz/2', '', true, 'juno').includes('data-bkladen'), 'nothing saved for this channel: nothing to load');
  assert.equal(bkSpeichernHtml('erz/2', 'gespeichert', false, 'juno'), '', 'no project: no keys at all');
  for (const marke of ['gespeichert', 'abweichend']) {
    const h = bkSpeichernHtml('erz/2', marke, true, 'juno');
    assert.match(h, /<button[^>]*class="bkladen tb tb-klein"[^>]*data-bkladen="erz\/2"[^>]*>LOAD SOUND<\/button>/, marke);
    assert.ok(h.indexOf('data-bkmerken') < h.indexOf('data-bkladen') && h.indexOf('data-bkladen') < h.indexOf('class="bkmarke'), 'SAVE SOUND, LOAD SOUND, marker');
  }
  const boese = bkSpeichernHtml('"><img src=x>', 'abweichend', true, 'juno');
  assert.ok(!boese.includes('<img') && boese.includes('data-bkladen="&quot;&gt;&lt;img'), boese);
});

// ---- Baukasten S18 task 7: erz/5..7 and the pads take instruments; the page strips follow the stream table -----------------------
import { INSTRUMENT_STROEME, kanalVonStrom, BK_STROEME } from '../../contract/streams.ts';

test('S18 graphWahlOptionen: erz/5..7 and erz/9, erz/10 list instruments only with "—" first; erz/4, erz/8, erz/1 list nothing', () => {
  for (const k of ['erz/5', 'erz/6', 'erz/7', 'erz/9', 'erz/10']) {
    const o = graphWahlOptionen(k, GRAPHEN, '');
    assert.deepEqual(o.map((x) => x.wert), ['', 'saite', 'sampler-fairlight'], k);
    assert.equal(o[0].text, 'Off', k);
  }
  for (const k of ['erz/4', 'erz/8', 'erz/1']) assert.deepEqual(graphWahlOptionen(k, GRAPHEN, ''), [], k);
  assert.deepEqual(graphWahlOptionen('deck/1', GRAPHEN, '').map((x) => x.wert), ['', 'fx-bandecho', 'fx-takt-pump'], 'effects stay on decks');
  assert.deepEqual(graphWahlOptionen('pad/1', GRAPHEN, '').map((x) => x.wert), ['', 'fx-bandecho', 'fx-takt-pump'], 'pad/1 is a container strip: effects only');
});

test('S18 GRAPH_KANAL_ART: the instrument channels are exactly the ones of the stream table', async () => {
  const { GRAPH_KANAL_ART } = await import('../public/effects.js');
  const instrumente = Object.entries(GRAPH_KANAL_ART).filter(([, a]) => a === 'instrument').map(([k]) => k).sort();
  assert.deepEqual(instrumente, INSTRUMENT_STROEME.map(kanalVonStrom).sort());
  assert.deepEqual(instrumente, ['erz/10', 'erz/2', 'erz/3', 'erz/5', 'erz/6', 'erz/7', 'erz/9']);
});

test('S18 bkKnobListe: erz/6 and pad/2 name their knobs from the loaded graph; erz/4 and erz/8 have none', () => {
  const g = GRAPHEN[0];
  const l = bkKnobListe('erz/6', { 'erz/6/bk/2': 0.25 }, { graph: g });
  assert.equal(l.length, 2);
  assert.deepEqual([l[0].name, l[1].name, l[1].wert], ['Rate', 'Reverse (top third)', 0.25]);
  assert.equal(bkKnobListe('pad/2', {}, { graph: g })[0].name, 'Rate');
  assert.deepEqual(bkKnobListe('erz/6', {}), [], 'a stream shows graph knobs only while a graph sits on it (no tab of its own)');
  for (const k of ['erz/4', 'erz/8']) assert.deepEqual(bkKnobListe(k, {}, { graph: g }), [], k);
});

test('container core: the strip list of the FX page is the four containers, and their wire index follows the table (streams have no strip)', () => {
  assert.deepEqual(FX_KANAELE.map(([k]) => k), pultContainerPfad);
  assert.deepEqual(FX_KANAELE.map(([, n]) => n), ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'L']);
  assert.deepEqual(FX_KANAELE, CONTAINER.map((c) => [c.pfad, c.id]));
  assert.deepEqual(FX_INDEX, Object.fromEntries(['deck/1', 'deck/2', 'pad/1', 'pad/2', 'place/5', 'place/6', 'place/7', 'place/8', 'loops/1'].map((k, i) => [k, i])));
  for (const [k] of FX_KANAELE) assert.equal(FX_INDEX[k], fxIndex(k), k);
  for (const s of [...INSTRUMENT_STROEME, 1]) assert.ok(!FX_KANAELE.some(([k]) => k === kanalVonStrom(s)), `stream ${s} has no strip of its own`);
});

// ---- A8: Gate and Utility strips on the FX page, and kern device presets ---------------------------------------------------------
const APP = liesApp();
const KOPF_ERZEUGT = { 'cdj::PULT_PLACES': pultPlaces, 'cdj::PULT_MIX_INDEX_N': pultMixIndexListe.length };   // generated counts the header rows may name (P2)
const kopfWert = (s) => (s.startsWith('cdj::') ? KOPF_ERZEUGT[s] : Number(s.replace(/f$/, '')));
const KOPF_ZEILEN = [...readFileSync(new URL('../../core/signalbox/include/cypherdj/signalbox/tool_controls.h', import.meta.url), 'utf8')
  .matchAll(/^\s*\{WzTool::(\w+), "([a-z_/]+)", (-?[\d.]+f?|cdj::PULT_[A-Z_]+), (-?[\d.]+f?|cdj::PULT_[A-Z_]+), (-?[\d.]+f?|cdj::PULT_[A-Z_]+), KurvenTyp::(\w+), \d+, (true|false), WzKanalart::(\w+)\},$/gm)]
  .map((m) => ({ tool: m[1], suffix: m[2], min: kopfWert(m[3]), max: kopfWert(m[4]), vorgabe: kopfWert(m[5]), kurve: m[6], ganz: m[7] === 'true', kanalart: m[8] }));
const FX_KAN = FX_KANAELE;   // container core: one strip per container

test('A8 the strip fields carry the ranges and defaults of the header, and every strip field is a row for source channels', () => {
  assert.equal(KOPF_ZEILEN.length, 44, 'the regex read the whole header');
  assert.equal(Object.keys(WERK_FELDER).length, 16, 'gate 9 + utility 7');
  for (const [suffix, f] of Object.entries(WERK_FELDER)) {
    const z = KOPF_ZEILEN.find((x) => x.suffix === suffix);
    assert.ok(z, `${suffix} is a header row`);
    // the core header tool_controls.h still allows gate/sc 0..14; the contract table (conductor controls_info.ts) and the page say 0..4 (0 own signal, 1..4 the containers)
    const soll = suffix === 'gate/sc' ? [z.min, REGLER.get('deck/1/gate/sc').max, z.vorgabe] : [z.min, z.max, z.vorgabe];
    assert.deepEqual([f.min, f.max, f.vorgabe], soll, suffix);
    assert.deepEqual([f.kurve, f.ganz], [z.kurve, z.ganz], `${suffix}: curve and integer flag`);
    assert.ok(['quellen', 'quellen_busse'].includes(z.kanalart), `${suffix} exists on source channels`);
  }
  for (const s of WERK_STREIFEN) for (const suffix of [s.an, ...s.regler.map((r) => r.feld), ...s.schalter.map((x) => x.feld)].filter(Boolean)) assert.ok(suffix in WERK_FELDER, suffix);
});

test('A8 the Gate and Utility markup for each of the FX_KANAELE channels: controller rows only, nothing sent while building', () => {
  assert.equal(FX_KAN.length, 9, 'the container state: eight places and the loop player');
  const gesendet = [];
  const echt = globalThis.fetch;
  globalThis.fetch = async (...a) => { gesendet.push(a); return { status: 200, json: async () => ({}) }; };
  try {
    for (const [k, name] of FX_KAN) {
      const html = werkzeugStreifenHtml(k, name);
      assert.equal((html.match(/class="fxwerk fxwerk-gate"/g) ?? []).length, 1, `${k} gate strip`);
      assert.equal((html.match(/class="fxwerk fxwerk-util"/g) ?? []).length, 1, `${k} utility strip`);
      const pfade = [...html.matchAll(/data-werk-pfad="([^"]+)"/g)].map((m) => m[1]);
      assert.ok(pfade.length >= 9, `${k}: ${pfade.length} controls`);
      for (const p of pfade) {
        assert.ok(p.startsWith(`${k}/`), p);
        assert.ok(KOPF_ZEILEN.some((z) => z.suffix === p.slice(k.length + 1)), `${p} is a controller row`);
      }
      assert.ok(pfade.includes(`${k}/gate/an`) && pfade.includes(`${k}/gate/schwelle`) && pfade.includes(`${k}/util/breite`) && pfade.includes(`${k}/util/dc`), k);
    }
  } finally { globalThis.fetch = echt; }
  assert.deepEqual(gesendet, [], 'building the strips sends nothing');
  // the GATE and UTIL popovers of the live dock build one tool each from this markup, and the page sends through the shared helper
  assert.match(readFileSync(new URL('../public/live_dock/tool.js', import.meta.url), 'utf8'), /werkzeugStreifenHtml\(kanal, name, \[teil\]\)/);
  assert.match(APP, /setzeWerkzeug\(fetch, /);
  assert.ok(!/gate\/an.*FX_KANAELE|FX_KANAELE.*deck\/3/.test(APP), 'no channel outside FX_KANAELE is added by hand');
  // negative control: a harmless name goes through, a hostile one is escaped
  assert.ok(!werkzeugStreifenHtml('deck/1', '<img onerror=x>').includes('<img'));
});

test('A8 bass mono reads "off" only at 0 or below; 1..19 act as 20 Hz like the library clamp (utility.cpp:56)', () => {
  assert.equal(werkText('util/bassmono', 0), 'off');
  assert.equal(werkText('util/bassmono', 0.5), '20 Hz');
  assert.equal(werkText('util/bassmono', 1), '20 Hz');
  assert.equal(werkText('util/bassmono', 120), '120 Hz');
});

test('A8 a strip control sends /regler with ab "jetzt" like the compressor, a switch toggles from the live value, a failure is reported', async () => {
  assert.deepEqual(werkzeugAnfrage('erz/1/gate/schwelle', -30), { pfad: 'erz/1/gate/schwelle', nach: -30, ab: 'jetzt' });
  assert.equal(werkzeugKlickNach({ 'erz/1/gate/an': 0 }, 'erz/1/gate/an'), 1);
  assert.equal(werkzeugKlickNach({ 'erz/1/gate/an': 1 }, 'erz/1/gate/an'), 0);
  assert.equal(werkzeugKlickNach({}, 'erz/1/util/dc'), 1, 'no live value yet: the default is off, so the click switches on');
  const gesendet = [];
  const ok = async (url, o) => { gesendet.push([url, JSON.parse(o.body)]); return { status: 200, json: async () => ({ quittung: { status: 1 } }) }; };
  assert.deepEqual(await setzeWerkzeug(ok, 'pad/1/util/breite', 150), { ok: true });
  assert.deepEqual(gesendet, [['/regler', { pfad: 'pad/1/util/breite', nach: 150, ab: 'jetzt' }]]);
  const abgelehnt = async () => ({ status: 200, json: async () => ({ quittung: { status: 6, grund: 'out of range' } }) });
  assert.deepEqual(await setzeWerkzeug(abgelehnt, 'pad/1/util/breite', 999), { ok: false, text: 'Tool control refused: out of range' });
  const tot = async () => { throw new Error('ECONNREFUSED'); };
  assert.deepEqual(await setzeWerkzeug(tot, 'pad/1/util/breite', 1), { ok: false, text: 'Page server unreachable: ECONNREFUSED' });
  const http400 = async () => ({ status: 400, json: async () => ({ fehler: 'pfad_unbekannt' }) });
  assert.deepEqual(await setzeWerkzeug(http400, 'bus/9/util/dc', 1), { ok: false, text: 'Tool control refused: pfad_unbekannt' });
});

test('A8 channel kind of a path and the kern device preset: one /regler per field, switches as 0/1, a wrong channel kind is refused', () => {
  assert.deepEqual(['deck/1', 'erz/4', 'erz/7', 'pad/2', 'bus/3', 'master', 'fx/3', 'erz/8', 'erz/9', 'erz/11', 'bus/5'].map(kanalArtVon),
    ['quelle', 'quelle', 'quelle', 'quelle', 'bus', null, null, null, 'quelle', null, null], 'erz/8 is cue only and has no tool rows (D2); erz/9 is a container source (container core K6)');
  for (const { pfad } of CONTAINER) assert.equal(kanalArtVon(pfad), 'quelle', `${pfad}: every strip is a source channel`);
  const gate = GERAETE.find((g) => g.id === 'gate'), util = GERAETE.find((g) => g.id === 'utility');
  const mb = GERAETE.find((g) => g.id === 'multiband'), lim = GERAETE.find((g) => g.id === 'kanal-limiter');
  const r = kernGeraetAnfragen(gate, { an: true, schwelle: -35, sc: 5 }, 'erz/1');
  assert.deepEqual(r.anfragen, [
    { pfad: 'erz/1/gate/schwelle', nach: -35, ab: 'jetzt' }, { pfad: 'erz/1/gate/sc', nach: 5, ab: 'jetzt' }, { pfad: 'erz/1/gate/an', nach: 1, ab: 'jetzt' }]);
  assert.equal(r.fehler, undefined);
  assert.match(kernGeraetAnfragen(gate, { an: true }, 'erz/8').fehler, /erz\/8/);
  assert.deepEqual(kernGeraetAnfragen(gate, { an: false }, 'pad/2').anfragen, [{ pfad: 'pad/2/gate/an', nach: 0, ab: 'jetzt' }]);
  // utility works on both kinds; multiband and limiter on buses only; gate on sources only
  assert.equal(kernGeraetAnfragen(util, { breite: 150 }, 'bus/2').anfragen[0].pfad, 'bus/2/util/breite');
  assert.equal(kernGeraetAnfragen(util, { breite: 150 }, 'deck/1').anfragen[0].pfad, 'deck/1/util/breite');
  assert.equal(kernGeraetAnfragen(mb, { tief_schwelle: -20, mitte_umgehen: true }, 'bus/1').anfragen.map((a) => `${a.pfad}=${a.nach}`).join(), 'bus/1/mb/tief/schwelle=-20,bus/1/mb/mitte/umgehen=1');
  assert.equal(kernGeraetAnfragen(lim, { decke: -1 }, 'bus/4').anfragen[0].pfad, 'bus/4/lim/decke');
  for (const [g, kanal, wort] of [[gate, 'bus/1', 'source'], [mb, 'deck/1', 'bus'], [lim, 'erz/1', 'bus'], [gate, 'master', 'channel']]) {
    const x = kernGeraetAnfragen(g, { an: true }, kanal);
    assert.deepEqual(x.anfragen, [], `${g.id} on ${kanal}`);
    assert.match(x.fehler, new RegExp(wort), x.fehler);
  }
  // a plugin device is not a kern device: no requests, an explanation
  assert.deepEqual(kernGeraetAnfragen(GERAETE.find((g) => g.id === 'komp'), { thresh: -10 }, 'deck/1').anfragen, []);
  // unknown names in a stored preset are reported, not sent
  assert.deepEqual(kernGeraetAnfragen(gate, { schwelle: -35, alt: 1 }, 'deck/1').uebrig, ['alt']);
});

test('A8 SAVE CURRENT of a kern device reads the live values of the channel; a missing value is skipped; a wrong channel kind gives null', () => {
  const gate = GERAETE.find((g) => g.id === 'gate'), mb = GERAETE.find((g) => g.id === 'multiband');
  const stand = { 'erz/1/gate/an': 1, 'erz/1/gate/schwelle': -33, 'erz/1/gate/hold': Number.NaN };
  assert.deepEqual(kernGeraetWerte(gate, 'erz/1', (p) => stand[p]), { an: true, schwelle: -33 });
  assert.equal(kernGeraetWerte(gate, 'erz/1', () => undefined), null, 'nothing known: nothing to save');
  assert.equal(kernGeraetWerte(mb, 'erz/1', () => 0), null, 'multiband has no source channel');
  assert.deepEqual(Object.keys(kernGeraetWerte(mb, 'bus/1', () => 0)).length, 24);
});

// ---- A8b: bus panel (multiband, limiter, utility per bus) and its meters ------------------------------------------------------------
const BUS_ZEILEN = KOPF_ZEILEN.filter((z) => z.kanalart === 'busse');
const BUS_PFADE = (html) => [...html.matchAll(/data-werk-pfad="([^"]+)"/g)].map((m) => m[1]);

test('A8b the bus fields are exactly the 27 bus-only header rows (multiband 24, limiter 3), ranges and defaults equal in both directions', () => {
  assert.equal(BUS_ZEILEN.length, 27, 'the header has 24 multiband + 3 limiter rows for buses');
  assert.equal(Object.keys(BUS_FELDER).length, 27);
  for (const z of BUS_ZEILEN) {
    const f = BUS_FELDER[z.suffix];
    assert.ok(f, `${z.suffix} is a page field`);
    assert.deepEqual([f.min, f.max, f.vorgabe, f.kurve, f.ganz], [z.min, z.max, z.vorgabe, z.kurve, z.ganz], z.suffix);
  }
  for (const suffix of Object.keys(BUS_FELDER)) assert.ok(BUS_ZEILEN.some((z) => z.suffix === suffix), `${suffix} is a header row`);
  for (const [suffix, f] of Object.entries(BUS_FELDER)) if (!f.ganz) assert.ok(f.schritt > 0 && f.schritt <= f.max - f.min, `${suffix}: a slider step`);
  assert.deepEqual(BUS_KANAELE, ['bus/1', 'bus/2', 'bus/3', 'bus/4']);
});

test('A8b the bus strips: mb/an, lim/an, lim/decke, lim/abklingen, 3 x 7 band knobs, both crossovers, the Utility block; no gate; nothing sent', () => {
  assert.equal(BUS_KANAELE.length, 4, 'four strips to loop over (no vacuous green)');
  const gesendet = [];
  const echt = globalThis.fetch;
  globalThis.fetch = async (...a) => { gesendet.push(a); return { status: 200, json: async () => ({}) }; };
  try {
    for (const k of BUS_KANAELE) {
      const html = busStreifenHtml(k, k.toUpperCase());
      const pfade = BUS_PFADE(html);
      for (const p of pfade) { assert.ok(p.startsWith(`${k}/`), p); assert.ok(BUS_ZEILEN.concat(KOPF_ZEILEN).some((z) => z.suffix === p.slice(k.length + 1)), `${p} is a header row`); }
      for (const suffix of ['mb/an', 'lim/an', 'lim/decke', 'lim/abklingen', 'mb/grenze_tief', 'mb/grenze_hoch']) assert.ok(pfade.includes(`${k}/${suffix}`), `${k} ${suffix}`);
      for (const b of ['tief', 'mitte', 'hoch']) for (const f of ['schwelle', 'ratio', 'attack', 'release', 'knie', 'makeup', 'umgehen']) assert.ok(pfade.includes(`${k}/mb/${b}/${f}`), `${k} ${b} ${f}`);
      for (const f of ['balance', 'breite', 'bassmono', 'phase_l', 'phase_r', 'tausch', 'dc']) assert.ok(pfade.includes(`${k}/util/${f}`), `${k} util ${f}`);
      assert.equal(pfade.length, 6 + 21 + 7 + 0, `${k}: 6 main + 21 band + 7 utility controls`);
      assert.ok(!pfade.some((p) => p.includes('/gate/')), 'no gate on buses (D2)');
      assert.match(html, /data-baender="bus\/\d"[^>]*hidden/, 'the per-band block is collapsed by default');
    }
  } finally { globalThis.fetch = echt; }
  assert.deepEqual(gesendet, []);
  assert.ok(!busStreifenHtml('bus/1', '<img onerror=x>').includes('<img'), 'a hostile name is escaped');
});

test('A8b the limiter controls are built disabled with the reason (the /lage field is absent until the kern delivers it)', () => {
  const html = busStreifenHtml('bus/2', 'BUS 2');
  for (const f of ['lim/an', 'lim/decke', 'lim/abklingen']) assert.match(html, new RegExp(`(data-werk-pfad="bus/2/${f}"[^>]*disabled|disabled[^>]*data-werk-pfad="bus/2/${f}")`), f);
  assert.ok(html.includes(LIMITER_GRUND));
  assert.equal(LIMITER_GRUND, 'limiter not built (kanal_limiter_vorhalt_ms = 0)');
  assert.ok(!/data-werk-pfad="bus\/2\/mb\/an"[^>]*disabled/.test(html), 'negative control: the multiband switch is not disabled');
});

test('A8b limiterZustand: only gebaut === true enables the limiter; absent, false, wrong types and garbage keep it disabled with the reason', () => {
  assert.deepEqual(limiterZustand({ kanal_limiter: { gebaut: true, latenz_samples: 96 } }), { gebaut: true, latenzSamples: 96, grund: '' });
  assert.deepEqual(limiterZustand({ kanal_limiter: { gebaut: true } }), { gebaut: true, latenzSamples: null, grund: '' });
  for (const lage of [undefined, null, {}, { kanal_limiter: null }, { kanal_limiter: {} }, { kanal_limiter: { gebaut: false, latenz_samples: 0 } },
    { kanal_limiter: { gebaut: 1 } }, { kanal_limiter: { gebaut: 'true' } }, { kanal_limiter: true }]) {
    assert.deepEqual(limiterZustand(lage), { gebaut: false, latenzSamples: null, grund: LIMITER_GRUND }, JSON.stringify(lage));
  }
  assert.equal(limiterZustand({ kanal_limiter: { gebaut: true, latenz_samples: -3 } }).latenzSamples, null, 'a nonsense latency is not shown');
});

test('A8b meters: reductions >= 0, negative clamped to 0, non-finite ignored, other channels ignored, a reading expires after 500 ms (fake clock)', () => {
  assert.equal(MIX_FRIST_MS, 500);
  const stand = {};
  assert.equal(mixAufnehmen(stand, { kanal: 'bus/1', gate_db: 0, mb_tief_db: 3.5, mb_mitte_db: -2, mb_hoch_db: Number.NaN, lim_db: 6 }, 1000), true);
  assert.equal(mixLesung(stand, 'bus/1', 'mb_tief_db', 1000), 3.5);
  assert.equal(mixLesung(stand, 'bus/1', 'mb_mitte_db', 1000), 0, 'negative clamped to 0');
  assert.equal(mixLesung(stand, 'bus/1', 'mb_hoch_db', 1000), null, 'NaN ignored: no reading');
  assert.equal(mixLesung(stand, 'bus/1', 'lim_db', 1000), 6);
  assert.equal(mixLesung(stand, 'bus/1', 'mb_tief_db', 1499.9), 3.5, 'still fresh just under 500 ms');
  assert.equal(mixLesung(stand, 'bus/1', 'mb_tief_db', 1500), null, 'no event for 500 ms: no reading');
  assert.equal(mixLesung(stand, 'bus/2', 'mb_tief_db', 1000), null, 'a bus that never reported has no reading');
  for (const f of [{ kanal: 'deck/1', mb_tief_db: 4 }, { kanal: 'bus/9', mb_tief_db: 4 }, { kanal: 'bus/1/x', mb_tief_db: 4 }, { mb_tief_db: 4 }]) assert.equal(mixAufnehmen({}, f, 0), false, JSON.stringify(f));
  assert.equal(mixAufnehmen(stand, { kanal: 'bus/1', mb_tief_db: Infinity, mb_mitte_db: '7' }, 1100), true);
  assert.equal(mixLesung(stand, 'bus/1', 'mb_tief_db', 1100), 3.5, 'Infinity is ignored and does not refresh the old reading');
  assert.equal(mixLesung(stand, 'bus/1', 'mb_mitte_db', 1100), 0, 'a string is not a number: the old reading stays');
});

test('A6 gate meters: GATE_KANAELE equals the four containers, reductions >= 0, non-finite ignored, 500 ms expiry, the next expiry is reported', () => {
  assert.deepEqual(GATE_KANAELE, CONTAINER.map((c) => c.pfad), 'GATE_KANAELE equals the four containers');
  assert.equal(GATE_KANAELE.length, 9);
  assert.ok(!GATE_KANAELE.some((k) => k.startsWith('bus/') || k.startsWith('erz/')), 'no gate on a bus or a stream alias');
  const stand = {};
  assert.equal(gateAufnehmen(stand, { kanal: 'deck/2', gate_db: 12.5 }, 1000), true);
  assert.equal(mixLesung(stand, 'deck/2', 'gate_db', 1000), 12.5);
  assert.equal(gateAufnehmen(stand, { kanal: 'deck/2', gate_db: -3 }, 1100), true);
  assert.equal(mixLesung(stand, 'deck/2', 'gate_db', 1100), 0, 'negative clamped to 0');
  assert.equal(gateAufnehmen(stand, { kanal: 'deck/2', gate_db: Number.NaN }, 1200), true);
  assert.equal(mixLesung(stand, 'deck/2', 'gate_db', 1200), 0, 'NaN ignored: the old reading stays');
  assert.equal(mixLesung(stand, 'deck/2', 'gate_db', 1600), null, '500 ms after the last accepted reading (1100): none');
  for (const f of [{ kanal: 'bus/1', gate_db: 4 }, { kanal: 'erz/8', gate_db: 4 }, { kanal: 'erz/1', gate_db: 4 }, { kanal: 'deck/5', gate_db: 4 }, { kanal: 'deck/3', gate_db: 4 }, { kanal: 'deck/1/x', gate_db: 4 }, { gate_db: 4 }])
    assert.equal(gateAufnehmen({}, f, 0), false, JSON.stringify(f));
  const st2 = {};
  gateAufnehmen(st2, { kanal: 'pad/1', gate_db: 5 }, 2000);
  assert.equal(mixAblaufIn(st2, 2100, GATE_KANAELE, ['gate_db']), 400, 'the page schedules its reset 400 ms later');
  assert.equal(mixAblaufIn(st2, 2100), null, 'the bus defaults do not see a source channel (A8b behaviour unchanged)');
});

test('A6 the page reads /zustand/mix with the field names of the contract (osc.json), in its order', () => {
  const osc = JSON.parse(readFileSync(new URL('../../contract/osc.json', import.meta.url), 'utf8'));
  const a = osc.adressen.find((x) => x.adresse === '/zustand/mix');
  assert.ok(a, '/zustand/mix is in the contract');
  assert.equal(a.typen, ',sfffff');
  assert.deepEqual(a.felder.map((x) => x.name), ['kanal', 'gate_db', ...MIX_FELDER]);
});

test('A8b werkText for the new fields', () => {
  assert.equal(werkText('mb/grenze_tief', 200), '200 Hz');
  assert.equal(werkText('mb/tief/schwelle', -12), '-12 dB');
  assert.equal(werkText('mb/mitte/ratio', 4), '4.0:1');
  assert.equal(werkText('mb/hoch/makeup', 3), '+3.0 dB');
  assert.equal(werkText('mb/hoch/attack', 2.5), '2.5 ms');
  assert.equal(werkText('lim/decke', -0.3), '-0.3 dB');
  assert.equal(werkText('lim/abklingen', 80), '80 ms');
});

test('A8b the built controls carry exactly the ranges of the header rows (no narrower, no wider), switches are 0/1 buttons', () => {
  for (const k of BUS_KANAELE) {
    const html = busStreifenHtml(k, k);
    const eingaben = [...html.matchAll(/<input type="range" data-werk-pfad="([^"]+)" min="([^"]+)" max="([^"]+)" step="([^"]+)" value="([^"]+)"/g)];
    const knoepfe = [...html.matchAll(/<button[^>]*data-werk-pfad="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(eingaben.length, 2 + 18 + 2 + 3 + 0, `${k}: crossovers 2, band knobs 18, limiter 2, utility sliders 3`);
    for (const [, pfad, min, max, schritt, wert] of eingaben) {
      const z = KOPF_ZEILEN.find((x) => x.suffix === pfad.slice(k.length + 1));
      assert.ok(z, pfad);
      assert.deepEqual([Number(min), Number(max), Number(wert)], [z.min, z.max, z.vorgabe], pfad);
      assert.ok(!z.ganz && Number(schritt) > 0, `${pfad}: a continuous row with a step`);
    }
    for (const pfad of knoepfe) assert.equal(KOPF_ZEILEN.find((x) => x.suffix === pfad.slice(k.length + 1)).kurve, 'schalter', `${pfad} is a switch row`);
    assert.equal(knoepfe.length, 1 + 3 + 1 + 4, `${k}: mb/an, 3 band bypass, lim/an, 4 utility switches`);
  }
});

// ---- Instrument picker by category (these pin the ROLE axis; the type axis, its default and the switch are in instrument_groups.test.mjs) ------------------------------------------------------------------------------------------------
const INST = [
  { name: 'drums-909', art: 'instrument', regler_namen: {}, kategorie: 'drums', text: '909-style drum kit; MIDI notes pick the drums.' },
  { name: 'diode-acid-bass', art: 'instrument', regler_namen: {}, kategorie: 'bass', text: 'Acid bass.' },
  { name: 'ms20-bass', art: 'instrument', regler_namen: {}, kategorie: 'bass', text: 'Gritty "MS-20" <bass>.' },
  { name: 'eigen', art: 'instrument', regler_namen: {} },
  { name: 'fx-bandecho', art: 'effekt', regler_namen: {} },
];
const knopfText = (html) => /<span class="gw-name">([^<]*)<\/span>/.exec(html)?.[1];

test('instrument picker button: the loaded name and an arrow, no select; the picker opens from it', () => {
  const h = instrumentWahlHtml('erz/5', INST, 'ms20-bass', undefined);
  assert.match(h, /^<button type="button" class="graphwahl-knopf" data-graphwahl-knopf="erz\/5"/);
  assert.ok(!h.includes('<select') && !h.includes('graphkat') && !h.includes('graphachse'), 'no select, no group select, no TYPE / ROLE buttons');
  assert.equal(knopfText(h), 'ms20-bass');
  assert.ok(!h.includes('fx-bandecho') && !h.includes('drums-909'), 'the list is the picker\'s business, not the markup\'s');
});

test('instrument picker button: the display name of a sample cut, not its hash name', () => {
  const g = [...INST, { name: 'smp-perc-3-aa37', art: 'instrument', regler_namen: {}, sample: true, anzeige: 'Perc 3 · Wobble Kit' }];
  assert.equal(knopfText(instrumentWahlHtml('erz/5', g, 'smp-perc-3-aa37', undefined)), 'Perc 3 · Wobble Kit');
  assert.equal(instrumentKnopfText('erz/5', g, 'weg-datei', undefined), 'weg-datei', 'a loaded graph that is not listed shows its name');
});

test('instrument picker: one description line for the chosen instrument, escaped; Off has its own line', () => {
  assert.match(instrumentWahlHtml('erz/5', INST, 'ms20-bass', undefined), /<span class="graphtext" data-graphtext="erz\/5">Gritty &quot;MS-20&quot; &lt;bass&gt;\.<\/span>/);
  assert.match(instrumentWahlHtml('erz/5', INST, '', undefined), /graphtext[^>]*>No instrument loaded on this channel\.</);
  assert.equal(knopfText(instrumentWahlHtml('erz/5', INST, '', undefined)), 'Off');
});

test('instrument picker: erz/2 and erz/3 offer the host (Surge XT, or the real host) as the empty choice, Off elsewhere; the host line says who plays', () => {
  const h = instrumentWahlHtml('erz/3', INST, '', undefined);
  assert.equal(knopfText(h), 'Surge XT');
  assert.match(h, /graphtext[^>]*>Surge XT plays this channel; no Cypher Modular graph is loaded\.</);
  assert.equal(knopfText(instrumentWahlHtml('erz/2', INST, '', 'Cypher Modular')), 'Cypher Modular');
  assert.equal(knopfText(instrumentWahlHtml('erz/5', INST, '', undefined)), 'Off');
  const q = instrumentQuellen('erz/3', INST, '', 'Pianoteq');
  assert.deepEqual(q.zusatz, [{ id: 'keiner', name: 'Host', oben: true, eintraege: [{ name: '', text: 'Pianoteq' }] }], 'the host choice sits above the instruments');
  assert.deepEqual(q.eintraege.map((x) => x.name), ['drums-909', 'diode-acid-bass', 'ms20-bass', 'eigen'], 'every instrument graph as its catalog row, no effects');
  assert.equal(instrumentQuellen('erz/5', INST, '', undefined).zusatz[0].name, 'Off');
  assert.ok(instrumentQuellen('erz/5', INST, 'verschwunden', undefined).eintraege.some((x) => x.name === 'verschwunden'), 'a loaded graph that is not listed stays');
  assert.deepEqual(instrumentQuellen('erz/1', INST, '', undefined), { eintraege: [], zusatz: [] }, 'no picker where no graph can go');
});

test('hostName: plugin name, vst3:/sfz: suffix, else Surge XT', () => {
  assert.equal(hostName({ art: 'lv2' }), 'Surge XT');
  assert.equal(hostName({ art: 'vst3:CypherModular' }), 'CypherModular');
  assert.equal(hostName({ art: 'sfz:piano.sfz' }), 'piano.sfz');
  assert.equal(hostName({ art: 'vst3:x', plugin: 'Cypher Modular' }), 'Cypher Modular');
  assert.equal(hostName(null), 'Surge XT');
  assert.equal(hostName({ art: 7 }), 'Surge XT');
});

test('single picker: an instrument channel is the picker button, an effect channel stays a flat select', () => {
  const h = graphWahlHtml('erz/5', INST, 'ms20-bass', undefined);
  assert.match(h, /^<button type="button" class="graphwahl-knopf" data-graphwahl-knopf="erz\/5"/);
  assert.ok(!h.includes('optgroup') && !h.includes('<select'));
  assert.ok(!graphWahlHtml('deck/1', INST, '').includes('optgroup'));
  assert.match(graphWahlHtml('deck/1', INST, ''), /^<select class="graphwahl" data-graphwahl="deck\/1"/);
  assert.equal(knopfText(graphWahlHtml('erz/2', INST, '', 'Cypher Modular')), 'Cypher Modular');
  assert.deepEqual(GRAPH_KATEGORIEN.map((k) => k.id), ['drums', 'bass', 'lead', 'pad', 'keys', 'textur', 'sampler', 'host', 'sonst']);
});

test('U6 GRAPH_KANAL_ART: effect for a container, instrument for the stream aliases that take instruments, no pad entry as instrument', () => {
  for (const c of CONTAINER) assert.equal(GRAPH_KANAL_ART[c.pfad], 'effekt', c.pfad);
  assert.equal(GRAPH_KANAL_ART[stromKanal(1)], undefined, 'stream 1 is the drum kit: no instrument');
  for (const n of STROEME.filter((x) => x !== 1)) assert.equal(GRAPH_KANAL_ART[stromKanal(n)], 'instrument', `stream ${n}`);
  assert.deepEqual(Object.entries(GRAPH_KANAL_ART).filter(([k, a]) => k.startsWith('pad/') && a === 'instrument'), [], 'no pad entry as instrument');
  assert.equal(GRAPH_KANAL_ART['fx/3'], 'effekt');
  assert.equal(GRAPH_KANAL_ART.master, 'effekt');
});

test('U6 the stream rows are not channels of the effects panel: BK_KNOB_KANAELE has no erz/5..7 entry, the graph knobs of a stream come with its graph', () => {
  assert.deepEqual(BK_KNOB_KANAELE.filter((k) => /^erz\/(5|6|7)$/.test(k)), []);
  assert.ok(CONTAINER.every((c) => BK_KNOB_KANAELE.includes(c.pfad)), 'the containers keep their knobs');
  assert.deepEqual(BK_KNOB_MIT_GRAPH, STROEME.filter((n) => n !== 1).map(stromKanal), 'every instrument stream shows knobs while a graph sits on it');
  assert.deepEqual(GRAPH_HOST_KANAELE, [stromKanal(2), stromKanal(3)]);
  assert.equal(bkKnobListe('erz/9', {}, { graph: GRAPHEN[0] }).length, 2, 'the two knobs sampler-fairlight defines, no padding');
  assert.deepEqual(bkKnobListe('erz/9', {}), []);
});

test('U6 the lists of effects.js are derived: no stream literal in the source outside the tables of kanaele.js', () => {
  const q = readFileSync(new URL('../public/effects.js', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(q, /['"`](erz|pad)\/\d/);
});

test('CONTROLLERS tab with the pop-up blocked: the register shows in place and one line says why; another area removes the line', async () => {
  const { installiere, attrappe, El } = await import('./helpers/pages_mock.mjs');
  installiere();
  const kopf = new El('div'); const reg = new El('div'); reg.setAttribute('id', 'register'); reg.setAttribute('hidden', '');
  kopf.append(reg); kopf.parent = attrappe.body; attrappe.body.children.push(kopf);
  globalThis.navigator.userActivation = { isActive: true };
  const geoeffnet = [];
  globalThis.open = (...a) => { geoeffnet.push(a[0]); return null; };   // blocked
  const g = await import('../public/effects_gemeinsam.js');
  g.setzeBereich('controller');
  assert.deepEqual(geoeffnet, ['/#controller']);
  assert.equal(reg.hidden, false, 'the register shows in the page');
  const hinweis = () => kopf.querySelectorAll('[data-register-hinweis]');
  assert.equal(hinweis().length, 1);
  assert.equal(hinweis()[0].textContent, 'Your browser blocked the controller window; showing the list here.');
  assert.equal(kopf.elemente.indexOf(hinweis()[0]) < kopf.elemente.indexOf(reg), true, 'the line sits above the register');
  g.setzeBereich('controller');
  assert.equal(hinweis().length, 1, 'no second line');
  g.setzeBereich('library');
  assert.equal(hinweis().length, 0);
  assert.equal(reg.hidden, true);
  globalThis.open = () => ({ focus() {} });   // not blocked: the window opens, the panel stays as it was and shows no line
  g.setzeBereich('controller');
  assert.equal(hinweis().length, 0);
});
