// 1.10 slice 4a, task T5: project model, commands and merge refusal of the insert chain (`komp` in 4a; eq and saett in the 4b block at the end).
// Spec 1.1, 1.2, AK-S4-11. Pure calculation: no server, no core.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fuehreAus, fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import {
  neuesProjekt, pruefeProjekt, kanonisch, wiedergabeSicht, MAX_INSERTS_PRO_STRANG, MAX_SPUREN, MAX_INS_KOMP, MAX_INS_EQ, MAX_INS_SAETT, MAX_INS_LIM, MAX_INS_UTIL, MAX_INS_BK, MAX_INS_GATE, MAX_INS_MB, MAX_INS_TRANS, MAX_INS_BILD, MAX_RACK,
} from '../project/model.ts';
import { INSERT_ARTEN } from '../project/insert_key.ts';
import { wende } from '../project/patch.ts';
import { Verlauf, aendere, rueckgaengig } from '../project/history.ts';
import { uebersetze } from '../project/playback.ts';
import { mergePlan, MergeFehler } from '../project/merge.ts';
import { GRUND_TEXT } from '../http/reasons.ts';
import { ohneAbgeleitetes, tmpOrdner } from './support/project.mjs';
import { basisProjekt, szenarioOhneInserts, poolVoll } from './support/inserts_scenario.mjs';

const ok = (p, b) => fuehreAus(p, b);
const lehntAb = (p, b, grund) => assert.throws(() => fuehreAus(p, b), (e) => e instanceof BefehlFehler && e.grund === grund,
  `expected ${grund} for ${JSON.stringify(b).slice(0, 90)}`);
function pruefe(p, r) {   // valid, forward/back patches round-trip, input untouched
  assert.equal(pruefeProjekt(r.projekt).fehler, undefined, JSON.stringify(pruefeProjekt(r.projekt)));
  assert.equal(ohneAbgeleitetes(wende(p, r.vor)), ohneAbgeleitetes(r.projekt));
  assert.equal(ohneAbgeleitetes(wende(r.projekt, r.zurueck)), ohneAbgeleitetes(p));
}
const gleichLeichtVoll = (p, b) => {   // the fast path gives the same as the general path
  const l = fuehreListeAus(p, [b]), v = fuehreListeAus(p, [b], { voll: true });
  assert.deepEqual(l.vor, v.vor); assert.deepEqual(l.zurueck, v.zurueck); assert.deepEqual(l.regler_aenderungen, v.regler_aenderungen);
  assert.equal(l.betrifft_wiedergabe, v.betrifft_wiedergabe); assert.equal(kanonisch(l.projekt), kanonisch(v.projekt));
};
const setze = (p, strang, art = 'komp', extra = {}) => ok(p, { befehl: 'insert_setzen', strang_id: strang, pos: extra.pos ?? 0, art, ...extra.rest }).projekt;
const mit = (n) => {   // n audio tracks s1..sn
  let p = neuesProjekt('T');
  for (let i = 0; i < n; i++) p = ok(p, { befehl: 'spur_neu', art: 'audio', name: `T${i + 1}` }).projekt;
  return p;
};
const mitAllem = () => {   // 3 tracks, group g1 (s2, s3), return r1, r2
  let p = mit(3);
  p = ok(p, { befehl: 'gruppenspur_neu', mitglieder: ['s2', 's3'] }).projekt;
  return ok(p, { befehl: 'return_neu' }).projekt;
};
// the compressor defaults from the contract (rows `an` and `sc` are not values): schwelle -18, ratio 4, ... and the switches glue and auto at 0
const DEF = Object.fromEntries(INSERT_ARTEN.komp.parameter.filter((q) => q.name !== 'an' && q.name !== 'sc').map((q) => [q.name, q.vorgabe]));

test('limits equal the generated contract (pool sizes and chain length)', () => {
  assert.equal(MAX_INSERTS_PRO_STRANG, 5);
  assert.equal(MAX_INS_KOMP, INSERT_ARTEN.komp.instanzen);
  assert.equal(MAX_INS_EQ, INSERT_ARTEN.eq.instanzen);
  assert.equal(MAX_INS_SAETT, INSERT_ARTEN.saett.instanzen);
  assert.equal(MAX_RACK, INSERT_ARTEN.rack.instanzen);
});

test('insert_setzen: a stage on every kind of strip, lowest free slot, defaults filled, controls emitted (values first, `an` last)', () => {
  const p = mitAllem();
  const r = ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp' }); pruefe(p, r);
  assert.deepEqual(r.projekt.spuren[0].inserts, [{ id: 'i1', art: 'komp', slot: 1, an: true, werte: DEF }]);
  assert.equal(r.betrifft_wiedergabe, true, 'a new stage is a structure change');
  assert.deepEqual(r.regler_aenderungen, [{ pfad: 'ins/komp/1/an', wert: 1 }], 'defaults equal the pool defaults: only `an` differs');
  const g = setze(r.projekt, 'g1'), ret = setze(g, 'r1'), m = setze(ret, 'master');
  assert.deepEqual([g.gruppen[0].inserts[0].slot, ret.returns[0].inserts[0].slot, m.master.inserts[0].slot], [2, 3, 4]);
  assert.equal(pruefeProjekt(m).fehler, undefined);
  // werte and sc given: only the deviating values travel
  const w = ok(p, { befehl: 'insert_setzen', strang_id: 's2', pos: 0, art: 'komp', werte: { schwelle: -30, ratio: 8 }, sc: 1 });
  assert.deepEqual(w.regler_aenderungen, [{ pfad: 'ins/komp/1/schwelle', wert: -30 }, { pfad: 'ins/komp/1/ratio', wert: 8 },
    { pfad: 'ins/komp/1/sc', wert: 1 }, { pfad: 'ins/komp/1/an', wert: 1 }]);
  assert.equal(w.projekt.spuren[1].inserts[0].sc, 1);
  // negative control: a project without inserts has no insert controls and no inserts key anywhere
  assert.ok(!JSON.stringify(p).includes('inserts'));
});

test('insert_setzen: refusals (AK-S4-11) and the negative controls next to each', () => {
  const p = mitAllem();
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'hall' }, 'art_unbekannt');
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'flanger' }, 'art_unbekannt');   // arr-bk: bk is a kind since slice 3; gate and mb since strand 1 slice 4
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'rack' }, 'art_unbekannt');   // the rack comes in 4c; eq and saett are kinds since 4b
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0 }, 'art_unbekannt');
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's9', pos: 0, art: 'komp' }, 'spur_unbekannt');
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 1, art: 'komp' }, 'argument_ungueltig');   // gap
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 5, art: 'komp' }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp', werte: { schwelle: 3 } }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp', werte: { gain: 3 } }, 'argument_unbekannt');
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp', sc: MAX_SPUREN + 1 }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp', sc: 9 }, 'spur_unbekannt');
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp', farbe: 'x' }, 'argument_unbekannt');
  // the 6th stage on one strand: kette_voll; the fifth is fine
  let q = p;
  for (let i = 0; i < MAX_INSERTS_PRO_STRANG; i++) q = ok(q, { befehl: 'insert_setzen', strang_id: 's1', pos: i, art: 'komp' }).projekt;
  assert.equal(q.spuren[0].inserts.length, 5, 'negative control: five stages are accepted');
  lehntAb(q, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp' }, 'kette_voll');
  lehntAb(q, { befehl: 'insert_setzen', strang_id: 's1', pos: 4, art: 'komp' }, 'kette_voll');
  // one komp beyond the pool: ins_voll; the last one of the pool is fine
  const v = poolVoll('komp', MAX_INS_KOMP);
  assert.equal(v.projekt.spuren.flatMap((s) => s.inserts ?? []).length, MAX_INS_KOMP, 'negative control: every stage of the pool is accepted');
  lehntAb(v.projekt, { befehl: 'insert_setzen', strang_id: v.leer, pos: 0, art: 'komp' }, 'ins_voll');
});

test('slot_eindeutig: a full pool of stages takes every slot once; a freed slot is the next one taken', () => {
  const { projekt: r, leer } = poolVoll('komp', MAX_INS_KOMP);
  assert.deepEqual(r.spuren.flatMap((s) => (s.inserts ?? []).map((i) => i.slot)), Array.from({ length: MAX_INS_KOMP }, (_, i) => i + 1));
  assert.equal(pruefeProjekt(r).fehler, undefined);
  const frei = ok(r, { befehl: 'insert_entfernen', insert_id: 'i5' }).projekt;
  assert.equal(setze(frei, leer).master.inserts[0].slot, 5);
});

