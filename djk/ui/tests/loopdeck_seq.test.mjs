// SEQ loop export, task 2: the loop deck source { von_seq } (areas/live/loopdeck_seq.ts). The render is a fake that writes a float WAV of two passes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { livePlayer } from './support/project.mjs';
import { fuehreListeAus } from '../project/commands.ts';
import { RenderDateiFehler } from '../project/render_file.ts';
import { leseWavF32Bloecke } from '../sampler/wav.ts';
import { ladeSeq } from '../areas/live/loopdeck_seq.ts';
import { LadenFehler, ladeQuelle } from '../areas/live/loopdeck_load.ts';
import { tmpOrdner } from './support/project.mjs';
import { pultPlaceIds } from '../../contract/pult.ts';
import { liveAufbau } from './support/live_module.mjs';
import { loopdeckBereich } from '../areas/live/loopdeck.ts';

// The live setup checks the device graph against the graph folder (CYPHERDJ_BK_ORDNER). Without its own folder the test reads the one of the machine, which
// has synth-mono on a development machine and nothing on a clean runner: a temp folder with the demo graph makes both the same.
const DEMOS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'instruments', 'modular_dsp', 'demos');
function graphOrdner(t, namen = ['synth-mono']) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seqgraphen-'));
  for (const n of namen) fs.copyFileSync(path.join(DEMOS, `${n}.json`), path.join(dir, `${n}.json`));
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = dir;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; fs.rmSync(dir, { recursive: true, force: true }); });
  return dir;
}

const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const NOTE = { id: 'n1', beat: 0, laenge: 1, ton: 36, vel: 100 };

const seqGruppe = (p) => p.gruppen.find((g) => g.seq);
// the pattern tracks: every track that is not one of the loop player's
const muster = (p) => p.spuren.filter((s) => s.ausgang?.id !== p.loopplayer);
// a live project with a SEQ deck on place 2 holding one pattern of `beats` beats at `bpm`
function projekt(beats = 8, bpm = 120) {
  let p = livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]);
  p = lauf(p, { befehl: 'seq_anlegen', platz: 2 });
  p = lauf(p, { befehl: 'seq_folge_neu', gruppe_id: seqGruppe(p).id, name: 'kick', geraet: { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} } });
  p.tempo_bpm = bpm;
  Object.assign(muster(p)[0].clips[0], { loop_beats: beats, noten: [NOTE] });
  return p;
}
function aufbau(t, p) {
  const tmp = tmpOrdner(t, 'djk-seq-export-');
  const ordner = path.join(tmp, 'projekt'), arbeit = path.join(tmp, 'arbeit');
  fs.mkdirSync(ordner); fs.mkdirSync(arbeit);
  let nr = 0;
  const zugang = { offen: () => (p ? { slug: 'x', ordner, projekt: p } : null), arbeitsordner: () => arbeit, naechsteNummer: () => ++nr };
  return { zugang, ordner, arbeit, loops: () => { try { return fs.readdirSync(path.join(ordner, 'loops')); } catch { return []; } } };
}
// a fake render: stereo float WAV of `faktor * frames` frames, the first half `a`, the rest `b`
function fake(a, b, aufrufe = []) {
  return async (x) => {
    aufrufe.push(x);
    const n = Math.round((x.bisBeat * 60 / x.projekt.tempo_bpm) * 48000), halb = n / 2;
    if (x.projekt.spuren.length === 0) throw new Error('no tracks');
    const daten = Buffer.alloc(n * 8);
    for (let i = 0; i < n * 2; i++) daten.writeFloatLE(i < halb * 2 ? a : b, i * 4);
    fs.mkdirSync(path.dirname(x.ziel), { recursive: true });
    fs.writeFileSync(x.ziel, Buffer.concat([floatKopf(n), daten]));
    return { datei: x.ziel, frames: n, spitze_db: -6, rms_db: a === 0 && b === 0 ? -200 : -10 };
  };
}
// a 32-bit float stereo WAV header the way the real render writes it (44 bytes)
function floatKopf(n) {
  const k = Buffer.alloc(44);
  k.write('RIFF', 0, 'latin1'); k.writeUInt32LE(36 + n * 8, 4); k.write('WAVEfmt ', 8, 'latin1'); k.writeUInt32LE(16, 16);
  k.writeUInt16LE(3, 20); k.writeUInt16LE(2, 22); k.writeUInt32LE(48000, 24); k.writeUInt32LE(48000 * 8, 28); k.writeUInt16LE(8, 32); k.writeUInt16LE(32, 34);
  k.write('data', 36, 'latin1'); k.writeUInt32LE(n * 8, 40);
  return k;
}
const laengeOk = () => {};
const fehler = async (f) => { try { await f(); } catch (e) { assert.ok(e instanceof LadenFehler, String(e)); return e; } return assert.fail('not refused'); };

