// Riser-Sampler learn targets (plan task 7): `modul/<A-D>/riser/pad/<1-16>` plays a pad, `modul/<A-D>/riser/<key>` sets one of the seven settings.
// The forwarder is driven with a fake riser area (what is called, with which body); the last test runs the real area on a live container.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { LernzielWeiterleitung } from '../areas/lernziele/weiterleitung.ts';
import { riserLernziel, riserName, riserWert } from '../areas/lernziele/riser.ts';
import { zielArt, eintragsArt } from '../areas/learn/targets.ts';
import { liveAufbau } from './support/live_module.mjs';
import { loopdeckBereich } from '../areas/live/loopdeck.ts';
import { riserBereich } from '../areas/riser/area.ts';

const ziel = (z, wert = 1) => ['/e/seitenziel', { ziel: z, wert, quelle: 1, sample: 0, beat: 0 }];
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

// the deck on place A is deck 1; every other place has none. `antwort` scripts the answer of a route.
function aufbau({ decks = { A: 1 }, antwort } = {}) {
  const aufrufe = [], log = [];
  const rufe = (name) => async (d, q) => { aufrufe.push([name, d, q]); return antwort ? antwort(name, d) : { code: 200, j: { ok: true } }; };
  const zugang = { deckAmPlatz: (slot) => decks[slot] ?? null, spielen: rufe('spielen'), einstellen: rufe('einstellen') };
  const w = new LernzielWeiterleitung({ deck: () => undefined, log: (z) => log.push(z), riser: () => zugang, riserRuheMs: 40 });
  return { w, aufrufe, log };
}

test('the target form: a place A..D and a pad 1..16, or one of the seven keys; nothing else', () => {
  assert.deepEqual(riserLernziel('modul/A/riser/pad/3'), { slot: 'A', pad: 3, schluessel: null });
  assert.deepEqual(riserLernziel('modul/D/riser/menge'), { slot: 'D', pad: null, schluessel: 'menge' });
  for (const k of ['menge', 'art', 'charakter', 'bewegung', 'raster', 'gefuehl', 'mix']) assert.ok(riserLernziel(`modul/B/riser/${k}`), k);
  for (const p of ['modul/A/riser/pad/0', 'modul/A/riser/pad/17', 'modul/E/riser/menge', 'modul/A/riser/tempo', 'modul/A/riser', 'modul/A/blend/drums', 'x']) {
    assert.equal(riserLernziel(p), null, p);
  }
  assert.equal(riserName('modul/A/riser/pad/3'), 'Riser pad 3, module A');
  assert.equal(riserName('modul/C/riser/menge'), 'Riser Amount, module C');
  assert.equal(riserName('modul/A/blend/drums'), null);
});

test('the learn flow takes them: a pad is an action (a press), a setting a continuous target (a CC)', () => {
  assert.equal(zielArt('modul/A/riser/pad/16'), 'aktion');
  assert.equal(zielArt('modul/B/riser/mix'), 'regler');
  assert.equal(zielArt('modul/A/riser/pad/17'), null);
  assert.equal(zielArt('modul/A/riser/wind'), null);
  assert.equal(eintragsArt('aktion', 'note'), 'taste');
  assert.equal(eintragsArt('regler', 'cc'), 'absolut');
});

test('a CC value becomes the value of the setting: continuous cc/127, stepped round(cc/127 * (steps - 1)), the switch from 64', () => {
  assert.equal(riserWert('menge', 0), 0);
  assert.equal(riserWert('menge', 127), 1);
  assert.ok(Math.abs(riserWert('mix', 64) - 64 / 127) < 1e-12);
  assert.deepEqual([0, 63, 64, 127].map((v) => riserWert('art', v)), ['verb', 'verb', 'echo', 'echo']);
  assert.deepEqual([0, 63, 64, 127].map((v) => riserWert('charakter', v)), ['voll', 'eng', 'eng', 'breit']);
  assert.deepEqual([0, 127].map((v) => riserWert('raster', v)), ['1/2', '1/64']);
  assert.equal(riserWert('raster', 64), '1/16', 'round(64/127 * 5) = 3 is the fourth value');
  assert.deepEqual([0, 64, 127].map((v) => riserWert('gefuehl', v)), ['gerade', 'punktiert', 'triole']);
  assert.deepEqual([0, 63, 64, 127].map((v) => riserWert('bewegung', v)), [false, false, true, true]);
});

