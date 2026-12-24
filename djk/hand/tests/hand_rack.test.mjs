// Hand tool `rack` (plan 2026-12-16 W4-C): the actions that delegate to the /rack routes, `aehnlich` (library candidates by a measured direction) and
// `einpassen` (replace a pad, match its level, tune it to the key). A stub page plays the rack and its measurement route; it records every request.
import { werkzeugVoll } from './support/proj_change_full.mjs';
import { WERKZEUGE_IM_CODE } from './support/werkzeugzahl.mjs';
import { pultContainerPfad } from '../../contract/pult.ts';
import '../hand_rack.ts';
import { langTextVon } from '../commands_help.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const db = (x) => 20 * Math.log10(x);

const M = (zentroid_hz, spitze_db, extra = {}) => ({ sekunden: 0.3, spitze_db, lufs_kurz: spitze_db - 12, zentroid_hz, crest_30ms_db: 8, abkling_ms: 120, ...extra });
// the library: a hat pad at 8000 Hz is on note 42; the files differ in centroid, crest and decay
const BIB = {
  alt: M(8000, -10), dunkel1: M(6000, -4), dunkel2: M(3500, -8), dunkel3: M(7800, -9), hell: M(11000, -6), dunkel4: M(1200, -5),
  punch: M(8000, -3, { crest_30ms_db: 15 }), weich: M(8000, -3, { crest_30ms_db: 4 }), kurz: M(8000, -3, { abkling_ms: 40 }), lang: M(8000, -3, { abkling_ms: 400 }),
  bass: M(60, -3), bass_g: M(55, -7),
  still: { sekunden: 0.1, spitze_db: null, lufs_kurz: null, zentroid_hz: null, crest_30ms_db: null, abkling_ms: null },
};
const TITEL = Object.fromEntries(Object.keys(BIB).map((k) => [k, `${k} hat`]));