test('insert_setzen with ersetzen: replaces the stage at pos, frees its slot; ersetzen on an empty position is refused', () => {
  const p = setze(setze(mitAllem(), 's1'), 's1', 'komp', { pos: 1 });
  const r = ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp', ersetzen: true, werte: { ratio: 2 } }); pruefe(p, r);
  assert.equal(r.projekt.spuren[0].inserts.length, 2);
  assert.equal(r.projekt.spuren[0].inserts[0].werte.ratio, 2);
  assert.deepEqual(r.projekt.spuren[0].inserts.map((i) => i.slot), [1, 2], 'the replaced slot is the lowest free one again');
  lehntAb(mitAllem(), { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp', ersetzen: true }, 'argument_ungueltig');
  // inserting at the front shifts the others (order = signal order)
  const f = ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp' }); pruefe(p, f);
  assert.deepEqual(f.projekt.spuren[0].inserts.map((i) => i.slot), [3, 1, 2]);
});

test('leicht_ohne_neue_wiedergabe: insert_param_setzen / insert_an: control change only, no new playback, fast path equals general path', () => {
  const p = setze(mitAllem(), 's1');
  const b1 = { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'schwelle', wert: -24 };
  const r = ok(p, b1); pruefe(p, r); gleichLeichtVoll(p, b1);
  assert.equal(r.betrifft_wiedergabe, false);
  assert.deepEqual(r.regler_aenderungen, [{ pfad: 'ins/komp/1/schwelle', wert: -24 }]);
  assert.equal(r.projekt.spuren[0].inserts[0].werte.schwelle, -24);
  const b2 = { befehl: 'insert_an', insert_id: 'i1', an: false };
  const a = ok(p, b2); pruefe(p, a); gleichLeichtVoll(p, b2);
  assert.equal(a.betrifft_wiedergabe, false, 'bypass is no swap');
  assert.deepEqual(a.regler_aenderungen, [{ pfad: 'ins/komp/1/an', wert: 0 }]);
  // on a group, a return and the master as well
  for (const strang of ['g1', 'r1', 'master']) {
    const q = setze(mitAllem(), strang);
    for (const b of [{ befehl: 'insert_param_setzen', insert_id: 'i1', param: 'makeup', wert: 3 }, { befehl: 'insert_an', insert_id: 'i1', an: false }]) {
      const x = ok(q, b); pruefe(q, x); gleichLeichtVoll(q, b); assert.equal(x.betrifft_wiedergabe, false, strang);
    }
  }
  // negative control: the same value again changes nothing, sends no control
  const same = ok(p, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'schwelle', wert: -18 });
  assert.deepEqual(same.regler_aenderungen, []); assert.equal(same.betrifft_wiedergabe, false);
  // refusals
  lehntAb(p, { befehl: 'insert_param_setzen', insert_id: 'i9', param: 'ratio', wert: 2 }, 'insert_unbekannt');
  lehntAb(p, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'tiefe', wert: 2 }, 'argument_unbekannt');
  lehntAb(p, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'ratio', wert: 21 }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'ratio', wert: Number.NaN }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'ratio' }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_an', insert_id: 'i1', an: 1 }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_an', insert_id: 'i9', an: true }, 'insert_unbekannt');
  // the key is a row too (not on the fast path: sc 0 removes the key)
  const k = ok(p, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'sc', wert: 2 }); pruefe(p, k);
  assert.equal(k.projekt.spuren[0].inserts[0].sc, 2); assert.deepEqual(k.regler_aenderungen, [{ pfad: 'ins/komp/1/sc', wert: 2 }]);
  const k0 = ok(k.projekt, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'sc', wert: 0 }); pruefe(k.projekt, k0);
  assert.ok(!('sc' in k0.projekt.spuren[0].inserts[0]));
});

test('insert_entfernen: slot returns to the pool, values reset to the defaults through controls (`an` first)', () => {
  let p = setze(mitAllem(), 's1', 'komp', { rest: { werte: { ratio: 8 }, sc: 2 } });
  p = ok(p, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'schwelle', wert: -30 }).projekt;
  const r = ok(p, { befehl: 'insert_entfernen', insert_id: 'i1' }); pruefe(p, r);
  assert.ok(!('inserts' in r.projekt.spuren[0]), 'the last stage takes the key with it');
  assert.equal(r.betrifft_wiedergabe, true);
  assert.deepEqual(r.regler_aenderungen, [{ pfad: 'ins/komp/1/an', wert: 0 }, { pfad: 'ins/komp/1/schwelle', wert: -18 },
    { pfad: 'ins/komp/1/ratio', wert: 4 }, { pfad: 'ins/komp/1/sc', wert: 0 }]);
  assert.equal(setze(r.projekt, 's2').spuren[1].inserts[0].slot, 1, 'the slot is free again');
  lehntAb(p, { befehl: 'insert_entfernen', insert_id: 'i9' }, 'insert_unbekannt');
  // deleting the strip frees the slots through the same diff
  const t = ok(p, { befehl: 'spur_loeschen', spur_id: 's1' });
  assert.ok(t.regler_aenderungen.some((x) => x.pfad === 'ins/komp/1/an' && x.wert === 0));
  // a stage ID is never reused
  assert.equal(setze(r.projekt, 's1').spuren[0].inserts[0].id, 'i2');
});

test('insert_ordnung: reorder is a structure change (playback), must be a permutation of the chain', () => {
  let p = mitAllem();
  for (let i = 0; i < 3; i++) p = setze(p, 's1', 'komp', { pos: i });
  const r = ok(p, { befehl: 'insert_ordnung', strang_id: 's1', reihenfolge: ['i3', 'i1', 'i2'] }); pruefe(p, r);
  assert.deepEqual(r.projekt.spuren[0].inserts.map((i) => i.id), ['i3', 'i1', 'i2']);
  assert.equal(r.betrifft_wiedergabe, true); assert.deepEqual(r.regler_aenderungen, [], 'slots keep their values');
  lehntAb(p, { befehl: 'insert_ordnung', strang_id: 's1', reihenfolge: ['i3', 'i1'] }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_ordnung', strang_id: 's1', reihenfolge: ['i1', 'i1', 'i2'] }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_ordnung', strang_id: 's1', reihenfolge: ['i1', 'i2', 'i9'] }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_ordnung', strang_id: 's2', reihenfolge: ['i1'] }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_ordnung', strang_id: 's9', reihenfolge: [] }, 'spur_unbekannt');
});

test('return_aendern pre: a structure change with no control; absent = post; false removes the key', () => {
  const p = mitAllem();
  const r = ok(p, { befehl: 'return_aendern', return_id: 'r1', pre: true }); pruefe(p, r);
  assert.equal(r.projekt.returns[0].pre, true); assert.equal(r.betrifft_wiedergabe, true); assert.deepEqual(r.regler_aenderungen, []);
  const z = ok(r.projekt, { befehl: 'return_aendern', return_id: 'r1', pre: false }); pruefe(r.projekt, z);
  assert.ok(!('pre' in z.projekt.returns[0])); assert.equal(z.betrifft_wiedergabe, true);
  assert.equal(kanonisch(z.projekt), kanonisch(p), 'back to the old format');
  lehntAb(p, { befehl: 'return_aendern', return_id: 'r1', pre: 'ja' }, 'argument_ungueltig');
  // negative control: another return field does not touch playback
  assert.equal(ok(p, { befehl: 'return_aendern', return_id: 'r1', fader_db: -3 }).betrifft_wiedergabe, false);
});

test('undo of insert_entfernen restores slot and values; redo removes again (AK-S4-11)', (t) => {
  const uhr = { t: 1000 };
  const w = new Verlauf(path.join(tmpOrdner(t), 'undo.jsonl'), { jetzt: () => uhr.t, zeitgeber: false });
  const A = { quelle: 'andreas', label: 'x' };
  let q = aendere(w, mitAllem(), [{ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp' }, { befehl: 'insert_setzen', strang_id: 's1', pos: 1, art: 'komp' }], A).projekt;
  uhr.t += 5000; q = aendere(w, q, [{ befehl: 'insert_param_setzen', insert_id: 'i2', param: 'ratio', wert: 9 }], A).projekt;
  uhr.t += 5000; q = aendere(w, q, [{ befehl: 'insert_an', insert_id: 'i2', an: false }], A).projekt;
  const voll = q;
  uhr.t += 5000; q = aendere(w, q, [{ befehl: 'insert_entfernen', insert_id: 'i2' }], A).projekt;
  assert.equal(q.spuren[0].inserts.length, 1);
  const u = rueckgaengig(w, q, { quelle: 'andreas' });
  const ohneRev = (x) => ohneAbgeleitetes({ ...x, rev: 0, wiedergabe_rev: 0 });
  assert.equal(ohneRev(u.projekt), ohneRev(voll));
  assert.deepEqual(u.projekt.spuren[0].inserts[1], { id: 'i2', art: 'komp', slot: 2, an: false, werte: { ...DEF, ratio: 9 } });
  assert.ok(u.regler_aenderungen.some((x) => x.pfad === 'ins/komp/2/ratio' && x.wert === 9), 'the values travel back to the pool row');
  assert.ok(u.regler_aenderungen.every((x) => x.pfad !== 'ins/komp/2/an'), 'an stays 0, no change');
});

test('undo of a knob sweep is one step: insert_param_setzen on one parameter within a second coalesces, another parameter or another stage does not (T5 review)', (t) => {
  const uhr = { t: 1000 };
  const w = new Verlauf(path.join(tmpOrdner(t), 'undo.jsonl'), { jetzt: () => uhr.t, zeitgeber: false });
  const A = { quelle: 'andreas', label: 'x' };
  const knopf = (q, id, param, wert) => { uhr.t += 100; return aendere(w, q, [{ befehl: 'insert_param_setzen', insert_id: id, param, wert }], A).projekt; };
  const start = setze(setze(mitAllem(), 's1'), 's1', 'komp', { pos: 1 });
  let q = start;
  uhr.t += 5000;
  for (const v of [-20, -22, -24, -26, -28]) q = knopf(q, 'i1', 'schwelle', v);     // the sweep: five steps
  assert.equal(q.spuren[0].inserts[0].werte.schwelle, -28);
  q = knopf(q, 'i1', 'ratio', 8);                                                      // another parameter: its own step
  q = knopf(q, 'i2', 'ratio', 6);                                                      // another stage: its own step
  const u1 = rueckgaengig(w, q, { quelle: 'andreas' });
  assert.equal(u1.projekt.spuren[0].inserts[1].werte.ratio, DEF.ratio, 'one undo: stage i2 back');
  const u2 = rueckgaengig(w, u1.projekt, { quelle: 'andreas' });
  assert.equal(u2.projekt.spuren[0].inserts[0].werte.ratio, DEF.ratio, 'one undo: ratio of i1 back');
  assert.equal(u2.projekt.spuren[0].inserts[0].werte.schwelle, -28, 'the sweep is still there');
  const u3 = rueckgaengig(w, u2.projekt, { quelle: 'andreas' });
  assert.equal(u3.projekt.spuren[0].inserts[0].werte.schwelle, start.spuren[0].inserts[0].werte.schwelle, 'one undo takes the whole sweep back to where it began');
});

test('AK-S4-17 (1.12 slice 6): insert and rack targets are lane targets now (reason lane_ziel_spaeter is gone); the row paths and unknown targets stay refused', () => {
  const p = setze(mit(1), 's1');
  // the old row-path spellings are not targets: ziel_unbekannt (the lane_ziel_spaeter reason no longer exists)
  for (const ziel of ['ins/komp/1/schwelle', 'rack/1/m1', 'insert.schwelle']) lehntAb(p, { befehl: 'auto_neu', spur_id: 's1', ziel }, 'ziel_unbekannt');
  lehntAb(p, { befehl: 'auto_neu', spur_id: 's1', ziel: 'rack.m1' }, 'rack_unbekannt');   // a well formed macro target, but s1 has no rack
  assert.equal(ok(p, { befehl: 'auto_neu', spur_id: 's1', ziel: 'insert.i1.schwelle' }).projekt.spuren[0].automation[0].ziel, 'insert.i1.schwelle', 'the stage target works');
  lehntAb(p, { befehl: 'auto_neu', spur_id: 's1', ziel: 'quatsch/1' }, 'ziel_unbekannt');   // negative control: a target nobody knows
  assert.equal(ok(p, { befehl: 'auto_neu', spur_id: 's1', ziel: 'fader' }).projekt.spuren[0].automation.length, 1, 'a real target still works');
  assert.equal(GRUND_TEXT.lane_ziel_spaeter, undefined, 'the reason text is gone with the reason');
});

test('model validation is closed: unknown field, duplicate slot or id, range, 6 stages, bad pre, /1 project', () => {
  const base = setze(setze(mitAllem(), 's1'), 's2');
  const fehler = (mut) => { const x = structuredClone(base); mut(x); return pruefeProjekt(x).fehler; };
  assert.equal(pruefeProjekt(base).fehler, undefined);
  assert.match(fehler((x) => { x.spuren[0].inserts[0].foo = 1; }), /unbekanntes Feld/);
  assert.match(fehler((x) => { x.spuren[1].inserts[0].slot = 1; }), /doppelt/);
  assert.match(fehler((x) => { x.spuren[1].inserts[0].id = 'i1'; }), /doppelt/);
  assert.match(fehler((x) => { x.spuren[0].inserts[0].werte.schwelle = 5; }), /schwelle/);
  assert.match(fehler((x) => { delete x.spuren[0].inserts[0].werte.mix; }), /mix/);
  assert.match(fehler((x) => { x.spuren[0].inserts[0].werte.zzz = 1; }), /zzz/);
  assert.match(fehler((x) => { x.spuren[0].inserts[0].art = 'flanger'; }), /art/);
  assert.match(fehler((x) => { x.spuren[0].inserts[0].an = 1; }), /an/);
  assert.match(fehler((x) => { x.spuren[0].inserts[0].slot = MAX_INS_KOMP + 1; }), /slot/);
  assert.match(fehler((x) => { x.spuren[0].inserts[0].sc = 33; }), /sc/);
  assert.match(fehler((x) => { x.spuren[0].inserts = []; }), /inserts/);
  assert.match(fehler((x) => { x.returns[0].pre = false; }), /pre/);
  assert.match(fehler((x) => {
    x.spuren[0].inserts = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `z${n}`, art: 'komp', slot: n + 2, an: true, werte: { ...DEF } }));
  }), /höchstens 5/);
  assert.match(fehler((x) => { x.format = 'cypherdj-projekt/1'; delete x.gruppen; delete x.master; delete x.returns; delete x.naechste_id.return; delete x.spuren[1].inserts; }), /inserts/);
});

