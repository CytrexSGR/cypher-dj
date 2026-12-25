// Controller register: GET /register on the real Router with a temp controller folder (never ~/.config). Broken and foreign files must be listed
// with an error, never a 500.
import { pultContainerPlayer } from '../../contract/pult.ts';
import { pultPlaceIds } from '../../contract/pult.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json } from '../http/transport.ts';
import { registerBereich } from '../areas/controller/register.ts';
import { REGLER } from '../../conductor/src/controls_info.ts';
import { VERHALTEN_PFADE } from '../verhalten/targets.ts';
import { GRAB_PATHS, LIFE_PATHS, LOOP_EDGE_PFADE, PLAN_NOT, SWARM_KNOB_PATHS } from '../areas/learn/targets.ts';
import { SNAP_TARGETS } from '../areas/snap_back/targets.ts';
import { DESK_TARGETS } from '../areas/desk/targets.ts';
import { THROW_PATHS } from '../areas/lernziele/send_throw.ts';

const kern = (geraet, eintraege, leds = []) => JSON.stringify({ version: 1, geraet, quelle_port: 'x', eintraege, ...(leds.length ? { leds } : {}) });
const cc = (kanal, nr, ziel, kurve) => ({ nachricht: { typ: 'cc', kanal, nr }, ziel, art: 'absolut', ...(kurve ? { kurve } : {}) });

