// Set journal, loop player (plan L-P7 task 1): the head names the player and what plays at the start, every change of /zustand/zelle writes one `zelle`
// line with the true landing beat and the content of the cell at that moment.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SetBuch } from '../areas/mitschnitt/set_buch.ts';
import { baueSetBuch } from '../areas/mitschnitt/set_buch_server.ts';
import { neuesProjekt } from '../project/model.ts';
import '../project/commands.ts';
import { legeSpielerProjekt } from '../project/commands_loopdeck.ts';
import { pultFencedLoopTracks } from '../../contract/pult.ts';

const inhalt = (sha, o = {}) => ({ name: sha, art: 'loop', sha256: sha.repeat(64).slice(0, 64), pfad_hinweis: `loops/${sha}.wav`, beats: 4, bpm: 100, gain_db: 0, ...o });
function aufbau() {
  const zellen = { 'sA/1': inhalt('a'), 'sA/2': inhalt('b'), 'sB/1': inhalt('c') };
  const uhr = { beat: 100, bpm: 128, sample: 48000 };
  const zeilen = [];
  let ms = 1_000_000;
  const buch = new SetBuch({
    uhr: () => uhr, jetztMs: () => ms, stroeme: () => [], musterOrdner: () => '/nirgends',
    zelle: (spur, n) => zellen[`${spur}/${n}`] ?? null,
    kopfStand: () => ({ taktart: [4, 4], player: { gruppe_id: 'g1', tracks: [{ track: 1, spur_id: 'sA' }, { track: 2, spur_id: 'sB' }] } }),
    schreibe: (_d, t) => { for (const z of t.trim().split('\n')) zeilen.push(JSON.parse(z)); },
  });
  const zustand = (spur, o = {}) => buch.ereignis('/zustand/zelle', { spur, zelle: 0, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0, ...o });
  const zz = () => { buch.flush(); return zeilen.filter((z) => z.art === 'zelle'); };
  return { buch, uhr, zeilen, zellen, zustand, zz };
}

test('the head carries the player and what plays at the start; a silent track has spielt null', () => {
  const t = aufbau();
  t.zustand('sA', { zelle: 1, ab_beat: 96, versatz_beats: 2 });   // launched before the recording
  t.zustand('sB');
  t.buch.beginne('/a/set1.wav');
  const k = t.zeilen[0];
  assert.deepEqual(k.player.tracks[0].spielt, { zelle: 1, ab_beat: 96, versatz_beats: 2, inhalt: t.zellen['sA/1'] });
  assert.equal(k.player.tracks[1].spielt, null);
  assert.equal(t.zz().length, 0);
});

test('a launch writes one line with the landing beat, the content at the launch, and nothing for the repeats', () => {
  const t = aufbau();
  t.zustand('sA');
  t.buch.beginne('/a/s.wav');
  t.zustand('sA', { wartend: 1, wartend_ab: 104 });
  t.zellen['sA/1'] = inhalt('d');   // replaced after the core accepted the start: the voice plays the old audio
  t.uhr.beat = 104.3;
  t.zustand('sA', { zelle: 1, ab_beat: 104 });
  t.zustand('sA', { zelle: 1, ab_beat: 104 });
  t.zustand('sA', { zelle: 1, ab_beat: 104, verwaist: 1 });
  assert.deepEqual(t.zz(), [{ art: 'zelle', beat: 104, spur_id: 'sA', zelle: 1, versatz_beats: 0, inhalt: inhalt('a') }]);
});

test('a hot swap (same cell, new start) and a stop: the stop takes the landing beat of the pending stop', () => {
  const t = aufbau();
  t.zustand('sA', { zelle: 1, ab_beat: 96 });
  t.buch.beginne('/a/s.wav');
  t.zellen['sA/1'] = inhalt('e');
  t.zustand('sA', { zelle: 1, ab_beat: 96, wartend: 1, wartend_ab: 108 });
  t.zustand('sA', { zelle: 1, ab_beat: 108, versatz_beats: 0.5 });
  t.zustand('sA', { zelle: 1, ab_beat: 108, versatz_beats: 0.5, wartend: 0, wartend_ab: 112 });
  t.uhr.beat = 112.4;
  t.zustand('sA', { ab_beat: 108 });
  assert.deepEqual(t.zz().map((z) => [z.beat, z.zelle, z.versatz_beats, z.inhalt?.name ?? null, z.geschaetzt ?? false]),
    [[108, 1, 0.5, 'e', false], [112, null, 0, null, false]]);
});

test('a stop without a pending report takes the clock beat and says so; a track outside the player is ignored', () => {
  const t = aufbau();
  t.zustand('sA', { zelle: 1, ab_beat: 96 });
  t.buch.beginne('/a/s.wav');
  t.zustand('fremd', { zelle: 2, ab_beat: 100 });
  t.uhr.beat = 101.5;
  t.zustand('sA', { ab_beat: 96 });
  assert.deepEqual(t.zz(), [{ art: 'zelle', beat: 101.5, spur_id: 'sA', zelle: null, versatz_beats: 0, geschaetzt: true }]);
});

test('after a page server restart the first report of every player track is written', () => {
  const t = aufbau();
  t.buch.fortsetze('/a/s.wav');
  t.zustand('sA', { zelle: 2, ab_beat: 90 });
  t.zustand('sB');
  assert.deepEqual(t.zz().map((z) => [z.spur_id, z.zelle]), [['sA', 2], ['sB', null]]);
});

test('server wiring: the head player comes from the live container (strip values and sends), the content from its cells', () => {
  const p = neuesProjekt('live'); p.live = true;
  legeSpielerProjekt(p, { quelle: 'andreas' });
  const s = p.spuren[0];
  s.fader_db = -6; s.mute = true; s.pan = 0.25; s.filter = -0.5;
  s.zellen[2] = { id: 'z9', name: 'break', farbe: 0, art: 'loop', sha256: 'f'.repeat(64), beats: 8, bpm: 90, gain_db: -2, pfad_hinweis: 'loops/x.wav', keylock: false };
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'setbuch-'));
  const b = baueSetBuch({
    uhr: () => ({ beat: 16, bpm: 128, sample: 0 }), stroeme: () => [], musterOrdner: () => ordner, regler: () => ({}), graphen: () => ({}), wirt: () => ({}),
    taktart: () => [4, 4], liveProjekt: () => p, liveOrdner: () => null, zustandsDatei: path.join(ordner, 'z.json'), instanz: 'e',
  });
  b.buch.ereignis('/zustand/zelle', { spur: s.id, zelle: 3, verwaist: 0, ab_beat: 12, versatz_beats: 0, wartend: -1, wartend_ab: 0 });
  b.beiStart(path.join(ordner, 'set1.wav'));
  const k = JSON.parse(fs.readFileSync(path.join(ordner, 'set1.set.jsonl'), 'utf8').split('\n')[0]);
  assert.equal(k.player.gruppe_id, p.loopplayer);
  assert.equal(k.player.tracks.length, pultFencedLoopTracks);
  const t = k.player.tracks[0];
  assert.deepEqual([t.track, t.spur_id, t.nr, t.name, t.fader_db, t.mute, t.pan, t.filter], [1, s.id, s.nr, s.name, -6, true, 0.25, -0.5]);
  assert.deepEqual(t.spielt, { zelle: 3, ab_beat: 12, versatz_beats: 0, inhalt: { name: 'break', art: 'loop', sha256: 'f'.repeat(64),
    pfad_hinweis: 'loops/x.wav', beats: 8, bpm: 90, gain_db: -2, keylock: false } });
});
