// Wave 26 V2: the findings on the step map (areas/live/schritte_befunde.ts): low hits together, a voice without a hole, dense layers above the low end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { baueKarte, karteAntwort, LEISE_DB } from '../areas/live/schritte.ts';
import { befundeVon, befundAntwort, befundHinweise, SCHWELLEN } from '../areas/live/schritte_befunde.ts';

const on = (pos, s = null, ton = null) => ({ pos, s, ton });
const takt = (...e) => ({ zyklus: 10, ereignisse: e });
const kit = takt(...[0, 1, 2, 3].map((p) => on(p, 'bd')), ...Array.from({ length: 16 }, (_, i) => on(i / 4, 'hh')));
const bass = takt(...[0.25, 1, 1.75, 2.5, 3.25].map((p) => on(p, null, 31)));
const conga = takt(on(3, null, 36));
const karte = (stroeme, o = {}) => baueKarte({ takt: 11, takte: o.takte ?? 1, proTakt: o.proTakt ?? 4, stroeme });
// the case of the session: bass on 2,5,8,11,14 (g1), conga c2 on 13, kick 1,5,9,13, hh*16
const fall = (extra = {}) => karte([
  { strom: 1, art: 'kit', name: 'strom 1', takte: [kit] },
  { strom: 2, art: 'instrument', name: 'surge-bass', ...(extra.bass ?? {}), takte: [bass] },
  { strom: 9, art: 'instrument', name: 'conga', takte: [conga] }]);

test('the two limits sit in one place and are named in the answer', () => {
  assert.deepEqual(SCHWELLEN, { oben_je_takt: 28, oben_je_schritt: 4 });
  const a = befundAntwort(befundeVon(fall()));
  assert.deepEqual(a.schwellen, { oben_dicht_je_takt: 28, oben_dicht_je_schritt: 4 });
});

test('tief_auf_tief: the bass on the kick at step 5 and the conga on the kick at step 13; the bass at 2, 8, 11, 14 is clean', () => {
  const b = befundeVon(fall());
  assert.deepEqual(b.tief_auf_tief, [
    { schritt: 5, wer: ['strom 1 bd', 'strom 2 g1 49 Hz'] },
    { schritt: 13, wer: ['strom 1 bd', 'strom 9 c2 65 Hz'] }]);
  const h = befundHinweise(b, 3);
  assert.equal(h.length, 3, JSON.stringify(h));
  assert.match(h[0], /^Low hits together on step 5: stream 1 bd and stream 2 g1 49 Hz\./);
  assert.match(h[0], /Move the note off that step or raise it to c3 or above; reach for the EQ only after the steps are clean/);
  assert.match(h[0], /a bass on the kick is deliberate in some styles/);
  assert.match(h[1], /^Low hits together on step 13: stream 1 bd and stream 9 c2 65 Hz\./);
});

test('tief_auf_tief: the same pair on several steps is one hint naming all the steps', () => {
  const k = karte([
    { strom: 1, art: 'kit', name: 'strom 1', takte: [takt(...[0, 1, 2, 3].map((p) => on(p, 'bd')))] },
    { strom: 2, art: 'instrument', name: 'surge-bass', takte: [takt(on(0, null, 31), on(2, null, 31), on(1.5, null, 31))] }]);
  const b = befundeVon(k);
  assert.deepEqual(b.tief_auf_tief.map((e) => e.schritt), [1, 9]);
  const h = befundHinweise(b, 3);
  assert.equal(h.length, 1);
  assert.match(h[0], /^Low hits together on steps 1 and 9: stream 1 bd and stream 2 g1 49 Hz\./);
});

test('tief_auf_tief: a note at c3 or above is not low; a high bass line does not clash with the kick', () => {
  const k = karte([
    { strom: 1, art: 'kit', name: 'strom 1', takte: [takt(on(0, 'bd'))] },
    { strom: 2, art: 'instrument', name: 'surge-bass', takte: [takt(on(0, null, 48))] }]);
  assert.equal(befundeVon(k).tief_auf_tief.length, 0);
});