test('wiedergabe_traegt_kette: the request holds chain (art, slot, an) per strip and pre per return; /2 is chosen', () => {
  let p = mitAllem();
  p = setze(p, 's1'); p = setze(p, 's1', 'komp', { pos: 1 }); p = setze(p, 'g1'); p = setze(p, 'r1'); p = setze(p, 'master');
  p = ok(p, { befehl: 'insert_an', insert_id: 'i2', an: false }).projekt;
  p = ok(p, { befehl: 'return_aendern', return_id: 'r1', pre: true }).projekt;
  const w = uebersetze(p, { nr: 1, audioOrdner: '/x', frames: () => 1 });
  assert.equal(w.format, 'cypherdj-arr/2');
  // draht-2: the chain flag is structural and always true; the bypass of stage i2 (project an=false) lives in the row ins/komp/2/an only
  assert.deepEqual(w.spuren[0].chain, [{ art: 'komp', slot: 1, an: true }, { art: 'komp', slot: 2, an: true }]);
  assert.equal(w.spuren[1].chain, undefined);
  assert.deepEqual(w.gruppen[0].chain, [{ art: 'komp', slot: 3, an: true }]);
  assert.deepEqual(w.returns[0].chain, [{ art: 'komp', slot: 4, an: true }]); assert.equal(w.returns[0].pre, true);
  assert.deepEqual(w.pm, { chain: [{ art: 'komp', slot: 5, an: true }] });   // draht-1: the kern loader reads `pm`
  assert.equal(w.master, undefined, 'the old key `master` is gone (the loader would ignore it silently)');
  // only a chain on a plain track (no group, no return) still needs /2
  const n = uebersetze(setze(mit(1), 's1'), { nr: 1, audioOrdner: '/x', frames: () => 1 });
  assert.equal(n.format, 'cypherdj-arr/2'); assert.deepEqual(n.spuren[0].chain, [{ art: 'komp', slot: 1, an: true }]);
  // the view: chain structure counts, `an` and the values do not
  const sicht = (x) => kanonisch(wiedergabeSicht(x));
  assert.notEqual(sicht(p), sicht(ok(p, { befehl: 'insert_entfernen', insert_id: 'i1' }).projekt));
  assert.equal(sicht(p), sicht(ok(p, { befehl: 'insert_an', insert_id: 'i1', an: false }).projekt));
  assert.equal(sicht(p), sicht(ok(p, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'ratio', wert: 3 }).projekt));
});

test('golden: a project without inserts serialises, translates and views byte-identical to the recorded old format', () => {
  const golden = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'support', 'inserts_ohne_golden.json'), 'utf8'));
  const s = szenarioOhneInserts();
  assert.equal(s.kanonisch, golden.kanonisch);
  assert.equal(s.wiedergabe, golden.wiedergabe);
  assert.equal(s.sicht, golden.sicht);
  // negative control of the golden: one stage and the same scenario differs
  assert.notEqual(kanonisch(setze(s.projekt, 's1')), golden.kanonisch);
});

test('merge_inserts: a chain on either track refuses the merge; no chain on both passes', () => {
  const SHA = 'c'.repeat(64);
  const A = { spur_ids: ['s1', 's2'], von_beat: 4, bis_beat: 12 };
  const grund = (f) => { try { f(); } catch (e) { assert.ok(e instanceof MergeFehler, String(e)); return e.grund; } return null; };
  const p = basisProjekt();
  assert.equal(grund(() => mergePlan(p, A, 'andreas')), null, 'negative control: no chain, the merge is planned');
  const eine = setze(p, 's1');
  assert.equal(grund(() => mergePlan(eine, A, 'andreas')), 'merge_inserts', 'chain on the first');
  assert.equal(grund(() => mergePlan(setze(p, 's2'), A, 'andreas')), 'merge_inserts', 'chain on the second');
  assert.equal(grund(() => mergePlan(setze(setze(p, 's1'), 's2'), A, 'andreas')), 'merge_inserts', 'identical chains are refused too');
  assert.equal(grund(() => mergePlan(setze(p, 's3'), A, 'andreas')), null, 'a chain on a track outside the merge does not matter');
  assert.ok(SHA);
});

test('spur_loeschen of the key track drops the key on every stage (no dangling sc, no silent re-binding by a reused number)', () => {
  let p = setze(mitAllem(), 's1', 'komp', { rest: { sc: 2 } });
  p = setze(p, 'master', 'komp', { rest: { sc: 2 } });
  p = setze(p, 's3', 'komp', { rest: { sc: 1 } });   // negative control: a key on another track stays (own number as key is refused since 1.10 T1, D13)
  const r = ok(p, { befehl: 'spur_loeschen', spur_id: 's2' }); pruefe(p, r);
  const ins = (q) => [q.spuren.find((s) => s.id === 's1').inserts[0], q.master.inserts[0], q.spuren.find((s) => s.id === 's3').inserts[0]];
  const [a, m, c] = ins(r.projekt);
  assert.ok(!('sc' in a), 'track stage: key dropped'); assert.ok(!('sc' in m), 'master stage: key dropped'); assert.equal(c.sc, 1, 'other key kept');
  const reset = r.regler_aenderungen.filter((x) => x.pfad.endsWith('/sc'));
  assert.deepEqual(reset.map((x) => x.wert), [0, 0], JSON.stringify(reset));
  // a new track taking the freed number is not keyed
  const n = ok(r.projekt, { befehl: 'spur_neu', art: 'audio', name: 'N' }).projekt;
  assert.ok(n.spuren.some((s) => s.nr === 2));
  assert.ok(!('sc' in ins(n)[0]));
  // negative control: deleting a track nobody keys on emits no sc row
  const harmlos = ok(setze(mitAllem(), 's1', 'komp', { rest: { sc: 3 } }), { befehl: 'spur_loeschen', spur_id: 's2' });
  assert.deepEqual(harmlos.regler_aenderungen.filter((x) => x.pfad.endsWith('/sc')), []);
});

test('loader: a sidechain key on a track number that does not exist is refused, like the command does (review vertrag-2)', () => {
  const p = mitAllem();
  const r = ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp', sc: 2 });
  assert.equal(pruefeProjekt(r.projekt).fehler, undefined, 'positive control: a key on an existing track loads');
  const q = structuredClone(r.projekt);
  q.spuren[0].inserts[0].sc = 7;
  assert.match(pruefeProjekt(q).fehler ?? '', /sc: Spur 7 existiert nicht/);
});

// ---- 1.10 slice 4b T12: the eq and saett stages ------------------------------------------------------------------------------------------------
const EQ_ZEILEN = INSERT_ARTEN.eq.parameter.filter((q) => q.name !== 'an');
test('4b: limits - the eq and saett pools are the measured sizes (T11), the project accepts both kinds', () => {
  assert.equal(MAX_INS_EQ, INSERT_ARTEN.eq.instanzen, 'the eq pool is the generated size');
  assert.equal(MAX_INS_SAETT, INSERT_ARTEN.saett.instanzen, 'the saett pool is the generated size');
  assert.equal(EQ_ZEILEN.length, 58 + 8 * 3 + 2 + 1, 'out, propq, 8 x 7 band rows, 8 x 3 dynamic rows (d<m>/dyn, schwelle, bereich), dyn_attack, dyn_release and the key row sc (strand 5 slice 4)');
});

