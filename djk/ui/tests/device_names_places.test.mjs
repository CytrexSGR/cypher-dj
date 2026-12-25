// The places a person reads a device name that are not chips or pickers: the preset drawer and its search, return cards, the history list,
// the listening bench, the graph view, and the texts the server writes. The name is the title of GET /graphen, never the file name.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { installiere } from './helpers/pages_mock.mjs';
import { stockFolder } from './support/stock_graphs.mjs';
import { bankAufbau } from './support/hoerbank_attrappen.mjs';
import { listeGraphen, graphTitel } from '../graphs.ts';
import { learnNames, shortTitle } from '../public/device_names.js';
import { panelHtml, filtere } from '../public/presets.js';
import { fxInhaltText } from '../public/effects.js';
import { karteHtml } from '../public/browser/hoerbank_logic.js';
import { PresetSpeicher } from '../presets/store.ts';
import { bauen, frage } from '../presets/register.ts';
import { graphAlsInsert, graphPlatzSetzen } from '../areas/live/graph_fx.ts';
import { studioPult } from '../graph_studio.ts';
import { schreibeGeraet } from '../project/sound_graphs.ts';
import { musterZiele } from '../project/pattern_targets.ts';
import { bkReglerVon } from '../areas/proj/bk_controls.ts';
import { vergleicheVersionen } from '../project/versionen_comparison.ts';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { vorlageVon } from '../project/werkbank.ts';
import { stromHinweise } from '../areas/live/strudel_hints.ts';
import { ladeAblehnungText } from '../areas/proj/core_laedt_nicht.ts';
import { probenSatz } from '../project/bk_files.ts';
import { inhaltZeilen } from '../public/snap/snap_model.js';

const dir = stockFolder('device-places-');
process.env.CYPHERDJ_BK_ORDNER = dir;   // the graph folder every title is read from: the shipped stock
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const stock = () => listeGraphen(dir, { ordner: path.join(dir, 'no-sampler-store') }).graphen;
learnNames(stock());

const ui = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const shownTitle = (graph) => shortTitle(graphTitel(graph));

const entry = (slug, extra) => ({ herkunft: 'werk', geraet: 'baukasten', slug, name: slug.toUpperCase(), tags: [], beschreibung: null, ...extra });
const state = (liste) => ({ liste, geraete: [{ id: 'baukasten', titel: 'Cypher Modular', typ: 'instrument', parameter: [] }, { id: 'eq', titel: 'Cypher EQ', typ: 'effekt', parameter: [] }],
  filter: { q: '', tag: '', geraet: '', herkunft: '' } });

test('preset drawer: a tag that names the graph of a preset shows its title, the file name stays in the tooltip and as filter value', () => {
  const h = panelHtml(state([entry('a', { graph: 'dub-siren', tags: ['dub-siren', 'dub'] }), entry('r', { graph: 'space-raum', tags: ['fx-space'] })]));
  assert.match(h, /data-preset-tag="dub-siren"[^>]*title="Dub Siren \(dub-siren\)"[^>]*>Dub Siren<\/button>/, 'the tag bar');
  assert.match(h, /<i class="chip-fest chip-klein" title="Dub Siren \(dub-siren\)">Dub Siren<\/i>/, 'the row');
  assert.match(h, /<i class="chip-fest chip-klein" title="Cypher Space \(fx-space\)">Space<\/i>/, 'a tag naming the parent graph, short title');
  assert.ok(!/>dub-siren</.test(h) && !/>fx-space</.test(h));
  assert.match(h, /<i class="chip-fest chip-klein">dub<\/i>/, 'a word stays a word');
});

test('preset drawer: the word "lead" on another device is a word, not the graph of that name', () => {
  const h = panelHtml(state([entry('p', { geraet: 'eq', tags: ['lead'] }), entry('q', { graph: 'lead', tags: ['lead'] })]));
  assert.match(h, /data-preset-tag="lead"[^>]*>lead<\/button>/, 'the bar holds both, so it says the word');
  assert.match(h, /<i class="chip-fest chip-klein">lead<\/i>/);
});

