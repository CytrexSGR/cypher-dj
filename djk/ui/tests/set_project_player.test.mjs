// Set to project, loop player (plan L-P7 task 2): the converter with a hand-made journal. The audio dependency is a fake; the real files are covered by
// set_projekt_player_route.test.mjs and set_project_player_render.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { neuesProjekt, stromSpur } from '../project/model.ts';
import { livePlayer } from './support/project.mjs';
import { pruefeProjekt } from '../project/model_check_project.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { legeSpielerProjekt } from '../project/commands_loopdeck.ts';
import { wendeMusterAn } from '../project/pattern_clip.ts';
import { JAM_TAKTE, jamSchleife, schleifenErgebnis } from '../project/jam_loop.ts';
import { leseJournal, setZuProjekt } from '../project/set_project.ts';
import { musterZuEreignissen } from '../../generator/src/pattern_ereignisse.mjs';

const KLAENGE = [['bd:0', 0], ['hh:0', 3]].map(([name, note]) => ({ name, note }));
const evalCode = (code) => { const e = musterZuEreignissen({ code, takte: JAM_TAKTE }); assert.ok(e.ok); return e; };
const loopVon = (code) => jamSchleife(evalCode(code)).loop_takte;
const strudelNoten = (code, loop, spur) => {
  const erg = evalCode(code);
  const kit = spur.geraet?.art === 'intern' && spur.geraet.name === 'kit' ? spur.geraet.kit : null;
  const l = loop === 0 ? jamSchleife(erg).loop_takte : loop;
  const r = wendeMusterAn(schleifenErgebnis(erg, l), spur, kit ? KLAENGE : null, kit, () => 0);
  return { noten: r.noten.map((n) => ({ beat: n.beat, laenge: n.laenge, ton: n.ton, vel: n.vel })), loop_takte: l, huellkurven: r.huellkurven, ohne_ziel: r.ohne_ziel };
};
const audioAufrufe = [];
const audio = (inhalt, v) => {
  audioAufrufe.push({ name: inhalt.name, ...v });
  if (inhalt.name === 'weg') return { fehlt: 'no file' };
  const sha = (inhalt.sha256.slice(0, 60) + (v.doppelt ? 'd' : '0') + (v.backen ? 'b' : '0') + '00').slice(0, 64);
  return { sha256: sha, pfad_hinweis: `audio/${inhalt.name}-${sha.slice(0, 8)}.wav`, frames: (inhalt.frames ?? 115200) * (v.doppelt ? 2 : 1) };
};
const deps = { strudelNoten, loopVon, audio, kitKlaenge: () => KLAENGE };

// 100 BPM loop of 4 beats in a 128 BPM set: 115200 frames
const inhalt = (name, o = {}) => ({ name, art: 'loop', sha256: name.charCodeAt(0).toString(16).padStart(2, '0').repeat(32), pfad_hinweis: `loops/${name}.wav`,
  beats: 4, bpm: 100, gain_db: 0, keylock: false, ...o });
const NAHT = 96 / 48000 * 128 / 60;
const nah = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);

function liveProjekt() {
  const p = neuesProjekt('x'); p.live = true;
  legeSpielerProjekt(p, { quelle: 'andreas' });
  return fuehreListeAus(p, [{ befehl: 'platz_setzen', platz: 3, typ: 'strudel' }, { befehl: 'strom_spur_neu', strom: 5 },
    { befehl: 'loopdeck_send', spur_id: 's2', ziel: 'hall', db: -12 }]).projekt;
}
const live = liveProjekt();
const spur = (n) => live.spuren.find((s) => s.name === (typeof n === "number" ? `L${n}` : n));
const hall = () => live.returns.find((r) => r.loopdeck?.art === 'hall');
const playerKopf = (mit = {}) => ({ gruppe_id: live.loopplayer, tracks: live.spuren.filter((s) => /^L\d$/.test(s.name)).map((s, i) => ({ track: i + 1, spur_id: s.id,
  nr: s.nr, name: s.name, fader_db: 0, pan: 0, mute: false, filter: 0, eq: { tief: 0, mitte: 0, hoch: 0 }, kill: {}, fx: {}, sends: [], spielt: null,
  ...mit[s.name] })) });