test('tief_auf_tief: two kick-like kit sounds of one stream are no clash; a kick graph and a low note of another stream are', () => {
  const eins = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [takt(on(0, 'bd'), on(0, 'lt'))] }]);
  assert.equal(befundeVon(eins).tief_auf_tief.length, 0);
  const zwei = karte([
    { strom: 6, art: 'instrument', name: 'kick-808', kick: true, takte: [takt(on(0, null, 72))] },
    { strom: 2, art: 'instrument', name: 'surge-bass', takte: [takt(on(0, null, 31))] }]);
  assert.deepEqual(befundeVon(zwei).tief_auf_tief, [{ schritt: 1, wer: ['strom 6 kick-808', 'strom 2 g1 49 Hz'] }]);
});

test('tief_auf_tief: AUTO held by the human still counts (it sounds), and the entry says so', () => {
  const b = befundeVon(fall({ bass: { auto_aus: true } }));
  assert.equal(b.tief_auf_tief.length, 2);
  assert.deepEqual(b.tief_auf_tief[0].gehalten, ['strom 2: AUTO held by the human']);
  assert.match(befundHinweise(b, 3)[0], /stream 2 is held \(AUTO held by the human\)/);
});

// ---- a closed or barely audible channel clashes with nothing (live session: faders rested at -45 dB or at -14 dB and above) --------------------------
test('tief_auf_tief: a quiet stream (-30 dB or lower) is in no clash, the open one still warns: both on one map', () => {
  assert.equal(LEISE_DB, -30);
  for (const fader_db of [-30, -45, -200]) {
    const b = befundeVon(fall({ bass: { fader_db } }));
    assert.deepEqual(b.tief_auf_tief.map((e) => e.schritt), [13], `${fader_db} dB: the bass is out, the conga on the kick stays`);
    assert.doesNotMatch(befundHinweise(b, 3).join(' '), /stream 2/);
  }
  assert.deepEqual(befundeVon(fall({ bass: { fader_db: -29 } })).tief_auf_tief.map((e) => e.schritt), [5, 13], 'above the line it counts');
});

test('tief_auf_tief: the stream that is asked about (or a candidate) counts even while it is quiet, and the hint says it is held', () => {
  const b = befundeVon(fall({ bass: { fader_db: -45 } }), { strom: 2 });
  assert.deepEqual(b.tief_auf_tief.map((e) => e.schritt), [5], 'it is being prepared to be opened');
  assert.deepEqual(b.tief_auf_tief[0].gehalten, ['strom 2: fader at -45 dB']);
  assert.match(befundHinweise(b, 3)[0], /stream 2 is held \(fader at -45 dB\): it clashes the moment it sounds/);
  assert.equal(befundeVon(fall({ bass: { fader_db: -45, kandidat: true } })).tief_auf_tief.length, 2, 'a candidate counts');
  // another stream asks: the quiet bass is no partner of the kick or the conga
  assert.deepEqual(befundeVon(fall({ bass: { fader_db: -45 } }), { strom: 1 }).tief_auf_tief.map((e) => e.schritt), [13]);
});

test('tief_auf_tief: openOnly (the sections of a track, whose fader moves are known) drops every quiet stream, the asked one too', () => {
  const k = fall({ bass: { fader_db: -45, kandidat: true } });
  assert.deepEqual(befundeVon(k, { strom: 2 }, { openOnly: true }).tief_auf_tief, []);
  assert.deepEqual(befundeVon(k, { strom: 1 }, { openOnly: true }).tief_auf_tief.map((e) => e.schritt), [13]);
});

test('tief_auf_tief: a kit hit written at -30 dB or lower (a ghost kick that only drives the ducker) clashes with nothing', () => {
  const geist = [0, 1, 2, 3].map((p) => ({ ...on(p, 'bd'), leise: true }));
  const k = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [takt(...geist)] }, { strom: 10, art: 'instrument', name: 'kick-synth', kick: true, takte: [takt(on(0, null, 42))] }]);
  assert.deepEqual(befundeVon(k).tief_auf_tief, []);
  assert.deepEqual(k.stimmen.find((v) => v.name === 'bd').takte[0].schritte, [1, 5, 9, 13], 'the hits stay in the map');
  const halb = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [takt({ ...on(0, 'bd'), leise: true }, on(1, 'bd'))] }, { strom: 10, art: 'instrument', name: 'kick-synth', kick: true, takte: [takt(on(0, null, 42), on(1, null, 42))] }]);
  assert.deepEqual(befundeVon(halb).tief_auf_tief.map((e) => e.schritt), [5], 'the loud hit of the same sound still clashes');
});

