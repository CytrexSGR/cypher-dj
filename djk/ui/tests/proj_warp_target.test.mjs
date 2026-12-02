// Warp target switch per clip ("anschlag" = tight, the hit lands on the grid; "material" = as in the material, the default and today's playback).
// Pure snap function, model check, command, translator (A bit-identical to the state before the switch, B moves the markers onto the attacks) and
// a measurement through a real session: onset distance of known attacks to the grid, before (A) and after (B).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { anschlagMarker, ZIEL_FENSTER_S } from '../project/warp.ts';
import { fuehreAus as fuehreVoll, fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { neuesProjekt, warpPruefung } from '../project/model.ts';
import { uebersetze } from '../project/playback.ts';
import { sitzung, warteBis } from './support/proj_context.mjs';
import { baueKatalog, ksha } from './support/catalog.mjs';
import { SHA_A, kopie, specProjekt, tmpOrdner } from './support/project.mjs';
import { schreibeWav } from '../check/w1_wav.mjs';
import { readFileSync } from 'node:fs';
import { warpAnzeige, zielBefehl } from '../public/production/warp.js';

const SR = 48000;
const fuehreAus = (p, b) => fuehreVoll(p, b).projekt;
const DATEN = 'daten';   // a folder name on both sides of path.join: the export's folder renaming rewrites only some literals of a join call
const warp = (extra = {}) => ({ an: true, modus: 'complex', marker: [[0, 0], [3.84, 8]], versatz_beats: 0, quelle: 'takte', transpose_st: 0, detune_ct: 0, ...extra });

// --- the pure function ----------------------------------------------------------------------------------------------------------------------
// a beat map 10 ms behind the attacks of a 120 BPM groove: marker k at 0.5 k + 0.010, hits at 0.5 k
const karte = (n = 8, spaet = 0.010) => Array.from({ length: n + 1 }, (_, k) => [0.5 * k + spaet, k]);
const treffer = (n = 8) => Array.from({ length: n }, (_, k) => 0.5 * (k + 1));   // hits at 0.5 .. n/2; none at 0

test('anschlagMarker: every marker moves onto the hit next to it, beats stay, a marker without a hit takes the shift of the one before', () => {
  const aus = anschlagMarker(karte(), treffer());
  assert.equal(aus.length, 9);
  aus.forEach(([s, b], k) => { assert.equal(b, k); assert.ok(Math.abs(s - 0.5 * k) < 1e-9, `marker ${k}: ${s}`); });   // marker 0 has no hit: it takes the shift of marker 1
});
test('anschlagMarker: hits outside the window or beyond 40 % of the gap are not taken, without any hit in reach the markers stay as they are', () => {
  const m = karte(4);
  assert.deepEqual(anschlagMarker(m, []), m);
  assert.deepEqual(anschlagMarker(m, null), m);
  assert.deepEqual(anschlagMarker(m, [0.25, 0.75, 1.25]), m, 'hits a sixteenth away belong to no marker');
  const nah = anschlagMarker(m, [0.5 + 0.010 + ZIEL_FENSTER_S + 0.001]);
  assert.deepEqual(nah, m, 'a hit just outside the window does not count');
  const innen = anschlagMarker(m, [1.0 - 0.015]);   // marker 2 at 1.010, hit at 0.985: 25 ms away, inside the 30 ms window
  assert.ok(Math.abs(innen[2][0] - 0.985) < 1e-9);
});
test('anschlagMarker: the result passes warpPruefung (rising source, tempo band), the input is not touched, the first marker never goes below 0', () => {
  const m = karte(8, 0.004), kopieM = JSON.stringify(m);
  const aus = anschlagMarker(m, [0.5 - 0.0035, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0]);
  assert.equal(JSON.stringify(m), kopieM);
  assert.equal(warpPruefung(warp({ marker: aus })), null);
  const knapp = anschlagMarker([[0.004, 0], [0.5, 1], [1.0, 2]], [0.001, 0.5, 1.0]);
  assert.ok(knapp[0][0] >= 0);
  assert.equal(warpPruefung(warp({ marker: knapp })), null);
});
test('anschlagMarker: a jittery map (markers 5 to 20 ms off, one stretch without hits) moves per hit and keeps the stretch as a whole', () => {
  const versatz = [0.012, 0.008, 0.019, 0.005, 0.011, 0.015, 0.007, 0.010, 0.013];
  const m = versatz.map((v, k) => [0.5 * k + v, k]);
  const t = [1, 2, 3, 7, 8].map((k) => 0.5 * k);   // no hits at beats 4 to 6
  const aus = anschlagMarker(m, t);
  for (const k of [1, 2, 3, 7, 8]) assert.ok(Math.abs(aus[k][0] - 0.5 * k) < 1e-9, `hit ${k}`);
  const d3 = aus[3][0] - m[3][0];
  for (const k of [4, 5, 6]) assert.ok(Math.abs(aus[k][0] - m[k][0] - d3) < 1e-9, `marker ${k} carries the shift of marker 3`);
  assert.equal(warpPruefung(warp({ marker: aus })), null);
});

// --- model and command -------------------------------------------------------------------------------------------------------------------
test('model: ziel anschlag is a valid field, material is the absent field (a stored "material" and any other value are refused)', () => {
  assert.equal(warpPruefung(warp()), null);
  assert.equal(warpPruefung(warp({ ziel: 'anschlag' })), null);
  assert.equal(warpPruefung(warp({ ziel: 'material' }))?.grund, 'argument_ungueltig');
  assert.equal(warpPruefung(warp({ ziel: 'tight' }))?.grund, 'argument_ungueltig');
  assert.equal(warpPruefung(warp({ ziel: 1 }))?.grund, 'argument_ungueltig');
});
function aufbau(w = warp()) {
  return fuehreListeAus(neuesProjekt('T'), [{ befehl: 'spur_neu', art: 'audio' },
    { befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 0, laenge_beats: 8, sha256: SHA_A, pfad_hinweis: '/x/loop.wav', warp: w }]).projekt;
}
const clip = (p) => p.spuren[0].clips[0];
test('command warp_setzen ziel: anschlag stores it, material removes the field (the file is then byte-identical to one that never used the switch), kein_warp without a warp', () => {
  const p0 = aufbau();
  const p1 = fuehreAus(p0, { befehl: 'warp_setzen', clip_id: 'c1', ziel: 'anschlag' });
  assert.equal(clip(p1).warp.ziel, 'anschlag');
  const p2 = fuehreAus(p1, { befehl: 'warp_setzen', clip_id: 'c1', ziel: 'material' });
  assert.equal('ziel' in clip(p2).warp, false);
  assert.equal(JSON.stringify(p2.spuren), JSON.stringify(p0.spuren));
  // material on a clip that never had the field changes nothing
  assert.equal(JSON.stringify(fuehreAus(p0, { befehl: 'warp_setzen', clip_id: 'c1', ziel: 'material' }).spuren), JSON.stringify(p0.spuren));
  assert.throws(() => fuehreAus(p0, { befehl: 'warp_setzen', clip_id: 'c1', ziel: 'tight' }), (e) => e instanceof BefehlFehler && e.grund === 'argument_ungueltig');
  assert.throws(() => fuehreAus(p0, { befehl: 'warp_setzen', clip_id: 'c1', ziel: 5 }), (e) => e instanceof BefehlFehler && e.grund === 'argument_ungueltig');
  const ohneWarp = fuehreAus(p0, { befehl: 'warp_setzen', clip_id: 'c1', warp: null });
  assert.throws(() => fuehreAus(ohneWarp, { befehl: 'warp_setzen', clip_id: 'c1', ziel: 'anschlag' }), (e) => e instanceof BefehlFehler && e.grund === 'kein_warp');
});
test('command warp_setzen with the whole object: ziel anschlag is stored, a named material is stored as the absent field', () => {
  const p = aufbau();
  assert.equal(clip(fuehreAus(p, { befehl: 'warp_setzen', clip_id: 'c1', warp: warp({ ziel: 'anschlag' }) })).warp.ziel, 'anschlag');
  assert.equal('ziel' in clip(fuehreAus(p, { befehl: 'warp_setzen', clip_id: 'c1', warp: warp({ ziel: 'material' }) })).warp, false);
});
test('the switch survives a marker edit and a split (the warp is copied with its fields)', () => {
  const p1 = fuehreAus(aufbau(), { befehl: 'warp_setzen', clip_id: 'c1', ziel: 'anschlag' });
  const p2 = fuehreAus(p1, { befehl: 'warp_marker', clip_id: 'c1', setze: [{ quell_s: 1.0 }] });
  assert.equal(clip(p2).warp.ziel, 'anschlag');
  const p3 = fuehreAus(p2, { befehl: 'clip_teilen', clip_id: 'c1', beat: 4 });
  assert.deepEqual(p3.spuren[0].clips.map((c) => c.warp.ziel), ['anschlag', 'anschlag']);
});

// --- the translator -------------------------------------------------------------------------------------------------------------------------
const FRAMES = 4 * SR;
const hash = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
function uebersicht(w, transienten) {
  const p = kopie(specProjekt()); p.format = 'cypherdj-projekt/2';
  Object.assign(p.spuren[0].clips[0], { laenge_beats: 8, warp: w });
  return uebersetze(p, { nr: 1, audioOrdner: '/arbeit/arr/audio', frames: (sha) => (sha === SHA_A ? FRAMES : null), transienten });
}
const clips0 = (w) => w.spuren[0].clips;

test('A stays bit-identical: no field, and a field that was set and reset, translate to the same file as before the switch (golden hash from the commit before it)', () => {
  const t = () => treffer();
  const faelle = [
    warp({ marker: karte() }), warp({ marker: karte(), modus: 'repitch' }), warp({ marker: karte(), modus: 'tones', transpose_st: 3 }),
    warp({ marker: karte(), modus: 'beats', beats: { raster: 'transienten', loop: 'vor', huelle: 100 } }),
    warp({ marker: karte(), modus: 'beats', beats: { raster: '1/16', loop: 'aus', huelle: 50 } }), warp({ marker: karte(), versatz_beats: 2 }),
  ];
  const ist = faelle.map((w) => uebersicht(w, t));
  const zurueck = faelle.map((w) => { const p = fuehreAus(aufbau(w), { befehl: 'warp_setzen', clip_id: 'c1', ziel: 'anschlag' });
    return uebersicht(fuehreAus(p, { befehl: 'warp_setzen', clip_id: 'c1', ziel: 'material' }).spuren[0].clips[0].warp, t); });
  assert.deepEqual(zurueck, ist, 'set and reset leaves no trace');
  assert.equal(hash(ist), '9298cc4f3f9cc057b9e1bb9d67ea320907962054ab872e915773230a2a287f03', 'the translation of today (hash taken on the commit before the switch)');
});
test('B: the markers of the translation sit on the hits, the beats stay; the stored warp is not touched; the BEATS units follow', () => {
  const a = clips0(uebersicht(warp({ marker: karte() }), () => treffer()))[0].warp.w;
  const w = warp({ marker: karte(), ziel: 'anschlag' });
  const b = clips0(uebersicht(w, () => treffer()))[0].warp.w;
  assert.deepEqual(a.map((m) => m[0]), b.map((m) => m[0]), 'clip beats unchanged');
  a.forEach((m, k) => assert.ok(Math.abs(m[1] - (0.5 * k + 0.010) * SR) < 1e-6, `A marker ${k}: frame ${m[1]}`));
  b.forEach((m, k) => assert.ok(Math.abs(m[1] - 0.5 * k * SR) <= 1, `B marker ${k}: frame ${m[1]}`));
  assert.deepEqual(w.marker, karte(), 'stored markers unchanged');
  const be = { raster: 'transienten', loop: 'aus', huelle: 100 };
  const ea = clips0(uebersicht(warp({ marker: karte(), modus: 'beats', beats: be }), () => treffer()))[0].warp.e;
  const eb = clips0(uebersicht(warp({ marker: karte(), modus: 'beats', beats: be, ziel: 'anschlag' }), () => treffer()))[0].warp.e;
  // the hit on source second 4.0 lies 10 ms before the clip end as built (a unit), and exactly on it through B (no unit: the clip ends there)
  assert.equal(ea.length, 9);
  assert.equal(eb.length, 8);
  // a unit starts 3 ms before its hit; through A the hit lies 20 ms (= 0.02 beat) before its beat, through B on it
  ea.slice(1).forEach((u, k) => assert.ok(Math.abs(u[0] - ((k + 1) - 0.02 - 0.006)) < 1e-6, `A unit ${k}: ${u[0]}`));
  eb.slice(1).forEach((u, k) => assert.ok(Math.abs(u[0] - ((k + 1) - 0.006)) < 1e-6, `B unit ${k}: ${u[0]}`));
});
test('B without transients (not found or no source list): the markers stay as stored and the note says so', () => {
  const hinweise = [];
  const p = kopie(specProjekt()); p.format = 'cypherdj-projekt/2';
  Object.assign(p.spuren[0].clips[0], { laenge_beats: 8, warp: warp({ marker: karte(), ziel: 'anschlag' }) });
  const w = uebersetze(p, { nr: 1, audioOrdner: '/a', frames: () => FRAMES, hinweise });
  assert.ok(Math.abs(w.spuren[0].clips[0].warp.w[1][1] - 0.51 * SR) < 1e-6);
  assert.equal(hinweise.length, 1);
  assert.match(hinweise[0], /anschlag without transients/);
  const mitLeer = []; uebersetze(p, { nr: 1, audioOrdner: '/a', frames: () => FRAMES, transienten: () => [], hinweise: mitLeer });
  assert.equal(mitLeer.length, 1);
});

// --- the measurement: onset distance of known attacks to the grid, through a session ------------------------------------------------------
// 4.2 s stereo, noise bursts with a fast attack at 0.5 k (k = 1..7); the project plays at 120 BPM, so one beat is 500 ms
function burstWav(pfad) {
  let x = 7; const z = () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 2 ** 31 - 1; };
  const n = Math.round(4.2 * SR), d = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { const v = z() * 1e-4; d[2 * i] = v; d[2 * i + 1] = v; }
  for (let k = 1; k <= 7; k++) for (let j = 0; j < 0.06 * SR; j++) { const v = z() * 0.8 * Math.exp(-j / (0.01 * SR)); const i = Math.round(0.5 * k * SR) + j; d[2 * i] += v; d[2 * i + 1] += v; }
  schreibeWav(pfad, d, 2, SR);
  return pfad;
}
const lies = (datei) => JSON.parse(fs.readFileSync(datei, 'utf8'));
const aendern = (s, befehle) => s.aendern({ rev: s.aktuell().j.projekt.rev, label: 'T', befehle }, 'andreas');
const neueWiedergabe = (s, arr) => lies(path.join(arr, `wiedergabe-${s.aktuell().j.projekt.wiedergabe_rev}.json`));
// the clip beat a source frame plays at, through the markers [clip beat, frame] of the playback file
function beatBeiFrame(w, frame) {
  let i = 0; while (i + 2 < w.length && w[i + 1][1] <= frame) i++;
  return w[i][0] + (frame - w[i][1]) * (w[i + 1][0] - w[i][0]) / (w[i + 1][1] - w[i][1]);
}
const abstandMs = (w) => Array.from({ length: 7 }, (_, k) => { const b = beatBeiFrame(w, Math.round(0.5 * (k + 1) * SR)); return (b - Math.round(b)) * 500; });