const kopf = (o = {}) => ({ art: 'kopf', v: 1, zeit: 'x', datei: '/m/set1.wav', uhr: { beat: 16, bpm: 128, sample: 0 }, taktart: [4, 4],
  live: { slug: 'live', rev: 1 }, stroeme: [], graphen: {}, regler: {}, wirt: {}, kit: { name: 'minikit' }, maschinen: [], player: playerKopf(o.spuren), ...o.kopf });
const ende = (beat) => ({ art: 'ende', zeit: 'y', uhr: { beat, bpm: 128, sample: 0 }, maschinen_verlauf: {} });
const DATEI = { s0: 0, rate: 48000, frames: Math.round(16 * 4 * 60 / 128 * 48000) };   // 16 bars from kern beat 16
const zelle = (name, beat, z, versatz, c) => ({ art: 'zelle', beat, spur_id: spur(name).id, zelle: z, versatz_beats: versatz, ...(c ? { inhalt: c } : {}) });
const lauf = (zeilen, o = {}) => setZuProjekt({ journal: leseJournal([kopf(o), ...zeilen, ende(80)].map((z) => JSON.stringify(z)).join('\n')),
  live: o.live ?? structuredClone(live), endeDatei: DATEI }, deps);
const spurAus = (r, n) => r.projekt.spuren.find((s) => s.id === r.spuren.find((x) => x.quelle === `player/${n}`)?.spur_id);
const gueltig = (r) => { const g = pruefeProjekt(JSON.parse(JSON.stringify(r.projekt))); assert.ok('projekt' in g, JSON.stringify(g)); };

// three launches: a plain one, one mid-loop with an offset, a hot swap; then a stop
const DREI = [zelle('L1', 24, 1, 0, inhalt('a')), zelle('L1', 40, 1, 2, inhalt('a')), zelle('L1', 48, 1, 0.5, inhalt('c')), zelle('L1', 64, null, 0)];

test('three launches and a stop give three clips on the right bars, in frames against the launch beats', () => {
  const r = lauf(DREI);
  gueltig(r);
  const s = spurAus(r, 1);
  assert.equal(s.art, 'audio'); assert.equal(s.name, 'L1'); assert.equal(s.id, spur(1).id);
  assert.equal(s.clips.length, 3);
  const frames = (beat) => Math.round(beat * 60 / 128 * 48000);
  assert.deepEqual(s.clips.map((c) => frames(c.start_beat)), [frames(24 - 16), frames(40 - 16), frames(48 - 16)]);
  assert.deepEqual(s.clips.map((c) => Math.floor(c.start_beat / 4) + 1), [3, 7, 9], 'bars');
  const [a, b, c] = s.clips;
  nah(a.laenge_beats, 16 + NAHT); nah(a.fade_aus_beats, NAHT); assert.equal(a.fade_ein_beats, 0);
  nah(b.laenge_beats, 8 + NAHT); nah(b.fade_ein_beats, NAHT); nah(b.fade_aus_beats, NAHT);
  nah(c.laenge_beats, 16 + NAHT); nah(c.fade_ein_beats, NAHT); nah(c.fade_aus_beats, NAHT);
  // looped, warped from the cell's beats and length; the phase of the offset start reads the doubled audio from beat 2
  assert.deepEqual([a.loop_beats, a.warp.modus, a.warp.versatz_beats, a.warp.marker], [4, 'repitch', 0, [[0, 0], [2.4, 4]]]);
  assert.deepEqual([b.loop_beats, b.warp.versatz_beats, b.warp.marker], [4, 2, [[0, 0], [4.8, 8]]]);
  assert.deepEqual([c.warp.versatz_beats, c.quelle.pfad_hinweis.startsWith('audio/c-')], [0.5, true]);
  assert.deepEqual(r.spuren.map((x) => x.clips), [3]);
});

