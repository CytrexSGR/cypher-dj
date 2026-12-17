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
