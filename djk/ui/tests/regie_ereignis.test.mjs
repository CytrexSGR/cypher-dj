// Broadcast page, task S1: the `regie` SSE event. The classification table (areas/live/regie.ts) is a pure function; the
// last tests run the tap on the page server against the core stand-in.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { klassiere, lesbar, reglerName } from './../areas/live/regie.ts';
import { pultBusPfad, pultContainerPfad, pultContainerPlayer, pultMachinePlaces, pultPlaceIds, pultPlaceKinds } from '../../contract/pult.ts';
import { TMP, warte, stapel, sse, postJson, CYPHER } from './server_test_help.mjs';
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const W = { stromName: (n) => (n === 3 ? 'Stream 3 · Grand piano' : null), maschinenName: (p) => (p === 2 ? 'RB-338' : null), reglerAlt: (p) => (p === 'erz/3/fader' ? 0.25 : null) };
const ein = (pfad, koerper, extra = {}) => ({ methode: 'POST', pfad, status: 200, quelle: 'cypher', koerper, antwort: { ok: true }, t: 1000, ...extra });

test('regie: a pattern write carries the stream, the full new text and a readable label', () => {
  const e = klassiere(ein('/strudel', { strom: 3, text: 's("bd*4")', bezeichnung: 'secret' }, { antwort: { ok: true, ab_beat: 32 } }), W);
  assert.deepEqual(e, { t: 1000, quelle: 'cypher', art: 'muster', ziel: { strom: 3, kanal: 'erz/3' }, text: 's("bd*4")', ab_beat: 32, label: 'Stream 3 · Grand piano: new pattern' });
});

test('regie: a dry run (pruefen) and a read produce nothing', () => {
  assert.equal(klassiere(ein('/strudel', { strom: 1, text: 'x', pruefen: true }), W), null);
  assert.equal(klassiere(ein('/strudel', { strom: 1, text: 'x' }, { methode: 'GET' }), W), null);
});

test('regie: preparing or discarding a track is no show event', () => {
  assert.equal(klassiere(ein('/spur', { prepare: true, spur: { name: 'a', fahrten: [] } }), W), null);
  assert.equal(klassiere(ein('/spur/aendern', { probe: true, id: 3, spur: { name: 'a', fahrten: [] } }), W), null, 'a dry run is no event');
  assert.equal(klassiere(ein('/spur', { discard: 'a' }), W), null);
  assert.equal(klassiere(ein('/spur', { start: 'a' }), W).art, 'spur');
});

test('regie: a refused write (4xx, 5xx) produces nothing', () => {
  for (const status of [400, 403, 409, 500]) assert.equal(klassiere(ein('/strudel', { strom: 1, text: 'x' }, { status }), W), null, String(status));
});

test('regie: a regler write carries path, previous value, target, ramp length and a readable control name', () => {
  const e = klassiere(ein('/regler', { pfad: 'erz/3/fader', nach: 0.8, takte: 8, ab: 'phrase', form: 'linear' }), W);
  assert.deepEqual(e, { t: 1000, quelle: 'cypher', art: 'regler', ziel: { pfad: 'erz/3/fader', strom: 3, kanal: 'erz/3' }, von: 0.25, nach: 0.8, takte: 8,
    param: 'Fader', label: 'Stream 3 · Grand piano: Fader' });
  const x = klassiere(ein('/regler', { pfad: 'deck/2/eq/tief', nach: 0 }, { quelle: 'andreas' }), W);
  assert.equal(x.quelle, 'andreas');
  assert.equal(x.label, 'Deck 2: Low EQ');
  assert.equal('von' in x, false, 'no previous value known: no von');
  assert.equal('takte' in x, false, 'no ramp: no takte');
});

test('regie: a knob, switch or order of an effect-chain slot belongs to its strip', () => {
  const e = klassiere(ein('/regler', { pfad: 'deck/1.2/bk/1', nach: 1 }), W);
  assert.deepEqual([e.ziel, e.label], [{ pfad: 'deck/1.2/bk/1', kanal: 'deck/1', platz: 1 }, 'Deck 1: Knob']);
  assert.deepEqual(['deck/1.2/on', 'deck/1/mix', 'deck/1/order', 'deck/1/komp/mix'].map(reglerName), ['Effect on', 'Effect mix', 'Effect order', 'Compressor']);
  assert.equal(klassiere(ein('/graph', { kanal: 'deck/1.2' }), W).ziel.kanal, 'deck/1');
  const k = klassiere(ein('/graph/chain', { channel: 'master.3', on: false }), W);
  assert.deepEqual([k.art, k.ziel, k.label], ['graph', { kanal: 'master' }, 'Master: effect chain']);
});