// ---- a sampler device in slot mode: the note numbers are slot numbers, not pitches ------------------------------------------------------------------
test('a slot device: its note numbers are no pitches (no "eb-1 10 Hz"), and a real clash next to it still warns', () => {
  const slots = takt(on(0, null, 11), on(1, null, 14));
  const k = karte([
    { strom: 1, art: 'kit', name: 'strom 1', takte: [takt(on(0, 'bd'), on(1, 'bd'))] },
    { strom: 2, art: 'instrument', name: 'surge-bass', takte: [takt(on(1, null, 31))] },
    { strom: 6, art: 'instrument', name: 'smp-stab-3090', slots: true, takte: [slots] }]);
  const b = befundeVon(k);
  assert.deepEqual(b.tief_auf_tief, [{ schritt: 5, wer: ['strom 1 bd', 'strom 2 g1 49 Hz'] }]);
  const stab = karteAntwort(k).stroeme.find((s) => s.stimmen.some((v) => v.name === 'smp-stab-3090')).stimmen[0];
  assert.deepEqual([stab.schritte, stab.tief, stab.ton, stab.hz], [[1, 5], false, undefined, undefined]);
});

test('a slot device with a kick, bass or sub sample (by its name) still clashes on the kick, without a pitch', () => {
  for (const name of ['smp-kick-38f7', 'smp-bass-05dd', 'smp-sub-1']) {
    const k = karte([
      { strom: 1, art: 'kit', name: 'strom 1', takte: [takt(on(0, 'bd'))] },
      { strom: 6, art: 'instrument', name, slots: true, ...(name.includes('kick') ? { kick: true } : {}), takte: [takt(on(0, null, 11))] }]);
    assert.deepEqual(befundeVon(k).tief_auf_tief, [{ schritt: 1, wer: ['strom 1 bd', `strom 6 ${name}`] }], name);
  }
  const vox = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [takt(on(0, 'bd'))] }, { strom: 6, art: 'instrument', name: 'smp-subtle-vox', slots: true, takte: [takt(on(0, null, 3))] }]);
  assert.deepEqual(befundeVon(vox).tief_auf_tief, []);
});

test('tief_auf_tief: a stream without an instrument cannot sound, so it clashes with nothing', () => {
  const b = befundeVon(fall({ bass: { ohne_klang: true } }));
  assert.deepEqual(b.tief_auf_tief.map((e) => e.schritt), [13]);
});

test('ohne_loch: a voice that strikes 16 of 16 steps in every bar', () => {
  const b = befundeVon(fall());
  assert.deepEqual(b.ohne_loch, [{ strom: 1, name: 'hh', schritte: 16 }]);
  const h = befundHinweise(b, 3);
  const t = h.find((x) => /^Stream 1 hh strikes all 16 steps/.test(x));
  assert.ok(t, JSON.stringify(h));
  assert.match(t, /Leave one hole per beat \(\[hh hh hh ~\]\*4\)/);
  const luecke = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [takt(...Array.from({ length: 16 }, (_, i) => (i === 3 ? null : on(i / 4, 'hh'))).filter(Boolean))] }]);
  assert.deepEqual(befundeVon(luecke).ohne_loch, []);
});

test('ohne_loch: over several bars it must hold in every bar; a meter of 3 beats counts 12 steps', () => {
  const voll = takt(...Array.from({ length: 16 }, (_, i) => on(i / 4, 'hh')));
  const halb = takt(...Array.from({ length: 8 }, (_, i) => on(i / 2, 'hh')));
  assert.equal(befundeVon(karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [voll, halb] }], { takte: 2 })).ohne_loch.length, 0);
  assert.equal(befundeVon(karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [voll, voll] }], { takte: 2 })).ohne_loch.length, 1);
  const drei = takt(...Array.from({ length: 12 }, (_, i) => on(i / 4, 'hh')));
  assert.deepEqual(befundeVon(karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [drei] }], { proTakt: 3 })).ohne_loch, [{ strom: 1, name: 'hh', schritte: 12 }]);
});

