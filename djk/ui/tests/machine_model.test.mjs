// Groove machines S1: model types and validation (spec 3.1 to 3.4, plan S1). Pure model, no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  neuesProjekt, pruefeProjekt, PLATZ_TYPEN, TAKT_GRAPH, MASCHINEN_ZELLEN, MZ_LISTE_MAX, MZ_STROM_MAX, MZ_SCHLEIFE_MAX, MZ_WIEDERGABE_MAX,
} from '../project/model.ts';
import { livePlayer } from './support/project.mjs';
import { GRUND_TEXT } from '../http/reasons.ts';
import { pultMachineCells } from '../../contract/pult.ts';

const kopie = (x) => JSON.parse(JSON.stringify(x));
const fehler = (p) => { const u = pruefeProjekt(kopie(p)); return 'fehler' in u ? (typeof u.fehler === 'string' ? u.fehler : JSON.stringify(u.fehler)) : null; };

const spur = (id, nr, name, geraet, gruppe) => ({
  id, nr, name, farbe: '#336699', art: 'instrument', geraet, fader_db: 0, pan: 0, mute: false, solo: false, clips: [],
  ausgang: { art: 'gruppe', id: gruppe }, mzellen: Array.from({ length: MASCHINEN_ZELLEN }, () => null),
});
const RB = () => ({ art: 'intern', name: 'rb338', parameter: {} });
const BK = () => ({ art: 'intern', name: 'bk', graph: TAKT_GRAPH, parameter: {} });
const zelle = (id, extra = {}) => ({ id, name: 'A01', farbe: 1, art: 'midi', laenge_beats: 4, noten: [], ...extra });
const note = (id, extra = {}) => ({ id, beat: 0, laenge: 0.25, ton: 36, vel: 100, ...extra });

// a live project with one machine of `typ` in place 1, built by hand in front of the loop player; the player is moved to ids and numbers of its own
// (group g9, tracks s21 to s28), so that the machine has group g1 and the tracks from s1
const maschine = (typ = 'rb338') => {
  const p = livePlayer([{ typ: 'maschine', gruppe: 'g1' }, { typ: 'track' }, { typ: 'track' }, { typ: 'track' }], 'm');
  Object.assign(p.gruppen[0], { id: 'g9', nr: 9 });
  p.loopplayer = 'g9';
  p.plaetze.find((x) => x.typ === 'loops').gruppe = 'g9';
  p.spuren.forEach((s, i) => { Object.assign(s, { id: `s${21 + i}`, nr: 21 + i }); s.ausgang.id = 'g9'; });
  p.naechste_id = { ...p.naechste_id, spur: 29, gruppe: 10 };
  p.gruppen.unshift({ id: 'g1', nr: 1, name: 'MASCHINE 1', farbe: '#8a8f98', fader_db: 0, pan: 0, mute: false, solo: false, gefaltet: false,
    maschine: { typ, raster: 'takt' } });
  p.spuren.unshift(...(typ === 'rb338'
    ? [spur('s1', 1, 'M1.1', RB(), 'g1')]
    : Array.from({ length: 16 }, (_, i) => spur(`s${i + 1}`, i + 1, `M1.${i + 1}`, BK(), 'g1'))));
  return p;
};
const mut = (typ, f) => { const p = maschine(typ); f(p); return fehler(p); };

test('a valid rb338 and takt16 machine pass, with cells', () => {
  for (const typ of ['rb338', 'takt16']) {
    const p = maschine(typ);
    p.gruppen[0].maschine = { typ, raster: 'ende', swing: 62, perform: true, laenge_steps: 16 };
    p.spuren[0].mzellen[0] = zelle('z1', {
      tempo_faktor: 0.5, noten: [note('n1', { bed: '2:4' }), note('n2', { beat: 1, retrig: { rate: 4, vfad: -10 } }), note('n3', { beat: 2, bed: '!fill', wdh: 3 })],
      zeilen: { 36: { euklid: { p1: 4, p2: 3, r1: 0, r2: -2, tro: 0, op: 'xor' } } },
      regler: typ === 'rb338' ? { cutoff: 0.3 } : { k1: 0.5, k64: 1 },
    });
    assert.equal(fehler(p), null);
  }
  assert.ok(PLATZ_TYPEN.includes('maschine'));
});