test('a pad press plays that pad of the deck on its place, as Andreas; the release plays nothing', async () => {
  const x = aufbau();
  x.w.ereignis(...ziel('modul/A/riser/pad/3', 1));
  x.w.ereignis(...ziel('modul/A/riser/pad/3', 0));
  await x.w.riserLeer();
  assert.deepEqual(x.aufrufe, [['spielen', { deck: 1, pad: 3 }, 'andreas']]);
  assert.deepEqual(x.w.zaehler(), { ausgefuehrt: 1, abgelehnt: 0, ohne_wirkung: 0 });
});

test('presses run at once and in order: a second press does not wait for the answer of the first', async () => {
  let frei;
  const x = aufbau({ antwort: (name, d) => (d.pad === 1 ? new Promise((r) => { frei = r; }) : { code: 200, j: { ok: true } }) });
  x.w.ereignis(...ziel('modul/A/riser/pad/1'));
  x.w.ereignis(...ziel('modul/A/riser/pad/2'));
  assert.deepEqual(x.aufrufe.map((a) => a[1].pad), [1, 2], 'both calls are made in this turn');
  frei({ code: 200, j: { ok: true } });
  await x.w.riserLeer();
  assert.equal(x.w.zaehler().ausgefuehrt, 2);
});

test('a run of CC values on a setting ends in ONE settings change with the last value', async () => {
  const x = aufbau();
  for (const v of [10, 40, 80, 127]) { x.w.ereignis(...ziel('modul/A/riser/menge', v)); await warte(10); }
  assert.deepEqual(x.aufrufe, [], 'nothing is written while the knob moves');
  await warte(80);
  await x.w.riserLeer();
  assert.deepEqual(x.aufrufe, [['einstellen', { deck: 1, menge: 1 }, 'andreas']]);
  assert.deepEqual(x.w.zaehler(), { ausgefuehrt: 1, abgelehnt: 0, ohne_wirkung: 0 }, 'a gesture counts once');
  x.w.ereignis(...ziel('modul/A/riser/art', 127));
  await warte(80);
  await x.w.riserLeer();
  assert.deepEqual(x.aufrufe[1], ['einstellen', { deck: 1, art: 'echo' }, 'andreas'], 'the next run is a gesture of its own');
});

test('two settings move independently: each ends in its own change', async () => {
  const x = aufbau();
  x.w.ereignis(...ziel('modul/A/riser/menge', 20));
  x.w.ereignis(...ziel('modul/A/riser/mix', 100));
  x.w.ereignis(...ziel('modul/A/riser/menge', 30));
  await warte(90);
  await x.w.riserLeer();
  assert.deepEqual(x.aufrufe.map((a) => Object.keys(a[1]).filter((k) => k !== 'deck')[0]).sort(), ['menge', 'mix']);
  assert.ok(Math.abs(x.aufrufe.find((a) => 'menge' in a[1])[1].menge - 30 / 127) < 1e-12);
});

test('a place without a riser deck, an unknown key and a missing area are targets without effect; the log holds one line per target and minute', async () => {
  const x = aufbau();
  x.w.ereignis(...ziel('modul/B/riser/pad/1'));
  x.w.ereignis(...ziel('modul/B/riser/pad/1'));
  x.w.ereignis(...ziel('modul/B/riser/menge', 50));
  x.w.ereignis(...ziel('modul/A/riser/wind', 50));
  await warte(80);
  await x.w.riserLeer();
  assert.deepEqual(x.aufrufe, []);
  assert.deepEqual(x.w.zaehler(), { ausgefuehrt: 0, abgelehnt: 0, ohne_wirkung: 4 });
  assert.deepEqual(x.log.map((l) => [l.typ, l.ziel]), [['lernziel_ohne_wirkung', 'modul/B/riser/pad/1'], ['lernziel_ohne_wirkung', 'modul/B/riser/menge'],
    ['lernziel_ohne_wirkung', 'modul/A/riser/wind']]);
  const ohne = new LernzielWeiterleitung({ deck: () => undefined, log: () => {} });
  assert.doesNotThrow(() => ohne.ereignis(...ziel('modul/A/riser/pad/1')), 'no riser area: nothing happens');
});

