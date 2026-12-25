// The XY pad's area (areas/xy_pad): the routes, the targets it offers, what a gesture writes to the FX units and channel effects, and the two learned
// controller knobs. Fake access to the page server, fake clock and tick; nothing is sent anywhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { xyPadBereich, CONTROLLER_REST_MS, FINGER_SILENCE_MS } from '../areas/xy_pad/area.ts';
import { LernzielWeiterleitung } from '../areas/lernziele/weiterleitung.ts';
import { zielArt } from '../areas/learn/targets.ts';
import { padName } from '../areas/xy_pad/lernziel.ts';
import { orderEncode } from '../chain.ts';
import { graphKnoepfeAusDateien } from '../areas/xy_pad/targets.ts';

// the names on the pad come from the installed graphs: an empty folder, so the machine this runs on does not decide them
process.env.CYPHERDJ_BK_ORDNER = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-pad-'));

const FILTER = {
  params: [{ key: 'k1', label: 'Type', steps: ['Low', 'High'] }, { key: 'k2', label: 'Cutoff' }, { key: 'k3', label: 'Resonance' }, { key: 'k8', label: 'Mix' }],
  vorgaben: { k1: 0, k2: 0.6, k3: 0.2, k8: 1 },
};

function aufbau({ fx = [null, null], graphen = {}, cypherZu = false } = {}) {
  const uhr = { t: 0 }, gesendet = [], ereignisse = [];
  let tickFn = null;
  const regler = {};
  const zugang = {
    fx: (e) => fx[e - 1],
    fxSchreiben: (e, felder, quelle) => { fx[e - 1] = { ...felder }; gesendet.push({ fx: e, quelle, ...felder }); },
    graphen: () => graphen,
    regler: (p) => regler[p],
    reglerSchreiben: (p, nach, quelle) => { regler[p] = nach; gesendet.push({ pfad: p, nach, quelle }); },
    proTakt: () => 4,
    bpm: () => 120,
    graphKnoepfe: () => FILTER,
    riegel: (a) => { if (!cypherZu) return false; a.writeHead(409); a.end('{"fehler":"ki_gestoppt"}'); return true; },
    now: () => uhr.t,
    takt: (fn) => { tickFn = fn; return () => { tickFn = null; }; },
  };
  const ctx = { quelle: () => 'andreas', kiGestoppt: () => false, verteile: (e) => ereignisse.push(e), log: () => {} };
  const bereich = xyPadBereich(ctx, zugang);
  const [get, post] = bereich.routen();
  const antwort = () => { const a = { code: 0, j: null, writeHead(c) { a.code = c; }, end(t) { a.j = JSON.parse(t); } }; return a; };
  const lies = () => { const a = antwort(); get.handler({}, a); return a.j; };
  const schicke = async (body) => { const q = Readable.from([Buffer.from(JSON.stringify(body))]); q.headers = {}; const a = antwort(); await post.handler(q, a); return a; };
  const lauf = (ms) => { for (let i = 0; i < ms; i += 20) { uhr.t += 20; tickFn?.(); } };
  return { bereich, lies, schicke, lauf, gesendet, ereignisse, fx, regler, laeuft: () => tickFn !== null, stopCypher: () => { cypherZu = true; } };
}

test('the pad offers the two FX units with TIME and FEEDBACK of the echo, and a channel only while it holds an effect', () => {
  const s = aufbau().lies();
  assert.deepEqual(s.targets.map((t) => t.id), ['fx1', 'fx2']);
  assert.equal(s.target, 'fx1'); assert.equal(s.x, 'beats'); assert.equal(s.y, 'param1');
  assert.deepEqual(s.params.map((p) => p.label), ['TIME', 'FEEDBACK', 'WET']);
  assert.ok(s.params[0].steps.includes('½ beat'), 'time is chosen in note values');
  const mit = aufbau({ graphen: { 'deck/2': 'fx-filterbox' } }).lies();
  assert.deepEqual(mit.targets.map((t) => [t.id, t.label]), [['fx1', 'FX1 ECHO'], ['fx2', 'FX2 ECHO'], ['deck/2', 'B fx-filterbox']]);
});

