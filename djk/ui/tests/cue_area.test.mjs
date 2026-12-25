// CUE (areas/cue/area.ts): POST /cue plays a loop cell, a SEQ pattern or a machine pattern on the headphones on the next bar, GET /cue says what
// is heard; the same CUE is not restarted, the real start of the thing ends it, a new tempo or new content renders again and hands over on a bar, and a
// target that is gone ends it.
// The pre-listener, the clock and the run state are doubles; the cell and its decoded audio are real.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { tmpOrdner, livePlayer } from './support/project.mjs';
import { fuehreListeAus } from '../project/commands.ts';
import { Vorhoeren, VorhoerFehler } from '../prelisten.ts';
import { CueBereich } from '../areas/cue/area.ts';
import { CueCache } from '../areas/cue/render.ts';
import { leseWavF32 } from '../sampler/wav.ts';

const SHA = 'd'.repeat(64);
const bar = (bpm) => Math.round((4 * 60 / bpm) * 48000);
const warte = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function bis(f, ms = 3000) { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) assert.fail('timeout'); await warte(5); } }

function voice({ kopf = true } = {}) {
  const v = { log: [], nr: 0, spielt: false, kopf,
    async bereit() { if (!v.kopf) throw new VorhoerFehler(409, 'kein_kopfhoerer'); },
    neuerKlick: () => ++v.nr, gilt: (n) => n === v.nr,
    async spiele(e, klick, ziel, ab) { assert.equal(klick, v.nr); const ns = ziel(); v.spielt = true; v.log.push({ art: 'spiele', e, ns, ab: ab?.(ns) }); return { ziel_ns: ns }; },
    async uebergib(e, klick, ziel, ab) { assert.equal(klick, v.nr); const ns = ziel(); v.log.push({ art: 'uebergib', e, ns, ab: ab(ns) }); return { ziel_ns: ns }; },
    stoppe() { v.nr++; v.spielt = false; v.log.push({ art: 'stoppe' }); },
    pausiere() {},   // the real one is tried below
    async stand() { return { spielt: v.spielt, kopfhoerer: v.kopf }; } };
  return v;
}

function setup(t, o = {}) {
  const dir = tmpOrdner(t, 'djk-cue-b-');
  const audio = path.join(dir, 'audio'); fs.mkdirSync(audio);
  const b = Buffer.alloc(bar(120) * 8);
  for (let i = 0; i < bar(120) * 2; i++) b.writeFloatLE(0.25, i * 4);
  fs.writeFileSync(path.join(audio, `${SHA}.f32`), b);
  let p = livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]);
  const spuren = p.spuren.filter((s) => s.zellen);
  const cell = { name: 'Break', farbe: 1, art: 'loop', sha256: SHA, beats: 4, bpm: 120, gain_db: 0 };
  p = fuehreListeAus(p, [{ befehl: 'zelle_setzen', spur_id: spuren[0].id, index: 2, zelle: cell },
    { befehl: 'zelle_setzen', spur_id: spuren[1].id, index: 1, zelle: cell }]).projekt;
  const z = { p, uhr: { beat: 9, bpm: 120, mono_ns: 0 }, lauf: {}, ereignisse: [], regler: {}, voice: voice(o), ki: false, quelle: 'andreas', ns: 1_000_000 };
  if (o.voice) z.voice = o.voice;   // the real pre-listener on a double of the player
  z.uhr.mono_ns = z.ns;
  const ctx = { quelle: () => z.quelle, kiGestoppt: () => z.ki, verteile: (e) => z.ereignisse.push(e), log: () => {} };
  z.bereich = new CueBereich(ctx, {
    vorhoeren: z.voice, uhr: () => z.uhr, jetztNs: () => z.ns, proTakt: () => 4, projekt: () => z.p, regler: (x) => z.regler[x], arbeitsordner: () => dir,
    cache: new CueCache(path.join(dir, 'cue')), loopLauf: (track) => z.lauf[track] ?? null, maschineLauf: () => z.maschine ?? null,
    maschineKopie: () => z.kopie, pollMs: 10, rubberband: o.rubberband, render: o.render });
  t.after(() => z.bereich.ende());
  z.cue = (d) => z.bereich.anfrage(d);
  z.stand = () => z.bereich.stand().j.cue;
  return z;
}