test('the player tracks sit in the group Loop player, in track order; silent tracks give no track', () => {
  const r = lauf([zelle('L3', 32, 1, 0, inhalt('a')), zelle('L1', 36, 1, 0, inhalt('c'))]);
  gueltig(r);
  const g = r.projekt.gruppen.find((x) => x.name === 'Loop player');
  assert.ok(g);
  const namen = r.projekt.spuren.filter((s) => s.ausgang?.id === g.id).map((s) => s.name);
  assert.deepEqual(namen, ['L1', 'L3']);
  assert.deepEqual(r.spuren.map((x) => x.quelle), ['player/1', 'player/3']);
  assert.equal(r.projekt.loopplayer, undefined);
  assert.ok(r.projekt.spuren.every((s) => s.zellen === undefined && s.filter === undefined));
});

test('a cell replaced during the set plays the old audio before and the new one after', () => {
  const r = lauf([zelle('L2', 24, 1, 0, inhalt('a')), zelle('L2', 40, 1, 0, inhalt('c'))]);
  const s = spurAus(r, 2);
  assert.deepEqual(s.clips.map((c) => c.quelle.pfad_hinweis.slice(0, 7)), ['audio/a', 'audio/c']);
  assert.notEqual(s.clips[0].quelle.sha256, s.clips[1].quelle.sha256);
});

test('what plays at the start: the clip starts at bar 1 with the phase the player has there; a stop before the first bar leaves nothing', () => {
  const r = lauf([], { spuren: { L1: { spielt: { zelle: 1, ab_beat: 13, versatz_beats: 0.5, inhalt: inhalt('a') } } } });
  const c = spurAus(r, 1).clips[0];
  assert.equal(c.start_beat, 0);
  assert.equal(c.warp.versatz_beats, (0.5 + 16 - 13) % 4);
  assert.equal(c.fade_ein_beats, 0);
  nah(c.laenge_beats, 64);
  assert.equal(c.fade_aus_beats, 0, 'cut at the end of the recording');
  const leer = lauf([zelle('L1', 15, null, 0)], { spuren: { L1: { spielt: { zelle: 1, ab_beat: 8, versatz_beats: 0, inhalt: inhalt('a') } } } });
  assert.equal(spurAus(leer, 1), undefined);
});

test('a one-shot is a clip of its own length at project tempo, unwarped; a later stop does not lengthen it', () => {
  const ein = inhalt('a', { art: 'einmal', beats: undefined, bpm: undefined, frames: 48000 });
  const r = lauf([zelle('L1', 24, 2, 0, ein), zelle('L1', 40, null, 0)]);
  gueltig(r);
  const [c] = spurAus(r, 1).clips;
  nah(c.laenge_beats, 128 / 60);
  assert.deepEqual([c.warp, c.loop_beats, c.offset_s, c.fade_aus_beats], [undefined, undefined, 0, 0]);
});

test('clip content: gain, key lock as COMPLEX with transpose, a gain envelope rotated by the phase, sliced audio baked', () => {
  const huellen = [{ ziel: 'gain', punkte: [{ beat: 0, wert: 0 }, { beat: 2, wert: -12 }] }, { ziel: 'filter', punkte: [{ beat: 0, wert: 0.5 }] }];
  const r = lauf([zelle('L1', 24, 1, 2, inhalt('a', { keylock: undefined, transponieren: 3, gain_db: -4, rueckwaerts: true, huellen }))]);
  gueltig(r);
  const [c] = spurAus(r, 1).clips;
  assert.deepEqual([c.gain_db, c.warp.modus, c.warp.transpose_st], [-4, 'complex', 3]);
  assert.deepEqual(audioAufrufe.at(-1), { name: 'a', doppelt: true, backen: true });
  assert.equal(c.huellkurven.length, 1);
  assert.equal(c.huellkurven[0].punkte[0].beat, 0);
  assert.equal(c.huellkurven[0].punkte[0].wert, -12, 'the envelope at cell beat 2');
  const h = r.hinweise.join('\n');
  for (const wort of ['key lock', 'envelopes', 'rendered into']) assert.ok(h.includes(wort), `${wort}: ${h}`);
});

