// Wave 25 lane UEBERBLICK: the hand tool `ueberblick` (what the studio holds right now, in one read-only call), against a stub page server over stdio.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

// A full studio: eight streams (1 drum kit, 2 and 3 Surge, 5 6 7 9 10 Baukasten, 10 on an effect graph), the four places, a machine, a loop deck.
const strom = (n, extra = {}) => ({ strom: n, autonom: true, von: 'cypher', bezeichnung: '', text_kurz: 's("bd*4")', ...extra });
const volleLage = () => ({
  uhr: { beat: 12, takt: 4, schlag: 1, bpm: 124 }, ki: { gestoppt: false },
  plaetze: [{ typ: 'maschine', gruppe: 'g1' }, { typ: 'seq', gruppe: 'g2' }, { typ: 'strudel', gruppe: 'g3' }, { typ: 'loops', gruppe: 'g4' }],
  container: [{ art: 'modul' }, { art: 'modul' }, { art: 'modul' }, { art: 'modul' }],
  regler: { 'erz/1/fader': -6, 'erz/2/fader': -70, 'erz/3/trim': -9, 'deck/1/fader': 0, 'pad/1/trim': 8, 'color/art': 2, 'pad/2/color/art': 4, 'erz/3/color/art': -1, 'erz/5/send/3': -12 },
  studio: { stroeme: [strom(1, { bezeichnung: 'drums' }), strom(2), strom(3, { autonom: false, von: 'andreas' }), strom(5), strom(6), strom(7), strom(9), strom(10)], klang: { bass: 'Basses/Sub Pulse', melodie: 'Keys/Organ' } },
});
// the targets the real generators announce: kit for 1, INSTR=1 midi targets for 2 and 3 (djk-start), STROM_MIDI_ZIEL for the Baukasten streams (contract/streams.ts)
const zielVon = { 1: 'kit:battery', 2: 'midi:1:1', 3: 'midi:2:1', 5: 'midi:3:1', 6: 'midi:3:2', 7: 'midi:3:3', 9: 'midi:4:1', 10: 'midi:4:2' };
const pegelVoll = () => ({ sek: 3, kanaele: { 'strom/1': { n: 9, max_db: -8, median_db: -12 }, 'strom/2': { n: 9, max_db: -200, median_db: null }, 'strom/3': { n: 9, max_db: -14, median_db: -20 }, 'strom/5': { n: 9, max_db: -30, median_db: -33 }, 'strom/6': { n: 9, max_db: 1.5, median_db: -3 }, 'deck/1': { n: 9, max_db: -10, median_db: -14 }, 'pad/1': { n: 9, max_db: -200, median_db: null } } });
const klangText = 'surge\tBasses/Sub Pulse\nsurge\tKeys/Organ\nfactory\tLeads/Saw\nuser\tmine/x\n';
const antwortenVoll = (m, u, k) => {
  if (u === '/lage') return [200, volleLage()];
  if (u.startsWith('/strudel?strom=')) { const n = Number(u.split('=')[1]); return [200, { autonom: true, ziel: zielVon[n] ?? null }]; }
  if (u === '/graphen') return [200, { graphen: [{ name: 'synth-mono', art: 'instrument' }, { name: 'drums-909', art: 'instrument' }, { name: 'juno-pad-dyn', art: 'instrument' }, { name: 'fx-federhall', art: 'effekt' }, { name: 'fx-delay-sync', art: 'effekt' }],
    geladen: { 'erz/5': 'synth-mono', 'erz/6': 'drums-909', 'erz/9': 'juno-pad-dyn', 'erz/10': 'fx-federhall' } }];
  if (u === '/graph/plaetze') return [200, { plaetze: [{ id: 'strom/5', graph: 'synth-mono' }, { id: 'strom/10', graph: 'fx-federhall' }, { id: 'fx/3', graph: null }, { id: 'fx/4', graph: null }, { id: 'master', graph: null }] }];
  if (u === '/proj/routing') return [200, { slug: 'live', straenge: [] }];
  if (u === '/maschine/stand') return [200, { 1: { typ: 'rb338', spuren: [] }, 2: null, 3: null, 4: null }];
  if (u === '/loopdeck/stand') return [200, { player: { place: 9, tracks: [[{}, {}, null], [{}, null, null]].map((zellen, i) => ({ track: i + 1, zellen })) }, beat: 12, bpm: 124 }];
  if (u === '/mitschnitt/stand') return [200, { laeuft: false }];
  if (u.startsWith('/pegel')) return [200, pegelVoll()];
  if (u === '/kits') return [200, { kits: [{ name: 'battery' }, { name: 'tr808' }] }];
  if (u === '/loops') return [200, [{ name: 'a', beats: 8, still: false }, { name: 'b', beats: 4, still: true }]];
  if (u === '/bestand') return [200, [{ material_id: 'x' }, { material_id: 'y' }, { material_id: 'z' }]];
  if (u === '/presets/suche') return [200, { gesamt: 4321, treffer: [] }];
  if (u === '/klang') return [200, { ok: true, text: klangText }];
  return null;
};

