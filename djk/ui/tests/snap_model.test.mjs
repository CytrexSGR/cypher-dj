// The SNAP popover (public/snap/snap_model.js): the pure parts. Names, the two lists, the plain-language refusals, what is playing, and the
// list of changes a snapshot or a session setup would make on the running studio (the same diff the server plans in planeLaden / aufbauZumLaden).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  namePruefen, zeitText, szenenZeilen, aufbauZeilen, grundText, ausgelassenText, spielt, aenderungen, ergebnisText, autoText, gesichertText, inhaltZeilen, vorLadenSatz,
} from '../public/snap/snap_model.js';
import { pfadVonPlatz } from '../public/kanaele.js';

const STILL = { 1: 'silence' };
const JETZT = { muster: STILL, graphen: {}, regler: {}, decks: {}, bpm: 128, liveOffen: true };

test('namePruefen: the route name rule, lower-cased and joined with dashes; a leading underscore is the automatic space', () => {
  assert.deepEqual(namePruefen('  Warm Up 2 '), { ok: true, name: 'warm-up-2' });
  assert.deepEqual(namePruefen('a_b-c'), { ok: true, name: 'a_b-c' });
  assert.equal(namePruefen('').ok, false);
  assert.match(namePruefen('').grund, /name/i);
  assert.equal(namePruefen('Größe').ok, false, 'umlauts are not in the route name rule');
  assert.equal(namePruefen('x'.repeat(33)).ok, false);
  assert.equal(namePruefen('x'.repeat(32)).ok, true);
  const auto = namePruefen('_vor_laden');
  assert.equal(auto.ok, false, 'a leading underscore belongs to the automatic saves');
  assert.match(auto.grund, /automatic/);
});

test('zeitText: month, day and local time of the stored stamp, a dash for none', () => {
  assert.equal(zeitText(new Date(2026, 11, 16, 9, 5).toISOString()), '12-16 09:05');
  assert.equal(zeitText(null), '-');
  assert.equal(zeitText('garbage'), '-');
});

test('szenenZeilen: your snapshots by name first, the automatic ones after them with a plain label', () => {
  const z = szenenZeilen({ ok: true, szenen: [
    { name: '_vor_laden', geschrieben: null, takt: 9, automatisch: true },
    { name: 'zeta', geschrieben: null, takt: 3, automatisch: false },
    { name: '_vor_stille-1', geschrieben: null, takt: 2, automatisch: true },
    { name: 'alpha', geschrieben: null, takt: 7, automatisch: false },
  ] });
  assert.deepEqual(z.map((r) => r.name), ['alpha', 'zeta', '_vor_laden', '_vor_stille-1']);
  assert.deepEqual(z.map((r) => r.automatisch), [false, false, true, true]);
  assert.equal(z[0].meta, 'bar 7');
  assert.equal(z[2].anzeige, 'before the last load');
  assert.equal(z[3].anzeige, 'before silence (older)');
  assert.equal(z[1].anzeige, 'zeta');
  assert.deepEqual(szenenZeilen(null), []);
  assert.deepEqual(szenenZeilen({ szenen: 'x' }), []);
});

test('autoText: the three generations of the two automatic names', () => {
  assert.equal(autoText('_vor_laden'), 'before the last load');
  assert.equal(autoText('_vor_laden-2'), 'before the last load (older)');
  assert.equal(autoText('_vor_stille'), 'before silence');
  assert.equal(autoText('_irgendwas'), '_irgendwas');
});

test('aufbauZeilen: setups by name with their tempo', () => {
  const z = aufbauZeilen({ ok: true, aufbauten: [{ name: 'club', geschrieben: null, bpm: 126.5 }, { name: 'bar', geschrieben: null, bpm: null }] });
  assert.deepEqual(z.map((r) => [r.name, r.meta]), [['bar', 'no tempo'], ['club', '126.5 BPM']]);
  assert.deepEqual(aufbauZeilen(undefined), []);
});