test('missing audio: no clip, one hint; the other tracks are converted', () => {
  const r = lauf([zelle('L1', 24, 1, 0, inhalt('weg')), zelle('L2', 24, 1, 0, inhalt('a'))]);
  assert.equal(spurAus(r, 1), undefined);
  assert.equal(spurAus(r, 2).clips.length, 1);
  assert.ok(r.hinweise.some((h) => h.includes('not found')), r.hinweise.join());
});

test('strip values from the head, the sends into the player returns, rides as lanes; filter moves are a hint', () => {
  const nr = spur(2).nr, ret = hall();
  const r = lauf([zelle('L2', 24, 1, 0, inhalt('a')),
    { art: 'regler', beat: 32, pfad: `spur/${nr}/fader`, wert: -12, halter: 'mensch' },
    { art: 'regler', beat: 36, pfad: `spur/${nr}/mute`, wert: 1, halter: 'mensch' },
    { art: 'regler', beat: 40, pfad: `spur/${nr}/mute`, wert: 0, halter: 'mensch' },
    { art: 'regler', beat: 40, pfad: `spur/${nr}/send/${ret.nr}`, wert: -3, halter: 'mensch' },
    { art: 'regler', beat: 44, pfad: `spur/${nr}/filter`, wert: 0.5, halter: 'mensch' },
    { art: 'regler', beat: 48, pfad: 'loops/1/fader', wert: -6, halter: 'mensch' },
  ], { spuren: { L2: { fader_db: -3, pan: 0.2, sends: [{ id: ret.id, nr: ret.nr, art: 'hall', db: -12 }] } } });
  gueltig(r);
  const s = spurAus(r, 2);
  assert.deepEqual([s.fader_db, s.pan, s.mute, s.sends], [-3, 0.2, false, [{ id: ret.id, db: -12 }]]);
  const lane = (z) => s.automation.find((l) => l.ziel === z)?.punkte.map((p) => [p.beat, p.wert, p.form ?? 'linear']);
  assert.deepEqual(lane('fader'), [[0, -3, 'linear'], [16, -12, 'sprung']]);
  assert.deepEqual(lane('mute'), [[0, 0, 'linear'], [20, 1, 'sprung'], [24, 0, 'sprung']]);
  assert.deepEqual(lane(`send.${ret.id}`), [[0, -12, 'linear'], [24, -3, 'sprung']]);
  const back = r.projekt.returns.find((x) => x.id === ret.id);
  assert.ok(back && back.loopdeck === undefined && back.gruppe === undefined);
  const g = r.projekt.gruppen.find((x) => x.name === 'Loop player');
  assert.deepEqual(g.automation[0].punkte.map((p) => [p.beat, p.wert]), [[0, 0], [32, -6]]);
  assert.ok(r.hinweise.some((h) => h.includes(`spur/${nr}/filter`)), r.hinweise.join('\n'));
  assert.ok(!r.hinweise.some((h) => h.includes(`spur/${nr}/fader`) || h.includes('loops/1/fader')), r.hinweise.join('\n'));
});

test('a filter set at the start is named as a loss', () => {
  const r = lauf([zelle('L1', 24, 1, 0, inhalt('a'))], { spuren: { L1: { filter: -0.4 } } });
  assert.ok(r.hinweise.some((h) => /filter, EQ, kill and FX/.test(h)), r.hinweise.join());
});

test('a scene launch of several tracks on one beat gives a section boundary; a kern restart ends the stretches', () => {
  const r = lauf([zelle('L1', 48, 1, 0, inhalt('a')), zelle('L2', 48, 1, 0, inhalt('c')), { art: 'neustart', beat: 64 }, zelle('L2', 72, 1, 0, inhalt('c'))]);
  assert.deepEqual(r.abschnitte.map((a) => a.von_takt), [1, 9]);
  nah(spurAus(r, 1).clips[0].laenge_beats, 16);
  assert.equal(spurAus(r, 2).clips.length, 2);
});