test('every effect of a chain is a target, also with an empty first slot, on every strip; several are told apart by their position', async () => {
  const graphen = { 'deck/2.2': 'fx-filterbox', 'deck/2.3': 'fx-pump', 'deck/2.4': 'fx-echo', 'pad/2.2': 'fx-pump', 'place/5': 'fx-echo', 'loops/1.3': 'fx-echo', 'master.2': 'fx-echo' };
  const a = aufbau({ graphen });
  const ziele = () => a.lies().targets.slice(2).map((t) => [t.id, t.short, t.label]);
  assert.deepEqual(ziele(), [['deck/2.2', 'B2', 'B2 fx-filterbox'], ['deck/2.3', 'B3', 'B3 fx-pump'], ['deck/2.4', 'B4', 'B4 fx-echo'],
    ['pad/2.2', 'D', 'D fx-pump'], ['place/5', 'E', 'E fx-echo'], ['loops/1.3', 'L', 'L fx-echo'], ['master.2', 'M', 'MASTER fx-echo']]);
  // the numbers are the places in the chain as it plays, like on the chips of the card
  a.regler['deck/2/order'] = orderEncode([3, 1, 2, 4]);
  assert.deepEqual(ziele().slice(0, 3).map((z) => z.slice(0, 2)), [['deck/2.3', 'B1'], ['deck/2.2', 'B3'], ['deck/2.4', 'B4']]);
  const r = await a.schicke({ target: 'deck/2.3' });
  assert.equal(r.code, 200);
  await a.schicke({ touch: { x: 0, y: 1 } });
  a.lauf(400);
  assert.equal(a.regler['deck/2.3/bk/2'], 0); assert.equal(a.regler['deck/2.3/bk/3'], 1);
  assert.equal((await a.schicke({ target: 'deck/2' })).j.fehler, 'no_effect', 'the empty first slot');
});

test('the effect on the pad is taken out: the pad shows FX1, and a finger or a learned knob plays what it shows', async () => {
  const graphen = { 'deck/2': 'fx-filterbox' };
  const a = aufbau({ graphen });
  await a.schicke({ target: 'deck/2' });
  delete graphen['deck/2'];
  assert.equal(a.lies().target, 'fx1');
  assert.equal((await a.schicke({ touch: { x: 1, y: 1 } })).code, 200);
  a.lauf(400);
  assert.equal(a.fx[0].an, 1);
  const other = { 'deck/2': 'fx-filterbox' }, b = aufbau({ graphen: other });
  await b.schicke({ target: 'deck/2' });
  delete other['deck/2'];
  assert.equal(b.bereich.lern('x', 1), true);
  b.lauf(400);
  assert.equal(b.fx[0].an, 1);
});

test('a touch switches FX1 on and glides there; letting go switches it off at once and puts the values back after the tail', async () => {
  const s = aufbau();
  assert.equal((await s.schicke({ touch: { x: 1, y: 1 } })).code, 200);
  s.lauf(400);
  assert.equal(s.fx[0].an, 1); assert.equal(s.fx[0].beats, 16); assert.equal(s.fx[0].param1, 1);
  await s.schicke({ release: true });
  assert.equal(s.fx[0].an, 0, 'off at once: the tail rings');
  s.lauf(600_000);   // 16 beats at full feedback ring for minutes
  assert.equal(s.fx[0].beats, 1); assert.equal(s.fx[0].param1, 0.5); assert.equal(s.fx[0].an, 0);
  assert.equal(s.laeuft(), false, 'no timer while nothing moves');
  assert.ok(s.ereignisse.some((e) => e.a === 'xypad' && e.f.phase === 'idle'), 'the pages hear the end');
});

test('a channel filter starts with cutoff and resonance, is written as its bk knobs and returns', async () => {
  const s = aufbau({ graphen: { 'pad/1': 'fx-filterbox' } });
  const r = await s.schicke({ target: 'pad/1' });
  assert.equal(r.code, 200); assert.equal(r.j.x, 'k2'); assert.equal(r.j.y, 'k3'); assert.equal(r.j.pos.x, 0.6);
  await s.schicke({ touch: { x: 0, y: 1 } });
  s.lauf(400);
  assert.equal(s.regler['pad/1/bk/2'], 0); assert.equal(s.regler['pad/1/bk/3'], 1);
  await s.schicke({ release: true });
  s.lauf(600);
  assert.equal(s.regler['pad/1/bk/2'], 0.6); assert.equal(s.regler['pad/1/bk/3'], 0.2);
});

