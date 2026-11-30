// Mix round T1: the union model (pure). Candidates are command lists run through the reducer; the union checks and merges them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { neuesProjekt, MAX_INS, MAX_INSERTS_PRO_STRANG } from '../project/model.ts';
import { vergleiche } from '../project/commands.ts';
import { baueUnion, platzZeilen, pruefeKandidat, ZUSATZ_ARTEN, STUFEN_ABLEHNEN } from '../project/mix_union.ts';

const lauf = (p, b) => fuehreListeAus(p, b, { quelle: 'andreas' }).projekt;
const roh = (a, befehle) => {
  try { return { ok: true, p: lauf(a, befehle), befehle }; } catch (e) {
    if (!(e instanceof BefehlFehler)) throw e;
    return { ok: false, ablehnung: { grund: 'befehl_fehler', text: e.message, befehl_index: e.index ?? null } };
  }
};
const probe = (a) => (b) => lauf(a, [...b]);
const union = (a, listen) => baueUnion(a, listen.map((l) => roh(a, l)), probe(a));
const komp = (strang, pos, werte) => ({ befehl: 'insert_setzen', strang_id: strang, pos, art: 'komp', ...(werte ? { werte } : {}) });
const kette = (p, id) => (p.spuren.find((s) => s.id === id)?.inserts ?? []).map((i) => i.id);
const an = (p, id) => (p.spuren.find((s) => s.id === id)?.inserts ?? []).filter((i) => i.an).map((i) => i.id);

