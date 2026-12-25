// The key "↺ HOLD" of the channel strips (public/snap_back.js): held down it holds while the finger is there, tapped it stays lit until the next tap.
// The page server is the dummy: the messages the page says to /snap-back are collected in the page. SNAP_SHOTS=<folder> keeps a picture per screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { starteSeite, warte, bis } from '../check/page_mock.mjs';
import { pultContainerPfad, pultPlaceIds } from '../../contract/pult.ts';

const FAKE = `window.__snap = []; const real = window.fetch; window.fetch = (u, o) => {
  if (String(u) !== '/snap-back' || o?.method !== 'POST') return real(u, o);
  const d = JSON.parse(o.body); window.__snap.push(d);
  const held = d.action === 'release' ? [] : [{ place: d.place, by: 'andreas', touched: 0 }];
  return Promise.resolve(new Response(JSON.stringify({ ok: true, held, kept: false, holding: true }), { status: 200, headers: { 'content-type': 'application/json' } }));
}; 1`;
const KEY = (i) => `.zug[data-kanalzug="${pultContainerPfad[i]}"] [data-snap-hold]`;
const said = (s) => s.w(`window.__snap.filter((d) => d.action !== 'alive').map((d) => d.action + ' ' + d.place)`);

test('the hold key: held with the finger, latched by a tap, on every strip without covering PFL', async () => {
  const s = await starteSeite({ breite: 1920, hoehe: 1080 });
  try {
    await s.b.oeffne(s.url);
    await bis(s, `document.querySelectorAll('.zug [data-snap-hold]').length`, (n) => n >= pultPlaceIds.length);
    await warte(800);
    await s.w(FAKE);
    const at = await s.b.mitte(KEY(0));
    await s.b.maus('mouseMoved', at.x, at.y, { buttons: 0 });
    await s.b.maus('mousePressed', at.x, at.y);
    await warte(700);
    await s.b.maus('mouseReleased', at.x, at.y);
    await warte(200);
    assert.deepEqual(await said(s), ['hold A', 'release A']);
    assert.ok(await s.w(`window.__snap.some((d) => d.action === 'alive')`), 'says it is still held');

    await s.w('window.__snap.length = 0');
    await s.b.klick(KEY(0));
    await warte(400);
    assert.deepEqual(await said(s), ['hold A'], 'a tap stays lit');
    assert.equal(await s.w(`document.querySelector('${KEY(0)}').getAttribute('aria-pressed')`), 'true');
    await s.b.klick(KEY(0));
    await warte(400);
    assert.deepEqual(await said(s), ['hold A', 'release A']);
    assert.equal(await s.w(`document.querySelector('${KEY(0)}').getAttribute('aria-pressed')`), 'false');

    for (const [breite, hoehe] of [[2560, 1390], [1920, 1080], [1366, 768]]) {
      await s.b.sende?.('Emulation.setDeviceMetricsOverride', { width: breite, height: hoehe, deviceScaleFactor: 1, mobile: false });
      await warte(500);
      const bad = await s.w(`[...document.querySelectorAll('.zug [data-snap-hold]')].filter((k) => k.offsetParent).flatMap((k) => {
        const z = k.closest('.zug'), r = k.getBoundingClientRect(), p = z.querySelector('.pfl').getBoundingClientRect(), box = z.getBoundingClientRect();
        const over = r.left < p.right - 1 && r.right > p.left + 1 && r.top < p.bottom - 1 && r.bottom > p.top + 1;
        const out = r.right > box.right + 1 || r.bottom > box.bottom + 1;
        return over || out || r.width < 24 || r.height < 12 || k.scrollWidth > k.clientWidth + 1 ? [{ strip: z.dataset.kanalzug, at: [over, out, r.top, r.bottom, p.top, p.bottom, box.bottom, r.width, r.height].join(' ') }] : [];
      })`);
      assert.deepEqual(bad, [], `${breite}x${hoehe}`);
      if (process.env.SNAP_SHOTS) await s.b.bild(`${process.env.SNAP_SHOTS}/strips-${breite}.png`);
    }
  } finally { await s.stoppe(); }
});
