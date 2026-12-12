// Wave Editor mini, the pure part (public/production/wave_mini.js): views, selection, snap, commands, keys, ops, the pad name rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SR, ansichtPassend, begrenze, zoomAnsicht, scrolleAnsicht, zentriere, bereichAus, randBei, rastenFrame, fensterFrames, gitterFrames, fensterBefehl, versatzBefehl,
  neuerStart, kitZiel, bankText, aktionDerTaste, opsFuer, opsOhne, opText, auswahlText, AKTIONEN,
} from '../public/production/wave_mini.js';
import { bankAusText } from '../sampler/kit.ts';

const clip = (x = {}) => ({ id: 'c1', art: 'audio', name: 'vox', start_beat: 4, laenge_beats: 4, offset_s: 1, warp: null, ...x });
const projekt = { tempo_bpm: 120, tempo_karte: null, taktart: [4, 4] };

test('the view opens on the clip window with a margin, zooms around the pointer and stays inside the buffer', () => {
  const a = ansichtPassend({ von: 48000, bis: 144000 }, 480000);
  assert.ok(a.von < 48000 && a.bis > 144000 && a.von >= 0 && a.bis <= 480000);
  assert.deepEqual(ansichtPassend(null, 1000), { von: 0, bis: 1000 });
  const z = zoomAnsicht({ von: 0, bis: 1000 }, 0.5, 500, 1000);
  assert.deepEqual(z, { von: 250, bis: 750 }, 'the frame under the pointer keeps its place');
  assert.deepEqual(zoomAnsicht({ von: 0, bis: 1000 }, 100, 0, 1000), { von: 0, bis: 1000 }, 'no wider than the buffer');
  assert.equal(zoomAnsicht({ von: 0, bis: 1000 }, 0.0001, 10, 1000).bis - zoomAnsicht({ von: 0, bis: 1000 }, 0.0001, 10, 1000).von, 64);
  assert.deepEqual(scrolleAnsicht({ von: 100, bis: 200 }, -500, 1000), { von: 0, bis: 100 });
  assert.deepEqual(zentriere({ von: 0, bis: 100 }, 990, 1000), { von: 900, bis: 1000 });
  assert.deepEqual(begrenze({ von: -5, bis: 20 }, 1000), { von: 0, bis: 64 });
});

test('a selection is ordered, rounded, clipped, and at least 4 frames', () => {
  assert.deepEqual(bereichAus(500, 100, 1000), { von: 100, bis: 500 });
  assert.deepEqual(bereichAus(-10, 5000, 1000), { von: 0, bis: 1000 });
  assert.equal(bereichAus(10, 12, 1000), null);
  assert.equal(randBei({ von: 100, bis: 200 }, { von: 0, bis: 1000 }, 103, 1000), 'von');
  assert.equal(randBei({ von: 100, bis: 200 }, { von: 0, bis: 1000 }, 198, 1000), 'bis');
  assert.equal(randBei({ von: 100, bis: 200 }, { von: 0, bis: 1000 }, 500, 1000), null);
  assert.equal(rastenFrame(130, 100, 0), 100);
  assert.equal(rastenFrame(160, 100, 50), 150);
  assert.equal(rastenFrame(130, 0, 0), 130);
});

test('the clip window in frames; a warped clip has none', () => {
  assert.deepEqual(fensterFrames(clip(), projekt), { von: SR, bis: SR + 2 * SR });   // 4 beats at 120 BPM = 2 s
  assert.equal(fensterFrames(clip({ warp: { an: true } }), projekt), null);
  assert.equal(fensterFrames({ art: 'midi' }, projekt), null);
  assert.equal(gitterFrames(clip(), projekt, 1), SR / 2);
});

test('TRIM is one clip_aendern; the slip moves only the offset and stays inside the buffer', () => {
  const b = fensterBefehl(clip(), projekt, { von: 24000, bis: 72000 });
  assert.deepEqual(b, { befehl: 'clip_aendern', clip_id: 'c1', offset_s: 0.5, laenge_beats: 2 });
  assert.deepEqual(versatzBefehl(clip(), projekt, 24000, 480000), { befehl: 'clip_aendern', clip_id: 'c1', offset_s: 1.5 });
  assert.equal(versatzBefehl(clip(), projekt, -10 * SR, 480000).offset_s, 0, 'not before the start');
  assert.equal(versatzBefehl(clip({ offset_s: 0 }), projekt, -10, 480000), null, 'no change: no command');
  assert.equal(versatzBefehl(clip({ warp: { an: true } }), projekt, 100, 480000), null);
});

