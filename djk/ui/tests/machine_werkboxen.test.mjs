// RAWLINE task 27b: the factory boxes. POST /maschine/werkboxen {typ: 'rawline'} writes one workbench module per factory preset (sound and patterns together),
// idempotent by slug, never over a module that is there.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';

const WERK = new URL('../presets/factory/modular/', import.meta.url);
const STEMS = fs.readdirSync(WERK).filter((f) => /^rawline-stimme-.+\.preset\.json$/.test(f)).map((f) => f.replace('.preset.json', '')).sort();
const preset = (stem) => JSON.parse(fs.readFileSync(new URL(`${stem}.preset.json`, WERK), 'utf8'));
const MUSTER = fs.readFileSync(new URL('rawline-stimme-muster.txt', WERK), 'utf8');
const zahlMuster = (stem) => {
  const teil = MUSTER.split(/^;; box /m).find((x) => x.startsWith(stem + '\n')) ?? '';
  return (teil.match(/^muster \d+/gm) ?? []).length;
};

async function aufbau(t) {
  const z = await liveAufbau(t);
  const bk = path.join(z.tmp, 'baukasten');
  fs.mkdirSync(bk);
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/rawline-stimme.json', import.meta.url), path.join(bk, 'rawline-stimme.json'));
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fx-delay-sync.json', import.meta.url), path.join(bk, 'fx-delay-sync.json'));
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = bk;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; });
  const kern = { gesendet: [], id: 1000 };
  const ctx = { ...z.ctx,
    sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung() { return { status: 1, grund: '' }; },
    kiGestoppt: () => false, quelle: () => 'andreas' };
  ctx.verteile = () => {};
  const roh = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false });
  const werk = (d) => { try { return roh.werkboxen(d, 'andreas'); } catch (e) { return alsAntwort(e, ctx); } };
  const modul = async (d) => { try { return await roh.modul(d, 'andreas'); } catch (e) { return alsAntwort(e, ctx); } };
  return { ...z, bereich: roh, werk, modul, ctx };
}

test('eight factory presets exist (the boxes follow them)', () => { assert.equal(STEMS.length, 8); });

