// Wave 29 J1: the step map of a jam module. Pure: the notes of the tracks of a module are the onsets, the findings are those of the stream map.
import test from 'node:test';
import assert from 'node:assert/strict';
import { jamKarte, jamSchritteAntwort, JAM_SCHRITTE_BYTES } from '../areas/proj/jam_schritte.ts';
import { befundeVon, befundHinweise, befundAntwort } from '../areas/live/schritte_befunde.ts';
import { karteAntwort } from '../areas/live/schritte.ts';

const note = (beat, ton, laenge = 0.25) => ({ id: `n${beat}-${ton}`, beat, laenge, ton, vel: 100 });
const bk = (graph) => ({ art: 'intern', name: 'bk', graph, parameter: {} });
const kitG = (kit) => ({ art: 'intern', name: 'kit', kit });
const spur = (nr, name, geraet, noten, extra = {}, clip = {}) => ({
  id: `s${nr}`, nr, name, farbe: '#fff', art: 'instrument', geraet, fader_db: 0, pan: 0, mute: false, solo: false,
  clips: [{ id: `c${nr}`, art: 'midi', name: 'loop', start_beat: 0, laenge_beats: 16, loop_beats: 16, noten, ...clip }], ...extra,
});
const modul = (spuren, extra = {}) => ({ name: 'Jam', tempo_bpm: 130, taktart: [4, 4], loop: { an: true, von_beat: 0, bis_beat: 16 }, werkbank: {}, spuren, ...extra });
const KIT = { drums: [{ note: 36, name: 'bd:0' }, { note: 36 + 1, name: 'bd:1' }, { note: 42, name: 'hh:0' }, { note: 38, name: 'sd:0' }] };
const kitKlaenge = (n) => KIT[n] ?? null;
const vierAufDieEins = [0, 1, 2, 3].map((b) => note(b, 36));   // a kick graph note on every beat

test('a track is a row: its pitches or kit sounds are voices, steps are counted from 1 on the 16th grid, the first bar is bar 1', () => {
  const p = modul([
    spur(1, 'Drums', kitG('drums'), [...vierAufDieEins, note(0.5, 42), note(1.5, 42), note(2.5, 42), note(3.5, 42)]),
    spur(2, 'Bass', bk('bass-sub'), [note(0, 31), note(2, 43)]),
  ]);
  const k = jamKarte(p, kitKlaenge);
  assert.equal(k.jam, true);
  assert.equal(k.schritte, 16);
  assert.equal(k.takt, 1);
  assert.equal(k.takte, 4, 'the map covers the module loop: 16 beats = 4 bars');
  const bd = k.stimmen.find((v) => v.strom === 1 && v.name === 'bd');
  assert.deepEqual(bd.takte[0].schritte, [1, 5, 9, 13]);
  assert.equal(bd.rolle, 'kick');
  assert.deepEqual(k.stimmen.find((v) => v.name === 'hh').takte[0].schritte, [3, 7, 11, 15]);
  const bass = k.stimmen.find((v) => v.strom === 2);
  assert.equal(bass.name, 'Bass');
  assert.deepEqual(bass.takte[0].schritte, [1, 9]);
  assert.equal(bass.tief, true);
});

test('a loop shorter than the module repeats; a track without a loop plays once; a resting or muted track is in the map but in no finding', () => {
  const p = modul([
    spur(1, 'Short', bk('lead-fm'), [note(0, 60)], {}, { loop_beats: 4 }),
    spur(2, 'Once', bk('lead-fm'), [note(0, 62)], {}, { loop_beats: null, laenge_beats: 4 }),
    spur(3, 'Rest', bk('bass-sub'), [note(0, 31)], {}, { ruht: true }),
    spur(4, 'Muted', bk('bass-sub'), [note(0, 31)], { mute: true }),
  ]);
  const k = jamKarte(p, kitKlaenge);
  assert.deepEqual(k.stimmen.find((v) => v.strom === 1).takte.map((b) => b.schritte), [[1], [1], [1], [1]]);
  assert.deepEqual(k.stimmen.find((v) => v.strom === 2).takte.map((b) => b.schritte), [[1], [], [], []]);
  assert.deepEqual(k.stroeme.filter((s) => s.ruht).map((s) => s.strom), [3, 4]);
  const b = befundeVon(k);
  assert.deepEqual(b.tief_auf_tief, [], 'two low tracks that rest and are muted clash with nothing');
});

