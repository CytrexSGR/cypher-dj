// Live dock: the pure card model of the EFFECTS tab and its menu entries (no DOM, no I/O).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FX_REITER } from '../public/effects_reiter.js';
import {
  LIVE_KANAELE, LIVE_FRONT_MAX, liveKanaele, FX_INDEX, graphArtVon, liveModell, gestaltLive, knopfBereich, wertVonK, kVonWert,
  chipPunkte, kartenPunkte, wechselQuellen, effektWahl, spektrumWert,
} from '../public/live_dock/model.js';

const front8 = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ param: `k${i}`, name: `Knob ${i}`, vorgabe: 0.5 }));
const graphen = [
  { name: 'bass-acid', art: 'instrument', kategorie: 'bass' },
  { name: 'lead-saw', art: 'instrument', kategorie: 'lead' },
  { name: 'echo-tape', art: 'effekt' },
  { name: 'a-very-long-effect-name', art: 'effekt' },
];
function stand(extra = {}) {
  return {
    regler: {}, geladen: {}, graphen, front: { 'lead-saw': front8, 'bass-acid': front8.slice(0, 2) },
    hostNamen: {}, inhalt: { 'deck/1': 'Song A' }, gewaehlt: 'erz/1', limiter: { gebaut: true, grund: '' }, ...extra,
  };
}
// The cards of the streams of a placed Strudel module come from `stand.strome` (the stream numbers of the module); the tests below that look at a stream card
// place the module with the streams 1, 2, 3, 5, 6, 7.
const STROEME_MODUL = [1, 2, 3, 5, 6, 7];
const modell = (s) => liveModell({ strome: STROEME_MODUL, ...s });
function tiefEinfrieren(o) { if (o && typeof o === 'object') { Object.values(o).forEach(tiefEinfrieren); Object.freeze(o); } return o; }
const karte = (m, id) => [...m.zeilen.flatMap((z) => z.karten), ...m.master].find((c) => c.id === id);
const teile = (k) => k.teile.map((t) => t.teil);

test('four container cards A..D with exact labels and colours, FX3, FX4, one MASTER card', () => {
  const m = liveModell(stand());
  assert.equal(m.zeilen.length, 2);
  assert.deepEqual([m.zeilen[0].key, m.zeilen[0].titel, m.zeilen[0].w], ['kanaele', 'CHANNELS', 'dock-kanaele']);
  assert.deepEqual([m.zeilen[1].key, m.zeilen[1].titel, m.zeilen[1].w], ['fx', 'EFFECTS', 'dock-fx']);
  const kanaele = m.zeilen[0].karten;
  assert.deepEqual(kanaele.map((c) => [c.id, c.kurz, c.name, c.farbe]), [
    ['deck/1', 'A', 'A', 'var(--a)'], ['deck/2', 'B', 'B', 'var(--b)'], ['pad/1', 'C', 'C', 'var(--l1)'], ['pad/2', 'D', 'D', 'var(--l2)'],
    ...[5, 6, 7, 8].map((n) => [`place/${n}`, 'ABCDEFGH'[n - 1], 'ABCDEFGH'[n - 1], `var(--p${n})`]), ['loops/1', 'L', 'L', 'var(--pl)'],
  ]);
  assert.ok(kanaele.every((c) => c.art === 'kanal'));
  const fx = m.zeilen[1].karten;
  assert.deepEqual(fx.map((c) => [c.id, c.kurz, c.name, c.farbe, c.art]), [
    ['fx/3', '3', 'FX3', 'var(--c2)', 'ret'], ['fx/4', '4', 'FX4', 'var(--c2)', 'ret']]);
  assert.equal(m.master.length, 1);
  assert.equal(m.master[0].id, 'master');
  assert.equal(m.master[0].name, 'MASTER');
  assert.equal(m.master[0].art, 'master');
});