async function aufbau(t, antworten) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      const koerper = b ? JSON.parse(b) : null;
      gesehen.push({ methode: q.method, pfad: q.url, koerper, aktion: q.headers['x-djk-aktion'], werkzeug: q.headers['x-djk-werkzeug'] });
      const [code, j] = antworten(q.method, q.url, koerper) ?? [404, { fehler: 'unbekannt' }];
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const rufe = async (c, name, args) => { const r = await c.callTool({ name, arguments: args ?? {} }); return { fehler: r.isError === true, text: r.content[0].text, j: JSON.parse(r.content[0].text) }; };

test('U1 ueberblick: a full studio reads as eight streams with kind, owner and sound, four places, machines, loop decks and the library', async (t) => {
  const { c, gesehen } = await aufbau(t, antwortenVoll);
  const r = await rufe(c, 'ueberblick');
  assert.equal(r.fehler, false, r.text);
  const j = r.j;
  assert.deepEqual(j.uhr, { bpm: 124, takt: 4, taktart: [4, 4] });
  assert.deepEqual(j.ki, { gestoppt: false });
  assert.equal(j.projekt, 'live');
  assert.deepEqual(j.stroeme.ids, [1, 2, 3, 5, 6, 7, 9, 10]);
  assert.match(j.stroeme.hinweis, /no ninth/);
  const s = (n) => j.stroeme.liste.find((x) => x.strom === n);
  assert.deepEqual([s(1).art, s(1).name], ['kit', 'battery']);
  assert.equal(s(1).bezeichnung, 'drums');
  assert.deepEqual([s(2).art, s(2).klang], ['surge', 'Basses/Sub Pulse']);
  assert.deepEqual([s(3).art, s(3).klang], ['surge', 'Keys/Organ']);
  assert.deepEqual([s(5).art, s(5).graph], ['baukasten', 'synth-mono']);
  assert.deepEqual([s(7).art, s(7).spielt_mit, s(7).graph], ['keins', null, undefined], 'a Baukasten stream on midi:3:3 without a loaded graph carries no instrument');
  assert.equal(s(7).ziel, 'midi:3:3');
  assert.deepEqual([s(6).art, s(6).graph], ['baukasten', 'drums-909'], 'the graph in erz/6 wins over the midi:3:2 target');
  assert.equal(s(5).ziel, 'midi:3:1');
  assert.equal(s(5).kanal, 'erz/5');
  assert.equal(s(1).spielt_mit, 's()');
  assert.equal(s(5).spielt_mit, 'note()');
  assert.equal(s(10).spielt_mit, null);
  assert.equal(s(10).graph_art, 'effekt', 'a stream on an effect graph says so: an instrument pattern stays silent there');
  assert.equal(s(5).graph_art, undefined, 'graph_art is only there when it says something');
  assert.equal(s(3).autonom, false, 'AUTO off: the human holds the stream');
  assert.equal(s(3).von, 'andreas');
  assert.equal(s(1).signal_vor_fader, true);
  assert.equal(s(2).signal_vor_fader, false, 'a channel at -200 dB is silent');
  assert.equal(s(9).signal_vor_fader, false, 'a stream missing from pegel is silent');
  assert.equal(s(1).hoerbar, undefined, 'the pegel of a stream is before the fader: it is not called hoerbar');
  assert.equal(s(1).fader_db, -6);
  assert.equal(s(3).trim_db, -9);
  assert.equal(s(5).trim_db, undefined, 'a trim of 0 is not worth a field');
  assert.deepEqual(j.plaetze, [{ platz: 'A', streifen: 'deck/1', typ: 'maschine', inhalt: 'rb338', fader_db: 0, signal: true }, { platz: 'B', streifen: 'deck/2', typ: 'seq', signal: false }, { platz: 'C', streifen: 'pad/1', typ: 'strudel', trim_db: 8, signal: false }, { platz: 'D', streifen: 'pad/2', typ: 'loops', signal: false }]);
  assert.deepEqual(j.maschinen, [{ platz: 'A', typ: 'rb338', signal: true }]);
  assert.deepEqual([j.loopplayer.platz, j.loopplayer.tracks, j.loopplayer.zellen, j.loopplayer.von], ['L', 2, 3, 6]);
  assert.deepEqual(j.graphen, { belegt: { 'strom/5': 'synth-mono', 'strom/10': 'fx-federhall' }, frei: 3, werkzeug: 'graph_plaetze' });
  assert.deepEqual(j.effekte.farb_effekt, { art: 2, name: 'DUB ECHO', alle: ['FILTER', 'SPACE', 'DUB ECHO', 'SWEEP', 'NOISE', 'CRUSH'], eigen: { 'pad/2': 'NOISE' } }, 'the chosen Colour FX is read, not a constant; a channel with an own type is listed, one at -1 (follows) is not');
  assert.deepEqual(j.effekte.sendet, { 'strom/5': [3] });
  assert.deepEqual(j.effekte.rueckwege.map((x) => x.id), ['fx/3', 'fx/4']);
  assert.deepEqual(j.vorrat.kits, { n: 2, namen: ['battery', 'tr808'], werkzeug: 'kits' });
  assert.deepEqual(j.vorrat.tracks, { n: 3, werkzeug: 'bestand' });
  assert.deepEqual(j.vorrat.loops, { n: 2, still: 1, werkzeug: 'loops' });
  assert.deepEqual(j.vorrat.graphen, { instrument: 3, effekt: 2, werkzeug: 'graphen' });
  assert.deepEqual(j.vorrat.presets, { n: 4321, werkzeug: 'presets_suchen' });
  assert.equal(j.vorrat.surge_patches.n, 4);
  assert.equal(j.aufnahme, undefined, 'a recording that does not run is not worth a field');
  assert.equal(j.fehlt, undefined);
  for (const w of ['stream 3: AUTO is off', 'stream 6 reads 1.5 dBFS', 'stream 2: fader at -70 dB', 'stream 10 sits on the effect graph fx-federhall', 'place C: trim 8 dB']) assert.ok(j.hinweise.some((h) => h.includes(w)), `hinweise names: ${w}`);
  assert.match(j.weiter, /djk-live.*djk-jam.*djk-production.*djk-craft.*djk-measure.*djk-set.*djk-release/, 'weiter names the skills');
  assert.ok(r.text.length < 6000, `the answer stays small: ${r.text.length} bytes`);
  // read only: GET routes and the two reading POSTs; the sound list goes out with the aktion header the server checks against the body
  const posts = gesehen.filter((g) => g.methode === 'POST');
  assert.deepEqual(posts.map((p) => p.pfad).sort(), ['/klang', '/presets/suche']);
  assert.deepEqual(posts.find((p) => p.pfad === '/klang').koerper, { aktion: 'liste' });
  assert.equal(posts.find((p) => p.pfad === '/klang').aktion, 'liste');
  assert.equal(posts.find((p) => p.pfad === '/presets/suche').aktion, 'liste');
  assert.equal(gesehen.every((g) => g.werkzeug === 'ueberblick'), true);
});

