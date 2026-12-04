// TAKT voice S1 T4: the demo tool (16 one-shots from a catalog stand-in -> 16 derived graphs -> one project with 16 TAKT tracks and a 1-bar beat).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { baueKatalog } from './support/catalog.mjs';
import { schreibeWav } from './support/sprache_audio.mjs';
import { Katalog } from '../catalog.ts';
import { Projekte } from '../project/storage.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { MAX_BK_SPUREN } from '../project/model_types.ts';
import { pfadeVon } from '../devices_parameter.ts';
import { ROLLEN, baue, main, waehle } from '../tool/bar_demo.ts';

const wurzeln = [];
after(() => { for (const r of wurzeln) fs.rmSync(r, { recursive: true, force: true }); });

// instrument -> file names (the name filters of the roles must find their rows; the rest falls back to the lowest unused sha)
const BESTAND = {
  kick: ['Kick A', 'Kick Soft', 'Kick B'], snare: ['Snare A', 'Snare B'], clap: ['Clap A'],
  hihat: ['ClosedHH 1', 'OpenHH 1', 'Hat C'], ride: ['Ride A'], crash: ['Crash A'], tom: ['Tom A', 'Tom B'],
  perc: ['Perc A', 'Perc B', 'Perc C', 'Perc D'], bass: ['Bass A'], synth: ['Synth A'], fx: ['FX A'],
};

function umgebung(t, ohne = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'takt-t4-'));
  wurzeln.push(root);
  const bk = path.join(root, 'bk'), sampler = path.join(root, 'sampler'), proj = path.join(root, 'projekte'), daten = path.join(root, 'daten');
  fs.mkdirSync(path.join(bk, 'panels'), { recursive: true });
  fs.mkdirSync(sampler);
  const P = pfadeVon();
  fs.copyFileSync(path.join(P.beispiele, 'takt-stimme.json'), path.join(bk, 'takt-stimme.json'));
  fs.copyFileSync(path.join(P.paneele, 'takt-stimme.json'), path.join(bk, 'panels', 'takt-stimme.json'));
  const zeilen = [];
  let n = 1;
  for (const [instrument, namen] of Object.entries(BESTAND)) {
    if (ohne.includes(instrument)) continue;
    for (const name of namen) {
      const pfad = path.join(daten, instrument, `${name}.wav`);
      const x = new Float32Array(4800 * 2).map((_, i) => 0.4 * Math.sin(i / 5) * (1 - i / 9600));   // 0.1 s stereo
      schreibeWav(pfad, x);
      zeilen.push({ n: n++, typ: 'oneshot', instrument, name, pfad, dauer_s: 0.1 });
    }
  }
  const katalog = baueKatalog(path.join(root, 'katalog'), zeilen);
  const alt = { bk: process.env.CYPHERDJ_BK_ORDNER, sampler: process.env.CYPHERDJ_SAMPLER, kat: process.env.CYPHERDJ_KATALOG, inst: process.env.CYPHERDJ_INSTANZ };
  process.env.CYPHERDJ_BK_ORDNER = bk; process.env.CYPHERDJ_SAMPLER = sampler; process.env.CYPHERDJ_KATALOG = katalog;
  t.after(() => {
    for (const [k, v] of [['CYPHERDJ_BK_ORDNER', alt.bk], ['CYPHERDJ_SAMPLER', alt.sampler], ['CYPHERDJ_KATALOG', alt.kat], ['CYPHERDJ_INSTANZ', alt.inst]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });
  return { root, bk, sampler, proj, katalog };
}
const liste = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { recursive: true }).sort() : null);
const pfade = (k) => (sha) => k.eintrag(sha)?.pfad ?? null;