async function stapel(t, opt = {}) {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-register-'));
  t.after(() => fs.rmSync(ordner, { recursive: true, force: true }));
  const router = new Router();
  const ctx = { log: () => {}, quelle: () => 'andreas', ...(opt.baukasten ? { baukasten: opt.baukasten } : {}), ...(opt.projekt ? { projekt: opt.projekt } : {}) };
  router.melde(registerBereich(ctx, { ordner: opt.ordner ?? ordner, aktiv: () => 'pult', midiPort: () => 'X:Y', host: () => ({}) }));
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}`, ordner };
}
const hole = async (url, p) => { const r = await fetch(url + p); return { code: r.status, j: await r.json() }; };

// a module sits on a place with a player only
const MODUL_PLAETZE = pultPlaceIds.filter((_, i) => pultContainerPlayer[i] !== null);

const LIFE_KEYS = LIFE_PATHS.filter((p) => !p.endsWith('/amount'));   // LIFE itself is a knob, KEEP and AGAIN are keys

test('register: roles, order, edges, LEDs and the broken fixtures of the folder', async (t) => {
  const { url, ordner } = await stapel(t);
  const w = (n, s) => fs.writeFileSync(path.join(ordner, n), s);
  w('pult.json', kern('pult', [cc(1, 7, 'deck/1/fader', { typ: 'fader_db', min: -200, max: 0 }), { nachricht: { typ: 'note', kanal: 1, nr: 49 }, ziel: 'deck/1/pfl', art: 'taste' }],
    [{ name: 'deck1_loop', nachricht: { typ: 'note', kanal: 1, nr: 57 }, werte: { aus: 0, an: 1 } }]));
  w('lernen.json', kern('lernen', [cc(1, 74, 'erz/5/bk/3')]));
  w('apc20.json', kern('apc20', [cc(1, 48, 'deck/1/filter')]));
  w('bruecke.json', JSON.stringify({ version: 1, geraet: 'bruecke', eintraege: [
    { geraet: 's8', quelle: 'left touch strip', ziel: 'deck/1/scrub', art: 'beruehrung', weg: 'seite' },
    { geraet: 'mk2', quelle: 'encoder_1', ziel: '<kanal>/bk/<seite*8+1>', art: 'relativ', weg: 'seite' }] }));
  w('notes.txt', 'not json');
  w('kaputt.json', '{');
  w('foreign.json', '{"version": 2}');
  w('lernen.json.bak', kern('lernen', [cc(1, 1, 'deck/1/trim')]));
  w('host_ziele.json', '{"version":1,"ziele":{}}');
  w('pult.aufgeloest.json', kern('pult', [cc(5, 7, 'spur/5/fader')]));   // the generated copy of the desk map (pult_map.ts) is no device
  const r = await hole(url, '/register');
  assert.equal(r.code, 200);
  const j = r.j;
  assert.deepEqual(j.geraete.map((g) => [g.id, g.rolle]), [['pult', 'basis'], ['lernen', 'lernen'], ['bruecke', 'bruecke'], ['apc20', 'inaktiv'], ['foreign', 'inaktiv'], ['kaputt', 'inaktiv']]);
  const g = Object.fromEntries(j.geraete.map((x) => [x.id, x]));
  assert.equal(g.kaputt.fehler, 'json');
  assert.equal(g.foreign.fehler, 'form');
  assert.deepEqual([g.kaputt.eintraege, g.foreign.eintraege, g.pult.fehler, g.pult.eintraege, g.pult.leds, g.pult.datei], [0, 0, null, 2, 1, 'pult.json']);
  assert.equal(j.kanten.length, 6);
  const fader = j.kanten.find((k) => k.ziel === 'deck/1/fader');
  assert.deepEqual([fader.einheit, fader.kurve, fader.weg, fader.geraet, fader.art], ['db', 'fader_db', 'kern', 'pult', 'absolut']);
  assert.deepEqual(fader.quelle, { typ: 'cc', kanal: 1, nr: 7 });
  assert.deepEqual([fader.besitzer, j.kanten.find((k) => k.geraet === 'lernen').besitzer, j.kanten.find((k) => k.geraet === 'apc20').besitzer], ['apc20', 'platz:1', null], 'desk file by channel, learn table by place, an unloaded file has no owner');
  assert.equal(j.kanten.find((k) => k.ziel === 'deck/1/pfl').einheit, 'schalter');
  const platz = j.kanten.find((k) => k.ziel === '<kanal>/bk/<seite*8+1>');
  assert.deepEqual([platz.einheit, platz.weg, platz.quelle, platz.kurve], [null, 'seite', { name: 'encoder_1' }, null]);
  assert.equal(j.kanten.find((k) => k.ziel === 'deck/1/scrub').einheit, null);
  assert.equal(j.leds.length, 1);
  assert.deepEqual(j.leds[0], { geraet: 'pult', name: 'deck1_loop', nachricht: { typ: 'note', kanal: 1, nr: 57 } });
  assert.deepEqual([j.aktiv, j.midi_port, j.host, j.ziele_gesamt], ['pult', 'X:Y', {}, REGLER.size]);
});

test('register: an empty folder and a missing folder answer 200 with empty lists', async (t) => {
  const { url } = await stapel(t);
  const leer = await hole(url, '/register');
  assert.equal(leer.code, 200);
  assert.deepEqual([leer.j.geraete, leer.j.kanten, leer.j.leds], [[], [], []]);
  const s2 = await stapel(t, { ordner: path.join(os.tmpdir(), 'djk-register-gibt-es-nicht') });
  const weg = await hole(s2.url, '/register');
  assert.equal(weg.code, 200);
  assert.deepEqual([weg.j.geraete, weg.j.kanten], [[], []]);
});

test('register/ziele: continuous knobs whose path contains q; switches never; limit is capped', async (t) => {
  const { url } = await stapel(t);
  const r = await hole(url, '/register/ziele?q=deck/1/fil');
  assert.equal(r.code, 200);
  assert.deepEqual(r.j.ziele.map((z) => z.pfad), ['deck/1/filter']);
  assert.equal(r.j.ziele[0].einheit, 'linear');
  assert.deepEqual(Object.keys(r.j.ziele[0]).sort(), ['art', 'einheit', 'max', 'min', 'pfad']);
  assert.equal(r.j.ziele[0].art, 'regler');
  assert.ok(r.j.gesamt >= 1);
  assert.deepEqual((await hole(url, '/register/ziele?q=kill')).j.ziele, []);
  assert.equal((await hole(url, '/register/ziele?q=deck&limit=3')).j.ziele.length, 3);
  assert.equal((await hole(url, '/register/ziele?limit=100000')).j.ziele.length, 200);
  assert.equal((await hole(url, '/register/ziele')).j.ziele.length, 50);
  assert.ok(!(await hole(url, '/register/ziele?limit=500')).j.ziele.some((z) => z.einheit === 'schalter'));
  assert.ok((await hole(url, '/register/ziele?limit=200')).j.ziele.every((z) => z.art === 'regler'), 'without a prefix only continuous targets, as before');
  assert.deepEqual((await hole(url, '/register/ziele?q=play')).j.ziele, [], 'the deck actions are not in the old answer');
});

test('register/ziele prefix: every continuous target of a module without a cap, graph knobs with the knob name of the loaded graph', async (t) => {
  const bk = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-register-bk-'));
  t.after(() => fs.rmSync(bk, { recursive: true, force: true }));
  fs.writeFileSync(path.join(bk, 'testfx.json'), JSON.stringify({ knoten: [{ art: 'eingang' }], regler_namen: { 4: 'Sub 1' } }));
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = bk;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; });
  const { url } = await stapel(t, { baukasten: { geladen: () => ({ 'fx/3': 'testfx' }) } });
  const d1 = (await hole(url, '/register/ziele?prefix=deck/1')).j;
  assert.ok(d1.ziele.length > 50 && d1.ziele.some((z) => z.pfad === 'deck/1/bk/64'), 'more than the default limit of 50');
  assert.ok(d1.ziele.every((z) => z.pfad.startsWith('deck/1/')));
  assert.ok(d1.ziele.filter((z) => z.art === 'regler').every((z) => z.einheit !== 'schalter' && z.einheit !== 'aktion'));
  assert.equal(d1.gesamt, d1.ziele.length);
  assert.deepEqual((await hole(url, '/register/ziele?prefix=xfader')).j.ziele.map((z) => z.pfad), ['xfader'], 'a single control is its own prefix');
  assert.ok(!(await hole(url, '/register/ziele?prefix=deck/1')).j.ziele.some((z) => z.pfad.startsWith('deck/10')), 'the prefix ends at a path segment');
  const alle = (await hole(url, '/register/ziele?prefix=')).j;
  assert.ok(alle.ziele.length > 200 && alle.ziele.length === alle.gesamt, 'an empty prefix is everything, no cap of 200');
  const fx = (await hole(url, '/register/ziele?prefix=fx/3')).j.ziele;
  assert.equal(fx.find((z) => z.pfad === 'fx/3/bk/4').name, 'Sub 1');
  assert.equal(fx.find((z) => z.pfad === 'fx/3/bk/5').name, undefined, 'no name: no field');
  assert.equal(d1.ziele.find((z) => z.pfad === 'deck/1/filter').name, undefined);
});


test('register/ziele prefix=aufnahme lists the six live recorder actions as actions with their names; the plain list leaves them out', async (t) => {
  const { url } = await stapel(t);
  const r = (await hole(url, '/register/ziele?prefix=aufnahme')).j;
  assert.deepEqual(r.ziele.map((z) => z.pfad).sort(), ['aufnahme/klick', 'aufnahme/quant_weiter', 'aufnahme/rec', 'aufnahme/rec_alle', 'aufnahme/start_weiter', 'aufnahme/undo']);
  assert.ok(r.ziele.every((z) => z.art === 'aktion' && z.einheit === 'aktion' && typeof z.name === 'string' && z.name.length > 3));
  assert.equal(r.gesamt, 6);
  assert.deepEqual((await hole(url, '/register/ziele?prefix=aufnahme/rec')).j.ziele.map((z) => z.pfad), ['aufnahme/rec'], 'a single action is its own prefix');
  assert.deepEqual((await hole(url, '/register/ziele?q=aufnahme')).j.ziele, [], 'not a continuous target');
});
test('register: the learnable devices carry their control layout', async (t) => {
  const { url } = await stapel(t);
  const kat = (await hole(url, '/register')).j.katalog;
  const lc3 = kat.find((k) => k.id === 'lc3').regler, lpd8 = kat.find((k) => k.id === 'lpd8').regler;
  assert.deepEqual([lc3.filter((r) => r.art === 'knob').length, lc3.filter((r) => r.art === 'button').length], [16, 8]);
  assert.deepEqual(lc3.filter((r) => r.art === 'knob').map((r) => r.nr), Array.from({ length: 16 }, (_, i) => 13 + i));
  assert.deepEqual(lc3.filter((r) => r.art === 'button').map((r) => [r.nr, r.kanal, r.kanal_daw]), Array.from({ length: 8 }, (_, i) => [37 + i, 1, undefined]));
  assert.deepEqual(lc3.filter((r) => r.art === 'knob').map((r) => [r.kanal, r.kanal_daw]), Array.from({ length: 16 }, () => [1, 16]), 'encoders: channel 1 on the plain port, 16 on the DAW port');
  assert.deepEqual(lpd8.filter((r) => r.art === 'knob').map((r) => [r.typ, r.kanal, r.nr]), Array.from({ length: 8 }, (_, i) => ['cc', 1, 1 + i]));
  assert.ok(lpd8.filter((r) => r.art === 'pad').every((r) => r.typ === 'note'));
  for (const g of [lc3, lpd8]) assert.equal(new Set(g.map((r) => `${r.zeile}/${r.spalte}`)).size, g.length, 'no two controls share a grid cell');
  assert.equal(kat.find((k) => k.id === 's8').regler, undefined, 'a desk device has no layout');
});

test('register/ziele prefix: switches and deck actions come with their art, the deck actions first; a switch is art schalter, play and cue art aktion', async (t) => {
  const { url } = await stapel(t);
  const d1 = (await hole(url, '/register/ziele?prefix=deck/1')).j.ziele;
  const art = (pfad) => d1.find((z) => z.pfad === pfad)?.art;
  assert.deepEqual(['deck/1/fader', 'deck/1/filter', 'deck/1/bk/3', 'deck/1/kill/tief', 'deck/1/pfl', 'deck/1/komp/an', 'deck/1/play', 'deck/1/cue'].map(art),
    ['regler', 'regler', 'regler', 'schalter', 'schalter', 'schalter', 'aktion', 'aktion']);
  assert.deepEqual(d1.slice(0, 2).map((z) => [z.pfad, z.art, z.einheit]), [['deck/1/play', 'aktion', 'aktion'], ['deck/1/cue', 'aktion', 'aktion']], 'actions first');
  assert.ok(d1.every((z) => ['regler', 'schalter', 'aktion'].includes(z.art)));
  assert.equal(art('deck/1/hotcue/1'), 'aktion', 'actions the page server runs are offered');
  assert.equal(art('deck/1/hotcue/9'), undefined);
  assert.equal(art('deck/1/nudge'), undefined, 'a loader action nobody runs yet stays out');
  assert.equal(d1.filter((z) => z.art === 'aktion').length, 18);
  assert.deepEqual(d1.slice(0, 18).map((z) => z.pfad), ['play', 'cue', ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `hotcue/${n}`),
    'loop', 'sprung_plus', 'sprung_minus', 'roll/0.25', 'roll/0.5', 'roll/1', 'roll/2', 'slip'].map((x) => `deck/1/${x}`));
  const alle = (await hole(url, '/register/ziele?prefix=')).j;
  assert.equal(alle.ziele.filter((z) => z.art === 'aktion').length, 78 + LOOP_EDGE_PFADE.length + DESK_TARGETS.length - 1 + LIFE_KEYS.length + THROW_PATHS.length + GRAB_PATHS.length + SNAP_TARGETS.length + [PLAN_NOT].length,
    'every dub desk target but the morph fader is a held key, and KEEP, AGAIN, the held send throws, GRAB, SNAP BACK and the NOT of the plan are keys');
  assert.equal(alle.ziele.filter((z) => z.art === 'aktion').map((z) => z.pfad).slice(0, 3).join(), 'deck/1/play,deck/1/cue,deck/1/hotcue/1');
  assert.equal(alle.gesamt, REGLER.size + 72 + 2 * MODUL_PLAETZE.length + LOOP_EDGE_PFADE.length + 6 + VERHALTEN_PFADE.length + DESK_TARGETS.length + LIFE_PATHS.length + THROW_PATHS.length + GRAB_PATHS.length + SNAP_TARGETS.length + SWARM_KNOB_PATHS.length + [PLAN_NOT].length,
    'every control of the table plus the 18 deck actions of four decks plus the two blend targets and loop IN / OUT per place plus the 6 live recorder actions plus the behaviour targets, the dub desk, LIFE, the held send throws, GRAB, SNAP BACK, the two knobs of the swarm and the NOT of the plan');
  assert.deepEqual((await hole(url, '/register/ziele?prefix=master')).j.ziele.filter((z) => z.art === 'schalter').map((z) => z.pfad), ['master/pfl', 'master/on'],
    'on: the switch of the first slot of the effect chain');
  assert.deepEqual((await hole(url, '/register/ziele?prefix=deck/2/pfl')).j.ziele.map((z) => [z.pfad, z.art]), [['deck/2/pfl', 'schalter']], 'a single switch is its own prefix');
  assert.deepEqual((await hole(url, '/register/ziele?prefix=deck/2&q=cue')).j.ziele.map((z) => z.pfad), ['deck/2/cue', ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `deck/2/hotcue/${n}`)], 'q still filters inside a prefix');
});

test('register/ziele prefix=modul lists the blend targets of Drums and Bass for every place that holds a module, found by q too', async (t) => {
  const { url } = await stapel(t);
  const roh = (await hole(url, '/register/ziele?prefix=modul')).j;
  assert.equal(roh.gesamt, 2 * MODUL_PLAETZE.length + LOOP_EDGE_PFADE.length + VERHALTEN_PFADE.length + DESK_TARGETS.length + LIFE_PATHS.length + THROW_PATHS.length + GRAB_PATHS.length + SNAP_TARGETS.length + SWARM_KNOB_PATHS.length + [PLAN_NOT].length,
    'the blend targets, loop IN / OUT, the behaviour layer under modul/strudel (verhalten_learn.test.mjs), the dub desk, LIFE, the held send throws, GRAB, SNAP BACK, the swarm and the NOT of the plan');
  const z = { ziele: roh.ziele.filter((x) => x.einheit === 'blend') };
  assert.deepEqual(z.ziele.map((x) => x.pfad), MODUL_PLAETZE.flatMap((p) => ['drums', 'bass'].map((s) => `modul/${p}/blend/${s}`)));
  assert.deepEqual(z.ziele[0], { pfad: 'modul/A/blend/drums', einheit: 'blend', min: 0, max: 1, art: 'regler', name: 'Blend Drums, module A' });
  assert.equal(z.ziele[7].name, 'Blend Bass, module D');
  assert.equal(z.ziele.at(-1).name, `Blend Bass, module ${MODUL_PLAETZE.at(-1)}`);
  const q = (await hole(url, '/register/ziele?q=blend')).j.ziele.filter((x) => x.pfad.startsWith('modul/'));
  assert.equal(q.length, 2 * MODUL_PLAETZE.length, 'the continuous list without a prefix carries them');
  assert.deepEqual((await hole(url, '/register/ziele?prefix=modul/B')).j.ziele.map((x) => x.pfad).sort(), ['modul/B/blend/bass', 'modul/B/blend/drums', ...LIFE_PATHS.filter((p) => p.startsWith('modul/B/')).sort(), 'modul/B/loop_in', 'modul/B/loop_out']);
});

test('register/ziele: a rack macro row carries "<macro name> (<strip>)" from the project', async (t) => {
  const rack = { slot: 2, namen: ['Cutoff', '', '', ''], makros: [{ ziel: [] }, { ziel: [] }, { ziel: [] }, { ziel: [] }], werte: [0.25, 0, 0, 0] };
  const projekt = { spuren: [{ id: 's1', name: 'Lead', nr: 1, rack }], gruppen: [], returns: [] };
  const { url } = await stapel(t, { projekt: () => projekt });
  const r = await hole(url, '/register/ziele?q=rack/2/m');
  const n = Object.fromEntries(r.j.ziele.map((z) => [z.pfad, z.name]));
  assert.equal(n['rack/2/m1'], 'Cutoff (Lead)');
  assert.equal(n['rack/2/m2'], 'Macro 2 (Lead)');
  const o = await hole(url, '/register/ziele?q=rack/3/m1');
  assert.equal(o.j.ziele[0].name, undefined, 'no strip on slot 3');
});

test('register/ziele: an insert stage row carries "<parameter> (<strip>)" from the project', async (t) => {
  const projekt = { spuren: [{ id: 's1', name: 'Lead', nr: 1, inserts: [{ id: 'i1', art: 'komp', slot: 3, an: true, werte: {} }] }], gruppen: [], returns: [] };
  const { url } = await stapel(t, { projekt: () => projekt });
  const r = await hole(url, '/register/ziele?q=ins/komp/3/schw');
  assert.equal(r.j.ziele.find((z) => z.pfad === 'ins/komp/3/schwelle')?.name, 'Threshold (Lead)');
  const o = await hole(url, '/register/ziele?q=ins/komp/4/schw');
  assert.equal(o.j.ziele[0].name, undefined, 'no stage on slot 4');
});