test('regie: every place of the console table gets its channel, its place and its letter', () => {
  pultContainerPfad.forEach((kanal, i) => {
    const e = klassiere(ein('/regler', { pfad: `${kanal}/fader`, nach: 1 }), W);
    assert.deepEqual(e.ziel, { pfad: `${kanal}/fader`, kanal, platz: i + 1 }, kanal);
    if (pultPlaceKinds[i] === 'module') assert.equal(e.label, `Deck ${pultPlaceIds[i]}: Fader`);
    if (pultPlaceKinds[i] === 'loops') assert.equal(e.label, 'Loop player: Fader');
    assert.equal(klassiere(ein('/graph', { kanal }), W).ziel.kanal, kanal, `graph ${kanal}`);
  });
  const stem = klassiere(ein('/regler', { pfad: 'deck/3/stem/drums', nach: 1 }), W);   // the player of the third place
  const third = pultContainerPlayer.indexOf(3);
  assert.deepEqual([stem.ziel.kanal, stem.ziel.platz], [pultContainerPfad.at(third), third + 1]);
  for (const bus of pultBusPfad) assert.deepEqual(klassiere(ein('/regler', { pfad: `${bus}/fader`, nach: 1 }), W).ziel, { pfad: `${bus}/fader`, kanal: bus });
  for (let platz = 1; platz <= pultMachinePlaces; platz++) {
    const e = klassiere(ein('/maschine/start', { platz, muster: 1 }), W);
    assert.equal(e.ziel.platz, platz, `machine on place ${platz}`);
    assert.ok(e.label.startsWith(`Machine ${pultPlaceIds[platz - 1]}`), e.label);
  }
});

test('regie: colour and beat fx controls are art fx; others stay regler', () => {
  assert.equal(klassiere(ein('/regler', { pfad: 'color/param', nach: 0.5 }), W).art, 'fx');
  assert.equal(klassiere(ein('/regler', { pfad: 'deck/1/color/art', nach: 2 }), W).art, 'fx');
  assert.equal(klassiere(ein('/regler', { pfad: 'fx/1/rueckkopplung', nach: 0.5 }), W).art, 'fx');
  assert.equal(klassiere(ein('/regler', { pfad: 'xfader', nach: 0.5 }), W).art, 'regler');
  assert.equal(klassiere(ein('/regler', { pfad: 'not a path!', nach: 0.5 }), W), null);
});

test('regie: a RAWLINE machine is named by its type in the label (the table of anfrage.ts maps the type)', () => {
  const R = { ...W, maschinenName: (p) => (p === 3 ? 'RAWLINE' : null) };
  const s = klassiere(ein('/maschine/start', { platz: 3, muster: 2 }, { antwort: { ok: true, ab_beat: 32 } }), R);
  assert.equal(s.label, 'Machine C (RAWLINE): launch pattern 2');
  assert.deepEqual(s.ziel, { platz: 3 });
  assert.equal(klassiere(ein('/maschine/live', { platz: 3, spur: 1, param: 'k5', wert: 0.4 }), R).label, 'Machine C (RAWLINE): Accent');
  // the machine key stays the numbered knob (the broadcast scene reads it), only the label carries the panel name; a free number keeps `Knob n`
  assert.equal(klassiere(ein('/maschine/live', { platz: 3, spur: 1, param: 'k5', wert: 0.4 }), R).param, 'Knob 5');
  assert.equal(klassiere(ein('/maschine/live', { platz: 3, spur: 1, param: 'k31', wert: 0.4 }), R).label, 'Machine C (RAWLINE): Knob 31');
  // another type keeps `Knob n`
  assert.equal(klassiere(ein('/maschine/live', { platz: 1, spur: 1, param: 'k5', wert: 0.4 }), { ...W, maschinenName: () => 'LOWLINE' }).label,
    'Machine A (LOWLINE): Knob 5');
  assert.match(fs.readFileSync(new URL('../areas/server/anfrage.ts', import.meta.url), 'utf8'), /rawline: 'RAWLINE'/);
});

test('regie: machine routes: place, track, machine type name, launch with ab_beat, live knob with a readable name', () => {
  const s = klassiere(ein('/maschine/start', { platz: 2, muster: 3 }, { antwort: { ok: true, ab_beat: 64 } }), W);
  assert.deepEqual(s, { t: 1000, quelle: 'cypher', art: 'maschine', ziel: { platz: 2 }, ab_beat: 64, label: 'Machine B (RB-338): launch pattern 3' });
  const k = klassiere(ein('/maschine/live', { platz: 2, spur: 1, param: 'cutoff', wert: 0.7 }), W);
  assert.deepEqual(k.ziel, { platz: 2, spur: 1 });
  assert.equal(k.param, 'Cutoff'); assert.equal(k.nach, 0.7); assert.equal(k.label, 'Machine B (RB-338): Cutoff');
  const m = klassiere(ein('/maschine/live', { platz: 1, spur: 4, param: 'k12', wert: 0.1 }), W);
  assert.equal(m.param, 'Knob 12');
  assert.equal(klassiere(ein('/maschine/live', { platz: 1, spur: 4, param: 'weird_name', wert: 0.1 }), W).param, undefined, 'an unknown knob name is not passed on');
});

