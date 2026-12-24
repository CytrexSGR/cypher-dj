// Rack play-in end to end on the real page server (W3-D fix round): a pad hit as the core reports it (`/e/pad`, spur 129 = the kit of stream 1, no `strom` field)
// enters through the real event path (Oberflaeche.vomKern -> Router hook), a pass is written through the real POST /strudel path, and the text comes back from the
// stream folder. The core clock is fed by hand (vomKern '/uhr'); the stand-in of the core is not asked for pad maps (its own map check stops at spur 128, W3-C).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer } from './support/echter_server.mjs';
import { innen } from './support/inside.mjs';
import { schreibeKit } from './support/kit_build.mjs';
import { leseMusterStand } from '../../generator/src/pattern_state.mjs';
import { leseText } from '../project/rack_take.ts';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '30000';
const T = { timeout: 300_000 };

test('pad hits of /e/pad (spur 129) become the rack-take block of stream 1 through the real write path', T, async (t) => {
  const { o, url, post, muster } = await echterServer(t, 'ra1', 12);
  schreibeKit(path.join(o.opt.kits, 'techno'), { noten: [36, 38], frames: 480 });
  fs.writeFileSync(path.join(muster, 'kit_ziel'), 'kit:techno\n');
  await o.proj.sitzung.liveOeffnen('andreas');
  const i = innen(o);
  const r = await post('/rack/aufnahme', { aktion: 'start', takte: 1, raster: '1/16' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const pad = (ton, vel, beat) => i.vomKern('/e/pad', { quelle: 4, kanal: 10, ton: 44, vel, spur: 129, ton_ziel: ton, sample: 0n, beat });
  i.vomKern('/uhr', { beat: 0, bpm: 120 });
  pad(36, 100, 0.01); pad(38, 90, 2.0); pad(36, 0, 2.1);   // the last one is a note off: no hit
  pad(36, 100, 1.0);
  assert.equal((await (await fetch(`${url}/rack/aufnahme?strom=1`)).json()).offen, 3);
  i.vomKern('/uhr', { beat: 3.1, bpm: 120 });
  await new Promise((ok) => setTimeout(ok, 50));
  for (let n = 0; n < 200 && !(leseMusterStand(muster).text ?? '').includes('rack-take begin'); n++) await new Promise((ok) => setTimeout(ok, 50));
  const text = leseMusterStand(muster).text ?? '';
  const g = leseText(text).gitter;
  assert.ok(g, `no block was written: ${text}`);
  const schritte = (ton) => g.reihen.find((x) => x.ton === ton)?.vel.flatMap((v, k) => (v > 0 ? [k] : []));
  assert.deepEqual(schritte(36), [0, 4]);
  assert.deepEqual(schritte(38), [8]);
});

test('S2: REC takes a click of the player (POST /rack/anspielen) and never a call of Cypher', T, async (t) => {
  const { o, url, post, muster } = await echterServer(t, 'ra2', 13);
  schreibeKit(path.join(o.opt.kits, 'techno'), { noten: [36, 38], frames: 480 });
  fs.writeFileSync(path.join(muster, 'kit_ziel'), 'kit:techno\n');
  const offen = async () => (await (await fetch(`${url}/rack/aufnahme?strom=1`)).json()).offen;
  innen(o).vomKern('/uhr', { beat: 0, bpm: 120 });
  assert.equal((await post('/rack/aufnahme', { aktion: 'start', takte: 4 })).code, 200);
  assert.equal((await post('/rack/anspielen', { note: 36 }, { 'x-djk-quelle': 'cypher' })).code, 200);
  assert.equal(await offen(), 0, 'what Cypher plays is not recorded');
  assert.equal((await post('/rack/anspielen', { note: 38, vel: 64.4 })).code, 200);
  assert.equal(await offen(), 1, 'the click of the player is one hit of the take');
});

test('S1: a pad hit of the core reaches the page at once, as `rack_pad` on /strom', T, async (t) => {
  const { o, url } = await echterServer(t, 'ra3', 14);
  const abbruch = new AbortController();
  t.after(() => abbruch.abort());
  const r = await fetch(`${url}/strom`, { signal: abbruch.signal });
  const leser = r.body.getReader(), dekoder = new TextDecoder();
  let text = '';
  const i = innen(o);
  await leser.read();   // the start frame: the stream is registered
  i.vomKern('/e/pad', { quelle: 4, kanal: 10, ton: 44, vel: 101, spur: 129, ton_ziel: 38, sample: 0n, beat: 1.5 });
  i.vomKern('/e/pad', { quelle: 4, kanal: 10, ton: 44, vel: 0, spur: 129, ton_ziel: 38, sample: 0n, beat: 1.7 });   // note off: not a hit
  i.vomKern('/e/pad', { quelle: 4, kanal: 10, ton: 44, vel: 90, spur: 3, ton_ziel: 38, sample: 0n, beat: 1.8 });   // a project track: not a rack pad
  const frist = setTimeout(() => abbruch.abort(), 4000);
  while (!text.includes('rack_pad')) text += dekoder.decode((await leser.read()).value);
  clearTimeout(frist);
  const zeilen = text.split('\n\n').filter((z) => z.includes('"rack_pad"')).map((z) => JSON.parse(z.slice(z.indexOf('data: ') + 6)));
  assert.deepEqual(zeilen, [{ a: 'rack_pad', f: { strom: 1, note: 38, vel: 101 } }]);
});