test('U2 ueberblick: without the Baukasten generator the streams 5 6 7 9 10 are named as having none', async (t) => {
  const { c } = await aufbau(t, (m, u, k) => {
    if (u === '/lage') { const l = volleLage(); l.studio.stroeme = l.studio.stroeme.filter((x) => x.strom <= 3); return [200, l]; }
    if (u.startsWith('/strudel?strom=')) { const n = Number(u.split('=')[1]); return [200, { autonom: true, ziel: n <= 3 ? zielVon[n] : null }]; }
    if (u === '/graphen') return [200, { graphen: [], geladen: {} }];
    return antwortenVoll(m, u, k);
  });
  const r = await rufe(c, 'ueberblick');
  assert.equal(r.fehler, false, r.text);
  assert.deepEqual(r.j.stroeme.ohne_erzeuger, [5, 6, 7, 9, 10]);
  assert.equal(r.j.stroeme.liste.find((x) => x.strom === 5).erzeuger, false);
  assert.equal(r.j.stroeme.liste.find((x) => x.strom === 5).art, undefined, 'no heartbeat, no kind to name');
  assert.equal(r.j.stroeme.liste.find((x) => x.strom === 1).erzeuger, undefined);
  assert.equal(r.j.fehlt.filter((f) => f.was.startsWith('stream ')).length, 5, 'each stream without generator is under fehlt');
  assert.match(r.j.fehlt[0].startet, /djk-stroeme/, 'with what starts it');
  assert.deepEqual(r.j.stroeme.ids, [1, 2, 3, 5, 6, 7, 9, 10], 'the capacity stays eight whether the generator runs or not');
});

