// Machine S6.3b: locks, kits and linked clips as a command list (pure; the list is run on a fresh production project).
import test from 'node:test';
import assert from 'node:assert/strict';
import { kitVerlauf, ketteZuAbschnitten, maschineZuArrangement } from '../project/machine_arrangement.ts';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { uebersetze } from '../project/playback.ts';

const rastend = () => new Set([0, 1, 2, 3, 4, 5, 6, 7]);
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const live = () => { const p = neuesProjekt('x'); p.live = true; p.plaetze = [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]; return p; };
const note = (beat, laenge, ton, vel = 100, extra = {}) => ({ beat, laenge, ton, vel, ...extra });
const zelle = (noten, extra = {}) => ({ name: 'A', farbe: 1, art: 'midi', laenge_beats: 4, noten, ...extra });
const vier = (ton = 36) => [0, 1, 2, 3].map((b) => note(b, 0.5, ton));
// a machine of `typ` on place 1 of a live project; cells: {track index: {slot: cell}}
function quelle(typ, zellen, extra = {}) {
  let p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ });
  const g = p.gruppen.find((x) => x.maschine);
  const sp = p.spuren.filter((s) => s.ausgang?.id === g.id);
  for (const [t, slots] of Object.entries(zellen)) {
    for (const [slot, z] of Object.entries(slots)) p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: sp[t].id, slot: Number(slot), zelle: z });
  }
  const g2 = p.gruppen.find((x) => x.maschine);
  Object.assign(g2.maschine, extra);
  return { maschine: g2.maschine, spuren: p.spuren.filter((s) => s.ausgang?.id === g2.id), name: 'Live M1' };
}
const ziel = () => neuesProjekt('arr');
const bauen = (q, kette, o = {}, z = ziel()) => {
  const abs = ketteZuAbschnitten(q.maschine, q.spuren, kette);
  const r = maschineZuArrangement(z, q, abs, { rastend, ...o });
  const p = fuehreListeAus(z, r.befehle).projekt;
  return { ...r, p };
};
const spurVon = (p, name) => p.spuren.find((s) => s.name === name);
const kurve = (c, ziel) => c.huellkurven?.find((h) => h.ziel === ziel);

test('lock 0.8 on a knob with base 0.5: point 0.3 at each hit', () => {
  const q = quelle('takt16', { 0: { 1: zelle(vier().map((n) => n), { huellkurven: [{ ziel: 'geraet.k1', punkte: [{ beat: 0, wert: 0.8 }] }] }) } });
  const { p } = bauen(q, [1]);
  const c = spurVon(p, 'T1').clips[0];
  const k = kurve(c, 'geraet.k1');
  assert.ok(k);
  assert.deepEqual(k.punkte.map((x) => [x.beat, x.wert]), [[0, 0.3], [1, 0.3], [2, 0.3], [3, 0.3]]);
  assert.doesNotThrow(() => pruefeProjekt(p));
});

test('kit 0.2 on pattern 1, pattern 2 without kit: both windows carry -0.3', () => {
  const q = quelle('takt16', { 0: { 1: zelle(vier(), { regler: { k1: 0.2 } }), 2: zelle(vier(40)) } });
  const { p } = bauen(q, [1, 2]);
  const cl = spurVon(p, 'T1').clips;
  assert.equal(cl.length, 2);
  for (const c of cl) assert.deepEqual(kurve(c, 'geraet.k1').punkte, [{ beat: 0, wert: -0.3 }]);
});

test('perform: no kit envelopes', () => {
  const q = quelle('takt16', { 0: { 1: zelle(vier(), { regler: { k1: 0.2 } }) } }, { perform: true });
  assert.deepEqual(kitVerlauf(q.maschine, q.spuren, [{ muster: 1, beats: 4, fill: [] }])[0], [{}]);
  const { p } = bauen(q, [1]);
  assert.equal(spurVon(p, 'T1').clips[0].huellkurven, undefined);
});

test('RB-338 decay constant over the chain: track parameter; changing: first value plus hint', () => {
  const q1 = quelle('rb338', { 0: { 1: zelle(vier(), { regler: { decay: 0.3 } }), 2: zelle(vier(40)) } });
  const a = bauen(q1, [1, 2]);
  assert.equal(spurVon(a.p, 'RB1').geraet.parameter.decay, 0.3);
  assert.ok(!a.bericht.hinweise.some((h) => h.includes('decay')));
  assert.equal(spurVon(a.p, 'RB1').clips[0].huellkurven, undefined);
  const q2 = quelle('rb338', { 0: { 1: zelle(vier()), 2: zelle(vier(40), { regler: { decay: 0.8 } }) } });
  const b = bauen(q2, [1, 2]);
  const base = spurVon(b.p, 'RB1').geraet.parameter?.decay;
  assert.ok(b.bericht.hinweise.some((h) => /^RB1: decay changes across the sequence \(0\.\d\d \.\. 0\.80\); the arrangement holds 0\.\d\d$/.test(h)), b.bericht.hinweise.join('|'));
  assert.ok(base === undefined || base < 0.8);
  // an RB knob with an envelope target becomes a relative constant
  const q3 = quelle('rb338', { 0: { 1: zelle(vier(), { regler: { cutoff: 0.9 } }) } });
  const c = bauen(q3, [1]);
  assert.ok(kurve(spurVon(c.p, 'RB1').clips[0], 'geraet.cutoff').punkte[0].wert > 0);
});

