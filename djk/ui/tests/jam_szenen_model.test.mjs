// Studio jam stage 1, task B7: scenes in the module marker (jam_szenen), jam_noten_setzen, szenenStandVon, szeneKlingt and szenenBefehle.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeFehler } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { vorlageBefehle, vorlageVon } from '../project/werkbank.ts';
import { szenenStandVon, szeneKlingt, szenenBefehle } from '../project/jam_state.ts';
import { musterZuEreignissen } from '../../generator/src/pattern_ereignisse.mjs';
import { wende } from '../project/patch.ts';
import { kopie, ohneAbgeleitetes } from './support/project.mjs';

const mitModul = () => fuehreListeAus({ ...neuesProjekt('M'), werkbank: { schema: 1 } }, vorlageBefehle(vorlageVon('techno-130-start'))).projekt;
const lauf = (p, b) => fuehreListeAus(p, b, { musterUebersetze: musterZuEreignissen });
const lehntAb = (fn, grund) => assert.throws(fn, (e) => e.grund === grund, `expected ${grund}`);
const STUMM = { quelle: 'stumm' };
const setzen = (p, name, extra = {}) => lauf(p, [{ befehl: 'jam_szene_setzen', name, spuren: { [p.spuren[0].id]: STUMM }, ...extra }]);
const szenen = (p) => p.werkbank.jam_szenen;

test('save and overwrite', () => {
  let p = mitModul();
  p = setzen(p, 'A').projekt;
  assert.deepEqual(szenen(p).map((s) => [s.id, s.name]), [['j1', 'A']]);
  const r = lauf(p, [{ befehl: 'jam_szene_setzen', name: 'a', spuren: { [p.spuren[1].id]: STUMM } }]);
  assert.equal(szenen(r.projekt).length, 1);
  assert.deepEqual(szenen(r.projekt)[0], { id: 'j1', name: 'a', spuren: { [p.spuren[1].id]: STUMM } }, 'same id, new name text, new tracks');
  assert.equal(pruefeFehler(r.projekt), null);
  let q = mitModul();
  for (let i = 1; i <= 16; i++) q = setzen(q, `S${i}`).projekt;
  assert.equal(szenen(q).length, 16);
  lehntAb(() => setzen(q, 'S17'), 'szenen_voll');
  assert.equal(szenen(setzen(q, 's3').projekt).length, 16, 'overwriting a full list is fine');
  lehntAb(() => setzen(p, 'x'.repeat(33)), 'argument_ungueltig');
  lehntAb(() => setzen(p, ''), 'argument_ungueltig');
  lehntAb(() => setzen(p, '   '), 'argument_ungueltig');
  lehntAb(() => lauf(p, [{ befehl: 'jam_szene_setzen', name: 'B', spuren: {} }]), 'argument_ungueltig');
  lehntAb(() => lauf(p, [{ befehl: 'jam_szene_setzen', name: 'B', spuren: { s1: { quelle: 'x' } } }]), 'argument_ungueltig');
  lehntAb(() => lauf(p, [{ befehl: 'jam_szene_setzen', name: 'B', spuren: { s1: STUMM }, zusatz: 1 }]), 'argument_unbekannt');
});

test('nur_neu refuses an existing name (ignoring case) and writes nothing', () => {
  const p = setzen(mitModul(), 'Drop').projekt;
  lehntAb(() => setzen(p, 'drop', { nur_neu: true }), 'szene_vorhanden');
  assert.equal(szenen(setzen(p, 'Break', { nur_neu: true }).projekt).length, 2);
  assert.equal(szenen(setzen(p, 'drop', { nur_neu: false }).projekt)[0].name, 'drop');
  lehntAb(() => setzen(p, 'x', { nur_neu: 'ja' }), 'argument_ungueltig');
});

test('scene ids count up from the highest number', () => {
  let p = mitModul();
  for (const n of ['A', 'B', 'C']) p = setzen(p, n).projekt;
  p = lauf(p, [{ befehl: 'jam_szene_loeschen', name: 'B' }]).projekt;
  p = setzen(p, 'D').projekt;
  assert.deepEqual(szenen(p).map((s) => s.id), ['j1', 'j3', 'j4']);
  p = lauf(p, [{ befehl: 'jam_szene_loeschen', name: 'D' }]).projekt;
  assert.equal(setzen(p, 'E').projekt.werkbank.jam_szenen.at(-1).id, 'j4', 'n is 1 + the highest number in the list');
});

