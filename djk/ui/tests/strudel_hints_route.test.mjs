// Wave 25 S1: POST /strudel and POST /strudel/gruppe say in `hinweise` that the stream cannot sound the pattern. Real page server, real check child;
// the graphs are the state of the page server (what the core reports through /e/graph), the stream processes are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer } from './support/echter_server.mjs';

process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';   // the 2 s wall-clock limit of the pattern check child loses on a starved core and then answers its time limit (a 400) instead of what is examined here; the cap only bounds a hang
belegeTestInstanz();
const T = { timeout: 300_000 };
const EFF = { format: 'baukasten/2', name: 'eff', stimmen: 1, knoten: [{ id: 'e', art: 'eingang' }, { id: 'o', art: 'ausgang' }], kanten: [] };
const live = async (t, name, versatz) => {
  const s = await echterServer(t, name, versatz);
  fs.writeFileSync(path.join(process.env.CYPHERDJ_BK_ORDNER, 'eff.json'), JSON.stringify(EFF));
  assert.equal((await s.o.proj.sitzung.liveOeffnen('andreas')).code, 200);
  return s;
};
const hinweise = async (s, strom, text) => {
  const r = await s.post('/strudel', { strom, text });
  assert.equal(r.code, 200, JSON.stringify(r));
  return r.j.hinweise;
};

test('(a) s("hh*16") on a stream that carries an instrument graph: the hint says note(...) plays it; note(...) gives none', T, async (t) => {
  const s = await live(t, 'sh1', 17);
  s.o.setzeGraphenGeladen({ 'erz/5': 'lead-fm' });
  const h = await hinweise(s, 5, 's("hh*16")');
  assert.equal(h.length, 1, JSON.stringify(h));
  assert.match(h[0], /^stream 5 carries the instrument graph lead-fm: it is played by note\(\.\.\.\), s\(\.\.\.\) triggers nothing here/);
  assert.deepEqual(await hinweise(s, 5, 'note("c3*4")'), []);
});

test('(b) a Baukasten stream without an instrument: the hint says nothing will sound and how to load one, for any pattern', T, async (t) => {
  const s = await live(t, 'sh2', 18);
  for (const text of ['note("c3*4")', 's("hh*16")']) {
    const h = await hinweise(s, 6, text);
    assert.equal(h.length, 1, JSON.stringify([text, h]));
    assert.match(h[0], /^stream 6 has no instrument: nothing will sound\. Load one with graph \{kanal: "erz\/6", name\}/);
  }
});

test('writing silence gives no hint, on a stream without an instrument too', T, async (t) => {
  const s = await live(t, 'sh3', 19);
  assert.deepEqual(await hinweise(s, 6, 'silence'), []);
  assert.deepEqual(await hinweise(s, 6, 'note("~ c3").slow(64)'), [], 'no event in 8 bars: a pattern that counts as silence');
});

test('(c) an effect graph on a Baukasten stream: the hint names it and the way out', T, async (t) => {
  const s = await live(t, 'sh4', 20);
  const g = await s.post('/graph', { kanal: 'erz/10', name: 'eff' });
  assert.equal(g.code, 200, JSON.stringify(g));
  const h = await hinweise(s, 10, 'note("c3*4")');
  assert.equal(h.length, 1, JSON.stringify(h));
  assert.match(h[0], /^stream 10 carries the effect graph eff and no instrument: nothing will sound\. Take the effect off with graph \{kanal: "erz\/10", name: ""\}/);
});

test('the streams that have a sound of their own say nothing: stream 1 with s(...), stream 3 with a pitch (negative control)', T, async (t) => {
  const s = await live(t, 'sh5', 21);
  assert.deepEqual(await hinweise(s, 1, 's("bd*4")'), []);
  assert.deepEqual(await hinweise(s, 3, 'note("c4*4")'), []);
});

test('the group write carries the same hints per stream', T, async (t) => {
  const s = await live(t, 'sh6', 22);
  s.o.kern.uhr = { sample: 0, mono_ns: Number(process.hrtime.bigint()), beat: 100, bpm: 240, bpm_pro_s: 0 };
  s.o.setzeGraphenGeladen({ 'erz/5': 'lead-fm' });
  // stand-ins of the stream processes: they answer the group pair at once with a landed status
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
  attrappe(`${s.muster}5`); attrappe(`${s.muster}6`); attrappe(s.muster);
  const r = await s.post('/strudel/gruppe', { muster: [{ strom: 5, text: 's("hh*16")' }, { strom: 6, text: 'note("c3")' }, { strom: 1, text: 's("bd*4")' }] });
  aus = true;
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const je = Object.fromEntries(r.j.stroeme.map((x) => [x.strom, x.hinweise]));
  assert.match(je[5][0], /^stream 5 carries the instrument graph lead-fm/);
  assert.match(je[6][0], /^stream 6 has no instrument/);
  assert.deepEqual(je[1], []);
});