test('chain 1 1 2 1: 4 clips, pattern-1 clips linked in one verbund, equal note ids', () => {
  const q = quelle('takt16', { 0: { 1: zelle(vier()), 2: zelle(vier(40)) } });
  const { p, bericht } = bauen(q, [1, 1, 2, 1]);
  const cl = spurVon(p, 'T1').clips;
  assert.equal(cl.length, 4);
  assert.equal(cl[0].verbund, cl[1].verbund);
  assert.equal(cl[0].verbund, cl[3].verbund);
  assert.notEqual(cl[0].verbund, undefined);
  assert.equal(cl[2].verbund, undefined);
  assert.deepEqual(cl[0].noten.map((n) => n.id), cl[3].noten.map((n) => n.id));
  assert.deepEqual(bericht.spuren, [{ name: 'T1', clips: 4, verbunde: 1 }]);
  assert.equal(bericht.beats, 16);
  assert.doesNotThrow(() => pruefeProjekt(p));
});

test('fill in window 2 only: window 2 is not linked with 1 and 4', () => {
  const q = quelle('takt16', { 0: { 1: zelle([note(0, 0.25, 36, 100, { bed: '!fill' }), note(0, 0.25, 40, 100, { bed: 'fill' })], { laenge_beats: 1 }) } }, { laenge_steps: 16 });
  const abs = ketteZuAbschnitten(q.maschine, q.spuren, [1, 1, 1, 1]);
  abs[1].fill = [[0, 4]];
  const r = maschineZuArrangement(ziel(), q, abs, { rastend });
  const p = fuehreListeAus(ziel(), r.befehle).projekt;
  const cl = spurVon(p, 'T1').clips;
  assert.equal(cl.length, 4);
  assert.equal(cl[0].verbund, cl[3].verbund);
  assert.notEqual(cl[0].verbund, undefined);
  assert.equal(cl[1].verbund, undefined);
  assert.notDeepEqual(cl[1].noten.map((n) => n.ton), cl[0].noten.map((n) => n.ton));
});

test('gruppe_id reuse adds clips to the named tracks', () => {
  const q = quelle('takt16', { 0: { 1: zelle(vier()) } });
  const a = bauen(q, [1]);
  const g = a.p.gruppen.find((x) => x.name === a.bericht.gruppe_name);
  assert.equal(a.bericht.gruppe_name, 'TAKT-16 Live M1');
  const b = maschineZuArrangement(a.p, q, ketteZuAbschnitten(q.maschine, q.spuren, [1]), { rastend, ab_beat: 16, gruppe_id: g.id });
  const p2 = fuehreListeAus(a.p, b.befehle).projekt;
  assert.equal(p2.spuren.length, 1);
  assert.deepEqual(spurVon(p2, 'T1').clips.map((c) => c.start_beat), [0, 16]);
  assert.equal(p2.gruppen.length, 1);
});

test('takt16 with 3 sounding tracks: 3 tracks created, 13 listed as silent', () => {
  const q = quelle('takt16', { 0: { 1: zelle(vier()) }, 3: { 1: zelle(vier(38)) }, 9: { 1: zelle(vier(42)) } });
  const { p, bericht } = bauen(q, [1]);
  assert.deepEqual(p.spuren.map((s) => s.name), ['T1', 'T4', 'T10']);
  assert.equal(bericht.stumm.length, 13);
  assert.ok(bericht.stumm.includes('T2') && !bericht.stumm.includes('T4'));
  assert.ok(!bericht.hinweise.includes('live knob turns are not part of the arrangement'));
});

test('the run on a production project translates, relative lanes exist; errors keep their reason', () => {
  const q = quelle('takt16', { 0: { 1: zelle(vier(), { huellkurven: [{ ziel: 'geraet.k2', punkte: [{ beat: 0, wert: 0.9 }] }], regler: { k3: 0.1 } }) } });
  const { p } = bauen(q, [1, 1]);
  const w = uebersetze(p, { nr: 1, audioOrdner: '/arbeit/arr/audio' });
  const rel = (w.spuren[0].auto ?? []).filter((l) => l.relativ === true).map((l) => l.ziel);
  assert.ok(rel.includes('geraet.k2'), `relative lanes: ${rel.join(',')}`);
  assert.ok(rel.includes('geraet.k3'), `relative lanes: ${rel.join(',')}`);
  assert.throws(() => maschineZuArrangement(ziel(), q, ketteZuAbschnitten(q.maschine, q.spuren, [1]), { rastend, gruppe_id: 'g99' }), (e) => e.grund === 'argument_ungueltig');
  const leer = quelle('takt16', {});
  assert.throws(() => maschineZuArrangement(ziel(), leer, ketteZuAbschnitten(leer.maschine, leer.spuren, [1]), { rastend }), (e) => e.grund === 'arrangement_leer');
});