test('oben_dicht: more than 28 hits per bar above the low end, with the count and the voices', () => {
  const hh = takt(...Array.from({ length: 16 }, (_, i) => on(i / 4, 'hh')));
  const oh = takt(...Array.from({ length: 8 }, (_, i) => on(i / 2 + 0.25, 'oh')));
  const mel = takt(...Array.from({ length: 6 }, (_, i) => on(i * 0.5, null, 60 + i)));
  const b = befundeVon(karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [hh] }, { strom: 5, art: 'kit', name: 'x', takte: [oh] }, { strom: 3, art: 'instrument', name: 'surge-melodie', takte: [mel] }]));
  assert.equal(b.oben_dicht.einsaetze_je_takt, 30);
  assert.deepEqual(b.oben_dicht.stimmen, ['strom 1 hh 16', 'strom 5 oh 8', 'strom 3 surge-melodie 6']);
  const h = befundHinweise(b, 3);
  const t = h.find((x) => /^30 hits per bar above the low end/.test(x));
  assert.ok(t, JSON.stringify(h));
  assert.match(t, /limit 28/);
  assert.match(t, /Thin it: one hole per beat in the densest layer \(\[hh hh hh ~\]\*4\), then the thinnest layer down; do not filter\./);
  // exactly 28 is not over the limit
  const k28 = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [hh] }, { strom: 5, art: 'kit', name: 'x', takte: [takt(...Array.from({ length: 12 }, (_, i) => on(i / 3, 'oh')))] }]);
  assert.equal(befundeVon(k28).oben_dicht, undefined);
});

test('oben_dicht: four voices on one step, even when the bar is thin', () => {
  const k = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [takt(on(0, 'hh'), on(0, 'oh'), on(0, 'sd'), on(0, 'cp'), on(2, 'hh'))] }]);
  const b = befundeVon(k);
  assert.deepEqual(b.oben_dicht.dichte_schritte, [1]);
  assert.equal(b.oben_dicht.einsaetze_je_takt, 5);
  assert.match(befundHinweise(b, 3)[0], /^4 voices strike step 1 together: strom 1 hh, strom 1 oh, strom 1 sd, strom 1 cp\./);
  const drei = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [takt(on(0, 'hh'), on(0, 'oh'), on(0, 'sd'))] }]);
  assert.equal(befundeVon(drei).oben_dicht, undefined);
});

test('oben_dicht counts the voices that are not low only: kick and a bass do not count', () => {
  const k = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [kit] }, { strom: 2, art: 'instrument', name: 'surge-bass', takte: [bass] }]);
  const b = befundeVon(k);
  assert.equal(b.oben_dicht, undefined, 'hh 16 only');
});

test('a filter by stream keeps the findings that stream takes part in', () => {
  const b = befundeVon(fall(), { strom: 9 });
  assert.deepEqual(b.tief_auf_tief, [{ schritt: 13, wer: ['strom 1 bd', 'strom 9 c2 65 Hz'] }]);
  assert.deepEqual(b.ohne_loch, []);
  const e = befundeVon(fall(), { strom: 1 });
  assert.equal(e.tief_auf_tief.length, 2);
  assert.equal(e.ohne_loch.length, 1);
  const leer = befundeVon(fall(), { strom: 3 });
  assert.deepEqual([leer.tief_auf_tief, leer.ohne_loch, leer.oben_dicht], [[], [], undefined]);
});

test('hints: the most urgent first, never more than asked for; none without a finding', () => {
  const b = befundeVon(fall());
  assert.equal(befundHinweise(b, 1).length, 1);
  assert.match(befundHinweise(b, 1)[0], /^Low hits together/);
  assert.equal(befundHinweise(b, 0).length, 0);
  assert.deepEqual(befundHinweise(befundeVon(karte([])), 3), []);
});

test('the answer carries a finding only when it says something; no finding, no hinweise', () => {
  const sauber = befundAntwort(befundeVon(karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [takt(on(0, 'bd'), on(2, 'bd'))] }])));
  assert.deepEqual(Object.keys(sauber), ['schwellen']);
  const a = befundAntwort(befundeVon(fall()));
  assert.ok(a.tief_auf_tief && a.ohne_loch && a.hinweise);
  assert.equal(a.oben_dicht, undefined);
  assert.equal(a.hinweise.length, 3);
});

// ---- wave 31 S1: a chord struck once is one hit on one step, in every number the map and its findings give ------------------------------------------
// The session: a four-note chord figure on a Surge stream, 4 hits per bar; the finding said "surge-melodie 16" while the map showed 4 steps.
const akkord = (pos, versatz = 0) => [60, 63, 67, 70].map((t) => on(pos + versatz, null, t));
const figur = (versatz = 0) => takt(...[0, 1, 2, 3].flatMap((p) => akkord(p, versatz)));
const hh16 = takt(...Array.from({ length: 16 }, (_, i) => on(i / 4, 'hh')));

