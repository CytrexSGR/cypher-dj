// The one grouping module of the instrument pickers (public/instrument_groups.js) and what every picker builds from it: the INSTRUMENTS area, the single
// select with optgroups, the SEQ and workbench instrument menus and the PRODUCTION device browser. The entries are built here (Task 1 delivers `prinzip`
// on GET /graphen in another branch): {name, art, kategorie, prinzip, text, latenz}.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ACHSEN, PRINZIPIEN, GRAPH_KATEGORIEN, gruppenVon, gruppeVon, nebenText, mitNeben, sortiere, leseAchse, merkeAchse, beiAchse, andereAchse,
  katSpeicherLesen, katMerken, wahlAbschnitte, ohneVerborgene, stufenGruppen, stufenGruppeVon, anzeigeVon } from '../public/instrument_groups.js';
import * as effekte from '../public/effects.js';
import { graphWahlHtml, graphWahlOptionen, instrumentWahlHtml, instrumentQuellen } from '../public/effects.js';
import { geraeteHtml, eintraege, geraetKey } from '../public/production/devices_browser.js';
import { wahlQuellen } from '../public/seq_field.js';
import { katalog } from '../presets/area.ts';

const G = [
  { name: 'ms20-bass', art: 'instrument', regler_namen: {}, kategorie: 'bass', prinzip: 'analog', text: 'Gritty bass.', latenz: 0 },
  { name: 'diode-acid-bass', art: 'instrument', regler_namen: {}, kategorie: 'bass', prinzip: 'analog', text: 'Acid bass.', latenz: 0 },
  { name: 'fm-bass', art: 'instrument', regler_namen: {}, kategorie: 'bass', prinzip: 'fm', latenz: 0 },
  { name: 'drums-909', art: 'instrument', regler_namen: {}, kategorie: 'drums', prinzip: 'drums', latenz: 0 },
  { name: 'saite', art: 'instrument', regler_namen: {}, kategorie: 'keys', prinzip: 'physik', latenz: 0 },
  { name: 'eigen', art: 'instrument', regler_namen: {}, latenz: 0 },                                    // a user graph: no kategorie, no prinzip
  { name: 'rolle-nur', art: 'instrument', regler_namen: {}, kategorie: 'lead', latenz: 0 },             // a role but no type (old install)
  { name: 'unbekannt', art: 'instrument', regler_namen: {}, kategorie: 'zzz', prinzip: 'zzz', latenz: 0 },   // ids the page does not know
  { name: 'fx-bandecho', art: 'effekt', regler_namen: {}, latenz: 0 },
];
const INSTRUMENTE = G.filter((g) => g.art === 'instrument').map((g) => g.name);

const text = (t) => t.replace(/&amp;/g, '&');   // the page escapes the ampersand of "Strings & Bodies"

// ---- the module ----
let speicher;
before(() => {
  speicher = new Map();
});
after(() => { delete globalThis.localStorage; });

test('storage default: with nothing stored and no storage at all the axis is "prinzip" (this runs before any test stores one)', () => {
  assert.equal(leseAchse(), 'prinzip');
  globalThis.localStorage = { getItem: (k) => (speicher.has(k) ? speicher.get(k) : null), setItem: (k, v) => speicher.set(k, String(v)) };
  assert.equal(leseAchse(), 'prinzip', 'an empty storage gives the default as well');
});

test('axes and groups: ACHSEN, the ten types in order with host and Other last, the roles as before', () => {
  assert.deepEqual(ACHSEN, ['prinzip', 'rolle']);
  assert.deepEqual(PRINZIPIEN.map((g) => g.id), ['analog', 'wavetable', 'fm', 'physik', 'granular', 'sampler', 'drums', 'feedback', 'host', 'sonst']);
  assert.deepEqual(PRINZIPIEN.map((g) => g.name), ['Analog', 'Wavetable', 'FM', 'Strings & Bodies', 'Granular', 'Sampler', 'Drum Synthesis', 'Feedback', 'Host (Surge/plugins)', 'Other']);
  assert.deepEqual(GRAPH_KATEGORIEN.map((k) => k.id), ['drums', 'bass', 'lead', 'pad', 'keys', 'textur', 'sampler', 'host', 'sonst']);
  assert.equal(effekte.GRAPH_KATEGORIEN, GRAPH_KATEGORIEN, 'effects.js re-exports the roles, there is one list');
  assert.equal(gruppenVon('prinzip'), PRINZIPIEN);
  assert.equal(gruppenVon('rolle'), GRAPH_KATEGORIEN);
  assert.equal(andereAchse('prinzip'), 'rolle');
  assert.equal(andereAchse('rolle'), 'prinzip');
});

test('gruppeVon: the field of the axis; "sonst" without it or with an id the axis does not know; "host" for the host entry', () => {
  const e = { kategorie: 'bass', prinzip: 'fm' };
  assert.equal(gruppeVon(e, 'prinzip'), 'fm');
  assert.equal(gruppeVon(e, 'rolle'), 'bass');
  assert.equal(gruppeVon({}, 'prinzip'), 'sonst');
  assert.equal(gruppeVon({ kategorie: 'bass' }, 'prinzip'), 'sonst', 'a graph of an old install has a role but no type');
  assert.equal(gruppeVon({ prinzip: 'fm' }, 'rolle'), 'sonst');
  assert.equal(gruppeVon({ kategorie: 'zzz', prinzip: 'zzz' }, 'rolle'), 'sonst', 'an unknown id never drops the entry');
  assert.equal(gruppeVon({ kategorie: 'zzz', prinzip: 'zzz' }, 'prinzip'), 'sonst');
  assert.equal(gruppeVon({ host: true, text: 'Surge XT' }, 'prinzip'), 'host');
  assert.equal(gruppeVon({ host: true }, 'rolle'), 'host');
  assert.equal(gruppeVon({ prinzip: 'host' }, 'prinzip'), 'sonst', 'a file that says "host" is not the host entry');
  assert.equal(gruppeVon(null, 'prinzip'), 'sonst');
  assert.equal(gruppeVon(e, 'nonsense'), 'fm', 'an unknown axis reads as the default');
});