test('U3 ueberblick: a place list of null (no live project) and no project are answered, not guessed', async (t) => {
  const { c } = await aufbau(t, (m, u, k) => {
    if (u === '/lage') { const l = volleLage(); l.plaetze = null; return [200, l]; }
    if (u === '/proj/routing') return [200, { slug: null }];
    if (u === '/maschine/stand') return [200, { 1: null, 2: null, 3: null, 4: null }];
    if (u === '/loopdeck/stand') return [200, { player: null, decks: { 1: null, 2: null }, beat: null, bpm: null }];
    return antwortenVoll(m, u, k);
  });
  const r = await rufe(c, 'ueberblick');
  assert.equal(r.j.plaetze, undefined);
  assert.equal(r.j.projekt, undefined);
  assert.equal(r.j.maschinen, undefined);
  assert.equal(r.j.loopplayer, undefined);
  assert.match(r.j.plaetze_hinweis, /live project/);
});

test('U4 ueberblick: one route down names itself under nicht_erreichbar and the rest still answers', async (t) => {
  const { c } = await aufbau(t, (m, u, k) => (u === '/graphen' ? [500, { fehler: 'kaputt' }] : u === '/loops' ? [503, { fehler: 'x' }] : antwortenVoll(m, u, k)));
  const r = await rufe(c, 'ueberblick');
  assert.equal(r.fehler, false, r.text);
  assert.deepEqual(r.j.fehlt.map((f) => f.was).sort(), ['route graphen did not answer', 'route loops did not answer']);
  assert.equal(r.j.graphen, undefined);
  assert.equal(r.j.vorrat.loops, undefined);
  assert.equal(r.j.vorrat.tracks.n, 3);
  assert.equal(r.j.stroeme.liste.length, 8);
  assert.equal(r.j.stroeme.liste.find((x) => x.strom === 10).graph_art, undefined, 'without the graph list the art of a graph is not known');
});

