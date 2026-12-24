// The knob pages of a machine track for a hand controller with displays (the Maschine MK2): GET /maschine/knoepfe gives eight knobs a page with name and
// printed value, POST /maschine/knopf stores one finished grip (one project write, one undo step). Order and names come from the factory controller presets
// and the panel descriptions. The machine area is the real MaschinenBereich over the real live container (support/live_module.mjs), the core a recording double.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { liveAufbau } from './support/live_module.mjs';
import { tmpOrdner } from './support/project.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import * as modul from '../areas/live/machine_knoepfe.ts';
import { knopfSeiten } from '../areas/live/machine_knoepfe.ts';
import { ControllerPresets } from '../areas/controller/preset_store.ts';
import { graphDateien } from '../graphs.ts';

const MODULAR = new URL('../../instruments/modular_dsp/', import.meta.url);
const WERK = new URL('../areas/controller/werk/', import.meta.url);
const werk = (modell, graph) => JSON.parse(fs.readFileSync(new URL(`${modell}/${graph}.json`, WERK), 'utf8'));
const knoepfeVon = (p) => (p.programme ?? [p]).flatMap((x) => x.eintraege.map((e) => e.knopf));
const BK = ['takt-stimme', 'rawline-stimme', 'lowline-stimme', 'drums-909', 'synth-neuro'];
const Z = (extra = {}) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }], ...extra });

function graphen(t) {
  const bk = path.join(tmpOrdner(t), 'baukasten');
  fs.mkdirSync(path.join(bk, 'panels'), { recursive: true });
  for (const n of [...BK, 'fx-delay-sync']) fs.copyFileSync(new URL(`demos/${n}.json`, MODULAR), path.join(bk, `${n}.json`));
  for (const n of [...BK, 'rb338']) fs.copyFileSync(new URL(`paneele/${n}.json`, MODULAR), path.join(bk, 'panels', `${n}.json`));
  // a graph of the user: no panel file, no controller preset
  fs.copyFileSync(new URL('demos/lowline-stimme.json', MODULAR), path.join(bk, 'mein-graph.json'));
  // the sample files the graphs name (only their presence is checked)
  fs.mkdirSync(path.join(bk, 'samples'));
  for (const n of BK) for (const d of graphDateien(n, bk)) fs.writeFileSync(path.join(bk, 'samples', d), '');
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = bk;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; });
  return bk;
}

