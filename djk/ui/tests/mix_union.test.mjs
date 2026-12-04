// Mix round T1: the union model (pure). Candidates are command lists run through the reducer; the union checks and merges them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { neuesProjekt, MAX_INS, MAX_INSERTS_PRO_STRANG, pruefeFehler } from '../project/model.ts';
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
  // notes of one instrument track are a variant strip now (part 2); notes of an audio-less track pair with a control on another strip
  const r = union(a, [[{ befehl: 'spur_aendern', spur_id: 's2', fader_db: -2 }, { befehl: 'noten_neu', clip_id: clip, noten: [{ beat: 1, laenge: 0.25, ton: 48, vel: 64 }] }]]);
  assert.equal(r.ablehnungen[0], null, JSON.stringify(r.ablehnungen));
  assert.equal(r.u.spuren.length, a.spuren.length + 1);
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

// --- instrument variants: a changed device of an instrument track becomes a variant strip of the union (muted, a copy of the track) ------------------
const BK = (graph = 'fm-bass', parameter = {}) => ({ art: 'intern', name: 'bk', graph, parameter });
const KIT = (kit) => ({ art: 'intern', name: 'kit', kit });
const NOTEN = [0, 1, 2, 3].map((k) => ({ beat: k, laenge: 0.5, ton: 36 + k, vel: 100 }));
// A: one audio track (s1), an instrument track s2 "Lead" (rb338, fader -3, a clip, a chain of one eq i1, a send to r1), a kit track s3, return r1
function instrBasis() {
  return lauf(neuesProjekt('T'), [{ befehl: 'spur_neu', art: 'audio', name: 'One' }, { befehl: 'spur_neu', art: 'instrument', name: 'Lead' },
    { befehl: 'spur_neu', art: 'instrument', name: 'Drums', geraet: KIT('kit_a') }, { befehl: 'return_neu', name: 'Hall' },
    { befehl: 'spur_aendern', spur_id: 's2', fader_db: -3, pan: 0.25 },
    { befehl: 'clip_neu', spur_id: 's2', art: 'midi', start_beat: 0, laenge_beats: 4, noten: NOTEN },
    { befehl: 'clip_neu', spur_id: 's3', art: 'midi', start_beat: 0, laenge_beats: 4, noten: NOTEN },
    { befehl: 'insert_setzen', strang_id: 's2', pos: 0, art: 'eq' }, { befehl: 'send_setzen', strang_id: 's2', return_id: 'r1', db: -9 }]);
}
const tausche = (spur, geraet) => ({ befehl: 'spur_aendern', spur_id: spur, geraet });
const stumm = (p, id) => p.spuren.find((s) => s.id === id).mute;

test('an instrument change is an allowed candidate and adds one variant strip, the track of A stays as it is', () => {
  const a = instrBasis();
  assert.equal(pruefeKandidat(a, lauf(a, [tausche('s2', BK())])), null);
  const r = union(a, [[tausche('s2', BK())]]);
  assert.deepEqual(r.ablehnungen, [null]);
  assert.equal(r.strukturNeu, true);
  assert.equal(r.u.spuren.length, a.spuren.length + 1);
  const v = r.u.spuren[r.u.spuren.length - 1], orig = r.u.spuren.find((s) => s.id === 's2');
  assert.deepEqual(orig, a.spuren.find((s) => s.id === 's2'), 'the original track is unchanged in the union');
  assert.deepEqual(v.geraet, BK());
  assert.equal(v.art, 'instrument');
  assert.equal(v.fader_db, -3); assert.equal(v.pan, 0.25); assert.equal(v.mute, true);
  assert.ok(v.nr > Math.max(...a.spuren.map((s) => s.nr)), 'appended behind every track: no core slot of a running track moves');
  assert.deepEqual(v.sends, orig.sends);
  assert.deepEqual(v.clips.map((c) => c.noten), orig.clips.map((c) => c.noten));
  assert.notDeepEqual(v.clips.map((c) => c.id), orig.clips.map((c) => c.id), 'clip ids stay unique');
  assert.equal(v.inserts.length, 1);
  assert.notEqual(v.inserts[0].id, 'i1');
  assert.equal(v.inserts[0].art, 'eq'); assert.equal(v.inserts[0].an, orig.inserts[0].an);
  assert.equal(pruefeFehlerVon(r.u), null);
});
const pruefeFehlerVon = (p) => pruefeFehler(p);

