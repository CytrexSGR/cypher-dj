// The tempo map: the project field `tempo_karte`, its checker, the commands tempo_karte_setzen, tempo_punkt, tempo_punkt_weg and the time operations.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { neuesProjekt, pruefeFehler } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { Verlauf, aendere, rueckgaengig, wiederholen } from '../project/history.ts';
import { tempoKarteFehler } from '../project/tempo_map_model.ts';
import { ohneNoten } from '../areas/proj/session_helpers.ts';
import { kopie, tmpOrdner } from './support/project.mjs';

const lauf = (p, ...b) => fuehreListeAus(kopie(p), b);
const grund = (p, b) => { try { fuehreListeAus(kopie(p), [b]); return null; } catch (e) { return e.grund; } };
const detail = (p, b) => { try { fuehreListeAus(kopie(p), [b]); return null; } catch (e) { return e.detail; } };
const GERAET = { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} };
const NOTE = { beat: 3, laenge: 0.5, ton: 72, vel: 80 };
const midi = (start, laenge = 16) => ({ befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: start, laenge_beats: laenge, noten: [NOTE] });
const punkt = (beat, bpm, extra = {}) => ({ befehl: 'tempo_punkt', beat, bpm, ...extra });
const mitClips = () => lauf(lauf(neuesProjekt('x'), { befehl: 'spur_neu', art: 'instrument', name: 'Lead', geraet: GERAET }).projekt, midi(0), midi(32)).projekt;

test('a project without the field saves byte-identical and the field stays absent', () => {
  const p = neuesProjekt('x');
  assert.equal(JSON.stringify(p).includes('tempo_karte'), false);
  assert.equal(JSON.stringify(kopie(p)), JSON.stringify(p));
  assert.equal(pruefeFehler(kopie(p)), null);
  const a = lauf(p, punkt(64, 140)).projekt;
  const b = lauf(a, { befehl: 'tempo_punkt_weg', beat: 64 }).projekt;
  assert.equal('tempo_karte' in b, false);
  assert.equal(JSON.stringify({ ...b, rev: 0 }), JSON.stringify({ ...p, rev: 0 }));
});

test('tempo_punkt inserts sorted, replaces on the same beat, rampe_beats is optional', () => {
  const p = neuesProjekt('x');
  const a = lauf(p, punkt(64, 140), punkt(32, 128, { rampe_beats: 8 })).projekt;
  assert.deepEqual(a.tempo_karte, [{ beat: 32, bpm: 128, rampe_beats: 8 }, { beat: 64, bpm: 140 }]);
  const b = lauf(a, punkt(64, 150, { rampe_beats: 4 })).projekt;
  assert.deepEqual(b.tempo_karte, [{ beat: 32, bpm: 128, rampe_beats: 8 }, { beat: 64, bpm: 150, rampe_beats: 4 }]);
  const c = lauf(b, punkt(64, 150)).projekt;
  assert.deepEqual(c.tempo_karte[1], { beat: 64, bpm: 150 }, 'replacing without rampe_beats makes it a step again');
  assert.equal(pruefeFehler(c), null);
  assert.equal(c.tempo_bpm, p.tempo_bpm, 'tempo_setzen stays the base tempo');
});

test('tempo_karte_setzen replaces the whole map; [] removes it', () => {
  const p = lauf(neuesProjekt('x'), punkt(8, 100)).projekt;
  const a = lauf(p, { befehl: 'tempo_karte_setzen', eintraege: [{ beat: 16, bpm: 130 }, { beat: 4, bpm: 90, rampe_beats: 4 }] }).projekt;
  assert.deepEqual(a.tempo_karte, [{ beat: 4, bpm: 90, rampe_beats: 4 }, { beat: 16, bpm: 130 }]);
  const b = lauf(a, { befehl: 'tempo_karte_setzen', eintraege: [] }).projekt;
  assert.equal('tempo_karte' in b, false);
});

test('tempo_punkt_weg removes an entry; an unknown beat is tempo_punkt_unbekannt', () => {
  const p = lauf(neuesProjekt('x'), punkt(8, 100), punkt(16, 120)).projekt;
  assert.deepEqual(lauf(p, { befehl: 'tempo_punkt_weg', beat: 8 }).projekt.tempo_karte, [{ beat: 16, bpm: 120 }]);
  assert.equal(grund(p, { befehl: 'tempo_punkt_weg', beat: 9 }), 'tempo_punkt_unbekannt');
});