test('measurement: attacks sit 10 ms before their grid beat as built (A) and on the grid with the switch (B); switching back restores A exactly', async (t) => {
  const d = tmpOrdner(t, 'djk-ziel-');
  fs.mkdirSync(path.join(d, DATEN), { recursive: true });
  const wav = burstWav(path.join(d, DATEN, 'bursts.wav'));
  const katalog = baueKatalog(path.join(d, 'kat'), [{ n: 1, typ: 'loop', bpm: 120, takte: 2, dauer_s: 4.2, pfad: wav }]);
  const { s, arr } = sitzung(t, { katalog });
  await s.neu('Z', 'andreas');
  await aendern(s, [{ befehl: 'tempo_setzen', bpm: 120 }, { befehl: 'spur_neu', art: 'audio' },
    { befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 0, laenge_beats: 8, sha256: ksha(1), warp: 'auto' }]);
  assert.ok(await warteBis(() => s.aktuell().j.projekt.spuren[0].clips[0].dekodiert === 'fertig', 15000), 'decoded');
  const gesetzt = (extra) => aendern(s, [{ befehl: 'warp_setzen', clip_id: 'c1', warp: warp({ marker: karte(8, 0.010), ...extra }) }]);
  const wiedergabeMit = async (f) => { await f(); assert.ok(await warteBis(() => { try { return neueWiedergabe(s, arr).spuren[0]?.clips[0]?.warp?.w?.length === 9; } catch { return false; } }, 15000));
    return neueWiedergabe(s, arr).spuren[0].clips[0].warp.w; };
  // before: as built
  const wA = await wiedergabeMit(() => gesetzt({}));
  const vorher = abstandMs(wA);
  vorher.forEach((x, k) => assert.ok(Math.abs(x + 10) < 0.05, `A hit ${k + 1}: ${x.toFixed(3)} ms (10 ms early)`));
  // after: the switch
  const wB = await wiedergabeMit(() => aendern(s, [{ befehl: 'warp_setzen', clip_id: 'c1', ziel: 'anschlag' }]));
  const nachher = abstandMs(wB);
  nachher.forEach((x, k) => assert.ok(Math.abs(x) <= 1.5, `B hit ${k + 1}: ${x.toFixed(3)} ms`));
  console.log(`onset distance to grid [ms]: A ${vorher.map((x) => x.toFixed(2)).join(' ')} | B ${nachher.map((x) => x.toFixed(2)).join(' ')}`);
  // proj_warp shows the stored and the effective source second
  const lage = s.warpLage('c1', null, null, null).j.warp;
  assert.equal(lage.ziel, 'anschlag');
  assert.ok(Math.abs(lage.marker[2].quell_s - 1.010) < 1e-9);
  assert.ok(Math.abs(lage.marker[2].quell_s_wirksam - 1.0) <= 0.0015, `effective ${lage.marker[2].quell_s_wirksam}`);
  // back: exactly the first file again
  const wA2 = await wiedergabeMit(() => aendern(s, [{ befehl: 'warp_setzen', clip_id: 'c1', ziel: 'material' }]));
  assert.deepEqual(wA2, wA);
  assert.equal('quell_s_wirksam' in s.warpLage('c1', null, null, null).j.warp.marker[2], false);
});