test('grundText: the refusals of /szene and /aufbau in plain words, the server text when it has one, the network error', () => {
  assert.match(grundText({ code: 409, j: { fehler: 'kein_liveprojekt' } }), /live set/i);
  assert.match(grundText({ code: 409, j: { fehler: 'ki_gestoppt' } }), /Stop Cypher/);
  assert.match(grundText({ code: 409, j: { fehler: 'szene_vorhanden' } }), /exists/);
  assert.match(grundText({ code: 409, j: { fehler: 'aufbau_vorhanden' } }), /exists/);
  assert.match(grundText({ code: 404, j: { fehler: 'szene_unbekannt' } }), /not (found|there)/i);
  assert.match(grundText({ code: 409, j: { fehler: 'keine_uhr' } }), /clock/);
  assert.match(grundText({ code: 400, j: { fehler: 'name' } }), /a-z/);
  assert.match(grundText({ code: 409, j: { fehler: 'ki_gestoppt', text: 'x' } }), /Stop Cypher/, 'the page own words win over the server text');
  assert.equal(grundText({ code: 409, j: { fehler: 'neuer_grund_xyz', text: 'the live container did not open' } }), 'the live container did not open', 'a plain server text is shown');
  assert.match(grundText({ code: 0, j: { fehler: 'netz' } }), /did not answer/);
  assert.match(grundText({ code: 500, j: {} }), /500/);
  assert.match(grundText({ code: 409, j: { fehler: 'neuer_grund_xyz' } }), /neuer_grund_xyz/, 'an unknown code is shown, never swallowed');
});

test('grundText: the refusals that address Cypher never reach the person, in their own words or as a plain refusal', () => {
  // the server texts of live_laeuft and transport_laeuft say "Andreas must confirm, Cypher cannot" / "a transport Andreas started ... Cypher opens ..."
  const serverText = 'the live container is running while a deck plays; opening another project would stop it (Andreas must confirm, Cypher cannot)';
  for (const fehler of ['live_laeuft', 'transport_laeuft', 'projekt_offen']) {
    const t = grundText({ code: 409, j: { fehler, text: serverText } });
    assert.doesNotMatch(t, /Cypher|Andreas|must confirm/, `${fehler}: ${t}`);
    assert.ok(t.length > 20, t);
  }
  assert.match(grundText({ code: 409, j: { fehler: 'live_laeuft' } }), /Stop it first/);
  const unbekannt = grundText({ code: 409, j: { fehler: 'irgendwas_neues', text: 'Cypher cannot do this, ask Andreas' } });
  assert.doesNotMatch(unbekannt, /Cypher|Andreas/);
  assert.match(unbekannt, /irgendwas_neues/);
});

test('ausgelassenText: what a load left out, with the reason in words', () => {
  assert.equal(ausgelassenText({ ziel: 'strom:5', grund: 'auto_aus' }), 'S5: AUTO is off on that stream');
  assert.equal(ausgelassenText({ ziel: 'strom:2', grund: 'strom_ohne_erzeuger' }), 'BASS: no pattern process runs on that stream');
  assert.equal(ausgelassenText({ ziel: 'deck/1/fader', grund: 'nur_hand' }), 'deck/1/fader: only you may move this control');
  assert.equal(ausgelassenText({ ziel: 'graph:erz/2', grund: 'zzz' }), 'erz/2 graph: zzz');
  assert.equal(ausgelassenText({ ziel: 'wirt:bass', grund: 'wirt' }), 'bass instrument patch: the instrument host did not answer');
});

test('spielt: a deck from status 2 and a stream with a pattern count, silence and empty text do not', () => {
  assert.deepEqual(spielt({ decks: { 1: { status: 1 }, 2: { status: 2 } }, muster: { 1: 'silence', 2: '  ', 3: 's("bd*4")' } }),
    { decks: [2], stroeme: [3], maschinen: [], loopTracks: [], seq: [], an: true });
  assert.deepEqual(spielt({ decks: { 1: { status: 0 } }, muster: { 1: 'silence;', 5: '' } }), { decks: [], stroeme: [], maschinen: [], loopTracks: [], seq: [], an: false });
  assert.equal(spielt({}).an, false);
});

// the answers of GET /maschine/stand and GET /loopdeck/stand as the page reads them (the run state is `lauf`)
const MASCHINE = (lauf, spuren = []) => ({ typ: 'rb338', spuren, lauf });
const PLAYER = (...zellen) => ({ tracks: zellen.map((zelle, i) => ({ track: i + 1, name: `L${i + 1}`, zellen: [], lauf: { zelle } })) });