/** The stub rack: pad 42 (a hat from `alt`) and pad 36 (a kick from `bass`). Gain follows pad_einstellen, pad_setzen keeps it like the real route. */
function rack(o = {}) {
  const pads = { 42: { name: 'hh:0', sha: 'alt', params: { halbton: 0 }, gain: o.gain ?? 1 }, 36: { name: 'bd:0', sha: 'bass', params: {}, gain: 1 } };
  const gesehen = [];
  const gespielt = (n, halbton = pads[n].params.halbton ?? 0) => {
    const m = BIB[pads[n].sha], g = pads[n].gain;
    const verschoben = m.zentroid_hz === null ? null : m.zentroid_hz * 2 ** (halbton / 12);
    return { ...m, zentroid_hz: verschoben, spitze_db: m.spitze_db === null ? null : m.spitze_db + db(g), lufs_kurz: m.lufs_kurz === null ? null : m.lufs_kurz + db(g) };
  };
  const antwort = (methode, url, koerper) => {
    const u = new URL(url, 'http://x');
    if (methode === 'GET' && u.pathname === '/rack/zustand') return [200, { ok: true, strom: 1, kit: 'techno', teile: ['techno'], fassung: null, schema: 1, unbekannt: [], rueckgaengig: 0, auswahl: null,
      pads: Object.entries(pads).map(([n, p]) => ({ note: Number(n), name: p.name.split(':')[0], variante: 0, welle: 'abc123abc123', params: { ...p.params, ...(p.gain !== 1 ? { gain: p.gain } : {}) } })) }];
    if (methode === 'GET' && u.pathname === '/rack/messung') {
      const out = { ok: true, strom: 1 };
      const n = u.searchParams.get('note');
      if (n !== null) {
        if (!pads[n]) return [404, { ok: false, grund: 'pad_unbekannt', text: 'no such pad', fehler: 'pad_unbekannt' }];
        out.pad = { note: Number(n), name: pads[n].name, quelle: `datei:${pads[n].sha}`, params: { ...pads[n].params, ...(pads[n].gain !== 1 ? { gain: pads[n].gain } : {}) }, messung: gespielt(n) };
        const t = u.searchParams.get('tonart');
        if (t !== null) {
          const tonal = pads[n].name.startsWith('bd');
          out.stimmung = tonal ? { tonika: 9, halbton: o.stimm ?? -1.5, ziel: 'tonika', f0: 60 } : { tonika: 9, halbton: pads[n].params.halbton ?? 0, ziel: null, f0: null, grund: 'noise or not a tonal sound' };
          if (tonal) out.pad.messung_gestimmt = gespielt(n, out.stimmung.halbton);
        }
      }
      const shas = u.searchParams.get('sha');
      if (shas) out.kandidaten = shas.split(',').map((s) => (BIB[s] ? { sha: s, messung: BIB[s] } : { sha: s, messung: null, grund: 'quelle_unbekannt' }));
      return [200, out];
    }
    if (methode === 'GET' && u.pathname === '/klaenge') return [200, { treffer: [
      ...Object.keys(BIB).filter((k) => k !== 'bass' && k !== 'bass_g').map((k) => ({ sha: k, pfad: `/lib/${k}.wav`, pack: 'P', kategorie: 'hat', instrument: 'hihat', titel: TITEL[k], einsatz: 'werkstatt' })),
      { sha: 'live1', pfad: null, pack: 'L', kategorie: 'hat', instrument: 'hihat', titel: 'live', einsatz: 'nur_live' }, { sha: null, pfad: null, pack: null, titel: 'loop', einsatz: 'sofort' },
    ], gesamt: 14, gesamt_genau: true }];
    if (methode === 'GET' && u.pathname === '/tags/verwandt') return [200, { aehnlich: ['datei:dunkel2', 'datei:alt', 'loop:x'] }];
    if (methode === 'POST' && u.pathname === '/rack/pad_setzen') {
      if (!pads[koerper.note] && !BIB[koerper.sha]) return [404, { ok: false, grund: 'quelle_unbekannt', text: 'x', fehler: 'quelle_unbekannt' }];
      pads[koerper.note] = { ...(pads[koerper.note] ?? { params: {}, gain: 1, name: 'perc:0' }), sha: koerper.sha };
      return [200, { ok: true, note: koerper.note, name: pads[koerper.note].name, fassung: null }];
    }
    if (methode === 'POST' && u.pathname === '/rack/pad_einstellen') {
      const { note, strom: _s, ...rest } = koerper;
      if (rest.gain !== undefined) pads[note].gain = rest.gain;
      if (rest.halbton !== undefined) pads[note].params.halbton = rest.halbton;
      return [200, { ok: true, note, params: { ...rest }, schema: 3, fassung: null }];
    }
    if (methode === 'POST' && u.pathname === '/rack/resample') return [200, { ok: true, note: koerper.note, name: 'rec:0', fassung: null, frames: 90000, takte: 1, quelle: 'master', bpm: 128, abgeschnitten_frames: 0 }];
    if (methode === 'POST' && ['/rack/kit_waehlen', '/rack/rueckgaengig'].includes(u.pathname)) return [200, { ok: true, verbleibend: 0, kit: koerper.kit }];
    return [404, { ok: false, grund: 'keine_route', text: u.pathname, fehler: 'keine_route' }];
  };
  return { gesehen, pads, antwort: (m, u, k) => { gesehen.push({ methode: m, pfad: u, koerper: k }); return antwort(m, u, k); } };
}

async function verbinde(t, r = rack()) {
  const log = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      log.push(q.headers['x-djk-quelle']);
      const [code, j] = r.antwort(q.method, q.url, b ? JSON.parse(b) : null);
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  const rufe = async (args) => { const x = await c.callTool({ name: 'rack', arguments: args }); const text = x.content[0].text; let j; try { j = JSON.parse(text); } catch { j = { text }; } return { x, j }; };
  return { c, r, rufe, log };
}
const zentren = (j) => j.kandidaten.map((k) => k.messung.zentroid_hz);

