// Wave 26 V5: a write and the dry run name the fields that do nothing on a stream (the rule of status.taub, said before the first bar has played).
// The pure part first, then the route with the real check children.
import test from 'node:test';
import assert from 'node:assert/strict';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer } from './support/echter_server.mjs';
import { taubHinweise, faktenForm } from '../areas/live/strudel_hints.ts';
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';   // the 2 s limit of the pattern check child is a load limit, not what these tests examine

belegeTestInstanz();
const T = { timeout: 300_000 };

test('taubHinweise: clip and legato get the sentence of the session, other fields one sentence together, nothing for no field', () => {
  assert.deepEqual(taubHinweise([]), []);
  assert.deepEqual(taubHinweise(['clip']), ['clip has no effect on a stream: short notes come from the grid, write 16ths with rests.']);
  assert.deepEqual(taubHinweise(['clip', 'legato']), ['clip, legato have no effect on a stream: short notes come from the grid, write 16ths with rests.']);
  const h = taubHinweise(['cutoff', 'room']);
  assert.equal(h.length, 1);
  assert.match(h[0], /^cutoff, room have no effect on a stream: the stream generator does not carry them into the core \(studio lists them under taub\)\. Put filters and reverb on the instrument graph or an effect insert instead\.$/);
  assert.equal(taubHinweise(['clip', 'room']).length, 2);
  assert.match(taubHinweise(['a', 'b', 'c', 'd', 'e', 'f'])[0], /^a, b, c, d, \.\.\. have no effect/);
});

test('faktenForm keeps taub only when there is something in it', () => {
  const f = (taub) => faktenForm({ ereignisse: 1, mit_ton: 1, klaenge: [], ...(taub ? { taub } : {}) });
  assert.deepEqual(f({ midi: ['room'], kit: ['room', 5] }), { ereignisse: 1, mit_ton: 1, klaenge: [], taub: { midi: ['room'], kit: ['room'] } });
  assert.equal(f({ midi: [] }).taub, undefined);
  assert.equal(f('x').taub, undefined);
  assert.equal(f().taub, undefined);
});

const live = async (t, name, versatz) => {
  const s = await echterServer(t, name, versatz);
  assert.equal((await s.o.proj.sitzung.liveOeffnen('andreas')).code, 200);
  return s;
};

test('a write on an instrument stream names the deaf field; clip is carried now, so only room is named; a kit stream names its own list', T, async (t) => {
  const s = await live(t, 'tb1', 60);
  const w = async (strom, text, extra = {}) => { const r = await s.post('/strudel', { strom, text, ...extra }); assert.equal(r.code, 200, JSON.stringify(r)); return r.j; };
  const a = await w(2, 'note("c3 ~ ~ ~").clip(0.5).room(0.4)');
  assert.equal(a.hinweise.length, 1, JSON.stringify(a.hinweise));
  assert.match(a.hinweise[0], /^room has no effect on a stream: the stream generator does not carry it into the core/);
  assert.deepEqual((await w(2, 'note("c3 ~ ~ ~").clip(0.5)')).hinweise, [], 'clip alone says nothing: the note gets its length');
  const k = await w(1, 's("bd*4").size(0.4)');
  assert.match(k.hinweise[0], /^roomsize: needs the stream FX path/, 'a kit stream names roomsize as nur_strom_fx, not as kein_weg');
  assert.deepEqual((await w(1, 's("bd*4").room(0.4).delay(0.3)')).hinweise, [], 'room and delay are sends into fx/3 and fx/4 since W2-G, not deaf');
  assert.deepEqual((await w(1, 's("bd*4").speed(2).clip(0.5)')).hinweise, [], 'speed and clip are carried on a kit stream');
  const trocken = await w(2, 'note("c3 ~ ~ ~").room(0.4).lpf(200)', { pruefen: true });
  assert.match(trocken.hinweise[0], /^cutoff, room have no effect on a stream/);
  const echt = await w(2, 'note("c3 ~ ~ ~").room(0.4).lpf(200)');
  assert.deepEqual(trocken.hinweise, echt.hinweise, 'the dry run says what the write says');
});