test('low hits of two tracks on one step: the finding and the hint name the tracks as the module names them', () => {
  const p = modul([
    spur(1, 'Kick', bk('drums-kick'), vierAufDieEins),
    spur(2, 'Sub Bass', bk('bass-sub'), [note(0, 31), note(0.75, 31)]),
  ]);
  const k = jamKarte(p, kitKlaenge);
  const b = befundeVon(k);
  assert.equal(b.tief_auf_tief.length, 1);
  assert.equal(b.tief_auf_tief[0].schritt, 1);
  assert.deepEqual(b.tief_auf_tief[0].wer, ['track 1 "Kick"', 'track 2 "Sub Bass" g1 49 Hz']);
  const h = befundHinweise(b, 3);
  assert.equal(h.length, 1);
  assert.match(h[0], /^Low hits together on step 1: track 1 "Kick" and track 2 "Sub Bass" g1 49 Hz\. Move the note off that step or raise it to c3 or above;/);
  assert.doesNotMatch(h[0], /stream/i);
});

test('a track that strikes all 16 steps of every bar: ohne_loch, in the wording of the stream hint, with the track named; a kit voice says its sound', () => {
  const alle = Array.from({ length: 16 }, (_, i) => note(i / 4, 60));
  const p = modul([
    spur(1, 'Arp', bk('lead-fm'), alle, {}, { loop_beats: 4 }),
    spur(2, 'Drums', kitG('drums'), Array.from({ length: 16 }, (_, i) => note(i / 4, 42)), {}, { loop_beats: 4 }),
  ]);
  const b = befundeVon(jamKarte(p, kitKlaenge));
  assert.deepEqual(b.ohne_loch.map((l) => [l.strom, l.name]), [[1, 'Arp'], [2, 'hh']]);
  const h = befundHinweise(b, 3);
  assert.match(h[0], /^32 hits per bar above the low end \(limit 28\): track 1 "Arp" 16, track 2 "Drums" hh 16\./, 'the dense hint comes first and names the tracks');
  h.shift();
  assert.equal(h[0], 'Track 1 "Arp" strikes all 16 steps of the bar, no hole. Leave one hole per beat ([x x x ~]*4) and keep its other hits.');
  assert.equal(h[1], 'Track 2 "Drums" hh strikes all 16 steps of the bar, no hole. Leave one hole per beat ([hh hh hh ~]*4) and keep its other hits.');
});

test('a closed fader on a clashing track is named in the hint', () => {
  const p = modul([spur(1, 'Kick', bk('drums-kick'), vierAufDieEins), spur(2, 'Sub Bass', bk('bass-sub'), [note(0, 31)], { fader_db: -70 })]);
  const h = befundHinweise(befundeVon(jamKarte(p, kitKlaenge)), 3);
  assert.match(h[0], /track 2 "Sub Bass" is held \(fader at -70 dB\): it clashes the moment it sounds\.$/);
});