test('werkboxen rawline writes one module per preset; boxen lists them as rawline; the route is registered', async (t) => {
  const z = await aufbau(t);
  const a = z.werk({ typ: 'rawline' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.angelegt.length, 8);
  assert.deepEqual(a.j.vorhanden, []);
  const b = z.bereich.boxen().j.boxen;
  assert.equal(b.length, 8);
  assert.ok(b.every((x) => x.typ === 'rawline' && x.einheiten === 1));
  assert.deepEqual(b.map((x) => x.name).sort(), STEMS.map((s) => `RAWLINE ${preset(s).name}`).sort());
  assert.ok(a.j.angelegt.every((x) => typeof x.slug === 'string' && typeof x.name === 'string'));
  const r = z.bereich.routen().find((x) => x.methode === 'POST' && x.pfad === '/maschine/werkboxen');
  assert.ok(r, 'route');
});

test('a second call writes nothing and names all eight as vorhanden', async (t) => {
  const z = await aufbau(t);
  const a = z.werk({ typ: 'rawline' });
  const vor = z.zugang.projektListe().map((e) => [e.slug, e.geaendert].join());
  const b = z.werk({ typ: 'rawline' });
  assert.equal(b.code, 200, JSON.stringify(b.j));
  assert.deepEqual(b.j.angelegt, []);
  assert.deepEqual(b.j.vorhanden.map((x) => x.slug).sort(), a.j.angelegt.map((x) => x.slug).sort());
  assert.deepEqual(z.zugang.projektListe().map((e) => [e.slug, e.geaendert].join()), vor);
});

test('a module the user changed stays unchanged; only the missing ones are made', async (t) => {
  const z = await aufbau(t);
  const a = z.werk({ typ: 'rawline' });
  const { slug } = a.j.angelegt[0];
  const p = z.zugang.liesProjekt(slug);
  p.tempo_bpm = 99;
  z.zugang.speichereProjekt(slug, p);
  const vorher = fs.readFileSync(path.join(z.zugang.projektOrdner(slug), 'project.json'), 'utf8');
  // the user removed another one: only that one comes back
  const weg = a.j.angelegt[1].slug;
  fs.rmSync(z.zugang.projektOrdner(weg), { recursive: true, force: true });
  const b = z.werk({ typ: 'rawline' });
  assert.deepEqual(b.j.angelegt.map((x) => x.slug), [weg]);
  assert.equal(b.j.vorhanden.length, 7);
  assert.equal(fs.readFileSync(path.join(z.zugang.projektOrdner(slug), 'project.json'), 'utf8'), vorher);
  assert.equal(z.zugang.liesProjekt(slug).tempo_bpm, 99);
});

test('every box holds the preset values (k9, k10, k23) and the cells of its patterns', async (t) => {
  const z = await aufbau(t);
  const a = z.werk({ typ: 'rawline' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  for (const stem of STEMS) {
    const pr = preset(stem);
    const e = a.j.angelegt.find((x) => x.name === `RAWLINE ${pr.name}`);
    assert.ok(e, stem);
    const p = z.zugang.liesProjekt(e.slug);
    assert.ok(p.werkbank);
    const s = p.spuren.find((x) => x.mzellen);
    assert.equal(s.geraet.graph, 'rawline-stimme');
    for (const k of [9, 10, 23]) assert.equal(s.geraet.parameter[`k${k}`], pr.werte[`knob${k}`], `${stem} k${k}`);
    const gefuellt = s.mzellen.filter((c) => c && c.noten.length > 0).length;
    assert.ok(zahlMuster(stem) >= 2);
    assert.equal(gefuellt, zahlMuster(stem), `${stem} cells`);
    assert.ok(s.mzellen.slice(0, gefuellt).every((c) => c && c.noten.length > 0), `${stem}: cells 1..n`);
  }
});

test('loading a box onto a place works and the place holds the machine with the cells', async (t) => {
  const z = await aufbau(t);
  const a = z.werk({ typ: 'rawline' });
  const e = a.j.angelegt.find((x) => x.name === 'RAWLINE acid mid');
  assert.ok(e);
  const m = await z.modul({ slug: e.slug, platz: 1 });
  assert.equal(m.code, 200, JSON.stringify(m.j));
  assert.equal(m.j.bericht.zellen, zahlMuster('rawline-stimme-acid-mid'));
  const st = z.bereich.stand().j[1];
  assert.equal(st.typ, 'rawline');
  assert.equal(st.spuren[0].zellen.filter(Boolean).length, zahlMuster('rawline-stimme-acid-mid'));
});

test('bad input is refused: no typ, an unknown typ, an unknown field', async (t) => {
  const z = await aufbau(t);
  assert.equal(z.werk({}).j.fehler, 'argument_ungueltig');
  assert.equal(z.werk({ typ: 'lowline' }).j.fehler, 'argument_ungueltig');
  assert.equal(z.werk({ typ: 'rawline', x: 1 }).j.fehler, 'argument_unbekannt');
  assert.equal(z.bereich.boxen().j.boxen.length, 0);
});

// A factory box has its echo in the voice: its DELAY is not used, so it loads even when all 8 returns of the live project are in use.
async function fuelleReturns(z) {
  assert.equal((await z.bereich.neu({ platz: 2, typ: 'rb338' }, 'andreas')).code, 200);   // owns one DELAY return; the group owns the rest
  const g = z.projekt().gruppen.find((x) => x.maschine).id;
  await z.aendern(Array.from({ length: 7 }, (_, i) => ({ befehl: 'return_neu', name: `R${i}`, gruppe_id: g })), 'fill the returns');
  assert.equal(z.projekt().returns.length, 8);
}

test('a factory box carries no DELAY return and no DELAY level', async (t) => {
  const z = await aufbau(t);
  const a = z.werk({ typ: 'rawline' });
  for (const e of a.j.angelegt) {
    const p = z.zugang.liesProjekt(e.slug);
    assert.ok(!(p.returns ?? []).some((r) => /DELAY/.test(r.name)), `${e.name}: no DELAY return`);
  }
});

test('a factory box loads onto a place when all 8 returns are in use, without a new return', async (t) => {
  const z = await aufbau(t);
  const a = z.werk({ typ: 'rawline' });
  await fuelleReturns(z);
  for (const [i, platz] of [1, 3].entries()) {
    const e = a.j.angelegt[i];
    const m = await z.modul({ slug: e.slug, platz });
    assert.equal(m.code, 200, `${e.name}: ${JSON.stringify(m.j)}`);
    assert.equal(z.projekt().returns.length, 8);
    assert.deepEqual(m.j.bericht.abgelehnt ?? [], []);
  }
});

test('a used DELAY without a free return: the box still loads and the DELAY is refused alone (abgelehnt)', async (t) => {
  const z = await aufbau(t);
  const a = z.werk({ typ: 'rawline' });
  assert.equal((await z.bereich.neu({ platz: 2, typ: 'rb338' }, 'andreas')).code, 200);
  const g = z.projekt().gruppen.find((x) => x.maschine).id;
  await z.aendern(Array.from({ length: 6 }, (_, i) => ({ befehl: 'return_neu', name: `R${i}`, gruppe_id: g })), 'fill the returns');
  const e = a.j.angelegt[0];
  const m1 = await z.modul({ slug: e.slug, platz: 1 });
  assert.equal(m1.code, 200, JSON.stringify(m1.j));
  assert.equal(m1.j.bericht.abgelehnt, undefined);
  assert.equal(z.projekt().returns.length, 8, 'the new machine made its own (silent) DELAY return, the 8th');
  // the user turns the echo on: a send into that return, saved as a module
  const k = await z.bereich.kanal({ platz: 1, ziel: 1, delay: -6 }, 'andreas');
  assert.equal(k.code, 200, JSON.stringify(k.j));
  assert.equal((await z.bereich.kanal({ platz: 1, ziel: 'master', delay: -4, delay_fb: 0.6 }, 'andreas')).code, 200);   // the box had the return level off
  const s = await z.bereich.insStudio({ platz: 1, name: 'wet box' }, 'andreas');
  assert.equal(s.code, 200, JSON.stringify(s.j));
  const m = await z.modul({ slug: s.j.slug, platz: 3 });
  assert.equal(m.code, 200, JSON.stringify(m.j));
  assert.deepEqual(m.j.bericht.abgelehnt, ['unit 1 delay', 'master delay']);
  assert.equal(z.projekt().returns.length, 8);
  assert.equal(z.bereich.stand().j[3].typ, 'rawline');
});

// An rb338 box with a silent DELAY (no send) but set levels: the levels arrive when a return is free; without one the idle DELAY is left out silently.
async function stummeBox(z) {
  assert.equal((await z.bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas')).code, 200);
  assert.equal((await z.bereich.kanal({ platz: 1, ziel: 'master', delay: -10, delay_fb: 0.6 }, 'andreas')).code, 200);
  const s = await z.bereich.insStudio({ platz: 1, name: 'idle echo' }, 'andreas');
  assert.equal(s.code, 200, JSON.stringify(s.j));
  return s.j;
}
const masterDelay = (z, platz) => z.bereich.stand().j[platz].kanal.master;

test('an idle DELAY (no send) of an rb338 box with a free return: level and feedback arrive', async (t) => {
  const z = await aufbau(t);
  const b = await stummeBox(z);
  const m = await z.modul({ slug: b.slug, platz: 3 });
  assert.equal(m.code, 200, JSON.stringify(m.j));
  assert.equal(m.j.bericht.abgelehnt, undefined);
  assert.deepEqual([masterDelay(z, 3).delay, masterDelay(z, 3).delay_fb], [-10, 0.6]);
});

test('the same without a free return: the box loads and the idle DELAY is left out silently', async (t) => {
  const z = await aufbau(t);
  const b = await stummeBox(z);
  const g = z.projekt().gruppen.find((x) => x.maschine).id;
  await z.aendern(Array.from({ length: 8 - z.projekt().returns.length }, (_, i) => ({ befehl: 'return_neu', name: `R${i}`, gruppe_id: g })),
    'fill the returns');
  assert.equal(z.projekt().returns.length, 8);
  const m = await z.modul({ slug: b.slug, platz: 3 });
  assert.equal(m.code, 200, JSON.stringify(m.j));
  assert.equal(m.j.bericht.abgelehnt, undefined);
  assert.equal(z.projekt().returns.length, 8);
  assert.equal(z.bereich.stand().j[3].typ, 'rb338');
});

test('SAVE BOX keeps level and feedback of an idle DELAY, and a send with the return level off', async (t) => {
  const z = await aufbau(t);
  const b = await stummeBox(z);
  const p = z.zugang.liesProjekt(b.slug);
  const r = p.returns.find((x) => /DELAY/.test(x.name));
  assert.equal(r.fader_db, -10);
  assert.equal(r.inserts.find((i) => i.graph === 'fx-delay-sync').werte.k1, 0.6);
  assert.equal((await z.bereich.kanal({ platz: 1, ziel: 1, delay: -6 }, 'andreas')).code, 200);
  assert.equal((await z.bereich.kanal({ platz: 1, ziel: 'master', delay: -200 }, 'andreas')).code, 200);
  const s2 = await z.bereich.insStudio({ platz: 1, name: 'send off' }, 'andreas');
  const p2 = z.zugang.liesProjekt(s2.j.slug);
  const r2 = p2.returns.find((x) => /DELAY/.test(x.name));
  assert.equal(r2.fader_db, -200);
  assert.deepEqual(p2.spuren.find((x) => x.sends?.length).sends.map((x) => x.db), [-6]);
});