test('registration: the tool exists, its schema is closed, the long text sits behind proj_befehl and the tool count is the source count', async (t) => {
  const { c } = await verbinde(t);
  const tools = (await c.listTools()).tools;
  const x = tools.find((y) => y.name === 'rack');
  assert.ok(x, 'tool rack');
  assert.equal(tools.length, WERKZEUGE_IM_CODE);
  assert.deepEqual(x.inputSchema.properties.aktion.enum, ['zeige', 'kit_waehlen', 'pad_setzen', 'pad_einstellen', 'rueckgaengig', 'aehnlich', 'einpassen', 'resample']);
  assert.equal(x.inputSchema.additionalProperties, false);
  assert.deepEqual(x.inputSchema.required, ['aktion']);
  assert.deepEqual(x.inputSchema.properties.richtung.enum, ['dunkler', 'heller', 'punchiger', 'weicher', 'kuerzer', 'laenger']);
  assert.match(x.description, /proj_befehl \{werkzeug: "rack"\}/);
  const d = werkzeugVoll('rack', x.description);
  for (const w of [/centroid/, /crest/, /decay/, /Filters and envelopes are not modelled/, /peak/, /undo/, /nur_live/]) assert.match(d, w);
});

test('a field the schema does not list is refused by name; a missing or unknown aktion is argument_ungueltig or aktion_unbekannt', async (t) => {
  const { rufe, r } = await verbinde(t);
  const a = await rufe({ aktion: 'zeige', padd: 42 });
  assert.equal(a.x.isError, true);
  assert.match(JSON.stringify(a.j), /padd.*pad/);
  const b = await rufe({ aktion: 'nix' });
  assert.equal(b.x.isError, true);
  assert.equal(r.gesehen.length, 0, 'nothing went to the page');
});

test('zeige: the compact grid; with pad the measurement of that pad is added', async (t) => {
  const { rufe, r, log } = await verbinde(t);
  const z = await rufe({ aktion: 'zeige', strom: 1 });
  assert.equal(z.j.kit, 'techno');
  assert.deepEqual(z.j.pads.map((p) => [p.note, p.name]), [[36, 'bd'], [42, 'hh']]);
  assert.equal(z.j.pads[0].welle, undefined, 'the peaks hash is noise for the agent');
  assert.deepEqual(r.gesehen.map((g) => g.pfad), ['/rack/zustand?strom=1']);
  const p = await rufe({ aktion: 'zeige', pad: 42 });
  assert.equal(p.j.messung.zentroid_hz, 8000);
  assert.equal(p.j.messung.pad, 42);
  assert.deepEqual(r.gesehen.slice(1).map((g) => g.pfad), ['/rack/zustand', '/rack/messung?note=42']);
  assert.ok(log.every((q) => q === 'cypher'));
});

test('kit_waehlen, pad_setzen, pad_einstellen, rueckgaengig send the rack routes with the pad as note', async (t) => {
  const { rufe, r } = await verbinde(t);
  await rufe({ aktion: 'kit_waehlen', kit: 'house', strom: 2 });
  await rufe({ aktion: 'pad_setzen', pad: 42, sha: 'dunkel1', name: 'hh' });
  await rufe({ aktion: 'pad_setzen', pad: 43, pfad: '/mnt/x/a.wav' });
  await rufe({ aktion: 'pad_einstellen', pad: 42, einstellung: { cutoff: 6000, halbton: null } });
  await rufe({ aktion: 'rueckgaengig', schritte: 3 });
  assert.deepEqual(r.gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [
    ['POST', '/rack/kit_waehlen', { kit: 'house', strom: 2 }],
    ['POST', '/rack/pad_setzen', { note: 42, sha: 'dunkel1', name: 'hh' }],
    ['POST', '/rack/pad_setzen', { note: 43, pfad: '/mnt/x/a.wav' }],
    ['POST', '/rack/pad_einstellen', { note: 42, cutoff: 6000, halbton: null }],
    ['POST', '/rack/rueckgaengig', {}], ['POST', '/rack/rueckgaengig', {}], ['POST', '/rack/rueckgaengig', {}],
  ]);
});