test('the place A plays the original track, the place B the variant: only mute rows differ', () => {
  const a = instrBasis();
  const r = union(a, [[tausche('s2', BK())]]);
  const vid = r.u.spuren[r.u.spuren.length - 1].id, vnr = r.u.spuren[r.u.spuren.length - 1].nr;
  const [pa, pb] = [r.modelle[0], r.modelle[1]];
  assert.equal(stumm(pa, 's2'), false); assert.equal(stumm(pa, vid), true);
  assert.equal(stumm(pb, 's2'), true); assert.equal(stumm(pb, vid), false);
  assert.deepEqual(platzZeilen(pa, pb), [{ pfad: 'spur/2/mute', wert: 1 }, { pfad: `spur/${vnr}/mute`, wert: 0 }]);
  assert.deepEqual(platzZeilen(pb, pa), [{ pfad: 'spur/2/mute', wert: 0 }, { pfad: `spur/${vnr}/mute`, wert: 1 }]);
  assert.equal(vergleiche(pa, pb).betrifft_wiedergabe, false, 'a switch is controls only');
  assert.deepEqual(pb.spuren.find((s) => s.id === vid).geraet, BK());
  assert.deepEqual(pa.spuren.find((s) => s.id === 's2').geraet, a.spuren[1].geraet);
});

test('a candidate that also moves the fader and adds a stage on the changed track puts both on the variant', () => {
  const a = instrBasis();
  const r = union(a, [[tausche('s2', BK()), { befehl: 'spur_aendern', spur_id: 's2', fader_db: -8 }, komp('s2', 1, { schwelle: -22 })]]);
  assert.deepEqual(r.ablehnungen, [null]);
  const vid = r.u.spuren[r.u.spuren.length - 1].id, b = r.modelle[1], a0 = r.modelle[0];
  const v = b.spuren.find((s) => s.id === vid), o = b.spuren.find((s) => s.id === 's2');
  assert.equal(v.fader_db, -8);
  assert.equal(o.fader_db, -3, 'the original keeps the fader of A');
  assert.deepEqual(v.inserts.map((i) => i.art), ['eq', 'komp'], 'the added stage sits after the clone of the stage it followed');
  assert.deepEqual(v.inserts.filter((i) => i.an).map((i) => i.art), v.inserts.map((i) => i.art).filter((x) => x === 'komp' || x === 'eq').filter((x) => x === 'komp' || a.spuren[1].inserts[0].an));
  assert.equal(v.inserts[1].werte.schwelle, -22);
  assert.equal(a0.spuren.find((s) => s.id === vid).inserts[1].an, false, 'the added stage is off at A');
  assert.equal(a0.spuren.find((s) => s.id === vid).fader_db, -3);
  assert.equal(pruefeFehlerVon(r.u), null);
});

test('two instrument changes of one track give two variant strips, each place plays its own', () => {
  const a = instrBasis();
  const r = union(a, [[tausche('s2', BK('fm-bass'))], [tausche('s2', BK('juno-pad', { k1: 0.2 }))], [{ befehl: 'spur_aendern', spur_id: 's1', fader_db: -2 }]]);
  assert.deepEqual(r.ablehnungen, [null, null, null]);
  assert.equal(r.u.spuren.length, a.spuren.length + 2);
  const [v1, v2] = r.u.spuren.slice(-2);
  assert.equal(v1.geraet.graph, 'fm-bass'); assert.equal(v2.geraet.graph, 'juno-pad'); assert.deepEqual(v2.geraet.parameter, { k1: 0.2 });
  const live = (p) => p.spuren.filter((s) => !s.mute && (s.id === 's2' || s.id === v1.id || s.id === v2.id)).map((s) => s.id);
  assert.deepEqual(live(r.modelle[0]), ['s2']); assert.deepEqual(live(r.modelle[1]), [v1.id]); assert.deepEqual(live(r.modelle[2]), [v2.id]);
  assert.deepEqual(live(r.modelle[3]), ['s2'], 'a fader candidate plays the original track');
  assert.notEqual(v1.name, v2.name, 'the strips are named apart');
  assert.ok(v1.name.startsWith('Lead') && v1.name.includes('B'), v1.name);
});

