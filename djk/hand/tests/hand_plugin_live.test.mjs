// A foreign plugin instrument in the live bass/melody host: the hand tools instrumente (bass/melodie plugin + plugin_id), plugins (gruppe, takte)
// and the plugin art in ueberblick, against a stand-in page server and a stand-in djk-instrumente script (never the real studio).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const INDEX = [
  { id: 'v1', format: 'vst3', pfad: '/home/x/.vst3/Vital.vst3', uid: 'Vital', name: 'Vital', art: 'instrument', status: 'ok', klasse: 0 },
  { id: 'v2', format: 'vst3', pfad: '/home/x/.vst3/Multi.vst3', uid: 'Abc', name: 'Second', art: 'instrument', status: 'ok', klasse: 2 },
  { id: 'e1', format: 'vst3', pfad: '/x/Eq.vst3', uid: 'Eq', name: 'EQ', art: 'effekt', status: 'ok', klasse: 0 },
  { id: 'b1', format: 'vst3', pfad: '/x/Bad.vst3', uid: 'Bad', name: 'Bad', art: 'instrument', status: 'blockiert', grund: 'absturz', klasse: 0 },
  { id: 'l1', format: 'lv2', pfad: 'urn:x:synth', uid: '', name: 'LV2 synth', art: 'instrument', status: 'ok', klasse: 0 },
];

