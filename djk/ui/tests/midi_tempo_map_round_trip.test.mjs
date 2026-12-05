// Wave 30 M1: the tempo map through MIDI, entry for entry. A property test over generated legal maps: the real export (smfTempi + schreibeSmf) writes
// each map, the real reader and planner (leseSmf + planeImport) and the command path read it back, and the map that comes out is compared with the
// map that went in. The classes that cannot come back entry for entry are named below, each with its reason, and are left out of the comparison
// by name (the counts are printed); an example of each is pinned so that the exclusion is a fact and not a guess.
import test from 'node:test';
import assert from 'node:assert/strict';
import { leseSmf, schreibeSmf, smfTempi } from '../project/smf.ts';
import { planeImport } from '../project/midi_import.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';
import { bpmBei } from '../public/production/tempo_map.js';

const ctx = { gmKit: null, kitDa: () => false, graphArt: () => null };

// seeded generator (mulberry32): the same maps in every run
const zufall = (seed) => () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const laenge = (e) => e.rampe_beats ?? 1;
const rund2 = (x) => Math.round(x * 100) / 100;

/** The export of a map as the workbench writes it: base tempo, map, one note; `bis` is the end of the file in beats. */
function schreibe(karte, basis, bis) {
  const tempi = smfTempi(karte, basis, 0, bis);
  return schreibeSmf({ titel: 'x', tempo_bpm: basis, taktart: [4, 4], tempi,
    teile: [{ name: 'n', noten: [{ beat: 0, laenge: 1, ton: 60, vel: 90 }] }] });
}
/** The map the import makes of the bytes (through the command path, so the model check runs too). */
function lies(bytes) {
  const plan = planeImport(leseSmf(bytes), neuesProjekt('t'), {}, ctx);
  const p = fuehreListeAus(neuesProjekt('t'), plan.befehle, { kitDa: ctx.kitDa, graphArt: ctx.graphArt }).projekt;
  return { basis: p.tempo_bpm, karte: p.tempo_karte ?? [], plan };
}
const endeVon = (karte) => Math.max(...karte.map((e) => e.beat + laenge(e)));
function rundlauf(karte, basis) {
  return lies(schreibe(karte, basis, endeVon(karte) + 8));
}

/** null when the entries match entry for entry (beat and length exactly, bpm within 0.01), else a sentence that says where they differ */
function vergleich(erwartet, hat, basisErwartet, basisHat) {
  if (Math.abs(basisErwartet - basisHat) > 0.01 + 1e-9) return `base ${basisHat} instead of ${basisErwartet}`;
  if (erwartet.length !== hat.length) return `${hat.length} entries instead of ${erwartet.length}`;
  for (let i = 0; i < erwartet.length; i++) {
    const a = erwartet[i], b = hat[i];
    if (Math.abs(a.beat - b.beat) > 1e-6) return `entry ${i}: beat ${b.beat} instead of ${a.beat}`;
    if (Math.abs(laenge(a) - laenge(b)) > 1e-6) return `entry ${i}: length ${laenge(b)} instead of ${laenge(a)}`;
    if (Math.abs(a.bpm - b.bpm) > 0.01 + 1e-9) return `entry ${i}: ${b.bpm} bpm instead of ${a.bpm}`;
  }
  return null;
}