test('a loop cell: looped on the next bar, at the live tempo; the state says waiting, then playing', async (t) => {
  const z = setup(t);
  const a = await z.cue({ loop: { track: 1, zelle: 2 } });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.ok, true);
  assert.equal(a.j.cue.phase, 'waiting');
  assert.deepEqual(a.j.cue.ziel, { loop: { track: 1, zelle: 2 } });
  assert.equal(a.j.cue.name, 'Break');
  assert.ok(Math.abs(a.j.pegel.peak_db - 20 * Math.log10(0.25)) < 0.1);
  const s = z.voice.log.at(-1);
  assert.equal(s.art, 'spiele');
  assert.equal(s.e.typ, 'loop');
  // the pre-listener blends the last pass into what follows the loop end: the file holds the loop start there, so the file end is never the loop end
  assert.equal(s.e.loop_to_s, bar(120) / 48000);
  assert.equal(leseWavF32(s.e.pfad).frames, bar(120) + 64);
  assert.equal(s.ns, z.ns + 1.5e9, 'beat 9 at 120 bpm: the bar at beat 12 is 1.5 s away');
  assert.equal(s.ab, 0, 'a new CUE starts at the top of the loop');
  z.ns += 2e9;
  await bis(() => z.stand()?.phase === 'playing');
  assert.deepEqual(z.ereignisse.map((e) => e.a === 'cue' && (e.f?.phase ?? null)), ['rendering', 'waiting', 'playing']);
});

test('the same CUE again changes nothing, {aus} stops, another CUE replaces', async (t) => {
  const z = setup(t);
  await z.cue({ loop: { track: 1, zelle: 2 } });
  await z.cue({ loop: { track: 1, zelle: 2 } });
  assert.equal(z.voice.log.filter((x) => x.art === 'spiele').length, 1);
  await z.cue({ loop: { track: 2, zelle: 1 } });
  assert.deepEqual(z.voice.log.map((x) => x.art), ['spiele', 'stoppe', 'spiele']);
  const a = await z.cue({ aus: true });
  assert.deepEqual(a.j, { ok: true, cue: null });
  assert.equal(z.voice.log.at(-1).art, 'stoppe');
  assert.equal(z.stand(), null);
  assert.equal(z.ereignisse.at(-1).f, null);
});

test('no headphones: a clear sentence, nothing starts; an empty cell and a stopped agent are refused', async (t) => {
  const z = setup(t, { kopf: false });
  const a = await z.cue({ loop: { track: 1, zelle: 2 } });
  assert.equal(a.code, 409);
  assert.equal(a.j.grund, 'kein_kopfhoerer');
  assert.equal(a.j.text, 'No headphone output: the cue of the mixer is not connected to any device. Nothing was started.');
  assert.equal(z.voice.log.length, 0);
  assert.equal(z.stand(), null);
  z.voice.kopf = true;
  assert.equal((await z.cue({ loop: { track: 1, zelle: 7 } })).j.grund, 'zelle_leer');
  z.quelle = 'cypher'; z.ki = true;
  assert.equal((await z.cue({ loop: { track: 1, zelle: 2 } })).j.grund, 'ki_gestoppt');
  assert.equal((await z.cue({ loop: { track: 1 } })).code, 400);
  assert.equal((await z.cue({})).code, 400);
  assert.equal(z.voice.log.length, 0);
});