async function aufbau(t, antworten = () => undefined) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-live-hand-'));
  const spur = path.join(dir, 'gerufen'), skript = path.join(dir, 'djk-instrumente');
  fs.writeFileSync(skript, `#!/bin/sh\necho "$@" >> ${spur}\necho "  wirt bass    started (plugin)"\n`, { mode: 0o755 });
  const gesehen = [], stand = { autonom2: true, autonom3: true, gestoppt: false, hand_gestoppt: false };
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      const koerper = b ? JSON.parse(b) : null;
      gesehen.push({ methode: q.method, pfad: q.url, koerper });
      let r = antworten(q.method, q.url, koerper, stand);
      if (r === undefined) {
        if (q.url === '/plugins') r = [200, { plugins: INDEX, scan: {} }];
        else if (q.url === '/lage') r = [200, { ki: { gestoppt: stand.gestoppt }, studio: { stroeme: [{ strom: 2, autonom: stand.autonom2 }, { strom: 3, autonom: stand.autonom3 }] } }];
        else if (q.url === '/hand/ich') r = [200, { stufe: 'schreiben', gestoppt: stand.hand_gestoppt }];
        else if (q.url.startsWith('/plugins/live/')) r = [200, { ok: true }];
        else r = [404, { fehler: 'unbekannt' }];
      }
      a.writeHead(r[0], { 'content-type': 'application/json' }); a.end(JSON.stringify(r[1]));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`], env: { ...process.env, DJK_INSTRUMENTE: skript } }));
  t.after(async () => { await c.close(); s.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const aufrufe = () => (fs.existsSync(spur) ? fs.readFileSync(spur, 'utf8').trim().split('\n') : []);
  const ruf = async (name, args) => { const r = await c.callTool({ name, arguments: args }); let j; try { j = JSON.parse(r.content[0].text); } catch { j = { text: r.content[0].text }; } return { fehler: r.isError === true, j, text: r.content[0].text }; };
  return { c, gesehen, stand, aufrufe, ruf };
}

test('instrumente: bass/melodie plugin resolves the plugin ID to the identity djk-instrumente takes; a multi-class VST3 carries @klasse; LV2 ends in #', async (t) => {
  const { aufrufe, ruf } = await aufbau(t);
  assert.equal((await ruf('instrumente', { bass: 'plugin', plugin_id: 'v1' })).fehler, false);
  assert.equal((await ruf('instrumente', { melodie: 'plugin', plugin_id: 'v2' })).fehler, false);
  assert.equal((await ruf('instrumente', { bass: 'plugin', plugin_id: 'l1' })).fehler, false);
  assert.equal((await ruf('instrumente', { bass: 'surge' })).fehler, false);
  assert.deepEqual(aufrufe(), [
    '--bass plugin:vst3:/home/x/.vst3/Vital.vst3#Vital',
    '--melodie plugin:vst3:/home/x/.vst3/Multi.vst3#Abc@2',
    '--bass plugin:lv2:urn:x:synth#',
    '--bass surge',
  ]);
});

test('instrumente: an unknown ID, an effect and a blocked entry are refused clearly; a missing or stray plugin_id and bad kinds call nothing', async (t) => {
  const { aufrufe, ruf, gesehen } = await aufbau(t);
  const r1 = await ruf('instrumente', { bass: 'plugin', plugin_id: 'nope' }); assert.deepEqual([r1.fehler, r1.j.fehler], [true, 'plugin_unbekannt']);
  const r2 = await ruf('instrumente', { bass: 'plugin', plugin_id: 'e1' }); assert.deepEqual([r2.fehler, r2.j.fehler], [true, 'kein_instrument']);
  const r3 = await ruf('instrumente', { melodie: 'plugin', plugin_id: 'b1' }); assert.deepEqual([r3.fehler, r3.j.fehler], [true, 'kein_instrument']);
  assert.match(r3.text, /blockiert/);
  for (const falsch of [{ bass: 'plugin' }, { melodie: 'surge', plugin_id: 'v1' }, { plugin_id: 'v1' }, { bass: 'orgel' }, { melodie: 'plugin', plugin_id: '' }]) {
    assert.equal((await ruf('instrumente', falsch)).fehler, true, JSON.stringify(falsch));
  }
  assert.deepEqual(aufrufe(), [], 'no refusal reached the script');
  assert.equal(gesehen.filter((x) => x.methode === 'POST').length, 0);
});

test('instrumente: Stop Cypher, the hand brake and AUTO off on a live stream block the plugin swap before the script runs', async (t) => {
  const { aufrufe, ruf, stand } = await aufbau(t);
  stand.autonom2 = false;
  assert.equal((await ruf('instrumente', { bass: 'plugin', plugin_id: 'v1' })).j.fehler, 'auto_aus');
  stand.autonom2 = true; stand.gestoppt = true;
  assert.equal((await ruf('instrumente', { bass: 'plugin', plugin_id: 'v1' })).j.fehler, 'gestoppt');
  stand.gestoppt = false; stand.hand_gestoppt = true;
  assert.equal((await ruf('instrumente', { bass: 'plugin', plugin_id: 'v1' })).j.fehler, 'ki_gestoppt');
  assert.deepEqual(aufrufe(), []);
});

test('plugins: parameter and param take gruppe (the live host) and takte; combinations with insert_id/spur_id and a takte outside 1..64 send nothing', async (t) => {
  const { ruf, gesehen, c } = await aufbau(t);
  assert.equal((await ruf('plugins', { aktion: 'parameter', gruppe: 'bass' })).fehler, false);
  assert.equal((await ruf('plugins', { aktion: 'param', gruppe: 'melodie', werte: { 3: 0.4 } })).fehler, false);
  assert.equal((await ruf('plugins', { aktion: 'param', gruppe: 'bass', werte: { 3: 0.4 }, takte: 4 })).fehler, false);
  const live = gesehen.filter((x) => x.pfad.startsWith('/plugins/live/'));
  assert.deepEqual(live.map((x) => [x.methode, x.pfad, x.koerper]), [
    ['GET', '/plugins/live/bass/parameter', null],
    ['POST', '/plugins/live/melodie/param', { werte: { 3: 0.4 } }],
    ['POST', '/plugins/live/bass/param', { werte: { 3: 0.4 }, takte: 4 }],
  ]);
  const n = gesehen.length;
  for (const falsch of [
    { aktion: 'param', gruppe: 'bass', werte: { 3: 0.4 }, takte: 65 }, { aktion: 'param', gruppe: 'bass', werte: { 3: 0.4 }, takte: 0 },
    { aktion: 'param', gruppe: 'bass', werte: { 3: 0.4 }, takte: 1.5 }, { aktion: 'param', gruppe: 'erz', werte: { 3: 0.4 } },
    { aktion: 'param', gruppe: 'bass', insert_id: 'i1', werte: { 3: 0.4 } }, { aktion: 'param', gruppe: 'bass', spur_id: 's1', werte: { 3: 0.4 } },
    { aktion: 'param', insert_id: 'i1', werte: { 3: 0.4 }, takte: 4 }, { aktion: 'param', gruppe: 'bass' },
  ]) assert.equal((await ruf('plugins', falsch)).fehler, true, JSON.stringify(falsch));
  assert.equal(gesehen.length, n, 'the refused calls sent nothing');
  const tools = (await c.listTools()).tools;
  const p = tools.find((x) => x.name === 'plugins').inputSchema.properties, i = tools.find((x) => x.name === 'instrumente').inputSchema.properties;
  assert.deepEqual([p.gruppe.enum, p.takte.maximum, i.bass.enum, i.melodie.enum.includes('plugin'), typeof i.plugin_id], [['bass', 'melodie'], 64, ['surge', 'plugin'], true, 'object']);
});

test('ueberblick: a stream whose host plays a plugin instrument says art plugin and names it; Surge streams stay surge', async (t) => {
  const stroeme = [1, 2, 3].map((n) => ({ strom: n, autonom: true, von: 'cypher', bezeichnung: '', text_kurz: 'note("c2")' }));
  stroeme[1].instrument = { art: 'plugin', name: 'Vital' };
  const { ruf } = await aufbau(t, (m, u) => {
    if (u === '/lage') return [200, { uhr: { beat: 1, takt: 1, schlag: 1, bpm: 124 }, ki: { gestoppt: false }, regler: {}, studio: { stroeme, klang: { bass: null, melodie: 'Keys/Organ' } } }];
    if (u.startsWith('/strudel?strom=')) { const n = Number(u.split('=')[1]); return [200, { autonom: true, ziel: { 1: 'kit:battery', 2: 'midi:1:1', 3: 'midi:2:1' }[n] ?? null }]; }
    return undefined;
  });
  const j = (await ruf('ueberblick', {})).j;
  const e = (n) => j.stroeme.liste.find((x) => x.strom === n);
  assert.deepEqual([e(2).art, e(2).instrument, e(2).rolle, e(2).spielt_mit], ['plugin', 'Vital', 'bass', 'note()']);
  assert.equal(e(3).art, 'surge');
  assert.equal(e(2).klang, undefined);
});
