// Wave 25 S4/S5: the stream lists in the tool schemas and what the tool texts say about the streams. Reads the tool tables directly, no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WERKZEUGE_LIVE } from '../hand_live.ts';
import { WERKZEUGE_BIBLIOTHEK } from '../hand_library.ts';
import { WERKZEUGE_WEITER } from '../hand_weiter.ts';
import { WERKZEUGE_PROJ } from '../hand_proj.ts';
import { WERKZEUGE_PROJ_CLIPS } from '../hand_proj_clips.ts';
import { BK_STROEME, STROM_KANAL } from '../../contract/streams.ts';

const ALLE = [...WERKZEUGE_LIVE, ...WERKZEUGE_BIBLIOTHEK, ...WERKZEUGE_WEITER, ...WERKZEUGE_PROJ, ...WERKZEUGE_PROJ_CLIPS];
const werkzeug = (n) => ALLE.find((t) => t.name === n);

test('S4 graph: the kanal enum lists every Baukasten stream, erz/9 and erz/10 included', () => {
  const e = werkzeug('graph').inputSchema.properties.kanal.enum;
  for (const s of BK_STROEME) assert.ok(e.includes(STROM_KANAL[s]), `${STROM_KANAL[s]} missing in ${JSON.stringify(e)}`);
  assert.ok(e.includes('erz/9') && e.includes('erz/10'));
});

test('S4 strudel: the strom enum lists every Baukasten stream, 9 and 10 included', () => {
  const e = werkzeug('strudel').inputSchema.properties.strom.enum;
  for (const s of BK_STROEME) assert.ok(e.includes(s), `${s} missing in ${JSON.stringify(e)}`);
});

test('S4 every tool whose text names stream 9 and stream 10 and takes a stream or channel as an enum offers both (the envelope-ring tools are the one documented exception: stream 10 has no slot in any kern)', () => {
  const RING = new Set(['oszilloskop', 'mischung']);
  const zu = [];
  const sammle = (o, pfad, aus) => {
    if (!o || typeof o !== 'object') return;
    for (const [k, v] of Object.entries(o)) {
      if (/^(strom|kanal)$/.test(k) && v?.enum) aus.push({ pfad: `${pfad}.${k}`, enum: v.enum });
      sammle(v, `${pfad}.${k}`, aus);
    }
  };
  for (const t of ALLE) {
    if (!/\b(erz\/10|9, 10|streams? 9\b)/.test(t.description ?? '')) continue;
    const aus = [];
    sammle(t.inputSchema, t.name, aus);
    for (const a of aus) {
      const hat10 = a.enum.includes(10) || a.enum.includes('erz/10');
      if (!hat10 && !RING.has(t.name)) zu.push(a.pfad);
    }
  }
  assert.deepEqual(zu, [], `stream enums without stream 10: ${zu.join(', ')}`);
});

test('S4 the ring list of oszilloskop names erz/9 and, since wave 28 K4 (extension channel 16 of the ring), erz/10: the enum follows OSZI_KANAELE', () => {
  assert.match(werkzeug('oszilloskop').description, /erz\/9/);
  assert.match(werkzeug('oszilloskop').inputSchema.properties.kanal.enum.join(' '), /erz\/10/);
});

test('S5 oszilloskop: the text says a stream channel is read before its fader and where the level after the fader is read (pegel)', () => {
  const d = werkzeug('oszilloskop').description;
  assert.match(d, /A stream channel \(erz\/5\.\.7, 9\) is read before its fader, like strom\/<n> in pegel: a stream whose fader is closed still shows its level here/);
  assert.match(d, /pegel/, 'points to pegel for the level after the fader (spur/<k>)');
  assert.match(d, /erz\/10 needs a core of 2026-12-05 or later/);   // wave 28 K4: stream 10 has a ring channel in the extension block
});