test('nebenText: the short name of the OTHER axis, empty when unknown', () => {
  const e = { kategorie: 'bass', prinzip: 'analog' };
  assert.equal(nebenText(e, 'prinzip'), 'Bass');
  assert.equal(nebenText(e, 'rolle'), 'Analog');
  assert.equal(nebenText({ kategorie: 'bass' }, 'rolle'), '', 'type unknown');
  assert.equal(nebenText({ prinzip: 'physik' }, 'rolle'), 'Strings & Bodies');
  assert.equal(nebenText({}, 'prinzip'), '');
  assert.equal(nebenText({ kategorie: 'zzz' }, 'prinzip'), '');
  assert.equal(nebenText({ host: true }, 'prinzip'), '', 'the host entry has no suffix');
  assert.equal(mitNeben('ms20-bass', e, 'prinzip'), 'ms20-bass · Bass');
  assert.equal(mitNeben('eigen', {}, 'prinzip'), 'eigen');
});

test('sortiere: group order of the axis, inside a group the order of the other axis, then the name; the argument stays as it was', () => {
  const l = [{ name: 'b', prinzip: 'analog', kategorie: 'lead' }, { name: 'a', prinzip: 'analog', kategorie: 'lead' }, { name: 'c', prinzip: 'analog', kategorie: 'bass' },
    { name: 'z', prinzip: 'fm' }, { name: 'y' }, { name: 'd', prinzip: 'analog', kategorie: 'pad' }];
  const kopie = JSON.parse(JSON.stringify(l));
  assert.deepEqual(sortiere(l, 'prinzip').map((e) => e.name), ['c', 'a', 'b', 'd', 'z', 'y'], 'Analog (bass, lead by name, pad), FM, then the entry without a type');
  assert.deepEqual(sortiere(l, 'rolle').map((e) => e.name), ['c', 'a', 'b', 'd', 'z', 'y'], 'bass, lead (a, b), pad, then the two without a role: the typed one before the untyped');
  assert.deepEqual(l, kopie, 'no mutation');
  assert.deepEqual(sortiere(undefined, 'prinzip'), []);
});

test('the axis: stored under djk-instrument-achse, listeners hear a change only, an unknown value is refused', () => {
  const gehoert = [];
  beiAchse((a) => gehoert.push(a));
  merkeAchse('rolle');
  assert.equal(speicher.get('djk-instrument-achse'), 'rolle');
  assert.equal(leseAchse(), 'rolle');
  merkeAchse('rolle');
  merkeAchse('quatsch');
  assert.equal(leseAchse(), 'rolle');
  merkeAchse('prinzip');
  assert.deepEqual(gehoert, ['rolle', 'prinzip'], 'one call per change, none for the same value or an invalid one');
  speicher.set('djk-instrument-achse', 'kaputt');
  assert.equal(leseAchse(), 'prinzip', 'a bad stored value is ignored (here the choice of this page load, the type)');
});

test('the axis without a usable storage still holds for this page load (every access throws)', () => {
  const alt = globalThis.localStorage;
  globalThis.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  try {
    merkeAchse('rolle');
    assert.equal(leseAchse(), 'rolle');
    merkeAchse('prinzip');
    assert.equal(leseAchse(), 'prinzip');
  } finally { globalThis.localStorage = alt; }
});

test('remembered group per channel and axis: the old string value is the role, objects keep both axes, garbage is dropped', () => {
  assert.deepEqual(katSpeicherLesen('{"erz/5":"bass","erz/6":{"prinzip":"fm","rolle":"lead"},"erz/7":{"prinzip":3},"pad/1":7,"pad/2":[1]}'),
    { 'erz/5': { rolle: 'bass' }, 'erz/6': { prinzip: 'fm', rolle: 'lead' }, 'erz/7': {} });
  assert.deepEqual(katSpeicherLesen(null), {});
  assert.deepEqual(katSpeicherLesen('not json'), {});
  assert.deepEqual(katSpeicherLesen('[1]'), {});
  const a = { 'erz/5': { rolle: 'bass' } };
  const b = katMerken(a, 'erz/5', 'prinzip', 'analog');
  assert.deepEqual(b, { 'erz/5': { rolle: 'bass', prinzip: 'analog' } });
  assert.deepEqual(a, { 'erz/5': { rolle: 'bass' } }, 'the old memory is not changed');
  assert.deepEqual(katMerken({}, 'erz/6', 'rolle', 'lead'), { 'erz/6': { rolle: 'lead' } });
});

// ---- single select with optgroups ----





test('single picker: an instrument channel is the picker button (no select, no optgroup); effects stay a flat select; no picker where no graph can go', () => {
  const h = graphWahlHtml('erz/5', G, 'ms20-bass');
  assert.match(h, /^<button type="button" class="graphwahl-knopf" data-graphwahl-knopf="erz\/5"/);
  assert.ok(!h.includes('<select') && !h.includes('optgroup') && !h.includes('graphachse'), 'the axis lives in the picker, not in the markup');
  assert.ok(!graphWahlHtml('deck/1', G, '').includes('optgroup'));
  assert.match(graphWahlHtml('deck/1', G, ''), /^<select class="graphwahl"/);
  assert.equal(graphWahlHtml('erz/1', G, ''), '');
});

test('picker sources: no instrument is dropped, on both axes, with a graph that has no prinzip or ids nobody knows; the grouping is the picker\'s', () => {
  const q = instrumentQuellen('erz/5', G, '', undefined);
  assert.deepEqual(q.eintraege.map((e) => e.name), INSTRUMENTE);
  for (const achse of ACHSEN) {
    const alle = wahlAbschnitte(q.eintraege, { achse }).abschnitte.flatMap((x) => x.eintraege.map((e) => e.name));
    assert.deepEqual([...alle].sort(), [...INSTRUMENTE].sort(), achse);
    const ohneTyp = wahlAbschnitte([{ name: 'alt', art: 'instrument' }], { achse }).abschnitte;
    assert.deepEqual(ohneTyp.map((a) => [a.name, a.eintraege.map((e) => e.name)]), [['Other', ['alt']]], 'no prinzip, no kategorie: under Other');
  }
});

