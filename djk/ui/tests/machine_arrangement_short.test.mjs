// Finding 6 (demo song production): machine to arrangement answers what changed, not the whole project. ?antwort=kurz on /proj/maschine_arrangement is
// kurzeArrangementAntwort: rev, group id, the tracks of the report with their ids and clip ids, the report, the core's receipt. Without the query the
// answer is the whole project as before (the page reads it). Sizes are measured on the same call and printed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { ProjFehler } from '../areas/proj/session.ts';
import { maschineArrangementSchreiben, kurzeArrangementAntwort, KURZ_CLIP_IDS, songTempo } from '../areas/proj/machine_arrangement.ts';

const note = (beat, ton) => ({ beat, laenge: 0.5, ton, vel: 100 });
const vier = (ton = 36) => [0, 1, 2, 3].map((b) => note(b, ton));
const bytes = (j) => Buffer.byteLength(JSON.stringify(j));

async function aufbau(t) {
  maschinenGraphen(t);
  const z = await liveAufbau(t);
  let id = 1000;
  const ctx = { ...z.ctx, sende() { return ++id; }, async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas' };
  ctx.verteile = () => {};
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false });
  for (const n of ['neu', 'zelle']) { const orig = bereich[n].bind(bereich); bereich[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } }; }
  return { ...z, bereich };
}

test('arrangement answer kurz: ids and report instead of the whole project, and much smaller', async (t) => {
  const z = await aufbau(t);
  assert.equal((await z.bereich.neu({ platz: 2, typ: 'rb338' }, 'andreas')).code, 200);
  for (const slot of [1, 2]) assert.equal((await z.bereich.zelle({ platz: 2, spur: 1, slot, zelle: { name: `A0${slot}`, farbe: 3, art: 'midi', laenge_beats: 4, noten: vier(36 + slot) } }, 'andreas')).code, 200);
  assert.equal((await z.s.neu('Prod', 'andreas')).code, 200);
  // a project that already holds a lot (10000 notes), as a production does
  const gross = await z.s.aendern({ rev: z.zugang.offen().projekt.rev, label: 'Bulk', befehle: [{ befehl: 'spur_neu', art: 'instrument' },
    { befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: 0, laenge_beats: 512, noten: Array.from({ length: 10000 }, (_, i) => ({ beat: (i % 4000) / 8, laenge: 0.1, ton: 36 + (i % 48), vel: 90 })) }] }, 'andreas');
  assert.equal(gross.code, 200, JSON.stringify(gross.j).slice(0, 300));
  const o = z.zugang.offen();
  const voll = await maschineArrangementSchreiben(z.zugang, { rev: o.projekt.rev, quelle: { art: 'live', platz: 2 }, kette: [1, 2, 1] }, 'andreas');
  assert.equal(voll.code, 200, JSON.stringify(voll.j));
  assert.ok(voll.j.projekt, 'the full answer (the page) still carries the project');
  const k = kurzeArrangementAntwort(voll);
  assert.equal(k.code, 200);
  assert.equal(k.j.projekt, undefined, 'no project in the short answer');
  assert.equal(k.j.rev, voll.j.rev);
  assert.equal(k.j.gruppe_id, z.zugang.offen().projekt.gruppen.find((g) => g.name === 'RB-338 Live B').id);
  const rb1 = k.j.spuren.find((s) => s.name === 'RB1');
  assert.equal(rb1.clips_zahl, 3);
  assert.deepEqual(rb1.clip_ids, z.zugang.offen().projekt.spuren.find((s) => s.name === 'RB1').clips.map((c) => c.id));
  assert.deepEqual(k.j.bericht, voll.j.bericht);
  console.log(`arrangement answer size: voll ${bytes(voll.j)} B, kurz ${bytes(k.j)} B`);
  assert.ok(bytes(k.j) < bytes(voll.j) / 100, 'smaller than the whole project');
  assert.ok(bytes(k.j) < 3000);
  // an error stays an error
  assert.deepEqual(kurzeArrangementAntwort({ code: 409, j: { fehler: 'rev_veraltet' } }), { code: 409, j: { fehler: 'rev_veraltet' } });
  assert.ok(KURZ_CLIP_IDS > 3);
});