test('bad values, the 32nd entry and an overlap are refused with their reasons', () => {
  const p = neuesProjekt('x');
  for (const b of [punkt(-1, 120), punkt(100001, 120), punkt(8, 10), punkt(8, 1000), punkt(8, 'x'), punkt(8, 120, { rampe_beats: 0.5 }),
    { befehl: 'tempo_punkt', bpm: 120 }, { befehl: 'tempo_punkt', beat: 8 }, { befehl: 'tempo_karte_setzen', eintraege: 'x' },
    { befehl: 'tempo_karte_setzen', eintraege: [{ beat: 8, bpm: 120, zzz: 1 }] }, { befehl: 'tempo_karte_setzen', eintraege: [{ beat: 8, bpm: 120 }, { beat: 8, bpm: 130 }] }]) {
    assert.equal(grund(p, b), 'argument_ungueltig', JSON.stringify(b));
  }
  const voll = lauf(p, { befehl: 'tempo_karte_setzen', eintraege: Array.from({ length: 31 }, (_, i) => ({ beat: i * 4, bpm: 100 + i })) }).projekt;
  assert.equal(voll.tempo_karte.length, 31);
  assert.equal(grund(voll, punkt(200, 120)), 'tempo_karte_zu_viele');
  assert.equal(lauf(voll, punkt(8, 130)).projekt.tempo_karte.length, 31, 'replacing on a used beat is no 32nd entry');
  assert.equal(grund(lauf(p, punkt(8, 100)).projekt, punkt(12, 130, { rampe_beats: 8 })), null, 'a ramp that runs to the end of the song is fine');
  const q = lauf(p, punkt(16, 140)).projekt;
  assert.equal(grund(q, punkt(8, 100, { rampe_beats: 16 })), 'tempo_ueberlappung', 'a ramp that ends after the next entry');
  assert.equal(grund(q, punkt(8, 100, { rampe_beats: 8 })), null, 'a ramp that ends exactly on the next entry');
  assert.equal(grund(lauf(p, punkt(8, 100, { rampe_beats: 8 })).projekt, punkt(12, 130)), 'tempo_ueberlappung', 'an entry inside the previous ramp');
});

test('the checker names each rule', () => {
  const ok = [{ beat: 0, bpm: 120 }, { beat: 8, bpm: 130, rampe_beats: 4 }];
  assert.equal(tempoKarteFehler(ok, 100000), null);
  const falsch = [[], 'x', {}, [1], [null], [[]], [{ beat: 8, bpm: 120 }, { beat: 8, bpm: 130 }], [{ beat: 8, bpm: 120 }, { beat: 4, bpm: 130 }],
    [{ beat: -1, bpm: 120 }], [{ beat: 100001, bpm: 120 }], [{ beat: NaN, bpm: 120 }], [{ beat: 8, bpm: 10 }], [{ beat: 8, bpm: 1000 }], [{ beat: 8 }], [{ bpm: 120 }],
    [{ beat: 8, bpm: 120, rampe_beats: 0.5 }], [{ beat: 8, bpm: 120, rampe_beats: 'x' }], [{ beat: 8, bpm: 120, extra: 1 }],
    [{ beat: 8, bpm: 120, rampe_beats: 8 }, { beat: 12, bpm: 130 }], Array.from({ length: 32 }, (_, i) => ({ beat: i, bpm: 120 }))];
  for (const x of falsch) assert.match(String(tempoKarteFehler(x, 100000)), /tempo_karte/, JSON.stringify(x).slice(0, 80));
  const p = neuesProjekt('x');
  assert.equal(pruefeFehler({ ...p, tempo_karte: ok }), null);
  assert.match(String(pruefeFehler({ ...p, tempo_karte: [] })), /tempo_karte/);
  assert.match(String(pruefeFehler({ ...p, tempo_karte: [{ beat: 8, bpm: 1000 }] })), /tempo_karte/);
  assert.match(String(pruefeFehler({ ...p, tempo_karte: ok, live: true, plaetze: [{ typ: 'track' }, { typ: 'track' }, { typ: 'track' }, { typ: 'track' }] })), /tempo_karte/);
});

test('every map command is one undo step, and redo brings it back', (t) => {
  const v = new Verlauf(path.join(tmpOrdner(t), 'undo.jsonl'), { zeitgeber: false });
  const p = neuesProjekt('x');
  const a = aendere(v, p, [punkt(8, 100), punkt(16, 120)], { quelle: 'andreas', label: 'Map' });
  const b = aendere(v, a.projekt, [{ befehl: 'tempo_punkt_weg', beat: 8 }], { quelle: 'andreas', label: 'Drop' });
  const c = aendere(v, b.projekt, [{ befehl: 'tempo_karte_setzen', eintraege: [{ beat: 4, bpm: 90 }] }], { quelle: 'andreas', label: 'Set' });
  const u1 = rueckgaengig(v, c.projekt, { quelle: 'andreas' }).projekt;
  assert.deepEqual(u1.tempo_karte, [{ beat: 16, bpm: 120 }]);
  const u2 = rueckgaengig(v, u1, { quelle: 'andreas' }).projekt;
  assert.deepEqual(u2.tempo_karte, [{ beat: 8, bpm: 100 }, { beat: 16, bpm: 120 }]);
  const u3 = rueckgaengig(v, u2, { quelle: 'andreas' }).projekt;
  assert.equal('tempo_karte' in u3, false);
  const r = wiederholen(v, u3, { quelle: 'andreas' }).projekt;
  assert.deepEqual(r.tempo_karte, a.projekt.tempo_karte);
});