test('HOLD keeps the point, and choosing another target puts the held one back', async () => {
  const s = aufbau();
  await s.schicke({ hold: true });
  await s.schicke({ touch: { x: 0, y: 1 } });
  await s.schicke({ release: true });
  s.lauf(3000);
  assert.equal(s.fx[0].an, 1); assert.equal(s.fx[0].param1, 1);
  await s.schicke({ target: 'fx2' });
  assert.equal(s.fx[0].an, 0); assert.equal(s.fx[0].param1, 0.5);
});

test('wrong requests are refused', async () => {
  const s = aufbau();
  assert.equal((await s.schicke({ target: 'deck/1' })).code, 409);
  assert.equal((await s.schicke({ target: 'nope' })).code, 400);
  assert.equal((await s.schicke({ x: 'k9' })).code, 400);
  assert.equal((await s.schicke({ touch: { x: 2 } })).code, 400);
  assert.equal(s.gesendet.length, 0);
  const z = aufbau({ cypherZu: true });
  assert.equal((await z.schicke({ touch: { x: 1 } })).code, 409);
  assert.equal(z.gesendet.length, 0);
});

test('the two controller knobs are learn targets; each moves its axis, and the pad lets go when they rest', () => {
  assert.equal(zielArt('modul/pad/x'), 'regler'); assert.equal(zielArt('modul/pad/y'), 'regler');
  assert.equal(padName('modul/pad/y'), 'XY pad Y');
  const s = aufbau({ fx: [{ art: 1, beats: 1, wet: 0.5, param1: 0.5, param2: 0.5, param3: 0.5, an: 1 }, null] });
  const w = new LernzielWeiterleitung({ deck: () => undefined, log: () => {}, pad: () => s.bereich });
  w.ereignis('/e/seitenziel', { ziel: 'modul/pad/y', wert: 127 });
  s.lauf(400);
  assert.equal(s.fx[0].param1, 1); assert.equal(s.fx[0].beats, 1, 'X stays');
  s.lauf(CONTROLLER_REST_MS - 600);
  w.ereignis('/e/seitenziel', { ziel: 'modul/pad/x', wert: 0 });
  s.lauf(400);
  assert.equal(s.fx[0].beats, 0.25); assert.equal(s.fx[0].param1, 1, 'Y stays while the other knob moves');
  s.lauf(CONTROLLER_REST_MS + 1000);
  assert.equal(s.fx[0].beats, 1); assert.equal(s.fx[0].param1, 0.5); assert.equal(s.fx[0].an, 1);
  assert.equal(w.zaehler().ausgefuehrt, 2);
});

test('a finger that says nothing any more lets go by itself; one that repeats its point holds on', async () => {
  const s = aufbau();
  await s.schicke({ touch: { x: 1, y: 1 } });
  for (let i = 0; i < 8; i++) { s.lauf(500); await s.schicke({ touch: { x: 1, y: 1 } }); }
  assert.equal(s.fx[0].an, 1, 'held as long as the finger says so');
  s.lauf(FINGER_SILENCE_MS + 100);   // the page is reloaded, closed or gone: no release ever comes
  assert.equal(s.fx[0].an, 0);
  assert.equal(s.lies().phase, 'tail');
  const h = aufbau();
  await h.schicke({ hold: true });
  await h.schicke({ touch: { x: 1, y: 1 } });
  h.lauf(FINGER_SILENCE_MS + 2000);
  assert.equal(h.fx[0].an, 1, 'HOLD keeps');
});

test('the echo tail rings as long as its feedback says, and only then the note value goes back (a new value would empty the line)', async () => {
  const s = aufbau();
  await s.schicke({ touch: { x: 1, y: 1 } });
  s.lauf(400);
  await s.schicke({ release: true });
  const writes = s.gesendet.length;
  s.lauf(300_000);   // 16 beats at 120 BPM and 90 % feedback: still to be heard after five minutes
  assert.equal(s.fx[0].beats, 16); assert.equal(s.gesendet.length, writes, 'only OFF is sent while the tail rings');
  s.lauf(300_000);
  assert.equal(s.fx[0].beats, 1); assert.equal(s.fx[0].param1, 0.5); assert.equal(s.fx[0].an, 0);
});