test('the real start of the cell ends its CUE; a cell that already plays can be cued and only a new start ends it', async (t) => {
  const z = setup(t);
  await z.cue({ loop: { track: 1, zelle: 2 } });
  z.lauf[1] = { zelle: null, ab_beat: 0, wartend: { zelle: 2, ab_beat: 16 } };
  await bis(() => z.stand() === null);
  assert.equal(z.voice.log.at(-1).art, 'stoppe');
  // now it plays: cue it, it stays
  z.lauf[1] = { zelle: 2, ab_beat: 16, wartend: null };
  await z.cue({ loop: { track: 1, zelle: 2 } });
  await warte(60);
  assert.ok(z.stand(), 'the run that was there when the CUE began is no start');
  z.lauf[1] = { zelle: null, ab_beat: 0, wartend: null };
  await warte(40);
  assert.ok(z.stand(), 'stopping the cell is no start either');
  z.lauf[1] = { zelle: 2, ab_beat: 40, wartend: null };
  await bis(() => z.stand() === null);
});

test('someone else takes the voice: the CUE state goes without stopping them', async (t) => {
  const z = setup(t);
  await z.cue({ loop: { track: 1, zelle: 2 } });
  z.voice.neuerKlick();
  await bis(() => z.stand() === null);
  assert.ok(!z.voice.log.some((x) => x.art === 'stoppe'));
});

// a newer preview takes the click number when its request arrives and replaces the sound only once it has loaded: until then it can render for
// seconds, and it can fail. The loop of the CUE must not be left sounding in the headphones with no CUE that could stop it.
function klient() {
  const k = new EventEmitter();
  k.spielt = false;
  k.starte = async () => {};
  k.laden = (pfad) => setImmediate(() => (pfad.endsWith('broken.wav') ? k.emit('fehler', `cannot load ${pfad}`) : k.emit('geladen', { pfad, dauer_s: 4 })));
  k.play = k.playUm = () => { k.spielt = true; };
  k.pause = () => { k.spielt = false; };
  k.springe = k.loop = k.loopAus = () => {};
  k.geschaetztePosition = () => 0;
  k.stoppe = async () => {};
  return k;
}
async function cued(t) {
  const k = klient();
  const v = new Vorhoeren({ kopfhoererDa: async () => true, kernNurCue: () => true, klient: () => k, ohneKanten: true, kantenDatei: '/nonexistent', instanz: '' });
  const z = setup(t, { voice: v });
  assert.equal((await z.cue({ loop: { track: 1, zelle: 2 } })).code, 200);
  assert.equal(k.spielt, true);
  return { z, v, k };
}

test('a newer preview that fails: the CUE goes and its loop goes quiet', async (t) => {
  const { z, v, k } = await cued(t);
  await assert.rejects(v.spiele({ pfad: '/x/broken.wav', typ: 'oneshot', sha: 'x', bpm: null }));
  await bis(() => z.stand() === null);
  assert.equal(k.spielt, false, 'the loop still sounds');
  assert.equal((await v.stand()).spielt, false);
});

test('CUE off while a newer preview still renders stops the loop, and that preview may still play', async (t) => {
  const { z, v, k } = await cued(t);
  const klick = v.neuerKlick();
  await z.cue({ aus: true });
  assert.equal(k.spielt, false, 'the loop still sounds');
  await v.spiele({ pfad: '/x/preset.wav', typ: 'oneshot', sha: 'preset', bpm: null }, klick);
  assert.equal(k.spielt, true);
});

test('a newer preview that has replaced the loop plays on', async (t) => {
  const { z, v, k } = await cued(t);
  await v.spiele({ pfad: '/x/other.wav', typ: 'oneshot', sha: 'other', bpm: null });
  await bis(() => z.stand() === null);
  assert.equal(k.spielt, true);
});

// a CUE of the loop cell that plays (started on beat 12, the clock now past it), re-pitched so that no rubberband is needed
async function playing(t, o = {}) {
  const z = setup(t, o);
  z.p.spuren.find((s) => s.zellen).zellen[1].keylock = false;
  await z.cue({ loop: { track: 1, zelle: 2 } });
  z.ns += 2e9; z.uhr = { beat: 13, bpm: 120, mono_ns: z.ns };
  await bis(() => z.stand()?.phase === 'playing');
  return z;
}
const handovers = (z) => z.voice.log.filter((x) => x.art === 'uebergib');
const change = (z, befehl) => { z.p = fuehreListeAus(z.p, [befehl]).projekt; };
const track = (z, n) => z.p.spuren.filter((s) => s.zellen)[n - 1];