test('group rules: type, grid, swing, perform, laenge_steps', () => {
  assert.match(mut('rb338', (p) => { p.gruppen[0].maschine.typ = 'x'; }), /rb338/);
  assert.match(mut('rb338', (p) => { p.gruppen[0].maschine.raster = 'x'; }), /raster/);
  assert.match(mut('rb338', (p) => { p.gruppen[0].maschine.swing = 50; }), /swing/);
  assert.match(mut('rb338', (p) => { p.gruppen[0].maschine.swing = 81; }), /swing/);
  assert.match(mut('rb338', (p) => { p.gruppen[0].maschine.perform = false; }), /perform/);
  assert.match(mut('rb338', (p) => { p.gruppen[0].maschine.laenge_steps = 1; }), /laenge_steps/);
  assert.match(mut('rb338', (p) => { p.gruppen[0].maschine.laenge_steps = 129; }), /laenge_steps/);
  assert.match(mut('rb338', (p) => { p.gruppen[0].maschine.laenge_steps = 2.5; }), /laenge_steps/);
  assert.match(mut('rb338', (p) => { p.gruppen[0].maschine.extra = 1; }), /extra/);
  assert.match(mut('rb338', (p) => { delete p.live; }), /live container/);
});

test('a machine excludes seq, loopdeck, modul and strudel (and vice versa)', () => {
  assert.match(mut('rb338', (p) => { p.gruppen[0].seq = { schema: 2, platz: 1 }; }), /not several|not both/);
  assert.match(mut('rb338', (p) => { p.gruppen[0].loopdeck = { raster: 'takt' }; }), /not several/);
  assert.match(mut('rb338', (p) => { p.gruppen[0].strudel = {}; }), /not several/);
  assert.match(mut('rb338', (p) => { p.gruppen[0].modul = { x: 1 }; }), /./);
  assert.match(mut('rb338', (p) => { p.gruppen[0].ausgang = { art: 'gruppe', id: 'g1' }; }), /./);
});

test('the place type maschine needs a machine group', () => {
  assert.match(mut('rb338', (p) => { delete p.gruppen[0].maschine; delete p.spuren[0].mzellen; }), /not a maschine group/);
  assert.match(mut('rb338', (p) => { p.plaetze[1] = { typ: 'maschine', gruppe: 'g1' }; }), /already sits/);
});

test('fixed layout: member count, instrument, device, graph, names, mzellen', () => {
  // an rb338 machine has one or two unit tracks (task 1); a third is refused
  assert.equal(mut('rb338', (p) => { p.spuren.push(spur('s2', 2, 'M1.2', RB(), 'g1')); }), null);
  assert.match(mut('rb338', (p) => {
    p.spuren.push(spur('s2', 2, 'M1.2', RB(), 'g1'), spur('s3', 3, 'M1.3', RB(), 'g1'));
  }), /1 or 2 member tracks/);
  assert.match(mut('takt16', (p) => { p.spuren.splice(15, 1); }), /exactly 16 member/);   // the last machine track; the player's follow
  assert.match(mut('rb338', (p) => { p.spuren[0].geraet = BK(); }), /rb338/);
  assert.match(mut('takt16', (p) => { p.spuren[3].geraet = RB(); }), /takt-stimme/);
  assert.match(mut('takt16', (p) => { p.spuren[3].geraet.graph = 'andere'; }), /takt-stimme/);
  assert.match(mut('rb338', (p) => { p.spuren[0].name = 'Bass'; }), /name A\.1/);
  assert.match(mut('takt16', (p) => { p.spuren[2].name = 'M1.9'; }), /name A\.3/);
  assert.match(mut('rb338', (p) => { delete p.spuren[0].mzellen; }), /no mzellen/);
  assert.match(mut('rb338', (p) => { p.spuren[0].mzellen.pop(); }), /16 entries/);
  assert.match(mut('rb338', (p) => { p.spuren[0].clips = [{ id: 'c1', art: 'midi', name: 'c', start_beat: 0, laenge_beats: 4, noten: [] }]; }), /holds cells only/);
  assert.match(mut('rb338', (p) => { p.spuren[0].art = 'audio'; }), /./);
});