test('BASS with an instrument graph: instrument is the subtitle, never a chip', () => {
  const k = karte(modell(stand({ geladen: { 'erz/2': 'bass-acid' } })), 'erz/2');
  assert.equal(k.untertitel, 'bass-acid');
  assert.equal(k.untertitelArt, 'instrument');
  assert.deepEqual(teile(k), ['komp']);   // a stream has no gate and no utility stage in the core (2026-12-18)
  assert.ok(k.teile.every((t) => !/INSERT/i.test(t.text)));
  assert.ok(k.wechsel && k.auf);
  assert.equal(k.plus, null);
  assert.deepEqual(k.knoepfe.map((x) => x.param), ['bk:k1', 'bk:k2']);
  assert.equal(k.knopfGruppe, null);
  assert.equal(k.inhalt.text, '–');
});

test('BASS with nothing loaded and host Surge XT: host name as subtitle, no knobs', () => {
  const k = karte(modell(stand({ hostNamen: { 'erz/2': 'Surge XT' } })), 'erz/2');
  assert.equal(k.untertitel, 'Surge XT');
  assert.deepEqual(k.knoepfe, []);
  assert.deepEqual(k.teile.map((t) => t.text), ['COMP']);
  const leer = karte(modell(stand()), 'erz/3');
  assert.equal(leer.untertitel, 'Surge XT');
  assert.equal(karte(modell(stand({ hostNamen: { 'erz/3': 'Pianoteq' } })), 'erz/3').untertitel, 'Pianoteq');
});

test('BASS with an effect graph (remix case): the effect is a chip, the subtitle says No instrument', () => {
  const k = karte(modell(stand({ geladen: { 'erz/2': 'echo-tape' } })), 'erz/2');
  assert.deepEqual(teile(k), ['insert', 'komp']);
  assert.equal(k.teile[0].text, 'echo-tape');
  assert.equal(k.teile[0].art, 'effekt');
  assert.equal(k.teile[0].titel, 'Effect echo-tape on BASS');
  assert.equal(k.untertitel, 'No instrument');
  assert.equal(k.untertitelArt, 'instrument');
  assert.ok(k.wechsel);
  assert.deepEqual(k.knoepfe, []);
});

test('instrument channel without any host name: No instrument', () => {
  const k = karte(modell(stand()), 'erz/5');
  assert.equal(k.untertitel, 'No instrument');
  assert.ok(k.wechsel && k.auf);
});

test('deck A: the effects sit in the chain row (no chip, no + INSERT in the head), subtitle is what plays, COMP knobs', () => {
  const mit = karte(modell(stand({ geladen: { 'deck/1': 'echo-tape', 'deck/1.2': 'a-very-long-effect-name' } })), 'deck/1');
  assert.deepEqual(teile(mit), ['gate', 'komp', 'util']);
  assert.equal(mit.plus, null);
  assert.deepEqual(mit.chain.cells.map((c) => [c.id, c.graph, c.state]), [
    ['deck/1', 'echo-tape', 'on'], ['deck/1.2', 'a-very-long-effect-name', 'on'], ['deck/1.3', '', 'empty'], ['deck/1.4', '', 'empty']]);
  const leer = karte(modell(stand()), 'deck/1');
  assert.deepEqual(teile(leer), ['gate', 'komp', 'util']);
  assert.ok(leer.chain.cells.every((c) => c.state === 'empty'));
  assert.equal(leer.untertitel, 'Song A');
  assert.equal(leer.untertitelArt, 'inhalt');
  assert.equal(leer.inhalt, null);
  assert.ok(!leer.wechsel && !leer.auf);
  assert.deepEqual(leer.knoepfe.map((x) => x.param), ['komp/schwelle', 'komp/ratio', 'komp/mix']);
  assert.equal(leer.knopfGruppe, 'COMP');
  assert.equal(leer.knoepfe[0].titel, 'Compressor threshold of A');
  assert.equal(karte(modell(stand()), 'deck/2').untertitel, '–');
});

test('an effect graph name is cut for the chip of a stream channel, which holds one effect', () => {
  const k = karte(modell(stand({ geladen: { 'erz/5': 'a-very-long-effect-name' } })), 'erz/5');
  assert.equal(k.teile[0].text, 'a-very-long-effect-name');   // up to the length of a short title nothing is cut
  assert.match(k.teile[0].titel, /a-very-long-effect-name/);
  assert.equal(k.chain, undefined);
});