test('an empty new song takes the tempo the live machine runs at, in the same undo step; a song with material keeps its own and says so', async (t) => {
  const z = await aufbau(t);
  assert.equal((await z.bereich.neu({ platz: 2, typ: 'rb338' }, 'andreas')).code, 200);
  assert.equal((await z.bereich.zelle({ platz: 2, spur: 1, slot: 1, zelle: { name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: vier() } }, 'andreas')).code, 200);
  z.bereich.ereignis('/uhr', { beat: 0, bpm: 143 });
  const write = () => maschineArrangementSchreiben(z.zugang, { rev: z.zugang.offen().projekt.rev, quelle: { art: 'live', platz: 2 }, kette: [1] }, 'andreas');
  assert.equal((await z.s.neu('Empty', 'andreas')).code, 200);
  const first = await write();
  assert.equal(first.code, 200, JSON.stringify(first.j));
  assert.equal(first.j.projekt.tempo_bpm, 143);
  assert.equal(first.j.bericht.hinweise[0], 'The empty song takes the tempo of the machine, 143 BPM');
  z.bereich.ereignis('/uhr', { beat: 0, bpm: 130 });
  const second = await write();
  assert.equal(second.j.projekt.tempo_bpm, 143, 'the song has material now');
  assert.equal(second.j.bericht.hinweise[0], 'The machine ran at 130 BPM, the song at 143');
  for (let i = 0; i < 2; i++) assert.equal((await z.s.umkehr('undo', { rev: z.zugang.offen().projekt.rev }, 'andreas')).code, 200);
  assert.deepEqual([z.zugang.offen().projekt.tempo_bpm, z.zugang.offen().projekt.spuren.length], [120, 0], 'tempo and tracks go together');
  const aendern = z.zugang.aendern;   // a deck plays: the studio keeps its tempo, the machine is written all the same
  z.zugang.aendern = async (d, q) => { if (d.befehle[0].befehl === 'tempo_setzen') throw new ProjFehler(409, 'deck_laeuft'); return aendern(d, q); };
  const third = await write();
  assert.deepEqual([third.code, third.j.projekt.tempo_bpm], [200, 120]);
  assert.equal(third.j.bericht.hinweise[0], 'The song stays at 120 BPM while a deck plays, the machine ran at 130');
});

test('a song nobody touched but whose tempo was set keeps it, and a box of the workbench only leaves a hint', () => {
  const song = { tempo_bpm: 120, spuren: [] };
  assert.deepEqual(songTempo(song, 143, true).take, true);
  assert.deepEqual(songTempo({ ...song, tempo_bpm: 130 }, 143, true), { take: false, hint: 'The machine ran at 143 BPM, the song at 130' });
  assert.deepEqual(songTempo(song, 143, false), { take: false, hint: 'The machine ran at 143 BPM, the song at 120' });
  assert.deepEqual(songTempo({ ...song, tempo_bpm: 142.6 }, 143, true), { take: false, hint: null });
});

test('clip ids of a long track are cut at KURZ_CLIP_IDS with the count and a flag', () => {
  const clips = Array.from({ length: 60 }, (_, i) => ({ id: `c${i + 1}` }));
  const r = { code: 200, j: { rev: 9, projekt: { gruppen: [{ id: 'g1', name: 'G' }], spuren: [{ id: 's1', nr: 1, name: 'T', ausgang: { id: 'g1' }, clips }, { id: 's2', nr: 2, name: 'Other', clips: [] }] },
    bericht: { gruppe_name: 'G', spuren: [{ name: 'T', clips: 60, verbunde: 0 }] } } };
  const k = kurzeArrangementAntwort(r).j;
  assert.equal(k.spuren.length, 1, 'only the tracks of the report');
  assert.equal(k.spuren[0].clips_zahl, 60);
  assert.equal(k.spuren[0].clip_ids.length, KURZ_CLIP_IDS);
  assert.equal(k.spuren[0].clip_ids_gekuerzt, true);
});