test('4b: insert_setzen eq: defaults from the contract, a band parameter travels as ins/eq/1/b3/gain, `an` last; saett likewise', () => {
  const p = mit(1);
  const e = ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq' }); pruefe(p, e);
  assert.equal(e.projekt.spuren[0].inserts[0].art, 'eq');
  assert.equal(Object.keys(e.projekt.spuren[0].inserts[0].werte).length, 84);
  assert.equal(e.projekt.spuren[0].inserts[0].sc, undefined, 'only the compressor has a key');
  assert.deepEqual(e.regler_aenderungen, [{ pfad: 'ins/eq/1/an', wert: 1 }], 'defaults equal the pool defaults: only `an` differs');
  const w = ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq', werte: { 'b3/gain': 6, 'b3/an': 1, out: -3 } });
  const pf = w.regler_aenderungen.map((x) => x.pfad);
  assert.equal(pf.at(-1), 'ins/eq/1/an', 'the switch of the stage is last');
  assert.deepEqual(new Set(pf), new Set(['ins/eq/1/out', 'ins/eq/1/b3/an', 'ins/eq/1/b3/gain', 'ins/eq/1/an']));
  const s = ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'saett', werte: { drive: 20 } });
  assert.deepEqual(s.regler_aenderungen, [{ pfad: 'ins/saett/1/drive', wert: 20 }, { pfad: 'ins/saett/1/an', wert: 1 }]);
  // negative control: the compressor next to it still behaves as in 4a
  assert.deepEqual(ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp' }).regler_aenderungen, [{ pfad: 'ins/komp/1/an', wert: 1 }]);
});

test('4b: refusals - range, integer steps, unknown name, key on a non-compressor, pool full (ins_voll) with the stage next to it accepted', () => {
  const p = mit(2);
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq', werte: { 'b1/gain': 25 } }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq', werte: { 'b1/typ': 7 } }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq', werte: { 'b1/typ': 1.5 } }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq', werte: { 'b9/gain': 1 } }, 'argument_unbekannt');
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq', werte: { schwelle: -10 } }, 'argument_unbekannt');
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'saett', werte: { drive: 37 } }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'saett', sc: 2 }, 'argument_unbekannt');
  assert.equal(ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq', werte: { 'b1/gain': 24, 'b1/typ': 6 } }).projekt.spuren[0].inserts.length, 1, 'negative control: the edges are accepted');
  // a second eq is accepted and takes slot 2, one beyond the pool is ins_voll anywhere, a saett next to it is not (the kinds count separately)
  const q = ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq' }).projekt;
  const q2 = ok(q, { befehl: 'insert_setzen', strang_id: 's2', pos: 0, art: 'eq' });
  assert.ok(q2.regler_aenderungen.some((c) => c.pfad === 'ins/eq/2/an' && c.wert === 1), 'the second eq takes slot 2');
  const { projekt: voll } = poolVoll('eq', MAX_INS_EQ);
  lehntAb(voll, { befehl: 'insert_setzen', strang_id: 'master', pos: 0, art: 'eq' }, 'ins_voll');
  assert.equal(ok(voll, { befehl: 'insert_setzen', strang_id: 'master', pos: 0, art: 'saett' }).projekt.master.inserts.length, 1);
  // insert_param_setzen: eq band parameter ok, sc on a saturator refused, unknown refused
  const id = q.spuren[0].inserts[0].id;
  assert.deepEqual(ok(q, { befehl: 'insert_param_setzen', insert_id: id, param: 'b2/freq', wert: 123 }).regler_aenderungen, [{ pfad: 'ins/eq/1/b2/freq', wert: 123 }]);
  const sa = ok(q, { befehl: 'insert_setzen', strang_id: 's1', pos: 1, art: 'saett' }).projekt;   // sc on a saturator refused (the eq has a key since strand 5 slice 4)
  lehntAb(sa, { befehl: 'insert_param_setzen', insert_id: sa.spuren[0].inserts[1].id, param: 'sc', wert: 1 }, 'argument_unbekannt');
  lehntAb(q, { befehl: 'insert_param_setzen', insert_id: id, param: 'b2/freq', wert: 5 }, 'argument_ungueltig');
  lehntAb(q, { befehl: 'insert_param_setzen', insert_id: id, param: 'b9/freq', wert: 500 }, 'argument_unbekannt');
});

test('4b T13: eq and saett may sit on several strips (the delay compensation of the core aligns them); the temporary refusal pdc_fehlt is gone', () => {
  const p = mit(3);
  const a = ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq' }).projekt;
  const b = ok(a, { befehl: 'insert_setzen', strang_id: 's2', pos: 0, art: 'saett' }).projekt;
  assert.equal(b.spuren[0].inserts.length, 1);
  assert.equal(b.spuren[1].inserts.length, 1);
  assert.equal(ok(b, { befehl: 'insert_setzen', strang_id: 's3', pos: 0, art: 'komp' }).projekt.spuren[2].inserts.length, 1, 'a compressor on a third strip');
  assert.equal(GRUND_TEXT.pdc_fehlt, undefined, 'the reason text is removed with the refusal');
});

test('4b: leicht path equals general path for an eq band change; undo of a removed eq restores slot and values and resets through controls', () => {
  const p = mit(1);
  const e = ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq', werte: { 'b2/gain': 5, 'b2/an': 1 } }).projekt;
  const id = e.spuren[0].inserts[0].id;
  gleichLeichtVoll(e, { befehl: 'insert_param_setzen', insert_id: id, param: 'b2/gain', wert: -4 });
  gleichLeichtVoll(e, { befehl: 'insert_an', insert_id: id, an: false });
  const x = ok(e, { befehl: 'insert_entfernen', insert_id: id });
  assert.equal(x.projekt.spuren[0].inserts, undefined);
  assert.equal(x.regler_aenderungen[0].pfad, 'ins/eq/1/an', 'a removed stage switches off first');
  assert.ok(x.regler_aenderungen.some((c) => c.pfad === 'ins/eq/1/b2/gain' && c.wert === 0), 'and resets its values to the pool defaults');
  assert.ok(x.regler_aenderungen.every((c) => c.pfad.startsWith('ins/eq/1/')));
});

test('4b: model validation - eq values are closed to the kind (a compressor name on an eq, a missing band row, an sc on a saett)', () => {
  const p = ok(mit(1), { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq' }).projekt;
  assert.equal(pruefeProjekt(p).fehler, undefined);
  const mut = (f) => { const c = JSON.parse(JSON.stringify(p)); f(c.spuren[0].inserts[0]); return pruefeProjekt(c).fehler; };
  assert.ok(mut((i) => { i.werte.schwelle = -10; }), 'a compressor name');
  assert.ok(mut((i) => { delete i.werte['b8/platz']; }), 'a missing band row');
  assert.ok(mut((i) => { i.werte['b1/typ'] = 9; }), 'out of range');
  assert.ok(mut((i) => { i.sc = 2; }), 'a key on an eq');
  assert.equal(mut((i) => { i.slot = MAX_INS_EQ; }), undefined, 'the last slot is inside the pool');
  assert.ok(mut((i) => { i.slot = MAX_INS_EQ + 1; }), 'slot beyond the pool');
  assert.ok(mut((i) => { i.art = 'saett'; }), 'saett with eq values');
});

// ---------- package 1.16 rest U2: preset origin on a stage and insert_werte_setzen (C3: written against `sc`, no 1.10 key object on the base) ----------
const ID = 'werk:komp/drum-bus';
test('insert preset: insert_setzen takes an optional preset id; the file check accepts it; a malformed id is refused', () => {
  const p = mit(1);
  const r = ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp', werte: { ratio: 4 }, preset: ID }); pruefe(p, r);
  assert.deepEqual(r.projekt.spuren[0].inserts[0], { id: 'i1', art: 'komp', slot: 1, an: true, werte: { ...DEF, ratio: 4 }, preset: ID });
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp', preset: 'werk:komp' }, 'argument_ungueltig');
  const f = structuredClone(r.projekt); f.spuren[0].inserts[0].preset = 'x:komp/a';
  assert.ok('fehler' in pruefeProjekt(f));
  assert.equal('preset' in setze(p, 's1').spuren[0].inserts[0], false, 'negative control: no preset given, no key');
});

test('insert_werte_setzen: partial values with the insert_setzen ranges, preset set or cleared with null; never touches an or sc; refusals', () => {
  let p = mit(2);
  p = ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp', sc: 2 }).projekt;
  p = ok(p, { befehl: 'insert_an', insert_id: 'i1', an: false }).projekt;
  const r = ok(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { schwelle: -30, mix: 0.5 }, preset: ID }); pruefe(p, r);
  assert.deepEqual(r.projekt.spuren[0].inserts[0], { id: 'i1', art: 'komp', slot: 1, an: false, werte: { ...DEF, schwelle: -30, mix: 0.5 }, sc: 2, preset: ID });
  const weg = ok(r.projekt, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: {}, preset: null }); pruefe(r.projekt, weg);
  assert.equal('preset' in weg.projekt.spuren[0].inserts[0], false);
  assert.deepEqual(weg.projekt.spuren[0].inserts[0].werte, r.projekt.spuren[0].inserts[0].werte);
  lehntAb(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { schwelle: -61 } }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { ratio: 21 } }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { an: 1 } }, 'argument_unbekannt');
  lehntAb(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { sc: 1 } }, 'argument_unbekannt');
  lehntAb(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: {} }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { ratio: 2 }, preset: 'nope' }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { ratio: 2 }, an: true }, 'argument_unbekannt');
  lehntAb(p, { befehl: 'insert_werte_setzen', insert_id: 'i9', werte: { ratio: 2 } }, 'insert_unbekannt');
  // negative control: edge values of the range pass
  assert.equal(ok(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { schwelle: -60, ratio: 20 } }).projekt.spuren[0].inserts[0].werte.ratio, 20);
});

test('insert_werte_setzen core effect: no new playback, exactly one control per changed value, a preset-only change sends nothing', () => {
  const p = setze(mit(1), 's1');
  const r = ok(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { schwelle: -30, ratio: 4, mix: 0.5 }, preset: ID });
  assert.equal(r.betrifft_wiedergabe, false);
  assert.deepEqual(r.regler_aenderungen, [{ pfad: 'ins/komp/1/schwelle', wert: -30 }, { pfad: 'ins/komp/1/mix', wert: 0.5 }], 'ratio 4 equals the old value: not sent');
  const nur = ok(r.projekt, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: {}, preset: 'werk:komp/bus-glue' });
  assert.equal(nur.betrifft_wiedergabe, false);
  assert.deepEqual(nur.regler_aenderungen, []);
  gleichLeichtVoll(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { schwelle: -30 }, preset: ID });
});