test('a new tempo: rendered again and handed over on a bar at the same place of the loop', { timeout: 30000 }, async (t) => {
  const z = await playing(t);
  z.uhr = { beat: 13, bpm: 150, mono_ns: z.ns };
  await bis(() => handovers(z).length === 1);
  const u = handovers(z)[0];
  assert.equal(leseWavF32(u.e.pfad).frames, bar(150) + 64);
  assert.equal(u.e.loop_to_s, bar(150) / 48000);
  assert.equal(u.ns, Math.round(z.ns + (3 * 60 / 150) * 1e9), 'the next bar, beat 16');
  assert.equal(u.ab, 0, 'beat 16 is one whole loop after beat 12');
  await bis(() => z.stand().bpm === 150);
});

// 128 to 128.55 (0.4 %) left alone would run 400 ms off in 80 s
test('a small tempo change renders again too; the jitter of a clock does not', async (t) => {
  const z = await playing(t);
  z.uhr = { beat: 13, bpm: 120.005, mono_ns: z.ns };
  await warte(60);
  assert.equal(handovers(z).length, 0, 'under 0.01 bpm: nothing');
  z.uhr = { beat: 13, bpm: 120.5, mono_ns: z.ns };
  await bis(() => handovers(z).length === 1);
});

// a second handover would pause the only sounding voice while the new one still waits for its bar
test('a tempo step while the handover waits for its bar: nothing new until the bar has come', async (t) => {
  const z = await playing(t);
  z.uhr = { beat: 13, bpm: 130, mono_ns: z.ns };
  await bis(() => handovers(z).length === 1 && z.stand().bpm === 130);
  z.uhr = { beat: 13, bpm: 140, mono_ns: z.ns };
  await warte(80);
  assert.equal(handovers(z).length, 1, 'the first handover has not happened yet');
  z.ns = handovers(z)[0].ns + 1e6; z.uhr = { beat: 16, bpm: 140, mono_ns: z.ns };
  await bis(() => handovers(z).length === 2);
  await bis(() => z.stand().bpm === 140);
});

test('a tempo step before the first bar of a CUE waits for that bar too', async (t) => {
  const z = setup(t);
  z.p.spuren.find((s) => s.zellen).zellen[1].keylock = false;
  await z.cue({ loop: { track: 1, zelle: 2 } });
  z.uhr = { beat: 9, bpm: 140, mono_ns: z.ns };
  await warte(80);
  assert.equal(handovers(z).length, 0);
});

test('the cued cell is emptied: the CUE ends', async (t) => {
  const z = await playing(t);
  change(z, { befehl: 'zelle_setzen', spur_id: track(z, 1).id, index: 2, zelle: null });
  await bis(() => z.stand() === null);
  assert.equal(z.voice.log.at(-1).art, 'stoppe');
});

test('the cued cell is replaced or changed: computed again and handed over; another change of the project is not', async (t) => {
  const z = await playing(t);
  change(z, { befehl: 'zelle_setzen', spur_id: track(z, 3).id, index: 1, zelle: { name: 'Other', farbe: 2, art: 'loop', sha256: SHA, beats: 4, bpm: 120, gain_db: 0 } });
  await warte(80);
  assert.equal(handovers(z).length, 0, 'another cell: the same sound');
  change(z, { befehl: 'zelle_aendern', spur_id: track(z, 1).id, index: 2, gain_db: -6, name: 'Break low' });
  await bis(() => handovers(z).length === 1);
  const d = leseWavF32(handovers(z)[0].e.pfad).daten;
  assert.ok(Math.abs(d[0] - 0.25 * 10 ** (-6 / 20)) < 1e-4, 'the new content');
  await bis(() => z.stand()?.name === 'Break low');
  assert.ok(!z.voice.log.some((x) => x.art === 'stoppe'), 'without a gap');
});