test('the answer is the shape of the tool schritte, each stream entry names its track, nothing says nothing: no module, no tracks with notes', () => {
  assert.equal(jamKarte({ name: 'x', spuren: [] }, kitKlaenge), null);
  const leer = jamSchritteAntwort(jamKarte(modul([spur(1, 'Empty', bk('lead-fm'), [])]), kitKlaenge));
  assert.deepEqual(leer.stroeme, []);
  const a = jamSchritteAntwort(jamKarte(modul([spur(1, 'Kick', bk('drums-kick'), vierAufDieEins), spur(2, 'Sub Bass', bk('bass-sub'), [note(0, 31)])]), kitKlaenge));
  assert.deepEqual(Object.keys(a).filter((x) => ['takt', 'takte', 'raster', 'stroeme', 'gesamt', 'text', 'tief_auf_tief', 'schwellen', 'hinweise'].includes(x)).sort(),
    ['gesamt', 'hinweise', 'raster', 'schwellen', 'stroeme', 'takt', 'takte', 'text', 'tief_auf_tief']);
  assert.deepEqual(a.stroeme.map((s) => [s.strom, s.spur]), [[1, 'Kick'], [2, 'Sub Bass']]);
  assert.match(a.text, /^step +1\.\.\.5\.\.\.9\.\.\.13\.\./);
});

test('the answer stays under 4 KB for a full module of eight tracks with many voices and findings, and says what it left out', () => {
  const sounds = ['bd', 'sd', 'hh', 'oh', 'cp', 'rim', 'lt', 'mt'];
  const klaenge = sounds.map((s, i) => ({ note: 36 + i, name: `${s}:0` }));
  const spuren = Array.from({ length: 8 }, (_, i) => spur(i + 1, `Drum rack number ${i + 1}`, kitG('gross'),
    sounds.flatMap((_s, j) => Array.from({ length: 16 }, (_x, st) => ((st + j + i) % 2 === 0 ? note(st / 4, 36 + j) : null)).filter(Boolean)), {}, { loop_beats: 4 }));
  const a = jamSchritteAntwort(jamKarte(modul(spuren), (n) => (n === 'gross' ? klaenge : null)));
  const bytes = Buffer.byteLength(JSON.stringify(a));
  assert.ok(bytes < JAM_SCHRITTE_BYTES, `${bytes} bytes`);
  assert.ok(JAM_SCHRITTE_BYTES <= 4096);
  assert.ok(Array.isArray(a.gekuerzt) && a.gekuerzt.length > 0, 'it says what it left out');
  assert.ok(a.hinweise.length <= 3);
});

test('a small module is not shortened', () => {
  const a = jamSchritteAntwort(jamKarte(modul([spur(1, 'Kick', bk('drums-kick'), vierAufDieEins)]), kitKlaenge));
  assert.equal(a.gekuerzt, undefined);
  assert.ok(Buffer.byteLength(JSON.stringify(a)) < JAM_SCHRITTE_BYTES);
});

test('a drum graph (drums-909) picks its sound by the note number: its voices are the drums, a hat is not a low pitch, its kick clashes with a bass', () => {
  const trommeln = [...[0, 1, 2, 3].map((b) => note(b, 36)), ...[0.5, 1.5, 2.5, 3.5].map((b) => note(b, 42)), note(1, 39), note(3, 39)];
  const p = modul([spur(1, 'Drums', bk('drums-909'), trommeln), spur(2, 'Bass', bk('bass-sub'), [note(0.5, 31), note(1.5, 31)])]);
  const k = jamKarte(p, kitKlaenge);
  assert.deepEqual(k.stimmen.filter((v) => v.strom === 1).map((v) => v.name).sort(), ['clap', 'closed hat', 'kick']);
  assert.equal(k.stimmen.find((v) => v.name === 'kick').rolle, 'kick');
  assert.equal(k.stimmen.find((v) => v.name === 'closed hat').tief, false, 'a closed hat on note 42 is no low note');
  const b = befundeVon(k);
  assert.deepEqual(b.tief_auf_tief, [], 'the bass sits on the off-beat steps where the hat plays, not on the kick: no clash');
  const mitKick = modul([spur(1, 'Drums', bk('drums-909'), trommeln), spur(2, 'Bass', bk('bass-sub'), [note(0, 31)])]);
  const c = befundeVon(jamKarte(mitKick, kitKlaenge));
  assert.equal(c.tief_auf_tief.length, 1);
  assert.deepEqual(c.tief_auf_tief[0].wer, ['track 1 "Drums" kick', 'track 2 "Bass" g1 49 Hz']);
});