test('preset_nicht_in_sicht: a stage preset and a device preset are not part of the playback view', () => {
  const p = setze(mit(1), 's1');
  const r = ok(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: {}, preset: ID });
  assert.equal(kanonisch(wiedergabeSicht(r.projekt)), kanonisch(wiedergabeSicht(p)));
  let q = ok(neuesProjekt('T'), { befehl: 'spur_neu', art: 'instrument', geraet: { art: 'intern', name: 'rb338', parameter: { cutoff: 0.3 } } }).projekt;
  const d = ok(q, { befehl: 'spur_aendern', spur_id: 's1', geraet: { art: 'intern', name: 'rb338', parameter: { cutoff: 0.3 }, preset: 'werk:rb338/dark-dub' } });
  assert.equal(d.betrifft_wiedergabe, false, 'adding only geraet.preset needs no new playback');
  assert.equal(kanonisch(wiedergabeSicht(d.projekt)), kanonisch(wiedergabeSicht(q)));
});

test('undo of insert_werte_setzen restores the values and the preset field; merge_inserts still refuses a stage with a preset', (t) => {
  const uhr = { t: 1000 };
  const w = new Verlauf(path.join(tmpOrdner(t), 'undo.jsonl'), { jetzt: () => uhr.t, zeitgeber: false });
  const A = { quelle: 'andreas', label: 'x' };
  let q = aendere(w, mit(1), [{ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp', preset: 'werk:komp/bus-glue' }], A).projekt;
  const vorher = structuredClone(q.spuren[0].inserts[0]);
  uhr.t += 5000; q = aendere(w, q, [{ befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { schwelle: -40, knie: 0 }, preset: ID }], A).projekt;
  assert.equal(q.spuren[0].inserts[0].preset, ID);
  const u = rueckgaengig(w, q, { quelle: 'andreas' });
  assert.deepEqual(u.projekt.spuren[0].inserts[0], vorher);
  const m = setze(basisProjekt(), 's2');
  const mp = ok(m, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: {}, preset: ID }).projekt;
  assert.throws(() => mergePlan(mp, { spur_ids: ['s1', 's2'], von_beat: 4, bis_beat: 12 }, 'andreas'), (e) => e instanceof MergeFehler && e.grund === 'merge_inserts');
});

// ---------- integration of 1.16 rest (insert_werte_setzen, written against the compressor only) with 1.10 slice 4b/4c (eq, saett, rack) ----------
test('integration: insert_werte_setzen on an eq and a saett stage takes the names, ranges and steps of that kind; one control per changed value', () => {
  let p = mit(1);
  p = setze(p, 's1', 'eq'); p = setze(p, 's1', 'saett', { pos: 1 });
  const eq = ok(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { 'b3/gain': 6, 'b3/typ': 2, out: -3 }, preset: ID }); pruefe(p, eq);
  assert.equal(eq.projekt.spuren[0].inserts[0].werte['b3/gain'], 6);
  assert.equal(eq.projekt.spuren[0].inserts[0].preset, ID);
  assert.equal(eq.betrifft_wiedergabe, false);
  assert.deepEqual(new Set(eq.regler_aenderungen.map((x) => x.pfad)), new Set(['ins/eq/1/b3/gain', 'ins/eq/1/b3/typ', 'ins/eq/1/out']));
  const sa = ok(p, { befehl: 'insert_werte_setzen', insert_id: 'i2', werte: { drive: 20, mix: 0.5 } }); pruefe(p, sa);
  assert.deepEqual(sa.regler_aenderungen, [{ pfad: 'ins/saett/1/drive', wert: 20 }, { pfad: 'ins/saett/1/mix', wert: 0.5 }]);
  gleichLeichtVoll(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { 'b3/gain': 6 }, preset: ID });
  // refusals of the kind: a compressor name on an eq, a band out of range, a step value that is no integer; `an` and `sc` stay out
  lehntAb(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { schwelle: -10 } }, 'argument_unbekannt');
  lehntAb(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { 'b1/gain': 25 } }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { 'b1/typ': 1.5 } }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { an: 1 } }, 'argument_unbekannt');
  lehntAb(p, { befehl: 'insert_werte_setzen', insert_id: 'i2', werte: { sc: 1 } }, 'argument_unbekannt');
  // negative control: the compressor still takes its own names, and the edge of the eq range passes
  assert.equal(ok(setze(mit(1), 's1'), { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { schwelle: -30 } }).projekt.spuren[0].inserts[0].werte.schwelle, -30);
  assert.equal(ok(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { 'b1/gain': 24, 'b1/typ': 6 } }).projekt.spuren[0].inserts[0].werte['b1/typ'], 6);
});

test('integration: insert_werte_setzen refuses a value a rack macro drives (param_gemappt, as insert_param_setzen does); other values of the stage pass', () => {
  let p = setze(mit(1), 's1', 'eq');
  p = ok(p, { befehl: 'rack_setzen', strang_id: 's1', makros: [{ ziel: [{ insert: 'i1', param: 'b2/gain', von: -6, bis: 6 }] }] }).projekt;
  lehntAb(p, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'b2/gain', wert: 1 }, 'param_gemappt');   // the rule the new command must follow
  lehntAb(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { 'b2/gain': 1, out: -3 } }, 'param_gemappt');
  const frei = ok(p, { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { 'b3/gain': 1, out: -3 } });   // negative control: no mapped value in it
  assert.equal(frei.projekt.spuren[0].inserts[0].werte.out, -3);
});

// ---------- defect of 1.10 slice 4b found by the integration: eq band rows are named 'b3/gain', a patch path split at every '/' could not address them ----------
test('integration: a change of an eq band row (name with a slash) round-trips through the patches, the general and the light path, and through undo and redo', (t) => {
  const p = setze(mit(1), 's1', 'eq');
  for (const b of [{ befehl: 'insert_param_setzen', insert_id: 'i1', param: 'b3/gain', wert: 6 },
    { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { 'b2/freq': 123, 'b2/typ': 2, out: -3 } }]) {
    const r = ok(p, b); pruefe(p, r);   // forward and back patch apply and restore
    gleichLeichtVoll(p, b);             // the fast path writes the same patches
  }
  const uhr = { t: 1000 };
  const w = new Verlauf(path.join(tmpOrdner(t), 'undo-eq.jsonl'), { jetzt: () => uhr.t, zeitgeber: false });
  const A = { quelle: 'andreas', label: 'x' };
  let q = aendere(w, p, [{ befehl: 'insert_param_setzen', insert_id: 'i1', param: 'b3/gain', wert: 6 }], A).projekt;
  assert.equal(q.spuren[0].inserts[0].werte['b3/gain'], 6);
  const u = rueckgaengig(w, q, { quelle: 'andreas' });
  assert.equal(u.projekt.spuren[0].inserts[0].werte['b3/gain'], p.spuren[0].inserts[0].werte['b3/gain'], 'undo restores the band gain');
  // negative control: a row without a slash (the compressor) takes the same way
  const k = setze(mit(1), 's1');
  pruefe(k, ok(k, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'schwelle', wert: -30 }));
});

// ---- limiter kind (master limiter, task 2): lim, pool 1, no key, no preset -----------------------------------------------------------------------
test('lim: the pool is the contract pool (2 since arr-fx slice 2, 8 since strand 1 slice 4) and the kind is accepted', () => {
  assert.equal(MAX_INS_LIM, INSERT_ARTEN.lim.instanzen);
});

test('lim: insert_setzen on the master without values gives only the switch; with decke the value row comes first, `an` last', () => {
  const p = mit(1);
  const a = ok(p, { befehl: 'insert_setzen', strang_id: 'master', pos: 0, art: 'lim' });
  assert.deepEqual(a.regler_aenderungen, [{ pfad: 'ins/lim/1/an', wert: 1 }]);
  pruefe(p, a);
  const b = ok(p, { befehl: 'insert_setzen', strang_id: 'master', pos: 0, art: 'lim', werte: { decke: -3 } });
  assert.deepEqual(b.regler_aenderungen, [{ pfad: 'ins/lim/1/decke', wert: -3 }, { pfad: 'ins/lim/1/an', wert: 1 }]);
});

test('lim: ranges (decke -60..0, abklingen 1..2000), unknown names and no key; the edges are accepted', () => {
  const p = mit(1);
  const lim = (extra) => ({ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'lim', ...extra });
  lehntAb(p, lim({ werte: { decke: -60.1 } }), 'argument_ungueltig');
  lehntAb(p, lim({ werte: { decke: 0.1 } }), 'argument_ungueltig');
  lehntAb(p, lim({ werte: { abklingen: 0.5 } }), 'argument_ungueltig');
  lehntAb(p, lim({ werte: { schwelle: -10 } }), 'argument_unbekannt');
  lehntAb(p, lim({ sc: 2 }), 'argument_unbekannt');
  for (const werte of [{ decke: -60 }, { decke: 0 }, { abklingen: 1 }, { abklingen: 2000 }]) {
    assert.equal(ok(p, lim({ werte })).projekt.spuren[0].inserts.length, 1, `negative control: ${JSON.stringify(werte)} is accepted`);
  }
});

test('lim: the pool counts over the whole project; a compressor next to it is fine', () => {
  let p = ok(mit(MAX_INS_LIM), { befehl: 'insert_setzen', strang_id: 'master', pos: 0, art: 'lim' }).projekt;
  p = ok(p, { befehl: 'insert_setzen', strang_id: 's2', pos: 0, art: 'lim' }).projekt;   // the second limiter takes slot 2
  assert.equal(p.spuren[1].inserts[0].slot, 2);
  for (let i = 3; i <= MAX_INS_LIM; i++) p = ok(p, { befehl: 'insert_setzen', strang_id: `s${i}`, pos: 0, art: 'lim' }).projekt;   // fill the rest of the pool
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'lim' }, 'ins_voll');
  assert.equal(ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp' }).projekt.spuren[0].inserts.length, 1);
});

test('lim: model validation - the last slot of the pool passes, the one beyond it does not', () => {
  const p = ok(mit(1), { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'lim' }).projekt;
  assert.equal(pruefeProjekt(p).fehler, undefined);
  const c = JSON.parse(JSON.stringify(p)); c.spuren[0].inserts[0].slot = MAX_INS_LIM;
  assert.equal(pruefeProjekt(c).fehler, undefined, 'the last slot of the pool');
  c.spuren[0].inserts[0].slot = MAX_INS_LIM + 1;
  assert.ok(pruefeProjekt(c).fehler, 'one slot beyond the pool');
});