test('DRUMS has no plus and no wechsel', () => {
  const k = karte(modell(stand()), 'erz/1');
  assert.equal(k.plus, null);
  assert.equal(k.wechsel, false);
  assert.equal(k.auf, false);
});

test('stream 5 with lead-saw: eight knobs bk:k1 to bk:k8; an instrument graph on any channel is the subtitle', () => {
  const k = karte(modell(stand({ geladen: { 'erz/5': 'lead-saw' } })), 'erz/5');
  assert.deepEqual(k.knoepfe.map((x) => x.param), ['bk:k1', 'bk:k2', 'bk:k3', 'bk:k4', 'bk:k5', 'bk:k6', 'bk:k7', 'bk:k8']);
  assert.equal(k.knoepfe[0].titel, 'Knob 1 of S5');
  assert.equal(k.knoepfe[0].vorgabe, 0.5);
  const deck = karte(modell(stand({ geladen: { 'deck/1': 'lead-saw' } })), 'deck/1');
  assert.equal(deck.untertitel, 'lead-saw');
  assert.equal(deck.untertitelArt, 'instrument');
  assert.deepEqual(teile(deck), ['gate', 'komp', 'util']);
});

test('COMP chip follows komp/an; its title carries the key source', () => {
  const aus = karte(modell(stand()), 'erz/1').teile.find((t) => t.teil === 'komp');
  assert.equal(aus.an, false);
  assert.equal(aus.gr, true);
  assert.equal(aus.grSkala, 24);
  assert.equal(aus.titel, 'Compressor of DRUMS');
  const an = karte(modell(stand({ regler: { 'erz/1/komp/an': 1, 'erz/1/komp/sc': 2 } })), 'erz/1').teile.find((t) => t.teil === 'komp');
  assert.equal(an.an, true);
  assert.match(an.titel, /KEY B/);
  const gate = karte(modell(stand({ regler: { 'deck/1/gate/an': 1 } })), 'deck/1').teile.find((t) => t.teil === 'gate');
  assert.deepEqual([gate.an, gate.gr, gate.grSkala], [true, true, 60]);
  const util = karte(modell(stand()), 'deck/1').teile.find((t) => t.teil === 'util');
  assert.deepEqual([util.an, util.gr], [true, false]);
});

test('channel cards carry meter, level text, menu and the chosen flag', () => {
  const m = modell(stand({ gewaehlt: 'erz/2' }));
  const b = karte(m, 'erz/2');
  assert.deepEqual([b.meter, b.pegelText, b.menue, b.aktiv], ['erz/2', true, true, true]);
  assert.equal(karte(m, 'erz/1').aktiv, false);
});

test('FX3 and FX4: effect cards without chips', () => {
  const m = modell(stand({ geladen: { 'fx/3': 'echo-tape' }, front: { 'echo-tape': front8 } }));
  const a = karte(m, 'fx/3'), b = karte(m, 'fx/4');
  assert.deepEqual([a.untertitel, a.untertitelArt, a.wechsel, a.auf], ['echo-tape', 'effekt', true, true]);
  assert.deepEqual([b.untertitel, b.untertitelArt, b.wechsel, b.auf], ['No effect', 'effekt', true, false]);
  assert.deepEqual(a.teile, []);
  assert.equal(a.plus, null);
  assert.equal(a.knoepfe.length, 4);
  assert.deepEqual([a.meter, a.pegelText, a.menue], [null, false, false]);
});