test('S1 a four-note chord struck four times a bar is 4 hits: the voice, the stream count and the whole groove say 4', () => {
  const k = karte([{ strom: 3, art: 'instrument', name: 'surge-melodie', takte: [figur()] }]);
  assert.deepEqual(k.stimmen[0].takte[0].schritte, [1, 5, 9, 13]);
  const a = karteAntwort(k);
  assert.equal(a.stroeme[0].einsaetze, 4, 'hits, not notes');
  assert.equal(a.gesamt.einsaetze_je_takt, 4);
  assert.equal(befundeVon(k).oben_dicht, undefined);
});

test('S1 the same chord off the grid is still 4 hits: one entry per place, not one per note', () => {
  const k = karte([{ strom: 3, art: 'instrument', name: 'surge-melodie', takte: [figur(0.08)] }]);
  const v = k.stimmen[0].takte[0];
  assert.deepEqual(v.schritte, []);
  assert.equal(v.abseits.length, 4, v.abseits.join());
  assert.equal(new Set(v.abseits).size, 4, 'four different places');
  const a = karteAntwort(k);
  assert.equal(a.stroeme[0].einsaetze, 4);
  assert.equal(a.gesamt.einsaetze_je_takt, 4);
});

test('S1 next to a drum pattern: hh 16 and a chord figure of 4 hits are 20 hits, no oben_dicht, on the grid and off it', () => {
  for (const versatz of [0, 0.08]) {
    const k = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [takt(...[0, 1, 2, 3].map((p) => on(p, 'bd')), ...hh16.ereignisse)] },
      { strom: 3, art: 'instrument', name: 'surge-melodie', takte: [figur(versatz)] }]);
    const b = befundeVon(k);
    assert.equal(b.oben_dicht, undefined, `versatz ${versatz}: 20 hits against the limit of ${SCHWELLEN.oben_je_takt}`);
    assert.equal(karteAntwort(k).gesamt.einsaetze_je_takt, 24, 'bd 4, hh 16, chord 4');
    assert.equal(karteAntwort(k).stroeme.find((s) => s.strom === 3).einsaetze, 4);
  }
});

test('S1 when the bar is dense, the chord voice is named with its hits, not its notes', () => {
  const oh = takt(...Array.from({ length: 8 }, (_, i) => on(i / 2 + 0.25, 'oh')));
  const k = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [hh16] }, { strom: 5, art: 'kit', name: 'x', takte: [oh] },
    { strom: 3, art: 'instrument', name: 'surge-melodie', takte: [takt(...Array.from({ length: 8 }, (_, i) => akkord(i / 2 + 0.1)).flat())] }]);
  const b = befundeVon(k);
  assert.equal(b.oben_dicht.einsaetze_je_takt, 32, '16 hh, 8 oh, 8 chord hits');
  assert.deepEqual(b.oben_dicht.stimmen, ['strom 1 hh 16', 'strom 5 oh 8', 'strom 3 surge-melodie 8']);
});

// ---- wave 31 S2: which bar is over, what the other bars carry, which layer to thin first ------------------------------------------------------------
// The session: the warning came on the fill bar, where the drum fill, the melody figure and a percussion layer land together (36 hits against 28, the others about 24).
// four bars: hh 16 in each, a percussion layer of 4, 6, 6 and 8 hits, a melody of 2, 2, 2 and 12 hits: 22, 24, 24 and 36 hits above the low end
const perc = (n) => takt(...Array.from({ length: n }, (_, i) => on(i * (4 / n) + 0.25, 'cb')));
const mel = (n) => takt(...Array.from({ length: n }, (_, i) => on(i * (4 / n) + 0.5, null, 60 + (i % 5))));
const fuellbar = (extra = {}) => karte([
  { strom: 1, art: 'kit', name: 'strom 1', ...(extra.drums ?? {}), takte: [hh16, hh16, hh16, hh16] },
  { strom: 5, art: 'kit', name: 'x', ...(extra.perc ?? {}), takte: [perc(4), perc(6), perc(6), perc(8)] },
  { strom: 3, art: 'instrument', name: 'surge-melodie', ...(extra.mel ?? {}), takte: [mel(2), mel(2), mel(2), mel(12)] }], { takte: 4 });