test('a knob move of the device is a variant as well (a preset applies knob values)', () => {
  let a = instrBasis();
  a = lauf(a, [tausche('s2', BK('fm-bass', { k1: 0.5 }))]);
  const r = union(a, [[tausche('s2', BK('fm-bass', { k1: 0.9 }))]]);
  assert.deepEqual(r.ablehnungen, [null]);
  const v = r.u.spuren[r.u.spuren.length - 1];
  assert.equal(v.geraet.parameter.k1, 0.9);
  assert.equal(r.u.spuren.find((s) => s.id === 's2').geraet.parameter.k1, 0.5);
});

test('a kit swap on a kit track is a variant strip with the other kit', () => {
  const a = instrBasis();
  const r = union(a, [[tausche('s3', KIT('kit_b'))]]);
  assert.deepEqual(r.ablehnungen, [null]);
  const v = r.u.spuren[r.u.spuren.length - 1];
  assert.deepEqual(v.geraet, KIT('kit_b'));
  assert.equal(r.u.spuren.find((s) => s.id === 's3').geraet.kit, 'kit_a');
  assert.equal(stumm(r.modelle[1], 's3'), true); assert.equal(stumm(r.modelle[1], v.id), false);
  assert.equal(pruefeFehlerVon(r.u), null);
});

test('the variant keeps lanes (insert targets follow the cloned stage), a solo and the group of the track', () => {
  let a = instrBasis();
  a = lauf(a, [{ befehl: 'spur_aendern', spur_id: 's2', solo: true }, { befehl: 'auto_neu', strang_id: 's2', ziel: 'insert.i1.out' }]);
  const r = union(a, [[tausche('s2', BK())]]);
  assert.deepEqual(r.ablehnungen, [null], JSON.stringify(r.ablehnungen));
  const v = r.u.spuren[r.u.spuren.length - 1], orig = r.u.spuren.find((s) => s.id === 's2');
  assert.equal(v.automation.length, 1);
  assert.equal(v.automation[0].ziel, `insert.${v.inserts[0].id}.out`);
  assert.notEqual(v.automation[0].id, orig.automation[0].id);
  assert.equal(v.solo, false, 'in the union only the original solos');
  assert.equal(r.modelle[1].spuren.find((s) => s.id === v.id).solo, true);
  assert.equal(r.modelle[1].spuren.find((s) => s.id === 's2').solo, false);
});

test('an instrument change with a new clip is a variant too (the clips travel with the candidate)', () => {
  const a = instrBasis();
  const w = [tausche('s2', BK()), { befehl: 'clip_neu', spur_id: 's2', art: 'midi', start_beat: 8, laenge_beats: 2, noten: NOTEN.slice(0, 1) }];
  assert.equal(pruefeKandidat(a, lauf(a, w)), null);
  const r = union(a, [w]);
  assert.deepEqual(r.ablehnungen, [null], JSON.stringify(r.ablehnungen));
  const v = r.u.spuren[r.u.spuren.length - 1];
  assert.equal(v.clips.length, 2);
});

// --- note variants ----------------------------------------------------------------------------------------------------------------------
const nid = (p, spur) => p.spuren.find((s) => s.id === spur).clips[0].noten[1].id;
const cid = (p, spur) => p.spuren.find((s) => s.id === spur).clips[0].id;
const hoeher = (p, spur) => ({ befehl: 'noten_aendern', clip_id: cid(p, spur), noten: [{ id: nid(p, spur), ton: 60 }] });

