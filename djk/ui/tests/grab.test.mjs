// GRAB (areas/live/grab.ts): a take of a place becomes a break track in a free box. The live container is the real proj session of
// support/live_module.mjs with the real machine area; the loop recorder is a double that writes a loop folder as the core does.
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { tmpOrdner } from './support/project.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { GrabArea, chooseBox, GRAB_BOX } from '../areas/live/grab.ts';
import { spieltScheiben } from '../areas/live/machine_sound_route.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { grabName, zielArt } from '../areas/learn/targets.ts';
import { LernzielWeiterleitung } from '../areas/lernziele/weiterleitung.ts';
import { pultContainerPfad } from '../../contract/pult.ts';

const DEMOS = new URL('../../instruments/modular_dsp/demos/', import.meta.url);

test('the box choice: the box in front, then an earlier grab box, then a free place; never the box it was taken from while there is another', () => {
  const places = Array.from({ length: 8 }, () => ({ typ: 'leer' }));
  const box = (name, typ = 'frei', tracks = 2) => ({ typ: 'maschine', box: { typ, name, tracks } });
  const at = (o) => chooseBox({ places, source: 9, front: null, open: () => false, loaded: () => false, ...o });
  assert.deepEqual(at({}), { place: 5, neu: true }, 'the module places take new boxes first');
  assert.deepEqual(at({ open: (n) => n === 5 }), { place: 6, neu: true }, 'a closed channel before an open one');
  places[0] = { typ: 'track' }; places[4] = box('Mine'); places[5] = box('Grab'); places[6] = box('Beat', 'takt16');
  assert.deepEqual(at({ front: 5 }), { place: 5, neu: false });
  assert.deepEqual(at({ front: 7 }), { place: 6, neu: false }, 'a TAKT-16 takes no break track, the earlier grab box does');
  assert.deepEqual(at({ front: 5, source: 5 }), { place: 6, neu: false }, 'not into the box it was taken from');
  places[5] = box('Grab', 'frei', 16);
  assert.deepEqual(at({}), { place: 8, neu: true }, 'a full grab box: the next free place');
  assert.deepEqual(at({ wanted: 5 }), { place: 5, neu: false });
  assert.equal(at({ wanted: 7 }), null, 'a box of another kind is not replaced');
  assert.equal(at({ wanted: 1, loaded: (n) => n === 1 }), null, 'a loaded deck is never replaced');
  places.fill({ typ: 'strudel' });
  assert.equal(at({}), null);
  places[2] = box('Mine');
  assert.deepEqual(at({ source: 3 }), { place: 3, neu: false }, 'the only box left is the one it was taken from');
});