test('B on a source without any hit: the real session plays it as stored and logs the note (not only the unit)', async (t) => {
  const d = tmpOrdner(t, 'djk-ziel-still-');
  fs.mkdirSync(path.join(d, DATEN), { recursive: true });
  const wav = path.join(d, DATEN, 'still.wav');
  schreibeWav(wav, new Float32Array(Math.round(4.2 * SR) * 2), 2, SR);
  const katalog = baueKatalog(path.join(d, 'kat'), [{ n: 1, typ: 'loop', bpm: 120, takte: 2, dauer_s: 4.2, pfad: wav }]);
  const { s, k, arr } = sitzung(t, { katalog });
  await s.neu('Z', 'andreas');
  await aendern(s, [{ befehl: 'tempo_setzen', bpm: 120 }, { befehl: 'spur_neu', art: 'audio' },
    { befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 0, laenge_beats: 8, sha256: ksha(1) }]);
  assert.ok(await warteBis(() => s.aktuell().j.projekt.spuren[0].clips[0].dekodiert === 'fertig', 15000), 'decoded');
  await aendern(s, [{ befehl: 'warp_setzen', clip_id: 'c1', warp: warp({ marker: karte(8, 0.010), ziel: 'anschlag' }) }]);
  assert.ok(await warteBis(() => k.protokoll.some((e) => e.typ === 'warp_ziel_hinweis'), 15000), 'the note reached the log');
  const e = k.protokoll.find((x) => x.typ === 'warp_ziel_hinweis');
  assert.match(e.text, /c1: .*anschlag without transients/);
  const w = neueWiedergabe(s, arr).spuren[0].clips[0].warp.w;
  assert.ok(Math.abs(w[1][1] - 0.51 * SR) < 1, 'played as stored');
  assert.match(s.warpLage('c1', null, null, null).j.warp.ziel_hinweis, /without transients/, 'proj_warp says it too');
});