test('a note change becomes a variant strip with the candidate notes, the track of A stays as it is, the pick writes only the candidate commands', () => {
  const a = instrBasis(), rev0 = a.rev;
  const w = [hoeher(a, 's2')];
  assert.equal(pruefeKandidat(a, lauf(a, w)), null);
  const r = union(a, [w]);
  assert.deepEqual(r.ablehnungen, [null], JSON.stringify(r.ablehnungen));
  assert.equal(r.strukturNeu, true);
  assert.equal(r.u.spuren.length, a.spuren.length + 1);
  const v = r.u.spuren[r.u.spuren.length - 1], orig = r.u.spuren.find((s) => s.id === 's2');
  assert.deepEqual(orig, a.spuren.find((s) => s.id === 's2'), 'the original track is unchanged in the union');
  assert.equal(v.mute, true);
  assert.equal(v.clips[0].noten[1].ton, 60);
  assert.notEqual(v.clips[0].id, orig.clips[0].id, 'new clip ids');
  assert.deepEqual(r.varianten, [[{ von: 's2', nach: v.id }]]);
  assert.equal(stumm(r.modelle[1], 's2'), true, 'the place mutes the original');
  assert.equal(stumm(r.modelle[1], v.id), false, 'and unmutes the copy');
  assert.equal(stumm(r.modelle[0], v.id), true);
  assert.equal(a.rev, rev0, 'the project is not written');
  assert.equal(a.spuren.length, 3);
  assert.deepEqual(w.map((b) => b.befehl), ['noten_aendern'], 'the pick is the candidate commands, nothing else');
  assert.equal(pruefeFehlerVon(r.u), null);
});

test('a note change with a MIDI stage chain change and a note deletion are variants as well', () => {
  const a = instrBasis();
  const loesch = [{ befehl: 'noten_loeschen', clip_id: cid(a, 's2'), ids: [nid(a, 's2')] }];
  assert.deepEqual(union(a, [loesch]).ablehnungen, [null]);
  const stufe = [{ befehl: 'midi_stufe_setzen', spur_id: 's2', midi: { chance: 50 } }];
  assert.equal(lauf(a, stufe).spuren.find((s) => s.id === 's2').midi.chance, 50);
  const r = union(a, [stufe]);
  assert.deepEqual(r.ablehnungen, [null], JSON.stringify(r.ablehnungen));
  assert.deepEqual(r.u.spuren[r.u.spuren.length - 1].midi, { chance: 50 });
  assert.equal(r.u.spuren.find((s) => s.id === 's2').midi, undefined, 'the original keeps its chain');
});

test('the verbund (linked pattern) is dropped on the copies', () => {
  let a = instrBasis();
  a = lauf(a, [{ befehl: 'clip_neu', spur_id: 's2', art: 'midi', start_beat: 4, laenge_beats: 4, noten: NOTEN }]);
  const ids = a.spuren.find((s) => s.id === 's2').clips.map((c) => c.id);
  a = lauf(a, [{ befehl: 'clip_verknuepfen', clip_id: ids[1], mit: ids[0] }]);
  const m = a.spuren.find((s) => s.id === 's2').clips;
  assert.ok(m.some((c) => c.verbund !== undefined), 'the base has a linked pattern');
  const w = [{ befehl: 'noten_aendern', clip_id: m[0].id, noten: [{ id: m[0].noten[1].id, ton: 60 }] }];
  const r = union(a, [w]);
  assert.deepEqual(r.ablehnungen, [null], JSON.stringify(r.ablehnungen));
  const v = r.u.spuren[r.u.spuren.length - 1];
  assert.ok(v.clips.length >= 2 && v.clips.every((c) => c.verbund === undefined), 'no verbund on the copies');
  assert.ok(r.u.spuren.find((s) => s.id === 's2').clips.some((c) => c.verbund !== undefined), 'the original keeps it');
});