// ---- wave 30 R2: `gekuerzt` names what was cut, the limit holds for the whole answer, ohne_loch is shortened --------------------------------------------
const bytesVon = (j) => Buffer.byteLength(JSON.stringify(j));
const SOUNDS = ['bd', 'sd', 'hh', 'oh', 'cp', 'rim', 'lt', 'mt'];
const GROSS = SOUNDS.map((s, i) => ({ note: 36 + i, name: `${s}:0` }));
// eight tracks of eight voices; `dicht`: every voice strikes every step (a finding `ohne_loch` for each of the 64 voices)
const achtMalAcht = (dicht) => jamKarte(modul(Array.from({ length: 8 }, (_, i) => spur(i + 1, `Drum rack number ${i + 1}`, kitG('gross'),
  SOUNDS.flatMap((_s, j) => Array.from({ length: 16 }, (_x, st) => (dicht || (st + j + i) % 2 === 0 ? note(st / 4, 36 + j) : null)).filter(Boolean)), {}, { loop_beats: 4 }))),
  (n) => (n === 'gross' ? GROSS : null));

test('R2 gekuerzt names only the stages that cut something: a map just over the limit with its module name names the one stage that cut', () => {
  // the largest sparse map that fits by itself; the module name then brings the whole answer to the limit
  const mitSpuren = (n) => jamKarte(modul(Array.from({ length: n }, (_, i) => spur(i + 1, `Drum rack ${i + 1}`, kitG('gross'),
    SOUNDS.flatMap((_s, j) => Array.from({ length: 16 }, (_x, st) => ((st + j + i) % 4 === 0 ? note(st / 4, 36 + j) : null)).filter(Boolean)), {}, { loop_beats: 4 }))),
  (n) => (n === 'gross' ? GROSS : null));
  let k = null, rest = 0;
  for (let n = 1; n <= 8; n++) {
    const kn = mitSpuren(n), b = bytesVon({ modul: { slug: 'm', name: '' }, ...karteAntwort(kn), ...befundAntwort(befundeVon(kn)) });   // the uncut size
    if (b < JAM_SCHRITTE_BYTES - 60) { k = kn; rest = JAM_SCHRITTE_BYTES - b; }
  }
  assert.ok(k && rest > 0, 'a sparse map that fits exists');
  const name = 'x'.repeat(rest + 1);
  const a = jamSchritteAntwort(k, { modul: { slug: 'm', name } });
  assert.deepEqual(a.gekuerzt, ['befunde'], 'je_takt and abseits are walked through first, remove nothing here and are not named; the findings stage cut and was enough');
  assert.ok(bytesVon(a) < JAM_SCHRITTE_BYTES, `${bytesVon(a)} bytes`);
  assert.equal(a.oben_dicht.stimmen.length, 6, 'the list the stage cut');
  assert.ok(Array.isArray(a.stroeme[0].stimmen[0].schritte), 'the step lists are kept: no later stage ran');
  // negative control: without the long name the same map fits and nothing is cut
  assert.equal(jamSchritteAntwort(k, { modul: { slug: 'm', name: '' } }).gekuerzt, undefined);
});

test('R2 the limit holds for the whole answer: a module name of 200 characters and the waiting count are inside it', () => {
  for (const dicht of [false, true]) {
    const k = achtMalAcht(dicht);
    const a = jamSchritteAntwort(k, { modul: { slug: 'm'.repeat(40), name: 'N'.repeat(200) } }, { ausstehend: 12 });
    assert.ok(bytesVon(a) < JAM_SCHRITTE_BYTES, `dicht ${dicht}: ${bytesVon(a)} bytes with modul and ausstehend`);
    assert.equal(a.modul.name.length, 200, 'the name itself is never cut');
    assert.equal(a.ausstehend, 12);
    assert.deepEqual(Object.keys(a).slice(0, 1), ['modul'], 'modul first as before');
    assert.equal(Object.keys(a).filter((x) => x === 'ausstehend').length, 1);
    assert.ok(Array.isArray(a.gekuerzt) && a.gekuerzt.length > 0);
    assert.equal(a.gekuerzt.length, new Set(a.gekuerzt).size, 'a stage is named once');
  }
});