test('lim: a project without a limiter still sets the lim rows of every pool slot at the defaults with the switch off', async () => {
  const { alleInsertRegler } = await import('../areas/proj/mapping.ts');
  const rows = alleInsertRegler(neuesProjekt('N')).filter((r) => r.pfad.startsWith('ins/lim/'));
  assert.deepEqual(rows, Array.from({ length: MAX_INS_LIM }, (_, i) => [{ pfad: `ins/lim/${i + 1}/decke`, wert: -1 }, { pfad: `ins/lim/${i + 1}/abklingen`, wert: 80 }, { pfad: `ins/lim/${i + 1}/an`, wert: 0 }]).flat());
});

// ---- utility kind (arr-fx slice 1): width, mono below, gain, balance; pool 8, no key, no preset, latency 0 -----------------------------------------
const alleInsertsVon = (p, id) => (id === 'master' ? p.master : [...p.spuren, ...p.gruppen, ...(p.returns ?? [])].find((x) => x.id === id)).inserts ?? [];
const UTIL_DEF = { breite: 1, mono_unter: 0, gain: 0, balance: 0 };
test('utility: the pool is 8, the contract has the five rows and no latency, the kind is accepted', () => {
  assert.equal(MAX_INS_UTIL, 8);
  assert.equal(INSERT_ARTEN.utility.latenz, 0);
  assert.deepEqual(INSERT_ARTEN.utility.parameter.map((q) => q.name), ['an', 'breite', 'mono_unter', 'gain', 'balance']);
});

test('utility: insert_setzen on a track, a group, a return and the master; defaults, the rows (values first, `an` last)', () => {
  const p = mitAllem();
  for (const strang of ['s1', 'g1', 'r1', 'master']) {
    const r = ok(p, { befehl: 'insert_setzen', strang_id: strang, pos: 0, art: 'utility' }); pruefe(p, r);
    const ins = alleInsertsVon(r.projekt, strang);
    assert.deepEqual(ins, [{ id: 'i1', art: 'utility', slot: 1, an: true, werte: UTIL_DEF }], strang);
    assert.deepEqual(r.regler_aenderungen, [{ pfad: 'ins/utility/1/an', wert: 1 }], `${strang}: defaults equal the pool defaults, only the switch differs`);
    assert.equal(r.betrifft_wiedergabe, true);
  }
  const b = ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'utility', werte: { breite: 1.6, mono_unter: 120 } });
  assert.deepEqual(b.regler_aenderungen, [{ pfad: 'ins/utility/1/breite', wert: 1.6 }, { pfad: 'ins/utility/1/mono_unter', wert: 120 }, { pfad: 'ins/utility/1/an', wert: 1 }]);
  pruefe(p, b);
  gleichLeichtVoll(b.projekt, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'breite', wert: 0.4 });
});

test('utility: ranges (breite 0..4, mono_unter 0..500, gain -60..24, balance -1..1), unknown names, no key; the edges are accepted', () => {
  const p = mit(1);
  const u = (extra) => ({ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'utility', ...extra });
  lehntAb(p, u({ werte: { breite: 4.01 } }), 'argument_ungueltig');
  lehntAb(p, u({ werte: { breite: -0.01 } }), 'argument_ungueltig');
  lehntAb(p, u({ werte: { mono_unter: 501 } }), 'argument_ungueltig');
  lehntAb(p, u({ werte: { mono_unter: 0.5 } }), 'argument_ungueltig');   // 0 < v < 1: the core would switch the bass mono on while the page says off
  lehntAb(p, u({ werte: { mono_unter: 0.99 } }), 'argument_ungueltig');
  lehntAb(p, u({ werte: { gain: 24.5 } }), 'argument_ungueltig');
  lehntAb(p, u({ werte: { balance: 1.1 } }), 'argument_ungueltig');
  lehntAb(p, u({ werte: { decke: -1 } }), 'argument_unbekannt');
  lehntAb(p, u({ sc: 2 }), 'argument_unbekannt');
  lehntAb(p, u({ key: { quelle: 'spur', nr: 1, punkt: 'post' } }), 'argument_unbekannt');
  for (const werte of [{ breite: 0 }, { breite: 4 }, { mono_unter: 0 }, { mono_unter: 1 }, { mono_unter: 19 }, { mono_unter: 500 }, { gain: -60 }, { gain: 24 }, { balance: -1 }, { balance: 1 }]) {
    assert.equal(ok(p, u({ werte })).projekt.spuren[0].inserts.length, 1, `negative control: ${JSON.stringify(werte)} is accepted`);
  }
  const k = setze(p, 's1', 'utility');
  lehntAb(k, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'sc', wert: 2 }, 'argument_unbekannt');
  assert.equal(ok(k, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'breite', wert: 1.5 }).projekt.spuren[0].inserts[0].werte.breite, 1.5);
  lehntAb(k, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'mono_unter', wert: 0.5 }, 'argument_ungueltig');   // the same rule through the single-value door
  assert.equal(ok(k, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'mono_unter', wert: 0 }).projekt.spuren[0].inserts[0].werte.mono_unter, 0);
});

test('utility: the pool of eight counts over the whole project; the ninth is ins_voll, a compressor next to it is fine', () => {
  let p = mit(3);
  for (const [strang, n] of [['s1', 3], ['s2', 3], ['s3', 2]]) for (let pos = 0; pos < n; pos++) p = setze(p, strang, 'utility', { pos });
  assert.equal(alleInsertsVon(p, 's1').length + alleInsertsVon(p, 's2').length + alleInsertsVon(p, 's3').length, MAX_INS_UTIL);
  lehntAb(p, { befehl: 'insert_setzen', strang_id: 'master', pos: 0, art: 'utility' }, 'ins_voll');
  assert.equal(ok(p, { befehl: 'insert_setzen', strang_id: 'master', pos: 0, art: 'komp' }).projekt.master.inserts.length, 1);
});

test('utility: model validation - slot 8 passes, slot 9 is beyond the pool; a project without a utility sets its 40 rows at the defaults with the switch off', async () => {
  const p = ok(mit(1), { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'utility' }).projekt;
  const c = JSON.parse(JSON.stringify(p)); c.spuren[0].inserts[0].slot = 8;
  assert.equal(pruefeProjekt(c).fehler, undefined);
  c.spuren[0].inserts[0].slot = 9;
  assert.ok(pruefeProjekt(c).fehler, 'slot 9 of a pool of eight');
  const { alleInsertRegler } = await import('../areas/proj/mapping.ts');
  const rows = alleInsertRegler(neuesProjekt('N')).filter((r) => r.pfad.startsWith('ins/utility/'));
  assert.equal(rows.length, 8 * 5);
  assert.deepEqual(rows.slice(0, 5), [{ pfad: 'ins/utility/1/breite', wert: 1 }, { pfad: 'ins/utility/1/mono_unter', wert: 0 }, { pfad: 'ins/utility/1/gain', wert: 0 },
    { pfad: 'ins/utility/1/balance', wert: 0 }, { pfad: 'ins/utility/1/an', wert: 0 }]);
});

test('utility: the playback chain entry is {art: utility, slot, an: true}; the project stage with an off still goes into the chain (the bypass is a row)', () => {
  let p = setze(mit(1), 's1', 'utility');
  p = ok(p, { befehl: 'insert_an', insert_id: 'i1', an: false }).projekt;
  const w = uebersetze(p, { nr: 1, audioOrdner: '/x', frames: () => 1 });
  assert.deepEqual(w.spuren[0].chain, [{ art: 'utility', slot: 1, an: true }]);
});

// ---- bk kind (arr-bk slice 3): a Baukasten effect graph as a stage; pool 8, knobs k1..k64, the graph is part of the stage ------------------------------
// the graph lookup the server injects (findeGraph): an effect graph has an `eingang` node, an instrument graph does not, anything else is unknown
const GRAPHEN = { 'fx-delay-sync': 'effekt', 'fx-echo-achtel': 'effekt', 'juno-pad': 'instrument' };
const graphArt = (n) => GRAPHEN[n] ?? null;
const mitGraph = (p, befehle) => fuehreListeAus(p, befehle, { graphArt });
const BK = (strang, extra = {}) => ({ befehl: 'insert_setzen', strang_id: strang, pos: 0, art: 'bk', graph: 'fx-delay-sync', ...extra });
const BK_DEF = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`k${i + 1}`, 0.5]));
const abGraph = (p, befehle, grund, teil) => assert.throws(() => mitGraph(p, befehle), (e) => e instanceof BefehlFehler && e.grund === grund && (!teil || e.message.includes(teil)),
  `expected ${grund} (${teil}) for ${JSON.stringify(befehle).slice(0, 100)}`);

test('bk: the pool is 16, the contract has an and k1..k64 and no fixed latency, the kind is accepted', () => {
  assert.equal(MAX_INS_BK, 16);
  assert.equal(INSERT_ARTEN.bk.latenz, 0);
  assert.deepEqual(INSERT_ARTEN.bk.parameter.map((q) => q.name), ['an', ...Array.from({ length: 64 }, (_, i) => `k${i + 1}`)]);
  assert.ok(INSERT_ARTEN.bk.parameter.slice(1).every((q) => q.min === 0 && q.max === 1 && q.vorgabe === 0.5));
});

test('bk: insert_setzen on a track, a group, a return and the master carries the graph; defaults, the rows (values first, `an` last)', () => {
  const p = mitAllem();
  for (const strang of ['s1', 'g1', 'r1', 'master']) {
    const r = mitGraph(p, [BK(strang)]); pruefe(p, r);
    assert.deepEqual(alleInsertsVon(r.projekt, strang), [{ id: 'i1', art: 'bk', slot: 1, an: true, werte: BK_DEF, graph: 'fx-delay-sync' }], strang);
    assert.deepEqual(r.regler_aenderungen, [{ pfad: 'ins/bk/1/an', wert: 1 }], `${strang}: defaults equal the pool defaults, only the switch differs`);
    assert.equal(r.betrifft_wiedergabe, true);
  }
  const b = mitGraph(p, [BK('s1', { werte: { k1: 0.8, k3: 0.1 } })]);
  assert.deepEqual(b.regler_aenderungen, [{ pfad: 'ins/bk/1/k1', wert: 0.8 }, { pfad: 'ins/bk/1/k3', wert: 0.1 }, { pfad: 'ins/bk/1/an', wert: 1 }]);
  pruefe(p, b);
  gleichLeichtVoll(b.projekt, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'k2', wert: 0.9 });
});