test('rename and delete', () => {
  let p = setzen(setzen(mitModul(), 'A').projekt, 'B').projekt;
  lehntAb(() => lauf(p, [{ befehl: 'jam_szene_umbenennen', name: 'A', neu: 'b' }]), 'argument_ungueltig');
  lehntAb(() => lauf(p, [{ befehl: 'jam_szene_umbenennen', name: 'Z', neu: 'q' }]), 'szene_unbekannt');
  lehntAb(() => lauf(p, [{ befehl: 'jam_szene_umbenennen', name: 'A', neu: 'x'.repeat(33) }]), 'argument_ungueltig');
  lehntAb(() => lauf(p, [{ befehl: 'jam_szene_loeschen', name: 'Z' }]), 'szene_unbekannt');
  p = lauf(p, [{ befehl: 'jam_szene_umbenennen', name: 'a', neu: 'Intro' }]).projekt;
  assert.deepEqual(szenen(p).map((s) => [s.id, s.name]), [['j1', 'Intro'], ['j2', 'B']]);
  p = lauf(p, [{ befehl: 'jam_szene_umbenennen', name: 'intro', neu: 'INTRO' }]).projekt;
  assert.equal(szenen(p)[0].name, 'INTRO', 'a case change of the own name is allowed');
  p = lauf(p, [{ befehl: 'jam_szene_loeschen', name: 'b' }]).projekt;
  assert.equal(szenen(p).length, 1);
  p = lauf(p, [{ befehl: 'jam_szene_loeschen', name: 'intro' }]).projekt;
  assert.ok(!('jam_szenen' in p.werkbank), 'an empty list removes the key');
  assert.equal(pruefeFehler(p), null);
});

test('scene commands are refused outside a module', () => {
  const p = neuesProjekt('P');
  for (const b of [{ befehl: 'jam_szene_setzen', name: 'A', spuren: { s1: STUMM } }, { befehl: 'jam_szene_loeschen', name: 'A' },
    { befehl: 'jam_szene_umbenennen', name: 'A', neu: 'B' }]) lehntAb(() => lauf(p, [b]), 'kein_werkbank');
  lehntAb(() => lauf(p, [{ befehl: 'jam_noten_setzen', clip_id: 'c1', noten: [{ beat: 0, laenge: 1, ton: 36, vel: 100 }], loop_beats: 4 }]), 'kein_werkbank');
});

test('the marker check refuses an invalid stored scene', () => {
  const gut = setzen(mitModul(), 'A').projekt;
  assert.equal(pruefeFehler(gut), null);
  const falsch = (f) => { const q = kopie(gut); f(q.werkbank); return pruefeFehler(q); };
  const s = (w) => w.jam_szenen[0];
  for (const [was, f] of [
    ['empty list', (w) => { w.jam_szenen = []; }],
    ['name too long', (w) => { s(w).name = 'x'.repeat(33); }],
    ['empty name', (w) => { s(w).name = ''; }],
    ['bad id', (w) => { s(w).id = 'x1'; }],
    ['unknown field', (w) => { s(w).zusatz = 1; }],
    ['unknown source', (w) => { s(w).spuren.s1 = { quelle: 'x' }; }],
    ['strudel without code', (w) => { s(w).spuren.s1 = { quelle: 'strudel' }; }],
    ['hand without notes', (w) => { s(w).spuren.s1 = { quelle: 'hand', noten: [], loop_takte: 4 }; }],
    ['hand note with id', (w) => { s(w).spuren.s1 = { quelle: 'hand', noten: [{ id: 'n1', beat: 0, laenge: 1, ton: 36, vel: 1 }], loop_takte: 4 }; }],
    ['hand note out of range', (w) => { s(w).spuren.s1 = { quelle: 'hand', noten: [{ beat: 0, laenge: 1, ton: 200, vel: 1 }], loop_takte: 4 }; }],
    ['bad loop_takte', (w) => { s(w).spuren.s1 = { quelle: 'hand', noten: [{ beat: 0, laenge: 1, ton: 36, vel: 1 }], loop_takte: 0 }; }],
    ['strudel with loop_takte', (w) => { s(w).spuren.s1 = { quelle: 'strudel', code: 's("bd")', loop_takte: 1 }; }],
    ['duplicate name ignoring case', (w) => { w.jam_szenen.push({ id: 'j2', name: 'a', spuren: { s1: STUMM } }); }],
    ['duplicate id', (w) => { w.jam_szenen.push({ id: 'j1', name: 'B', spuren: { s1: STUMM } }); }],
    ['17 scenes', (w) => { for (let i = 2; i <= 17; i++) w.jam_szenen.push({ id: `j${i}`, name: `N${i}`, spuren: { s1: STUMM } }); }],
    ['not a list', (w) => { w.jam_szenen = {}; }],
  ]) assert.notEqual(falsch(f), null, was);
  const ok = kopie(gut);
  ok.werkbank.jam_szenen[0].spuren.s1 = { quelle: 'strudel', code: 's("bd")' };
  ok.werkbank.jam_szenen[0].spuren.s2 = { quelle: 'hand', noten: [{ beat: 0, laenge: 1, ton: 36, vel: 100, chance: 50 }], loop_takte: 4 };
  assert.equal(pruefeFehler(ok), null, 'valid strudel and hand states');
});

