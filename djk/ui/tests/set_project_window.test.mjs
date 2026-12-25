// Set to project, a part of the set: the window of POST /mitschnitt/projekt (von_s, takte, marke), the state at its start, the faders of the places and the
// knobs of the machines as lanes, the muted track LIVE cut from the recording, S on LIVE, and the export limit.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Projekte } from '../project/storage.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { livePlayer } from './support/project.mjs';
import { pruefeProjekt } from '../project/model_check_project.ts';
import { setProjekt } from '../areas/mitschnitt/set_project_route.ts';
import { ProjFehler } from '../areas/proj/session_helpers.ts';
import { fensterAus, LIMITER_VORHALT } from '../project/set_project_window.ts';
import { wavKopf } from '../project/recording.ts';
import { pultContainerPfad } from '../../contract/pult.ts';

const BPM = 120, SPB = 24000;   // samples per beat
const rep = JSON.stringify;
const leer4 = () => [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }];
const zelle = (note) => ({ name: 'a', farbe: 3, art: 'midi', laenge_beats: 4, noten: [0, 1, 2, 3].map((b) => ({ beat: b, laenge: 0.25, ton: note, vel: 100 })) });
function liveProjekt() {
  let p = fuehreListeAus(livePlayer(leer4(), 'live'), [{ befehl: 'platz_setzen', platz: 3, typ: 'strudel' }, { befehl: 'strom_spur_neu', strom: 5 },
    { befehl: 'maschine_neu', platz: 1, typ: 'rb338' }]).projekt;
  const s = p.spuren.find((x) => x.mzellen !== undefined);
  p = fuehreListeAus(p, [{ befehl: 'maschine_zelle_setzen', spur_id: s.id, slot: 1, zelle: zelle(43) }]).projekt;
  return p;
}
const click = [200 * SPB + 100, 200 * SPB + 50_000];   // frames of the recording with a click: one in each segment
const segment = (frames, ab) => {
  const d = new Float32Array(frames * 2);
  for (const c of click) if (c >= ab && c < ab + frames) d[(c - ab) * 2] = 1;
  return Buffer.concat([wavKopf(frames), Buffer.from(d.buffer)]);
};

// beats 0..256 recorded from sample 0; the window of most tests starts at bar 51 (beat 200, second 100) and is 8 bars long
function aufbau(zeilen = [], { kopf = {} } = {}) {
  const wurzel = fs.mkdtempSync(path.join(os.tmpdir(), 'setfenster-'));
  const ordner = path.join(wurzel, 'rec'); fs.mkdirSync(ordner);
  const projekte = new Projekte(path.join(wurzel, 'projekte'));
  projekte.lege('live');
  const live = liveProjekt(), spur = live.spuren.find((x) => x.mzellen !== undefined);
  const stamm = path.join(ordner, 'set1'), frames = 256 * SPB, schnitt = 200 * SPB + 30_000;
  const lauf = { start_beat: 16, eintraege: [{ muster: 1, ab_beat: 16 }], fill: [] };
  fs.writeFileSync(`${stamm}.set.jsonl`, [
    { art: 'kopf', v: 1, zeit: 'x', datei: `${stamm}.wav`, uhr: { beat: 0, bpm: BPM, sample: 0 }, taktart: [4, 4], live: { slug: 'live', rev: 1 },
      stroeme: [{ strom: 5, text: 'note("<c3 e3>")', versatz: 0, von: 'cypher', bezeichnung: null, nr: 1, ab_beat: 0 }], graphen: { 'erz/5': 'bass1' },
      regler: {}, wirt: {}, kit: { name: 'minikit' }, maschinen: [{ platz: 1, typ: 'rb338', spuren: [{ spur: spur.id, nr: 1, werte: { cutoff: 0.2 } }], lauf }],
      ...kopf },
    ...zeilen.map((z) => (typeof z === 'function' ? z(spur.id) : z)),
    { art: 'ende', zeit: 'y', uhr: { beat: 256, bpm: BPM, sample: frames }, maschinen_verlauf: {} },
  ].map(rep).join('\n') + '\n');
  fs.writeFileSync(`${stamm}.wav.json`, rep({ ok: true, s0: 0, rate: 48000, frames }));
  fs.writeFileSync(`${stamm}-01.wav`, segment(schnitt, 0));
  fs.writeFileSync(`${stamm}-02.wav`, segment(frames - schnitt, schnitt));
  fs.writeFileSync(`${stamm}.segmente.json`, rep({ segmente: [{ datei: 'set1-01.wav', samples: schnitt }, { datei: 'set1-02.wav', samples: frames - schnitt }] }));
  fs.writeFileSync(`${stamm}.set.live.json`, rep(live));
  const o = { ordner: () => ordner, laeuft: () => false, projekte, projektOrdner: (s) => path.join(projekte.wurzelPfad, s), seriell: (f) => f() };
  const wandle = async (body) => {
    const r = await setProjekt(o, body);
    const p = projekte.lies(r.j.slug);
    assert.ok(!('fehler' in pruefeProjekt(JSON.parse(rep(p)))));
    return { j: r.j, p, ordner: o.projektOrdner(r.j.slug) };
  };
  return { o, wandle, spur };
}
const lanen = (x, ziel) => (x.automation ?? []).find((l) => l.ziel === ziel)?.punkte.map((q) => [q.beat, q.wert]);
const F = { datei: 'set1', von_s: 101, takte: 8 };