test('spielt: a running groove machine counts (its own pattern or a track of it), a stopped or only waiting one does not', () => {
  assert.deepEqual(spielt({ maschinen: { 1: MASCHINE({ muster: 3 }), 2: MASCHINE({ muster: null }), 3: null, 4: MASCHINE({ muster: null, wartend: { muster: 2 } }) } }).maschinen, [1]);
  const nurSpur = MASCHINE({ muster: null }, [{ spur_id: 'a', name: 'bd', zellen: [], lauf: { muster: 5 } }]);
  const r = spielt({ maschinen: { 2: nurSpur } });
  assert.deepEqual([r.maschinen, r.an], [[2], true], 'a track of the machine plays on its own');
  assert.equal(spielt({ maschinen: { 1: MASCHINE({ muster: null }), modul: true } }).an, false, 'the workbench flag is no machine place');
  assert.equal(spielt({ maschinen: null }).an, false);
});

test('spielt: the loop player counts while a track plays a cell; silent tracks and a missing player do not', () => {
  assert.deepEqual(spielt({ loopdeck: { player: PLAYER(0, 0, 2, 0, 0, 0, 0, 0) } }).loopTracks, [3]);
  assert.deepEqual(spielt({ loopdeck: { player: PLAYER(null, 4, null, null, null, null, null, 1) } }).loopTracks, [2, 8]);
  assert.equal(spielt({ loopdeck: { player: null } }).an, false);
  assert.equal(spielt({ loopdeck: null }).an, false);
});

test('spielt: a SEQ place counts only while the page says its deck plays; the instrument patches add nothing of their own', () => {
  assert.deepEqual(spielt({ seq: { 1: true, 3: false } }), { decks: [], stroeme: [], maschinen: [], loopTracks: [], seq: [1], an: true });
  assert.equal(spielt({ seq: {} }).an, false);
  assert.equal(spielt({ muster: { 2: 'silence' }, seq: { 1: false } }).an, false);
});

test('aenderungen: a stream that starts, one that is replaced, one that goes silent, one that stays', () => {
  const szene = { muster: { 1: 's("bd*4")', 2: 'note("c2")', 3: 'note("e3")' }, regler: {}, graphen: {}, fx: [null, null], fx_zuweisung: [], klang: {}, spuren: [] };
  const jetzt = { ...JETZT, muster: { 1: 'silence', 2: 'note("a1")', 3: 'note("e3")', 5: 's("hh*8")' } };
  const a = aenderungen({ szene }, jetzt);
  const text = a.zeilen.filter((z) => z.art === 'strom').map((z) => z.text);
  assert.deepEqual(text, ['DRUMS: starts', 'BASS: pattern replaced', 'S5: goes silent']);
  assert.equal(a.zeilen.find((z) => z.text === 'DRUMS: starts').titel, 's("bd*4")');
  assert.equal(a.leer, false);
});

test('aenderungen without the plan: the pattern-text rows stay, and the list says it may be incomplete (never an empty list that claims nothing differs)', () => {
  const szene = { muster: { 1: 'silence' }, regler: {}, graphen: {}, fx: [null, null], fx_zuweisung: [{}, {}, {}], klang: {}, spuren: [] };
  const a = aenderungen({ szene }, JETZT);
  assert.equal(a.leer, false, 'the page cannot see phase, label and fades, so it must not claim an empty list');
  assert.equal(a.genau, false);
  assert.match(a.zeilen.at(-1).text, /may be incomplete/);
  assert.equal(aenderungen({ szene }, JETZT, { fehler: 'x' }).genau, false, 'an answer without a muster list is no plan');
});