test('scene state of a track', () => {
  let p = mitModul();
  const [drums, bass] = p.spuren;
  const sd = szenenStandVon(drums);
  assert.equal(sd.quelle, 'hand'); assert.equal(sd.loop_takte, 4); assert.equal(sd.noten.length, 40);
  assert.ok(sd.noten.every((n) => !('id' in n)), 'notes carry no ids');
  p = lauf(p, [{ befehl: 'clip_aus_muster', clip_id: bass.clips[0].id, code: 'note("c2 e2 g2 c3")', jam: true, ueberschreiben: true }]).projekt;
  assert.deepEqual(szenenStandVon(p.spuren[1]), { quelle: 'strudel', code: 'note("c2 e2 g2 c3")' });
  p = lauf(p, [{ befehl: 'clip_ruht', clip_id: p.spuren[1].clips[0].id, ruht: true }]).projekt;
  assert.deepEqual(szenenStandVon(p.spuren[1]), STUMM);
  const leer = kopie(p.spuren[0]); leer.clips[0].noten = [];
  assert.deepEqual(szenenStandVon(leer), STUMM);
  const ohne = kopie(p.spuren[0]); ohne.clips = [];
  assert.deepEqual(szenenStandVon(ohne), STUMM);
});

const sichern = (p, name) => lauf(p, [{ befehl: 'jam_szene_setzen', name,
  spuren: Object.fromEntries(p.spuren.map((s) => [s.id, szenenStandVon(s)])) }]).projekt;

test('klingt: a scene saved from the current state sounds; after a pattern change on one track it does not', () => {
  let p = lauf(mitModul(), [{ befehl: 'clip_aus_muster', clip_id: mitModul().spuren[1].clips[0].id, code: 'note("c2*4")', jam: true, ueberschreiben: true }]).projekt;
  p = sichern(p, 'A');
  const a = szenen(p)[0];
  assert.equal(szeneKlingt(a, p), true);
  const q = lauf(p, [{ befehl: 'clip_aus_muster', clip_id: p.spuren[1].clips[0].id, code: 'note("c2*8")', jam: true }]).projekt;
  assert.equal(szeneKlingt(a, q), false);
  const r = lauf(p, [{ befehl: 'clip_ruht', clip_id: p.spuren[0].clips[0].id, ruht: true }]).projekt;
  assert.equal(szeneKlingt(a, r), false, 'a resting track is not what the scene plays');
});

test('szenenBefehle changes exactly the tracks that differ', () => {
  let p = mitModul();
  const [drums, bass] = p.spuren;
  p = lauf(p, [{ befehl: 'clip_aus_muster', clip_id: bass.clips[0].id, code: 'note("c2*4")', jam: true, ueberschreiben: true }]).projekt;
  p = lauf(p, [{ befehl: 'spur_neu', name: 'Lead', art: 'instrument', geraet: { art: 'intern', name: 'rb338', parameter: {} } }]).projekt;
  const lead = p.spuren[2];
  const szene = { id: 'j1', name: 'A', spuren: { [drums.id]: szenenStandVon(p.spuren[0]), [bass.id]: szenenStandVon(p.spuren[1]), [lead.id]: STUMM } };
  assert.deepEqual(szenenBefehle(szene, p), [], 'nothing differs');
  const q = lauf(lauf(p, [{ befehl: 'clip_aus_muster', clip_id: bass.clips[0].id, code: 'note("e2*4")', jam: true }]).projekt,
    [{ befehl: 'clip_ruht', clip_id: drums.clips[0].id, ruht: true }]).projekt;
  const b = szenenBefehle({ ...szene, spuren: { ...szene.spuren, gibt_es_nicht: { quelle: 'strudel', code: 's("bd")' } } }, q);
  assert.deepEqual(b.map((x) => x.spurId).sort(), [drums.id, bass.id].sort(), 'two differ, the missing track is skipped');
  const bd = b.find((x) => x.spurId === bass.id).befehle, dd = b.find((x) => x.spurId === drums.id).befehle;
  assert.deepEqual(bd, [{ befehl: 'clip_aus_muster', clip_id: bass.clips[0].id, code: 'note("c2*4")', jam: true, ueberschreiben: true }]);
  assert.equal(dd.length, 2);
  assert.equal(dd[0].befehl, 'jam_noten_setzen'); assert.equal(dd[0].loop_beats, 16); assert.equal(dd[0].noten.length, 40);
  assert.deepEqual(dd[1], { befehl: 'clip_ruht', clip_id: drums.clips[0].id, ruht: false });
  assert.equal(szeneKlingt(szene, q), false);
  const r = lauf(q, b.flatMap((x) => x.befehle)).projekt;
  assert.equal(szeneKlingt(szene, r), true, 'the commands bring the scene back');
  assert.ok(!r.spuren[0].clips[0].ruht);
  const stumm = szenenBefehle({ ...szene, spuren: { [bass.id]: STUMM } }, p);
  assert.deepEqual(stumm, [{ spurId: bass.id, befehle: [{ befehl: 'clip_ruht', clip_id: bass.clips[0].id, ruht: true }] }]);
  const noch = szenenBefehle({ ...szene, spuren: { [bass.id]: STUMM } }, lauf(p, stumm[0].befehle).projekt);
  assert.deepEqual(noch, [], 'a resting track needs nothing for a silent scene');
});