test('regie: beat fx names, loop deck, loop rec, scene, tempo, auto', () => {
  assert.deepEqual(klassiere(ein('/fx', { einheit: 1, art: 5, beats: 4, wet: 0.5, param1: 0, param2: 0, param3: 0, an: true }), W),
    { t: 1000, quelle: 'cypher', art: 'fx', ziel: { einheit: 1 }, nach: 0.5, param: 'Wet', label: 'Beat FX 1: Reverb on' });
  const l = klassiere(ein('/loopdeck/start', { track: 7, zelle: 1 }, { antwort: { ok: true, ab_beat: 96 } }), W);
  assert.deepEqual(l, { t: 1000, quelle: 'cypher', art: 'loop', ziel: { einheit: 2, spur: 3 }, ab_beat: 96, label: 'Loop player track 7: launch' });
  const h = klassiere(ein('/loopdeck/stopp', { haelfte: 2 }, { antwort: { ok: true, ab_beat: 96 } }), W);
  assert.deepEqual([h.ziel, h.label.startsWith('Loop player tracks 5 to 8: ')], [{ einheit: 2 }, true]);
  const r = klassiere(ein('/loop', { aktion: 'rec', beats: 16, name: 'my-private-loop' }), W);
  assert.equal(r.art, 'loop'); assert.equal(r.takte, 4); assert.equal(r.label, 'Recording 16 beats into the loop library');
  assert.equal(klassiere(ein('/szene', { aktion: 'laden', name: 'Secret Scene' }), W).art, 'szene');
  assert.equal(klassiere(ein('/aufbau', {}), W).art, 'szene');
  const t = klassiere(ein('/tempo', { bpm: 132 }, { antwort: { ok: true, felder: { ab_beat: 8 } } }), W);
  assert.deepEqual(t, { t: 1000, quelle: 'cypher', art: 'tempo', ziel: {}, nach: 132, ab_beat: 8, label: 'Tempo to 132 BPM' });
  const a = klassiere(ein('/strudel/autonom', { strom: 3, an: false }, { quelle: 'andreas' }), W);
  assert.deepEqual(a, { t: 1000, quelle: 'andreas', art: 'auto', ziel: { strom: 3, kanal: 'erz/3' }, nach: 0, label: 'Stream 3 · Grand piano: AUTO off' });
});

test('regie: automation track: longest ramp as takte, number of moves, no track name or move targets', () => {
  const e = klassiere(ein('/spur', { spur: { name: 'private-name', fahrten: [{ ziel: 'erz/2/filter', ab_takt: 1, takte: 4 }, { ziel: 'wirt:bass/cutoff', ab_takt: 2, takte: 16 }] } },
    { antwort: { ok: true, ab_beat: 40 } }), W);
  assert.deepEqual(e, { t: 1000, quelle: 'cypher', art: 'spur', ziel: {}, takte: 16, ab_beat: 40, label: 'Automation started (2 moves)' });
  assert.equal(klassiere(ein('/spur/stopp', { name: 'x' }), W).label, 'Automation stopped');
  assert.equal(klassiere(ein('/bogen', {}), W).art, 'spur');
});

test('regie: graph and klang: stream target, no graph or patch name', () => {
  const g = klassiere(ein('/graph', { kanal: 'erz/3', name: 'lead-fm' }), W);
  assert.deepEqual(g, { t: 1000, quelle: 'cypher', art: 'graph', ziel: { kanal: 'erz/3', strom: 3 }, label: 'Stream 3 · Grand piano: instrument graph' });
  const k = klassiere(ein('/klang', { gruppe: 'melodie', aktion: 'lade', name: 'Secret Patch' }), W);
  assert.equal(k.art, 'klang'); assert.deepEqual(k.ziel, { strom: 3, kanal: 'erz/3' });
  assert.equal(klassiere(ein('/klang', { gruppe: 'melodie', aktion: 'zeige' }), W), null, 'a read action is no change');
});