test('preset search: the title of a graph finds every factory preset of that graph, on the page, on the server and in the register', (t) => {
  const nutzer = fs.mkdtempSync(path.join(dir, 'nutzer-'));
  const speicher = new PresetSpeicher({ nutzer });
  t.after(() => fs.rmSync(nutzer, { recursive: true, force: true }));
  const all = speicher.liste({ herkunft: 'werk' });
  const register = bauen(speicher, ['werk']).register;
  const graphs = [...new Set(all.map((e) => e.graph).filter(Boolean))];
  assert.ok(graphs.length > 100, `${graphs.length} graphs have factory presets`);
  const missing = [];
  for (const g of graphs) {
    const title = graphTitel(g), want = all.filter((e) => e.graph === g).map((e) => e.slug);
    const found = {
      page: filtere(all, { q: title }), server: speicher.liste({ herkunft: 'werk', q: title }),
      register: frage(register, { text: title, grenze: 500 }, speicher.vok).treffer,
    };
    for (const [where, list] of Object.entries(found)) {
      const have = new Set(list.map((e) => e.slug)), lost = want.filter((s) => !have.has(s));
      // the register knows the graph of a preset only through its tags; six room presets carry the tag of their parent graph
      if (lost.length && !(where === 'register' && /^space-/.test(g))) missing.push(`${where}: "${title}" misses ${lost.length} of ${want.length}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('preset search: a preset of a graph without a tag of it is found by the title, and still by the file name tag', () => {
  const list = [entry('mine', { graph: 'bass-wobble', tags: ['low'] }), entry('other', { geraet: 'eq', tags: ['bass-wobble'] })];
  assert.deepEqual(filtere(list, { q: 'saw wobble' }).map((e) => e.slug), ['mine']);
  assert.deepEqual(filtere(list, { q: 'bass-wobble' }).map((e) => e.slug), ['other'], 'a tag is searched as it is written');
});

test('return card: the effect graph shows by its title, the file name in the tooltip', async () => {
  installiere();
  const { fxKarte } = await import('../public/dock/karten.js');
  const { DOCK_TEXT } = await import('../public/dock/dock.js');
  const r = { id: 'r1', nr: 1, name: 'Echo', farbe: '#e0a33e', fader_db: 0, mute: false, hall: { an: false }, inserts: [{ id: 'i1', art: 'bk', graph: 'fx-filter-motion', slot: 1, an: true, werte: {} }] };
  const projekt = { returns: [r], spuren: [], gruppen: [] };
  const host = { ansicht: 'production', schalter: { mischer: true }, projekt: () => projekt, kurz: () => 'R1', kopfBeat: () => null, beimBild: () => {}, adapterCtx: { st: { projekt } } };
  const werk = { host, T: DOCK_TEXT, frisch: [], modell: null, gen: 0, returnVon: () => r, sendeVon: () => [], strangVon: () => r, quelle: { panelVon: () => new Promise(() => {}) } };   // the knobs are not this test
  const label = fxKarte(werk, r, 0).querySelector('.w-karte-geraet');
  assert.equal(label.textContent, 'Filter Motion');
  assert.equal(label.title, 'Filter Motion (fx-filter-motion)');
});

const liveProject = () => ({ live: true, rev: 1, plaetze: [{ typ: 'strudel', gruppe: 'g1' }], gruppen: [{ id: 'g1', strudel: {} }], spuren: [{ id: 's1', art: 'strom', strom: 10, inserts: [], ausgang: { art: 'gruppe', id: 'g1' } }] });
function surface(projekt, extra = {}) {
  const labels = [];
  return { labels, proj: { zugang: { offen: () => ({ projekt }) }, sitzung: { aendern: async (a) => { labels.push(a.label); return { code: 200, j: {} }; } } },
    bkInsertVonStrom: () => null, sorgeFuerStromSpur: async () => {}, bereichKontext: () => ({}), stand: { graphen_geladen: {} }, ...extra };
}

test('history: a graph step of a stream is written in English with the title', async () => {
  const s = surface(liveProject());
  await graphAlsInsert.call(s, 10, 'erz/10', 'fx-mangler', 'andreas');
  await graphAlsInsert.call(surface(liveProject(), { labels: s.labels, proj: s.proj, bkInsertVonStrom: () => ({ id: 'i1', graph: 'fx-mangler', pos: 0, spur_id: 's1' }) }), 10, 'erz/10', '', 'andreas');
  assert.deepEqual(s.labels, ['Stream 10 effect Mangler', 'Stream 10 effect off']);
});

test('history: a graph step of a slot (insert, instrument track) carries the title', async () => {
  const project = { rev: 1, spuren: [{ id: 's1', nr: 2, art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} }, inserts: [{ id: 'i1', art: 'bk', slot: 1, an: true, graph: 'fx-echo' }] }], gruppen: [], returns: [] };
  const slots = [{ id: 'ins/bk/1', arten: ['effekt'] }, { id: 'spur/2/bk', arten: ['instrument'] }];
  const s = surface(project, { graphPlaetze: () => slots, stand: { graphen_geladen: {} } });
  for (const [id, name] of [['ins/bk/1', 'fx-tape-dub'], ['ins/bk/1', null], ['spur/2/bk', 'bass-wobble']]) await graphPlatzSetzen.call(s, { id, name }, 'andreas');
  assert.deepEqual(s.labels, ['ins/bk/1 effect Tape Dub', 'ins/bk/1 effect off', 'spur/2/bk instrument Saw Wobble Bass']);
});

test('listening bench: queue chips and card name the preset and its device by their names, not by slug or device id', async (t) => {
  const x = bankAufbau(t);
  x.speicher.speichere({ name: 'Night Acid', geraet: 'baukasten', graph: 'synth-mono', werte: { knob1: 0.5 },
    beschreibung: { art: 'bass', unterart: 'sub', charakter: ['deep'], genre: ['techno'], einsatz: ['drop'], energie: 3, text: 'A night bass for the bench.' } });
  const s = await x.bank.start({ ids: ['nutzer:baukasten/night-acid', x.ids[0]] });
  assert.equal(s.aktuell.titel, 'Mono Synth');
  assert.deepEqual(s.warteschlange.map((e) => [e.name, e.titel]), [['Night Acid', 'Mono Synth'], ['Alpha', 'RB-338']]);
  const h = karteHtml(s);
  assert.match(h, /<b>1<\/b> Mono Synth · Night Acid/);
  assert.match(h, /<span title="synth-mono">Mono Synth<\/span> · bass \/ sub/);
  assert.ok(!/>[^<]*baukasten/.test(h) && !/>[^<]*night-acid/.test(h));
});

test('listening bench: a skipped preset is listed under its name', () => {
  const h = karteHtml({ ok: true, aktiv: true, index: 0, anzahl: 0, bewertet: 0, aktuell: null, uebersprungen: [{ id: 'werk:baukasten/fx-eq4-low-cut-clean', grund: 'vorhoeren_stumm', name: 'Low Cut Clean' }] });
  assert.match(h, /<b>Low Cut Clean<\/b>/);
});

test('the two shipped sync leads: the one a picker offers is "Sync Lead", the hidden older one is told apart', () => {
  const by = new Map(stock().map((g) => [g.name, g]));
  assert.equal(by.get('lead').verborgen, true);
  assert.equal(by.get('lead-sync').titel, 'Sync Lead');
  assert.equal(by.get('lead').titel, 'Classic Sync Lead');
});

test('the template texts name its instruments by their titles', () => {
  const { text } = vorlageVon('techno-130-start');
  for (const graph of ['drums-909', 'bass-banddrive']) assert.ok(text.includes(graphTitel(graph)), `${graphTitel(graph)} in "${text}"`);
  for (const file of ['hand_jam.ts', 'hand_proj.ts']) {
    const source = fs.readFileSync(path.join(ui, '..', 'hand', file), 'utf8');
    assert.ok(source.includes(`Drums 909 and ${graphTitel('bass-banddrive')}`), file);
  }
});

test('the machine is called "machine" on the effect card and in the graph view', () => {
  const lage = { plaetze: [{ typ: 'maschine', gruppe: 'g1' }, { typ: 'seq', gruppe: 'g2' }] };
  assert.equal(fxInhaltText('deck/1', lage), 'machine · g1');
  const project = { live: true, plaetze: [{ typ: 'maschine', gruppe: 'g1' }], gruppen: [{ id: 'g1', name: 'MACHINE A' }], spuren: [], returns: [] };
  const box = studioPult(project, {}).knoten[0];
  assert.equal(box.name, 'machine MACHINE A');
  assert.equal(box.info.typ, 'maschine', 'the stored type stays');
});

test('a device picked in a sound round is titled after its base graph, not by its file name; older panels as well', () => {
  const graph = JSON.parse(fs.readFileSync(path.join(dir, 'synth-mono.json'), 'utf8'));
  const name = schreibeGeraet(graph, 'synth-mono', dir);
  const hex = name.slice(-6), want = `Mono Synth · ${hex}`;
  const panel = path.join(dir, 'panels', `${name}.json`);
  assert.equal(JSON.parse(fs.readFileSync(panel, 'utf8')).title, want);
  assert.equal(stock().find((g) => g.name === name).titel, want);
  fs.writeFileSync(panel, JSON.stringify({ ...JSON.parse(fs.readFileSync(panel, 'utf8')), title: name }));   // as it was written before
  assert.equal(stock().find((g) => g.name === name).titel, want);
  fs.rmSync(panel); fs.rmSync(path.join(dir, `${name}.json`));
});

const bkTrack = (graph) => ({ id: 's1', nr: 1, art: 'instrument', geraet: { art: 'intern', name: 'bk', graph, parameter: {} } });

test('pattern refusals name the instrument by its title', () => {
  const at = (field, graph) => musterZiele(null, bkTrack(graph), bkReglerVon)(field);
  const filter = at('cutoff', 'drums-909'), knob = at('k99', 'drums-909');
  for (const r of [filter, knob]) {
    assert.ok(r.text.includes('Drums 909'), r.text);
    assert.ok(!r.text.includes('drums-909'), r.text);
  }
});

test('a command refusal about a graph names it by its title', () => {
  const project = fuehreListeAus(neuesProjekt('P'), [{ befehl: 'spur_neu', art: 'instrument', name: 'I', geraet: { art: 'intern', name: 'bk', graph: 'synth-mono' } }]).projekt;
  const change = [{ befehl: 'spur_aendern', spur_id: project.spuren[0].id, geraet: { art: 'intern', name: 'bk', graph: 'fx-tape-dub' } }];
  assert.throws(() => fuehreListeAus(project, change, { graphArt: () => 'effekt', bkRegler: bkReglerVon }), /geraet\.graph: Tape Dub is an effect graph/);
  assert.throws(() => fuehreListeAus(project, change, { graphArt: () => 'instrument', graphDatei: () => ['room.wav'], bkRegler: bkReglerVon }), /geraet\.graph: Tape Dub needs the sample file room\.wav/);
});

test('messages about a stream, a load the core refused, a missing sample and a stored snapshot name the graph by its title', () => {
  const facts = { ereignisse: 4, mit_ton: 0, klaenge: [] };
  assert.match(stromHinweise(5, facts, { instrument: 'synth-mono', effekt: null, noten: 'midi' })[0], /^stream 5 carries the instrument graph Mono Synth:/);
  assert.match(stromHinweise(10, facts, { instrument: null, effekt: 'fx-tape-dub', noten: 'midi' })[0], /^stream 10 carries the effect graph Tape Dub /);
  assert.match(ladeAblehnungText({ nr: 1, status: 6, grund: 'format', ursachen: [{ spur_id: 's1', spur: 'I1', graph: 'synth-mono', datei: 'a.f32' }] }), /plays graph Mono Synth whose/);
  assert.match(probenSatz([{ graph: 'synth-mono', datei: 'a.f32' }], dir), /a\.f32 \(graph Mono Synth\)/);
  const rows = inhaltZeilen('szene', { szene: { graphen: { 'deck/1': 'fx-tape-dub' }, muster: {}, geschrieben: '2026-12-24T10:00:00Z' } }).zeilen;
  assert.equal(rows.find((r) => r.art === 'graph').text, 'deck/1: graph Tape Dub');
});

test('the version comparison names instruments by their titles; an unknown or own graph keeps bk:<name>', () => {
  const one = (graph) => fuehreListeAus(neuesProjekt('P'), [{ befehl: 'spur_neu', art: 'instrument', name: 'I', geraet: { art: 'intern', name: 'bk', graph } }]).projekt;
  const a = one('synth-mono'), b = structuredClone(a), c = structuredClone(a);
  b.spuren[0].geraet.graph = 'bass-wobble'; c.spuren[0].geraet.graph = 'my-own';
  assert.deepEqual(vergleicheVersionen(a, b, graphTitel).geaendert[0].geraet, { alt: 'Mono Synth', neu: 'Saw Wobble Bass' });
  assert.deepEqual(vergleicheVersionen(a, c, graphTitel).geaendert[0].geraet, { alt: 'Mono Synth', neu: 'bk:my-own' });
});