// --- the page: the TARGET switch of the clip inspector -----------------------------------------------------------------------------------------
const ac = (w) => ({ id: 'c1', art: 'audio', name: 'k', start_beat: 0, laenge_beats: 8, quelle: { sha256: SHA_A }, offset_s: 0, gain_db: 0, fade_ein_beats: 0, fade_aus_beats: 0, ...(w ? { warp: w } : {}) });
test('page: the display shows the target (material without the field), the command is a warp_setzen with ziel only, a switch to the shown state sends nothing', () => {
  assert.equal(warpAnzeige(ac(warp())).ziel, 'material');
  assert.equal(warpAnzeige(ac(warp({ ziel: 'anschlag' }))).ziel, 'anschlag');
  assert.equal(warpAnzeige(ac(null)).ziel, 'material');
  assert.deepEqual(zielBefehl(ac(warp()), 'anschlag').befehl, { befehl: 'warp_setzen', clip_id: 'c1', ziel: 'anschlag' });
  assert.deepEqual(zielBefehl(ac(warp({ ziel: 'anschlag' })), 'material').befehl, { befehl: 'warp_setzen', clip_id: 'c1', ziel: 'material' });
  assert.equal(zielBefehl(ac(warp()), 'material').befehl, null);
  assert.equal(zielBefehl(ac(warp({ ziel: 'anschlag' })), 'anschlag').befehl, null);
  assert.match(zielBefehl(ac(null), 'anschlag').fehler, /no warp/);
  assert.match(zielBefehl(ac(warp()), 'tight').fehler, /unknown/);
});
test('page: the inspector has the TARGET select with the two options, wired to zielBefehl and set from the display', () => {
  const DETAIL = readFileSync(new URL('../public/production/detail.js', import.meta.url), 'utf8');
  const sel = DETAIL.match(/data-d="warpziel"[\s\S]*?<\/select>/)[0];
  assert.deepEqual([...sel.matchAll(/<option value="([a-z]+)">([^<]+)</g)].map((m) => [m[1], m[2]]), [['material', 'As in the material'], ['anschlag', 'On the hit']]);
  assert.match(sel, /disabled/, 'disabled until the clip has a warp');
  assert.match(DETAIL, /zielBefehl\(t\.clip, d\('warpziel'\)\.value\)/);
  assert.match(DETAIL, /zs\.value = wa\.ziel/);
});