test('R2 ohne_loch is a stage: 64 voices without a hole are cut to the first entries, the answer says so and stays under the limit', () => {
  const k = achtMalAcht(true);
  const voll = befundAntwort(befundeVon(k));
  assert.equal(voll.ohne_loch.length, 64, 'the uncut findings name every voice');
  assert.ok(bytesVon(jamSchritteAntwort(k)) < JAM_SCHRITTE_BYTES);
  const a = jamSchritteAntwort(k, { modul: { slug: 'm', name: 'Jam' } });
  assert.ok(bytesVon(a) < JAM_SCHRITTE_BYTES, `${bytesVon(a)} bytes`);
  assert.ok(a.gekuerzt.includes('ohne_loch'), a.gekuerzt.join());
  assert.ok(a.ohne_loch.length < 64 && a.ohne_loch.length > 0, `${a.ohne_loch.length} entries stay`);
  assert.deepEqual(a.ohne_loch, voll.ohne_loch.slice(0, a.ohne_loch.length), 'the first entries stay, in order');
});

test('R2 a stage that removes nothing is not named; a map that fits has no gekuerzt, with modul and ausstehend counted', () => {
  const k = jamKarte(modul([spur(1, 'Kick', bk('drums-kick'), vierAufDieEins)]), kitKlaenge);
  const a = jamSchritteAntwort(k, { modul: { slug: 'm', name: 'Jam' } }, { ausstehend: 1 });
  assert.equal(a.gekuerzt, undefined);
  assert.equal(a.ausstehend, 1);
});

// ---- wave 30 R3: a voice with the name of its track is said once ------------------------------------------------------------------------------------
test('R3 a kit voice with the name of its track (compared without case) is named once: track 1 "Kick"; another sound keeps its name; streams unchanged', () => {
  const kk = (n) => (n === 'rack' ? [{ note: 36, name: 'kick:0' }, { note: 38, name: 'sd:0' }] : null);
  const bass = spur(2, 'Sub Bass', bk('bass-sub'), [note(0, 31)]);
  const nenn = (name, ton) => {
    const b = befundeVon(jamKarte(modul([spur(1, name, kitG('rack'), [note(0, ton), note(1, ton), note(2, ton), note(3, ton)]), bass]), kk));
    return b.tief_auf_tief[0].wer[0];
  };
  assert.equal(nenn('Kick', 36), 'track 1 "Kick"', 'same name apart from case');
  assert.equal(nenn('KICK', 36), 'track 1 "KICK"', 'compared without case');
  assert.equal(nenn('Drums', 36), 'track 1 "Drums" kick', 'another track name: the sound stays');
  const b = befundeVon(jamKarte(modul([spur(1, 'Kick', kitG('rack'), [0, 1, 2, 3].map((x) => note(x, 36))), bass]), kk));
  assert.match(befundHinweise(b, 3)[0], /^Low hits together on step 1: track 1 "Kick" and track 2 "Sub Bass" g1 49 Hz\./);
  // a no-hole finding says it once too
  const alle = Array.from({ length: 16 }, (_, i) => note(i / 4, 36));
  const l = befundHinweise(befundeVon(jamKarte(modul([spur(1, 'Kick', kitG('rack'), alle, {}, { loop_beats: 4 })]), kk)), 3);
  assert.ok(l.some((h) => /^Track 1 "Kick" strikes all 16 steps of the bar, no hole\. Leave one hole per beat \(\[kick kick kick ~\]\*4\)/.test(h)), l.join(' | '));
});