test('resample: the text says when the take starts, that the silence stays and that the pad is neutral', () => {
  const text = langTextVon('rack');
  assert.match(text, /2 or 4 bars: from the start of the next 2- or 4-bar block/);
  assert.match(text, /trim true cuts the silence before the first onset/);
  assert.match(text, /neutral pad settings/);
  assert.match(text, /aufnahme_abgebrochen/);
});

test('resample: the request of POST /rack/resample with the pad as note; the sources are the master and the places of the contract', async (t) => {
  const { c, rufe, r } = await verbinde(t);
  const tools = (await c.listTools()).tools;
  assert.deepEqual(tools.find((y) => y.name === 'rack').inputSchema.properties.quelle.enum, ['master', ...pultContainerPfad]);
  await rufe({ aktion: 'resample', pad: 42 });
  await rufe({ aktion: 'resample', pad: 43, quelle: 'loops/1', takte: 2, name: 'grab', trim: false, strom: 1 });
  assert.deepEqual(r.gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [
    ['POST', '/rack/resample', { note: 42 }],
    ['POST', '/rack/resample', { strom: 1, note: 43, quelle: 'loops/1', takte: 2, name: 'grab', trim: false }],
  ]);
  const x = await rufe({ aktion: 'resample' });
  assert.equal(x.x.isError, true);
  assert.equal(r.gesehen.length, 2, 'without a pad nothing is sent');
});

test('the actions refuse a missing argument before they send anything', async (t) => {
  const { rufe, r } = await verbinde(t);
  for (const args of [
    { aktion: 'kit_waehlen' }, { aktion: 'pad_setzen', sha: 'a' }, { aktion: 'pad_setzen', pad: 42 }, { aktion: 'pad_setzen', pad: 42, sha: 'a', pfad: '/x' },
    { aktion: 'pad_einstellen', pad: 42 }, { aktion: 'pad_einstellen', pad: 42, einstellung: {} }, { aktion: 'aehnlich', pad: 42 }, { aktion: 'aehnlich', richtung: 'dunkler' },
    { aktion: 'einpassen', pad: 42 }, { aktion: 'einpassen', sha: 'a' },
  ]) {
    const x = await rufe(args);
    assert.equal(x.x.isError, true, JSON.stringify(args));
  }
  assert.equal(r.gesehen.length, 0);
});

test('aehnlich {pad: 42, richtung: dunkler}: candidates below the pad centroid, nearest first, the pad itself and too small steps left out', async (t) => {
  const { rufe, r } = await verbinde(t);
  const x = await rufe({ aktion: 'aehnlich', pad: 42, richtung: 'dunkler' });
  assert.equal(x.j.ok, true, JSON.stringify(x.j));
  assert.equal(x.j.pad.messung.zentroid_hz, 8000);
  assert.deepEqual(x.j.kandidaten.map((k) => k.sha), ['dunkel1', 'dunkel2', 'dunkel4'], 'a centroid at least 10 percent lower, nearest to the pad first');
  assert.deepEqual(zentren(x.j), [6000, 3500, 1200]);
  assert.ok(zentren(x.j).every((c) => c < 8000));
  assert.equal(x.j.kandidaten[0].titel, 'dunkel1 hat');
  assert.equal(x.j.kandidaten[0].aenderung.zentroid, 0.75);
  assert.equal(x.j.geprueft, 10, 'the library sounds with a sha (no nur_live, no loop) and the neighbours, each once, minus the pad');
  const pfade = r.gesehen.map((g) => g.pfad);
  assert.ok(pfade[0].startsWith('/rack/messung?note=42'));
  assert.ok(pfade.some((p) => p.startsWith('/klaenge?') && p.includes('typ=oneshot') && p.includes('text=hat')), 'the search text comes from the bank hh');
  assert.ok(pfade.some((p) => p === '/tags/verwandt?item=datei%3Aalt'));
  assert.ok(!pfade.some((p) => p.includes('live1')), 'a sound only Live plays is never measured');
});

