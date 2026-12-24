// Set to project, loop player, end to end (plan L-P7 "done when"): POST /mitschnitt/projekt on a real project store with the cells of a live container on
// disk, then the REAL offline render (cypherdj-render) of the new project against a reference this test builds from the cells itself, the way the launcher
// reads them (arr_launcher.cpp: phase (beat - ab_beat + versatz) mod beats, Catmull-Rom around the loop, 96 samples cross-fade at a switch and a stop).
// Skipped when the render program is not built (CYPHERDJ_RENDER or core/build).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Projekte } from '../project/storage.ts';
import { neuesProjekt } from '../project/model.ts';
import { pruefeProjekt } from '../project/model_check_project.ts';
import { fuehreListeAus, setzeDekodiert } from '../project/commands.ts';
import { legeSpielerProjekt } from '../project/commands_loopdeck.ts';
import { wavKopf } from '../project/recording.ts';
import { rendereProjektDatei } from '../project/render_file.ts';
import { setProjekt } from '../areas/mitschnitt/set_project_route.ts';
import { renderProgramm } from '../paths.ts';
import { leseWavF32 } from '../sampler/wav.ts';
import { tmpOrdner } from './support/project.mjs';

const RATE = 48000, BPM = 128, NAHT = 96;
const fehlt = !fs.existsSync(renderProgramm());
const skip = fehlt ? `render program missing: ${renderProgramm()}` : false;
const B0 = 16, TAKTE = 16;
const frameVon = (beat) => (beat - B0) * 60 / BPM * RATE;

// broadband, never repeating: any error of phase, rate or content shows
function rauschen(frames, saat) {
  const d = new Float32Array(frames * 2);
  let x = saat;
  for (let i = 0; i < d.length; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; d[i] = (x / 2 ** 32 - 0.5) * 0.3; }
  return d;
}
const wav = (d) => Buffer.concat([wavKopf(d.length / 2), Buffer.from(d.buffer, d.byteOffset, d.byteLength)]);

function aufbau(t) {
  const wurzel = tmpOrdner(t, 'djk-setplayer-');
  const rec = path.join(wurzel, 'rec'); fs.mkdirSync(rec);
  const projekte = new Projekte(path.join(wurzel, 'projekte'));
  projekte.lege('live');
  const liveOrdner = path.join(projekte.wurzelPfad, 'live');
  fs.mkdirSync(path.join(liveOrdner, 'loops'), { recursive: true });
  const p = neuesProjekt('live'); p.live = true;
  legeSpielerProjekt(p, { quelle: 'andreas' });
  const zellen = {};
  const zelle = (name, bpm, beats, saat, mehr = {}) => {
    const frames = Math.round(beats * 60 / bpm * RATE);
    const daten = rauschen(frames, saat), bytes = wav(daten);
    fs.writeFileSync(path.join(liveOrdner, 'loops', `${name}.wav`), bytes);
    zellen[name] = { daten, frames, beats, inhalt: { name, art: 'loop', sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      pfad_hinweis: `loops/${name}.wav`, beats, bpm, gain_db: 0, keylock: false, ...mehr } };
    return zellen[name];
  };
  zelle('eins', 100, 4, 1); zelle('zwei', 140, 8, 2); zelle('drei', 100, 4, 3); zelle('rueck', 120, 4, 4, { rueckwaerts: true, gain_db: -6 });
  const spur = (n) => p.spuren.find((s) => s.name === `L${n}`);
  const player = { gruppe_id: p.loopplayer, tracks: p.spuren.map((s, i) => ({ track: i + 1, spur_id: s.id, nr: s.nr, name: s.name, fader_db: 0, pan: 0,
    mute: false, filter: 0, eq: {}, kill: {}, fx: {}, sends: [], spielt: null })) };
  const stamm = path.join(rec, 'set1');
  const schreibe = (starts) => {
    const zeilen = starts.map(([n, beat, name, versatz = 0]) => ({ art: 'zelle', beat, spur_id: spur(n).id, zelle: name === null ? null : 1,
      versatz_beats: versatz, ...(name === null ? {} : { inhalt: zellen[name].inhalt }) }));
    fs.writeFileSync(`${stamm}.set.jsonl`, [
      { art: 'kopf', v: 1, zeit: 'x', datei: `${stamm}.wav`, uhr: { beat: B0, bpm: BPM, sample: 0 }, taktart: [4, 4], live: { slug: 'live', rev: 1 },
        stroeme: [], graphen: {}, regler: {}, wirt: {}, kit: null, maschinen: [], player },
      ...zeilen.sort((a, b) => a.beat - b.beat), { art: 'ende', zeit: 'y', uhr: { beat: B0 + TAKTE * 4, bpm: BPM, sample: 0 }, maschinen_verlauf: {} },
    ].map((z) => JSON.stringify(z)).join('\n') + '\n');
    fs.writeFileSync(`${stamm}.wav.json`, JSON.stringify({ ok: true, s0: 0, rate: RATE, frames: Math.round(TAKTE * 4 * 60 / BPM * RATE) }));
    fs.writeFileSync(`${stamm}.set.live.json`, JSON.stringify(p));
  };
  const o = { ordner: () => rec, laeuft: () => false, projekte, projektOrdner: (s) => path.join(projekte.wurzelPfad, s), seriell: (f) => f() };
  return { o, wurzel, projekte, zellen, schreibe, liveOrdner };
}