// A: tracks s1 (chain i1 = eq slot 1) and s2 (no chain), return r1, master fader 0
function basis() {
  let p = neuesProjekt('T');
  p = lauf(p, [{ befehl: 'spur_neu', art: 'audio', name: 'One' }, { befehl: 'spur_neu', art: 'audio', name: 'Two' }, { befehl: 'return_neu', name: 'Hall' },
    { befehl: 'master_aendern', fader_db: 0 }, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq' }]);
  return p;
}

test('a value move of an existing stage', () => {
  const a = basis();
  const r = union(a, [[{ befehl: 'insert_param_setzen', insert_id: 'i1', param: 'b3/gain', wert: -3 }]]);
  assert.equal(r.ablehnungen[0], null);
  assert.equal(r.strukturNeu, false);
  assert.deepEqual(platzZeilen(r.modelle[0], r.modelle[1]), [{ pfad: 'ins/eq/1/b3/gain', wert: -3 }]);
  assert.deepEqual(platzZeilen(r.modelle[1], r.modelle[0]), [{ pfad: 'ins/eq/1/b3/gain', wert: a.spuren[0].inserts[0].werte['b3/gain'] }]);
});

test('two candidates add a compressor to one strip', () => {
  const a = basis();
  const w = { schwelle: -20 };
  const r = union(a, [[komp('s1', 1, w)], [komp('s1', 0, { schwelle: -30 })]]);
  assert.deepEqual(r.ablehnungen, [null, null]);
  const ids = kette(r.u, 's1'), b = r.modelle[1], c = r.modelle[2];
  assert.equal(ids.length, 3);
  assert.equal(ids[1], 'i1');
  assert.equal(ids[2], 'i2', 'B keeps the id of the reducer');
  assert.notEqual(ids[0], 'i2');
  const art = (id) => r.u.spuren[0].inserts.find((i) => i.id === id);
  assert.equal(art(ids[2]).slot, 1); assert.equal(art(ids[0]).slot, 2);
  assert.ok(r.u.spuren[0].inserts.filter((i) => i.art === 'komp').every((i) => i.an === false));
  assert.deepEqual(platzZeilen(r.modelle[0], b), [{ pfad: 'ins/komp/1/an', wert: 1 }]);
  assert.deepEqual(platzZeilen(b, c), [{ pfad: 'ins/komp/1/an', wert: 0 }, { pfad: 'ins/komp/2/an', wert: 1 }]);
  assert.equal(r.strukturNeu, true);
  const werte = platzZeilen(a, r.u).map((x) => x.pfad);
  assert.ok(werte.includes('ins/komp/1/schwelle') && werte.includes('ins/komp/2/schwelle'), werte.join());
  assert.ok(!platzZeilen(a, r.u).some((x) => x.pfad.endsWith('/an') && x.wert === 1));
  // the sounding order at each place equals the candidate's chain
  assert.deepEqual(an(c, 's1'), [ids[0], 'i1'].filter((x) => an(c, 's1').includes(x)));
  assert.deepEqual(an(c, 's1'), [ids[0], 'i1']);
  assert.deepEqual(an(b, 's1'), ['i1', ids[2]]);
});

test('the chain limit', () => {
  let a = basis();
  a = lauf(a, [komp('s1', 1), komp('s1', 2), komp('s1', 3)]);
  assert.equal(kette(a, 's1').length, 4);
  const r = union(a, [[{ befehl: 'insert_setzen', strang_id: 's1', pos: 4, art: 'lim' }], [{ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'saett' }],
    [{ befehl: 'spur_aendern', spur_id: 's2', fader_db: -3 }]]);
  assert.equal(r.ablehnungen[0], null);
  assert.equal(r.ablehnungen[1].grund, 'kette_voll');
  assert.ok(r.ablehnungen[1].text.includes('s1'), r.ablehnungen[1].text);
  assert.equal(r.ablehnungen[2], null);
  assert.equal(kette(r.u, 's1').length, MAX_INSERTS_PRO_STRANG);
  assert.equal(r.modelle[2], null);
});

test('the pool limit', () => {
  // the pool of the lim kind has 8 slots (the eq pool has 160 and would need 32 full tracks); the rule is the same for every kind
  let a = neuesProjekt('T');
  a = lauf(a, Array.from({ length: 3 }, () => ({ befehl: 'spur_neu', art: 'audio' })));
  const n = MAX_INS.lim - 1;
  a = lauf(a, Array.from({ length: n }, (_, k) => ({ befehl: 'insert_setzen', strang_id: `s${Math.floor(k / 4) + 1}`, pos: k % 4, art: 'lim' })));
  const frei = (id) => a.spuren.find((s) => s.id === id).inserts?.length ?? 0;
  const add = (id) => [{ befehl: 'insert_setzen', strang_id: id, pos: frei(id), art: 'lim' }];
  const r = union(a, [add('s1'), add('s2')]);
  assert.equal(r.ablehnungen[0], null);
  assert.equal(r.ablehnungen[1].grund, 'kette_voll');
  assert.ok(r.ablehnungen[1].text.includes('lim'), r.ablehnungen[1].text);
});

test('removing a stage', () => {
  const a = basis();
  const r = union(a, [[{ befehl: 'insert_param_setzen', insert_id: 'i1', param: 'b3/gain', wert: 2 }, { befehl: 'insert_entfernen', insert_id: 'i1' }]]);
  assert.equal(r.ablehnungen[0].grund, 'nicht_vorhoerbar');
  assert.equal(r.ablehnungen[0].befehl_index, 1);
  assert.equal(r.modelle[1], null);
});

test('reordering', () => {
  let a = basis();
  a = lauf(a, [komp('s1', 1)]);
  const r = union(a, [[{ befehl: 'insert_param_setzen', insert_id: 'i1', param: 'b3/gain', wert: 2 }, { befehl: 'insert_ordnung', strang_id: 's1', reihenfolge: ['i2', 'i1'] }]]);
  assert.equal(r.ablehnungen[0].grund, 'nicht_vorhoerbar');
  assert.equal(r.ablehnungen[0].befehl_index, 1);
});

test('notes', () => {
  let a = basis();
  a = lauf(a, [{ befehl: 'spur_neu', art: 'instrument', name: 'Keys' }]);
  a = lauf(a, [{ befehl: 'clip_neu', spur_id: 's3', art: 'midi', start_beat: 0, laenge_beats: 4 }]);
  const clip = a.spuren[2].clips[0].id;
  const r = union(a, [[{ befehl: 'spur_aendern', spur_id: 's2', fader_db: -2 }, { befehl: 'noten_neu', clip_id: clip, noten: [{ beat: 1, laenge: 0.25, ton: 48, vel: 64 }] }]]);
  assert.ok(r.ablehnungen[0], 'refused');
  assert.equal(r.ablehnungen[0].befehl_index, 1);
});

test('the key row', () => {
  const a = basis();
  const r = union(a, [[{ befehl: 'insert_param_setzen', insert_id: 'i1', param: 'sc', wert: 2 }]]);
  assert.ok(r.ablehnungen[0]);
  assert.equal(r.ablehnungen[0].grund, 'nicht_vorhoerbar');
  assert.equal(r.ablehnungen[0].befehl_index, 0);
});

test('automation', () => {
  let a = basis();
  a = lauf(a, [{ befehl: 'auto_neu', strang_id: 's1', ziel: 'insert.i1.b3/gain' },
    { befehl: 'auto_neu', strang_id: 's2', ziel: 'fader' }]);
  a.master.automation = [{ id: 'a9', ziel: 'fader', punkte: [{ beat: 0, wert: 0 }, { beat: 4, wert: -3 }] }];   // no command writes a master fader lane
  const r = union(a, [[{ befehl: 'insert_param_setzen', insert_id: 'i1', param: 'b3/gain', wert: -3 }], [{ befehl: 'insert_param_setzen', insert_id: 'i1', param: 'b4/gain', wert: -3 }],
    [{ befehl: 'spur_aendern', spur_id: 's2', fader_db: -4 }], [{ befehl: 'master_aendern', fader_db: -2 }]]);
  assert.equal(r.ablehnungen[0]?.grund, 'automation');
  assert.equal(r.ablehnungen[1], null);
  assert.equal(r.ablehnungen[2]?.grund, 'automation');
  assert.equal(r.ablehnungen[3], null);
});

test('two new returns', () => {
  const a = basis();
  const neu = (db) => [{ befehl: 'return_neu', name: 'X' }, { befehl: 'send_setzen', strang_id: 's1', return_id: 'r2', db }];
  const r = union(a, [neu(-6), neu(-9)]);
  assert.deepEqual(r.ablehnungen, [null, null]);
  assert.deepEqual(r.u.returns.map((x) => [x.id, x.nr]), [['r1', 1], ['r2', 2], ['r3', 3]]);
  assert.equal(r.u.spuren[0].sends, undefined);
  const zeilen = (x, y) => platzZeilen(x, y).map((z) => `${z.pfad}=${z.wert}`);
  const ab = zeilen(r.modelle[0], r.modelle[1]);
  assert.ok(ab.includes('spur/1/send/2=-6'), ab.join());
  assert.ok(!ab.some((z) => z.startsWith('spur/1/send/3')), ab.join());
  const ac = zeilen(r.modelle[0], r.modelle[2]);
  assert.ok(ac.includes('spur/1/send/3=-9'), ac.join());
  assert.equal(platzZeilen(r.modelle[0], r.modelle[0]).length, 0);
});

test('a plugin stage', () => {
  assert.ok(!ZUSATZ_ARTEN.includes('host'));
  const a = basis();
  const q = structuredClone(a);
  q.spuren[1].inserts = [{ id: 'i9', art: 'host', slot: 1, an: true, werte: {} }];
  assert.equal(pruefeKandidat(a, q)?.grund, 'nicht_vorhoerbar');
});

test('a device knob', () => {
  const a = basis();
  const q = structuredClone(a);
  q.spuren[0].geraet = { ...(q.spuren[0].geraet ?? { art: 'intern', name: 'rb338' }), parameter: { cutoff: 0.3 } };
  const r = pruefeKandidat(a, q);
  assert.equal(r?.grund, 'nicht_vorhoerbar');
  assert.ok(r.text.length > 0);
});

test('a refused reducer', () => {
  const a = basis();
  const ablehnung = { grund: 'befehl_fehler', text: 'spur_unbekannt', befehl_index: 0 };
  const r = baueUnion(a, [{ ok: false, ablehnung }], probe(a));
  assert.deepEqual(r.ablehnungen, [ablehnung]);
  assert.deepEqual(r.modelle, [r.modelle[0], null]);
  assert.equal(r.strukturNeu, false);
  assert.equal(vergleiche(a, r.u).regler_aenderungen.length, 0);
});

test('too many rows', () => {
  let a = lauf(neuesProjekt('T'), Array.from({ length: 3 }, () => ({ befehl: 'spur_neu', art: 'audio' })));
  a = lauf(a, Array.from({ length: 12 }, (_, k) => ({ befehl: 'insert_setzen', strang_id: `s${Math.floor(k / 4) + 1}`, pos: k % 4, art: 'eq' })));
  const bef = [];
  for (const id of a.spuren.flatMap((s) => (s.inserts ?? []).map((i) => i.id))) for (let m = 1; m <= 5; m++) for (const q of ['gain', 'freq']) bef.push({ befehl: 'insert_param_setzen', insert_id: id, param: `b${m}/${q}`, wert: q === 'gain' ? 1.5 : 1234 });
  const r = union(a, [bef]);
  assert.equal(r.ablehnungen[0]?.grund, 'nicht_vorhoerbar');
  assert.match(r.ablehnungen[0].text, /\d+ rows/);
  assert.equal(r.modelle[1], null);
});

test('a refused candidate adds nothing', () => {
  const a = basis();
  const r = union(a, [[{ befehl: 'insert_entfernen', insert_id: 'i1' }], [komp('s2', 0, { schwelle: -25 })]]);
  assert.equal(r.ablehnungen[0].grund, 'nicht_vorhoerbar');
  assert.equal(r.ablehnungen[1], null);
  const k = r.u.spuren[1].inserts;
  assert.equal(k.length, 1);
  assert.equal(k[0].slot, 1);
  assert.equal(k[0].id, 'i2');
});

test('invariant: places differ in controls only, the sounding chain equals the candidate', () => {
  const a = basis();
  const listen = [[komp('s1', 1, { schwelle: -20 }), { befehl: 'spur_aendern', spur_id: 's2', fader_db: -5 }],
    [komp('s2', 0), { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'b3/gain', wert: 4 }],
    [{ befehl: 'return_neu' }, { befehl: 'send_setzen', strang_id: 's2', return_id: 'r2', db: -8 }, { befehl: 'master_aendern', fader_db: -1 }]];
  const r = union(a, listen);
  assert.deepEqual(r.ablehnungen, [null, null, null]);
  listen.forEach((l, i) => {
    const x = r.modelle[i + 1], p = lauf(a, l);
    assert.equal(vergleiche(r.u, x).betrifft_wiedergabe, false);
    for (const s of p.spuren) {
      const klingt = (q) => (q.spuren.find((t) => t.id === s.id).inserts ?? []).filter((n) => n.an).map((n) => `${n.art}:${JSON.stringify(n.werte)}`);
      assert.deepEqual(klingt(x), klingt(p), s.id);
    }
    assert.equal(x.master.fader_db, p.master.fader_db);
    assert.equal(x.spuren[1].fader_db, p.spuren[1].fader_db);
  });
  assert.equal(vergleiche(a, r.modelle[0]).betrifft_wiedergabe, true);
});

test('step switch (PD3)', () => {
  const a = basis();
  const p = lauf(a, [{ befehl: 'insert_param_setzen', insert_id: 'i1', param: 'b2/typ', wert: 5 }]);
  assert.equal(STUFEN_ABLEHNEN, false);
  assert.equal(pruefeKandidat(a, p), null);
  const r = pruefeKandidat(a, p, { stufen: true });
  assert.equal(r?.grund, 'nicht_vorhoerbar');
  assert.equal(pruefeKandidat(a, lauf(a, [{ befehl: 'insert_param_setzen', insert_id: 'i1', param: 'b2/gain', wert: 1 }]), { stufen: true }), null);
});