test('spec stromfilter: on a stream with a filter target (Surge) cutoff and resonance are no longer named deaf; room is named with what the table has (regler-ueberall, pruefeFelder)', T, async (t) => {
  const s = await live(t, 'tb4', 63);
  const fs = await import('node:fs'), path = await import('node:path');
  fs.writeFileSync(path.join(s.o.wirtBasis(), 'wirt-bass.json'), JSON.stringify({ bereit: true, klang: 'Sawteeth', art: 'lv2', plugin: 'Surge XT', cc_zuordnung: { 74: 'a_filter1_cutoff', 71: 'a_filter1_resonance' } }));
  const text = 'note("c3 ~ ~ ~").room(0.4).lpf(200).resonance(5)';
  const r = await s.post('/strudel', { strom: 2, text });
  assert.equal(r.code, 200, JSON.stringify(r));
  assert.match(r.j.hinweise[0], /^room: Surge has no room \(has cutoff cc74, resonance cc71/, JSON.stringify(r.j.hinweise));
  assert.doesNotMatch(r.j.hinweise[0], /no effect on a stream/);
  assert.equal(r.j.hinweise.length, 1, 'cutoff and resonance say nothing: the table answers them');
});

test('the deaf-field hint comes before the map hints and counts in the three of wave 26', T, async (t) => {
  const s = await live(t, 'tb2', 61);
  await s.post('/strudel', { strom: 1, text: 's("bd*4")' });
  const g = Array.from({ length: 16 }, (_, i) => ([2, 5, 8, 11, 14].includes(i + 1) ? 'g1' : '~')).join(' ');
  const r = await s.post('/strudel', { strom: 2, text: `note("${g}").room(0.5)` });
  assert.equal(r.code, 200, JSON.stringify(r));
  assert.match(r.j.hinweise[0], /^room has no effect on a stream/);
  assert.match(r.j.hinweise[1], /^Low hits together on step 5/);
  assert.equal(r.j.hinweise.length, 2);
});

test('the group write names the deaf field per stream', T, async (t) => {
  const s = await live(t, 'tb3', 62);
  s.o.kern.uhr = { sample: 0, mono_ns: Number(process.hrtime.bigint()), beat: 100, bpm: 240, bpm_pro_s: 0 };
  const fs = await import('node:fs'), path = await import('node:path');
  let aus = false;
  const attrappe = (ordner) => (async () => {
    while (!aus) {
      try {
        const v = JSON.parse(fs.readFileSync(path.join(ordner, 'strom1.von.json'), 'utf8'));
        if (v.gruppe && typeof v.ziel_beat === 'number') { fs.writeFileSync(path.join(ordner, 'status.json'), JSON.stringify({ nr: 2, ab_beat: v.ziel_beat, fehler: null, taub: [], taub_muster: null, gruppe: v.gruppe })); return; }
      } catch { /* not there yet */ }
      await new Promise((f) => setTimeout(f, 10));
    }
  })();
  attrappe(s.muster); attrappe(`${s.muster}2`);
  const r = await s.post('/strudel/gruppe', { muster: [{ strom: 1, text: 's("bd*4")' }, { strom: 2, text: 'note("c3 ~ ~ ~").delay(0.3)' }] });
  aus = true;
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const je = Object.fromEntries(r.j.stroeme.map((x) => [x.strom, x.hinweise]));
  assert.deepEqual(je[1], []);
  assert.match(je[2][0], /^delay has no effect on a stream/);
});

// Wave 28 G2: several pitches on a graph that plays one pitch until a key follow knob is opened
test('G2 a write, the dry run and the group write say that the graph plays one pitch; one pitch and a following graph say nothing', T, async (t) => {
  const s = await live(t, 'tb4', 63);
  const fs = await import('node:fs'), path = await import('node:path');
  const rezepte = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'instruments', 'modular_dsp', 'demos', 'recipes');
  const graphOrdner = process.env.CYPHERDJ_BK_ORDNER;
  for (const n of ['percussion-tom', 'lead-fm']) fs.copyFileSync(path.join(rezepte, `${n}.json`), path.join(graphOrdner, `${n}.json`));
  s.o.stand.graphen_geladen = { ...s.o.stand.graphen_geladen, 'erz/2': 'percussion-tom', 'erz/3': 'lead-fm' };
  const w = async (strom, text, extra = {}) => { const r = await s.post('/strudel', { strom, text, ...extra }); assert.equal(r.code, 200, JSON.stringify(r)); return r.j; };
  const melodie = 'note("c3 e3 g3 c3")';
  const trocken = await w(2, melodie, { pruefen: true });
  assert.ok(trocken.hinweise.some((h) => h === 'stream 2 carries the graph percussion-tom, which plays every note at one pitch until knob 6 Key follow is opened: this pattern writes 3 different pitches. Open the knob with regler erz/2/bk/6 1, or write one pitch.'), JSON.stringify(trocken.hinweise));
  const echt = await w(2, melodie);
  assert.match(echt.hinweise.at(-1), /^stream 2 carries the graph percussion-tom, which plays every note at one pitch until knob 6 Key follow is opened/);
  assert.deepEqual((await w(2, 'note("c3 ~ ~ ~")')).hinweise, [], 'one pitch: nothing');
  assert.deepEqual((await w(3, melodie)).hinweise, [], 'a graph that follows the keys: nothing');
});