// The reference: what the launcher plays for these starts, summed over the tracks; a centred track strip passes it at 0 dB (balance pan law, ADR 053)
function referenz(zellen, starts, laenge) {
  const aus = new Float64Array(laenge * 2);
  const cat = (y0, y1, y2, y3, x) => y1 + 0.5 * x * (y2 - y0 + x * (2 * y0 - 5 * y1 + 4 * y2 - y3 + x * (3 * (y1 - y2) + y3 - y0)));
  const spuren = new Set(starts.map((s) => s[0]));
  for (const n of spuren) {
    const eigene = starts.filter((s) => s[0] === n).sort((a, b) => a[1] - b[1]);
    eigene.forEach(([, beat, name, versatz = 0], i) => {
      if (name === null) return;
      const { daten, frames, beats, inhalt } = zellen[name];
      const T = frameVon(beat), naechste = eigene[i + 1];
      const aus_ab = naechste ? frameVon(naechste[1]) : laenge;
      const vorher = i > 0 && eigene[i - 1][2] !== null;
      const gain = 10 ** (inhalt.gain_db / 20);
      for (let t = Math.ceil(T - 1e-6); t < Math.min(laenge, aus_ab + NAHT); t++) {
        const x = B0 + t / RATE * BPM / 60;
        let phase = (x - beat + versatz) % beats;
        if (phase < 0) phase += beats;
        if (beats - phase < 1e-9) phase = 0;
        let fr = phase * frames / beats;
        if (inhalt.rueckwaerts) { fr = frames - 1 - fr; if (fr < 0) fr += frames; }
        const i1 = Math.floor(fr), xx = fr - i1;
        let g = gain;
        if (vorher && t - T < NAHT) g *= (t - T) / NAHT;
        if (t >= aus_ab) g *= 1 - (t - aus_ab) / NAHT;
        for (let c = 0; c < 2; c++) {
          const y = (k) => daten[2 * (((i1 + k) % frames + frames) % frames) + c];
          aus[2 * t + c] += g * cat(y(-1), y(0), y(1), y(2), xx);
        }
      }
    });
  }
  return aus;
}