test('MASTER: the chain row, GLUE, LIMITER, four bus chips in a BUS section, glue knob', () => {
  const m = modell(stand({ geladen: { master: 'echo-tape' }, regler: { 'master/kleber': 0.3, 'bus/2/mb/an': 1 } }));
  const k = m.master[0];
  assert.deepEqual(teile(k), ['glue', 'limiter', 'bus/1', 'bus/2', 'bus/3', 'bus/4']);
  assert.deepEqual(k.chain.cells.map((c) => c.graph), ['echo-tape', '', '', '']);
  assert.equal(k.kurz, '');
  assert.equal(k.teile.find((t) => t.teil === 'glue').an, true);
  const lim = k.teile.find((t) => t.teil === 'limiter');
  assert.deepEqual([lim.an, lim.gr, lim.grSkala], [true, true, 24]);
  assert.deepEqual(k.teile.filter((t) => t.teil.startsWith('bus/')).map((t) => [t.text, t.abschnitt, t.an, t.art]),
    [['BUS 1', 'BUS', false, 'bus'], ['BUS 2', 'BUS', true, 'bus'], ['BUS 3', 'BUS', false, 'bus'], ['BUS 4', 'BUS', false, 'bus']]);
  assert.equal(k.plus, null);
  assert.deepEqual(k.knoepfe, [
    { param: 'pegel', name: 'LEVEL', titel: 'Master level', vorgabe: 1 },
    { param: 'kleber', name: 'GLUE', titel: 'Master glue compressor', vorgabe: 0 },
  ]);
  assert.deepEqual([k.auf, k.meter, k.menue], [true, 'master', false]);
  const leer = modell(stand()).master[0];
  assert.equal(leer.teile.find((t) => t.teil === 'glue').an, false);
  assert.ok(!leer.teile.some((t) => t.teil === 'insert'));
  const lim2 = modell(stand({ regler: { 'bus/3/lim/an': 1 } })).master[0].teile.find((t) => t.teil === 'bus/3');
  assert.equal(lim2.an, true);
});

test('graphArtVon: empty is null, own art, unknown name takes the channel kind', () => {
  assert.equal(graphArtVon('erz/2', '', graphen), null);
  assert.equal(graphArtVon('erz/2', 'echo-tape', graphen), 'effekt');
  assert.equal(graphArtVon('deck/1', 'lead-saw', graphen), 'instrument');
  assert.equal(graphArtVon('erz/2', 'unbekannt', graphen), 'instrument');
  assert.equal(graphArtVon('deck/1', 'unbekannt', graphen), 'effekt');
  assert.equal(graphArtVon('erz/1', 'unbekannt', graphen), null);
});

test('gestaltLive: values do not change it, a loaded graph does', () => {
  const a = gestaltLive(modell(stand()));
  assert.equal(typeof a, 'string');
  const werte = stand({ regler: { 'deck/1/komp/an': 1, 'deck/1/gate/an': 1, 'master/kleber': 0.5 }, gewaehlt: 'pad/1', inhalt: { 'deck/1': '▶ other' } });
  assert.equal(gestaltLive(modell(werte)), a);
  assert.equal(gestaltLive(modell(stand({ geladen: { 'deck/1': 'echo-tape', 'deck/1.2': 'echo-tape' } }))), a, 'the chain row refreshes in place');
  assert.equal(gestaltLive(modell(stand({ geladen: { 'erz/5': 'echo-tape' } }))) === a, false);
  assert.equal(gestaltLive(modell(stand({ geladen: { 'erz/5': 'lead-saw' } }))) === a, false);
});