test('mzellen only on a track of a machine group', () => {
  const p = maschine('rb338');
  p.spuren.push({ ...kopie(p.spuren[0]), id: 's9', nr: 9, name: 'frei' });
  delete p.spuren.at(-1).ausgang;
  assert.match(fehler(p), /only on a track of a machine group/);
});

test('cell rules', () => {
  const m = (z) => mut('rb338', (p) => { p.spuren[0].mzellen[2] = z; });
  assert.equal(m(zelle('z1')), null);
  assert.match(m(zelle('z1', { art: 'loop' })), /midi/);
  for (const l of [0.25, 32.25, 1.1]) assert.match(m(zelle('z1', { laenge_beats: l })), /laenge_beats/);
  assert.equal(m(zelle('z1', { laenge_beats: 0.5 })), null);
  assert.equal(m(zelle('z1', { laenge_beats: 32 })), null);
  for (const f of [1, 0.3, 4]) assert.match(m(zelle('z1', { tempo_faktor: f })), /tempo_faktor/);
  for (const f of [1 / 8, 1 / 4, 1 / 2, 3 / 4, 3 / 2, 2]) assert.equal(m(zelle('z1', { tempo_faktor: f })), null);
  assert.match(m(zelle('z1', { noten: [note('n1', { beat: 4 })] })), /not inside the cell/);
  assert.match(m(zelle('z1', { noten: [note('n1'), note('n1')] })), /doppelt/);
  assert.match(m(zelle('z1', { regler: { k1: 0.5 } })), /unknown knob/);
  assert.match(m(zelle('z1', { regler: { cutoff: 1.5 } })), /cutoff/);
  assert.match(m(zelle('z1', { zusatz: 1 })), /zusatz/);
  assert.match(mut('rb338', (p) => { p.spuren[0].mzellen[0] = zelle('z1'); p.spuren[0].mzellen[1] = zelle('z1'); }), /duplicate/);
  const t = mut('takt16', (p) => { p.spuren[0].mzellen[0] = zelle('z1', { regler: { k65: 0.5 } }); });
  assert.match(t, /unknown knob/);
  assert.match(mut('takt16', (p) => { p.spuren[0].mzellen[0] = zelle('z1', { regler: { cutoff: 0.5 } }); }), /unknown knob/);
});

