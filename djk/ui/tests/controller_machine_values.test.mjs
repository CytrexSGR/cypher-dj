// S4 of the controller focus: a machine track (a track of a groove machine) is read and written by the controller like a housing knob.
//  - wertVon (LC3 start and LED value): live map, else the kit of the running cell, else geraet.parameter, else where the graph starts the knob; never the blind 0.5 of "the project has no value".
//  - step keys (sequences.ts stufenSetzen) start from that value; a knob that a cell envelope leads is left alone.
//  - a controller grip (zurueck.ts) is /k/arr/geraet_wert plus the live map (no geraet_param_setzen, no kit write: only the page knows which cell it edits).
// The machine area is the real MaschinenBereich over the real live container (support/live_module.mjs), the core is a recording double. The step key tests run
// over the real machine area, too (an own graph start table stands for graph_startwerte.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { wertVon } from '../areas/learn/value.ts';
import { ReglerZurueck, laneTreibt } from '../areas/controller/zurueck.ts';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen } from '../http/transport.ts';
import { lernenBereich } from '../areas/learn/area.ts';
import { controllerBereich } from '../areas/controller/sequences.ts';
import { neuerTastenArm } from '../areas/controller/tasten.ts';
import { GeraeteSpeicher, standard } from '../areas/devices/store.ts';
import { bkSlot } from '../project/model.ts';
import { ruf } from './support/proj_stack.mjs';

const warte = (ms = 120) => new Promise((r) => setTimeout(r, ms));
const Z = (extra = {}) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }], ...extra });