test('a window holds the pattern, the fader and the knob state from before it, and its rides as lanes', async () => {
  const grp = `${pultContainerPfad[2]}/fader`;
  const t = aufbau([
    { art: 'muster', beat: 64, strom: 5, nr: 2, text: 'note("g2")', versatz: 0 },
    { art: 'regler', beat: 70, pfad: grp, wert: -9, halter: '' },
    { art: 'regler', beat: 80, pfad: grp, wert: -6, halter: '' },
    (spur) => ({ art: 'maschine_wert', beat: 90, platz: 1, spur, nr: 1, werte: { cutoff: 0.4 } }),
    { art: 'regler', beat: 208, pfad: grp, wert: -3, halter: '' },
    (spur) => ({ art: 'maschine_wert', beat: 204, platz: 1, spur, nr: 1, werte: { cutoff: 0.8, decay: 0.3 } }),
    (spur) => ({ art: 'maschine_wert', beat: 212.5, platz: 1, spur, nr: 1, werte: { cutoff: 0.6 } }),
  ]);
  const { j, p } = await t.wandle(F);
  assert.equal(j.takte, 8, rep(j));
  assert.equal(j.versatz_s, 100);
  const strom = p.spuren.find((x) => x.art === 'instrument' && x.geraet?.name === 'bk');
  assert.equal(strom.clips[0].start_beat, 0);
  assert.ok(strom.clips[0].noten.length > 0 && strom.clips[0].noten.every((n) => n.ton === 43), 'the pattern that landed before the window');
  const gruppe = p.gruppen.find((g) => g.name === 'Streams');
  assert.equal(gruppe.fader_db, -6);
  assert.deepEqual(lanen(gruppe, 'fader'), [[0, -6], [8, -3]]);
  const rb = p.spuren.find((x) => x.name === 'RB1');
  assert.deepEqual(lanen(rb, 'geraet.cutoff'), [[0, 0.4], [4, 0.8], [12.5, 0.6]], rep(j.hinweise));
  assert.ok(j.hinweise.some((h) => /RB1 decay/.test(h)), rep(j.hinweise));
});

test('LIVE is the recording of the window, muted, cut across both segments and read the limiter delay late', async () => {
  const t = aufbau();
  const { p, ordner } = await t.wandle(F);
  const s = p.spuren.find((x) => x.name === 'LIVE');
  assert.ok(s && s.mute && !s.solo && !s.ausgang);
  const c = s.clips[0];
  assert.deepEqual([c.start_beat, c.laenge_beats, c.offset_s, c.warp], [0, 32, 0, undefined]);
  const roh = fs.readFileSync(path.join(ordner, c.quelle.pfad_hinweis));
  assert.equal(roh.length, 58 + 32 * SPB * 8);
  const treffer = [];
  for (let i = 0; i < 32 * SPB; i++) if (roh.readFloatLE(58 + i * 8) !== 0) treffer.push(i);
  assert.deepEqual(treffer, [100 - LIMITER_VORHALT, 50_000 - LIMITER_VORHALT]);
});