// --- the classes that cannot come back entry for entry (named, with the reason) ---
// FIRST_BEAT: an entry that begins before beat 1. The file's first tempo event sits at tick 0 and holds the base tempo; an entry at beat 0 would need a
//   second event at that tick (the base tempo and the first value of the entry), and an event less than a beat after it folds into it (the rule that
//   keeps steps from overlapping), so the entry becomes the base tempo.
// NO_CHANGE: an entry whose bpm is within NO_CHANGE_BPM of the tempo already in force. The export leaves a tempo event out that repeats the one
//   before, and right after a ramp the first event of such an entry takes the place of the ramp's end event, so a step of a hundredth of a bpm
//   is the end of the ramp and the reader may take it as that (measured: once in 24000 generated maps, a step of 0.01 bpm on a ramp end).
// SHALLOW: a ramp that changes the tempo by less than SHALLOW_PRO_BEAT bpm per beat. The last eighth of a beat of such a ramp moves the value of
//   its last event by about a thousandth of the tempo or less, which is within what the reader tolerates (three times the noise of whole microseconds
//   per quarter note and of the core's rounding of the start to a sample), so a ramp of n beats and one of n and an eighth cannot be told apart.
//   (Measured over 24000 generated maps: every misread of this kind had less than 0.13 bpm per beat, the limit is set at 0.15.)
// COLLINEAR: two ramps in a row that lie almost on one straight line (the squared tempo grows by nearly the same amount per beat in both). They
//   write the events of one longer ramp up to a difference that one beat of shift in the place where they meet does not move out of the tolerance
//   (|c1 - c2| below COLLINEAR_REL of the squared tempo where they meet); the file does not say where it was cut into two.
const NO_CHANGE_BPM = 0.05;
const SHALLOW_PRO_BEAT = 0.15;
const COLLINEAR_REL = 5e-4;
function klasse(karte, basis) {
  if (karte[0].beat < 1) return 'FIRST_BEAT';
  let vor = basis;
  for (let i = 0; i < karte.length; i++) {
    const e = karte[i], n = laenge(e);
    if (Math.abs(e.bpm - vor) < NO_CHANGE_BPM) return 'NO_CHANGE';
    if (n > 1 && Math.abs(e.bpm - vor) / n < SHALLOW_PRO_BEAT) return 'SHALLOW';
    const f = karte[i + 1];
    if (n > 1 && f && laenge(f) > 1 && Math.abs(f.beat - (e.beat + n)) < 1e-9) {
      const c1 = (e.bpm ** 2 - vor ** 2) / n, c2 = (f.bpm ** 2 - e.bpm ** 2) / laenge(f);
      if (Math.abs(c1 - c2) < COLLINEAR_REL * e.bpm ** 2) return 'COLLINEAR';
    }
    vor = e.bpm;
  }
  return null;
}

/** a random legal map: steps, ramps of whole and of fractional length (multiples of 1/8 beat), entries that begin on the end of the one before */
function erzeuge(r, anzahl) {
  const karte = [];
  let beat = r() < 0.08 ? Math.floor(r() * 8) / 8 : 1 + Math.floor(r() * 24) / 8, vor = rund2(60 + r() * 140);
  const basis = vor;
  for (let i = 0; i < anzahl; i++) {
    const art = r();
    let bpm = rund2(60 + r() * 140);
    if (r() < 0.1) bpm = rund2(Math.min(200, Math.max(60, vor + (r() - 0.5) * 6)));   // some small changes, so the shallow class is met
    if (Math.abs(bpm - vor) < 0.2 && r() < 0.8) bpm = rund2(vor + (r() < 0.5 ? -1 : 1) * (1 + r() * 20));
    bpm = Math.min(200, Math.max(60, bpm));
    const e = { beat, bpm };
    if (art > 0.4 && art < 0.72) e.rampe_beats = 2 + Math.floor(r() * 36);
    else if (art >= 0.72) e.rampe_beats = 1 + Math.floor(r() * 12) + (1 + Math.floor(r() * 7)) / 8;
    karte.push(e);
    const ende = beat + laenge(e);
    beat = ende + (r() < 0.4 ? 0 : Math.floor(r() * 40) / 8);
    vor = bpm;
  }
  return { karte, basis };
}