// a takt16 machine (every unit is a bk track) at place 1; the core is a double that records and answers every command
async function aufbau(t) {
  const z = await liveAufbau(t);
  const bk = path.join(z.tmp, 'baukasten');
  fs.mkdirSync(bk);
  // the TAKT voice graph: an instrument graph of that name in an own graph folder; knob 1 is a latched one (a lock lane needs one)
  const stimme = JSON.parse(fs.readFileSync(new URL('../../instruments/modular_dsp/demos/fm-bass.json', import.meta.url), 'utf8'));
  for (const k of stimme.knoten) if (k.art === 'regler' && k.nr === 1) k.rastet = 1;
  fs.writeFileSync(path.join(bk, 'takt-stimme.json'), JSON.stringify(stimme));
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fx-delay-sync.json', import.meta.url), path.join(bk, 'fx-delay-sync.json'));
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = bk;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; });
  const gesendet = [], verteilt = [];
  let id = 1000;
  const ctx = { ...z.ctx, sende(adresse, felder) { gesendet.push({ id: ++id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas', verteile: (e) => verteilt.push(e), log: () => {} };
  // where the graph of the TAKT voice starts its knobs: knob 7 at 0.35, knob 14 (a selector) at its first step 0, the rest in the middle
  const startwerte = (g) => (g === 'takt-stimme' ? Array.from({ length: 64 }, (_, i) => (i === 6 ? 0.35 : i === 13 ? 0 : 0.5)) : null);
  const roh = maschinenBereich(ctx, z.zugang, { startwerte });
  const na = await roh.neu({ platz: 1, typ: 'takt16' }, 'andreas');
  assert.equal(na.code, 200, JSON.stringify(na.j));
  // the controller side sees the machine through the context, as areas/server/context.ts hands it out (asked at call time)
  const maschine = {
    istMaschinenSpur: (i) => z.zugang.maschinenWerte?.istMaschinenSpur(i) ?? false,
    klingenderWert: (i, k, o) => z.zugang.maschinenWerte?.klingenderWert(i, k, o),
    zeigeHand: (i, k, w) => z.zugang.maschinenWerte?.zeigeHand(i, k, w),
    vergissHand: (i, k) => z.zugang.maschinenWerte?.vergissHand(i, k),
    bearbeiteteZelle: (i) => z.zugang.maschinenWerte?.bearbeiteteZelle(i),
    schreibeHand: (i, k, w, q) => z.zugang.maschinenWerte?.schreibeHand(i, k, w, q) ?? Promise.resolve(false),
  };
  const kctx = { ...ctx, projekt: () => z.projekt(), maschine };
  const spuren = () => { const g = z.projekt().gruppen.find((x) => x.maschine); return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id).sort((a, b) => a.nr - b.nr); };
  const slot = (n = 1) => bkSlot(z.projekt(), spuren()[n - 1].id);
  const zellenEv = (n, f) => roh.ereignis('/zustand/zelle', { spur: spuren()[n - 1].id, zelle: 0, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0, ...f });
  const live = (n, param, wert) => roh.live({ platz: 1, spur: n, param, wert }, 'andreas');
  const zelle = async (n, sl, extra) => { const a = await roh.zelle({ platz: 1, spur: n, slot: sl, zelle: Z(extra) }, 'andreas'); assert.equal(a.code, 200, JSON.stringify(a.j)); };
  const wertWerte = (p) => gesendet.filter((g) => g.adresse === '/k/arr/geraet_wert').map((g) => g.felder).filter((f) => p === undefined || f.param === p);
  return { ...z, roh, ctx: kctx, gesendet, verteilt, spuren, slot, zellenEv, live, zelle, wertWerte, maschine };
}

test('wertVon: a machine knob without a device value gives the live value or the start of its graph, not the blind 0.5; a project track is untouched', async (t) => {
  const x = await aufbau(t);
  const pfad = `spur/${x.slot(2)}/bk/7`;
  assert.equal(x.spuren()[1].geraet?.parameter?.k7, undefined, 'the project holds no value for the knob');
  assert.equal(wertVon(x.ctx, pfad, new Map()), 0.35, 'nothing sounds yet: where the graph starts the knob');
  assert.equal(wertVon(x.ctx, `spur/${x.slot(2)}/bk/14`, new Map()), 0, 'a selector starts on its first step, not in the middle');
  assert.equal((await x.live(2, 'k7', 0.8)).code, 200);
  assert.equal(wertVon(x.ctx, pfad, new Map()), 0.8, 'the live value, not 0.5');
  assert.equal(wertVon(x.ctx, `spur/${x.slot(3)}/bk/7`, new Map()), 0.35, 'another unit has its own value');
  // a track that is no machine track keeps the old rule (geraet.parameter, then 0.5)
  const ohne = { projekt: () => ({ spuren: [{ id: 'fremd1', nr: 1, geraet: { art: 'intern', name: 'bk', graph: 'g', parameter: { k7: 0.25 } } }] }), maschine: x.maschine };
  assert.equal(wertVon(ohne, 'spur/1/bk/7', new Map()), 0.25);
  assert.equal(wertVon(ohne, 'spur/1/bk/8', new Map()), 0.5);
});

test('wertVon: order live map, then the kit of the running cell, then geraet.parameter', async (t) => {
  const x = await aufbau(t);
  await x.zelle(2, 1, { regler: { k7: 0.3 } });
  const pfad = `spur/${x.slot(2)}/bk/7`;
  assert.equal(wertVon(x.ctx, pfad, new Map()), 0.35, 'the cell does not run: its kit does not sound');
  x.zellenEv(2, { zelle: 1 });                                       // the cell runs
  assert.equal(wertVon(x.ctx, pfad, new Map()), 0.3, 'the kit of the running cell');
  await x.live(2, 'k7', 0.9);
  assert.equal(wertVon(x.ctx, pfad, new Map()), 0.9, 'a live value beats the kit');
  x.zellenEv(2, { zelle: 0 });
  assert.equal(wertVon(x.ctx, pfad, new Map()), 0.9, 'and stays when the cell stops');
  // the device value of the project beats the start of the graph
  const sp = x.spuren()[1];
  const a = await x.zugang.aendern({ rev: x.projekt().rev, label: 't', befehle: [{ befehl: 'geraet_param_setzen', spur_id: sp.id, param: 'k8', wert: 0.2 }] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(wertVon(x.ctx, `spur/${x.slot(2)}/bk/8`, new Map()), 0.2, 'geraet.parameter, then the start of the graph');
  assert.equal(wertVon(x.ctx, `spur/${x.slot(2)}/bk/9`, new Map()), 0.5);
});

test('a grip on a machine track is geraet_wert plus the live map, never geraet_param_setzen; the kit of the running cell stays as it is', async (t) => {
  const x = await aufbau(t);
  await x.zelle(2, 1);
  x.zellenEv(2, { zelle: 1 });
  const aendern = [], senden = [];
  const zugang = { offen: () => x.zugang.offen(), aendern: async (d, q) => { aendern.push(d); return x.zugang.aendern(d, q); } };
  const kctx = { ...x.ctx, sende: (a, f) => { senden.push({ a, f }); return x.ctx.sende(a, f); } };
  const z = new ReglerZurueck(kctx, zugang, 25);
  const rev = x.projekt().rev;
  z.ereignis({ pfad: `spur/${x.slot(2)}/bk/7`, wert: 0.75, halter: 'mensch' });
  await warte();
  const w = x.wertWerte();
  assert.equal(w.length, 1);
  assert.deepEqual([w[0].spur, w[0].param, w[0].wert, w[0].quelle], [x.spuren()[1].id, 6, 0.75, 'andreas']);
  assert.ok(!aendern.some((d) => d.befehle.some((b) => b.befehl === 'geraet_param_setzen')), 'no project value of the device');
  assert.ok(senden.some((s) => s.a === '/k/hand/frei' && s.f.pfade === `spur/${x.slot(2)}/bk/7`), 'the hold is released first');
  assert.equal(wertVon(x.ctx, `spur/${x.slot(2)}/bk/7`, new Map()), 0.75, 'the live map knows it');
  assert.equal(x.spuren()[1].mzellen[0].regler?.k7, undefined, 'the kit is not written: the page may edit another cell than the one that plays');
  assert.equal(aendern.length, 0, 'no project write at all');
  assert.equal(x.projekt().rev, rev);
});

test('a grip shows at once: the learn value and the knob event follow every move, the live map and the core only learn it at the rest; then the display stays on what sounds', async (t) => {
  const x = await aufbau(t);
  await x.zelle(2, 1);
  const pfad = `spur/${x.slot(2)}/bk/7`;
  const werteEv = () => x.verteilt.filter((e) => e.a === 'maschine' && e.f?.werte).map((e) => e.f.werte.k7).filter((v) => v !== undefined);
  const z = new ReglerZurueck(x.ctx, { offen: () => x.zugang.offen(), aendern: async () => assert.fail('no write through the project access') }, 80);
  z.ereignis({ pfad, wert: 0.5, halter: 'mensch' });
  assert.equal(wertVon(x.ctx, pfad, new Map()), 0.5, 'the first move shows at once');
  await warte(70);
  z.ereignis({ pfad, wert: 0.62, halter: 'mensch' });
  assert.equal(wertVon(x.ctx, pfad, new Map()), 0.62, 'the next move shows at once, long before the rest');
  assert.ok(werteEv().includes(0.5), 'the knob event of the housing follows the grip');
  assert.deepEqual(x.wertWerte(), [], 'the core live value is written once, when the grip rests');
  await warte(200);
  assert.deepEqual(x.wertWerte().map((f) => f.wert), [0.62], 'one write at the rest: the display did not make it an echo of what sounds');
  assert.equal(wertVon(x.ctx, pfad, new Map()), 0.62, 'after the rest the live map holds it');
  assert.equal(x.maschine.klingenderWert(x.spuren()[1].id, 'k7', true), 0.62);
  assert.equal(werteEv().at(-1), 0.62);
});

test('a controller grip ends a running ramp on a machine knob at its first move, not only when it rests', async (t) => {
  const x = await aufbau(t);
  const step = (wert, rampe) => x.roh.live({ platz: 1, spur: 2, param: 'k7', wert, rampe }, 'cypher');
  const first = await step(0.2, 0);
  assert.equal(first.code, 200, JSON.stringify(first.j));
  const z = new ReglerZurueck({ ...x.ctx, maschine: { ...x.maschine, griff: (i, k) => x.zugang.maschinenWerte?.griff(i, k) } },
    { offen: () => x.zugang.offen(), aendern: async () => assert.fail('no write through the project access') }, 5000);
  z.ereignis({ pfad: `spur/${x.slot(2)}/bk/7`, wert: 0.75, halter: 'mensch' });
  const next = await step(0.3, first.j.rampe);
  assert.deepEqual([next.code, next.j.fehler], [409, 'knopf_gedreht'], JSON.stringify(next.j));
  z.verwirf();
});

test('a grip on a knob a cell lane leads is not shown: the lane drives it', async (t) => {
  const x = await aufbau(t);
  await x.zelle(2, 1, { huellkurven: [{ ziel: 'geraet.k1', punkte: [{ beat: 0, wert: 0.2 }, { beat: 2, wert: 0.9 }] }] });
  x.zellenEv(2, { zelle: 1 });
  const z = new ReglerZurueck(x.ctx, { offen: () => x.zugang.offen(), aendern: async () => assert.fail('no write') }, 25);
  const vorher = wertVon(x.ctx, `spur/${x.slot(2)}/bk/1`, new Map());
  z.ereignis({ pfad: `spur/${x.slot(2)}/bk/1`, wert: 0.75, halter: 'mensch' });
  assert.equal(wertVon(x.ctx, `spur/${x.slot(2)}/bk/1`, new Map()), vorher);
  await warte();
});

test('a grip without a running cell stays live: geraet_wert, no project write', async (t) => {
  const x = await aufbau(t);
  await x.zelle(2, 1);
  const rev = x.projekt().rev;
  const z = new ReglerZurueck(x.ctx, { offen: () => x.zugang.offen(), aendern: async () => assert.fail('no write through the project access') }, 25);
  z.ereignis({ pfad: `spur/${x.slot(2)}/bk/7`, wert: 0.6, halter: 'mensch' });
  await warte();
  assert.equal(x.wertWerte().length, 1);
  assert.equal(x.wertWerte()[0].wert, 0.6);
  assert.equal(x.projekt().rev, rev, 'nothing written into the project');
  assert.equal(x.spuren()[1].mzellen[0].regler?.k7, undefined);
});

test('a cell lane locks the knob: the grip writes nothing, the lane of another cell does not', async (t) => {
  const x = await aufbau(t);
  await x.zelle(2, 1, { huellkurven: [{ ziel: 'geraet.k1', punkte: [{ beat: 0, wert: 0.2 }, { beat: 2, wert: 0.9 }] }] });
  await x.zelle(2, 2);
  x.zellenEv(2, { zelle: 1 });
  const z = new ReglerZurueck(x.ctx, { offen: () => x.zugang.offen(), aendern: async () => assert.fail('no write') }, 25);
  z.ereignis({ pfad: `spur/${x.slot(2)}/bk/1`, wert: 0.75, halter: 'mensch' });
  z.ereignis({ pfad: `spur/${x.slot(2)}/bk/2`, wert: 0.4, halter: 'mensch' });
  await warte();
  assert.deepEqual(x.wertWerte().map((f) => [f.param, f.wert]), [[1, 0.4]], 'k1 is led by the cell, k2 is free');
  assert.equal(x.maschine.bearbeiteteZelle(x.spuren()[1].id), 1);
  x.zellenEv(2, { zelle: 2 });                                       // the cell with the lane stops, another one runs
  z.ereignis({ pfad: `spur/${x.slot(2)}/bk/1`, wert: 0.3, halter: 'mensch' });
  await warte();
  assert.deepEqual(x.wertWerte(0).map((f) => f.wert), [0.3], 'the knob is free in the cell without the lane');
});

test('a cell that starts while the hold is released and leads the knob stops the grip', async (t) => {
  const x = await aufbau(t);
  await x.zelle(2, 1);
  await x.zelle(2, 2, { huellkurven: [{ ziel: 'geraet.k1', punkte: [{ beat: 0, wert: 0.2 }, { beat: 2, wert: 0.9 }] }] });
  x.zellenEv(2, { zelle: 1 });
  const kctx = { ...x.ctx, async warteQuittung() { x.zellenEv(2, { zelle: 2 }); return { status: 1, grund: '' }; } };   // the lane cell starts during the wait
  const z = new ReglerZurueck(kctx, { offen: () => x.zugang.offen(), aendern: async () => assert.fail('no write') }, 25);
  z.ereignis({ pfad: `spur/${x.slot(2)}/bk/1`, wert: 0.6, halter: 'mensch' });
  await warte();
  assert.deepEqual(x.wertWerte(), [], 'the lane of the cell that runs now leads the knob');
});

test('laneTreibt: a cell envelope counts only for the edited cell and only with points', () => {
  const spur = { automation: [], clips: [], mzellen: [{ huellkurven: [{ ziel: 'geraet.k7', punkte: [{ beat: 0, wert: 1 }] }, { ziel: 'geraet.k8', punkte: [] }] }, null, { huellkurven: [{ ziel: 'geraet.k9', punkte: [{ beat: 0, wert: 1 }] }] }] };
  assert.equal(laneTreibt(spur, 'k7'), true, 'without a cell: every cell counts');
  assert.equal(laneTreibt(spur, 'k7', 1), true);
  assert.equal(laneTreibt(spur, 'k7', 3), false, 'cell 3 does not hold it');
  assert.equal(laneTreibt(spur, 'k7', 0), false, 'nothing runs: no cell leads');
  assert.equal(laneTreibt(spur, 'k8', 1), false, 'an envelope without points leads nothing');
  assert.equal(laneTreibt(spur, 'k9', 2), false, 'an empty slot');
});

// ---- step keys: the route of the controller area over the real machine area ----
const LC3 = 'Midi-Bridge:LC3: MIDI 1 (capture)', LPD = 'Midi-Bridge:LPD8: MIDI 1 (capture)';
async function stufenAufbau(t, x, spurNr, knopf = 14) {
  const spur = x.spuren()[spurNr - 1], pfad = `spur/${bkSlot(x.projekt(), spur.id)}/bk/${knopf}`;
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-ctl-masch-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const konfigPfad = path.join(d, 'geraete.json'), ordner = path.join(d, 'controller'), werk = path.join(d, 'werk');
  const speicher = new GeraeteSpeicher(konfigPfad);
  speicher.schreibe({ ...standard(), midi: { profil: null, port: LPD, frei_fuer_cypher: false }, controller: [{ platz: 2, port: LC3, folgen: true }] });
  const sendet = [];
  let id = 100;
  const ctx = { ...x.ctx, sende: (a, f) => { sendet.push({ a, f }); return ++id; }, warteQuittung: async () => ({ status: 3, grund: '' }),
    baukasten: { geladen: () => ({}) } };
  const lern = lernenBereich(ctx, { ordner, geraeteKonfig: konfigPfad, zeit: { setzen: () => ({}), loeschen: () => {} } });
  lern.ereignis('/zustand/ein', { verbunden: 0x200 });
  const cb = controllerBereich(ctx, lern, { geraeteKonfig: konfigPfad, werk, tasten: neuerTastenArm() });
  const router = new Router();
  router.melde(lern); router.melde(cb);
  let port = 0;
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
  t.after(() => server.close());
  const url = `http://127.0.0.1:${port}`;
  fs.mkdirSync(path.join(werk, 'lc3'), { recursive: true });
  fs.writeFileSync(path.join(werk, 'lc3', 'takt-stimme.json'), JSON.stringify({ schema: 1, name: 'takt-stimme', modell: 'lc3', art: 'instrument', graph: 'takt-stimme',
    eintraege: [{ regler: 'Enc 1', knopf: knopf === 2 ? 3 : 2 }, { regler: 'Btn 1', knopf, stufen: 3 }] }));
  await ruf(url, 'POST', '/geraete/controller', { platz: 2, folgen: true });
  const f = await ruf(url, 'POST', '/controller/fokus', { spur_id: spur.id });
  const teile = () => sendet.filter((s) => s.a === '/k/teil' && s.f.pfad === pfad).map((s) => s.f.nach);
  return { sendet, teile, cb, pfad, fokus: f };
}

test('step keys on a machine track with no known value start at the graph start (0), not at 0.5', async (t) => {
  const x = await aufbau(t);
  const s = await stufenAufbau(t, x, 2);
  assert.deepEqual(s.teile(), [0], 'the selector stands on its first step: the key does not pull it to 0.5');
});

test('step keys: the live value reaches the row; a cell envelope on the knob leaves the row alone', async (t) => {
  const x = await aufbau(t);
  await x.live(2, 'k14', 1);
  const a = await stufenAufbau(t, x, 2);
  assert.deepEqual(a.teile(), [1], 'the value that sounds');
  const y = await aufbau(t);
  await y.zelle(2, 1, { huellkurven: [{ ziel: 'geraet.k1', punkte: [{ beat: 0, wert: 0.5 }, { beat: 2, wert: 1 }] }] });   // k1 is the latched knob of the test graph
  y.zellenEv(2, { zelle: 1 });
  const b = await stufenAufbau(t, y, 2, 1);
  assert.deepEqual(b.teile(), [], 'the lane of the running cell leads: no /k/teil');
});

test('step keys: the kit of the running cell and the lane of another cell', async (t) => {
  const x = await aufbau(t);
  await x.zelle(2, 1, { regler: { k1: 1 } });
  await x.zelle(2, 2, { huellkurven: [{ ziel: 'geraet.k1', punkte: [{ beat: 0, wert: 0.5 }, { beat: 2, wert: 1 }] }] });
  x.zellenEv(2, { zelle: 1 });
  const s = await stufenAufbau(t, x, 2, 1);
  assert.deepEqual(s.teile(), [1], 'the kit of the running cell; the lane sits in a cell that does not run');
});