test('a new clip starts on a bar line behind the last clip of the track', () => {
  assert.equal(neuerStart(projekt, { clips: [clip(), clip({ start_beat: 6, laenge_beats: 3 })] }), 12);
  assert.equal(neuerStart(projekt, { clips: [clip({ start_beat: 0, laenge_beats: 8 })] }), 8);
  assert.equal(neuerStart(projekt, { clips: [] }), 0);
});

test('the kit target is the last used kit track, else the last one, else none', () => {
  const kit = (id, k) => ({ id, geraet: { art: 'intern', name: 'kit', kit: k } });
  const p = { spuren: [kit('s1', 'a'), { id: 's2', geraet: { art: 'intern', name: 'rb338' } }, kit('s3', 'b')] };
  assert.equal(kitZiel(p, null).spur_id, 's3');
  assert.equal(kitZiel(p, 's1').kit, 'a');
  assert.equal(kitZiel(p, 'weg').spur_id, 's3');
  assert.equal(kitZiel({ spuren: [] }, null), null);
});

test('the pad name rule is the one of the server', () => {
  for (const t of ['Snare Hit', 'kick', '808 sub', 'Über Bass!', "don't", '', '   ', 'a'.repeat(40), '__x__', '9', 'ÄÖÜ', 'tom 1 / tom 2'])
    assert.equal(bankText(t), bankAusText(t, 't01'), JSON.stringify(t));
});

test('keys map to actions; Ctrl belongs to the page; Alt+letter is the browser\'s', () => {
  const k = (key, x = {}) => aktionDerTaste({ key, ...x });
  assert.equal(k(' '), 'vorhoeren'); assert.equal(k('i'), 'fade_ein'); assert.equal(k('O'), 'fade_aus'); assert.equal(k('n'), 'normalisieren');
  assert.equal(k('Delete'), 'loeschen'); assert.equal(k('k'), 'ins_kit'); assert.equal(k('c'), 'als_clip'); assert.equal(k('t'), 'trim');
  assert.equal(k('+'), 'lauter'); assert.equal(k('-'), 'leiser'); assert.equal(k('0'), 'alles');
  assert.equal(k('z', { ctrlKey: true }), null); assert.equal(k('a', { metaKey: true }), null);
  assert.equal(k('i', { altKey: true }), null); assert.equal(k('+', { altKey: true }), 'lauter');
  assert.equal(k('q'), null);
  for (const a of AKTIONEN) assert.ok(a.id && a.text && a.titel, a.id);
});

test('the ops of an action; fades and cut need a selection, the rest takes the whole clip', () => {
  const sel = { von: 10, bis: 100 };
  assert.deepEqual(opsFuer('fade_ein', sel).ops, [{ op: 'fade', bereich: { von: 10, bis: 100 }, richtung: 'ein', kurve: 'equal_power' }]);
  assert.equal(opsFuer('fade_aus', sel, { shiftKey: true }).ops[0].kurve, 'linear');
  assert.ok(opsFuer('fade_ein', null).fehler);
  assert.ok(opsFuer('loeschen', null).fehler);
  assert.deepEqual(opsFuer('normalisieren', null).ops, [{ op: 'normalisieren', art: 'spitze', ziel: -1 }]);
  assert.deepEqual(opsFuer('normalisieren', sel, { shiftKey: true }).ops, [{ op: 'normalisieren', art: 'lufs', ziel: -14, bereich: { von: 10, bis: 100 } }]);
  assert.deepEqual(opsFuer('umkehren', sel).ops, [{ op: 'umkehren', bereich: { von: 10, bis: 100 } }]);
  assert.equal(opsFuer('leiser', null).ops[0].db, -1); assert.equal(opsFuer('lauter', null, { altKey: true }).ops[0].db, 0.1);
  assert.equal(opsFuer('als_clip', sel), null);
  assert.deepEqual(opsOhne([1, 2, 3], 1), [1, 3]);
  assert.match(opText({ op: 'fade', richtung: 'ein', bereich: { von: 0, bis: 48000 } }), /^fade ein 0\.000 s\.\.1\.000 s$/);
  assert.match(auswahlText(sel, 1000), /selection .* 10 frames|90 frames/);
});