test('aenderungen with the plan: the stream rows are the ones the server sends again, each with its reason (phase, label and fades included), plus what it leaves out', () => {
  const szene = { muster: { 1: 's("bd*4")', 2: 'note("c2")', 3: 'note("e3")', 5: 's("hh")', 6: 'silence' }, regler: {}, graphen: {}, fx: [null, null], fx_zuweisung: [], klang: {}, spuren: [] };
  // the same texts as the studio shows: the page's own text compare sees one stream, the server plan lists six
  const jetzt = { ...JETZT, muster: { 1: 's("bd*4")', 2: 'note("c2")', 3: 'note("e3")', 5: 's("hh")', 7: 's("rim")' } };
  assert.deepEqual(aenderungen({ szene }, jetzt).zeilen.filter((z) => z.art === 'strom').map((z) => z.text), ['S7: goes silent'], 'the text compare alone sees one stream of the six');
  const plan = {
    muster: [{ strom: 5, art: 'bezeichnung' }, { strom: 1, art: 'phase' }, { strom: 2, art: 'blende' }, { strom: 3, art: 'text' }, { strom: 7, art: 'still' }, { strom: 6, art: 'start' }],
    ausgelassen: [{ ziel: 'strom:9', grund: 'auto_aus' }],
  };
  const a = aenderungen({ szene }, jetzt, plan);
  assert.deepEqual(a.zeilen.filter((z) => z.art === 'strom').map((z) => z.text), [
    'DRUMS: same pattern, set again in phase with the bar', 'BASS: same pattern, its fades move on', 'MELODY: pattern replaced',
    'S5: same pattern, label changes', 'S6: starts', 'S7: goes silent', 'Left out: S9: AUTO is off on that stream']);
  assert.equal(a.zeilen.find((z) => z.text === 'S7: goes silent').titel, 's("rim")', 'a stream that goes silent shows what plays now');
  assert.equal(a.zeilen.find((z) => z.text === 'MELODY: pattern replaced').titel, 'note("e3")');
  assert.equal(a.leer, false);
});

test('vorLadenSatz: the studio is kept as "before the last load", except when that entry itself is loaded (the server writes no copy then)', () => {
  assert.match(vorLadenSatz('techno'), /kept as "before the last load"/);
  const selbst = vorLadenSatz('_vor_laden');
  assert.doesNotMatch(selbst, /is kept as/);
  assert.match(selbst, /not kept anywhere/);
  assert.match(selbst, /stays as it is/);
  assert.equal(vorLadenSatz('_vor_laden-1'), vorLadenSatz('techno'), 'an older generation is loaded like any entry: the server writes the new copy first');
});

test('aenderungen: graphs that change, load or go; controls as one line with the detail in the title; pfl and kill rows are never counted', () => {
  const szene = {
    muster: {}, graphen: { 'erz/2': 'saw', 'erz/3': 'pad' }, fx: [], fx_zuweisung: [], klang: {}, spuren: [],
    regler: { 'deck/1/fader': -3, 'deck/2/fader': -6, 'deck/1/pfl': 1, 'deck/1/kill/tief': 1, 'master/pegel': -2 },
  };
  const jetzt = { ...JETZT, graphen: { 'erz/2': 'sub', 'erz/3': 'pad', 'erz/5': 'old' },
    regler: { 'deck/1/fader': -10, 'deck/2/fader': -6, 'deck/1/pfl': 0, 'deck/1/kill/tief': 0, 'master/pegel': -2 } };
  const a = aenderungen({ szene }, jetzt);
  assert.deepEqual(a.zeilen.filter((z) => z.art === 'graph').map((z) => z.text), ['erz/2: graph saw', 'erz/5: graph removed']);
  const r = a.zeilen.find((z) => z.art === 'regler');
  assert.equal(r.text, '1 control moves');
  assert.match(r.titel, /deck\/1\/fader: -10 → -3/);
  assert.doesNotMatch(r.titel, /pfl|kill/);
});

test('aenderungen: a plan that names its control rows counts those, not the rows the page never heard of (a snapshot holds the whole mixer)', () => {
  const szene = { muster: {}, regler: { 'deck/1/filter': 0, 'deck/1/eq/tief': 0, 'bus/1/eq/hoch': 0 }, graphen: {}, fx: [null, null], fx_zuweisung: [], klang: {}, spuren: [] };
  const a = aenderungen({ szene }, { ...JETZT, regler: { 'deck/1/filter': -0.9 } }, { muster: [], regler: ['deck/1/filter'], ausgelassen: [] });
  assert.deepEqual(a.zeilen.map((z) => [z.art, z.text, z.titel]), [['regler', '1 control moves', 'deck/1/filter: -0.9 → 0']]);
});