test('ladeSeq cuts the second pass: 192000 frames, 8 beats, 120 bpm, only 0.5 samples, the work folder is gone', async (t) => {
  const z = aufbau(t, projekt());
  const aufrufe = [];
  const g = await ladeSeq({ zugang: z.zugang, render: fake(0.1, 0.5, aufrufe) }, z.ordner, 'L1', 2, laengeOk);
  assert.deepEqual([g.frames, g.beats, g.bpm, g.art, g.name], [192000, 8, 120, 'loop', 'SEQ B']);
  assert.deepEqual([aufrufe.length, aufrufe[0].vonBeat, aufrufe[0].bisBeat], [1, 0, 16]);
  assert.match(g.pfad, /^loops\/\d+-L1-seq2\.wav$/);
  assert.equal(g.abs, path.join(z.ordner, g.pfad));
  assert.deepEqual(z.loops(), [path.basename(g.pfad)]);
  let n = 0, falsch = 0;
  leseWavF32Bloecke(g.abs, 48000, (b) => { n += b.length / 2; for (const x of b) if (x !== 0.5) falsch++; });
  assert.deepEqual([n, falsch], [192000, 0]);
  assert.deepEqual(fs.readdirSync(z.arbeit), [], 'the work folder is removed');
  assert.match(g.sha256, /^[0-9a-f]{64}$/);
});

test('a common multiple over 60 s: the cell is the longest pattern in whole bars and the answer carries the hint', async (t) => {
  const p = projekt(7, 120);
  const q = lauf(p, { befehl: 'seq_folge_neu', gruppe_id: seqGruppe(p).id, name: 'bass', geraet: { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} } });
  Object.assign(muster(q)[1].clips[0],{ loop_beats: 9, noten: [NOTE] });
  const z = aufbau(t, q);
  const g = await ladeSeq({ zugang: z.zugang, render: fake(0.1, 0.5) }, z.ordner, 'L1', 2, laengeOk);
  assert.deepEqual([g.beats, g.frames], [12, 288000]);
  assert.match(g.hinweis, /252 beats.*12 beats/);
  const y = aufbau(t, projekt());
  const ohne = await ladeSeq({ zugang: y.zugang, render: fake(0.1, 0.5) }, y.ordner, 'L1', 2, laengeOk);
  assert.equal(ohne.hinweis, undefined, 'a plain pass carries no hint');
});

test('a silent render is seq_still and leaves no WAV and no work folder', async (t) => {
  const z = aufbau(t, projekt());
  const e = await fehler(() => ladeSeq({ zugang: z.zugang, render: fake(0, 0) }, z.ordner, 'L1', 2, laengeOk));
  assert.deepEqual([e.code, e.grund], [409, 'seq_still']);
  assert.deepEqual([z.loops(), fs.readdirSync(z.arbeit)], [[], []]);
});

test('render_fehlt is 503, other render failures are 500 render_fehlgeschlagen with the message; nothing is left', async (t) => {
  const z = aufbau(t, projekt());
  const wirf = (grund) => async (x) => {
    fs.mkdirSync(x.arbeitsOrdner, { recursive: true }); fs.writeFileSync(path.join(x.arbeitsOrdner, 'rest'), 'x');
    throw new RenderDateiFehler(grund, `boom ${grund}`);
  };
  let e = await fehler(() => ladeSeq({ zugang: z.zugang, render: wirf('render_fehlt') }, z.ordner, 'L1', 2, laengeOk));
  assert.deepEqual([e.code, e.grund, e.text], [503, 'render_fehlt', 'boom render_fehlt']);
  for (const grund of ['render_fehlgeschlagen', 'projekt_ungueltig']) {
    e = await fehler(() => ladeSeq({ zugang: z.zugang, render: wirf(grund) }, z.ordner, 'L1', 2, laengeOk));
    assert.deepEqual([e.code, e.grund, e.text], [500, 'render_fehlgeschlagen', `boom ${grund}`]);
  }
  assert.deepEqual([z.loops(), fs.readdirSync(z.arbeit)], [[], []]);
});