test('bk: the graph is checked with speaking reasons: missing, unknown, an instrument graph, a bad name, and a graph on a kind that has none', () => {
  const p = mit(1);
  abGraph(p, [{ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'bk' }], 'argument_ungueltig', 'effect graph name is required');
  abGraph(p, [BK('s1', { graph: 'gibtsnicht' })], 'argument_ungueltig', 'unknown graph gibtsnicht');
  abGraph(p, [BK('s1', { graph: 'juno-pad' })], 'argument_ungueltig', 'instrument graph');
  abGraph(p, [BK('s1', { graph: '../x' })], 'argument_ungueltig', 'graph name expected');
  abGraph(p, [{ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp', graph: 'fx-delay-sync' }], 'argument_unbekannt', 'only a bk stage has a graph');
  assert.equal(mitGraph(p, [BK('s1', { graph: 'fx-echo-achtel' })]).projekt.spuren[0].inserts[0].graph, 'fx-echo-achtel', 'negative control: an effect graph is accepted');
  // without the server's lookup only the name rule applies (the core checks again at load)
  assert.equal(ok(p, BK('s1')).projekt.spuren[0].inserts[0].art, 'bk');
});

test('bk: ranges (0..1), unknown names, no key; replace swaps the graph and keeps the slot; the pool of 16 counts over the project, the 17th is ins_voll', () => {
  const p = mit(3);
  lehntAb(p, BK('s1', { werte: { k1: 1.01 } }), 'argument_ungueltig');
  lehntAb(p, BK('s1', { werte: { k65: 0.5 } }), 'argument_unbekannt');
  lehntAb(p, BK('s1', { werte: { k0: 0.5 } }), 'argument_unbekannt');
  lehntAb(p, BK('s1', { werte: { k32: 1.01 } }), 'argument_ungueltig');
  assert.equal(mitGraph(p, [BK('s1', { werte: { k9: 0.2, k32: 0.9 } })]).projekt.spuren[0].inserts[0].werte.k32, 0.9, 'knobs 9 and 32 are accepted');
  assert.equal(mitGraph(p, [BK('s1', { werte: { k33: 0.2, k64: 0.9 } })]).projekt.spuren[0].inserts[0].werte.k64, 0.9, 'knobs 33 and 64 are accepted');
  lehntAb(p, BK('s1', { sc: 2 }), 'argument_unbekannt');
  const a = mitGraph(p, [BK('s1', { werte: { k1: 0.9 } })]).projekt;
  const t = mitGraph(a, [BK('s1', { ersetzen: true, graph: 'fx-echo-achtel' })]).projekt;
  assert.deepEqual([t.spuren[0].inserts[0].slot, t.spuren[0].inserts[0].graph, t.spuren[0].inserts[0].werte.k1], [1, 'fx-echo-achtel', 0.5], 'the swap keeps the slot, the knobs start at the defaults');
  assert.notEqual(kanonisch(wiedergabeSicht(a)), kanonisch(wiedergabeSicht(t)), 'another graph is another playback');
  let q = p;
  for (const [strang, n] of [['s1', 5], ['s2', 5], ['s3', 5]]) for (let pos = 0; pos < n; pos++) q = mitGraph(q, [BK(strang, { pos })]).projekt;
  q = mitGraph(q, [BK('master')]).projekt;   // the 16th stage is accepted
  abGraph(q, [BK('master', { pos: 1 })], 'ins_voll', 'all 16 bk stages');
  assert.equal(ok(q, { befehl: 'insert_setzen', strang_id: 'master', pos: 0, art: 'komp' }).projekt.master.inserts.length, 2, 'a compressor next to full bk pool is fine');
  assert.match(GRUND_TEXT.ins_voll, /16 Cypher Modular effects/);
});

test('bk: model validation - slot 16 passes, slot 17 is beyond the pool, a bk stage needs its graph, no other kind may carry one; a project without a bk stage sets its 1040 rows', async () => {
  const p = mitGraph(mit(1), [BK('s1')]).projekt;
  const c = JSON.parse(JSON.stringify(p)); c.spuren[0].inserts[0].slot = 16;
  assert.equal(pruefeProjekt(c).fehler, undefined);
  c.spuren[0].inserts[0].slot = 17;
  assert.ok(pruefeProjekt(c).fehler, 'slot 17 of a pool of 16');
  const d = JSON.parse(JSON.stringify(p)); delete d.spuren[0].inserts[0].graph;
  assert.ok(pruefeProjekt(d).fehler, 'a bk stage without a graph');
  const e = JSON.parse(JSON.stringify(setze(mit(1), 's1', 'komp'))); e.spuren[0].inserts[0].graph = 'fx-delay-sync';
  assert.ok(pruefeProjekt(e).fehler, 'a compressor with a graph');
  const { alleInsertRegler } = await import('../areas/proj/mapping.ts');
  const rows = alleInsertRegler(neuesProjekt('N')).filter((r) => r.pfad.startsWith('ins/bk/'));
  assert.equal(rows.length, 16 * 65);
  assert.deepEqual(rows.slice(0, 65).map((r) => r.pfad), [...Array.from({ length: 64 }, (_, i) => `ins/bk/1/k${i + 1}`), 'ins/bk/1/an']);
});

test('bk: the playback chain entry carries the graph; the stage with an off still goes into the chain; the graph is playback structure', () => {
  let p = mitGraph(mit(1), [BK('s1')]).projekt;
  p = ok(p, { befehl: 'insert_an', insert_id: 'i1', an: false }).projekt;
  const w = uebersetze(p, { nr: 1, audioOrdner: '/x', frames: () => 1 });
  assert.deepEqual(w.spuren[0].chain, [{ art: 'bk', slot: 1, an: true, graph: 'fx-delay-sync' }]);
  const q = mitGraph(setze(mit(1), 's1', 'komp'), [BK('s1', { pos: 1 })]).projekt;
  const w2 = uebersetze(q, { nr: 1, audioOrdner: '/x', frames: () => 1 });
  assert.deepEqual(w2.spuren[0].chain.map((c) => c.art), ['komp', 'bk']);
});

test('bk: an effect return (arr-bk slice 4) has the Hall off and one bk stage; without `effekt` the return keeps the Hall', () => {
  const p = mit(2);
  const r = mitGraph(p, [{ befehl: 'return_neu', name: 'Delay', effekt: { graph: 'fx-delay-sync' } }]); pruefe(p, r);
  const ret = r.projekt.returns[0];
  assert.equal(ret.hall.an, false, 'the Hall is off');
  assert.deepEqual(ret.inserts, [{ id: ret.inserts[0].id, art: 'bk', slot: 1, an: true, werte: BK_DEF, graph: 'fx-delay-sync' }]);
  assert.ok(r.regler_aenderungen.some((x) => x.pfad === 'ins/bk/1/an' && x.wert === 1) && r.regler_aenderungen.some((x) => x.pfad.endsWith('hall/an') && x.wert === 0), JSON.stringify(r.regler_aenderungen));
  // the send into it is the usual one
  const s = mitGraph(r.projekt, [{ befehl: 'send_setzen', strang_id: 's1', return_id: ret.id, db: -6 }]);
  assert.equal(s.projekt.spuren[0].sends[0].db, -6);
  // the default return is unchanged
  const h = ok(p, { befehl: 'return_neu' }).projekt.returns[0];
  assert.equal(h.hall.an, true); assert.equal(h.inserts, undefined);
  // refusals: effekt with hall, an instrument graph, an unknown key
  abGraph(p, [{ befehl: 'return_neu', hall: { an: true }, effekt: { graph: 'fx-delay-sync' } }], 'argument_ungueltig', 'exclude each other');
  abGraph(p, [{ befehl: 'return_neu', effekt: { graph: 'juno-pad' } }], 'argument_ungueltig', 'instrument graph');
  abGraph(p, [{ befehl: 'return_neu', effekt: { graph: 'fx-delay-sync', tempo: 1 } }], 'argument_unbekannt', 'effekt.tempo');
  assert.equal(mitGraph(p, [{ befehl: 'return_neu', effekt: { graph: 'fx-delay-sync', werte: { k1: 0.7 } } }]).projekt.returns[0].inserts[0].werte.k1, 0.7);
});

// ---- project open sends only the insert rows the core does not hold (plan strand 1 task 3.3; wave 30 R1 extends it to every control and to used slots) ----
test('alleRegler(p, bekannt): an insert row the core holds at the value it would get is left out, used slots too; unknown or different values stay', async () => {
  const { alleRegler } = await import('../areas/proj/mapping.ts');
  const { MAX_INS } = await import('../project/model.ts');
  const p = setze(mit(1), 's1', 'komp');
  p.spuren[0].inserts[0].slot = 3;
  const full = alleRegler(p).filter((r) => r.pfad.startsWith('ins/'));
  const ROWS = { ...Object.fromEntries(['komp', 'eq', 'saett', 'lim', 'utility', 'bk'].map((art) => [art, INSERT_ARTEN[art].parameter.length])), host: 1 };   // rows per slot from the contract
  const ins = (liste, art) => liste.filter((r) => r.pfad.startsWith(`ins/${art}/`));
  const nurIns = (bekannt) => alleRegler(p, bekannt).filter((r) => r.pfad.startsWith('ins/'));
  assert.equal(ins(full, 'komp').length, MAX_INS.komp * ROWS.komp, 'without bekannt: the whole komp list');
  assert.deepEqual(alleRegler(p, undefined).filter((r) => r.pfad.startsWith('ins/')), full, 'bekannt undefined = the whole list');
  const vorgabe = new Map(full.map((r) => [r.pfad, Math.fround(r.wert)]));   // the core reports the 32 bit float it holds
  const eqBekannt = (pfad) => (pfad.startsWith('ins/eq/') ? vorgabe.get(pfad) : null);
  const l = nurIns(eqBekannt);
  assert.equal(ins(l, 'eq').length, 0, 'no eq row: the core holds them all');
  assert.equal(ins(l, 'komp').length, MAX_INS.komp * ROWS.komp, 'komp: unknown rows all stay');
  const abw = (pfad) => (pfad === 'ins/eq/5/an' ? vorgabe.get(pfad) + 1 : eqBekannt(pfad));
  assert.deepEqual(ins(nurIns(abw), 'eq'), [{ pfad: 'ins/eq/5/an', wert: vorgabe.get('ins/eq/5/an') }], 'only the row whose known value differs');
  assert.deepEqual(nurIns((pfad) => vorgabe.get(pfad)), [], 'the core holds everything, used slot 3 included: nothing is sent');
  // negative control: a used slot whose known value differs is sent
  const einer = nurIns((pfad) => (pfad === 'ins/komp/3/an' ? vorgabe.get(pfad) + 1 : vorgabe.get(pfad)));
  assert.deepEqual(einer.map((r) => r.pfad), ['ins/komp/3/an']);
});

// ---- gate and mb kinds (strand 1 slice 4): noise gate (16 x 8 rows) and three-band compressor (8 x 24 rows); no key, no preset, latency 0 --------------
const vorgabeVon = (art) => Object.fromEntries(INSERT_ARTEN[art].parameter.filter((q) => q.name !== 'an' && q.name !== 'sc').map((q) => [q.name, q.vorgabe]));   // strand 13 slice 4: the mb key row sc is no stored value (as komp and eq)
test('gate and mb: the pools and the row counts are the contract ones, the kinds are accepted', () => {
  assert.equal(MAX_INS_GATE, INSERT_ARTEN.gate.instanzen);
  assert.equal(MAX_INS_MB, INSERT_ARTEN.mb.instanzen);
  assert.equal(INSERT_ARTEN.gate.latenz, 0);
  assert.equal(INSERT_ARTEN.mb.latenz, 0);
});

test('gate and mb: insert_setzen gives the contract defaults and `an` last; a given value travels first', () => {
  const p = mit(1);
  for (const art of ['gate', 'mb']) {
    const r = ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art }); pruefe(p, r);
    assert.deepEqual(r.projekt.spuren[0].inserts, [{ id: 'i1', art, slot: 1, an: true, werte: vorgabeVon(art) }], art);
    assert.deepEqual(r.regler_aenderungen, [{ pfad: `ins/${art}/1/an`, wert: 1 }], `${art}: only the switch differs from the pool defaults`);
    assert.equal(r.betrifft_wiedergabe, true);
  }
  const g = ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'gate', werte: { schwelle: -55 } });
  assert.deepEqual(g.regler_aenderungen, [{ pfad: 'ins/gate/1/schwelle', wert: -55 }, { pfad: 'ins/gate/1/an', wert: 1 }]);
});