test('U5 ueberblick: every route down still answers with the fixed facts and the list of what could not be read', async (t) => {
  const { c } = await aufbau(t, () => [500, { fehler: 'kaputt' }]);
  const r = await rufe(c, 'ueberblick');
  assert.equal(r.fehler, false, r.text);
  assert.deepEqual(r.j.stroeme.ids, [1, 2, 3, 5, 6, 7, 9, 10]);
  assert.equal(r.j.fehlt.some((f) => f.was === 'route lage did not answer'), true);
  assert.equal(r.j.fehlt.length >= 10, true);
  assert.equal(r.j.stroeme.liste, undefined, 'no stream stand without the studio: the fixed ids only');
});

test('U6 ueberblick: a recording that runs is named; the sound list that was cut is a lower bound', async (t) => {
  const { c } = await aufbau(t, (m, u, k) => (u === '/mitschnitt/stand' ? [200, { laeuft: true, sekunden: 41, spitze_db: -3 }]
    : u === '/klang' ? [200, { ok: true, text: klangText, abgeschnitten: true }] : antwortenVoll(m, u, k)));
  const r = await rufe(c, 'ueberblick');
  assert.deepEqual(r.j.aufnahme, { laeuft: true, sekunden: 41 });
  assert.equal(r.j.vorrat.surge_patches.n, 4);
  assert.equal(r.j.vorrat.surge_patches.mindestens, true);
});

test('U7 ueberblick: takes no argument; a field is refused with the name of the right one', async (t) => {
  const { c } = await aufbau(t, antwortenVoll);
  const r = await rufe(c, 'ueberblick', { strom: 1 });
  assert.equal(r.fehler, true);
  assert.equal(r.j.fehler, 'argument_ungueltig');
});

test('U8 instructions: the initialize answer tells a new session to call ueberblick first and names the fixed facts', async (t) => {
  const { c } = await aufbau(t, antwortenVoll);
  const i = c.getInstructions();
  assert.equal(typeof i, 'string', 'the server sends instructions at initialize');
  assert.match(i, /ueberblick/);
  assert.match(i, /first/i);
  assert.match(i, /1, 2, 3, 5, 6, 7, 9, 10/, 'the eight streams');
  assert.match(i, /no ninth/);
  assert.match(i, /A to L/, 'the places');
  assert.match(i, /L is the loop player/, 'the loop player place');
  assert.match(i, /studio/, 'names the studio tool for patterns');
  for (const k of ['djk-live', 'djk-jam', 'djk-production', 'djk-craft', 'djk-measure', 'djk-set', 'djk-release']) assert.match(i, new RegExp(k), `names the skill ${k}`);
  assert.ok(i.length <= 1200, `short enough to be read: ${i.length}`);
  assert.doesNotMatch(i, /—/, 'no em dash');
});

test('U9 pointers: lage and studio name ueberblick in their first sentence, the skills name it as the first step', async (t) => {
  const { c } = await aufbau(t, antwortenVoll);
  const werkzeuge = (await c.listTools()).tools;
  for (const n of ['lage', 'studio']) {
    const d = werkzeuge.find((w) => w.name === n).description;
    assert.match(d.split('. ')[0], /ueberblick/, `${n}: the first sentence points to ueberblick`);
  }
  assert.match(werkzeuge.find((w) => w.name === 'ueberblick').description, /^Read this once at the start of a session/);
  const wurzel = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'docs', 'veroeffentlichung', 'public', 'skills');
  const { readFileSync } = await import('node:fs');
  for (const s of ['djk-live', 'djk-jam', 'djk-production']) {
    const text = readFileSync(path.join(wurzel, s, 'SKILL.md'), 'utf8');
    assert.match(text, /First step of every session: call `ueberblick` once, before anything else\./, s);
    assert.ok(text.indexOf('ueberblick') < text.indexOf('## '), `${s}: the line stands before the first section`);
  }
});

