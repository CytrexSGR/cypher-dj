// A Cypher Modular track carries its own modulation list (geraet.modulation): command validation, the playback key, the file check, rack refusal;
// presets carry one and apply it (without one the track's list stays, hint modulation_unveraendert). Pure calculation: no server, no core.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';
import { pruefeGeraet } from '../project/model_check_parts.ts';
import { uebersetze } from '../project/playback.ts';
import { planeAnwendung, werteVonZiel } from '../presets/apply.ts';
import { PresetSpeicher } from '../presets/store.ts';
import { PresetFehler } from '../presets/model.ts';
import { bauen } from '../presets/register.ts';

const SLOT = { quelle: 'lfo.aus', ziel: 'f.cutoff', tiefe: 0.4 };
const SLOT2 = { quelle: 'regler:k2', ziel: 'f.reso', tiefe: -0.3, polaritaet: 'unipolar' };
const CTX = { graphKnoten: (g) => (g === 'saw' ? new Set(['lfo', 'f', 'o']) : null) };
const bk = (extra = {}, graph = 'saw') => ({ art: 'intern', name: 'bk', graph, parameter: {}, ...extra });
const spur = (id, nr, geraet) => ({ id, nr, name: `Track ${id}`, farbe: '#3b8de0', art: 'instrument', geraet, fader_db: 0, pan: 0, mute: false, solo: false, clips: [] });
const projekt = () => {
  const p = neuesProjekt('P'); p.naechste_id = { spur: 10, clip: 1, gruppe: 1 };
  p.spuren = [spur('s1', 1, bk()), spur('s2', 2, bk({ modulation: [SLOT] })), spur('s3', 3, { art: 'intern', name: 'rb338', parameter: {} })];
  return p;
};
const lauf = (p, b, o = {}) => fuehreListeAus(p, Array.isArray(b) ? b : [b], { ...CTX, ...o });
const lehntAb = (p, b, grund, teil) => assert.throws(() => lauf(p, b), (e) => e instanceof BefehlFehler && e.grund === grund && (!teil || String(e.message).includes(teil) || String(e.detail ?? '').includes(teil)), `expected ${grund}`);
const spurVon = (p, id) => p.spuren.find((s) => s.id === id);
const wied = (p) => JSON.parse(JSON.stringify(uebersetze(p, { nr: 1, audioOrdner: '/x/audio', frames: () => 96000 })));

test('spur_aendern: a list (also empty) is stored on the track; without the field the track has none', () => {
  const p = projekt();
  const a = lauf(p, { befehl: 'spur_aendern', spur_id: 's1', geraet: bk({ modulation: [SLOT, SLOT2] }) }).projekt;
  assert.deepEqual(spurVon(a, 's1').geraet.modulation, [SLOT, SLOT2]);
  const leer = lauf(p, { befehl: 'spur_aendern', spur_id: 's2', geraet: bk({ modulation: [] }) }).projekt;
  assert.deepEqual(spurVon(leer, 's2').geraet.modulation, [], 'an empty list stays an own (silent) list');
  const weg = lauf(p, { befehl: 'spur_aendern', spur_id: 's2', geraet: bk() }).projekt;
  assert.equal('modulation' in spurVon(weg, 's2').geraet, false, 'no field = the graph file list again');
  const neu = lauf(p, { befehl: 'spur_neu', art: 'instrument', name: 'N', geraet: bk({ modulation: [SLOT] }) }).projekt;
  assert.deepEqual(neu.spuren.at(-1).geraet.modulation, [SLOT]);
});

test('refusals: bad slot with its index and field, a block the graph lacks, more than 64, a rack member, an RB-338 track', () => {
  const p = projekt();
  const mit = (m) => ({ befehl: 'spur_aendern', spur_id: 's1', geraet: bk({ modulation: m }) });
  lehntAb(p, mit([SLOT, { ...SLOT, tiefe: 2 }]), 'argument_ungueltig', 'slots[1].tiefe');
  lehntAb(p, mit([{ ...SLOT, ziel: 'zz.cutoff' }]), 'argument_ungueltig', "unknown block 'zz'");
  lehntAb(p, mit('x'), 'argument_ungueltig');
  lehntAb(p, mit(Array.from({ length: 65 }, () => SLOT)), 'argument_ungueltig', '64');
  lehntAb(p, { befehl: 'spur_aendern', spur_id: 's1', geraet: { art: 'rack', glieder: [{ id: 'g1', geraet: bk({ modulation: [SLOT] }) }] } }, 'argument_ungueltig', 'rack member');
  assert.throws(() => lauf(p, { befehl: 'spur_aendern', spur_id: 's3', geraet: { art: 'intern', name: 'rb338', parameter: {}, modulation: [] } }), BefehlFehler);
  // without a graph lookup only the shape is checked
  assert.ok(fuehreListeAus(p, [mit([{ ...SLOT, ziel: 'zz.cutoff' }])]).projekt);
});

