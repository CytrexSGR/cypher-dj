// Mix round T5: the round on the server (areas/proj/mix_runde.ts). Doubles for the render, the session access, the bar scheduler and the timers; no core,
// no render program, no clock. Projects are built as in the union test (project/mix_union.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';
import { baueUnion, platzZeilen } from '../project/mix_union.ts';
import { MixRunde } from '../areas/proj/mix_runde.ts';
import { VERGLEICH_TOTMANN_MS } from '../project/sound_runde_contract.ts';

const lauf = (p, b) => fuehreListeAus(p, b, { quelle: 'andreas' }).projekt;
const NULL = { hell: 0, sub: 0, hoehen: 0, bewegung: 0, fuelle: 0, breite: 0, punch: 0, pegel: 0 };
const tick = () => new Promise((ok) => setImmediate(ok));
const KOMP = { befehl: 'insert_setzen', strang_id: 's1', pos: 1, art: 'komp', werte: { schwelle: -20 } };
const WERT = { befehl: 'insert_param_setzen', insert_id: 'i1', param: 'b3/gain', wert: -3 };
const FADER = { befehl: 'spur_aendern', spur_id: 's2', fader_db: -3 };

function basis() {
  return lauf(neuesProjekt('T'), [{ befehl: 'spur_neu', art: 'audio', name: 'One' }, { befehl: 'spur_neu', art: 'audio', name: 'Two' },
    { befehl: 'master_aendern', fader_db: 0 }, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq' }]);
}
// a measurement: `staerke` is read back by the injected unterschied
const messung = (o = {}) => ({ m: { ...NULL, ...o }, bild: [] });
const MESSUNGEN = () => [messung(), messung({ staerke: 1.19, hell: 1 }), messung({ staerke: 1.2, sub: 1, pegel: 3 }), messung({ staerke: 4, breite: 6 })];

// `calls` is one ordered log of every call the doubles saw
function aufbau({ mitTakt = false, projekt = basis(), master = MESSUNGEN(), ziel = 4 } = {}) {
  const st = { slug: 'p', projekt, wrev: 7 }, calls = [], timer = [], offen = [], takt = { ziel, bar: 4 };
  let schliess = null, andere = 0;
  const probe = (b) => lauf(st.projekt, [...b]);
  const zugang = {
    offen: () => ({ slug: st.slug, projekt: st.projekt }), probe, wiedergabeRev: () => st.wrev, beiSchliessen: (f) => { schliess = f; },
    ladeUnion: async (u) => { calls.push(['lade', u === null ? null : 'union']); },
    hoereZeilen: async (z, q) => { calls.push(['zeilen', z, q]); },
  };
  const taktD = { zielBeat: () => takt.ziel, takt: () => takt.bar,
    zeilen: (plan, q, ab, z) => new Promise((ok) => { calls.push(['teile', plan, ab, z]); offen.push({ ab, ok }); }),
    abbruch: async () => { calls.push(['abbruch']); for (const p of offen.splice(0)) p.ok({ ausgefuehrt: false }); } };
  const render = async (modelle, von, bis) => { calls.push(['render', modelle.length, von, bis]); return { rev: st.projekt.rev, slug: st.slug, master: master.slice(0, modelle.length), streifen: [] }; };
  const ereignisse = [];
  const r = new MixRunde({ render, zugang, unterschied: (a, v) => v.m.staerke ?? 0, ...(mitTakt ? { takt: taktD } : {}), andereEnde: async () => { andere++; },
    verteile: (e) => ereignisse.push(e), warte: async () => {}, setzeTimer: (f, ms) => { const h = { f, ms }; timer.push(h); return h; }, loescheTimer: (h) => { h.weg = true; } });
  const quittiere = async (ausgefuehrt = true) => { const p = offen.shift(); p.ok({ ausgefuehrt }); await tick(); return p; };
  return { r, st, calls, timer, offen, takt, ereignisse, quittiere, schliess: () => schliess(), andere: () => andere, probe };
}
// `streifen`/`streifenA`/`hinweisWerte` of the render double: the strip measures by model index
function mitStreifen(x, { streifen = [], streifenA = [], hinweisWerte } = {}) {
  const alt = x.r.a.render;
  x.r.a.render = async (modelle, von, bis, s, sa) => {
    x.calls.push(['streifen', s, sa]);
    const res = await alt(modelle, von, bis);
    return { ...res, streifen, streifenA, ...(hinweisWerte ? { hinweisWerte } : {}) };
  };
}
const kand = (text, ...befehle) => ({ text, befehle });
const roh = (a, probe, c) => ({ ok: true, p: probe(c), befehle: c });
// the place models the round must hold for the candidate lists of a test
const modelle = (a, probe, ...listen) => baueUnion(a, listen.map((l) => roh(a, probe, l)), probe);

test('start answers at once and loads the union once', async () => {
  const x = aufbau(), a = x.st.projekt;
  const l = x.r.starte({ kandidaten: [kand('add comp', KOMP), kand('less gain', WERT)] });
  assert.equal(l.zustand, 'misst');
  assert.deepEqual(l.plaetze.map((p) => [p.platz, p.gemessen]), [['A', false], ['B', false], ['C', false]]);
  assert.equal(l.plaetze[0].text, 'current mix');
  await x.r.warteFertig();
  const u = modelle(a, x.probe, [KOMP], [WERT]);
  assert.deepEqual(x.calls.slice(0, 3).map((c) => c[0]), ['lade', 'zeilen', 'render']);
  assert.equal(x.calls.filter((c) => c[0] === 'lade').length, 1);
  assert.deepEqual(x.calls[1][1], platzZeilen(a, u.u));
  assert.equal(x.calls[2][1], 3);
  assert.equal(x.st.projekt.rev, a.rev, 'the project is never written');
  assert.deepEqual(x.ereignisse, [{ a: 'mix_runde', f: { runde: 1, zustand: 'misst' } }]);
});

test('a value-only round loads nothing', async () => {
  const x = aufbau();
  x.r.starte({ kandidaten: [kand('less gain', WERT)] });
  await x.r.warteFertig();
  assert.deepEqual(x.calls.map((c) => c[0]), ['render']);
});

test('measuring fills the places', async () => {
  const x = aufbau();
  x.r.starte({ kandidaten: [kand('b', WERT), kand('c', KOMP), kand('d', FADER)] });
  await x.r.warteFertig();
  const l = x.r.lage();
  assert.equal(l.zustand, 'fertig');
  const [a, b, c, d] = l.plaetze;
  assert.deepEqual([a.gemessen, a.wort], [true, 'current']);
  assert.deepEqual([b.staerke, b.hoerbar, b.wort, b.pegel_db, b.ausgleich_db], [1.19, false, 'brighter', 0, 0]);
  assert.deepEqual([c.staerke, c.hoerbar, c.wort, c.pegel_db, c.ausgleich_db], [1.2, true, 'more sub', 3, -3]);
  assert.deepEqual([d.hoerbar, d.wort], [true, 'wider']);
  assert.ok(b.merkmale && c.merkmale);
  // a silent A is no round
  const y = aufbau({ master: [null, messung(), messung(), messung()] });
  y.r.starte({ kandidaten: [kand('b', WERT)] });
  await y.r.warteFertig();
  const f = y.r.lage();
  assert.deepEqual([f.zustand, f.fehler], ['fehler', 'projekt_still']);
});

test('listen writes only the differing rows', async () => {
  const x = aufbau(), a = x.st.projekt;
  x.r.starte({ kandidaten: [kand('b', WERT), kand('c', KOMP)] });
  await x.r.warteFertig();
  const m = modelle(a, x.probe, [WERT], [KOMP]).modelle;
  x.calls.length = 0;
  let l = await x.r.hoere({ platz: 'B' });
  assert.equal(l.aktiv, 'B');
  assert.deepEqual(x.calls, [['zeilen', platzZeilen(m[0], m[1]), 'andreas']]);
  x.calls.length = 0;
  await x.r.hoere({ platz: 'C' });
  // C is 3 dB louder than A: the master fader row carries the level match
  assert.deepEqual(x.calls[0][1], [...platzZeilen(m[1], m[2]), { pfad: 'pm/fader', wert: -3 }]);
  x.calls.length = 0;
  l = await x.r.hoere({ platz: 'A' });
  assert.deepEqual(x.calls[0][1], [...platzZeilen(m[2], m[0]), { pfad: 'pm/fader', wert: 0 }], 'A puts the fader back');
  assert.equal(l.aktiv, 'A');
  // a refused place cannot be heard
  const y = aufbau();
  y.r.starte({ kandidaten: [kand('bad', { befehl: 'gibt_es_nicht' })] });
  await assert.rejects(y.r.hoere({ platz: 'B' }), (e) => e.grund === 'platz_abgelehnt');
  await assert.rejects(y.r.hoere({ platz: 'D' }), (e) => e.grund === 'platz_leer');
});

test('compare alternates on the bar line', async () => {
  const x = aufbau({ mitTakt: true }), a = x.st.projekt;
  x.r.starte({ kandidaten: [kand('b', WERT)] });
  await x.r.warteFertig();
  const m = modelle(a, x.probe, [WERT]).modelle;
  x.calls.length = 0;
  const l = await x.r.hoere({ platz: 'B', vergleich: true });
  assert.deepEqual([l.vergleich.an, l.vergleich.platz, l.vergleich.klingt], [true, 'B', 'A']);
  await tick();
  assert.deepEqual(x.calls, [['teile', 'mix', 4, platzZeilen(m[0], m[1])]], 'nothing is written at once: the first switch waits for the bar line');
  x.takt.ziel = 8; await x.quittiere();
  assert.equal(x.r.lage().aktiv, 'B');
  assert.deepEqual(x.calls.at(-1), ['teile', 'mix', 8, platzZeilen(m[1], m[0])]);
  x.takt.ziel = 12; await x.quittiere();
  assert.equal(x.r.lage().aktiv, 'A');
  assert.deepEqual([x.calls.at(-1)[2], x.calls.at(-1)[3]], [12, platzZeilen(m[0], m[1])]);
  // the transport stops while B sounds: the abort first, then A's rows
  x.takt.ziel = 16; await x.quittiere();
  x.calls.length = 0;
  x.r.ereignis('/zustand/arr', { status: 0 });
  await tick(); await tick();
  assert.equal(x.calls[0][0], 'abbruch');
  assert.deepEqual(x.calls[1], ['zeilen', platzZeilen(m[1], m[0]), 'andreas']);
  assert.deepEqual([x.r.lage().vergleich.an, x.r.lage().aktiv], [false, 'A']);
  assert.equal(x.calls.some((c) => c[0] === 'teile'), false);
});

test('compare is refused without a clock and ends on the dead man timer', async () => {
  const x = aufbau();
  x.r.starte({ kandidaten: [kand('b', WERT)] });
  await assert.rejects(x.r.hoere({ platz: 'B', vergleich: true }), (e) => e.grund === 'vergleich_steht');
  const y = aufbau({ mitTakt: true });
  y.r.starte({ kandidaten: [kand('b', WERT)] });
  await y.r.warteFertig();
  await y.r.hoere({ platz: 'B', vergleich: true });
  const t = y.timer.filter((h) => !h.weg).find((h) => h.ms === VERGLEICH_TOTMANN_MS);
  assert.ok(t, 'the dead man timer runs');
  t.f(); await tick(); await tick();
  assert.equal(y.r.lage().vergleich.an, false);
});

test('pick answers the command list and does not write; end after a light pick reloads and writes back', async () => {
  const x = aufbau(), a = x.st.projekt;
  x.r.starte({ kandidaten: [kand('b', KOMP), kand('c', WERT)] });
  await x.r.warteFertig();
  const m = modelle(a, x.probe, [KOMP], [WERT]).modelle;
  await x.r.hoere({ platz: 'C' });
  x.calls.length = 0;
  const plan = await x.r.waehle({ platz: 'C' });
  assert.deepEqual(plan, { weg: 'proj', rev: a.rev, label: 'Find mix: c', befehle: [WERT] });
  assert.deepEqual(x.calls, [], 'a pick writes nothing');
  assert.deepEqual(await x.r.ende(), { ok: true });
  // the union is still loaded (nobody wrote a playback): the stored one comes back, then the rows from C to the project
  assert.deepEqual(x.calls, [['lade', null], ['zeilen', [...platzZeilen(m[2], a), { pfad: 'pm/fader', wert: 0 }], 'andreas']]);
  assert.deepEqual(x.ereignisse.at(-1), { a: 'mix_runde', f: { runde: 1, zustand: 'ende' } });
  assert.throws(() => x.r.lage(), (e) => e.grund === 'keine_runde');
  // a structural pick wrote a playback: no reload
  const y = aufbau();
  y.r.starte({ kandidaten: [kand('b', KOMP)] });
  await y.r.warteFertig();
  await y.r.hoere({ platz: 'B' });
  y.calls.length = 0; y.st.wrev = 8;
  await y.r.ende();
  assert.equal(y.calls.some((c) => c[0] === 'lade'), false);
});

test('a project write makes the round stale', async () => {
  const x = aufbau(), a = x.st.projekt;
  x.r.starte({ kandidaten: [kand('b', WERT)] });
  await x.r.warteFertig();
  x.st.projekt = { ...a, rev: a.rev + 1 };
  assert.equal(x.r.lage().zustand, 'veraltet');
  await assert.rejects(x.r.hoere({ platz: 'B' }), (e) => e.grund === 'runde_veraltet');
  await assert.rejects(x.r.waehle({ platz: 'B' }), (e) => e.grund === 'runde_veraltet');
  x.calls.length = 0;
  assert.deepEqual(await x.r.ende(), { ok: true });
  assert.equal(x.calls.length, 0, 'the active place is A and the project has the same values: nothing to write');
  // a number of another round
  const y = aufbau();
  y.r.starte({ kandidaten: [kand('b', WERT)] });
  await assert.rejects(y.r.hoere({ platz: 'B', runde: 9 }), (e) => e.grund === 'runde_veraltet');
});

test('starting ends the other round and a second start ends the first', async () => {
  const x = aufbau();
  x.r.starte({ kandidaten: [kand('b', KOMP)] });
  await x.r.warteFertig();
  assert.equal(x.andere(), 1);
  const l = x.r.starte({ kandidaten: [kand('b', KOMP)] });
  assert.equal(l.runde, 2);
  await x.r.warteFertig();
  assert.equal(x.andere(), 2);
  assert.equal(x.calls.filter((c) => c[0] === 'lade').length, 2, 'two loads, no reload between them');
  assert.equal(x.calls.some((c) => c[0] === 'lade' && c[1] === null), false);
  // a value-only round after a structural one gives the stored playback back
  x.calls.length = 0;
  x.r.starte({ kandidaten: [kand('b', WERT)] });
  await x.r.warteFertig();
  assert.deepEqual(x.calls.map((c) => c[0]).slice(0, 2), ['lade', 'render']);
  assert.equal(x.calls[0][1], null);
});

test('refusals', async () => {
  const x = aufbau();
  for (const [d, grund] of [
    [{}, 'kandidaten_leer'], [{ kandidaten: [] }, 'kandidaten_leer'],
    [{ kandidaten: [1, 2, 3, 4].map(() => kand('b', WERT)) }, 'argument_ungueltig'],
    [{ kandidaten: [kand('', WERT)] }, 'argument_ungueltig'], [{ kandidaten: [kand('x'.repeat(81), WERT)] }, 'argument_ungueltig'],
    [{ kandidaten: [{ text: 'b', befehle: [] }] }, 'argument_ungueltig'],
    [{ kandidaten: [{ text: 'b', befehle: Array(21).fill(WERT) }] }, 'argument_ungueltig'],
    [{ kandidaten: [kand('b', WERT)], mehr: 1 }, 'argument_ungueltig'],
  ]) assert.throws(() => x.r.starte(d), (e) => e.grund === grund, JSON.stringify(d).slice(0, 60));
  const y = aufbau();
  y.r.starte({ kandidaten: [kand('ok', WERT), kand('bad', WERT, { befehl: 'gibt_es_nicht' })] });
  const p = y.r.lage().plaetze;
  assert.equal(p[1].abgelehnt, undefined);
  assert.equal(p[2].abgelehnt.grund, 'befehl_fehler');
  assert.equal(p[2].abgelehnt.befehl_index, 1);
  await y.r.warteFertig();
  assert.equal(y.calls.find((c) => c[0] === 'render')[1], 2, 'the refused place is not rendered');
  // a host stage that sounds
  const mitHost = structuredClone(basis());
  mitHost.spuren[1].inserts = [{ id: 'i9', art: 'host', slot: 1, an: true, werte: {} }];
  const h = aufbau({ projekt: mitHost });
  assert.throws(() => h.r.starte({ kandidaten: [kand('b', WERT)] }), (e) => e.grund === 'host_insert_echtzeit');
  // a closing project drops the round without writing
  const z = aufbau();
  z.r.starte({ kandidaten: [kand('b', KOMP)] });
  await z.r.warteFertig();
  z.calls.length = 0; z.schliess();
  assert.throws(() => z.r.lage(), (e) => e.grund === 'keine_runde');
  assert.equal(z.calls.length, 0);
});

test('a one-strip candidate gets its strip measure: the strip lifts hoerbar and gives the word', async () => {
  const x = aufbau({ master: [messung(), messung({ staerke: 0.33 }), messung({ staerke: 0.5 }), messung({ staerke: 0.2 })] });
  // B: eq move on track s1 (a strip, master measure under the subtle level); C: fader 4 dB down on s2; D: two strips (no strip measure)
  mitStreifen(x, { streifenA: [null, messung(), messung(), null], streifen: [null, messung({ staerke: 1.3, hell: -1 }), messung({ pegel: -4 }), null] });
  x.r.starte({ kandidaten: [kand('bell', WERT), kand('fader', FADER), kand('two', FADER, { befehl: 'spur_aendern', spur_id: 's1', fader_db: -1 })] });
  await x.r.warteFertig();
  assert.deepEqual(x.calls.find((c) => c[0] === 'streifen').slice(1), [[null, { art: 'spur', id: 's1' }, { art: 'spur', id: 's2' }, null],
    [null, { art: 'spur', id: 's1' }, { art: 'spur', id: 's2' }, null]]);
  const [, b, c, d] = x.r.lage().plaetze;
  assert.equal(b.staerke, 0.33, 'the master value stays');
  assert.deepEqual([b.hoerbar, b.streifen.id, b.streifen.name, b.streifen.staerke], [true, 's1', 'One', 1.3 === b.streifen.staerke ? 1.3 : b.streifen.staerke]);
  assert.equal(b.streifen.staerke >= 1.2, true);
  assert.deepEqual([c.hoerbar, c.streifen.pegel_db, c.wort], [true, -4, 'quieter']);
  assert.deepEqual([d.hoerbar, d.streifen], [false, undefined]);
});

// an instrument variant: a project with an instrument track (the device is swapped by the candidate)
const BK = (graph) => ({ art: 'intern', name: 'bk', graph, parameter: {} });
const TAUSCH = { befehl: 'spur_aendern', spur_id: 's2', geraet: BK('fm-bass') };
function instrBasis() {
  return lauf(neuesProjekt('T'), [{ befehl: 'spur_neu', art: 'audio', name: 'One' }, { befehl: 'spur_neu', art: 'instrument', name: 'Lead' },
    { befehl: 'master_aendern', fader_db: 0 }, { befehl: 'clip_neu', spur_id: 's2', art: 'midi', start_beat: 0, laenge_beats: 4,
      noten: [{ beat: 0, laenge: 1, ton: 40, vel: 100 }] }]);
}

test('an instrument variant: the strip pair is the track and its variant, the project stays, a pick answers the device change verbatim', async () => {
  const x = aufbau({ projekt: instrBasis(), master: [messung(), messung({ staerke: 0.4 }), messung({ staerke: 0.2 }), messung()] });
  mitStreifen(x, { streifenA: [null, messung(), null, null], streifen: [null, messung({ staerke: 2, hell: 3 }), null, null] });
  const rev = x.st.projekt.rev;
  x.r.starte({ kandidaten: [kand('fm bass', TAUSCH), kand('quieter', FADER)] });
  await x.r.warteFertig();
  const log = x.calls.find((c) => c[0] === 'streifen');
  const vid = x.r.lage().plaetze[1].streifen.id;
  assert.notEqual(vid, 's2', 'the strip of the place B is the variant strip');
  assert.deepEqual(log[1], [null, { art: 'spur', id: vid }, { art: 'spur', id: 's2' }]);
  assert.deepEqual(log[2], [null, { art: 'spur', id: 's2' }, { art: 'spur', id: 's2' }]);
  const b = x.r.lage().plaetze[1];
  assert.equal(b.hoerbar, true, 'the strip measure lifts a variant the master hides');
  assert.equal(b.streifen.staerke, 2);
  assert.equal(b.streifen.name, 'Lead (B)');
  assert.equal(x.st.projekt.rev, rev, 'the project is never written');
  assert.equal(x.st.projekt.spuren.length, 2, 'no variant strip in the project');
  const plan = await x.r.waehle({ platz: 'B' });
  assert.deepEqual(plan, { weg: 'proj', rev, label: 'Find mix: fm bass', befehle: [TAUSCH] });
  // the adoption sets exactly the instrument of the track: nothing else of the project differs, and no variant strip appears
  const nachher = lauf(x.st.projekt, plan.befehle), vorher = structuredClone(x.st.projekt);
  const gleichSonst = (p) => { const q = structuredClone(p); delete q.rev; delete q.wiedergabe_rev; q.spuren = q.spuren.map((t) => { const { geraet, ...rest } = t; return rest; }); return q; };
  assert.deepEqual(gleichSonst(nachher), gleichSonst(vorher));
  assert.deepEqual(nachher.spuren.find((t) => t.id === 's2').geraet, BK('fm-bass'));
  assert.equal(nachher.spuren.length, vorher.spuren.length);
});

test('without a strip the master level of 1.5 dB makes a place audible; hint values and gleich_wie are filled', async () => {
  const x = aufbau({ master: [messung(), messung({ staerke: 0.3, pegel: 1.5 }), messung({ staerke: 0.1, pegel: 1.3 }), messung({ staerke: 0.3 })] });
  mitStreifen(x, { hinweisWerte: [{ true_peak_db: -3, korrelation_tief: 0.5 }, { true_peak_db: -0.5, korrelation_tief: -0.2 }, null, null] });
  x.r.starte({ kandidaten: [kand('b', { ...FADER, fader_db: 1 }, { befehl: 'master_aendern', fader_db: -1 }), kand('c', { befehl: 'master_aendern', fader_db: -2 }),
    kand('d', { befehl: 'master_aendern', fader_db: -3 })] });
  await x.r.warteFertig();
  const [a, b, c, d] = x.r.lage().plaetze;
  assert.equal(b.hoerbar, true);
  assert.deepEqual([c.hoerbar, d.hoerbar], [false, false]);
  assert.deepEqual([a.hinweise, b.hinweise, c.hinweise], [[], ['true_peak', 'mono_tief'], []]);
  assert.deepEqual([a.gleich_wie, b.gleich_wie, c.gleich_wie, d.gleich_wie], [undefined, undefined, 'B', undefined],
    'C is practically B (difference 0.1 under MIX_GLEICH_D, level 0.2 dB apart); D differs by 0.3 and by its level');
});

// ---- fix round after the review ------------------------------------------------------------------------------------------------------------------------
const beschaeftigt = () => Object.assign(new Error('busy'), { grund: 'beschaeftigt' });

test('end: a reload that fails under a lock does not keep the rows from going back to the project', async () => {
  const x = aufbau(), a = x.st.projekt;
  x.r.starte({ kandidaten: [kand('b', KOMP), kand('c', WERT)] });
  await x.r.warteFertig();
  const m = modelle(a, x.probe, [KOMP], [WERT]).modelle;
  await x.r.hoere({ platz: 'C' });
  x.r.a.zugang.ladeUnion = async (u) => { x.calls.push(['lade', u === null ? null : 'union']); if (u === null) throw beschaeftigt(); };
  x.calls.length = 0;
  assert.deepEqual(await x.r.ende(), { ok: true });
  assert.deepEqual(x.calls, [['lade', null], ['zeilen', [...platzZeilen(m[2], a), { pfad: 'pm/fader', wert: 0 }], 'andreas']]);
});

test('a stale round is cleaned up at once, once; it keeps its state and accepts only the end; reads do not renew the idle timer', async () => {
  const x = aufbau(), a = x.st.projekt;
  x.r.starte({ kandidaten: [kand('b', KOMP)] });
  await x.r.warteFertig();
  const m = modelle(a, x.probe, [KOMP]).modelle;
  await x.r.hoere({ platz: 'B' });
  x.calls.length = 0;
  x.st.projekt = { ...a, rev: a.rev + 1 };
  const aktiv = () => x.timer.filter((h) => !h.weg).length;
  assert.equal(x.r.lage().zustand, 'veraltet');
  await tick(); await tick();
  assert.deepEqual(x.calls.map((c) => c[0]), ['lade', 'zeilen']);
  assert.deepEqual(x.calls[1][1].filter((z) => z.pfad !== 'pm/fader'), platzZeilen(m[1], x.st.projekt));
  assert.equal(x.r.lage().aktiv, 'A');
  const n = aktiv(), alle = x.timer.length;
  x.r.lage(); x.r.lage();
  assert.deepEqual([aktiv(), x.timer.length], [n, alle], 'a read of a stale round does not renew the idle timer');
  assert.equal(x.calls.length, 2, 'cleaned up once');
  await assert.rejects(x.r.hoere({ platz: 'A' }), (e) => e.grund === 'runde_veraltet');
  x.calls.length = 0;
  await x.r.ende();
  assert.equal(x.calls.length, 0, 'the end has nothing left to write');
});

test('a stale round that is told by an event ends COMPARE first, then writes the rows back', async () => {
  const x = aufbau({ mitTakt: true }), a = x.st.projekt;
  x.r.starte({ kandidaten: [kand('b', WERT)] });
  await x.r.warteFertig();
  await x.r.hoere({ platz: 'B', vergleich: true });
  await tick();
  x.takt.ziel = 8; await x.quittiere();
  assert.equal(x.r.lage().aktiv, 'B');
  x.calls.length = 0;
  x.st.projekt = { ...a, rev: a.rev + 1 };
  x.r.ereignis('/zustand/arr', { status: 2 });
  await tick(); await tick(); await tick();
  assert.equal(x.calls[0][0], 'abbruch');
  assert.equal(x.calls[1][0], 'zeilen');
  assert.deepEqual([x.r.lage().vergleich.an, x.r.lage().aktiv, x.r.lage().zustand], [false, 'A', 'veraltet']);
});

test('measuring never overwrites veraltet with fertig', async () => {
  const x = aufbau();
  let auf; const tor = new Promise((ok) => { auf = ok; });
  const alt = x.r.a.render;
  x.r.a.render = async (...args) => { await tor; return alt(...args); };
  x.r.starte({ kandidaten: [kand('b', WERT)] });
  await tick();
  x.r.ereignis('/e/neustart', {});
  auf();
  await x.r.warteFertig();
  assert.equal(x.r.lage().zustand, 'veraltet');
  assert.equal(x.r.lage().plaetze[1].gemessen, false);
});

test('a listen that waited behind a failed load is refused and writes nothing', async () => {
  const x = aufbau();
  let auf; const tor = new Promise((ok) => { auf = ok; });
  x.r.a.zugang.ladeUnion = async () => { await tor; throw new Error('no core'); };
  x.r.starte({ kandidaten: [kand('b', KOMP)] });
  const h = x.r.hoere({ platz: 'B' });
  const e = assert.rejects(h, (z) => z.grund === 'kein_kernstand');
  auf();
  await e;
  assert.equal(x.calls.some((c) => c[0] === 'zeilen'), false);
});

test('after a listen threw half way the next switch and the end write every row', async () => {
  const x = aufbau(), a = x.st.projekt;
  x.r.starte({ kandidaten: [kand('b', KOMP), kand('c', WERT)] });
  await x.r.warteFertig();
  const m = modelle(a, x.probe, [KOMP], [WERT]).modelle;
  const ok = x.r.a.zugang.hoereZeilen;
  let wirf = true;
  x.r.a.zugang.hoereZeilen = async (z, q) => { if (wirf) { wirf = false; throw new Error('regler_abgelehnt'); } return ok(z, q); };
  await assert.rejects(x.r.hoere({ platz: 'B' }));
  x.calls.length = 0;
  await x.r.hoere({ platz: 'C' });
  const pfade = new Set(x.calls[0][1].map((z) => z.pfad));
  for (const k of [0, 1]) for (const z of platzZeilen(m[k], m[2])) assert.ok(pfade.has(z.pfad), `row ${z.pfad} of ${k} is written`);
  assert.ok(pfade.has('pm/fader'));
  // the same at the end
  x.r.a.zugang.hoereZeilen = async (z, q) => { if (wirf) { wirf = false; throw new Error('x'); } return ok(z, q); };
  wirf = true;
  await assert.rejects(x.r.hoere({ platz: 'B' }));
  x.calls.length = 0;
  await x.r.ende();
  const ende = new Set(x.calls.find((c) => c[0] === 'zeilen')[1].map((z) => z.pfad));
  for (const k of [0, 1, 2]) for (const z of platzZeilen(m[k], a)) assert.ok(ende.has(z.pfad), `row ${z.pfad} of ${k} is written at the end`);
});

test('a new round waits for the analysis lock of the old render (up to about 20 s)', async () => {
  const x = aufbau();
  const alt = x.r.a.render;
  let n = 0;
  x.r.a.render = async (...args) => { if (n++ < 40) throw beschaeftigt(); return alt(...args); };
  x.r.starte({ kandidaten: [kand('b', WERT)] });
  await x.r.warteFertig();
  assert.equal(x.r.lage().zustand, 'fertig');
  assert.equal(n, 41);
});