test('notes of two tracks are refused, with the reason; clips of an audio track are refused', () => {
  const a = instrBasis();
  const r = union(a, [[hoeher(a, 's2'), hoeher(a, 's3')]]);
  assert.equal(r.ablehnungen[0]?.grund, 'nicht_vorhoerbar');
  assert.match(r.ablehnungen[0].text, /2 tracks/);
  assert.equal(r.u.spuren.length, a.spuren.length, 'a refused candidate adds no strip');
  let b = instrBasis();
  b = lauf(b, [{ befehl: 'clip_neu', spur_id: 's2', art: 'midi', start_beat: 4, laenge_beats: 4, noten: NOTEN }]);
  const bid = b.spuren.find((s) => s.id === 's2').clips.map((c) => c.id);
  b = lauf(b, [{ befehl: 'clip_verknuepfen', clip_id: bid[1], mit: bid[0] }]);
  const rv = union(b, [[hoeher(b, 's2'), hoeher(b, 's3')]]);
  assert.equal(rv.ablehnungen[0]?.grund, 'nicht_vorhoerbar');
  assert.match(rv.ablehnungen[0].text, /linked pattern/);
  // an audio track: its clip changes (here: a second audio clip is not buildable without a file, so the clip length of a marker-less clip is moved)
  let c = instrBasis();
  const p = structuredClone(c);
  p.spuren.find((s) => s.id === 's1').clips = [{ id: 'cx', art: 'audio', name: 'x', start_beat: 0, laenge_beats: 4, quelle: { sha256: 'a'.repeat(64), pfad_hinweis: 'x.wav' },
    dekodiert: 'ja', offset_s: 0, gain_db: 0, fade_ein_beats: 0, fade_aus_beats: 0 }];
  const ab = pruefeKandidat(c, p);
  assert.equal(ab?.grund, 'nicht_vorhoerbar');
  assert.match(ab.text, /audio/);
});