test('a refusal counts once as refused and is logged; a throw is a refusal too and never leaves the hook', async () => {
  const x = aufbau({ antwort: () => ({ code: 409, j: { ok: false, grund: 'keine_uhr', text: 'No core clock yet.' } }) });
  x.w.ereignis(...ziel('modul/A/riser/pad/2'));
  x.w.ereignis(...ziel('modul/A/riser/mix', 5));
  await warte(80);
  await x.w.riserLeer();
  assert.deepEqual(x.w.zaehler(), { ausgefuehrt: 0, abgelehnt: 2, ohne_wirkung: 0 });
  assert.deepEqual(x.log.map((l) => [l.typ, l.code, l.fehler]), [['lernziel_abgelehnt', 409, 'keine_uhr'], ['lernziel_abgelehnt', 409, 'keine_uhr']]);
  const y = aufbau({ antwort: () => { throw new Error('boom'); } });
  assert.doesNotThrow(() => y.w.ereignis(...ziel('modul/A/riser/pad/1')));
  await y.w.riserLeer();
  assert.deepEqual(y.w.zaehler(), { ausgefuehrt: 0, abgelehnt: 1, ohne_wirkung: 0 });
});

test('the blend of a module and the other targets are untouched', async () => {
  const griffe = [];
  const w = new LernzielWeiterleitung({ deck: () => undefined, log: () => {}, blend: () => ({ greife: (...a) => { griffe.push(a); return true; } }),
    riser: () => ({ deckAmPlatz: () => 1, spielen: async () => ({ code: 200, j: {} }), einstellen: async () => ({ code: 200, j: {} }) }) });
  w.ereignis(...ziel('modul/A/blend/drums', 127));
  assert.deepEqual(griffe, [['A', 'drums', 1]]);
});

// ---- the real area -----------------------------------------------------------------------------------------------------------------------------

test('the real area: the place that holds the riser deck is found, a place without one is not, and a learned pad and knob act on the deck', async (t) => {
  const SR = 48000, SHA = 'b'.repeat(64);
  const z = await liveAufbau(t);
  const kern = { gesendet: [], id: 1000 };
  const ctx = { ...z.ctx, sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas', verteile: () => {} };
  let wand = 5000;
  const ld = loopdeckBereich(ctx, z.zugang, { jetzt: () => wand, frames: () => SR });
  const bereich = riserBereich(ctx, z.zugang, { loopdeck: ld, ruheMs: 25 });
  assert.equal(bereich.deckAmPlatz('A'), null, 'no loop deck yet');
  fs.mkdirSync(path.join(z.zugang.arbeitsordner(), 'audio'), { recursive: true });
  const wort = new Float32Array(2 * Math.round(0.4 * SR)).fill(0.1);
  fs.writeFileSync(path.join(z.zugang.arbeitsordner(), 'audio', `${SHA}.f32`), Buffer.from(wort.buffer));
  const a = await bereich.laden({ deck: 1, quelle: { sha: SHA }, scheiben: [{ von: 0, bis: wort.length / 2, name: 'Word' }], einstellung: { art: 'echo' } }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  await bereich.leer();
  const g = z.projekt().gruppen.find((x) => x.loopdeck);
  const platz = z.projekt().plaetze.findIndex((p) => p.gruppe === g.id);
  const slot = ['A', 'B', 'C', 'D'][platz];
  assert.ok(slot, `the deck sits on a place (${JSON.stringify(z.projekt().plaetze)})`);
  assert.equal(bereich.deckAmPlatz(slot), 1);
  assert.equal(bereich.deckAmPlatz(slot === 'D' ? 'C' : 'D'), null, 'another place holds no riser deck');
  assert.equal(bereich.deckAmPlatz('Z'), null);
  const log = [];
  const w = new LernzielWeiterleitung({ deck: () => undefined, log: (l) => log.push(l), riser: () => bereich, riserRuheMs: 30 });
  ld.ereignis('/uhr', { beat: 0, bpm: 120 });
  w.ereignis(...ziel(`modul/${slot}/riser/pad/1`));
  w.ereignis(...ziel(`modul/${slot}/riser/menge`, 127));
  await warte(90);
  await w.riserLeer();
  assert.deepEqual(w.zaehler(), { ausgefuehrt: 2, abgelehnt: 0, ohne_wirkung: 0 }, JSON.stringify(log));
  assert.ok(kern.gesendet.some((x) => x.adresse === '/k/arr/zelle_start'), 'the press started the word');
  await bereich.leer();
  assert.equal((await bereich.stand({ deck: 1 })).j.einstellung.menge, 1);
});