test('aenderungen: with the server plan and nothing in it, the list is empty and exact', () => {
  const szene = { muster: { 1: 'silence' }, regler: { 'a/b': 1 }, graphen: {}, fx: [null, null], fx_zuweisung: [{}, {}, {}], klang: {}, spuren: [] };
  const a = aenderungen({ szene }, { ...JETZT, regler: { 'a/b': 1 } }, { muster: [], ausgelassen: [] });
  assert.equal(a.leer, true);
  assert.equal(a.genau, true);
  assert.deepEqual(a.zeilen, []);
});

test('aenderungen: fx, instrument patches and loops are named as restored-as-saved, not diffed', () => {
  const szene = { muster: {}, regler: {}, graphen: {}, fx: [{ art: 1, an: 1 }, null], fx_zuweisung: [], fx_routing: 'insert', klang: { bass: { art: 'surge', patch_bytes: 10 } }, spuren: [{ name: 'a' }, { name: 'b' }] };
  const t = aenderungen({ szene }, JETZT, { muster: [] }).zeilen.map((z) => [z.art, z.text]);
  assert.deepEqual(t, [['fx', 'Beat FX: restored as saved'], ['klang', 'Instrument patches: bass'], ['spuren', 'Cypher loops of the snapshot: a, b']]);
});

test('aenderungen of a setup: tempo, the four container faders, the setup graphs over the scene graphs, the live container; the closed faders are not restored', () => {
  const aufbau = { bpm: 124, kanaele: { 'deck/1': -4, 'pad/1': -200 }, graphen: { 'erz/2': 'wob' }, live_oeffnen: true };
  const szene = { muster: {}, regler: { 'deck/1/fader': -9, 'deck/2/fader': -6, 'pad/2/fader': -200 }, graphen: { 'erz/2': 'scene-saw' }, fx: [], fx_zuweisung: [], klang: {}, spuren: [] };
  const jetzt = { ...JETZT, bpm: 128, liveOffen: false, graphen: {}, regler: { 'deck/1/fader': -20, 'deck/2/fader': -6, 'pad/1/fader': -200, 'pad/2/fader': -200 } };
  const a = aenderungen({ szene, aufbau }, jetzt, { muster: [] });
  const t = a.zeilen.map((z) => [z.art, z.text]);
  assert.deepEqual(t, [
    ['live', 'Opens the live container'],
    ['tempo', 'Tempo: 128 → 124 BPM'],
    ['graph', 'erz/2: graph wob'],
    ['fader', 'Container A fader: -20 → -4 dB'],
  ]);
});

test('aenderungen of a setup: the same tempo and faders already in place give nothing for them', () => {
  const aufbau = { bpm: 128, kanaele: { 'deck/1': -4 }, graphen: {}, live_oeffnen: true };
  const szene = { muster: {}, regler: {}, graphen: {}, fx: [], fx_zuweisung: [], klang: {}, spuren: [] };
  const a = aenderungen({ szene, aufbau }, { ...JETZT, regler: { 'deck/1/fader': -4 } }, { muster: [] });
  assert.equal(a.leer, true);
});

test('ergebnisText: the answer of a load as one sentence and the list of what was left out', () => {
  const r = ergebnisText('szene', { ok: true, name: 'a', anker_takt: 12, muster: [1, 3], regler: ['x', 'y', 'z'], graphen: ['erz/2'], fx: ['fx:1'], klang: ['bass'],
    ausgelassen: [{ ziel: 'strom:5', grund: 'auto_aus' }] });
  assert.equal(r.text, 'Loaded "a", takes effect at bar 12: 2 streams, 3 controls, 1 graph, 1 FX unit, 1 instrument patch');
  assert.deepEqual(r.ausgelassen, ['S5: AUTO is off on that stream']);
  const leer = ergebnisText('szene', { ok: true, name: 'b', anker_takt: 3, muster: [], regler: [], graphen: [], fx: [], klang: [], ausgelassen: [] });
  assert.equal(leer.text, 'Loaded "b", takes effect at bar 3: nothing differed');
  const a = ergebnisText('aufbau', { ok: true, name: 'c', anker_takt: 4, muster: [1], regler: [], graphen: [], fx: [], klang: [], bpm: 124, live_geoeffnet: true, kanaele: [{ kanal: 'deck/1' }, { kanal: 'deck/2' }], ausgelassen: [] });
  assert.equal(a.text, 'Loaded "c", takes effect at bar 4: opened the live container, tempo 124 BPM, 2 container faders, 1 stream');
});