test('a run writes 16 tk graphs and one project with 16 tracks, the table notes, loop 0..4 and tempo 128', (t) => {
  const u = umgebung(t);
  const k = new Katalog(u.katalog);
  const { wahl, fehlt } = waehle(k);
  assert.equal(fehlt.length, 0);
  assert.equal(wahl.length, 16);
  assert.equal(new Set(wahl.map((w) => w.sha)).size, 16, 'never the same sha twice');
  const r = baue(k, wahl, 'TAKT demo', u.proj, pfade(k));
  assert.equal(r.zeilen.length, 16);
  const tk = fs.readdirSync(u.bk).filter((f) => /^tk-.*\.json$/.test(f));
  assert.equal(tk.length, 16);
  for (const f of tk) {
    const g = JSON.parse(fs.readFileSync(path.join(u.bk, f), 'utf8'));
    const takt = g.knoten.filter((x) => x.art === 'takt');
    assert.equal(takt.length, 1, `${f}: one takt node, built from the light base`);
    assert.equal(g.knoten.filter((x) => x.art === 'sampler').length, 0);
    assert.ok(fs.existsSync(path.join(u.bk, 'samples', takt[0].datei)), `${f}: ${takt[0].datei}`);
    assert.ok(takt[0].grenzen.length >= 2, `${f}: slice table`);
  }
  const p = new Projekte(u.proj).lies(r.slug);
  assert.equal(p.tempo_bpm, 128);
  assert.deepEqual(p.loop, { an: true, von_beat: 0, bis_beat: 4 });
  assert.equal(p.spuren.length, 16);
  assert.ok(p.spuren.length <= MAX_BK_SPUREN);
  ROLLEN.forEach((rolle, i) => {
    const s = p.spuren[i];
    assert.equal(s.name, rolle.name);
    assert.equal(s.art, 'instrument');
    assert.equal(s.geraet.name, 'bk');
    assert.match(s.geraet.graph, /^tk-/);
    assert.equal(s.clips.length, 1);
    assert.equal(s.clips[0].noten.length, rolle.schritte.length, rolle.name);
    assert.equal(s.clips[0].start_beat, 0);
    assert.equal(s.clips[0].laenge_beats, 4);
    assert.equal(s.clips[0].loop_beats, 4);
  });
  assert.equal(p.spuren[0].clips[0].noten.length, 4);
  assert.deepEqual(p.spuren[13].clips[0].noten.map((x) => x.ton), [48, 48, 55, 51]);
  assert.equal(p.spuren[4].clips[0].noten.length, 12);
  assert.equal(p.spuren[1].geraet.graph !== p.spuren[0].geraet.graph, true);
});

test('the name filters pick the matching one-shot, the rest the lowest unused sha', (t) => {
  const u = umgebung(t);
  const k = new Katalog(u.katalog);
  const { wahl } = waehle(k);
  const datei = (n) => wahl.find((w) => w.rolle.name === n).datei;
  assert.equal(datei('Kick ghost'), 'Kick Soft.wav');
  assert.equal(datei('Closed hat'), 'ClosedHH 1.wav');
  assert.equal(datei('Open hat'), 'OpenHH 1.wav');
});

test('two runs on the same catalog pick the same 16 shas', (t) => {
  const u = umgebung(t);
  const a = waehle(new Katalog(u.katalog)).wahl.map((w) => w.sha);
  const b = waehle(new Katalog(u.katalog)).wahl.map((w) => w.sha);
  assert.deepEqual(a, b);
  assert.equal(a.length, 16);
});

test('a catalog without a clap exits 2 and leaves the graph folder, sampler folder and project root unchanged', (t) => {
  const u = umgebung(t, ['clap']);
  process.env.CYPHERDJ_INSTANZ = 't';   // the project root of the tool is then /dev/shm/cypherdj-t/projekte: compared before and after
  const wurzel = '/dev/shm/cypherdj-t/projekte';
  const vorher = [liste(u.bk), liste(u.sampler), liste(wurzel)];
  const fehler = [];
  const code = main([], () => {}, (z) => fehler.push(z));
  assert.equal(code, 2);
  assert.ok(fehler.some((z) => z.includes('Clap')), fehler.join('\n'));
  assert.deepEqual([liste(u.bk), liste(u.sampler), liste(wurzel)], vorher);
});