test('aehnlich: heller, punchiger, weicher, kuerzer, laenger each use their descriptor; max cuts the list; an own text goes to the search', async (t) => {
  const { rufe, r } = await verbinde(t);
  assert.deepEqual((await rufe({ aktion: 'aehnlich', pad: 42, richtung: 'heller' })).j.kandidaten.map((k) => k.sha), ['hell']);
  assert.deepEqual((await rufe({ aktion: 'aehnlich', pad: 42, richtung: 'punchiger' })).j.kandidaten.map((k) => k.sha), ['punch']);
  assert.deepEqual((await rufe({ aktion: 'aehnlich', pad: 42, richtung: 'weicher' })).j.kandidaten.map((k) => k.sha), ['weich']);
  assert.deepEqual((await rufe({ aktion: 'aehnlich', pad: 42, richtung: 'kuerzer' })).j.kandidaten.map((k) => k.sha), ['kurz']);
  assert.deepEqual((await rufe({ aktion: 'aehnlich', pad: 42, richtung: 'laenger' })).j.kandidaten.map((k) => k.sha), ['lang']);
  const zwei = await rufe({ aktion: 'aehnlich', pad: 42, richtung: 'dunkler', max: 2, text: 'closed hat' });
  assert.deepEqual(zwei.j.kandidaten.map((k) => k.sha), ['dunkel1', 'dunkel2']);
  assert.ok(r.gesehen.some((g) => g.pfad.startsWith('/klaenge?') && decodeURIComponent(g.pfad).includes('text=closed hat')));
});

test('aehnlich: at most 24 sounds per measurement request; nothing found says so; an unknown pad passes the 404 on', async (t) => {
  const viele = rack();
  const alt = viele.antwort;
  viele.antwort = (m, u, k) => {
    if (m === 'GET' && u.startsWith('/tags/verwandt')) return [200, { aehnlich: [] }];
    if (m === 'GET' && u.startsWith('/klaenge')) return [200, { treffer: Array.from({ length: 60 }, (_, i) => ({ sha: `s${i}`, pfad: `/x/${i}`, pack: 'P', titel: `t${i}`, einsatz: 'werkstatt' })), gesamt: 60 }];
    return alt(m, u, k);
  };
  const { rufe, r } = await verbinde(t, viele);
  const x = await rufe({ aktion: 'aehnlich', pad: 42, richtung: 'dunkler' });
  assert.equal(x.j.kandidaten.length, 0);
  assert.match(x.j.hinweis, /text/);
  const messungen = r.gesehen.filter((g) => g.pfad.includes('sha='));
  assert.ok(messungen.length >= 3 && messungen.every((g) => decodeURIComponent(g.pfad).split('sha=')[1].split('&')[0].split(',').length <= 24), 'chunks of at most 24');
  const kein = await rufe({ aktion: 'aehnlich', pad: 99, richtung: 'dunkler' });
  assert.equal(kein.x.isError, true);
  assert.match(JSON.stringify(kein.j), /pad_unbekannt/);
});

test('einpassen: pad_setzen first, then pad_einstellen with a gain that brings the peak to the old peak within 0.5 dB', async (t) => {
  const { rufe, r } = await verbinde(t);
  const x = await rufe({ aktion: 'einpassen', pad: 42, sha: 'dunkel1' });
  assert.equal(x.j.ok, true, JSON.stringify(x.j));
  const posts = r.gesehen.filter((g) => g.methode === 'POST');
  assert.deepEqual(posts.map((g) => g.pfad), ['/rack/pad_setzen', '/rack/pad_einstellen']);
  assert.deepEqual(posts[0].koerper, { note: 42, sha: 'dunkel1' });
  assert.deepEqual(Object.keys(posts[1].koerper).sort(), ['gain', 'note'], 'a noise pad is only levelled, not tuned');
  assert.equal(r.pads[42].sha, 'dunkel1');
  const alt = BIB.alt.spitze_db, jetzt = BIB.dunkel1.spitze_db + db(r.pads[42].gain);
  assert.ok(Math.abs(jetzt - alt) <= 0.5, `peak ${jetzt} vs old ${alt}`);
  assert.ok(Math.abs(x.j.abweichung_db.spitze) <= 0.5);
  assert.equal(x.j.rueckgaengig_schritte, 2);
  assert.equal(x.j.stimmung.ziel, null);
  assert.ok(r.gesehen.findIndex((g) => g.methode === 'POST') > 0 && r.gesehen[0].pfad.startsWith('/rack/messung?note=42'), 'the old peak is measured before the swap');
});

