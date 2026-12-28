// proj_count (track_count.ts, hand_count.ts): tracks at once, bass lines and hits per bar, against the bars that hit.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { count, lines, measure, silent, voicesIn } from '../track_count.ts';

const notes = (n, bars, tb = 4) => Array.from({ length: n * bars }, (_, i) => ({ beat: (i * tb) / n, laenge: 0.2, ton: 36, vel: 100 }));
const midi = (bar, bars, n, x = {}) => ({ art: 'midi', start_beat: (bar - 1) * 4, laenge_beats: bars * 4, noten: notes(n, bars), ...x });
const audio = (bar, bars, x = {}) => ({ art: 'audio', start_beat: (bar - 1) * 4, laenge_beats: bars * 4, ...x });
const project = () => ({
  taktart: [4, 4], marker: [{ beat: 0, name: 'Drop' }, { beat: 32, name: 'Drop 2' }], gruppen: [{ id: 'g1', mute: false }],
  spuren: [
    { id: 's1', name: 'Kick', clips: [midi(1, 16, 4)] },
    { id: 's2', name: 'Acid Low', clips: [midi(1, 16, 8)] },
    { id: 's3', name: 'Tribal Low', clips: [midi(9, 8, 8)], ausgang: { art: 'gruppe', id: 'g1' } },
    { id: 's4', name: 'Voice', clips: [audio(9, 4)] },
    { id: 's5', name: 'Below', clips: [midi(9, 8, 1)] }],
});

test('the crowded part shows against the bars that hit', () => {
  const c = count(project());
  assert.deepEqual(measure(c, { from: 1, to: 8 }), { tracks: 2, hits: 12, bass: ['Acid Low'] });
  assert.deepEqual(lines(c, { from: 1, to: 16 }, 8, { from: 1, to: 8 }), [
    { bars: '1-8', part: 'Drop', tracks: 2, hits: 12, bass: ['Acid Low'], more: 0 },
    { bars: '9-16', part: 'Drop 2', tracks: 4.5, hits: 22, bass: ['Acid Low', 'Tribal Low'], more: 2.5 }]);
  assert.equal(c.end, 16);
});

test('muted tracks, muted groups and tracks beside a solo are left out and named', () => {
  const p = project();
  p.spuren[0].mute = true; p.gruppen[0].mute = true;
  assert.deepEqual(count(p).muted, ['Kick', 'Tribal Low']);
  const q = project();
  q.gruppen[0].solo = true;
  assert.deepEqual([...silent(q)].map((s) => s.name), ['Kick', 'Acid Low', 'Voice', 'Below']);
});

test('resting and muted clips, empty clips and notes behind the clip end do not count; an early note belongs to its bar', () => {
  const p = { taktart: [4, 4], spuren: [
    { id: 's1', name: 'a', clips: [midi(1, 4, 4, { ruht: true }), audio(1, 4, { stumm: true }), { art: 'midi', start_beat: 0, laenge_beats: 16, noten: [] }] },
    { id: 's2', name: 'b', clips: [{ art: 'midi', start_beat: 0, laenge_beats: 8, noten: [{ beat: 0 }, { beat: 3.98 }, { beat: 9 }] }] }] };
  const c = count(p);
  assert.deepEqual(voicesIn(c, { from: 1, to: 4 }), [{ name: 'b', bars: [1, 1, 0, 0] }]);
  assert.equal(c.part(1), undefined);
});

test('other meters count their own bars', () => {
  const c = count({ taktart: [3, 4], spuren: [{ id: 's1', name: 'a', clips: [{ art: 'midi', start_beat: 0, laenge_beats: 6, noten: notes(3, 2, 3) }] }] });
  assert.deepEqual(voicesIn(c, { from: 1, to: 2 }), [{ name: 'a', bars: [3, 3] }]);
});

test('the tool: whole answer, detail, and every refusal in words', async (t) => {
  let answer = [200, { slug: 'x', projekt: project() }];
  const seen = [];
  const s = http.createServer((q, a) => { seen.push(`${q.method} ${q.url}`); a.writeHead(answer[0], { 'content-type': 'application/json' }); a.end(JSON.stringify(answer[1])); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => s.close());
  process.argv.push('--seite', `http://127.0.0.1:${s.address().port}`);
  const { WERKZEUGE_COUNT } = await import('../hand_count.ts');
  const run = WERKZEUGE_COUNT[0].lauf;
  const r = await run({ yardstick: '1-8', bars: '9-99' });
  assert.equal(r.code, 200);
  assert.deepEqual(r.j.lines.map((l) => [l.bars, l.more]), [['9-12', 3], ['13-16', 2]]);
  assert.deepEqual((await run({ detail: true, bars: '8-9' })).j.tracks.find((x) => x.name === 'Voice'), { name: 'Voice', hits: '0 1' });
  assert.deepEqual((await run({ bass: ['Kick'] })).j.lines[0].bass, ['Kick']);
  for (const [args, text] of [[{ bars: '9-8' }, /range of bars/], [{ bars: '0-4' }, /range of bars/], [{ yardstick: '1-40' }, /ends at bar 16/], [{ bars: '40-44' }, /ends at bar 16/],
    [{ bass: ['Nope'] }, /"Nope"/], [{ step: 0 }, /step/]]) {
    const x = await run(args);
    assert.equal(x.code, 400, JSON.stringify(args));
    assert.match(x.j.text, text);
  }
  answer = [200, { projekt: null }];
  assert.equal((await run({})).j.fehler, 'kein_projekt');
  assert.ok(seen.every((x) => x === 'GET /proj/aktuell'), 'only reads');
});