test('ergebnisText: effects the load took off are counted, also when nothing else differed', () => {
  const weg = { kanal: 'deck/1', name: 'fx-echo', titel: 'Echo' };
  assert.equal(ergebnisText('szene', { name: 'a', anker_takt: 5, graphen_entfernt: [weg] }).text, 'Loaded "a", takes effect at bar 5: 1 graph removed');
  assert.equal(ergebnisText('aufbau', { name: 'b', graphen: ['deck/2'], graphen_entfernt: [weg, { ...weg, kanal: 'deck/2.1' }] }).text, 'Loaded "b": 1 graph, 2 graphs removed');
});

test('aenderungen: a strip the load keeps (its machine is refused or left) has no graph, control or fader line', () => {
  // place 2 is the strip deck/2 and refused, place 5 (place/5) is left alone; place 1 is restored
  const szene = { muster: {}, graphen: { 'deck/1': 'fx-echo', 'deck/2': 'fx-echo', 'place/5.2': 'fx-echo' }, fx: [], fx_zuweisung: [], klang: {}, spuren: [],
    regler: { 'deck/1/filter': 1, 'deck/2/filter': 1, 'deck/2.1/mix': 1, 'maschine/2/swing': 1, 'place/5/filter': 1 } };
  const aufbau = { kanaele: Object.fromEntries([1, 2, 5].map((n) => [pfadVonPlatz(n), -4])), graphen: {} };
  const jetzt = { ...JETZT, graphen: { 'deck/2.1': 'fx-hall', 'place/5': 'fx-hall' } };
  const plan = { muster: [], ausgelassen: [], regler: Object.keys(szene.regler),
    machines: [{ platz: 1, action: 'placed' }, { platz: 2, action: 'refused' }, { platz: 5, action: 'left' }] };
  const a = aenderungen({ szene, aufbau }, jetzt, plan);
  assert.deepEqual(a.zeilen.filter((z) => z.art === 'graph').map((z) => z.text), ['deck/1: graph fx-echo']);
  assert.equal(a.zeilen.find((z) => z.art === 'regler').titel, 'deck/1/filter: ? → 1');
  assert.deepEqual(a.zeilen.filter((z) => z.art === 'fader').map((z) => z.text), ['Container A fader: ? → -4 dB']);
});

test('gesichertText: the answer of a save as one sentence; a setup names the strips it could not store', () => {
  const a = gesichertText('szene', { ok: true, name: 'warm', takt: 12, muster: [1, 2, 3], regler: 41, graphen: ['erz/2'], klang: [], spuren: ['a', 'b'] });
  assert.equal(a.text, 'Saved "warm" at bar 12: 3 streams, 41 controls, 1 graph, 2 Cypher loops');
  assert.deepEqual(a.warnungen, []);
  assert.equal(gesichertText('szene', { ok: true, geschrieben: false, grund: 'schon_still', name: '_vor_stille' }).text, 'Nothing saved: everything is silent already');
  const b = gesichertText('aufbau', { ok: true, name: 'club', bpm: 126, kanaele: 2, graphen: 1, muster: 3, warnung: [{ kanal: 'pad/1', grund: 'geschlossen_nicht_gesichert' }] });
  assert.equal(b.text, 'Saved setup "club": 126 BPM, 2 container faders, 1 graph, 3 streams');
  assert.deepEqual(b.warnungen, ['Container C is closed (-90 dB or lower) and was not stored']);
});

test('machines: the preview, the list before a load, the left-out line and the save answer name them', () => {
  const machines = { 1: { typ: 'rb338', cells: 4, units: [{ muster: 2, werte: {} }, { muster: null, werte: {} }] }, 5: null };
  assert.deepEqual(inhaltZeilen('szene', { ok: true, name: 'a', szene: { muster: {}, machines } }).zeilen.map((z) => z.text),
    ['Machine A: RB-338, pattern 2 / stopped, 4 cells', 'Machine E: not stored']);
  const plan = { muster: [], ausgelassen: [{ ziel: 'maschine/2', grund: 'platz_offen' }], machines: [
    { platz: 1, action: 'kept' }, { platz: 2, action: 'refused' }, { platz: 3, action: 'replaced', launch: [{ muster: 1 }] },
    { platz: 4, action: 'updated', knobs: 2 }] };
  assert.deepEqual(aenderungen({ szene: { machines } }, JETZT, plan).zeilen.map((z) => z.text),
    ['Left out: Machine B: its channel is open and it sounds', 'Machine C: another machine is put there, launches', 'Machine D: patterns set back, 2 knobs move']);
  assert.equal(ausgelassenText({ ziel: 'maschine/4', grund: 'deck_laeuft' }), 'Machine D: a deck plays there');
  assert.equal(gesichertText('szene', { ok: true, name: 'a', takt: 3, muster: [], machines_text: 'Holds no machine.' }).text, 'Saved "a" at bar 3. Holds no machine.');
});