test('S2 one bar of four is over: the finding names the bar, the limit and what the other bars carry; the hint says a fill bar may be dense on purpose', () => {
  const b = befundeVon(fuellbar());
  assert.equal(b.oben_dicht.einsaetze_je_takt, 36, 'the old field stays');
  assert.deepEqual(b.oben_dicht.stimmen, ['strom 1 hh 16', 'strom 3 surge-melodie 12', 'strom 5 cb 8'], 'the old field stays');
  assert.equal(b.oben_dicht.dichtester_takt, 14, 'the map starts at bar 11: the fourth bar is bar 14');
  assert.deepEqual(b.oben_dicht.takte_ueber, [14]);
  assert.deepEqual(b.oben_dicht.andere_takte, { von: 22, bis: 24 });
  const h = befundHinweise(b, 3).find((x) => /^Bar 14/.test(x));
  assert.ok(h, JSON.stringify(befundHinweise(b, 3)));
  assert.match(h, /^Bar 14 \(4 of 4\) has 36 hits above the low end against 28, the other bars 22 to 24: stream 1 hh 16, stream 3 surge-melodie 12, stream 5 cb 8\./);
  assert.match(h, /A fill bar may be dense on purpose; leave it if it is one\./);
});

test('S2 every bar is over: the hint says so with the range and no word about a fill bar', () => {
  const dicht = takt(...Array.from({ length: 30 }, (_, i) => on(i / 8, 'hh')));
  const k = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [dicht, dicht, takt(...Array.from({ length: 34 }, (_, i) => on(i / 9, 'hh'))), dicht] }], { takte: 4 });
  const b = befundeVon(k);
  assert.deepEqual(b.oben_dicht.takte_ueber, [11, 12, 13, 14]);
  assert.equal(b.oben_dicht.andere_takte, undefined, 'there is no other bar');
  const h = befundHinweise(b, 3)[0];
  assert.match(h, /^Every bar of the 4 is over the limit of 28 \(30 to 34 hits above the low end\): /);
  assert.doesNotMatch(h, /fill bar/);
});

test('S2 two of four bars are over: both are named, the others are the range of the rest, and a fill bar is not mentioned', () => {
  const dicht = takt(...Array.from({ length: 30 }, (_, i) => on(i / 8, 'hh')));
  const duenn = takt(...Array.from({ length: 20 }, (_, i) => on(i / 5, 'hh')));
  const b = befundeVon(karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [duenn, dicht, duenn, dicht] }], { takte: 4 }));
  assert.deepEqual(b.oben_dicht.takte_ueber, [12, 14]);
  assert.deepEqual(b.oben_dicht.andere_takte, { von: 20, bis: 20 });
  const h = befundHinweise(b, 3)[0];
  assert.match(h, /^Bars 12 and 14 of 4 have 30 hits above the low end against 28, the other bars 20: /);
  assert.doesNotMatch(h, /fill bar/);
});

test('S2 a window of one bar keeps the wording of before and carries no bar fields', () => {
  const hh = takt(...Array.from({ length: 16 }, (_, i) => on(i / 4, 'hh')));
  const oh = takt(...Array.from({ length: 8 }, (_, i) => on(i / 2 + 0.25, 'oh')));
  const m = takt(...Array.from({ length: 6 }, (_, i) => on(i * 0.5, null, 60 + i)));
  const b = befundeVon(karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [hh] }, { strom: 5, art: 'kit', name: 'x', takte: [oh] }, { strom: 3, art: 'instrument', name: 'surge-melodie', takte: [m] }]));
  assert.deepEqual(Object.keys(b.oben_dicht), ['einsaetze_je_takt', 'stimmen']);
  assert.match(befundHinweise(b, 3)[0], /^30 hits per bar above the low end \(limit 28\): stream 1 hh 16, stream 5 oh 8, stream 3 surge-melodie 6\. Thin it: one hole per beat in the densest layer/);
});