test('choosing another target while a tail rings leaves the tail alone, and touching the first one again keeps its stand', async () => {
  const s = aufbau();
  await s.schicke({ touch: { x: 1, y: 1 } });
  s.lauf(400);
  await s.schicke({ release: true });
  await s.schicke({ target: 'fx2' });
  s.lauf(1000);
  assert.equal(s.fx[0].beats, 16, 'the line of FX1 is not emptied');
  await s.schicke({ touch: { x: 0, y: 0 } });
  s.lauf(400);
  await s.schicke({ release: true });
  await s.schicke({ target: 'fx1' });
  await s.schicke({ touch: { x: 0, y: 1 } });
  s.lauf(400);
  await s.schicke({ release: true });
  s.lauf(600_000);
  assert.equal(s.fx[0].beats, 1); assert.equal(s.fx[0].param1, 0.5); assert.equal(s.fx[1].beats, 1); assert.equal(s.fx[1].param1, 0.5);
  assert.equal(s.laeuft(), false);
});

test('a refused Cypher changes nothing with release, target or axis either', async () => {
  const z = aufbau();
  await z.schicke({ hold: true });
  await z.schicke({ touch: { x: 1, y: 1 } });
  z.lauf(400);
  const writes = z.gesendet.length;
  z.stopCypher();
  for (const body of [{ release: true }, { target: 'fx2' }, { x: 'wet' }, { y: 'wet' }]) assert.equal((await z.schicke(body)).code, 409);
  z.lauf(1000);
  assert.equal(z.gesendet.length, writes);
  assert.equal(z.lies().target, 'fx1'); assert.equal(z.lies().held, true);
});

test('the page server stopping puts everything back, held and ringing alike', async () => {
  const s = aufbau();
  await s.schicke({ touch: { x: 1, y: 1 } });
  s.lauf(400);
  await s.schicke({ release: true });
  await s.schicke({ target: 'fx2' });
  await s.schicke({ hold: true });
  await s.schicke({ touch: { x: 1, y: 1 } });
  s.lauf(400);
  s.bereich.stop();
  assert.equal(s.fx[0].beats, 1); assert.equal(s.fx[1].beats, 1); assert.equal(s.fx[1].an, 0);
  assert.equal(s.laeuft(), false);
});

test('the knobs of a chain effect are read from its files once, and again only when the graph or its panel changed', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-xyknobs-')), before = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = tmp;
  t.after(() => { if (before === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = before; fs.rmSync(tmp, { recursive: true, force: true }); });
  const demo = (rel) => fs.readFileSync(new URL(`../../instruments/modular_dsp/${rel}/fx-filterbox.json`, import.meta.url), 'utf8');
  const graph = path.join(tmp, 'fx-filterbox.json'), panel = path.join(tmp, 'panels', 'fx-filterbox.json');
  fs.mkdirSync(path.join(tmp, 'panels'));
  fs.writeFileSync(graph, demo('demos')); fs.writeFileSync(panel, demo('paneele'));
  const first = graphKnoepfeAusDateien('fx-filterbox');
  assert.ok(first.params.length > 1);
  const read = fs.readFileSync;
  let reads = 0;
  t.mock.method(fs, 'readFileSync', (file, ...rest) => { if (String(file).startsWith(tmp)) reads++; return read.call(fs, file, ...rest); });
  for (let i = 0; i < 20; i++) assert.deepEqual(graphKnoepfeAusDateien('fx-filterbox'), first);
  assert.equal(reads, 0, 'a moving pad asks many times a second: nothing is read while the files stay');
  const changed = JSON.parse(demo('paneele'));
  const control = changed.sections.flatMap((s) => s.controls ?? []).find((c) => c.bind?.param);
  control.label = 'Renamed';
  fs.writeFileSync(panel, JSON.stringify(changed));
  assert.ok(graphKnoepfeAusDateien('fx-filterbox').params.some((p) => p.label === 'Renamed'), 'a saved panel shows at once');
  fs.rmSync(graph);
  assert.deepEqual(graphKnoepfeAusDateien('fx-filterbox'), { params: [], vorgaben: {} }, 'a removed graph offers nothing');
});