test('gate and mb: ranges from the contract, no key, no graph; a band parameter of the mb is stored and travels as ins/mb/1/b2/ratio', () => {
  const p = mit(1);
  const s = (art, extra) => ({ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art, ...extra });
  lehntAb(p, s('gate', { werte: { schwelle: 1 } }), 'argument_ungueltig');
  lehntAb(p, s('gate', { werte: { ratio: 0.5 } }), 'argument_ungueltig');
  lehntAb(p, s('gate', { werte: { decke: 0 } }), 'argument_unbekannt');
  lehntAb(p, s('gate', { sc: 2 }), 'argument_unbekannt');
  lehntAb(p, s('mb', { werte: { 'b2/ratio': 21 } }), 'argument_ungueltig');
  lehntAb(p, s('mb', { werte: { 'b4/ratio': 2 } }), 'argument_unbekannt');
  lehntAb(p, s('mb', { graph: 'x' }), 'argument_unbekannt');
  assert.equal(ok(p, s('gate', { werte: { schwelle: -90, ratio: 100 } })).projekt.spuren[0].inserts.length, 1, 'negative control: the edges are accepted');
  const k = setze(p, 's1', 'mb');
  const r = ok(k, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'b2/ratio', wert: 4 });
  assert.equal(r.projekt.spuren[0].inserts[0].werte['b2/ratio'], 4);
  assert.deepEqual(r.regler_aenderungen, [{ pfad: 'ins/mb/1/b2/ratio', wert: 4 }]);
  assert.equal(pruefeProjekt(r.projekt).fehler, undefined);
  gleichLeichtVoll(k, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'b2/ratio', wert: 4 });
});

test('gate and mb: the pool counts over the whole project; one beyond it is ins_voll, a compressor next to it is fine', () => {
  for (const art of ['gate', 'mb']) {
    const max = INSERT_ARTEN[art].instanzen;
    const { projekt: p } = poolVoll(art, max);
    lehntAb(p, { befehl: 'insert_setzen', strang_id: 'master', pos: 0, art }, 'ins_voll');
    assert.equal(ok(p, { befehl: 'insert_setzen', strang_id: 'master', pos: 0, art: 'komp' }).projekt.master.inserts.length, 1, art);
  }
});

test('gate and mb: the playback chain entry is {art, slot, an: true}', () => {
  let p = setze(setze(mit(1), 's1', 'gate'), 's1', 'mb', { pos: 1 });
  const w = uebersetze(p, { nr: 1, audioOrdner: '/x', frames: () => 1 });
  assert.deepEqual(w.spuren[0].chain, [{ art: 'gate', slot: 1, an: true }, { art: 'mb', slot: 1, an: true }]);
});

test('gate and mb: alleInsertRegler emits every pool row of both kinds, free slots at the defaults with the switch off', async () => {
  const { alleInsertRegler } = await import('../areas/proj/mapping.ts');
  const rows = alleInsertRegler(neuesProjekt('N'));
  for (const art of ['gate', 'mb']) {
    const n = INSERT_ARTEN[art].parameter.length;
    const r = rows.filter((x) => x.pfad.startsWith(`ins/${art}/`));
    assert.equal(r.length, INSERT_ARTEN[art].instanzen * n, art);
    assert.deepEqual(r.slice(-1), [{ pfad: `ins/${art}/${INSERT_ARTEN[art].instanzen}/an`, wert: 0 }]);
  }
});

// ---- trans and bild kinds (strand 5 slice 3): transient shaper (32 x 6 rows) and three-band imager (16 x 7 rows); no key, no preset, latency 0 ----------
test('trans and bild: the pools and the row counts are the contract ones, the kinds are accepted, the saturator pool is 32', () => {
  assert.equal(MAX_INS_TRANS, INSERT_ARTEN.trans.instanzen); assert.equal(MAX_INS_TRANS, 32);
  assert.equal(MAX_INS_BILD, INSERT_ARTEN.bild.instanzen); assert.equal(MAX_INS_BILD, 16);
  assert.equal(MAX_INS_SAETT, 32);
  assert.equal(INSERT_ARTEN.trans.latenz, 0); assert.equal(INSERT_ARTEN.bild.latenz, 0);
});

test('trans and bild: insert_setzen gives the contract defaults and `an` last; a given value travels first', () => {
  const p = mit(1);
  for (const art of ['trans', 'bild']) {
    const r = ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art }); pruefe(p, r);
    assert.deepEqual(r.projekt.spuren[0].inserts, [{ id: 'i1', art, slot: 1, an: true, werte: vorgabeVon(art) }], art);
    assert.deepEqual(r.regler_aenderungen, [{ pfad: `ins/${art}/1/an`, wert: 1 }], `${art}: only the switch differs from the pool defaults`);
    assert.equal(r.betrifft_wiedergabe, true);
  }
  const t = ok(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'trans', werte: { angriff: 6 } });
  assert.deepEqual(t.regler_aenderungen, [{ pfad: 'ins/trans/1/angriff', wert: 6 }, { pfad: 'ins/trans/1/an', wert: 1 }]);
});

test('trans and bild: ranges from the contract (the low width only narrows), no key, no graph', () => {
  const p = mit(1);
  const s = (art, extra) => ({ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art, ...extra });
  lehntAb(p, s('trans', { werte: { angriff: 25 } }), 'argument_ungueltig');
  lehntAb(p, s('trans', { werte: { tempo: 0.5 } }), 'argument_ungueltig');
  lehntAb(p, s('trans', { werte: { decke: 0 } }), 'argument_unbekannt');
  lehntAb(p, s('trans', { sc: 2 }), 'argument_unbekannt');
  lehntAb(p, s('bild', { werte: { breite_tief: 1.5 } }), 'argument_ungueltig');
  lehntAb(p, s('bild', { werte: { breite_hoch: 2.5 } }), 'argument_ungueltig');
  lehntAb(p, s('bild', { graph: 'x' }), 'argument_unbekannt');
  assert.equal(ok(p, s('bild', { werte: { breite_tief: 0, breite_hoch: 2, breite_mitte: 2 } })).projekt.spuren[0].inserts.length, 1, 'negative control: the edges are accepted');
  const k = setze(p, 's1', 'bild');
  const r = ok(k, { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'breite_mitte', wert: 1.5 });
  assert.deepEqual(r.regler_aenderungen, [{ pfad: 'ins/bild/1/breite_mitte', wert: 1.5 }]);
  assert.equal(pruefeProjekt(r.projekt).fehler, undefined);
});

test('trans and bild: the pool counts over the whole project; one beyond it is ins_voll, a compressor next to it is fine', () => {
  for (const art of ['trans', 'bild']) {
    const max = INSERT_ARTEN[art].instanzen;
    const { projekt: p } = poolVoll(art, max);
    lehntAb(p, { befehl: 'insert_setzen', strang_id: 'master', pos: 0, art }, 'ins_voll');
    assert.equal(ok(p, { befehl: 'insert_setzen', strang_id: 'master', pos: 0, art: 'komp' }).projekt.master.inserts.length, 1, art);
  }
});

test('trans and bild: the playback chain entry is {art, slot, an: true}', () => {
  const p = setze(setze(mit(1), 's1', 'trans'), 's1', 'bild', { pos: 1 });
  const w = uebersetze(p, { nr: 1, audioOrdner: '/x', frames: () => 1 });
  assert.deepEqual(w.spuren[0].chain, [{ art: 'trans', slot: 1, an: true }, { art: 'bild', slot: 1, an: true }]);
});

test('trans and bild: alleInsertRegler emits every pool row of both kinds, free slots at the defaults with the switch off', async () => {
  const { alleInsertRegler } = await import('../areas/proj/mapping.ts');
  const rows = alleInsertRegler(neuesProjekt('N'));
  for (const art of ['trans', 'bild']) {
    const n = INSERT_ARTEN[art].parameter.length;
    const r = rows.filter((x) => x.pfad.startsWith(`ins/${art}/`));
    assert.equal(r.length, INSERT_ARTEN[art].instanzen * n, art);
    assert.deepEqual(r.slice(-1), [{ pfad: `ins/${art}/${INSERT_ARTEN[art].instanzen}/an`, wert: 0 }]);
  }
});