test('M1: 1000 generated legal maps (steps, ramps of whole and fractional length, entries on a ramp end, up to 31 entries) come back entry for entry', () => {
  const r = zufall(20261205);
  const aus = { gelesen: 0, verglichen: 0, FIRST_BEAT: 0, NO_CHANGE: 0, SHALLOW: 0, COLLINEAR: 0 };
  const fehler = [];
  let beginnAmEnde = 0, bruchRampen = 0, ganzeRampen = 0, einunddreissig = 0, maxAbw = 0;
  for (let k = 0; k < 1000; k++) {
    const anzahl = k % 6 === 0 ? 31 : 1 + Math.floor(r() * 12);
    const { karte, basis } = erzeuge(r, anzahl);
    aus.gelesen++;
    const kl = klasse(karte, basis);
    if (kl) { aus[kl]++; continue; }
    const g = rundlauf(karte, basis);
    const f = vergleich(karte, g.karte, basis, g.basis);
    aus.verglichen++;
    if (anzahl === 31) einunddreissig++;
    for (let i = 0; i < karte.length; i++) {
      const n = laenge(karte[i]);
      if (n > 1 && Number.isInteger(n)) ganzeRampen++;
      if (n > 1 && !Number.isInteger(n)) bruchRampen++;
      if (i > 0 && Math.abs(karte[i].beat - (karte[i - 1].beat + laenge(karte[i - 1]))) < 1e-9) beginnAmEnde++;
      if (!f && g.karte[i]) maxAbw = Math.max(maxAbw, Math.abs(karte[i].bpm - g.karte[i].bpm));
    }
    if (f) fehler.push(`map ${k} (${karte.length} entries, base ${basis}): ${f}\n  ${JSON.stringify(karte)}\n  ${JSON.stringify(g.karte)}`);
  }
  console.log(`M1 property test: ${JSON.stringify(aus)} whole ramps ${ganzeRampen}, fractional ramps ${bruchRampen}, entries on a ramp end ${beginnAmEnde}, `
    + `maps with 31 entries ${einunddreissig}, largest bpm deviation ${maxAbw.toFixed(4)}`);
  assert.ok(aus.verglichen >= 500, `only ${aus.verglichen} maps compared`);
  assert.ok(ganzeRampen > 300 && bruchRampen > 300 && beginnAmEnde > 300 && einunddreissig >= 20, 'the generator must meet every class it names');
  assert.equal(fehler.length, 0, `${fehler.length} maps differ:\n${fehler.slice(0, 3).join('\n')}`);
});

test('M1: the named failures of the classes that cannot round trip are facts (FIRST_BEAT, NO_CHANGE, SHALLOW, COLLINEAR)', () => {
  // FIRST_BEAT: a step at beat 0 is the base tempo of the file, a step at beat 0.5 folds into it
  const a = rundlauf([{ beat: 0, bpm: 150 }], 120);
  assert.equal(a.basis, 150);
  assert.deepEqual(a.karte, []);
  const b = rundlauf([{ beat: 0.5, bpm: 150 }, { beat: 4, bpm: 100 }], 120);
  assert.equal(b.basis, 150);
  assert.deepEqual(b.karte, [{ beat: 4, bpm: 100 }]);
  // NO_CHANGE: a step to the tempo already in force is not written
  assert.equal(klasse([{ beat: 8, bpm: 120 }], 120), 'NO_CHANGE');
  assert.deepEqual(rundlauf([{ beat: 8, bpm: 120 }, { beat: 16, bpm: 90 }], 120).karte, [{ beat: 16, bpm: 90 }]);
  // SHALLOW: 0.02 bpm per beat over 11 and an eighth beats reads as 11 beats (the last eighth moves the value by less than the tolerance)
  const flach = [{ beat: 8, bpm: 120.22, rampe_beats: 11.125 }, { beat: 19.125, bpm: 150 }];
  assert.equal(klasse(flach, 120), 'SHALLOW');
  assert.deepEqual(rundlauf(flach, 120).karte, [{ beat: 8, bpm: 120.22, rampe_beats: 11 }, { beat: 19.125, bpm: 150 }]);
  // COLLINEAR: 120 to 140 over 4 beats, then on the same line over 4 beats more (the squared tempo grows by the same amount per beat)
  const c1 = (140 ** 2 - 120 ** 2) / 4, T2 = Math.sqrt(140 ** 2 + c1 * 4);
  const kol = [{ beat: 8, bpm: 140, rampe_beats: 4 }, { beat: 12, bpm: Math.round(T2 * 1e6) / 1e6, rampe_beats: 4 }];
  assert.equal(klasse(kol, 120), 'COLLINEAR');
  const g = rundlauf(kol, 120);
  assert.equal(g.karte.length, 1, JSON.stringify(g.karte));
  assert.deepEqual([g.karte[0].beat, g.karte[0].rampe_beats], [8, 8]);
  assert.ok(Math.abs(g.karte[0].bpm - T2) < 0.01);
});