// --- golden: a journal without the player converts as before -----------------------------------------------------------------------------
test('a journal without the player converts byte for byte as before (golden)', () => {
  const stroeme = fuehreListeAus(livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]), [{ befehl: 'platz_setzen', platz: 3, typ: 'strudel' },
    { befehl: 'strom_spur_neu', strom: 1 }, { befehl: 'strom_spur_neu', strom: 5 }]).projekt;
  const alt = fuehreListeAus(stroeme, [{ befehl: 'strom_send', spur_id: stromSpur(stroeme, 5).id, ziel: 'hall', db: -6 }]).projekt;
  const nr5 = alt.spuren.filter((s) => s.art === 'strom').at(-1).nr;
  const stromRow = (strom, text) => ({ strom, text, versatz: 0, von: 'cypher', bezeichnung: null, nr: 1, ab_beat: 0 });
  const { player: _p, ...k } = kopf({ kopf: { stroeme: [stromRow(1, 's("bd*4")'), stromRow(5, 'note("c3 e3")')], graphen: { 'erz/5': 'bass1' } } });
  const zeilen = [k, { art: 'muster', beat: 32, strom: 5, nr: 2, text: 'note("g3 b3")', versatz: 0 }, { art: 'ansage', beat: 32, text: 'Break' },
    { art: 'regler', beat: 36, pfad: `spur/${nr5}/fader`, wert: -6, halter: 'mensch' },
    { art: 'regler', beat: 40, pfad: 'deck/1/fader', wert: -4, halter: 'mensch' }, ende(80)];
  const r = setZuProjekt({ journal: leseJournal(zeilen.map((z) => JSON.stringify(z)).join('\n')), live: alt, endeDatei: DATEI, aufnahme: 'set1.wav' }, deps);
  for (const c of r.projekt.kommentare) c.zeit = 'ZEIT';
  const ist = JSON.stringify(r);
  const datei = new URL('./support/set_projekt_golden.json', import.meta.url);
  if (process.env.GOLDEN_SCHREIBEN) fs.writeFileSync(datei, `${ist}\n`);
  assert.equal(`${ist}\n`, fs.readFileSync(datei, 'utf8'));
});

test('a live project without the strudel module: a set of the loop player alone converts; a send that starts closed still gets its ride', () => {
  const p = neuesProjekt('x'); p.live = true;
  legeSpielerProjekt(p, { quelle: 'andreas' });
  const nur = fuehreListeAus(p, [{ befehl: 'loopdeck_send', spur_id: 's1', ziel: 'delay', db: -30 }]).projekt;
  const s1 = nur.spuren[0], r0 = nur.returns[0];
  const k = kopf({ kopf: { player: { gruppe_id: nur.loopplayer, tracks: [{ track: 1, spur_id: s1.id, nr: s1.nr, name: s1.name, fader_db: 0, pan: 0, mute: false,
    filter: 0, eq: {}, kill: {}, fx: {}, sends: [], spielt: null }] } } });
  const zeilen = [k, { art: 'zelle', beat: 24, spur_id: s1.id, zelle: 1, versatz_beats: 0, inhalt: inhalt('a') },
    { art: 'regler', beat: 40, pfad: `spur/${s1.nr}/send/${r0.nr}`, wert: -6, halter: 'mensch' }, ende(80)];
  const r = setZuProjekt({ journal: leseJournal(zeilen.map((z) => JSON.stringify(z)).join('\n')), live: nur, endeDatei: DATEI }, deps);
  gueltig(r);
  assert.deepEqual(r.projekt.gruppen.map((g) => g.name), ['Loop player']);
  const lane = r.projekt.spuren[0].automation.find((l) => l.ziel === `send.${r0.id}`);
  assert.equal(lane.punkte.at(-1).wert, -6);
});