async function setup(t, { bpm = 128, silent = false, refuse = null } = {}) {
  const bk = maschinenGraphen(t);
  for (const dir of [DEMOS, new URL('recipes/', DEMOS)]) {
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) fs.copyFileSync(new URL(f, dir), path.join(bk, f));
  }
  const z = await liveAufbau(t);
  let id = 1000;
  const state = { open: new Set(), loaded: new Set(), ai: false, sent: [], takes: [], said: [] };
  const ctx = { ...z.ctx, sende: (address, fields) => { state.sent.push([address, fields]); return ++id; }, async warteQuittung() { return { status: 1, grund: '' }; },
    kiGestoppt: () => state.ai, quelle: () => 'andreas', verteile: (e) => { if (e.a === 'notice') state.said.push(e.f.text); }, log: () => {} };
  const tmp = tmpOrdner(t);
  const loops = path.join(tmp, 'loops');
  const maschine = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: (k) => state.open.has(k),
    samplerOrdner: () => path.join(tmp, 'sampler'), erlaubt: () => [], standardKit: null });
  maschine.ereignis('/uhr', { beat: 101.3, bpm });
  const recorder = { loopOrdner: () => loops, proTakt: () => 4, bpm: () => bpm, pollMs: 5,
    starte: async (a) => {
      state.takes.push(a);
      if (refuse) return { code: 200, j: { quittung: { status: 6, grund: refuse } } };
      const audio = new Float32Array(a.beats * 22500 * 2);
      if (!silent) for (let i = 0; i < audio.length; i++) audio[i] = ((i % 997) / 997 - 0.5) * 0.4;
      fs.mkdirSync(path.join(loops, a.name), { recursive: true });
      fs.writeFileSync(path.join(loops, a.name, 'loop.f32'), Buffer.from(audio.buffer));
      fs.writeFileSync(path.join(loops, a.name, 'loop.json'), JSON.stringify({ beats: a.beats, aufnahme_bpm: bpm }));
      return { code: 200, j: { quittung: { status: 1 } } };
    } };
  const area = new GrabArea(ctx, z.zugang, { maschine: () => maschine, recorder, kanalOffen: (k) => state.open.has(k),
    deckLoaded: (n) => state.loaded.has(n), clock: () => '1200' });
  const call = async (d, q = 'andreas') => { try { return await area.grab(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  const tracks = (place) => {
    const g = z.projekt().gruppen.find((x) => x.id === z.projekt().plaetze[place - 1].gruppe);
    return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id).sort((a, b) => a.nr - b.nr);
  };
  const group = (place) => z.projekt().gruppen.find((x) => x.id === z.projekt().plaetze[place - 1].gruppe);
  const steps = () => z.offen().verlauf.liste().length;
  const starts = () => state.sent.filter(([a]) => a === '/k/arr/zelle_start').map(([, f]) => f);
  return { ...z, state, area, call, tracks, group, steps, starts, loops, sampler: path.join(tmp, 'sampler') };
}

test('a grab of the loop player: a new free box with one break track, the slices in order, started on a multiple of the take, one undo step', async (t) => {
  const z = await setup(t);
  const n = z.steps();
  const a = await z.call({ place: 9 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual([a.j.box, a.j.letter, a.j.track, a.j.bars, a.j.slices, a.j.new_box, a.j.muted, a.j.started], [5, 'E', 1, 1, 16, true, false, true]);
  assert.equal(z.state.takes[0].quelle, 'container/9');
  assert.equal(z.state.takes[0].beats, 4);
  assert.equal(z.steps(), n + 1);
  assert.equal(z.group(5).name, GRAB_BOX);
  const [s] = z.tracks(5);
  assert.match(s.geraet.graph, /^tk-grab-l-1200-/);
  assert.equal(spieltScheiben(s), true, 'slice mode');
  const cell = s.mzellen[0];
  assert.equal(cell.laenge_beats, 4);
  assert.deepEqual(cell.noten.map((x) => [x.beat, x.ton]), Array.from({ length: 16 }, (_, k) => [k / 4, k]));
  assert.equal(z.starts().length, 1, 'only the new track starts');
  assert.equal(z.starts()[0].ab_beat, 104);
  assert.equal(fs.readdirSync(z.loops).length, 0, 'the helper take is gone');
  assert.match(a.j.text, /open fader E/);
});

test('the second grab joins the grab box; 2 bars in 8 slices; an open channel gets the track muted; a take at 160 BPM keeps its length', async (t) => {
  const z = await setup(t, { bpm: 160 });
  assert.equal((await z.call({ place: 9 })).code, 200);
  z.state.open.add(pultContainerPfad[4]);
  const a = await z.call({ place: 9, bars: 2, slices: 8 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual([a.j.box, a.j.track, a.j.new_box, a.j.muted, a.j.bpm, a.j.ab_beat], [5, 2, false, true, 160, 104]);
  const s = z.tracks(5)[1];
  assert.equal(s.mute, true);
  assert.equal(s.mzellen[0].laenge_beats, 8);
  assert.deepEqual(s.mzellen[0].noten.map((x) => [x.beat, x.laenge, x.ton]), Array.from({ length: 8 }, (_, k) => [k, 1, k]));
  assert.match(a.j.text, /channel E is open/);
  const cut = fs.readdirSync(path.join(z.sampler, 'takt')).find((n) => n.startsWith('grab-l-1200') && fs.existsSync(path.join(z.sampler, 'takt', n, 'schnitt.json'))
    && JSON.parse(fs.readFileSync(path.join(z.sampler, 'takt', n, 'schnitt.json'), 'utf8')).beats === 8);
  const frames = JSON.parse(fs.readFileSync(path.join(z.sampler, 'takt', cut, 'schnitt.json'), 'utf8')).frames;
  assert.ok(Math.abs(frames - 8 * 2880000 / 160) < 200, `${frames} frames: 2 bars at 160 BPM`);
});

test('refusals: an empty place, wrong numbers, a silent take, a refusing recorder, Stop Cypher, no room; nothing is written', async (t) => {
  const z = await setup(t, { silent: true });
  const n = z.steps();
  const why = async (d, q) => { const a = await z.call(d, q); return [a.code, a.j.fehler]; };
  const empty = z.projekt().plaetze.findIndex((e) => e.typ === 'leer') + 1;
  assert.ok(empty >= 1);
  assert.deepEqual(await why({ place: empty }), [409, 'slot_leer']);
  assert.equal(z.state.takes.length, 0);
  assert.deepEqual(await why({ place: 10 }), [400, 'argument_ungueltig']);
  assert.deepEqual(await why({ place: 9, bars: 3 }), [400, 'argument_ungueltig']);
  assert.deepEqual(await why({ place: 9, slices: 32 }), [400, 'argument_ungueltig']);
  assert.deepEqual(await why({ place: 9, box: 9 }), [400, 'argument_ungueltig']);
  assert.deepEqual(await why({ place: 9 }), [422, 'aufnahme_stumm']);
  z.state.ai = true;
  assert.deepEqual(await why({ place: 9 }, 'cypher'), [409, 'ki_gestoppt']);
  assert.equal(z.steps(), n);
  const r = await setup(t, { refuse: 'ueberlappung' });
  assert.deepEqual([(await r.call({ place: 9 })).j.fehler], ['aufnahme_abgelehnt']);
});

test('a second grab into a closed box is muted beside the first: two breaks never open on one fader, also when both end on the same bar line', async (t) => {
  const z = await setup(t);
  assert.equal((await z.call({ place: 9 })).j.muted, false);
  const b = await z.call({ place: 9 });
  assert.deepEqual([b.j.box, b.j.track, b.j.muted], [5, 2, true]);
  assert.deepEqual(z.tracks(5).map((s) => s.mute), [false, true]);
  assert.match(b.j.text, /on top of track 1: open fader E and unmute track 2/);
  const r = await setup(t);
  const other = r.projekt().plaetze.findIndex((e) => e.typ !== 'leer') + 1;
  assert.ok(other >= 1 && other !== 9);
  const two = await Promise.all([r.call({ place: 9 }), r.call({ place: other })]);
  assert.deepEqual(two.map((a) => a.code), [200, 200], JSON.stringify(two.map((a) => a.j)));
  assert.deepEqual(two.map((a) => a.j.muted).sort(), [false, true]);
  assert.equal(r.tracks(5).filter((s) => !s.mute).length, 1);
});

test('one grab per place at a time: a second press says so and writes nothing', async (t) => {
  const z = await setup(t);
  z.area.learned(9);
  z.area.learned(9);
  const second = await z.call({ place: 9 });
  assert.deepEqual([second.code, second.j.fehler], [409, 'grab_laeuft']);
  for (let i = 0; i < 400 && z.state.said.length < 3; i++) await new Promise((ok) => setTimeout(ok, 10));
  assert.equal(z.state.said[1], 'A grab of L is running already.');
  assert.match(z.state.said[2], /^Grab L 1200/);
  assert.equal(z.state.takes.length, 1);
  assert.equal(z.tracks(5).length, 1);
  assert.equal((await z.call({ place: 9 })).code, 200, 'free again when it is through');
});

test('a grab that lands on an unloaded deck says that the deck is a box now and how it comes back', async (t) => {
  const z = await setup(t);
  assert.equal(z.projekt().plaetze[2].typ, 'track');
  const a = await z.call({ place: 9, box: 3 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.match(a.j.text, /Deck C had no track and is a groove box now; TRACK in its head brings the deck back/);
  assert.doesNotMatch((await z.call({ place: 9, box: 3 })).j.text, /is a groove box now/);
});

test('a learned key modul/grab/<place>: a press grabs one bar in 16 slices and the page is told; the release does nothing', async (t) => {
  assert.equal(zielArt('modul/grab/L'), 'aktion');
  assert.equal(zielArt('modul/grab/Z'), null);
  assert.equal(grabName('modul/grab/L'), 'GRAB 1 bar of L');
  const z = await setup(t);
  const w = new LernzielWeiterleitung({ deck: () => undefined, log: () => {}, grab: () => z.area });
  w.ereignis('/e/seitenziel', { ziel: 'modul/grab/L', wert: 1 });
  w.ereignis('/e/seitenziel', { ziel: 'modul/grab/L', wert: 0 });
  for (let i = 0; i < 400 && z.state.said.length < 2; i++) await new Promise((ok) => setTimeout(ok, 10));
  assert.deepEqual(z.state.takes.map((x) => [x.quelle, x.beats]), [['container/9', 4]]);
  assert.match(z.state.said[0], /^Grabbing 1 bar of L/);
  assert.match(z.state.said[1], /^Grab L 1200: 1 bar in 16 slices on box E/);
});