test('M1: a ramp that is the target event of nothing: the cases named in the review (step on the ramp end, two ramps in a row, fractional length)', () => {
  const faelle = [
    [{ beat: 8, bpm: 140, rampe_beats: 4 }, { beat: 12, bpm: 100 }],                                  // a step exactly on the ramp end
    [{ beat: 8, bpm: 140, rampe_beats: 4 }, { beat: 12, bpm: 90, rampe_beats: 6 }],                   // two ramps in a row
    [{ beat: 8, bpm: 140, rampe_beats: 4.5 }, { beat: 12.5, bpm: 100 }],                              // fractional length, a step on its end
    [{ beat: 8, bpm: 140, rampe_beats: 2.25 }],                                                       // fractional length, the target event stands
    [{ beat: 8, bpm: 140, rampe_beats: 32 }, { beat: 40, bpm: 100 }],                                 // 32 beats and a step: no 31-limit run
  ];
  for (const k of faelle) {
    const g = rundlauf(k, 120);
    assert.equal(vergleich(k, g.karte, 120, g.basis), null, JSON.stringify(g.karte));
  }
  assert.equal(bpmBei(faelle[0], 120, 10) > 120, true);
});

test('M1: bounded time in a long run of events one beat apart that is no ramp (the limit of wave 29: 6000 events stay under 3 s)', () => {
  const t = [[100, 0]];
  for (let i = 0; i < 6000; i++) t.push([i % 2 ? 110 : 131, 1]);
  const bytes = schreibeSmf({ titel: 'x', tempo_bpm: 100, taktart: [4, 4], tempi: t.map(([bpm], i) => ({ beat: i, bpm })),
    teile: [{ name: 'n', noten: [{ beat: 0, laenge: 1, ton: 60, vel: 90 }] }] });
  const t0 = process.hrtime.bigint();
  const g = lies(bytes);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 3000, `planned in ${Math.round(ms)} ms`);
  assert.equal(g.karte.length, 31);
});

test('M1: bounded time for long TRUE ramps (every shorter length lies on the same curve, a shallow ramp lets every length fit)', () => {
  const zeit = (karte) => {
    const t0 = process.hrtime.bigint();
    const g = rundlauf(karte, 120);
    return { g, ms: Number(process.hrtime.bigint() - t0) / 1e6 };
  };
  // steep enough to be read: round trip
  const lang = [{ beat: 8, bpm: 150, rampe_beats: 4000 }];
  const a = zeit(lang);
  assert.ok(a.ms < 3000, `4000-beat ramp planned in ${Math.round(a.ms)} ms`);
  assert.equal(vergleich(lang, a.g.karte, 120, a.g.basis), null, JSON.stringify(a.g.karte.slice(0, 3)));
  // shallow and long: the work bound ends the search, the rest stays steps and the report says so
  const flach = zeit([{ beat: 8, bpm: 121, rampe_beats: 2000 }]);
  assert.ok(flach.ms < 3000, `shallow 2000-beat ramp planned in ${Math.round(flach.ms)} ms`);
  assert.ok(flach.g.plan.bericht.hinweise.some((h) => h.code === 'midi_tempo_rampe_grenze'));
  // longer than the search look-ahead (4096 beats): steps, never slow
  const ueber = zeit([{ beat: 8, bpm: 150, rampe_beats: 5000 }]);
  assert.ok(ueber.ms < 3000, `5000-beat ramp planned in ${Math.round(ueber.ms)} ms`);
  assert.equal(ueber.g.karte.length, 31);
  assert.equal(ueber.g.karte.some((e) => e.rampe_beats !== undefined && e.rampe_beats > 4096), false);
});