test('jam_noten_setzen keeps ids of unchanged notes and removes the pattern', () => {
  let p = mitModul();
  const bass = p.spuren[1], clip = bass.clips[0];
  p = lauf(p, [{ befehl: 'clip_aus_muster', clip_id: clip.id, code: 'note("c2 e2")', jam: true, ueberschreiben: true }]).projekt;
  const alt = p.spuren[1].clips[0].noten;
  assert.ok(p.spuren[1].clips[0].muster);
  const neu = [alt[0], { beat: 3, laenge: 0.5, ton: 40, vel: 90 }].map(({ id: _i, ...n }) => n);
  const r = lauf(p, [{ befehl: 'jam_noten_setzen', clip_id: clip.id, noten: neu, loop_beats: 8 }]).projekt;
  const c = r.spuren[1].clips[0];
  assert.equal(c.loop_beats, 8);
  assert.ok(!('muster' in c));
  assert.equal(c.noten.length, 2);
  assert.equal(c.noten[0].id, alt[0].id, 'the unchanged note keeps its id');
  assert.ok(!alt.some((n) => n.id === c.noten[1].id), 'the new note has a new id');
  assert.equal(pruefeFehler(r), null);
  const q = lauf(p, [{ befehl: 'jam_noten_setzen', clip_id: clip.id, noten: neu, loop_beats: 8 }]).projekt;
  assert.equal(JSON.stringify(q), JSON.stringify(r), 'deterministic');
  lehntAb(() => lauf(p, [{ befehl: 'jam_noten_setzen', clip_id: clip.id, noten: neu, loop_beats: 0 }]), 'argument_ungueltig');
  lehntAb(() => lauf(p, [{ befehl: 'jam_noten_setzen', clip_id: clip.id, noten: neu, loop_beats: clip.laenge_beats + 1 }]), 'argument_ungueltig');
  lehntAb(() => lauf(p, [{ befehl: 'jam_noten_setzen', clip_id: clip.id, noten: [], loop_beats: 8 }]), 'argument_ungueltig');
  lehntAb(() => lauf(p, [{ befehl: 'jam_noten_setzen', clip_id: clip.id, noten: [{ beat: 0, laenge: 1, ton: 300, vel: 1 }], loop_beats: 8 }]), 'argument_ungueltig');
  lehntAb(() => lauf(p, [{ befehl: 'jam_noten_setzen', clip_id: clip.id, noten: ['x'], loop_beats: 8 }]), 'argument_ungueltig');
  lehntAb(() => lauf(p, [{ befehl: 'jam_noten_setzen', clip_id: clip.id, noten: neu }]), 'argument_ungueltig');
});

test('all scene commands undo cleanly', () => {
  const p = setzen(mitModul(), 'A').projekt;
  const vorher = JSON.stringify(ohneAbgeleitetes(p)), marker = JSON.stringify(p.werkbank);
  for (const b of [
    { befehl: 'jam_szene_setzen', name: 'B', spuren: { s1: STUMM } },
    { befehl: 'jam_szene_setzen', name: 'a', spuren: { s1: STUMM, s2: STUMM } },
    { befehl: 'jam_szene_umbenennen', name: 'A', neu: 'Z' },
    { befehl: 'jam_szene_loeschen', name: 'A' },
    { befehl: 'jam_noten_setzen', clip_id: p.spuren[1].clips[0].id, noten: [{ beat: 0, laenge: 1, ton: 36, vel: 100 }], loop_beats: 4 },
  ]) {
    const r = lauf(p, [b]);
    assert.notEqual(JSON.stringify(ohneAbgeleitetes(r.projekt)), vorher, `${b.befehl} changes the project`);
    const z = wende(r.projekt, r.zurueck);
    assert.equal(JSON.stringify(ohneAbgeleitetes(z)), vorher, `${b.befehl}: undo restores the project byte for byte`);
    assert.equal(JSON.stringify(z.werkbank), marker, `${b.befehl}: undo restores the marker byte for byte`);
    assert.equal(JSON.stringify(ohneAbgeleitetes(wende(p, r.vor))), JSON.stringify(ohneAbgeleitetes(r.projekt)), `${b.befehl}: redo gives the result`);
  }
});