test('playback: the key rides with the track only when it has the field; a track without it is unchanged', () => {
  const p = projekt();
  const w = wied(p);
  const s1 = w.spuren.find((s) => s.nr === 1), s2 = w.spuren.find((s) => s.nr === 2);
  assert.equal('modulation' in s1, false);
  assert.deepEqual(s2.modulation, [SLOT]);
  const q = lauf(p, { befehl: 'spur_aendern', spur_id: 's2', geraet: bk({ modulation: [] }) }).projekt;
  assert.deepEqual(wied(q).spuren.find((s) => s.nr === 2).modulation, []);
});

test('the file check accepts the field on a track device and refuses a bad list and a rack member', () => {
  assert.doesNotThrow(() => pruefeGeraet(bk({ modulation: [SLOT] }), 'geraet', true));
  assert.throws(() => pruefeGeraet(bk({ modulation: [{ ...SLOT, kurve: 'zack' }] }), 'geraet', true), /modulation/);
  assert.throws(() => pruefeGeraet(bk({ modulation: [SLOT] }), 'geraet', true, true), /rack member/);
});

// ---- presets
function speicher(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'presets-mod-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  let n = 0;
  return new PresetSpeicher({ werk: path.join(d, 'werk'), nutzer: path.join(d, 'nutzer'), jetzt: () => new Date(Date.UTC(2026, 11, 3, 12, 0, n++)) });
}
const BESCHR = { art: 'bass', unterart: 'acid', charakter: ['dirty'], genre: ['acid'], einsatz: ['drop'], energie: 4, text: 'Acid line for the tests.' };
const BK = (name, extra = {}) => ({ name, geraet: 'baukasten', graph: 'saw', werte: { knob1: 0.5 }, beschreibung: BESCHR, ...extra });
const grund = (f, code) => { try { f(); } catch (e) { assert.ok(e instanceof PresetFehler, String(e)); assert.equal(e.fehler, code); return e; } return assert.fail(`expected ${code}`); };

test('a preset carries a modulation: saved, read back, refused when bad or on another device; the register hash only changes with it', (t) => {
  const s = speicher(t);
  const r = s.speichere(BK('Mod', { modulation: [SLOT, SLOT2] }));
  assert.deepEqual(s.lies('nutzer', 'baukasten', r.slug).modulation, [SLOT, SLOT2]);
  assert.equal(s.lies('nutzer', 'baukasten', s.speichere(BK('Plain')).slug).modulation, undefined, 'absent stays absent');
  assert.equal(grund(() => s.speichere(BK('Bad', { modulation: [{ ...SLOT, tiefe: 9 }] })), 'modulation_ungueltig').code, 400);
  assert.equal(grund(() => s.speichere({ name: 'Rb', geraet: 'rb338', werte: { cutoff: 1000 }, beschreibung: BESCHR, modulation: [] }), 'modulation_verboten').code, 400);
  const pfad = s.pfad('nutzer', 'baukasten', r.slug);
  const j = JSON.parse(fs.readFileSync(pfad, 'utf8')); j.modulation = [{ quelle: 'x' }];
  fs.writeFileSync(pfad, JSON.stringify(j));
  assert.equal(grund(() => s.lies('nutzer', 'baukasten', r.slug), 'preset_ungueltig').code, 409);
});

test('register: a modulation makes another sound; a preset without one keeps the old hash', (t) => {
  const s = speicher(t);
  s.speichere(BK('Plain'));
  const klang0 = bauen(s).register.eintraege.find((e) => e.name === 'Plain').klang;
  s.speichere(BK('A', { modulation: [SLOT] }));
  s.speichere(BK('B', { modulation: [SLOT2] }));
  s.speichere(BK('C', { modulation: [SLOT] }));
  const r = bauen(s);
  assert.equal(r.register.eintraege.find((e) => e.name === 'Plain').klang, klang0);
  assert.deepEqual(r.doppelt.map((d) => d.ids.sort()), [['nutzer:baukasten/a', 'nutzer:baukasten/c']]);
});