test('regie: whitelist: an unknown body field and a library name never reach the event, in no route family', () => {
  const GEHEIM = 'SECRET-leak-9f3';
  const faelle = [['/strudel', { strom: 1, text: 'x', bezeichnung: GEHEIM, datei: GEHEIM }], ['/regler', { pfad: 'erz/1/fader', nach: 1, name: GEHEIM }],
    ['/maschine/start', { platz: 1, muster: 1, name: GEHEIM }], ['/maschine/live', { platz: 1, spur: 1, param: 'tune', wert: 1, projekt: GEHEIM }],
    ['/fx', { einheit: 1, art: 1, beats: 1, wet: 0, param1: 0, param2: 0, param3: 0, an: true, name: GEHEIM }], ['/loopdeck/laden', { haelfte: 1, name: GEHEIM, pfad: GEHEIM }],
    ['/loop', { aktion: 'rec', beats: 4, name: GEHEIM }], ['/szene', { name: GEHEIM }], ['/spur', { spur: { name: GEHEIM, fahrten: [{ ziel: GEHEIM, takte: 2 }] } }],
    ['/graph', { kanal: 'erz/1', name: GEHEIM }], ['/klang', { gruppe: 'bass', aktion: 'lade', name: GEHEIM }], ['/tempo', { bpm: 120, name: GEHEIM }],
    ['/mediathek/vorbereiten', { pfad: GEHEIM }], ['/bibliothek/quellen/dazu', { pfad: GEHEIM }], ['/laden', { deck: 1, material: GEHEIM }]];
  for (const [pfad, koerper] of faelle) {
    const e = klassiere(ein(pfad, koerper, { antwort: { ok: true, name: GEHEIM, pfad: GEHEIM } }), W);
    assert.ok(e, pfad);
    assert.equal(JSON.stringify(e).includes(GEHEIM), false, `${pfad} leaked: ${JSON.stringify(e)}`);
    assert.equal(JSON.stringify(e).includes('9f3'), false, pfad);
  }
});

test('regie: an unmapped write is art sonst without any payload; page telemetry and own events are silent', () => {
  assert.deepEqual(klassiere(ein('/mediathek/vorbereiten', { pfad: '/x/y' }), W), { t: 1000, quelle: 'cypher', art: 'sonst', ziel: {} });
  for (const p of ['/seite/fehler', '/controller/fokus', '/ansage', '/strudel/ereignisse', '/schritte']) assert.equal(klassiere(ein(p, { text: 'x' }), W), null, p);
});

test('regie: readable names: slugs, paths and file names are refused, plain display names pass', () => {
  assert.equal(lesbar('Grand piano'), 'Grand piano');
  assert.equal(lesbar('Bass (warm)'), 'Bass (warm)');
  for (const s of ['lead-fm', 'a/b', 'kick_loop', 'song.wav', '', 'x'.repeat(41), 5]) assert.equal(lesbar(s), null, String(s));
  assert.equal(reglerName('erz/3/send/2'), 'Send 2');
  assert.equal(reglerName('something/unknown'), 'Control');
});

// --- the tap on the page server ---

const regie = (s) => s.ereignisse.filter((x) => x.a === 'regie').map((x) => x.f);

test('regie tap: a successful write of both sources sends one regie event, a refused write and a GET send none', async (t) => {
  const { url } = await stapel(t);
  const s = sse(url);
  await warte(100);
  assert.equal((await postJson(url, '/strudel/autonom', { an: false, strom: 2, geheim: 'LEAK' })).code, 200);   // andreas
  await warte(100);
  assert.equal((await postJson(url, '/strudel/autonom', { an: true, strom: 2 }, CYPHER)).code, 403);   // refused: nur_andreas
  assert.equal((await postJson(url, '/strudel/autonom', { an: 'x', strom: 2 })).code, 400);
  await fetch(`${url}/strudel?strom=1`);
  await fetch(`${url}/lage`);
  await warte(150);
  const e = regie(s);
  assert.equal(e.length, 1, JSON.stringify(e));
  assert.equal(e[0].art, 'auto'); assert.equal(e[0].quelle, 'andreas'); assert.deepEqual(e[0].ziel, { strom: 2, kanal: 'erz/2' });
  assert.equal(e[0].nach, 0);
  assert.ok(Math.abs(e[0].t - Date.now()) < 5000, 'ms epoch');
  assert.equal(JSON.stringify(e).includes('LEAK'), false);
  s.zu();
});

test('regie tap: a cypher regler write with the previous value, a harmless write is art sonst, an ansage and a refused write are no regie event', async (t) => {
  const { url } = await stapel(t);
  const s = sse(url);
  await warte(100);
  await postJson(url, '/ansage', { text: 'hello' }, CYPHER);
  await postJson(url, '/plaetze', { platz: 9, typ: 'x' });   // 400: nothing
  await warte(150);
  assert.deepEqual(regie(s), [], 'ansage and a refused write: no regie event');
  const r = await postJson(url, '/regler', { pfad: 'xfader', nach: 0.25 }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  await warte(150);
  const e = regie(s);
  assert.equal(e.length, 1, JSON.stringify(e));
  assert.equal(e[0].art, 'regler'); assert.equal(e[0].quelle, 'cypher'); assert.equal(e[0].nach, 0.25); assert.equal(e[0].label, 'Mixer: Crossfader');
  s.zu();
});