test('wave 31 S3 ueberblick: a drum stream on a composite kit names its parts, a plain kit names none', async (t) => {
  const bau = await aufbau(t, (m, u, k) => (u === '/strudel?strom=1' ? [200, { autonom: true, ziel: 'kit:techno+rec', kit_teile: ['techno', 'rec'] }] : antwortenVoll(m, u, k)));
  const e = (await rufe(bau.c, 'ueberblick')).j.stroeme.liste.find((x) => x.strom === 1);
  assert.deepEqual([e.art, e.name, e.kit_teile], ['kit', 'techno+rec', ['techno', 'rec']]);
  const schlicht = (await rufe((await aufbau(t, antwortenVoll)).c, 'ueberblick')).j.stroeme.liste.find((x) => x.strom === 1);
  assert.equal(schlicht.kit_teile, undefined);
});

test('U10 streams: the kind comes from what the routes prove, not from the stream number', async (t) => {
  // dead Surge generators on 2 and 3 (ziel null, route answers): no kind, no sound name, erzeuger false
  const tot = await aufbau(t, (m, u, k) => (u.startsWith('/strudel?strom=') && [2, 3].includes(Number(u.split('=')[1])) ? [200, { autonom: true, ziel: null }] : antwortenVoll(m, u, k)));
  const a = (await rufe(tot.c, 'ueberblick')).j;
  for (const n of [2, 3]) {
    const e = a.stroeme.liste.find((x) => x.strom === n);
    assert.equal(e.erzeuger, false, `stream ${n}: ziel null is no generator`);
    assert.equal(e.art, undefined, 'no kind is guessed from the stream number');
    assert.equal(e.klang, undefined);
  }
  assert.equal(a.fehlt.filter((f) => /^stream [23]:/.test(f.was)).length, 2);
});

test('U11 streams: a Surge stream on its midi target names the sound; a graph in erz/2 is not hidden by the midi target; a down strudel route guesses nothing', async (t) => {
  const g = await aufbau(t, (m, u, k) => (u === '/graphen' ? [200, { graphen: [{ name: 'fx-delay-sync', art: 'effekt' }], geladen: { 'erz/2': 'fx-delay-sync' } }]
    : u === '/strudel?strom=3' ? [500, { fehler: 'x' }] : antwortenVoll(m, u, k)));
  const j = (await rufe(g.c, 'ueberblick')).j;
  const s = (n) => j.stroeme.liste.find((x) => x.strom === n);
  assert.deepEqual([s(2).art, s(2).graph, s(2).graph_art, s(2).ziel], ['baukasten', 'fx-delay-sync', 'effekt', 'midi:1:1'], 'the graph on stream 2 is named, the route is kept');
  assert.equal(s(3).art, undefined, 'strudel route down: no kind');
  assert.equal(s(3).erzeuger, undefined, 'and no claim that the generator is missing');
  const h = await aufbau(t, antwortenVoll);
  const v = (await rufe(h.c, 'ueberblick')).j.stroeme.liste.find((x) => x.strom === 3);
  assert.deepEqual([v.art, v.klang, v.rolle], ['surge', 'Keys/Organ', 'melodie']);
});

test('U12 hinweise: Stop Cypher is a note before the first note', async (t) => {
  const { c } = await aufbau(t, (m, u, k) => { if (u === '/lage') { const l = volleLage(); l.ki.gestoppt = true; return [200, l]; } return antwortenVoll(m, u, k); });
  const j = (await rufe(c, 'ueberblick')).j;
  assert.deepEqual(j.ki, { gestoppt: true });
  assert.ok(j.hinweise.some((h) => /Stop Cypher/.test(h)));
});