test('a render that is too short is refused and cleaned up', async (t) => {
  const z = aufbau(t, projekt());
  const kurz = async (x) => { const n = 48000; fs.mkdirSync(path.dirname(x.ziel), { recursive: true }); const d = Buffer.alloc(n * 8, 1);
    fs.writeFileSync(x.ziel, Buffer.concat([floatKopf(n), d])); return { datei: x.ziel, frames: n, spitze_db: -6, rms_db: -10 }; };
  const e = await fehler(() => ladeSeq({ zugang: z.zugang, render: kurz }, z.ordner, 'L1', 2, laengeOk));
  assert.equal(e.grund, 'render_fehlgeschlagen');
  assert.deepEqual([z.loops(), fs.readdirSync(z.arbeit)], [[], []]);
});

test('a pass over 60 s is zu_lang before the render starts: the fake is never called', async (t) => {
  const z = aufbau(t, projekt(64, 60));
  const aufrufe = [];
  const zuLang = (f) => { if (f > 2_880_000) throw new LadenFehler(409, 'zu_lang', 'too long'); };
  const e = await fehler(() => ladeSeq({ zugang: z.zugang, render: fake(0.1, 0.5, aufrufe) }, z.ordner, 'L1', 2, zuLang));
  assert.deepEqual([e.grund, aufrufe.length], ['zu_lang', 0]);
  assert.deepEqual([z.loops(), fs.readdirSync(z.arbeit)], [[], []]);
});

test('refusals of the plan arrive as LadenFehler; no project and a missing deck are quelle_unbekannt; the fake is not called', async (t) => {
  const aufrufe = [];
  let z = aufbau(t, null);
  let e = await fehler(() => ladeSeq({ zugang: z.zugang, render: fake(1, 1, aufrufe) }, z.ordner, 'L1', 2, laengeOk));
  assert.deepEqual([e.code, e.grund], [409, 'quelle_unbekannt']);
  z = aufbau(t, projekt());
  e = await fehler(() => ladeSeq({ zugang: z.zugang, render: fake(1, 1, aufrufe) }, z.ordner, 'L1', 3, laengeOk));
  assert.equal(e.grund, 'quelle_unbekannt');
  const p = projekt(); muster(p)[0].mute = true;
  z = aufbau(t, p);
  e = await fehler(() => ladeSeq({ zugang: z.zugang, render: fake(1, 1, aufrufe) }, z.ordner, 'L1', 2, laengeOk));
  assert.equal(e.grund, 'seq_leer');
  assert.equal(aufrufe.length, 0);
});

test('ladeQuelle routes { von_seq } to ladeSeq with the injected render', async (t) => {
  const z = aufbau(t, projekt());
  const g = await ladeQuelle({ zugang: z.zugang, seqRender: fake(0.1, 0.5) }, z.ordner, 'L2', { von_seq: 2 }, laengeOk);
  assert.match(g.pfad, /^loops\/\d+-L2-seq2\.wav$/);
  assert.equal(g.frames, 192000);
});