test('einpassen: the kept pad gain is the starting point, a tonal pad is tuned to the project key and levelled as tuned', async (t) => {
  const { rufe, r } = await verbinde(t, rack({ gain: 1 }));
  r.pads[36].gain = 0.8;
  const x = await rufe({ aktion: 'einpassen', pad: 36, sha: 'bass_g', tonart: 'projekt' });
  assert.equal(x.j.ok, true, JSON.stringify(x.j));
  const set = r.gesehen.filter((g) => g.methode === 'POST')[1].koerper;
  assert.equal(set.halbton, -1.5);
  const alt = BIB.bass.spitze_db + db(0.8), jetzt = BIB.bass_g.spitze_db + db(r.pads[36].gain);
  assert.ok(Math.abs(jetzt - alt) <= 0.5, `peak ${jetzt} vs old ${alt}`);
  assert.equal(x.j.stimmung.ziel, 'tonika');
  assert.ok(r.gesehen.some((g) => g.pfad.includes('/rack/messung?note=36&tonart=projekt')));
  const aus = await rufe({ aktion: 'einpassen', pad: 36, sha: 'bass', tonart: 'aus' });
  assert.equal(aus.j.stimmung, undefined);
  assert.ok(r.gesehen.filter((g) => g.pfad.includes('/rack/messung?note=36')).slice(-2).every((g) => !g.pfad.includes('tonart')), 'tonart aus: no tuning asked');
});

test('einpassen: nach lautheit matches the short loudness; a gain beyond 4 is clamped and said; a silent sound is refused after a clear note, nothing left half done', async (t) => {
  const { rufe, r } = await verbinde(t);
  BIB.dunkel3.lufs_kurz = -30;   // peak close to the old one, but much quieter by loudness
  const x = await rufe({ aktion: 'einpassen', pad: 42, sha: 'dunkel3', nach: 'lautheit' });
  const alt = BIB.alt.lufs_kurz, jetzt = BIB.dunkel3.lufs_kurz + db(r.pads[42].gain);
  assert.ok(Math.abs(jetzt - alt) <= 0.5, `loudness ${jetzt} vs old ${alt}`);
  assert.ok(Math.abs(x.j.abweichung_db.lautheit) <= 0.5);
  const klein = rack({ gain: 1 });
  BIB.dunkel4.spitze_db = -60;
  const { rufe: r2, r: s2 } = await verbinde(t, klein);
  const y = await r2({ aktion: 'einpassen', pad: 42, sha: 'dunkel4' });
  assert.equal(s2.pads[42].gain, 4);
  assert.equal(y.j.begrenzt, true);
  assert.ok(y.j.abweichung_db.spitze < -0.5, 'the remaining gap is reported');
  const still = await r2({ aktion: 'einpassen', pad: 42, sha: 'still' });
  assert.equal(still.j.ok, true);
  assert.equal(still.j.gain, undefined);
  assert.match(still.j.hinweis, /silent/);
  const kein = await rufe({ aktion: 'einpassen', pad: 99, sha: 'dunkel1' });
  assert.equal(kein.x.isError, true);
  assert.equal(r.gesehen.filter((g) => g.methode === 'POST' && g.koerper?.note === 99).length, 0, 'an empty pad is not replaced: use pad_setzen');
});