async function aufbau(t, neu) {
  const z = await liveAufbau(t);
  const bk = graphen(t);
  const gesendet = [];
  let id = 1000;
  const ctx = { ...z.ctx, sende(adresse, felder) { gesendet.push({ adresse, felder: { ...felder } }); return ++id; },
    async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas', verteile: () => {}, log: () => {} };
  const nutzer = tmpOrdner(t);
  const baue = () => maschinenBereich(ctx, z.zugang, { knopfPresets: nutzer });
  let roh = baue();
  if (neu) { const a = await roh.neu({ platz: 1, ...neu }, 'andreas'); assert.equal(a.code, 200, JSON.stringify(a.j)); }
  const srv = http.createServer((q, r) => {
    const url = new URL(q.url, 'http://test');
    const route = roh.routen().find((x) => x.methode === q.method && x.pfad === url.pathname);
    if (!route) { r.statusCode = 404; r.end('{}'); return; }
    route.handler(q, r, url);
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  t.after(() => srv.close());
  const basis = `http://127.0.0.1:${srv.address().port}`;
  const lies = async (spur = 1, slot = 1, seite = 0, platz = 1) => {
    const a = await fetch(`${basis}/maschine/knoepfe?platz=${platz}&spur=${spur}&slot=${slot}&seite=${seite}`);
    return { code: a.status, ...(await a.json()) };
  };
  const sendeHttp = async (pfad, body) => {
    const a = await fetch(`${basis}${pfad}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { code: a.status, ...(await a.json()) };
  };
  // as the bridge does: the grip carries the key of the track it read the knob from
  const speichere = async (d) => sendeHttp('/maschine/knopf', { platz: 1, spur: 1, slot: 1, track_key: (await lies(d.spur ?? 1)).track_key, ...d });
  const spuren = () => { const g = z.projekt().gruppen.find((x) => x.maschine); return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id).sort((a, b) => a.nr - b.nr); };
  const zelle = async (n, slot, extra) => { const a = await roh.zelle({ platz: 1, spur: n, slot, zelle: Z(extra) }, 'andreas'); assert.equal(a.code, 200, JSON.stringify(a.j)); };
  const live = (spur, param, wert) => roh.live({ platz: 1, spur, param, wert }, 'andreas');
  const spielt = (n, slot) => roh.ereignis('/zustand/zelle', { spur: spuren()[n - 1].id, zelle: slot, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0 });
  const neustart = () => { roh = baue(); };
  // the knob of `param` wherever its page is
  const knopf = async (spur, param) => {
    for (let s = 0; s < 8; s++) {
      const k = (await lies(spur, 1, s)).knoepfe.find((x) => x?.param === param);
      if (k) return k;
    }
    return assert.fail(`no knob ${param} on track ${spur}`);
  };
  const laeuftStand = () => roh.stand().j[1].spuren[0];
  // what the core reports of track `n`: the cell it plays since `ab`, and the launch that waits
  const meldet = (n, extra) => roh.ereignis('/zustand/zelle', { spur: spuren()[n - 1].id, zelle: 0, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0, ...extra });
  const uhr = (beat) => roh.ereignis('/uhr', { beat, bpm: 128 });
  return { ...z, bk, gesendet, lies, speichere, sendeHttp, knopf, laeuftStand, meldet, uhr, spuren, zelle, live, spielt, neustart, nutzer, roh: () => roh };
}

const namen = (a) => a.knoepfe.map((k) => k?.name ?? null);
const params = (a) => a.knoepfe.map((k) => k?.param ?? null);

async function alleParams(x, spur = 1) {
  const erste = await x.lies(spur);
  const aus = [...params(erste)];
  for (let s = 1; s < erste.seiten; s++) aus.push(...params(await x.lies(spur, 1, s)));
  return { seiten: erste.seiten, params: aus.filter(Boolean) };
}

test('RAWLINE: page 1 is the eight play knobs, every knob of the programs is reached on at most eight pages', async (t) => {
  const x = await aufbau(t, { typ: 'rawline' });
  const a = await x.lies();
  assert.equal(a.code, 200, JSON.stringify(a));
  assert.equal(a.seite, 0);
  assert.equal(a.titel, 'PLAY');
  assert.deepEqual(params(a), werk('launchkey-mini-mk4', 'rawline-stimme').eintraege.map((e) => `k${e.knopf}`), 'the eight of the Launchkey preset, in its order');
  assert.equal(namen(a)[0], 'Cutoff', 'the label of the panel');
  assert.equal(a.knoepfe[0].kurz, 'CUTOFF', 'and its short label');
  const alle = await alleParams(x);
  assert.equal(alle.seiten, 8);
  assert.deepEqual([...new Set(alle.params)].sort(), [...new Set(knoepfeVon(werk('lc3', 'rawline-stimme')).map((n) => `k${n}`))].sort(), 'nothing is out of reach');
  assert.equal(alle.params.length, new Set(alle.params).size, 'and no knob twice');
});

test('TAKT-16: page 1 is the Launchkey eight, then the boxes of the Launch Control programs', async (t) => {
  const x = await aufbau(t, { typ: 'takt16' });
  const a = await x.lies(3);
  assert.deepEqual(params(a), ['k9', 'k10', 'k12', 'k16', 'k20', 'k3', 'k28', 'k23']);
  const b = await x.lies(3, 1, 1);
  assert.deepEqual(params(b), ['k3', 'k4', 'k5', 'k6', 'k7', 'k1', 'k2', null], 'the SOURCE box: the knobs, then its selectors');
  assert.equal(b.titel, 'SOURCE');
  const f = await x.lies(3, 1, 2);
  assert.deepEqual(params(f), ['k9', 'k10', 'k11', 'k12', 'k13', 'k14', 'k8', null], 'a row of eight encoders is one page, the selector fills it');
  assert.ok(a.seiten <= 8, String(a.seiten));
  const alle = await alleParams(x, 3);
  for (const n of knoepfeVon(werk('lc3', 'takt-stimme'))) assert.ok(alle.params.includes(`k${n}`), `k${n}`);
});

test('a free box: drums-909 pages by its programs, an RB-338 unit has its panel as one page, a graph without preset follows its panel', async (t) => {
  const x = await aufbau(t, { typ: 'frei', spuren: ['bk:drums-909', 'rb338', 'bk:mein-graph'] });
  const eins = await x.lies(1);
  assert.deepEqual(params(eins), ['k33', 'k1', 'k2', 'k3', 'k9', 'k10', 'k32', null]);
  assert.equal(eins.titel, 'KICK');
  assert.equal(namen(eins)[0], 'Kick level');
  const zwei = await x.lies(1, 1, 1);
  assert.deepEqual(params(zwei), ['k34', 'k5', 'k11', 'k4', 'k12', null, null, null]);
  assert.equal(zwei.titel, 'SNARE');

  const rb = await x.lies(2);
  assert.equal(rb.seiten, 1);
  assert.deepEqual(params(rb), ['wellenform', 'cutoff', 'resonanz', 'env_mod', 'decay', 'accent', 'tune', 'lautstaerke']);
  assert.deepEqual(namen(rb), ['Wave', 'Cutoff', 'Resonance', 'Env Mod', 'Decay', 'Accent', 'Tune', 'Volume']);
  assert.equal(rb.knoepfe[0].text, 'Saw');
  assert.equal(rb.knoepfe[0].stufen, 2);
  assert.match(rb.knoepfe[1].text, /Hz$/);
  assert.equal(rb.knoepfe[6].stufen, 25, 'TUNE latches on whole semitones');

  const eigen = await x.lies(3);
  assert.ok(eigen.seiten >= 1 && eigen.seiten <= 8);
  assert.ok(eigen.knoepfe[0]?.param.startsWith('k'), JSON.stringify(eigen));
  assert.ok(eigen.knoepfe[0].name, 'a name from the panel built for the graph');
});

test('a preset the user saved wins over the factory one', () => {
  const nutzer = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'knoepfe-'));
  const p = new ControllerPresets({ nutzer });
  p.speichere({ schema: 1, name: 'rawline-stimme', modell: 'launchkey-mini-mk4', art: 'instrument', graph: 'rawline-stimme', eintraege: [{ regler: 'Knob 1', knopf: 23 }] });
  const bk = path.join(nutzer, 'graphen');
  fs.mkdirSync(path.join(bk, 'panels'), { recursive: true });
  fs.copyFileSync(new URL('demos/rawline-stimme.json', MODULAR), path.join(bk, 'rawline-stimme.json'));
  fs.copyFileSync(new URL('paneele/rawline-stimme.json', MODULAR), path.join(bk, 'panels', 'rawline-stimme.json'));
  const spur = { geraet: { art: 'intern', name: 'bk', graph: 'rawline-stimme', parameter: {} } };
  assert.equal(knopfSeiten(spur, false, p, bk)[0].params[0], 'k23', 'the user\'s first knob is knob 1');
  fs.rmSync(nutzer, { recursive: true, force: true });
});

test('the value and its text are what sounds: kit of the shown pattern, then a live turn; a track beyond the machine is refused', async (t) => {
  const x = await aufbau(t, { typ: 'rawline' });
  await x.zelle(1, 2, { regler: { k9: 0.25, k10: 0.75 } });
  const stumm = await x.lies(1, 1);
  const zwei = await x.lies(1, 2);
  assert.equal(zwei.knoepfe[0].wert, 0.25, 'stopped: the kit of the pattern the controller shows');
  assert.notEqual(stumm.knoepfe[0].wert, 0.25, 'an empty pattern: the device or the start of the graph');
  assert.equal(zwei.knoepfe[0].text, '25 %', 'printed as the RAWLINE housing prints its cutoff');
  await x.live(1, 'k9', 0.9);
  const nachher = await x.lies(1, 2);
  assert.equal(nachher.knoepfe[0].wert, 0.9, 'a live turn (controller, page, agent) shows');
  assert.notEqual(nachher.knoepfe[0].text, zwei.knoepfe[0].text);
  assert.equal((await x.lies(2, 1)).code, 400);
  assert.equal((await x.lies(1, 17)).code, 400);
});

test('a grip is one project write into the kit of the shown pattern: one undo step, still there after a restart', async (t) => {
  const x = await aufbau(t, { typ: 'rawline' });
  await x.zelle(1, 2, { regler: { k10: 0.75 } });
  await x.live(1, 'k9', 0.6);
  const rev = x.projekt().rev;
  const a = await x.speichere({ slot: 2, param: 'k9', wert: 0.6 });
  assert.equal(a.code, 200, JSON.stringify(a));
  assert.equal(a.gespeichert, 'zelle');
  assert.equal(x.projekt().rev, rev + 1, 'exactly one write');
  assert.deepEqual(x.spuren()[0].mzellen[1].regler, { k10: 0.75, k9: 0.6 });
  assert.equal(x.spuren()[0].mzellen[1].noten.length, 1, 'the notes stay');
  x.neustart();
  assert.equal((await x.lies(1, 2)).knoepfe[0].wert, 0.6, 'a new page server has no live values: the project holds it');
  assert.equal((await x.s.umkehr('undo', { rev: x.projekt().rev }, 'andreas')).code, 200);
  assert.equal(x.spuren()[0].mzellen[1].regler.k9, undefined, 'one undo takes the grip back');
  assert.equal(x.spuren()[0].mzellen[1].regler.k10, 0.75, 'and only the grip');
});

test('a grip on an empty pattern goes to the device, no pattern is made up; the same value again writes nothing', async (t) => {
  const x = await aufbau(t, { typ: 'frei', spuren: ['bk:drums-909', 'rb338'] });
  const a = await x.speichere({ slot: 3, param: 'k33', wert: 0.4 });
  assert.equal(a.gespeichert, 'geraet', JSON.stringify(a));
  assert.equal(x.spuren()[0].geraet.parameter.k33, 0.4);
  assert.equal(x.spuren()[0].mzellen?.[2] ?? null, null);
  const rev = x.projekt().rev;
  const b = await x.speichere({ slot: 3, param: 'k33', wert: 0.4 });
  assert.equal(b.gespeichert, null);
  assert.equal(x.projekt().rev, rev);
  const c = await x.speichere({ spur: 2, param: 'cutoff', wert: 0.3 });
  assert.equal(c.gespeichert, 'geraet', JSON.stringify(c));
  assert.equal(x.spuren()[1].geraet.parameter.cutoff, 0.3);
  assert.equal((await x.lies(2, 1)).knoepfe[1].wert, 0.3);
});

test('a knob a lane or a pattern envelope drives is not stored; a wrong name or value is refused', async (t) => {
  const x = await aufbau(t, { typ: 'takt16' });
  await x.zelle(1, 1, { huellkurven: [{ ziel: 'geraet.k3', punkte: [{ beat: 0, wert: 0.2 }, { beat: 2, wert: 0.8 }] }] });
  const rev = x.projekt().rev;
  const a = await x.speichere({ param: 'k3', wert: 0.6 });
  assert.equal(a.gespeichert, null, JSON.stringify(a));
  assert.equal(x.projekt().rev, rev);
  assert.equal((await x.speichere({ param: 'cutoff', wert: 0.6 })).code, 400);
  assert.equal((await x.speichere({ param: 'k3', wert: 2 })).code, 400);
});

test('no core address is added: a stored grip sends the core nothing the housing knob would not', async (t) => {
  const x = await aufbau(t, { typ: 'rawline' });
  await x.zelle(1, 1, {});
  x.gesendet.length = 0;
  await x.speichere({ param: 'k9', wert: 0.6 });
  assert.deepEqual(x.gesendet.map((g) => g.adresse), []);
});

test('scale marks are not stages: a marked continuous knob turns freely and prints its value with the unit', async (t) => {
  const x = await aufbau(t, { typ: 'frei', spuren: ['bk:drums-909', 'bk:synth-neuro'] });
  const bei = async (spur, param, wert) => { await x.live(spur, param, wert); return x.knopf(spur, param); };
  assert.equal((await x.knopf(1, 'k33')).stufen, undefined, 'Kick level has the marks -12 / 0 / +12, not three stages');
  assert.equal((await bei(1, 'k33', 0.25)).text, '-6.0 dB');
  assert.equal((await bei(1, 'k33', 0.5)).text, '0.0 dB', 'the unit is there: a zero does not read as silent');
  assert.equal((await x.knopf(1, 'k8')).stufen, undefined, 'DJ filter is not an LP / off / HP switch');
  assert.equal((await bei(1, 'k8', 0.5)).text, 'off', 'a word mark names its own place');
  assert.equal((await bei(1, 'k8', 0.25)).text, 'LP 50 %');
  assert.equal((await bei(1, 'k8', 0.75)).text, 'HP 50 %');
  assert.equal((await x.knopf(2, 'k25')).stufen, undefined, 'Attack runs from 0.5 ms to 5 s');
  assert.equal((await bei(2, 'k25', 0.5)).text, '2.00 ms');
  assert.equal((await x.knopf(2, 'k26')).stufen, undefined);
});

test('over every panel of the library only options, switches and steps make stages', () => {
  const ordner = new URL('paneele/', MODULAR);
  let marken = 0;
  for (const datei of fs.readdirSync(ordner).filter((n) => n.endsWith('.json'))) {
    for (const s of JSON.parse(fs.readFileSync(new URL(datei, ordner), 'utf8')).sections ?? []) {
      for (const c of s.controls ?? []) {
        if (!['knob', 'fader'].includes(c.type) || !c.scale?.labels?.length || c.steps) continue;
        marken++;
        assert.equal(modul.stufenVon(c), 0, `${datei} ${c.label}`);
      }
    }
  }
  assert.ok(marken > 50, String(marken));
});

test('a stepped knob without names says which stage of how many', async (t) => {
  const x = await aufbau(t, { typ: 'takt16' });
  await x.live(1, 'k5', 0);
  const k = await x.knopf(1, 'k5');
  assert.equal(k.stufen, 16);
  assert.equal(k.text, '1 of 16');
});

test('a page that mixes boxes does not carry the title of its first one alone', async (t) => {
  const x = await aufbau(t, { typ: 'rawline' });
  const erste = await x.lies();
  const boxen = new Map();
  for (const s of JSON.parse(fs.readFileSync(new URL('paneele/rawline-stimme.json', MODULAR), 'utf8')).sections) {
    for (const c of s.controls) if (c.bind?.param) boxen.set(c.bind.param, s.title);
  }
  let gemischt = 0;
  for (let s = 1; s < erste.seiten; s++) {
    const a = await x.lies(1, 1, s);
    const drin = [...new Set(params(a).filter(Boolean).map((p) => boxen.get(p)))];
    if (drin.length > 1) gemischt++;
    assert.equal(a.titel, drin.length > 1 ? `${drin[0]} +${drin.length - 1}` : drin[0], `page ${s + 1}: ${drin.join(', ')}`);
  }
  assert.ok(gemischt > 0, 'RAWLINE packs its pages densely');
});

test('a queued pattern does not show before it sounds: the map takes its kit when the core starts it', async (t) => {
  const x = await aufbau(t, { typ: 'rawline' });
  await x.zelle(1, 1, { regler: { k9: 0.2 } });
  await x.zelle(1, 2, { regler: { k9: 0.8 } });
  x.uhr(4.5);
  x.meldet(1, { zelle: 1 });
  const a = await x.roh().start({ platz: 1, muster: 2 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const ab = a.j.ab_beat;
  x.meldet(1, { zelle: 1, wartend: 2, wartend_ab: ab });
  assert.equal((await x.lies(1, 1)).knoepfe[0].wert, 0.2, 'what sounds');
  assert.equal((await x.lies(1, 2)).knoepfe[0].wert, 0.2, 'also when the waiting pattern is asked for');
  assert.notEqual(x.laeuftStand().werte.k9, 0.8, 'and the page shows the same');
  x.meldet(1, { zelle: 2, ab_beat: ab });
  assert.equal((await x.lies(1, 2)).knoepfe[0].wert, 0.8);
  assert.equal(x.laeuftStand().werte.k9, 0.8);
});

test('the values sent for a waiting start follow its kit; a newer launch or a take back drops both', async (t) => {
  const x = await aufbau(t, { typ: 'rawline' });
  await x.zelle(1, 1, { regler: { k9: 0.2 } });
  await x.zelle(1, 2, { regler: { k9: 0.8, k10: 0.8 } });
  await x.zelle(1, 3, { regler: { k9: 0.9 } });
  x.uhr(4.5);
  x.meldet(1, { zelle: 1 });
  const k9 = async () => (await x.knopf(1, 'k9')).wert;
  const zwei = (await x.roh().start({ platz: 1, muster: 2 }, 'andreas')).j.ab_beat;
  await x.roh().live({ platz: 1, spur: 1, param: 'k9', wert: 0.6 }, 'andreas', true, zwei);
  assert.equal(await k9(), 0.2, 'the value of a waiting start does not sound yet');
  x.meldet(1, { zelle: 2, ab_beat: zwei });
  assert.equal(await k9(), 0.6, 'the start value over the kit, as the core sets them');
  assert.equal(x.laeuftStand().werte.k10, 0.8);

  x.uhr(8.5);
  const eins = (await x.roh().start({ platz: 1, muster: 1 }, 'andreas')).j.ab_beat;
  const drei = (await x.roh().start({ platz: 1, muster: 3 }, 'andreas')).j.ab_beat;
  assert.equal(drei, eins);
  x.meldet(1, { zelle: 3, ab_beat: drei });
  assert.equal(await k9(), 0.9, 'the newer launch replaced the older one');

  x.uhr(12.5);
  const wieder = (await x.roh().start({ platz: 1, muster: 2 }, 'andreas')).j.ab_beat;
  await x.live(1, 'k9', 0.33);
  assert.deepEqual(await x.roh().launches.verwerfe(1, [{ einheit: 1, werte: { k9: 0.9 } }], wieder, 'andreas'), [1]);
  assert.equal(await k9(), 0.33, 'a turn made while it waited stays');
  x.meldet(1, { zelle: 3, ab_beat: drei });
  assert.equal(await k9(), 0.33);
});

test('a grip whose machine was replaced meanwhile is refused, live and stored', async (t) => {
  const x = await aufbau(t, { typ: 'takt16' });
  const alt = (await x.lies(1)).track_key;
  assert.equal(typeof alt, 'string');
  const gleich = await x.sendeHttp('/maschine/live', { platz: 1, spur: 1, param: 'k9', wert: 0.3, track_key: alt });
  assert.equal(gleich.code, 200, JSON.stringify(gleich));
  const neu = await x.roh().neu({ platz: 1, typ: 'frei', spuren: ['bk:drums-909'], ersetzen: true }, 'andreas');
  assert.equal(neu.code, 200, JSON.stringify(neu.j));
  assert.notEqual((await x.lies(1)).track_key, alt);
  const rev = x.projekt().rev;
  x.gesendet.length = 0;
  const live = await x.sendeHttp('/maschine/live', { platz: 1, spur: 1, param: 'k9', wert: 0.21, track_key: alt });
  assert.equal(live.code, 409, JSON.stringify(live));
  assert.equal(live.fehler, 'track_replaced');
  const gespeichert = await x.speichere({ param: 'k9', wert: 0.21, track_key: alt });
  assert.equal(gespeichert.code, 409, JSON.stringify(gespeichert));
  assert.equal(x.projekt().rev, rev);
  assert.deepEqual(x.gesendet, [], 'nothing reaches the core');
  assert.equal((await x.sendeHttp('/maschine/live', { platz: 1, spur: 1, param: 'k9', wert: 0.21 })).code, 200, 'without a key a live write is as before');
});

test('the graph of a track changed under a grip: the same track, another knob behind the name, refused', async (t) => {
  const x = await aufbau(t, { typ: 'frei', spuren: ['bk:takt-stimme'] });
  const alt = (await x.lies(1)).track_key, s = x.spuren()[0];
  await x.aendern([{ befehl: 'spur_aendern', spur_id: s.id, geraet: { art: 'intern', name: 'bk', graph: 'drums-909', parameter: {} } }], 'other graph');
  const a = await x.speichere({ param: 'k9', wert: 0.21, track_key: alt });
  assert.equal(a.code, 409, JSON.stringify(a));
});

test('a grip another hand overtook is not stored: what was set last stays', async (t) => {
  const x = await aufbau(t, { typ: 'rawline' });
  await x.zelle(1, 1, {});
  await x.live(1, 'k9', 0.84);
  await x.live(1, 'k9', 0.2);   // the agent or the page, right after the last detent
  const rev = x.projekt().rev;
  const a = await x.speichere({ param: 'k9', wert: 0.84 });
  assert.equal(a.code, 200, JSON.stringify(a));
  assert.equal(a.gespeichert, null);
  assert.equal(x.projekt().rev, rev);
  assert.equal((await x.knopf(1, 'k9')).wert, 0.2);
});

test('a grip made just before the next pattern started is still stored into the pattern it was made on', async (t) => {
  const x = await aufbau(t, { typ: 'rawline' });
  await x.zelle(1, 1, { regler: { k9: 0.2 } });
  await x.zelle(1, 2, { regler: { k9: 0.8 } });
  x.uhr(4.5);
  x.meldet(1, { zelle: 1 });
  await x.live(1, 'k9', 0.3);
  const ab = (await x.roh().start({ platz: 1, muster: 2 }, 'andreas')).j.ab_beat;
  x.meldet(1, { zelle: 2, ab_beat: ab });
  const a = await x.speichere({ slot: 1, param: 'k9', wert: 0.3 });
  assert.equal(a.gespeichert, 'zelle', JSON.stringify(a));
  assert.equal(x.spuren()[0].mzellen[0].regler.k9, 0.3);
});
