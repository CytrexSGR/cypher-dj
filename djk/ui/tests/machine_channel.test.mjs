// Groovebox plan 1 task 5: the mixer strip of a unit and the master of a machine (project/machine_channel.ts). Pure model, no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeProjekt, MAX_RETURNS } from '../project/model.ts';
import { fuehreListeAus, vergleiche, BefehlFehler } from '../project/commands.ts';
import path from 'node:path';
import { Verlauf, aendere, rueckgaengig } from '../project/history.ts';
import { tmpOrdner, livePlayer } from './support/project.mjs';
import { kanalStand, kanalBefehle, kanalPlan } from '../project/machine_channel.ts';
import { kanalAnlegenBefehle, kanalAusgelassen } from '../project/machine_channel_anlegen.ts';

const kopie = (x) => JSON.parse(JSON.stringify(x));
const valide = (p) => { const u = pruefeProjekt(kopie(p)); assert.ok('projekt' in u, JSON.stringify(u)); };
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const live = () => lauf(livePlayer(), { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
const modul = () => { const p = neuesProjekt('m'); p.werkbank = { schema: 1 }; return lauf(p, { befehl: 'maschine_neu', platz: 1, typ: 'rb338' }); };
// one write: the planned commands, applied as ONE list (one undo step), project check included
const schreibe = (p, ziel, a, platz = 1) => {
  const b = kanalBefehle(p, platz, ziel, a, {});
  if (b.length === 0) return p;
  const r = fuehreListeAus(p, b);
  valide(r.projekt);
  return r.projekt;
};
// a project from before the strips were part of a machine: the machine without its stages and its return
const alt = () => {
  const p = live();
  for (const x of [...p.spuren, ...p.gruppen]) delete x.inserts;
  delete p.returns;
  valide(p);
  return p;
};
const einheit = (p, n) => p.spuren.filter((s) => s.mzellen).sort((x, y) => x.nr - y.nr)[n - 1];
const gruppe = (p) => p.gruppen.find((g) => g.maschine);
const arten = (s) => (s.inserts ?? []).map((i) => i.art);
const refusal = (f) => { try { f(); } catch (e) { assert.ok(e instanceof BefehlFehler, String(e)); return e.grund; } return assert.fail('not refused'); };

test('dist switches the stage the machine already has', () => {
  let p = schreibe(live(), 1, { dist: 0.5 });
  const s = einheit(p, 1);
  assert.equal(s.name, 'A.1');
  assert.deepEqual(arten(s), ['saett', 'eq', 'komp']);
  assert.equal(s.inserts[0].an, true);
  assert.deepEqual([s.inserts[0].werte.drive, s.inserts[0].werte.out], [12, -12]);
  p = schreibe(p, 1, { dist: 0 });
  assert.equal(einheit(p, 1).inserts[0].an, false);
  p = schreibe(p, 1, { dist: 1 });
  assert.equal(einheit(p, 1).inserts.length, 3);
  assert.deepEqual([einheit(p, 1).inserts[0].an, einheit(p, 1).inserts[0].werte.drive, einheit(p, 1).inserts[0].werte.out], [true, 24, -24]);
  assert.equal(einheit(p, 2).inserts[0].an, false, 'the other unit is untouched');
});

test('a machine from maschine_neu is complete: three off stages per strand and one owned DELAY return', () => {
  for (const [p, name, eigner] of [[live(), 'DELAY 1', true], [modul(), 'DELAY', false]]) {
    for (const x of [...p.spuren.filter((s) => s.ausgang?.id !== p.loopplayer), gruppe(p)]) {   // the loop player's tracks are not the machine's
      assert.deepEqual(arten(x), ['saett', 'eq', 'komp'], x.id);
      assert.deepEqual(x.inserts.map((i) => i.an), [false, false, false], x.id);
    }
    assert.equal(p.returns.length, 1);
    const r = p.returns[0];
    assert.deepEqual([r.name, r.gruppe === gruppe(p).id, r.inserts.length, r.inserts[0].art, r.inserts[0].graph], [name, eigner, 1, 'bk', 'fx-delay-sync']);
    assert.equal(p.spuren.some((s) => s.sends), false, 'nothing is sent into the return');
    assert.equal(gruppe(p).sends, undefined);
  }
});

test('takt16 gets master stages and the delay return, no track stages', () => {
  const p = lauf(live(), { befehl: 'maschine_neu', platz: 3, typ: 'takt16' });
  valide(p);
  assert.deepEqual(p.returns.map((r) => r.name), ['DELAY 1', 'DELAY 3']);
  const g = p.gruppen.find((x) => x.maschine?.typ === 'takt16');
  assert.deepEqual(arten(g), ['saett', 'eq', 'komp']);
  assert.deepEqual(g.inserts.map((i) => i.an), [false, false, false]);
  const r = p.returns.find((x) => x.name === 'DELAY 3');
  assert.deepEqual([r.gruppe === g.id, r.inserts[0].graph], [true, 'fx-delay-sync']);
  const spuren = p.spuren.filter((s) => s.ausgang?.id === g.id);
  assert.equal(spuren.length, 16);
  assert.ok(spuren.every((s) => !(s.inserts ?? []).length), 'no track has an insert');
  assert.equal(arten(gruppe(p)).length, 3, 'the rb338 group is unchanged');
  assert.equal(p.spuren.filter((s) => s.ausgang?.id === gruppe(p).id).every((s) => arten(s).length === 3), true, 'an rb338 still gets its 9 stages');
  assert.deepEqual(kanalAnlegenBefehle(p, g), [], 'idempotent');
});

test('free box stages: group and rb tracks only', () => {
  const p = lauf(live(), { befehl: 'maschine_neu', platz: 3, typ: 'frei', spuren: ['rb338', 'bk:takt-stimme', 'bk:takt-stimme'] });
  valide(p);
  const g = p.gruppen.find((x) => x.maschine?.typ === 'frei');
  assert.deepEqual(arten(g), ['saett', 'eq', 'komp']);
  assert.deepEqual(g.inserts.map((i) => i.an), [false, false, false]);
  const r = p.returns.find((x) => x.name === 'DELAY 3');
  assert.deepEqual([r.gruppe === g.id, r.inserts[0].graph], [true, 'fx-delay-sync']);
  const spuren = p.spuren.filter((s) => s.ausgang?.id === g.id).sort((x, y) => x.nr - y.nr);
  assert.equal(spuren.length, 3);
  assert.deepEqual(arten(spuren[0]), ['saett', 'eq', 'komp'], 'the rb track gets its 3 stages');
  assert.deepEqual([arten(spuren[1]), arten(spuren[2])], [[], []], 'a bk track gets no stage');
  assert.deepEqual(kanalAnlegenBefehle(p, g), [], 'idempotent');
  assert.deepEqual(kanalAusgelassen(p, g), []);
});

test('free box of bk tracks only: group stages and the return, no track stage', () => {
  const p = lauf(live(), { befehl: 'maschine_neu', platz: 3, typ: 'frei', spuren: ['bk:takt-stimme'] });
  const g = p.gruppen.find((x) => x.maschine?.typ === 'frei');
  assert.deepEqual(arten(g), ['saett', 'eq', 'komp']);
  assert.ok(p.returns.some((x) => x.name === 'DELAY 3'));
  assert.ok(p.spuren.filter((s) => s.ausgang?.id === g.id).every((s) => !(s.inserts ?? []).length));
});

test('no strip write on a machine from maschine_neu is structural, whatever the field', () => {
  for (const p of [live(), modul()]) {
    const alle = { fader_db: -3, pan: 0.5, mute: true, dist: 0.5, pcf: { an: true, modus: 'bp', freq: 900, reso: 0.5 }, komp: 0.5, delay: -6 };
    const felder = Object.entries(alle).map(([k, v]) => ({ [k]: v }));
    for (const ziel of [1, 2, 'master']) {
      for (const a of [...felder, alle, ...(ziel === 'master' ? [{ delay_fb: 0.6 }] : [])]) {
        const b = kanalBefehle(p, 1, ziel, a, {});
        assert.ok(b.length > 0, JSON.stringify(a));
        assert.ok(!b.some((x) => x.befehl === 'insert_setzen' || x.befehl === 'return_neu'), `no structure for ${ziel} ${JSON.stringify(a)}`);
        const r = fuehreListeAus(p, b);
        assert.equal(r.betrifft_wiedergabe, false, `${ziel} ${JSON.stringify(a)}`);
        valide(r.projekt);
      }
    }
  }
});

test('kanalAnlegenBefehle is idempotent: nothing for a complete machine, the missing parts for an old one', () => {
  const p = live();
  assert.deepEqual(kanalAnlegenBefehle(p, gruppe(p)), []);
  const o = alt();
  const b = kanalAnlegenBefehle(o, gruppe(o));
  assert.deepEqual(b.filter((x) => x.befehl === 'insert_setzen').map((x) => x.art), ['saett', 'eq', 'komp', 'saett', 'eq', 'komp', 'saett', 'eq', 'komp']);
  assert.equal(b.filter((x) => x.befehl === 'return_neu').length, 1);
  const r = fuehreListeAus(o, b);
  valide(r.projekt);
  assert.deepEqual(kanalAnlegenBefehle(r.projekt, gruppe(r.projekt)), []);
  assert.deepEqual(arten(einheit(r.projekt, 2)), ['saett', 'eq', 'komp']);
  assert.deepEqual(einheit(r.projekt, 2).inserts.map((i) => i.an), [false, false, false]);
  assert.equal(r.projekt.returns[0].name, 'DELAY 1');
  // a stage that is there is kept (with its values); only the missing ones are made, in order
  const m = lauf(o, { befehl: 'insert_setzen', strang_id: einheit(o, 1).id, pos: 0, art: 'eq', werte: { 'b1/freq': 777 } });
  const q = fuehreListeAus(m, kanalAnlegenBefehle(m, gruppe(m))).projekt;
  assert.deepEqual(arten(einheit(q, 1)), ['saett', 'eq', 'komp']);
  assert.equal(einheit(q, 1).inserts[1].werte['b1/freq'], 777);
});

test('four machines on four places fit the routing limits', () => {
  const n = (p, art) => [...p.spuren, ...p.gruppen, ...p.returns].flatMap((x) => x.inserts ?? []).filter((i) => i.art === art).length;
  let p = live();
  for (const platz of [2, 3, 4]) p = lauf(p, { befehl: 'maschine_neu', platz, typ: 'rb338' });
  valide(p);
  assert.deepEqual(p.returns.map((r) => r.name), ['DELAY 1', 'DELAY 2', 'DELAY 3', 'DELAY 4']);
  assert.deepEqual(['saett', 'eq', 'komp', 'bk'].map((a) => n(p, a)), [12, 12, 12, 4], 'of 32, 160, 160 and 8');
  assert.equal(p.returns.length, 4, 'of 8');
  // two takt16 machines and two rb338: a takt16 machine takes the group stages and a return only
  let q = live();
  for (const [platz, typ] of [[2, 'takt16'], [3, 'takt16'], [4, 'rb338']]) q = lauf(q, { befehl: 'maschine_neu', platz, typ });
  valide(q);
  assert.deepEqual(['saett', 'eq', 'komp', 'bk'].map((a) => n(q, a)), [8, 8, 8, 4]);
});

test('a dist of 0 on a missing stage and a delay of -200 without a return write nothing', () => {
  assert.deepEqual(kanalBefehle(alt(), 1, 1, { dist: 0, komp: 0, delay: -200 }, {}), []);
  assert.deepEqual(kanalBefehle(live(), 1, 1, { dist: 0, komp: 0, delay: -200 }, {}), []);
});

test('pcf modes map to eq band types', () => {
  const p = schreibe(live(), 1, { pcf: { an: true, modus: 'hp', freq: 500, reso: 1 } });
  const i = einheit(p, 1).inserts[1];
  assert.equal(i.art, 'eq');
  assert.deepEqual([i.an, i.werte['b1/an'], i.werte['b1/typ'], i.werte['b1/freq'], i.werte['b1/q']], [true, 1, 3, 500, 12]);
  for (const [modus, typ] of [['lp', 4], ['bp', 6], ['hp', 3]]) {
    const q = schreibe(p, 1, { pcf: { modus } });
    assert.equal(einheit(q, 1).inserts[1].werte['b1/typ'], typ, modus);
    assert.equal(kanalStand(q, 1, 1).pcf.modus, modus);
  }
  assert.equal(einheit(schreibe(p, 1, { pcf: { an: false } }), 1).inserts[1].an, false);
});

test('an old machine without stages: they are made in the order dist, pcf, comp, whatever the order of the writes', () => {
  let p = schreibe(alt(), 2, { komp: 0.5 });
  p = schreibe(p, 2, { dist: 0.3 });
  p = schreibe(p, 2, { pcf: { an: true } });
  assert.deepEqual(arten(einheit(p, 2)), ['saett', 'eq', 'komp']);
  const k = einheit(p, 2).inserts[2];
  assert.deepEqual([k.an, k.werte.schwelle, k.werte.ratio], [true, -20, 4]);
});

test('delay creates one owned return', () => {
  let p = schreibe(live(), 1, { delay: -6 });
  p = schreibe(p, 2, { delay: -6 });
  assert.equal(p.returns.length, 1);
  const r = p.returns[0];
  assert.equal(r.name, 'DELAY 1');
  assert.equal(r.gruppe, gruppe(p).id);
  assert.equal(r.inserts.length, 1);
  assert.deepEqual([r.inserts[0].art, r.inserts[0].graph], ['bk', 'fx-delay-sync']);
  assert.deepEqual(p.spuren.filter((s) => s.mzellen).map((s) => s.sends), [[{ id: r.id, db: -6 }], [{ id: r.id, db: -6 }]]);
  p = schreibe(p, 1, { delay: -200 });
  assert.equal(einheit(p, 1).sends, undefined);
  assert.equal(p.returns.length, 1);
});

test('master writes the group and the return', () => {
  const p = schreibe(live(), 'master', { fader_db: -3, delay: -10, delay_fb: 0.5 });
  assert.equal(gruppe(p).fader_db, -3);
  assert.equal(p.returns.length, 1);
  assert.equal(p.returns[0].fader_db, -10);
  assert.equal(p.returns[0].inserts[0].werte.k1, 0.5);
  const q = schreibe(p, 'master', { pan: 0.25, mute: true, dist: 0.5, pcf: { an: true }, komp: 1 });
  assert.deepEqual(arten(gruppe(q)), ['saett', 'eq', 'komp']);
  assert.deepEqual([gruppe(q).pan, gruppe(q).mute], [0.25, true]);
});

test('kanalStand reads back what was written, unit and master', () => {
  const dflt = kanalStand(live(), 1, 1);
  // unit 1 of an RB-338 (no kick by name, no drum machine) is the key of DUCK
  const raum = { rev: -200, rev_free: true };
  assert.deepEqual(dflt, { fader_db: 0, pan: 0, mute: false, dist: 0, pcf: { an: false, modus: 'lp', freq: 2000, reso: 0.2 }, komp: 0, delay: -200,
    delay_frei: true, ...raum, duck: 0, duck_off: 'source' });
  const a = { fader_db: -4.5, pan: -0.5, mute: true, dist: 0.25, pcf: { an: true, modus: 'bp', freq: 1200, reso: 0.4 }, komp: 0.75, delay: -12 };
  const p = schreibe(live(), 1, a);
  assert.deepEqual(kanalStand(p, 1, 1), { ...a, delay_frei: true, ...raum, duck: 0, duck_off: 'source' });
  assert.equal(kanalStand(p, 1, 2).delay, -200, 'the other unit has no send');
  const m = { fader_db: -3, pan: 0.5, mute: false, dist: 0.5, pcf: { an: true, modus: 'hp', freq: 300, reso: 1 }, komp: 0.5, delay: -10, delay_fb: 0.5 };
  const q = schreibe(p, 'master', m);
  assert.deepEqual(kanalStand(q, 1, 'master'), { ...m, delay_frei: true, ...raum, rev_decay: 2, rev_lowcut: 200, rev_highcut: 6000, duck_from: 0,
    duck_release: 0, duck_key: 1, duck_release_ms: Math.round(7500 / q.tempo_bpm), duck_tracks: 2 });
  assert.equal(kanalStand(live(), 1, 'master').delay_fb, 0.3889, 'no return: the default feedback of the delay');
});

test('delay in a workbench module: one return DELAY without an owner', () => {
  const p = schreibe(modul(), 1, { delay: -6 });
  assert.equal(p.returns.length, 1);
  assert.equal(p.returns[0].name, 'DELAY');
  assert.equal(p.returns[0].gruppe, undefined);
  assert.equal(kanalStand(p, 1, 1).delay, -6);
  const q = schreibe(p, 'master', { delay: -9, delay_fb: 0.4 });
  assert.equal(q.returns.length, 1);
  assert.deepEqual([kanalStand(q, 1, 'master').delay, kanalStand(q, 1, 'master').delay_fb], [-9, 0.4]);
});

test('a full return pool refuses only delay of an old machine: the plan lists it, the strict form refuses with routing_grenze', () => {
  let p = alt();
  for (let i = 0; i < MAX_RETURNS; i++) p = lauf(p, { befehl: 'return_neu', name: `R${i}`, gruppe_id: gruppe(p).id });
  assert.equal(kanalStand(p, 1, 1).delay_frei, false);
  const plan = kanalPlan(p, 1, 1, { fader_db: -2, delay: -6 }, {});
  assert.deepEqual(plan.abgelehnt, ['delay']);
  assert.deepEqual(plan.befehle.map((b) => b.befehl), ['spur_aendern']);
  assert.equal(refusal(() => kanalBefehle(p, 1, 1, { fader_db: -2, delay: -6 }, {})), 'routing_grenze');
  assert.equal(kanalPlan(p, 1, 1, { delay: -200 }, {}).abgelehnt.length, 0);
  // an existing DELAY return is used even with the pool full
  let voll = live();
  while (voll.returns.length < MAX_RETURNS) voll = lauf(voll, { befehl: 'return_neu', name: 'X', gruppe_id: gruppe(voll).id });
  assert.equal(kanalStand(voll, 1, 1).delay_frei, true);
  assert.equal(einheit(schreibe(voll, 1, { delay: -3 }), 1).sends[0].db, -3);
  assert.deepEqual(kanalPlan(voll, 1, 1, { delay: -3 }, {}).abgelehnt, []);
});

test('an old machine: only the first write of a stage or the return is structural, later knob writes are controls only', () => {
  const p0 = alt();
  const erst = fuehreListeAus(p0, kanalBefehle(p0, 1, 1, { dist: 0.5, delay: -6 }, {}));
  assert.equal(erst.betrifft_wiedergabe, true, 'the first DIST and DELAY create stages: a playback load');
  for (const a of [{ dist: 0.8 }, { delay: -12 }, { fader_db: -1, pan: 0.2, mute: true }]) {
    const b = kanalBefehle(erst.projekt, 1, 1, a, {});
    assert.ok(!b.some((x) => x.befehl === 'insert_setzen' || x.befehl === 'return_neu'), `no structure for ${JSON.stringify(a)}`);
    assert.equal(fuehreListeAus(erst.projekt, b).betrifft_wiedergabe, false, JSON.stringify(a));
  }
});

test('refusals: unknown field, out of range, delay_fb on a unit, empty request, unknown unit', () => {
  const p = live();
  assert.equal(refusal(() => kanalBefehle(p, 1, 1, { gain: 1 }, {})), 'argument_unbekannt');
  assert.equal(refusal(() => kanalBefehle(p, 1, 1, { pcf: { gain: 1 } }, {})), 'argument_unbekannt');
  for (const a of [{ dist: 1.5 }, { dist: -0.1 }, { pan: 2 }, { komp: 'x' }, { mute: 1 }, { delay: 3 }, { delay_fb: 1 }, { pcf: { freq: 20 } },
    { pcf: { freq: 13000 } }, { pcf: { reso: 2 } }, { pcf: { modus: 'notch' } }, { pcf: { an: 'yes' } }, { pcf: 3 }, { fader_db: 7 }]) {
    assert.equal(refusal(() => kanalBefehle(p, 1, 'master', a, {})), 'argument_ungueltig', JSON.stringify(a));
  }
  assert.equal(refusal(() => kanalBefehle(p, 1, 1, { delay_fb: 0.5 }, {})), 'argument_ungueltig');
  assert.equal(refusal(() => kanalBefehle(p, 1, 1, {}, {})), 'argument_ungueltig');
  assert.equal(refusal(() => kanalBefehle(p, 1, 3, { dist: 1 }, {})), 'argument_ungueltig');
  assert.equal(refusal(() => kanalBefehle(p, 2, 1, { dist: 1 }, {})), 'maschine_fehlt');
});

test('one list is one undo step: stage creation of an old machine and values share a list', () => {
  const p = alt();
  const b = kanalBefehle(p, 1, 1, { dist: 0.5, pcf: { an: true, freq: 800 }, komp: 0.5, delay: -6, fader_db: -2 }, {});
  assert.ok(b.length > 4);
  const r = fuehreListeAus(p, b);
  assert.equal(r.projekt.returns.length, 1);
  assert.equal(vergleiche(p, r.projekt).betrifft_wiedergabe, true);
});

test('a drag of an insert value is one undo step per track, stage and parameter, like a fader drag', (t) => {
  const v = new Verlauf(path.join(tmpOrdner(t), 'undo.jsonl'), { jetzt: () => 0, zeitgeber: false });
  let p = live();
  const schritt = (ziel, a) => {
    const b = kanalBefehle(p, 1, ziel, a, {});
    p = aendere(v, p, b, { quelle: 'andreas', label: 'strip' }).projekt;
  };
  schritt(1, { dist: 0.1 });                           // switches the stage on: its own step
  const vorDrag = JSON.stringify(einheit(p, 1).inserts[0].werte);
  for (let i = 2; i <= 7; i++) schritt(1, { dist: i / 10 });   // a drag over 6 steps
  assert.equal(einheit(p, 1).inserts[0].werte.drive, 16.8);
  p = rueckgaengig(v, p, { quelle: 'andreas' }).projekt;
  assert.equal(JSON.stringify(einheit(p, 1).inserts[0].werte), vorDrag, 'one undo takes the whole drag back');
  assert.equal(einheit(p, 1).inserts[0].an, true, 'the stage stays on: that was an earlier step');
  // another stage, another parameter and another unit are steps of their own
  const weitere = [[1, { komp: 0.5 }], [1, { komp: 0.6 }], [1, { pcf: { an: true, freq: 500 } }], [1, { pcf: { freq: 600 } }], [2, { dist: 0.5 }]];
  for (const [ziel, a] of weitere) schritt(ziel, a);
  let n = 0;
  while (n < 10) { try { p = rueckgaengig(v, p, { quelle: 'andreas' }).projekt; n++; } catch { break; } }
  // dist 0.1 | komp on | komp 0.6 | pcf on | pcf freq | unit 2 dist (the drag was undone above); each step is one list of its own
  assert.equal(n, 6);
});

test('a full pool never stops maschine_neu: what does not fit is left out and the strip makes it on demand', () => {
  const leer = () => livePlayer();
  // all 8 returns used: no DELAY return, every stage there
  let p = leer();
  p = lauf(p, { befehl: 'maschine_neu', platz: 2, typ: 'rb338' });
  for (let i = 0; i < MAX_RETURNS - 1; i++) p = lauf(p, { befehl: 'return_neu', name: `R${i}`, gruppe_id: gruppe(p).id });
  p = lauf(p, { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  valide(p);
  assert.equal(p.returns.length, MAX_RETURNS);
  assert.ok(!p.returns.some((r) => r.name === 'DELAY 1'));
  assert.deepEqual(arten(p.spuren.find((x) => x.name === 'A.1')), ['saett', 'eq', 'komp']);
  // the strip then makes the return when one is free again, structural as for an old machine
  const g1 = p.gruppen.find((g) => g.name === 'MACHINE A');
  const frei = lauf(p, { befehl: 'return_loeschen', return_id: p.returns.find((r) => r.name === 'R0').id });
  assert.deepEqual(kanalAnlegenBefehle(frei, g1).map((b) => b.befehl), ['return_neu']);
  // 32 saett stages used elsewhere: the machine is made, the stages that do not fit are left out
  let q = leer();
  q = lauf(q, ...Array.from({ length: 31 }, (_, i) => ({ befehl: 'spur_neu', art: 'instrument', name: `T${i}` })));
  q = lauf(q, ...q.spuren.filter((x) => x.ausgang?.id !== q.loopplayer).map((x) => ({ befehl: 'insert_setzen', strang_id: x.id, pos: 0, art: 'saett' })));
  q = lauf(q, { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  valide(q);
  const saett = [...q.spuren, ...q.gruppen].flatMap((x) => x.inserts ?? []).filter((i) => i.art === 'saett').length;
  assert.equal(saett, 32, 'one more fits, the others are left out');
  assert.deepEqual(arten(einheit(q, 1)), ['saett', 'eq', 'komp']);
  assert.deepEqual(arten(einheit(q, 2)), ['eq', 'komp']);
  assert.deepEqual(arten(gruppe(q)), ['eq', 'komp']);
  assert.equal(q.returns.length, 1);
  assert.deepEqual(kanalAusgelassen(q, gruppe(q)), ['saett A.2', 'saett MACHINE A']);
  // a dist write on the unit without the stage needs a slot: refused ins_voll while the pool is full (the strip creates it on demand otherwise)
  assert.equal(refusal(() => kanalBefehle(q, 1, 2, { dist: 0.5 }, {})), 'ins_voll');
});

test('an unknown delay graph is like a full pool: the machine is made without the return and the answer lists delay', () => {
  const p = alt();
  const ctx = { quelle: 'andreas', graphArt: (n) => (n === 'fx-delay-sync' ? null : 'effekt') };
  assert.deepEqual(kanalAusgelassen(p, gruppe(p), ctx), ['delay']);
  assert.ok(!kanalAnlegenBefehle(p, gruppe(p), ctx, 1).some((b) => b.befehl === 'return_neu'));
  const l = livePlayer();
  const neu = fuehreListeAus(l, [{ befehl: 'maschine_neu', platz: 1, typ: 'rb338' }], { graphArt: ctx.graphArt }).projekt;
  assert.equal(neu.returns, undefined, 'no return without its graph');
  assert.equal(arten(einheit(neu, 1)).length, 3, 'the stages are made');
});

test('dist keeps the level: out compensates the drive, within the range of out; the read-back is the same dist', () => {
  for (const d of [0.1, 0.5, 0.8, 1]) {
    const p = schreibe(live(), 1, { dist: d });
    const w = einheit(p, 1).inserts[0].werte;
    assert.ok(Math.abs(w.drive - 24 * d) < 1e-9 && Math.abs(w.out + w.drive) < 1e-9, `drive ${w.drive} out ${w.out}`);
    assert.ok(w.out >= -24 && w.out <= 12, 'out is inside its range');
    assert.equal(w.mix, 1);
    assert.equal(w.decke, 0, 'the ceiling stays at its default');
    assert.equal(kanalStand(p, 1, 1).dist, d);
  }
});