test('graphWahlOptionen marks the host entry; the other entries carry kategorie and prinzip as the file gave them', () => {
  const o = graphWahlOptionen('erz/3', G, '', 'Surge XT');
  assert.deepEqual(o[0], { wert: '', text: 'Surge XT', gewaehlt: true, host: true });
  const ms = o.find((x) => x.wert === 'ms20-bass');
  assert.equal(ms.kategorie, 'bass'); assert.equal(ms.prinzip, 'analog');
  assert.equal(o.find((x) => x.wert === 'eigen').prinzip, undefined);
});

// ---- INSTRUMENTS area ----





// ---- hidden instruments (duplicates leave the pickers, the graph files stay) ----
const VG = [...G, { name: 'dup-a', art: 'instrument', regler_namen: {}, kategorie: 'bass', prinzip: 'analog', verborgen: true, latenz: 0 },
  { name: 'dup-b', art: 'instrument', regler_namen: {}, kategorie: 'bass', prinzip: 'analog', verborgen: true, latenz: 0 }];

test('menu sources: Baukasten instruments as catalog rows with their geraet, kits and the RB-338 as sections of their own, the latency rule unchanged', () => {
  const graphen = [...G, { name: 'langsam', art: 'instrument', regler_namen: {}, kategorie: 'lead', prinzip: 'analog', latenz: 64 }];
  const q = wahlQuellen(graphen, [{ name: '909', klaenge: 12 }], undefined);
  const namen = q.eintraege.map((e) => e.name);
  assert.ok(namen.includes('ms20-bass') && !namen.includes('langsam'), 'a graph with latency is not offered for a live-played pattern');
  const ms = q.eintraege.find((e) => e.name === 'ms20-bass');
  assert.deepEqual(ms.geraet, { art: 'intern', name: 'bk', graph: 'ms20-bass' });
  assert.equal(ms.kategorie, 'bass', 'the catalog row is passed through, so the picker can group and search it');
  assert.equal(ms.text, 'Gritty bass.', 'the description stays the description');
  assert.deepEqual(q.zusatz.map((z) => [z.id, z.name, z.eintraege.map((e) => e.text)]), [['kits', 'Kits', ['909 (12)']], ['rb338', 'Drum machine', ['RB-338']]]);
  assert.deepEqual(q.zusatz[0].eintraege[0].geraet, { art: 'intern', name: 'kit', kit: '909' });
  assert.ok(q.zusatz[0].eintraege[0].kit, 'kits are marked so a test kit can be hidden');
  assert.ok(wahlQuellen(graphen, [], 'langsam').eintraege.some((e) => e.name === 'langsam'), 'the graph the pattern already plays stays in its own menu');
  assert.deepEqual(wahlQuellen(graphen, [], undefined).zusatz.map((z) => z.id), ['rb338'], 'no kits: no empty Kits section');
  assert.deepEqual(wahlQuellen(undefined, undefined).eintraege, []);
});

test('menu sources feed the section builder: hidden duplicates are not offered, except the one the pattern or track plays (behalte)', () => {
  const q = wahlQuellen([...G, ...VG], [], undefined);
  const namen = (a) => a.abschnitte.flatMap((x) => x.eintraege.map((e) => e.name));
  const a1 = wahlAbschnitte(q.eintraege, { achse: 'prinzip' }), a2 = wahlAbschnitte(q.eintraege, { achse: 'prinzip', behalte: 'dup-a' });
  assert.ok(!namen(a1).includes('dup-a'));
  assert.ok(namen(a2).includes('dup-a'));
  assert.ok(a1.ausgeblendet >= 1, 'the hidden duplicate is counted for Show all');
});