test('a freeze is dropped when the map changes, kept when it does not', () => {
  const p0 = lauf(lauf(neuesProjekt('x'), { befehl: 'spur_neu', art: 'instrument', name: 'Surge', geraet: { art: 'wirt' } }).projekt, midi(0)).projekt;
  const mitFreeze = (p) => { const q = kopie(p); q.spuren[0].freeze = { datei: 'f.wav', frames: 10, kennung: 1, sha256: 'a'.repeat(64) }; return q; };
  const p = mitFreeze(p0);
  assert.equal(pruefeFehler(p), null);
  assert.equal(lauf(p, punkt(8, 100)).projekt.spuren[0].freeze, null, 'new map');
  const m = mitFreeze(lauf(p0, punkt(8, 100)).projekt);
  assert.equal(lauf(m, punkt(8, 101)).projekt.spuren[0].freeze, null, 'changed entry');
  assert.equal(lauf(m, { befehl: 'tempo_punkt_weg', beat: 8 }).projekt.spuren[0].freeze, null, 'removed map');
  assert.notEqual(lauf(m, { befehl: 'marker_setzen', beat: 4, name: 'M' }).projekt.spuren[0].freeze, null, 'an unrelated change keeps it');
});

test('time operations move the entries like markers', () => {
  const p = lauf(mitClips(), { befehl: 'tempo_karte_setzen', eintraege: [{ beat: 16, bpm: 100 }, { beat: 24, bpm: 130, rampe_beats: 4 }, { beat: 28, bpm: 90 }] }).projekt;
  const a = lauf(p, { befehl: 'zeit_einfuegen', beat: 20, beats: 8 }).projekt;
  assert.deepEqual(a.tempo_karte, [{ beat: 16, bpm: 100 }, { beat: 32, bpm: 130, rampe_beats: 4 }, { beat: 36, bpm: 90 }]);
  const b = lauf(p, { befehl: 'zeit_einfuegen', beat: 16, beats: 4 }).projekt;
  assert.equal(b.tempo_karte[0].beat, 20, 'an entry on the insert beat moves later');
  const c = lauf(p, { befehl: 'zeit_entfernen', beat: 20, beats: 8 }).projekt;
  assert.deepEqual(c.tempo_karte, [{ beat: 16, bpm: 100 }, { beat: 20, bpm: 90 }], 'the entry inside the removed time goes, the one on the end lands on the beat');
  assert.equal(pruefeFehler(c), null);
  const d = lauf(p, { befehl: 'zeit_entfernen', beat: 16, beats: 16 }).projekt;
  assert.equal('tempo_karte' in d, false, 'the last entries go with the time: the field goes');
});

test('a time operation that breaks the map is refused with tempo_karte and the entry in the detail', () => {
  // the ramp at 16 (8 beats) ends on the entry at 24; removing 4 beats inside 18..22 drops nothing but pulls entry 24 to 20: the ramp then overlaps
  const p = lauf(mitClips(), { befehl: 'tempo_karte_setzen', eintraege: [{ beat: 16, bpm: 100, rampe_beats: 8 }, { beat: 24, bpm: 130 }] }).projekt;
  const b = { befehl: 'zeit_entfernen', beat: 17, beats: 4 };
  assert.equal(grund(p, b), 'tempo_karte');
  assert.match(String(detail(p, b)), /tempo_karte\[1\]|beat 24|beat 20/);
  const q = lauf(mitClips(), { befehl: 'tempo_karte_setzen', eintraege: [{ beat: 99990, bpm: 100 }] }).projekt;
  assert.equal(grund(q, { befehl: 'zeit_einfuegen', beat: 16, beats: 20 }), 'zu_gross');
});

test('proj_lage view shows tempo_karte as stored', () => {
  const p = lauf(neuesProjekt('x'), punkt(8, 100), punkt(16, 120, { rampe_beats: 4 })).projekt;
  assert.deepEqual(ohneNoten(p).tempo_karte, p.tempo_karte);
});