test('--trocken prints 16 picks and writes nothing', (t) => {
  const u = umgebung(t);
  const vorher = [liste(u.bk), liste(u.sampler)];
  const aus = [];
  assert.equal(main(['--trocken'], (z) => aus.push(z), () => {}), 0);
  assert.equal(aus.length, 16);
  assert.deepEqual([liste(u.bk), liste(u.sampler)], vorher);
});

test('the voice takt-stimme is playable in today\'s SEQ deck (seq_anlegen, seq_folge_neu)', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'takt-t4-seq-'));
  wurzeln.push(root);
  const store = new Projekte(root);
  const { slug } = store.lege('seq test', { live: true });
  let p = store.lies(slug);
  p = fuehreListeAus(p, [{ befehl: 'seq_anlegen', platz: 1 }]).projekt;
  const gruppe = p.plaetze[0].gruppe;
  const r = fuehreListeAus(p, [{ befehl: 'seq_folge_neu', gruppe_id: gruppe, name: 'TAKT', geraet: { art: 'intern', name: 'bk', graph: 'takt-stimme' },
    noten: [{ beat: 0, laenge: 0.25, ton: 60, vel: 100 }] }]);
  const spur = r.projekt.spuren.find((s) => s.name === 'TAKT');
  assert.equal(spur.geraet.graph, 'takt-stimme');
  assert.equal(spur.clips[0].noten.length, 1);
});

// level choice: injected peak function keyed by file name, over a catalog of kicks
function kickKatalog(t, namen) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'takt-pegel-'));
  wurzeln.push(root);
  const zeilen = namen.map((name, i) => {
    const pfad = path.join(root, 'daten', `${name}.wav`);
    schreibeWav(pfad, new Float32Array(4800 * 2).map((_, j) => 0.3 * Math.sin(j / 5)));
    return { n: i + 1, typ: 'oneshot', instrument: 'kick', name, pfad, dauer_s: 0.1 };
  });
  return new Katalog(baueKatalog(path.join(root, 'katalog'), zeilen));
}
const KICK = [ROLLEN[0]];
const dbVon = (tab) => (pfad) => tab[path.basename(pfad, '.wav')];

test('level: the first candidate is quiet (-30 dB), the second loud (-3 dB): the loud one is picked', (t) => {
  const k = kickKatalog(t, ['Kick Q', 'Kick L']);
  // the sha order decides which is first; make whichever comes first quiet
  const { wahl: ohne } = waehle(k, KICK, () => 0);
  const erste = ohne[0].datei.replace('.wav', ''), zweite = erste === 'Kick Q' ? 'Kick L' : 'Kick Q';
  const { wahl } = waehle(k, KICK, dbVon({ [erste]: -30, [zweite]: -3 }));
  assert.equal(wahl[0].datei, `${zweite}.wav`);
  assert.equal(wahl[0].peak_db, -3);
});

test('level: all candidates quiet: the loudest is picked', (t) => {
  const k = kickKatalog(t, ['Kick A', 'Kick B', 'Kick C']);
  const { wahl } = waehle(k, KICK, dbVon({ 'Kick A': -30, 'Kick B': -20, 'Kick C': -25 }));
  assert.equal(wahl[0].datei, 'Kick B.wav');
  assert.equal(wahl[0].peak_db, -20);
});

test('level: a low velocity name (V12) sorts behind an equally loud one', (t) => {
  const k = kickKatalog(t, ['Kick V12', 'Kick Plain']);
  const { wahl } = waehle(k, KICK, () => -6);
  assert.equal(wahl[0].datei, 'Kick Plain.wav');
});

test('level: the real peak measurement reads the decoded audio (0.3 full scale is about -10.5 dB)', (t) => {
  const k = kickKatalog(t, ['Kick Real']);
  const { wahl } = waehle(k, KICK);
  assert.ok(Math.abs(wahl[0].peak_db - 20 * Math.log10(0.3)) < 0.5, String(wahl[0].peak_db));
});

test('--trocken prints the peak in dB as the last column', (t) => {
  umgebung(t);
  const aus = [];
  assert.equal(main(['--trocken'], (z) => aus.push(z), () => {}), 0);
  for (const z of aus) assert.match(z, /\t-?\d+\.\d dB$/);
});