test('chipPunkte: komp of container A', () => {
  const s = stand({ regler: { 'deck/1/komp/sc': 2, 'deck/1/komp/an': 1 } });
  const k = karte(modell(s), 'deck/1');
  const p = chipPunkte(k, 'komp', s);
  assert.equal(p[0].text, 'Bypass');
  assert.equal(p[0].aktion, 'komp-an');
  const sc = p.filter((x) => x.aktion === 'komp-sc');
  assert.deepEqual(sc.map((x) => x.text), ['own signal', '✓ B', 'C', 'D', 'E', 'F', 'G', 'H', 'L'], 'the container itself is not offered as its own key');
  assert.deepEqual(sc.map((x) => x.wert), [0, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.ok(p.some((x) => x.gruppe && x.text === 'Key source'));
  const pre = p.filter((x) => x.aktion === 'komp-preset');
  assert.equal(pre.length, 6);
  assert.ok(pre.some((x) => x.wert === 'Kick Sidechain' && x.text === 'Kick Sidechain'));
  assert.equal(p[p.length - 1].aktion, 'komp-verlauf');
  assert.equal(p[p.length - 1].text, 'Gain reduction history');
  assert.equal(chipPunkte(k, 'komp', stand())[0].text, 'Enable');
  assert.equal(chipPunkte(k, 'komp', stand()).find((x) => x.aktion === 'komp-sc' && x.wert === 0).text, '✓ own signal');
});

test('chipPunkte: gate, util, insert, bus, glue, limiter', () => {
  const s = stand({ regler: { 'erz/2/util/phase_l': 1, 'erz/2/gate/an': 1 }, limiter: { gebaut: false, grund: 'limiter not built (x)' } });
  const m = modell(s);
  const b = karte(m, 'erz/2');
  assert.deepEqual(chipPunkte(b, 'gate', s).map((x) => [x.text, x.aktion]), [['Bypass', 'gate-an']]);
  assert.equal(chipPunkte(karte(m, 'erz/1'), 'gate', s)[0].text, 'Enable');
  assert.deepEqual(chipPunkte(b, 'util', s).map((x) => [x.text, x.aktion, x.wert]), [
    ['✓ Ø L', 'util-schalter', 'util/phase_l'], ['Ø R', 'util-schalter', 'util/phase_r'],
    ['SWAP', 'util-schalter', 'util/tausch'], ['DC', 'util-schalter', 'util/dc']]);
  assert.deepEqual(chipPunkte(b, 'insert', s).map((x) => [x.text, x.aktion]), [['Change effect…', 'effekt-wechsel'], ['Remove', 'effekt-weg']]);
  const ms = karte(m, 'master');
  const bus = chipPunkte(ms, 'bus/2', s);
  assert.deepEqual(bus.map((x) => x.aktion), ['bus-mb', 'bus-lim']);
  assert.equal(bus[0].text, 'MULTIBAND on');
  assert.equal(bus[1].aus, true);
  assert.equal(bus[1].titel, 'limiter not built (x)');
  assert.equal(bus[0].aus, undefined);
  const s2 = stand({ regler: { 'bus/2/mb/an': 1, 'bus/2/lim/an': 1 } });
  const bus2 = chipPunkte(ms, 'bus/2', s2);
  assert.deepEqual(bus2.map((x) => x.text), ['MULTIBAND off', 'LIMITER off']);
  assert.equal(bus2[1].aus, undefined);
  assert.deepEqual(chipPunkte(ms, 'glue', s), []);
  assert.deepEqual(chipPunkte(ms, 'limiter', s), []);
});

test('kartenPunkte: Spectrum for channels, nothing else (the loop box automation is gone with the loop boxes)', () => {
  const m = modell(stand());
  for (const id of ['deck/1', 'pad/1', 'pad/2']) assert.deepEqual(kartenPunkte(karte(m, id)), [{ text: 'Spectrum', aktion: 'spektrum' }], id);
});

test('wechselQuellen and effektWahl', () => {
  const s = stand();
  const w = wechselQuellen('erz/2', s);
  assert.deepEqual(w.zusatz, [{ id: 'keiner', name: 'Host', oben: true, eintraege: [{ name: '', text: 'Surge XT' }] }], 'the host choice sits above the instruments');
  assert.deepEqual(w.eintraege.map((x) => x.name), ['bass-acid', 'lead-saw'], 'the instrument graphs as catalog rows, no effects');
  assert.deepEqual(wechselQuellen('erz/5', s).zusatz[0], { id: 'keiner', name: 'Off', oben: true, eintraege: [{ name: '', text: 'Off' }] });
  assert.equal(wechselQuellen('erz/2', stand({ hostNamen: { 'erz/2': 'Pianoteq' } })).zusatz[0].eintraege[0].text, 'Pianoteq');
  assert.ok(wechselQuellen('erz/5', stand({ geladen: { 'erz/5': 'eigen-weg' } })).eintraege.some((x) => x.name === 'eigen-weg'), 'a loaded graph that is not listed stays');
  const e = effektWahl('deck/1', stand({ geladen: { 'deck/1': 'echo-tape' } }));
  assert.deepEqual(e.find((x) => x.wert === 'echo-tape'), { text: 'echo-tape', wert: 'echo-tape', aus: true });
  assert.equal(e.find((x) => x.wert === 'a-very-long-effect-name').aus, false);
  assert.deepEqual(e.at(-1), { text: 'Remove', wert: '', aus: false });
  assert.ok(!effektWahl('deck/1', s).some((x) => x.text === 'Remove'));
  assert.ok(!e.some((x) => x.wert === 'lead-saw'));
});

test('knob conversions', () => {
  const k = kVonWert('komp/schwelle', -18);
  assert.ok(Math.abs(k - 0.7) < 1e-9);
  assert.ok(Math.abs(wertVonK('komp/schwelle', k) + 18) < 1e-9);
  assert.equal(kVonWert('komp/schwelle', -100), 0);
  assert.equal(kVonWert('komp/schwelle', 10), 1);
  assert.equal(wertVonK('komp/ratio', 0), 1);
  assert.equal(wertVonK('komp/ratio', 1), 20);
  assert.equal(knopfBereich('kleber').text(0), 'OFF');
  assert.equal(knopfBereich('kleber').text(0.5), '50%');
  assert.deepEqual([knopfBereich('kleber').min, knopfBereich('kleber').max], [0, 1]);
  assert.equal(knopfBereich('komp/ratio').text(4), '4.0:1');
  assert.equal(knopfBereich('bk:k1'), null);
  assert.equal(knopfBereich('komp/gibtsnicht'), null);
});

test('spektrumWert', () => {
  assert.equal(spektrumWert('deck/1'), 1);
  assert.equal(spektrumWert('pad/1'), 3);
  assert.equal(spektrumWert('loops/1'), 9);
  assert.equal(spektrumWert('master'), 14);
  assert.equal(spektrumWert('erz/1'), 0, 'a stream is no mixer strip');
  assert.equal(spektrumWert('nichts'), 0);
});

test('LIVE_KANAELE and FX_INDEX are bound to FX_REITER', () => {
  const ids = FX_REITER.map((r) => r.id);
  assert.deepEqual(LIVE_KANAELE.map(([id]) => id), ids);
  assert.deepEqual(Object.keys(FX_INDEX), ids);
  assert.deepEqual(LIVE_KANAELE.map(([, , name]) => name), FX_REITER.filter((r) => ids.includes(r.id)).map((r) => r.text));
});

test('a deep-frozen snapshot does not throw', () => {
  const s = tiefEinfrieren(stand({ geladen: { 'erz/2': 'bass-acid', 'deck/1': 'echo-tape', master: 'echo-tape' }, regler: { 'erz/1/komp/an': 1 } }));
  const m = modell(s);
  gestaltLive(m);
  for (const c of [...m.zeilen.flatMap((z) => z.karten), ...m.master]) {
    kartenPunkte(c);
    for (const t of c.teile) chipPunkte(c, t.teil, s);
  }
  wechselQuellen('erz/2', s);
  effektWahl('deck/1', s);
});

const PLAETZE = ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'place/5', 'place/6', 'place/7', 'place/8', 'loops/1'];
test('U6 the dock list is the four containers plus the stream aliases of the placed Strudel module, none when no module is placed', () => {
  const ids = (l) => l.map(([id]) => id);
  assert.deepEqual(ids(liveKanaele([])), [...PLAETZE], 'no module: the containers only');
  assert.deepEqual(ids(liveKanaele(undefined)), [...PLAETZE]);
  assert.deepEqual(ids(liveKanaele([1, 2, 3, 5])), [...PLAETZE, 'erz/1', 'erz/2', 'erz/3', 'erz/5']);
  assert.deepEqual(ids(liveKanaele([5, 1])), [...PLAETZE, 'erz/1', 'erz/5'], 'ascending');
  assert.deepEqual(ids(liveKanaele([16, 4, 8, 9])), [...PLAETZE, 'erz/9'], 'only streams that have an alias strip');
  const k = liveKanaele([1, 5]).slice(PLAETZE.length);
  assert.deepEqual(k.map(([, kurz, name]) => [kurz, name]), [['S1', 'DRUMS'], ['S5', 'S5']]);
  const m = liveModell(stand({ strome: [] }));
  assert.deepEqual(m.zeilen[0].karten.map((c) => c.id), [...PLAETZE]);
  const m2 = liveModell(stand({ strome: [1, 6] }));
  assert.deepEqual(m2.zeilen[0].karten.map((c) => c.id), [...PLAETZE, 'erz/1', 'erz/6']);
  assert.ok(m2.zeilen[0].karten.every((c) => c.art === 'kanal'));
});

// ---------- one dock 5b task 1 ----------
const front10 = Array.from({ length: 10 }, (_, i) => ({ param: `k${i + 1}`, name: `Knob ${i + 1}`, vorgabe: 0.5 }));
const rb7 = ['lautstaerke', 'cutoff', 'reso', 'envmod', 'decay', 'accent', 'tune'].map((p, i) => ({ param: p, name: `P${i}`, vorgabe: 0.1 * i }));

test('5b: a loaded instrument graph gives up to LIVE_FRONT_MAX (8) knobs', () => {
  assert.equal(LIVE_FRONT_MAX, 8);
  const k = karte(modell(stand({ geladen: { 'erz/5': 'lead-saw' }, front: { 'lead-saw': front10 } })), 'erz/5');
  assert.deepEqual(k.knoepfe.map((x) => x.param), ['bk:k1', 'bk:k2', 'bk:k3', 'bk:k4', 'bk:k5', 'bk:k6', 'bk:k7', 'bk:k8']);
});

test('5b: a host channel with hostFront gets host: knobs and the plate name as subtitle', () => {
  const s = stand({ hostFront: { 'erz/2': { name: 'RB-338', knoepfe: rb7 } }, hostNamen: { 'erz/2': 'Other' } });
  const k = karte(modell(s), 'erz/2');
  assert.equal(k.knoepfe.length, 7);
  assert.deepEqual(k.knoepfe[0], { param: 'host:lautstaerke', name: 'P0', titel: 'P0 of BASS', vorgabe: 0 });
  assert.equal(k.untertitel, 'RB-338');
  const mehr = karte(modell(stand({ hostFront: { 'erz/2': { name: 'X', knoepfe: front10 } } })), 'erz/2');
  assert.equal(mehr.knoepfe.length, 8);
  const ohneName = karte(modell(stand({ hostFront: { 'erz/2': { knoepfe: rb7 } }, hostNamen: { 'erz/2': 'Cypher Modular' } })), 'erz/2');
  assert.equal(ohneName.untertitel, 'Cypher Modular');
});

test('5b: a host channel without hostFront has no knobs (unchanged)', () => {
  const k = karte(modell(stand()), 'erz/2');
  assert.deepEqual(k.knoepfe, []);
  assert.equal(k.untertitel, 'Surge XT');
});

test('5b: a loaded graph wins over hostFront', () => {
  const k = karte(modell(stand({ geladen: { 'erz/2': 'lead-saw' }, hostFront: { 'erz/2': { name: 'RB-338', knoepfe: rb7 } } })), 'erz/2');
  assert.ok(k.knoepfe.every((x) => x.param.startsWith('bk:')));
  assert.equal(k.untertitel, 'lead-saw');
});

test('5b: MASTER has LEVEL then GLUE, a limiter grMeter, and effect knobs when a graph is loaded', () => {
  const k = modell(stand()).master[0];
  assert.deepEqual(k.knoepfe.map((x) => x.param), ['pegel', 'kleber']);
  assert.equal(k.grMeter.teil, 'limiter');
  assert.equal(k.grMeter.skala, 24);
  assert.equal(typeof k.grMeter.titel, 'string');
  const f6 = front8.slice(0, 6);
  const e = modell(stand({ geladen: { master: 'echo-tape' }, front: { 'echo-tape': f6 } })).master[0];
  assert.deepEqual(e.knoepfe.map((x) => x.param), ['pegel', 'kleber', 'bk:k1', 'bk:k2', 'bk:k3', 'bk:k4']);
  assert.equal(e.knoepfe[2].titel, 'Knob 1 of MASTER');
});

test('5b: gestaltLive changes when hostFront arrives', () => {
  const a = gestaltLive(modell(stand()));
  const b = gestaltLive(modell(stand({ hostFront: { 'erz/2': { name: 'RB-338', knoepfe: rb7 } } })));
  assert.notEqual(a, b);
});

test('5b: gestaltLive carries grMeter', () => {
  const m = modell(stand());
  const a = gestaltLive(m);
  const ohne = { ...m, master: [{ ...m.master[0], grMeter: undefined }] };
  assert.notEqual(gestaltLive(ohne), a);
});