test('every refusal of the instrument variant applies to note variants (keyed track, host instrument)', () => {
  let a = instrBasis();
  a = lauf(a, [{ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp', key: { quelle: 'spur', nr: 2, punkt: 'post' } }]);
  const r = union(a, [[hoeher(a, 's2')]]);
  assert.equal(r.ablehnungen[0]?.grund, 'nicht_vorhoerbar');
  assert.match(r.ablehnungen[0].text, /key/);
  assert.equal(union(a, [[hoeher(a, 's3')]]).ablehnungen[0], null, 'another track is fine');
  let f = instrBasis();
  f = lauf(f, [{ befehl: 'mod_neu', art: 'folger', quelle: 's2', ziele: [{ strang_id: 's1', ziel: 'fader', tiefe: -12 }] }]);
  assert.match(union(f, [[hoeher(f, 's2')]]).ablehnungen[0].text, /follower/);
});

test('refusals with a reason: a stage of another strip is keyed to the track, a host instrument, no room for another track', () => {
  let a = instrBasis();
  a = lauf(a, [{ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp', sc: 2 }]);
  assert.equal(a.spuren[0].inserts[0].sc, 2);
  const r1 = union(a, [[tausche('s2', BK())]]);
  assert.equal(r1.ablehnungen[0].grund, 'nicht_vorhoerbar');
  assert.match(r1.ablehnungen[0].text, /key/);
  let k = instrBasis();
  k = lauf(k, [{ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp', key: { quelle: 'spur', nr: 2, punkt: 'post' } }]);
  assert.equal(union(k, [[tausche('s2', BK())]]).ablehnungen[0]?.grund, 'nicht_vorhoerbar');
  assert.equal(union(k, [[tausche('s3', KIT('kit_b'))]]).ablehnungen[0], null, 'a key on another track does not matter');
  // a follower that listens to the track hears the muted original, not the variant
  let f = instrBasis();
  f = lauf(f, [{ befehl: 'mod_neu', art: 'folger', quelle: 's2', ziele: [{ strang_id: 's1', ziel: 'fader', tiefe: -12 }] }]);
  const rf = union(f, [[tausche('s2', BK())]]);
  assert.equal(rf.ablehnungen[0]?.grund, 'nicht_vorhoerbar');
  assert.match(rf.ablehnungen[0].text, /follower/);
  assert.equal(union(f, [[tausche('s3', KIT('kit_b'))]]).ablehnungen[0], null, 'a follower of another track does not matter');
  // a host instrument in the candidate
  const b = instrBasis();
  const r2 = union(b, [[tausche('s2', { art: 'wirt', name: 'surge' })]]);
  assert.equal(r2.ablehnungen[0].grund, 'nicht_vorhoerbar');
  assert.match(r2.ablehnungen[0].text, /host/);
  // no room: thirty-two Baukasten tracks are the limit of the project
  let c = neuesProjekt('T');
  c = lauf(c, [{ befehl: 'spur_neu', art: 'instrument', name: 'Pad' }, ...Array.from({ length: 32 }, (_, i) => ({ befehl: 'spur_neu', art: 'instrument', geraet: BK(`g${i}`) }))]);
  const r3 = union(c, [[tausche('s2', BK('other'))]]);
  assert.equal(r3.ablehnungen[0].grund, 'kette_voll');
  assert.equal(r3.u.spuren.length, 33);
});

test('the variant takes the lowest free track number when the numbers run out at the top', () => {
  const a = structuredClone(instrBasis());
  a.spuren[a.spuren.length - 1].nr = 128;   // a gap below, nothing above: max + 1 would be 129
  const r = union(a, [[tausche('s2', BK())]]);
  assert.deepEqual(r.ablehnungen, [null], JSON.stringify(r.ablehnungen));
  const v = r.u.spuren[r.u.spuren.length - 1];
  assert.ok(v.nr >= 1 && v.nr <= 128);
  assert.equal(new Set(r.u.spuren.map((s) => s.nr)).size, r.u.spuren.length, 'numbers stay unique');
  assert.equal(pruefeFehlerVon(r.u), null);
});

test('linear phase is a latency structure: a candidate that flips it on a sounding stage is refused', () => {
  const a = basis();
  const p = lauf(a, [{ befehl: 'insert_param_setzen', insert_id: 'i1', param: 'linear', wert: 1 }]);
  assert.equal(p.spuren[0].inserts[0].linear, true);
  const r = pruefeKandidat(a, p);
  assert.ok(r, 'the candidate must not pass as a control change');
  const z = union(a, [[{ befehl: 'insert_param_setzen', insert_id: 'i1', param: 'linear', wert: 1 }]]);
  assert.notEqual(z.ablehnungen[0], null);
});

test('a stage added by a candidate keeps its linear switch in the union and in its place model', () => {
  const a = basis();
  const z = union(a, [[{ befehl: 'insert_setzen', strang_id: 's2', pos: 0, art: 'eq', linear: true }]]);
  assert.equal(z.ablehnungen[0], null);
  for (const m of z.modelle) assert.equal(m.spuren.find((s) => s.id === 's2').inserts[0].linear, true);
});

test('linear phase stages of two candidates on one strip together (3 + 2 stages) may not break the delay compensation ring', () => {
  const a = basis();
  const drei = [0, 1, 2].map((pos) => ({ befehl: 'insert_setzen', strang_id: 's2', pos, art: 'eq', linear: true }));
  const z = union(a, [drei, drei.slice(0, 2)]);
  assert.equal(z.ablehnungen[0], null, 'three stages (6144 samples) fit on their own');
  assert.equal(z.ablehnungen[1]?.grund, 'kette_voll', JSON.stringify(z.ablehnungen));
  assert.match(z.ablehnungen[1].text, /compensation holds 8191/);
  assert.equal(pruefeFehlerVon(z.u), null);
});