test('SEQ, workbench and live dock use the shared picker', () => {
  const lies = (n) => readFileSync(new URL(`../public/${n}`, import.meta.url), 'utf8');
  const seq = lies('seq_view.js');
  assert.match(seq, /from '\.\/instrument_wahl\.js'/);
  assert.equal((seq.match(/oeffneInstrumentWahl\(/g) ?? []).length, 2, 'the + pattern menu and the instrument exchange menu');
  assert.doesNotMatch(seq, /function menuePunkte|oeffneAchsenMenue/, 'no second grouping in the SEQ page');
  for (const n of ['werkbank/tracks.js', 'live_dock/graph.js']) assert.match(lies(n), /oeffneInstrumentWahl\(/, n);
  for (const n of ['werkbank/tracks.js', 'werkbank/sound.js']) assert.match(lies(n), /oeffneInstrumentMenue\(/, `${n} opens its picker through the one helper`);
  const gruppen = lies('instrument_groups.js');
  assert.doesNotMatch(gruppen, /export function (menuePunkte|oeffneAchsenMenue)/, 'the menu builders are gone');
});

// ---- PRODUCTION device browser ----
const KAT = katalog(G);
test('catalogue: instrument rows carry kategorie and prinzip when the graph has them, nothing invented when it has not', () => {
  const rows = KAT.instrumente;
  assert.deepEqual(rows.slice(0, 2).map((r) => r.geraet), ['rb338', 'surge']);
  assert.deepEqual(rows.find((r) => r.graph === 'ms20-bass'), { geraet: 'bk', titel: 'ms20-bass', ziel: 'spur_neu', graph: 'ms20-bass', kategorie: 'bass', prinzip: 'analog', text: 'Gritty bass.' });
  assert.deepEqual(rows.find((r) => r.graph === 'eigen'), { geraet: 'bk', titel: 'eigen', ziel: 'spur_neu', graph: 'eigen' });
  assert.deepEqual(rows.find((r) => r.graph === 'rolle-nur'), { geraet: 'bk', titel: 'rolle-nur', ziel: 'spur_neu', graph: 'rolle-nur', kategorie: 'lead' });
  assert.deepEqual(katalog([{ name: 'x', art: 'instrument' }]).instrumente[2], { geraet: 'bk', titel: 'x', ziel: 'spur_neu', graph: 'x' }, 'an entry without both is byte for byte as before');
  assert.ok(KAT.effekte.every((e) => !('prinzip' in e)));
});

const zeilen = (h) => [...h.matchAll(/<li data-geraet-i="(\d+)"[^>]*>(.*?)<\/li>/gs)].map((m) => ({ i: Number(m[1]), html: m[2], name: /geraete-name">([^<]*)</.exec(m[2])?.[1] }));
const ueberschriften = (h) => [...h.matchAll(/<h5[^>]*>([^<]*)<\/h5>/g)].map((m) => text(m[1]));

test('device browser: RB-338 and Surge first, then h5 groups of the axis inside the INSTRUMENTS list; the entry without prinzip is under Other', () => {
  const h = geraeteHtml(KAT, 'prinzip');
  assert.deepEqual(ueberschriften(h), ['Analog', 'FM', 'Strings & Bodies', 'Drum Synthesis', 'Other']);
  const inst = h.split('<h4>EFFECTS</h4>')[0];
  assert.match(inst, /INSTRUMENTS<\/h4><p class="geraete-hinweis">[^<]*<\/p><ul class="geraete-liste"><li data-geraet-i="0"[^>]*>.*?RB-338.*?<li data-geraet-i="1"[^>]*>.*?Surge.*?<li class="geraete-gruppe" data-gruppe="analog"[^>]*><h5>Analog<\/h5><span class="geraete-zahl">2<\/span><\/li>/s);
  const ohne = inst.slice(inst.indexOf('<h5>Other</h5>'));
  assert.ok(['eigen', 'rolle-nur', 'unbekannt'].every((n) => ohne.includes(`>${n}<`)), 'nothing dropped');
  assert.equal(geraeteHtml(KAT), h, 'the default axis is the type');
  const r = geraeteHtml(KAT, 'rolle');
  assert.deepEqual(ueberschriften(r), ['Drums', 'Bass', 'Lead', 'Keys & Plucks', 'Other']);
  assert.match(r, /geraete-neben">· Analog</);
  assert.match(h, /geraete-neben">· Bass</);
});

test('device browser: a hint under INSTRUMENTS says that a double click or a drag adds the instrument as a track; instrument rows carry it as the tooltip', () => {
  const h = geraeteHtml(KAT, 'prinzip');
  assert.match(h, /<h4>INSTRUMENTS<\/h4><p class="geraete-hinweis">Double-click or drag an instrument to add it as a track<\/p>/);
  assert.match(h, /<li data-geraet-i="0" class="geraete-zeile" title="Double-click or drag to add as a track"/);
});

test('device browser: data-geraet-i counts in display order and eintraege() lists the entries in that same order, so a drop finds its entry on both axes', () => {
  for (const achse of ACHSEN) {
    const h = geraeteHtml(KAT, achse);
    const z = zeilen(h);
    const e = eintraege(KAT, achse);
    assert.equal(z.length, e.length, achse);
    assert.deepEqual(z.map((x) => x.i), z.map((_, i) => i), `${achse}: indices run 0..n in the order shown`);
    assert.deepEqual(z.map((x) => x.name), e.map((x) => x.titel), `${achse}: row n is entry n`);
  }
  assert.notDeepEqual(eintraege(KAT, 'prinzip').map((x) => x.titel), eintraege(KAT, 'rolle').map((x) => x.titel), 'the order does follow the axis');
});

test('device browser without graphs or with a catalogue of the old shape: no group heading, as before', () => {
  const h = geraeteHtml({ instrumente: [{ geraet: 'rb338', titel: 'RB-338', ziel: 'spur_neu' }, { geraet: 'surge', titel: 'Surge', ziel: 'spur_neu' }], effekte: [] }, 'prinzip');
  assert.deepEqual(ueberschriften(h), []);
  assert.match(geraeteHtml(null), /Loading/);
});


test('ohneVerborgene: drops entries with verborgen === true except the kept name; pure; tolerant of nothing', () => {
  const l = [{ name: 'a' }, { name: 'b', verborgen: true }, { name: 'c', verborgen: true }, { name: 'd', verborgen: false }];
  assert.deepEqual(ohneVerborgene(l).map((e) => e.name), ['a', 'd']);
  assert.deepEqual(ohneVerborgene(l, 'c').map((e) => e.name), ['a', 'c', 'd'], 'the loaded one stays');
  assert.equal(l.length, 4, 'the argument is not changed');
  assert.deepEqual(ohneVerborgene(undefined), []);
  assert.deepEqual(ohneVerborgene([{ wert: 'x', verborgen: true }, { wert: 'y' }], 'x', (e) => e.wert).map((e) => e.wert), ['x', 'y'], 'name accessor');
});


test('picker sources: a hidden instrument is a row of the sources but the picker does not offer it, except where it is loaded', () => {
  assert.ok(!graphWahlOptionen('erz/5', VG, '').some((o) => o.wert.startsWith('dup-')));
  const o = graphWahlOptionen('erz/5', VG, 'dup-a').find((x) => x.wert === 'dup-a');
  assert.equal(o.gewaehlt, true);
  assert.equal(o.kategorie, 'bass', 'it keeps its group, not "Other"');
  const q = instrumentQuellen('erz/5', VG, 'dup-a', undefined);
  assert.ok(q.eintraege.some((e) => e.name === 'dup-b'), 'the sources carry every row');
  const namen = (a) => a.abschnitte.flatMap((x) => x.eintraege.map((e) => e.name));
  assert.ok(!namen(wahlAbschnitte(q.eintraege, { achse: 'prinzip' })).some((n) => n.startsWith('dup-')), 'hidden ones are not offered');
  assert.deepEqual(namen(wahlAbschnitte(q.eintraege, { achse: 'prinzip', behalte: 'dup-a' })).filter((n) => n.startsWith('dup-')), ['dup-a'], 'the loaded one stays');
  assert.match(instrumentWahlHtml('erz/5', VG, 'dup-a', ''), /gw-name">dup-a</, 'the button shows what is loaded');
});

test('device browser: the catalogue carries verborgen, the browser does not list those rows', () => {
  const k = katalog(VG);
  assert.equal(k.instrumente.find((r) => r.graph === 'dup-a').verborgen, true);
  assert.ok(!('verborgen' in k.instrumente.find((r) => r.graph === 'ms20-bass')));
  const titel = (a) => eintraege(k, a).map((e) => e.titel);
  for (const a of ACHSEN) assert.ok(titel(a).some((t) => t.startsWith('dup-')), `${a}: eintraege() holds every entry, so an index never moves`);
  assert.ok(!geraeteHtml(k, 'prinzip').includes('dup-a'));
  assert.ok(geraeteHtml(k, 'prinzip').includes('ms20-bass'));
  assert.match(geraeteHtml(k, 'prinzip'), /Show all \(\d+\)/);
  assert.ok(geraeteHtml(k, 'prinzip', { zeigeAlle: true }).includes('dup-a'), 'behind Show all');
});

// ---- tiers: Flagship first on both axes, everything else under "Simple" ----
const SG = [
  ...G.filter((g) => g.art === 'instrument'),
  { name: 'synth-greif', art: 'instrument', regler_namen: {}, kategorie: 'lead', prinzip: 'wavetable', stufe: 'flagship', latenz: 0 },
  { name: 'drums-808', art: 'instrument', regler_namen: {}, kategorie: 'drums', prinzip: 'drums', stufe: 'flagship', latenz: 0 },
  { name: 'dup-flag', art: 'instrument', regler_namen: {}, kategorie: 'bass', prinzip: 'analog', stufe: 'flagship', verborgen: true, latenz: 0 },
].map((g) => (g.name === 'drums-909' ? { ...g, stufe: 'flagship' } : g));

test('tiers: stufenGruppen puts Flagship first and names the others Simple; an entry without the field is simple; the host entry never is flagship', () => {
  for (const a of ACHSEN) {
    assert.deepEqual(stufenGruppen(a, [{ name: 'x' }]), gruppenVon(a), 'no flagship entry: the plain groups, no Simple prefix');
    assert.deepEqual(stufenGruppen(a), gruppenVon(a));
    const sg = stufenGruppen(a, SG);
    assert.deepEqual(sg[0], { id: 'flagship', name: 'Flagship' });
    assert.deepEqual(sg.slice(1).map((g) => g.id), gruppenVon(a).map((g) => g.id));
    assert.ok(sg.slice(1).every((g) => g.name.startsWith('Simple \u00b7 ')));
    assert.equal(stufenGruppeVon({ prinzip: 'fm', kategorie: 'bass', stufe: 'flagship' }, a), 'flagship');
    assert.equal(stufenGruppeVon({ prinzip: 'fm', kategorie: 'bass' }, a), gruppeVon({ prinzip: 'fm', kategorie: 'bass' }, a));
    assert.equal(stufenGruppeVon({ prinzip: 'fm', kategorie: 'bass', stufe: 'simple' }, a), gruppeVon({ prinzip: 'fm', kategorie: 'bass' }, a));
    assert.equal(stufenGruppeVon({ host: true, stufe: 'flagship' }, a), 'host');
  }
  assert.equal(gruppenVon('prinzip'), PRINZIPIEN, 'the plain groups stay as they were');
});

test('tiers: sortiere lists the flagship entries first on both axes, the rest in the old order', () => {
  for (const a of ACHSEN) {
    const namen = sortiere(SG, a).map((e) => e.name), n = SG.filter((e) => e.stufe === 'flagship').length;
    assert.ok(namen.slice(0, n).every((x) => SG.find((e) => e.name === x).stufe === 'flagship'), a);
    assert.deepEqual(namen.slice(n), sortiere(SG.filter((e) => e.stufe !== 'flagship'), a).map((e) => e.name), a);
  }
});


test('tiers: the picker puts the group Flagship first with every flagship entry once', () => {
  for (const a of ACHSEN) {
    const r = wahlAbschnitte(SG, { achse: a });
    assert.equal(r.abschnitte[0].id, 'flagship');
    assert.deepEqual(r.abschnitte[0].eintraege.map((x) => x.name).sort(), ['drums-808', 'drums-909', 'synth-greif']);
    const alle = r.abschnitte.flatMap((x) => x.eintraege.map((e) => e.name));
    assert.equal(new Set(alle).size, alle.length, 'every entry once');
    assert.ok(!alle.includes('dup-flag'));
    assert.ok(wahlAbschnitte(SG, { achse: a, behalte: 'dup-flag' }).abschnitte.some((x) => x.eintraege.some((e) => e.name === 'dup-flag')), 'behalte keeps a hidden one');
  }
});

test('tiers: the device browser lists Flagship first, once, with the other axis behind the name', () => {
  const k = katalog(SG);
  assert.equal(k.instrumente.find((r) => r.graph === 'synth-greif').stufe, 'flagship');
  assert.ok(!('stufe' in k.instrumente.find((r) => r.graph === 'ms20-bass')));
  for (const a of ACHSEN) {
    const h = geraeteHtml(k, a), kopf = [...h.matchAll(/<h5>([^<]*)<\/h5>/g)].map((m) => m[1]);
    assert.equal(kopf[0], 'Flagship');
    assert.ok(kopf.slice(1).every((t) => t.startsWith('Simple \u00b7 ')));
    const titel = eintraege(k, a).filter((e) => e.graph).map((e) => e.titel);
    assert.deepEqual([...titel.slice(0, 4)].sort(), ['drums-808', 'drums-909', 'dup-flag', 'synth-greif'], 'the fixed order holds the hidden flagship entry too');
    assert.equal(new Set(titel).size, titel.length);
    assert.ok(!h.includes('dup-flag'), 'but it is not listed');
    assert.equal((h.match(/data-geraet-i/g) ?? []).length, eintraege(k, a).length - 1);
  }
});

// ---- the sections of the one picker: search, Recent, Favourites, groups, Samples, hidden entries (wahlAbschnitte) ----
const E = (name, f = {}) => ({ name, art: 'instrument', kategorie: 'bass', prinzip: 'analog', ...f });
const ABSCH = [
  E('bass-acid', { text: 'Squelchy acid bass.', tags: ['acid', '303'] }), E('lead-acid', { kategorie: 'lead', text: 'Acid lead.' }), E('synth-poly', { stufe: 'flagship', kategorie: 'pad', text: 'Poly synth.' }),
  E('fm-bass', { prinzip: 'fm' }), E('saite', { kategorie: 'keys', prinzip: 'physik' }), E('eigen', { kategorie: undefined, prinzip: undefined }),
  E('smp-perc-3-aa37', { kategorie: 'sampler', prinzip: 'sampler', sample: true, anzeige: 'Perc 3' }), E('smp-kick-1111', { kategorie: 'drums', prinzip: 'sampler', sample: true, anzeige: 'Kick · Wobble Kit' }),
  E('vcsl-grand-piano', { kategorie: 'keys', prinzip: 'sampler', sample: true, anzeige: 'Grand Piano (VCSL)', text: 'Grand piano sampled from CC0 recordings.' }),
  E('tk-perc-3-aa37', { kategorie: 'sampler', prinzip: 'sampler', sample: true, verborgen: true, anzeige: 'Perc 3 (TAKT)' }), E('falter-demo', { verborgen: true, kategorie: 'textur' }),
  { name: 'pruef-impuls', kit: true, text: 'pruef-impuls' }, { name: 'drumkit-a', kit: true, text: 'drumkit-a' }, { name: 'rec', kit: true, text: 'rec' }, { name: 'th-vox', kit: true, text: 'th-vox' },
];
const namen = (r) => r.abschnitte.map((s) => `${s.id}:${s.eintraege.map((e) => e.name).join(',')}`);

test('wahlAbschnitte: order Flagship, the groups of the axis, Samples last; counts; empty sections fall away; Samples is closed at first', async () => {
  const { wahlAbschnitte } = await import('../public/instrument_groups.js');
  const r = wahlAbschnitte(ABSCH, { achse: 'prinzip' });
  assert.deepEqual(r.abschnitte.map((s) => s.id), ['flagship', 'analog', 'fm', 'physik', 'sonst', 'samples']);
  assert.deepEqual(r.abschnitte.map((s) => s.anzahl), [1, 2, 1, 1, 2, 3]);
  const sa = r.abschnitte.find((s) => s.id === 'samples');
  assert.equal(sa.name, 'Samples'); assert.equal(sa.offen, false, 'Samples starts closed');
  assert.ok(r.abschnitte.filter((s) => s.id !== 'samples').every((s) => s.offen), 'the other groups start open');
  assert.deepEqual(sa.eintraege.map((e) => e.name), ['vcsl-grand-piano', 'smp-kick-1111', 'smp-perc-3-aa37'], 'by the shown name, tk is hidden');
  assert.equal(r.abschnitte[0].name, 'Flagship');
  assert.equal(r.abschnitte.at(-1).id, 'samples');
  const rolle = wahlAbschnitte(ABSCH, { achse: 'rolle' });
  assert.equal(rolle.abschnitte.at(-1).id, 'samples', 'last on the other axis too');
  assert.ok(!rolle.abschnitte.some((s) => s.id === 'sampler'), 'no hash names left in the group Sampler');
});

test('behalteOffen: the group of the playing entry (Samples) is open at first; without it, or while it is not listed, the stored choice rules', async () => {
  const { wahlAbschnitte } = await import('../public/instrument_groups.js');
  const samples = (o) => wahlAbschnitte(ABSCH, { achse: 'prinzip', ...o }).abschnitte.find((s) => s.id === 'samples');
  assert.equal(samples({ behalte: 'smp-kick-1111' }).offen, false, 'as before without the option');
  assert.equal(samples({ behalte: 'smp-kick-1111', behalteOffen: true }).offen, true);
  assert.equal(samples({ behalte: 'bass-acid', behalteOffen: true }).offen, false, 'another group holds it');
  assert.equal(samples({ behalteOffen: true }).offen, false, 'no playing entry');
  const r = wahlAbschnitte(ABSCH, { achse: 'prinzip', behalte: 'tk-perc-3-aa37', behalteOffen: true });
  assert.equal(r.abschnitte.find((s) => s.id === 'samples').offen, true, 'a hidden playing sample is listed and its group opens');
});

test('search: every word must hit (any case) in name, anzeige, group names of both axes, flagship, text or tags', async () => {
  const { wahlAbschnitte, passtSuche } = await import('../public/instrument_groups.js');
  const treffer = (suche) => wahlAbschnitte(ABSCH, { achse: 'prinzip', suche }).abschnitte.flatMap((s) => s.eintraege.map((e) => e.name)).sort();
  assert.deepEqual(treffer('acid'), ['bass-acid', 'lead-acid']);
  assert.deepEqual(treffer('ACID bass'), ['bass-acid'], 'words are ANDed');
  assert.deepEqual(treffer('303'), ['bass-acid'], 'tags');
  assert.deepEqual(treffer('perc'), ['smp-perc-3-aa37'], 'the anzeige finds the sample; the hidden tk twin does not show');
  assert.deepEqual(treffer('piano'), ['vcsl-grand-piano'], 'piano is found in the VCSL name');
  assert.deepEqual(treffer('flagship'), ['synth-poly']);
  assert.deepEqual(treffer('physik'), [], 'the id is not a search word');
  assert.ok(treffer('strings').includes('saite'), 'the group name of the type axis');
  assert.ok(treffer('lead').includes('lead-acid'), 'the group name of the role axis');
  assert.deepEqual(treffer('zzzz'), []);
  assert.equal(passtSuche(E('x'), ''), true); assert.equal(passtSuche(E('x'), '   '), true);
  const mitSuche = wahlAbschnitte(ABSCH, { achse: 'prinzip', suche: 'perc' });
  assert.ok(mitSuche.abschnitte.every((s) => s.offen), 'with a search every group with a hit is open, Samples too');
});

test('Recent: at most 8, no duplicates, newest first, unknown and hidden names fall away; none while searching', async () => {
  const { wahlAbschnitte } = await import('../public/instrument_groups.js');
  const viele = Array.from({ length: 12 }, (_, i) => E(`i-${i}`));
  const zu = viele.map((e) => e.name);
  const r = wahlAbschnitte(viele, { achse: 'prinzip', zuletzt: ['i-3', 'i-3', 'weg', ...zu] });
  assert.deepEqual(r.abschnitte[0].eintraege.map((e) => e.name), ['i-3', 'i-0', 'i-1', 'i-2', 'i-4', 'i-5', 'i-6', 'i-7'].slice(0, 8));
  assert.equal(r.abschnitte[0].id, 'zuletzt'); assert.equal(r.abschnitte[0].name, 'Recent');
  assert.equal(wahlAbschnitte(ABSCH, { achse: 'prinzip', zuletzt: ['falter-demo', 'saite'] }).abschnitte[0].eintraege.map((e) => e.name).join(), 'saite', 'a hidden one is not recent');
  assert.ok(!wahlAbschnitte(ABSCH, { achse: 'prinzip', zuletzt: ['saite'], suche: 'saite' }).abschnitte.some((s) => s.id === 'zuletzt'));
});

test('Favourites: a set or a list gives one section after Recent; empty gives none', async () => {
  const { wahlAbschnitte } = await import('../public/instrument_groups.js');
  const r = wahlAbschnitte(ABSCH, { achse: 'prinzip', zuletzt: ['saite'], favoriten: new Set(['fm-bass', 'smp-perc-3-aa37', 'nirgends']) });
  assert.deepEqual(r.abschnitte.slice(0, 2).map((s) => s.id), ['zuletzt', 'favoriten']);
  assert.deepEqual(r.abschnitte[1].eintraege.map((e) => e.name).sort(), ['fm-bass', 'smp-perc-3-aa37']);
  assert.equal(r.abschnitte[1].name, 'Favourites');
  assert.ok(!wahlAbschnitte(ABSCH, { achse: 'prinzip', favoriten: [] }).abschnitte.some((s) => s.id === 'favoriten'));
  assert.deepEqual(wahlAbschnitte(ABSCH, { achse: 'prinzip', favoriten: ['fm-bass'] }).abschnitte[0].eintraege.map((e) => e.name), ['fm-bass']);
});

test('hidden entries: tk, falter-demo and test kits stay out unless zeigeAlle or behalte; the number behind "Show all" counts them', async () => {
  const { wahlAbschnitte } = await import('../public/instrument_groups.js');
  const alleNamen = (r) => r.abschnitte.filter((s) => !['zuletzt', 'favoriten'].includes(s.id)).flatMap((s) => s.eintraege.map((e) => e.name));
  const r = wahlAbschnitte(ABSCH, { achse: 'prinzip' });
  assert.ok(!alleNamen(r).some((n) => ['tk-perc-3-aa37', 'falter-demo', 'pruef-impuls', 'rec', 'th-vox'].includes(n)));
  assert.ok(alleNamen(r).includes('drumkit-a'), 'a real kit stays');
  assert.equal(r.ausgeblendet, 5);
  const alle = wahlAbschnitte(ABSCH, { achse: 'prinzip', zeigeAlle: true });
  assert.ok(['tk-perc-3-aa37', 'falter-demo', 'pruef-impuls'].every((n) => alleNamen(alle).includes(n)));
  assert.equal(alle.ausgeblendet, 5, 'the count does not change with the switch');
  assert.ok(alleNamen(wahlAbschnitte(ABSCH, { achse: 'prinzip', behalte: 'tk-perc-3-aa37' })).includes('tk-perc-3-aa37'), 'the playing graph stays');
  assert.equal(wahlAbschnitte(ABSCH, { achse: 'prinzip', behalte: 'tk-perc-3-aa37' }).ausgeblendet, 4);
  assert.equal(wahlAbschnitte(ABSCH, { achse: 'prinzip', suche: 'perc' }).ausgeblendet, 1, 'only matching hidden entries count');
});

test('no entry is lost: the entries of the groups plus the hidden ones are the input, on both axes, with and without flagship or samples', async () => {
  const { wahlAbschnitte } = await import('../public/instrument_groups.js');
  for (const achse of ['prinzip', 'rolle']) for (const liste of [ABSCH, ABSCH.filter((e) => !e.stufe), ABSCH.filter((e) => !e.sample), [E('a'), E('b', { prinzip: 'zzz', kategorie: 'zzz' })]]) {
    const r = wahlAbschnitte(liste, { achse, zuletzt: ['a'], favoriten: ['b'] });
    const inGruppen = r.abschnitte.filter((s) => !['zuletzt', 'favoriten'].includes(s.id)).reduce((n, s) => n + s.anzahl, 0);
    assert.equal(inGruppen + r.ausgeblendet, liste.length, `${achse} ${liste.length}`);
    assert.equal(new Set(r.abschnitte.filter((s) => !['zuletzt', 'favoriten'].includes(s.id)).flatMap((s) => s.eintraege.map((e) => e.name))).size, inGruppen, 'each entry sits in exactly one group');
  }
});

test('Recent and open groups live in localStorage (djk-instrument-zuletzt, djk-instrument-offen); damaged or blocked storage is harmless', async () => {
  const m = await import('../public/instrument_groups.js');
  speicher.clear();
  assert.deepEqual(m.zuletztLesen(), []);
  for (let i = 0; i < 10; i++) m.merkeZuletzt(`n${i}`);
  m.merkeZuletzt('n5');
  assert.deepEqual(m.zuletztLesen(), ['n5', 'n9', 'n8', 'n7', 'n6', 'n4', 'n3', 'n2'], 'newest first, 8, no duplicates');
  assert.deepEqual(JSON.parse(speicher.get('djk-instrument-zuletzt')), m.zuletztLesen());
  m.merkeZuletzt(''); m.merkeZuletzt(null);
  assert.equal(m.zuletztLesen().length, 8);
  speicher.set('djk-instrument-zuletzt', '{kaputt'); assert.deepEqual(m.zuletztLesen(), []);
  speicher.set('djk-instrument-zuletzt', '[1,"a",null,"a"]'); assert.deepEqual(m.zuletztLesen(), ['a']);
  assert.deepEqual(m.offenLesen('prinzip'), {});
  assert.equal(m.istOffen({}, 'samples'), false); assert.equal(m.istOffen({}, 'analog'), true);
  m.merkeOffen('prinzip', 'samples', true); m.merkeOffen('rolle', 'bass', false);
  assert.deepEqual(m.offenLesen('prinzip'), { samples: true }); assert.deepEqual(m.offenLesen('rolle'), { bass: false });
  assert.deepEqual(JSON.parse(speicher.get('djk-instrument-offen')), { prinzip: { samples: true }, rolle: { bass: false } });
  assert.equal(m.istOffen(m.offenLesen('prinzip'), 'samples'), true);
  speicher.set('djk-instrument-offen', 'kaputt'); assert.deepEqual(m.offenLesen('prinzip'), {});
  const alt = globalThis.localStorage;
  globalThis.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  try {
    m.merkeZuletzt('blockiert'); assert.equal(m.zuletztLesen()[0], 'blockiert', 'holds until the page is reloaded');
    m.merkeOffen('prinzip', 'x', true); assert.equal(m.offenLesen('prinzip').x, true);
  } finally { globalThis.localStorage = alt; }
});

test('istTestKit: pruef-*, *-probe-*, hoerrunde-*, rec, rec-a and th-*; a real kit is none', async () => {
  const { istTestKit } = await import('../public/instrument_groups.js');
  for (const n of ['pruef-impuls', 'pruef-ton', 'sampler-probe-kit', 'hoerrunde-3011', 'rec', 'rec-a', 'th-vox', 'th-a']) assert.equal(istTestKit(n), true, n);
  for (const n of ['drumkit-a', 'recorder', 'rec-b', 'thx', 'probe', 'kit-recht', '', null]) assert.equal(istTestKit(n), false, String(n));
});

// ---- the device browsers: the same search, groups, Samples and hidden entries as the picker ----
const GK = katalog([
  ...G.filter((g) => g.art === 'instrument' && g.name !== 'eigen'),
  { name: 'smp-perc-3-aa37', art: 'instrument', kategorie: 'sampler', prinzip: 'sampler', sample: true, anzeige: 'Perc 3', regler_namen: {} },
  { name: 'vcsl-grand-piano', art: 'instrument', kategorie: 'keys', prinzip: 'sampler', sample: true, anzeige: 'Grand Piano (VCSL)', text: 'Grand piano sampled from CC0 recordings.', regler_namen: {} },
  { name: 'tk-perc-3-aa37', art: 'instrument', kategorie: 'sampler', prinzip: 'sampler', sample: true, verborgen: true, anzeige: 'Perc 3 (TAKT)', regler_namen: {} },
]);
const kopfTexte = (h) => [...h.matchAll(/<li class="geraete-gruppe[^"]*" data-gruppe="([^"]*)"[^>]*><h5>([^<]*)<\/h5><span class="geraete-zahl">(\d+)<\/span>/g)].map((m) => [m[1], text(m[2]), Number(m[3])]);

test('device browser: the Samples group comes last, closed at first, with its count; the rows show the readable name and keep the file name as the tooltip', () => {
  const h = geraeteHtml(GK, 'prinzip');
  const k = kopfTexte(h);
  assert.deepEqual(k.at(-1), ['samples', 'Samples', 2]);
  assert.match(h, /data-gruppe="samples" role="button" tabindex="0" aria-expanded="false"/);
  assert.ok(!h.includes('Perc 3') && !h.includes('Grand Piano'), 'a closed group draws no rows');
  const auf = geraeteHtml(GK, 'prinzip', { offen: { samples: true } });
  assert.match(auf, /geraete-name">Perc 3</);
  assert.match(auf, /title="smp-perc-3-aa37 · Double-click or drag to add as a track"/);
  assert.ok(!auf.includes('smp-perc-3-aa37</span>') && !auf.includes('graph</span>'), 'no file name and no graph label as the row text');
  assert.ok(!auf.includes('Perc 3 (TAKT)'), 'the TAKT twin is hidden');
});

test('device browser: a search finds a sample by its readable name, opens every group with a hit and ignores the folded state', () => {
  const h = geraeteHtml(GK, 'prinzip', { suche: 'piano' });
  assert.deepEqual(kopfTexte(h).map((x) => x[0]), ['samples']);
  assert.match(h, /geraete-name">Grand Piano \(VCSL\)</);
  assert.match(geraeteHtml(GK, 'prinzip', { suche: 'zzzz' }), /No instrument matches/);
  assert.ok(!geraeteHtml(GK, 'prinzip', { suche: 'ms20' }).includes('RB-338'), 'the fixed rows are searched too');
  assert.ok(!/Recent|Favourites/.test(geraeteHtml(GK, 'prinzip', { suche: 'ms20', zuletzt: ['ms20-bass'] })), 'no Recent or Favourites while searching');
});

test('device browser: Recent and Favourites come first; a folded group draws no rows; Show all adds the hidden ones', () => {
  const opt = { zuletzt: ['fm-bass'], favoriten: new Set(['bk:ms20-bass']), stern: true };
  const h = geraeteHtml(GK, 'prinzip', opt);
  assert.deepEqual(kopfTexte(h).slice(0, 2).map((x) => x[0]), ['zuletzt', 'favoriten']);
  assert.match(h, /data-gruppe="favoriten"[^>]*><h5>Favourites<\/h5><span class="geraete-zahl">1<\/span>[\s\S]*?data-stern="bk:ms20-bass"[^>]*>\u2605/);
  const zu = geraeteHtml(GK, 'prinzip', { ...opt, offen: { analog: false } });
  assert.match(zu, /data-gruppe="analog" role="button" tabindex="0" aria-expanded="false"><h5>Analog<\/h5><span class="geraete-zahl">2<\/span>/);
  assert.ok(!zu.split('data-gruppe="fm"')[0].split('data-gruppe="analog"')[1].includes('data-geraet-i'), 'no row under the folded head');
  assert.match(h, /Show all \(1\)/);
  const alle = geraeteHtml(GK, 'prinzip', { ...opt, zeigeAlle: true, offen: { samples: true } });
  assert.match(alle, /Perc 3 \(TAKT\)/);
  assert.match(alle, /Hide extras/);
  // a collection filter shows no Recent or Favourites of its own
  assert.ok(!/data-gruppe="(zuletzt|favoriten)"/.test(geraeteHtml(GK, 'prinzip', { ...opt, zeigen: (e) => geraetKey(e) === 'bk:fm-bass' })));
});

test('device browser: data-geraet-i is the index into the one fixed order whatever is searched or folded; a star row is the same entry as in its group', () => {
  const alle = eintraege(GK, 'prinzip');
  for (const opt of [{}, { suche: 'perc' }, { offen: { samples: true, analog: false } }, { zeigeAlle: true }, { zuletzt: ['fm-bass'], favoriten: new Set(['bk:fm-bass']) }]) {
    for (const z of zeilen(geraeteHtml(GK, 'prinzip', opt))) assert.equal(alle[z.i].titel === z.name || anzeigeVon(alle[z.i]) === z.name, true, `${JSON.stringify(opt)}: row ${z.i}`);
  }
  const doppelt = zeilen(geraeteHtml(GK, 'prinzip', { favoriten: new Set(['bk:fm-bass']) })).filter((z) => z.name === 'fm-bass');
  assert.equal(doppelt.length, 2);
  assert.equal(doppelt[0].i, doppelt[1].i);
});