const preset = (extra = {}) => ({ id: 'nutzer:baukasten/mod', name: 'Mod', geraet: 'baukasten', graph: 'saw', werte: { knob1: 0.7 }, ...extra });
const ziel = (id) => ({ art: 'spur', spur_id: id });

test('applying: a preset with a modulation writes it into the track device in the same single undo step; one without leaves the list and says so', () => {
  const p = projekt();
  const mit = planeAnwendung(preset({ modulation: [SLOT2] }), ziel('s2'), p);
  assert.equal(mit.befehle.length, 1, 'one command = one undo step');
  assert.deepEqual(mit.befehle[0].geraet.modulation, [SLOT2]);
  assert.equal(mit.hinweise?.includes('modulation_unveraendert') ?? false, false);
  assert.deepEqual(spurVon(lauf(p, mit.befehle).projekt, 's2').geraet.modulation, [SLOT2]);

  const ohne = planeAnwendung(preset(), ziel('s2'), p);
  assert.deepEqual(ohne.befehle[0].geraet.modulation, [SLOT], 'the track list is kept, not cleared');
  assert.ok(ohne.hinweise.includes('modulation_unveraendert'));
  const keine = planeAnwendung(preset(), ziel('s1'), p);   // the track has no list: nothing to say, nothing written
  assert.equal('modulation' in keine.befehle[0].geraet, false);
  assert.equal(keine.hinweise?.includes('modulation_unveraendert') ?? false, false);
});

test('applying with an exchanged graph drops the old list (it names blocks of the old graph) and says so; the preset list is the new one', () => {
  const p = projekt();
  const tausch = planeAnwendung(preset({ graph: 'andere' }), ziel('s2'), p, undefined, { graphLaden: true });
  assert.equal('modulation' in tausch.befehle[0].geraet, false);
  assert.ok(tausch.hinweise.includes('modulation_verworfen'));
  const neu = planeAnwendung(preset({ graph: 'andere', modulation: [SLOT2] }), ziel('s2'), p, undefined, { graphLaden: true });
  assert.deepEqual(neu.befehle[0].geraet.modulation, [SLOT2]);
});

test('saving from a track carries its own list (werteVonZiel)', () => {
  const v = werteVonZiel(ziel('s2'), projekt());
  assert.deepEqual(v.modulation, [SLOT]);
  assert.equal('modulation' in werteVonZiel(ziel('s1'), projekt()), false);
});

test('rules the server checks without port tables: rate audio with ebene szene, a voice source on ebene szene', () => {
  const p = projekt();
  const mit = (m) => ({ befehl: 'spur_aendern', spur_id: 's1', geraet: bk({ modulation: m }) });
  lehntAb(p, mit([{ ...SLOT, rate: 'audio', ebene: 'szene' }]), 'argument_ungueltig', 'audio');
  lehntAb(p, mit([{ ...SLOT, quelle: 'note.velocity', ebene: 'szene' }]), 'argument_ungueltig', 'voice source');
  lehntAb(p, { befehl: 'spur_neu', art: 'instrument', name: 'N', geraet: bk({ modulation: [{ ...SLOT, rate: 'audio', ebene: 'szene' }] }) }, 'argument_ungueltig', 'szene');
  // the same slots on the voice level, or a scene slot without a voice source, stay legal
  assert.ok(lauf(p, mit([{ ...SLOT, rate: 'audio', ebene: 'stimme' }, { ...SLOT, quelle: 'note.velocity', ebene: 'stimme' }, { ...SLOT, ebene: 'szene' }])).projekt);
});

test('kern warnings file: wiedergabe-<nr>.warnungen.json becomes a per-track map; no file or a broken one is no warning', async () => {
  const { liesKernWarnungen } = await import('../areas/proj/session_playback.ts');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kernwarn-'));
  try {
    fs.writeFileSync(path.join(d, 'wiedergabe-7.warnungen.json'), JSON.stringify([{ spur: 2, grund: 'modulation_abgelehnt', meldung: 'unknown block zz' }]));
    fs.writeFileSync(path.join(d, 'wiedergabe-8.warnungen.json'), '{kaputt');
    assert.deepEqual([...liesKernWarnungen(d, 7)], [[2, { grund: 'modulation_abgelehnt', text: 'unknown block zz' }]]);
    assert.equal(liesKernWarnungen(d, 8).size, 0);
    assert.equal(liesKernWarnungen(d, 9).size, 0);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