test('POST /loopdeck/laden with { von_seq }: the same zelle_setzen as a deck source, one WAV, reasons with their texts', async (t) => {
  graphOrdner(t);
  const z = await liveAufbau(t);
  const BK = { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} };
  await z.aendern([{ befehl: 'seq_anlegen', platz: 2 }, { befehl: 'seq_anlegen', platz: 4 }]);
  const deck = (platz) => z.projekt().gruppen.find((g) => g.seq && g.name === `SEQ ${pultPlaceIds[platz - 1]}`);
  await z.aendern([{ befehl: 'seq_folge_neu', gruppe_id: deck(2).id, name: 'kick', geraet: BK },
    { befehl: 'seq_folge_neu', gruppe_id: deck(4).id, name: 'quiet', geraet: BK }]);
  const clip = z.projekt().spuren.find((s) => s.name === 'kick').clips[0];
  await z.aendern([{ befehl: 'noten_neu', clip_id: clip.id, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }] }]);
  const aufrufe = [];
  const b = loopdeckBereich(z.ctx, z.zugang, { frames: () => null, seqRender: fake(0.1, 0.5, aufrufe) });
  const a = await b.laden({ haelfte: 1, quelle: { von_seq: 2 } }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const spur = z.projekt().spuren.filter((s) => s.zellen)[a.j.track - 1];
  const c = spur.zellen[a.j.zelle - 1];
  assert.deepEqual([c.name, c.art, c.beats, c.bpm], ['SEQ B', 'loop', 4, 120]);
  assert.match(c.pfad_hinweis, /^loops\/\d+-L1-seq2\.wav$/);
  assert.ok(fs.existsSync(path.join(z.zugang.offen().ordner, c.pfad_hinweis)));
  assert.equal(aufrufe.length, 1);
  const leer = await b.laden({ haelfte: 1, quelle: { von_seq: 4 } }, 'andreas');
  assert.deepEqual([leer.code, leer.j.grund, leer.j.text], [409, 'seq_leer', 'The SEQ deck has no pattern that plays.']);
  const keins = await b.laden({ haelfte: 1, quelle: { von_seq: 3 } }, 'andreas');
  assert.deepEqual([keins.code, keins.j.grund], [409, 'quelle_unbekannt']);
  assert.equal(aufrufe.length, 1);
});

test('a fractional tempo: 135 bpm, 8 beats, the render is one frame short of 2 * round(L); the loop still has its frames', async (t) => {
  const z = aufbau(t, projekt(8, 135));
  const kurz = async (x) => {   // round(2x) frames = 341333, while 2 * round(x) = 341334
    const n = Math.round((x.bisBeat * 60 / 135) * 48000);
    fs.mkdirSync(path.dirname(x.ziel), { recursive: true });
    fs.writeFileSync(x.ziel, Buffer.concat([floatKopf(n), Buffer.alloc(n * 8, 1)]));
    return { datei: x.ziel, frames: n, spitze_db: -6, rms_db: -10 };
  };
  const g = await ladeSeq({ zugang: z.zugang, render: kurz }, z.ordner, 'L1', 2, laengeOk);
  assert.equal(g.frames, 170667);
  assert.deepEqual(z.loops(), [path.basename(g.pfad)]);
});

test('the abort signal reaches the render, and a request that is gone writes no cell', async (t) => {
  const z = aufbau(t, projekt());
  const ac = new AbortController();
  let gesehen = null;
  const r = async (x) => { gesehen = x.abbruch; return fake(0.1, 0.5)(x); };
  await ladeSeq({ zugang: z.zugang, render: r, abbruch: ac.signal }, z.ordner, 'L1', 2, laengeOk);
  assert.equal(gesehen, ac.signal);
  const via = [];
  await ladeQuelle({ zugang: z.zugang, seqRender: async (x) => { via.push(x.abbruch); return fake(0.1, 0.5)(x); }, abbruch: ac.signal }, z.ordner, 'L2', { von_seq: 2 }, laengeOk);
  assert.equal(via[0], ac.signal);
});

test('POST /loopdeck/laden: a request that is aborted during the render leaves no cell and no WAV', async (t) => {
  graphOrdner(t);
  const z = await liveAufbau(t);
  const BK = { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} };
  await z.aendern([{ befehl: 'seq_anlegen', platz: 2 }]);
  const g = z.projekt().gruppen.find((x) => x.seq);
  await z.aendern([{ befehl: 'seq_folge_neu', gruppe_id: g.id, name: 'kick', geraet: BK }]);
  const clip = z.projekt().spuren.find((s) => s.name === 'kick').clips[0];
  await z.aendern([{ befehl: 'noten_neu', clip_id: clip.id, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }] }]);
  const ac = new AbortController();
  const b = loopdeckBereich(z.ctx, z.zugang, { frames: () => null, seqRender: async (x) => { const e = await fake(0.1, 0.5)(x); ac.abort(); return e; } });
  const a = await b.laden({ haelfte: 1, quelle: { von_seq: 2 } }, 'andreas', ac.signal);
  assert.deepEqual([a.code, a.j.grund], [409, 'abgebrochen']);
  let loops = []; try { loops = fs.readdirSync(path.join(z.zugang.offen().ordner, 'loops')); } catch { /* none */ }
  assert.deepEqual(loops, []);
  assert.equal(z.projekt().spuren.filter((s) => s.zellen).flatMap((s) => s.zellen).filter(Boolean).length, 0);
});