test('U13 streams: an effect insert on a stream channel (graphen belegt, not in geladen) reads as graph_art effekt with a hint', async (t) => {
  const { c } = await aufbau(t, (m, u, k) => {
    if (u === '/graphen') return [200, { graphen: [{ name: 'synth-mono', art: 'instrument' }, { name: 'fx-federhall', art: 'effekt' }], geladen: { 'erz/5': 'synth-mono' },
      belegt: { 'erz/5': { graph: 'synth-mono', art: 'instrument', platz: 'strom/5' }, 'erz/10': { graph: 'fx-federhall', art: 'effekt', platz: 'ins/bk/5' } } }];
    return antwortenVoll(m, u, k);
  });
  const j = (await rufe(c, 'ueberblick')).j;
  const s10 = j.stroeme.liste.find((x) => x.strom === 10);
  assert.deepEqual([s10.art, s10.graph, s10.graph_art, s10.spielt_mit], ['baukasten', 'fx-federhall', 'effekt', null]);
  assert.ok(j.hinweise.some((h) => /stream 10 sits on the effect graph fx-federhall/.test(h)), JSON.stringify(j.hinweise));
});

test('U14 streams: streams without a graph read art keins with one hint naming all of them; muster is false for silence', async (t) => {
  const stumm = { 5: 'silence', 6: '  ', 7: 's("bd*4")', 9: 'silence' };
  const { c } = await aufbau(t, (m, u, k) => {
    if (u === '/lage') { const l = volleLage(); l.studio.stroeme = l.studio.stroeme.map((x) => (x.strom in stumm ? { ...x, text_kurz: stumm[x.strom] } : x)); return [200, l]; }
    if (u === '/graphen') return [200, { graphen: [{ name: 'synth-mono', art: 'instrument' }], geladen: { 'erz/1': 'synth-mono' } }];
    return antwortenVoll(m, u, k);
  });
  const j = (await rufe(c, 'ueberblick')).j;
  const s = (n) => j.stroeme.liste.find((x) => x.strom === n);
  for (const n of [5, 6, 7, 9, 10]) assert.deepEqual([s(n).art, s(n).spielt_mit], ['keins', null], `stream ${n}`);
  assert.deepEqual([5, 6, 7, 9, 10].map((n) => s(n).muster), [false, false, true, false, true], 'silence and an empty text play nothing, a pattern does');
  const hin = j.hinweise.filter((h) => /carry no instrument|carries no instrument/.test(h));
  assert.deepEqual(hin, ['streams 5, 6, 7, 9, 10 carry no instrument: load one with graph {kanal: "erz/5", name}; graphen lists them'], 'one hint for all of them');
  // one stream alone: singular, its own channel; a stream that has a graph is not named; no generator is no instrument claim either
  const eins = await aufbau(t, (m, u, k) => (u === '/graphen' ? [200, { graphen: [{ name: 'synth-mono', art: 'instrument' }], geladen: { 'erz/5': 'synth-mono', 'erz/6': 'synth-mono', 'erz/9': 'synth-mono', 'erz/10': 'synth-mono' } }] : antwortenVoll(m, u, k)));
  const e = (await rufe(eins.c, 'ueberblick')).j;
  assert.deepEqual(e.hinweise.filter((h) => /no instrument/.test(h)), ['stream 7 carries no instrument: load one with graph {kanal: "erz/7", name}; graphen lists them']);
  const ohneRoute = await aufbau(t, (m, u, k) => (u === '/graphen' ? [500, { fehler: 'x' }] : antwortenVoll(m, u, k)));
  const o = (await rufe(ohneRoute.c, 'ueberblick')).j;
  assert.equal(o.stroeme.liste.find((x) => x.strom === 7).art, 'midi', 'graphen route down: the graph is not known, so no claim of keins');
  assert.equal((o.hinweise ?? []).some((h) => /no instrument/.test(h)), false);
});
