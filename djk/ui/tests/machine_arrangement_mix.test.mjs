// Machine to arrangement: the written tracks, their group and the returns they send into carry the mix of the machine (faders, pans, inserts, group
// level, delay). Pure: the command list is run on a fresh production project.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ketteZuAbschnitten, maschineZuArrangement } from '../project/machine_arrangement.ts';
import { kanalBefehle } from '../project/machine_channel.ts';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { livePlayer } from './support/project.mjs';

const rastend = () => new Set([0, 1, 2, 3, 4, 5, 6, 7]);
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const note = (beat) => ({ beat, laenge: 0.5, ton: 36, vel: 100 });
const zelle = () => ({ name: 'A', farbe: 1, art: 'midi', laenge_beats: 4, noten: [note(0), note(2)] });
const group = (p) => p.gruppen.find((x) => x.maschine);
const units = (p) => p.spuren.filter((s) => s.ausgang?.id === group(p).id);

// an rb338 machine on place 1 with one pattern on both units
function box() {
  let p = lauf(livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  for (const s of units(p)) p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: s.id, slot: 1, zelle: zelle() });
  return p;
}
const strip = (p, ziel, a) => lauf(p, ...kanalBefehle(p, 1, ziel, a, { quelle: 'andreas' }));
function mixed() {
  let p = box();
  p = strip(p, 1, { fader_db: 3, dist: 0.5, komp: 0.25, delay: -12 });
  p = strip(p, 2, { fader_db: -6.4, pan: -0.1, mute: true });
  p = strip(p, 'master', { fader_db: 5.8, dist: 0.2, delay: -6, delay_fb: 0.4 });
  p = lauf(p, { befehl: 'spur_aendern', spur_id: units(p)[1].id, versatz_ms: 7 });
  return p;
}
function write(from, target = neuesProjekt('arr'), o = {}) {
  const quelle = { maschine: group(from).maschine, spuren: units(from), name: 'Live A', projekt: from };
  const r = maschineZuArrangement(target, quelle, ketteZuAbschnitten(quelle.maschine, quelle.spuren, [1]), { rastend, ...o });
  const p = fuehreListeAus(target, r.befehle).projekt;
  pruefeProjekt(p);
  return { ...r, p };
}
const named = (p, name) => p.spuren.find((s) => s.name === name);
const onStages = (s) => (s.inserts ?? []).filter((i) => i.an).map((i) => [i.art, i.werte]);

test('faders, pans, mute and track delay of the units arrive on the written tracks', () => {
  const from = mixed();
  const { p, bericht } = write(from);
  assert.deepEqual([named(p, 'RB1').fader_db, named(p, 'RB1').pan, named(p, 'RB1').mute], [3, 0, false]);
  assert.deepEqual([named(p, 'RB2').fader_db, named(p, 'RB2').pan, named(p, 'RB2').mute, named(p, 'RB2').versatz_ms], [-6.4, -0.1, true, 7]);
  assert.deepEqual(bericht.hinweise, []);
});

test('the stages that are on arrive with their values, a stage that is off does not', () => {
  const from = mixed();
  const { p } = write(from);
  assert.deepEqual((named(p, 'RB1').inserts ?? []).map((i) => i.art), ['saett', 'komp']);
  assert.deepEqual(onStages(named(p, 'RB1')), onStages(units(from)[0]));
  assert.equal(named(p, 'RB2').inserts, undefined);
});

test('the new group has the level and the stage of the box, and the delay return is copied with its sends', () => {
  const from = mixed();
  const { p } = write(from);
  const g = p.gruppen[0];
  assert.equal(g.fader_db, 5.8);
  assert.deepEqual(onStages(g), onStages(group(from)));
  assert.equal(p.returns.length, 1);
  const r = p.returns[0];
  assert.equal(r.fader_db, -6);
  assert.equal(r.hall.an, false);
  assert.equal(r.gruppe, undefined);
  assert.equal(r.inserts[0].graph, 'fx-delay-sync');
  assert.equal(r.inserts[0].werte.k1, 0.4);
  assert.deepEqual(named(p, 'RB1').sends, [{ id: r.id, db: -12 }]);
  assert.equal(named(p, 'RB2').sends, undefined);
});

test('a second write uses the same return again; into an existing group the mix of that group stays', () => {
  const from = mixed();
  const first = write(from);
  const second = write(from, first.p);
  assert.equal(second.p.returns.length, 1);
  assert.equal(second.p.gruppen[1].fader_db, 5.8);
  const own = lauf(first.p, { befehl: 'gruppenspur_aendern', gruppe_id: first.p.gruppen[0].id, fader_db: -3 },
    { befehl: 'spur_aendern', spur_id: named(first.p, 'RB1').id, fader_db: -9 });
  const into = write(from, own, { gruppe_id: own.gruppen[0].id, ab_beat: 4 });
  assert.equal(into.p.gruppen[0].fader_db, -3);
  assert.equal(named(into.p, 'RB1').fader_db, -9);
});

test('a sidechain keyed by another unit points at the written track; without it the stage is off and said', () => {
  let from = mixed();
  const [a, b] = units(from);
  const komp = a.inserts.find((i) => i.art === 'komp');
  from = lauf(from, { befehl: 'insert_param_setzen', insert_id: komp.id, param: 'sc', wert: b.nr });
  const filled = neuesProjekt('arr');
  const target = lauf(filled, { befehl: 'spur_neu', art: 'audio' });   // the track numbers move by one
  const { p } = write(from, target);
  assert.equal(named(p, 'RB1').inserts.find((i) => i.art === 'komp').sc, named(p, 'RB2').nr);
  // RB2 has no note: it is not written
  let alone = from;
  alone = lauf(alone, { befehl: 'maschine_zelle_setzen', spur_id: units(alone)[1].id, slot: 1, zelle: null });
  const w = write(alone);
  const stage = named(w.p, 'RB1').inserts.find((i) => i.art === 'komp');
  assert.equal(stage.an, false);
  assert.ok(w.bericht.hinweise.some((h) => h.includes('key source is not in this project')), w.bericht.hinweise.join('|'));
});

test('no free return: the tracks are written, the delay is named in the report', () => {
  let target = neuesProjekt('arr');
  for (;;) {
    try { target = lauf(target, { befehl: 'return_neu' }); } catch { break; }
  }
  const { p, bericht } = write(mixed(), target);
  assert.equal(named(p, 'RB1').fader_db, 3);
  assert.equal(named(p, 'RB1').sends, undefined);
  assert.ok(bericht.hinweise.some((h) => h.startsWith('Not carried: the return DELAY 1')), bericht.hinweise.join('|'));
});