test('a cell replaced by a one-shot: the loop is over, the CUE ends', async (t) => {
  const z = await playing(t);
  change(z, { befehl: 'zelle_setzen', spur_id: track(z, 1).id, index: 2, zelle: { name: 'Hit', farbe: 2, art: 'einmal', sha256: SHA, gain_db: 0 } });
  await bis(() => z.stand() === null);
});

test('a full disk: a sentence, not the error of the system', async (t) => {
  const render = async () => { throw Object.assign(new Error('ENOSPC: no space left on device, open'), { code: 'ENOSPC' }); };
  const z = setup(t, { render });
  z.p = fuehreListeAus(z.p, [{ befehl: 'seq_anlegen', platz: 2 }]).projekt;
  const gruppe = z.p.gruppen.find((g) => g.seq).id;
  z.p = fuehreListeAus(z.p, [{ befehl: 'seq_folge_neu', gruppe_id: gruppe, name: 'kick', geraet: { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} } }]).projekt;
  const spur = z.p.spuren.find((s) => s.name === 'kick');
  spur.clips[0].noten = [{ id: 'n1', beat: 0, laenge: 1, ton: 36, vel: 100 }];
  const a = await z.cue({ seq: { platz: 2, spur_id: spur.id } });
  assert.equal(a.code, 507, JSON.stringify(a.j));
  assert.equal(a.j.grund, 'speicher_voll');
  assert.equal(a.j.text, 'No space left on the disk for the preview. Nothing was started.');
  assert.equal(z.stand(), null);
});

test('a SEQ pattern: the start of the pattern (unmuted) ends the CUE', async (t) => {
  const render = async (x) => {
    const n = Math.round((x.bisBeat * 60 / x.projekt.tempo_bpm) * 48000);
    const { wavKopf } = await import('../project/recording.ts');
    const d = Buffer.alloc(n * 8); for (let i = 0; i < n * 2; i++) d.writeFloatLE(0.1, i * 4);
    fs.mkdirSync(path.dirname(x.ziel), { recursive: true }); fs.writeFileSync(x.ziel, Buffer.concat([wavKopf(n), d]));
    return { datei: x.ziel, frames: n, spitze_db: -20, rms_db: -20 };
  };
  const z = setup(t, { render });
  z.p = fuehreListeAus(z.p, [{ befehl: 'seq_anlegen', platz: 2 }]).projekt;
  const gruppe = z.p.gruppen.find((g) => g.seq).id;
  z.p = fuehreListeAus(z.p, [{ befehl: 'seq_folge_neu', gruppe_id: gruppe, name: 'kick', geraet: { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: {} } }]).projekt;
  const spur = z.p.spuren.find((s) => s.name === 'kick');
  spur.mute = true;
  spur.clips[0].noten = [{ id: 'n1', beat: 0, laenge: 1, ton: 36, vel: 100 }];
  const a = await z.cue({ seq: { platz: 2, spur_id: spur.id } });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.cue.name, 'kick');
  spur.mute = false;
  await bis(() => z.stand() === null);
  assert.equal(z.voice.log.at(-1).art, 'stoppe');
  assert.equal((await z.cue({ seq: { platz: 2, spur_id: 'nope' } })).j.grund, 'spur_unbekannt');
  // cued again (muted): edited notes are computed again, a deleted pattern ends the CUE
  spur.mute = true;
  await z.cue({ seq: { platz: 2, spur_id: spur.id } });
  z.ns += 3e9; z.uhr = { beat: 17, bpm: 120, mono_ns: z.ns };
  await bis(() => z.stand()?.phase === 'playing');
  const q = structuredClone(z.p); q.rev += 1;
  q.spuren.find((s) => s.id === spur.id).clips[0].noten = [{ id: 'n1', beat: 2, laenge: 1, ton: 40, vel: 100 }];
  z.p = q;
  await bis(() => z.voice.log.filter((x) => x.art === 'uebergib').length === 1);
  z.ns += 3e9; z.uhr = { beat: 23, bpm: 120, mono_ns: z.ns };
  z.p = fuehreListeAus(z.p, [{ befehl: 'spur_loeschen', spur_id: spur.id }]).projekt;
  await bis(() => z.stand() === null);
  assert.equal(z.voice.log.at(-1).art, 'stoppe');
});