test('machine rows: swing, schritte and richtung refused, euclid bounded by the cell length', () => {
  const m = (zeilen) => mut('rb338', (p) => { p.spuren[0].mzellen[0] = zelle('z1', { zeilen }); });
  const eu = (x) => ({ p1: 4, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or', ...x });
  assert.match(m({ 36: { swing: 60 } }), /argument_ungueltig.*machine cell/);
  assert.match(m({ 36: { schritte: 8 } }), /argument_ungueltig/);
  assert.match(m({ 36: { richtung: 'pendel' } }), /argument_ungueltig/);
  assert.equal(m({ 36: { euklid: eu({ p1: 16 }) } }), null);   // 4 beats = 16 steps
  assert.match(m({ 36: { euklid: eu({ p1: 17 }) } }), /p1/);
  assert.match(m({ 36: { euklid: eu({ p2: -1 }) } }), /p2/);
  assert.match(m({ 36: { euklid: eu({ r1: 128 }) } }), /r1/);
  assert.match(m({ 36: { euklid: eu({ tro: -128 }) } }), /tro/);
  assert.match(m({ 36: { euklid: eu({ r2: 1.5 }) } }), /r2/);
  assert.match(m({ 36: { euklid: eu({ op: 'nand' }) } }), /op/);
  assert.match(m({ 36: { euklid: { p1: 1 } } }), /euklid/);
});

test('note extensions: bed, retrig, exclusivity (machine cells and MIDI clips)', () => {
  const m = (n) => mut('rb338', (p) => { p.spuren[0].mzellen[0] = zelle('z1', { noten: [note('n1', n)] }); });
  for (const b of ['pre', '!pre', 'nei', '!nei', '1st', '!1st', 'lst', '!lst', 'fill', '!fill', '1:1', '3:8', '!8:8', '2:2']) assert.equal(m({ bed: b }), null, b);
  for (const b of ['', 'x', '0:2', '3:2', '1:9', '!!fill', 'a:b', 'FILL', 5]) assert.match(m({ bed: b }), /bed/, String(b));
  assert.equal(m({ retrig: { rate: 0, vfad: -64 } }), null);
  assert.equal(m({ retrig: { rate: 16, vfad: 64 } }), null);
  assert.match(m({ retrig: { rate: 17, vfad: 0 } }), /rate/);
  assert.match(m({ retrig: { rate: 1.5, vfad: 0 } }), /rate/);
  assert.match(m({ retrig: { rate: 1, vfad: 65 } }), /vfad/);
  assert.match(m({ retrig: { rate: 1 } }), /vfad/);
  assert.match(m({ retrig: { rate: 1, vfad: 0 }, wdh: 2 }), /argument_ungueltig.*exclude/);
  // on an ordinary MIDI clip
  const p = neuesProjekt('c');
  p.spuren = [{ id: 's1', nr: 1, name: 'Synth', farbe: '#336699', art: 'instrument', geraet: RB(), fader_db: 0, pan: 0, mute: false, solo: false,
    clips: [{ id: 'c1', art: 'midi', name: 'c', start_beat: 0, laenge_beats: 4, noten: [note('n1', { bed: '1:2', retrig: { rate: 2, vfad: 3 } })],
      zeilen: { 36: { euklid: { p1: 4, p2: 4, r1: 0, r2: 0, tro: 0, op: 'and' } } } }] }];
  assert.equal(fehler(p), null);
  p.spuren[0].clips[0].noten[0].wdh = 2;
  assert.match(fehler(p), /exclude/);
  p.spuren[0].clips[0].noten[0] = note('n1', { bed: '9:9' });
  assert.match(fehler(p), /bed/);
  p.spuren[0].clips[0].noten[0] = note('n1');
  p.spuren[0].clips[0].zeilen[36].euklid.p1 = 17;   // L = 16 steps of the 4 beat clip
  assert.match(fehler(p), /p1/);
});

test('a machine is not a loop deck: mzellen is not zellen', () => {
  assert.match(mut('rb338', (p) => { p.spuren[0].zellen = []; }), /./);
});

test('new reasons have English texts', () => {
  for (const g of ['maschine_fehlt', 'zu_viele_durchlaeufe', 'zu_viele_ereignisse']) assert.match(GRUND_TEXT[g], /^[a-z]/, g);
});

test('the MZ_* constants equal ARR_MZ_* of the core header', () => {
  const h = readFileSync(new URL('../../core/include/cypherdj/arr_mz_limits.h', import.meta.url), 'utf8');
  const kern = (n) => Number(new RegExp(`constexpr int ${n}\\s*=\\s*(\\d+);`).exec(h)?.[1]);
  assert.equal(MZ_LISTE_MAX, kern('ARR_MZ_LISTE_MAX'));
  assert.equal(MZ_STROM_MAX, kern('ARR_MZ_STROM_MAX'));
  assert.equal(MZ_SCHLEIFE_MAX, kern('ARR_MZ_SCHLEIFE_MAX'));
  assert.equal(MZ_WIEDERGABE_MAX, kern('ARR_MZ_WIEDERGABE_MAX'));
  assert.ok(Number.isFinite(kern('ARR_MZ_LISTE_MAX')), 'reader blind: arr_mz_limits.h not parsed');
});

test('ARR_MZELLEN of the core header is the machine cell count of the source', () => {
  const h = readFileSync(new URL('../../core/include/cypherdj/arr_mz_limits.h', import.meta.url), 'utf8');
  if (/constexpr int ARR_MZELLEN = PULT_MACHINE_CELLS;/.test(h)) assert.equal(MASCHINEN_ZELLEN, pultMachineCells);
  else assert.equal(MASCHINEN_ZELLEN, Number(/constexpr int ARR_MZELLEN\s*=\s*(\d+);/.exec(h)?.[1]));
});