test('inhaltZeilen of a snapshot: the head line, the sounding streams (full text in the title), graphs, counts', () => {
  const szene = { takt: 12, bpm: 126, geschrieben: new Date(2026, 11, 16, 9, 5).toISOString(),
    muster: { 1: 's("bd*4").bank("RolandTR909")', 2: 'silence', 5: `note("c2 e2")\n.s("saw")` }, graphen: { 'erz/2': 'saw' },
    regler: { 'a/fader': -3, 'a/pfl': 1, 'a/kill/tief': 1, 'b/fader': -6 }, fx: [{ an: 1 }, null], fx_zuweisung: [], klang: { bass: { art: 'surge' } }, spuren: [{ name: 'l1' }] };
  const r = inhaltZeilen('szene', { ok: true, name: 'warm', szene });
  assert.equal(r.kopf, 'Bar 12, 126 BPM, saved 12-16 09:05');
  assert.deepEqual(r.zeilen.map((z) => z.text), ['DRUMS: s("bd*4").bank("RolandTR909")', 'S5: note("c2 e2") .s("saw")', 'erz/2: graph saw', '2 controls', 'Beat FX', 'Instrument patches: bass', 'Cypher loops: l1']);
  assert.equal(r.zeilen[1].titel, 'note("c2 e2")\n.s("saw")');
});

test('inhaltZeilen: a long pattern line is cut with an ellipsis; a setup adds tempo and container faders, leaves its four fader rows out of the control count', () => {
  const lang = 's("' + 'bd '.repeat(60) + '")';
  const szene = { takt: 4, muster: { 1: lang }, graphen: { 'erz/2': 'saw' }, regler: { 'deck/1/fader': -9, 'x/y': 1 }, fx: [], fx_zuweisung: [], klang: {}, spuren: [] };
  const aufbau = { v: 1, geschrieben: null, aufbau: { bpm: 124.5, kanaele: { 'deck/1': -4, 'pad/1': -95 }, graphen: { 'erz/2': 'wob', 'erz/3': 'pad' }, live_oeffnen: true }, szene };
  const r = inhaltZeilen('aufbau', { ok: true, name: 'c', aufbau });
  assert.equal(r.kopf, '124.5 BPM, saved -');
  const t = r.zeilen.map((z) => z.text);
  assert.ok(t[0].startsWith('DRUMS: s("bd bd') && t[0].endsWith('…') && t[0].length <= 'DRUMS: '.length + 71);
  assert.deepEqual(t.slice(1), ['erz/2: graph wob', 'erz/3: graph pad', 'Container A fader: -4 dB', '1 control']);
});

test('snapLage: the SEQ places that play, the page controls and whether the live container is open', async () => {
  const { snapLage } = await import('../public/snap/snap_state.js');
  const gerufen = [];
  const deckSpielt = (p, n, laeuft) => { gerufen.push([n, laeuft]); return n === 2 && laeuft; };
  const l = snapLage({ zustand: { regler: { a: 1 }, decks: { 1: { status: 2 } }, bpm: 126 }, projekt: { live: {} }, laeuft: true, deckSpielt });
  assert.deepEqual(l, { regler: { a: 1 }, decks: { 1: { status: 2 } }, bpm: 126, liveOffen: true, seq: { 2: true } });
  assert.deepEqual(gerufen.map((g) => g[0]), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const k = snapLage({ zustand: { regler: {}, decks: {} }, projekt: null, laeuft: false, deckSpielt });
  assert.deepEqual(k, { regler: {}, decks: {}, bpm: null, liveOffen: false, seq: {} });
});