async function rendern(t, a, starts) {
  a.schreibe(starts);
  const r = await setProjekt(a.o, {});
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const p = a.projekte.lies(r.j.slug);
  assert.ok(!('fehler' in pruefeProjekt(JSON.parse(JSON.stringify(p)))));
  const ordner = a.o.projektOrdner(r.j.slug);
  const arbeit = path.join(a.wurzel, `arbeit-${r.j.slug}`);
  fs.mkdirSync(path.join(arbeit, 'audio'), { recursive: true });
  for (const c of p.spuren.flatMap((s) => s.clips)) {
    assert.ok(c.quelle.pfad_hinweis.startsWith('audio/'), c.quelle.pfad_hinweis);
    const datei = path.join(ordner, c.quelle.pfad_hinweis);
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(datei)).digest('hex'), c.quelle.sha256, 'the clip names the audio in audio/');
    const d = leseWavF32(datei).daten;
    fs.writeFileSync(path.join(arbeit, 'audio', `${c.quelle.sha256}.f32`), Buffer.from(d.buffer, d.byteOffset, d.byteLength));
  }
  setzeDekodiert(p, () => 'fertig');
  const w = await rendereProjektDatei({ projekt: p, ziel: path.join(a.wurzel, `${r.j.slug}.wav`), vonBeat: 0, bisBeat: TAKTE * 4, arbeitsOrdner: arbeit });
  return { p, r, ton: leseWavF32(w.datei).daten };
}

/** Level of the difference against the reference, in dB relative to the reference. */
function abstand(ton, soll, von, bis) {
  let d = 0, s = 0;
  for (let i = von * 2; i < bis * 2; i++) { d += (ton[i] - soll[i]) ** 2; s += soll[i] ** 2; }
  assert.ok(s > 0, 'the reference sounds in this range');
  return 10 * Math.log10(d / s + 1e-30);
}

test('the render of the new project is the loops as the player played them (difference below -60 dB)', { skip }, async (t) => {
  const a = aufbau(t);
  const starts = [
    [1, 24, 'eins'], [1, 40, 'eins', 2], [1, 48, 'drei', 0.5], [1, 64, null],   // launch, mid-loop launch with an offset, hot swap, stop
    [2, 20, 'zwei'], [2, 44, 'zwei', 3], [2, 60, null],
    [3, 32, 'rueck'],
  ];
  const { ton } = await rendern(t, a, starts);
  const laenge = Math.round(TAKTE * 4 * 60 / BPM * RATE);
  const soll = referenz(a.zellen, starts, laenge);
  const n = Math.min(laenge, ton.length / 2);
  const db = abstand(ton, soll, 0, n);
  t.diagnostic(`difference render - reference: ${db.toFixed(1)} dB over ${n} frames`);
  assert.ok(db < -60, `${db.toFixed(1)} dB`);
});

test('a cell replaced during the set renders the old audio before and the new one after', { skip }, async (t) => {
  const a = aufbau(t);
  const starts = [[1, 24, 'eins'], [1, 40, 'drei']];   // the same cell, other content at the second launch
  const { ton } = await rendern(t, a, starts);
  const soll = referenz(a.zellen, starts, Math.round(TAKTE * 4 * 60 / BPM * RATE));
  const grenze = Math.round(frameVon(40));
  const vor = abstand(ton, soll, Math.round(frameVon(24)), grenze), nach = abstand(ton, soll, grenze + NAHT, grenze + 8 * 22500);
  t.diagnostic(`before the replacement ${vor.toFixed(1)} dB, after ${nach.toFixed(1)} dB`);
  assert.ok(vor < -60 && nach < -60);
});

test('the route refuses nothing for a missing cell file but says so', async (t) => {
  const a = aufbau(t);
  a.schreibe([[1, 24, 'eins'], [2, 24, 'zwei']]);
  fs.rmSync(path.join(a.liveOrdner, 'loops', 'eins.wav'));
  const r = await setProjekt(a.o, {});
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.spuren.map((s) => s.quelle), ['player/2']);
  assert.ok(r.j.hinweise.some((h) => h.includes('not found in the live container')), r.j.hinweise.join());
});