test('S on LIVE takes its mute off and releasing it puts it back; no other track changes its mute', async () => {
  const { p } = await aufbau().wandle(F);
  const live = p.spuren.find((x) => x.name === 'LIVE'), rb = p.spuren.find((x) => x.name === 'RB1');
  const an = fuehreListeAus(p, [{ befehl: 'spur_aendern', spur_id: live.id, solo: true }]).projekt;
  assert.deepEqual([an.spuren.find((x) => x.id === live.id).mute, an.spuren.find((x) => x.id === live.id).solo], [false, true]);
  const aus = fuehreListeAus(an, [{ befehl: 'spur_aendern', spur_id: live.id, solo: false }]).projekt;
  assert.deepEqual([aus.spuren.find((x) => x.id === live.id).mute, aus.spuren.find((x) => x.id === live.id).solo], [true, false]);
  const andere = fuehreListeAus(p, [{ befehl: 'spur_aendern', spur_id: rb.id, solo: true }]).projekt;
  assert.equal(andere.spuren.find((x) => x.id === rb.id).mute, rb.mute);
});

test('a mark centres the window on itself; without a window the whole set converts and gets no LIVE track', async () => {
  const t = aufbau([{ art: 'marke', beat: 130, text: 'good' }]);
  const m = await t.wandle({ datei: 'set1', marke: -1, takte: 16 });
  assert.equal(m.j.takte, 16);
  assert.equal(m.j.versatz_s, 128 * SPB / 48000, 'the 16 bar line nearest to the start of a window centred on beat 130');
  const alles = await t.wandle({ datei: 'set1' });
  assert.equal(alles.j.takte, 64);
  assert.ok(!alles.p.spuren.some((x) => x.name === 'LIVE'));
});

test('the runs come from the run lines of the journal: LIFE and rows add up over the lines', async () => {
  const lauf = { start_beat: 16, eintraege: [{ muster: 1, ab_beat: 16 }], fill: [], stopp_beat: 208 };
  const t = aufbau([{ art: 'maschine_lauf', beat: 208, platz: 1, lauf }]);
  const { p } = await t.wandle(F);
  const rb = p.spuren.find((x) => x.name === 'RB1');
  assert.ok(rb.clips.length > 0 && rb.clips.every((c) => c.start_beat + c.laenge_beats <= 8 + 1e-9), rep(rb.clips.map((c) => [c.start_beat, c.laenge_beats])));
});

test('the window: its place follows the clock lines, its length defaults to eight minutes, and it refuses what it cannot place', () => {
  const kopf = { uhr: { beat: 0, bpm: 127, sample: 0 } };
  const rate = 48000, frames = 3600 * rate;
  const datei = { s0: 0, rate, frames };
  const f = fensterAus(kopf, [], null, datei, 4, { von_s: 60 });
  assert.deepEqual([f.takte, f.bpm], [256, 127]);
  // 60 s at 120, then 140: second 90 is beat 120 + 70 = 190, its bar starts at 188
  const tempo = [{ art: 'uhr', beat: 120, bpm: 140, sample: 60 * rate }];
  const g = fensterAus({ uhr: { beat: 0, bpm: 120, sample: 0 } }, tempo, null, datei, 4, { von_s: 90, takte: 8 });
  assert.deepEqual([g.B0, g.bpm], [188, 140]);
  assert.equal(g.frame_von - LIMITER_VORHALT, Math.round(60 * rate + 68 * 60 / 140 * rate));
  const grund = (w, zeilen = tempo) => { try { fensterAus({ uhr: { beat: 0, bpm: 120, sample: 0 } }, zeilen, null, datei, 4, w); } catch (e) { return e.grund; } return null; };
  assert.equal(grund({ von_s: 50, takte: 16 }), 'fenster_tempo');
  assert.equal(grund({ von_s: 90, takte: 8 }, [...tempo, { art: 'neustart', beat: 2 }]), 'fenster_neustart');
  assert.equal(grund({ marke: 1 }), 'keine_marke');
  assert.equal(grund({ von_s: 4000 }), 'argument_ungueltig');
});

test('the route refuses bad window fields', async () => {
  const t = aufbau();
  for (const body of [{ von_s: -1 }, { takte: 0 }, { takte: 513 }, { marke: 0 }, { marke: 1, von_s: 3 }, { von_s: '3' }]) {
    await assert.rejects(() => setProjekt(t.o, { datei: 'set1', ...body }), (e) => e instanceof ProjFehler && e.grund === 'argument_ungueltig', rep(body));
  }
});