test('a machine pattern: rendered from the box copy, a launch of that pattern ends it; an empty pattern is refused', async (t) => {
  const aufrufe = [];
  const render = async (x) => {
    aufrufe.push(x);
    const n = Math.round((x.bisBeat * 60 / x.projekt.tempo_bpm) * 48000);
    const { wavKopf } = await import('../project/recording.ts');
    const d = Buffer.alloc(n * 8); for (let i = 0; i < n * 2; i++) d.writeFloatLE(0.1, i * 4);
    fs.mkdirSync(path.dirname(x.ziel), { recursive: true }); fs.writeFileSync(x.ziel, Buffer.concat([wavKopf(n), d]));
    return { datei: x.ziel, frames: n, spitze_db: -20, rms_db: -20 };
  };
  const z = setup(t, { render });
  const zelle = { id: 'c', name: 'A', farbe: 0, art: 'midi', laenge_beats: 8, noten: [{ id: 'n', beat: 0, laenge: 0.25, ton: 36, vel: 100 }] };
  const mz = (i) => { const a = Array(16).fill(null); a[i] = zelle; return a; };
  z.kopie = { name: 'cue', werkbank: { schema: 1 }, tempo_bpm: 128, taktart: [4, 4], loop: { an: true, von_beat: 0, bis_beat: 16 },
    gruppen: [{ id: 'g', maschine: { typ: 'rb338' } }],
    spuren: [{ id: 'u1', ausgang: { art: 'gruppe', id: 'g' }, mzellen: mz(2) }, { id: 'u2', ausgang: { art: 'gruppe', id: 'g' }, mzellen: mz(2) }] };
  const a = await z.cue({ maschine: { platz: 1, muster: 3, spur: 2 } });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.cue.beats, 8);
  assert.deepEqual(aufrufe[0].maschinenLauf, { muster: 3 });
  assert.equal(aufrufe[0].projekt.spuren[0].mzellen[2], null, 'the other unit is silent');
  assert.ok(aufrufe[0].projekt.spuren[1].mzellen[2]);
  z.maschine = { muster: 3, ab_beat: 32, wartend: null };
  await bis(() => z.stand() === null);
  assert.equal((await z.cue({ maschine: { platz: 1, muster: 5 } })).j.grund, 'muster_leer');
  // cued again; the same call after a knob was turned (the project is unchanged) plays what the machine sounds like now
  z.maschine = null;
  await z.cue({ maschine: { platz: 1, muster: 3 } });
  z.ns += 5e9; z.uhr = { beat: 20, bpm: 120, mono_ns: z.ns };
  await bis(() => z.stand()?.phase === 'playing');
  await z.cue({ maschine: { platz: 1, muster: 3 } });
  assert.equal(z.voice.log.filter((x) => x.art === 'uebergib').length, 0, 'nothing changed: left running');
  z.kopie = structuredClone(z.kopie);
  z.kopie.spuren[0].geraet = { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: { cutoff: 0.9 } };
  assert.equal((await z.cue({ maschine: { platz: 1, muster: 3 } })).j.ok, true);
  assert.equal(z.voice.log.filter((x) => x.art === 'uebergib').length, 1);
  // the pattern is cleared: the CUE ends
  z.ns += 5e9; z.uhr = { beat: 30, bpm: 120, mono_ns: z.ns };
  z.kopie = structuredClone(z.kopie);
  for (const s of z.kopie.spuren) s.mzellen[2] = null;
  z.p = { ...z.p, rev: z.p.rev + 1 };
  await bis(() => z.stand() === null);
  assert.equal(z.voice.log.at(-1).art, 'stoppe');
});