test('S2 the layer to thin first is the one written last by the writer: the write that asks wins, then a candidate, then the newest write among the layers', () => {
  const seit = (strom, zeit, von = 'cypher') => ({ geschrieben: zeit, von });
  // nothing known: the old advice, no field
  const nichts = befundeVon(fuellbar());
  assert.equal(nichts.oben_dicht.zuerst_duennen, undefined);
  assert.match(befundHinweise(nichts, 3)[0], /Thin it: one hole per beat in the densest layer \(\[hh hh hh ~\]\*4\), then the thinnest layer down; do not filter\.$/);
  // the newest write among the layers named
  const neu = fuellbar({ drums: seit(1, 1000), perc: seit(5, 2000), mel: seit(3, 3000) });
  const b = befundeVon(neu);
  assert.equal(b.oben_dicht.zuerst_duennen, 'strom 3 surge-melodie');
  const h = befundHinweise(b, 3)[0];
  assert.match(h, /Thin stream 3 surge-melodie first, the layer written last \(one hole per beat, \[x x x ~\]\*4\); leave the drums that already play; do not filter\.$/);
  // the write that asks wins over a newer write of another layer
  assert.equal(befundeVon(neu, { strom: 5 }).oben_dicht.zuerst_duennen, 'strom 5', 'a kit stream is named by its number');
  assert.match(befundHinweise(befundeVon(neu, { strom: 5 }), 3)[0], /Thin stream 5 first, the layer written last \(one hole per beat, \[cb cb cb ~\]\*4\); leave the drums that already play/);
  // a candidate (a pattern about to be written) wins over the clock
  assert.equal(befundeVon(fuellbar({ drums: seit(1, 1000), mel: seit(3, 3000), perc: { kandidat: true } })).oben_dicht.zuerst_duennen, 'strom 5');
  // a write of the human is no layer to thin, a held stream neither; the next newest of the agent is named
  assert.equal(befundeVon(fuellbar({ drums: seit(1, 1000), perc: seit(5, 2000), mel: seit(3, 3000, 'andreas') })).oben_dicht.zuerst_duennen, 'strom 5');
  assert.equal(befundeVon(fuellbar({ drums: seit(1, 1000), perc: seit(5, 2000), mel: { ...seit(3, 3000), auto_aus: true } })).oben_dicht.zuerst_duennen, 'strom 5');
  // only the human wrote: nobody is named
  assert.equal(befundeVon(fuellbar({ drums: seit(1, 1000, 'andreas'), mel: seit(3, 3000, 'andreas') })).oben_dicht.zuerst_duennen, undefined);
});

test('S2 when the layer written last is the drums, the hint does not tell to leave them; with no drums among the layers there is nothing to leave', () => {
  const dicht = (n) => takt(...Array.from({ length: n }, (_, i) => on(i / (n / 4), null, 60 + (i % 7))));
  const b = befundeVon(karte([{ strom: 1, art: 'kit', name: 'strom 1', geschrieben: 9000, von: 'cypher', takte: [hh16] },
    { strom: 3, art: 'instrument', name: 'surge-melodie', geschrieben: 2, von: 'cypher', takte: [dicht(8)] }, { strom: 6, art: 'instrument', name: 'pad-warm', geschrieben: 1, von: 'cypher', takte: [dicht(8)] }]));
  assert.equal(b.oben_dicht.zuerst_duennen, 'strom 1');
  const h = befundHinweise(b, 3)[0];
  assert.match(h, /Thin stream 1 first, the layer written last \(one hole per beat, \[hh hh hh ~\]\*4\); do not filter\.$/);
  assert.doesNotMatch(h, /leave the drums/);
  const nurTon = befundeVon(karte([{ strom: 3, art: 'instrument', name: 'surge-melodie', geschrieben: 5, von: 'cypher', takte: [dicht(20)] }, { strom: 6, art: 'instrument', name: 'pad-warm', geschrieben: 9, von: 'cypher', takte: [dicht(12)] }]));
  assert.equal(nurTon.oben_dicht.zuerst_duennen, 'strom 6 pad-warm');
  assert.doesNotMatch(befundHinweise(nurTon, 3)[0], /leave the drums/);
});

test('S2 the fields of the finding stay what they were when no layer is known and the window is one bar: nothing new is said', () => {
  const k = karte([{ strom: 1, art: 'kit', name: 'strom 1', takte: [takt(on(0, 'hh'), on(0, 'oh'), on(0, 'sd'), on(0, 'cp'), on(2, 'hh'))] }]);
  assert.deepEqual(Object.keys(befundeVon(k).oben_dicht), ['einsaetze_je_takt', 'stimmen', 'dichte_schritte']);
});
