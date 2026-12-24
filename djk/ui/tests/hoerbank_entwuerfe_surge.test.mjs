// Surge drafts on the listening bench (D30): a patch file or a library patch is levelled INTO its state, stored as a draft, queued,
// and on "behalten" promoted with exactly the state that was heard.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen } from '../http/transport.ts';
import { presetsBereich } from '../presets/area.ts';
import { EntwurfLager } from '../presets/hoerbank_entwuerfe.ts';
import { Hoerbank } from '../presets/hoerbank.ts';
import { klangHash } from '../presets/hoerbank_urteile.ts';
import { hoerbankPhrase } from '../presets/hoerbank_phrasen.ts';
import { SURGE_SPITZE_DBFS, SURGE_ZIEL_LUFS } from '../presets/surge_render.ts';
import { bankAufbau, rendererAttrappe, ausgangAttrappe, speicherMit } from './support/hoerbank_attrappen.mjs';
import { surgeFxp, BESCHR_SURGE } from './support/surge_fxp.mjs';

// the level command of the renderer: writes the patch with the volume it was told (here: what the test decides per cutoff)
function pegler(o = {}) {
  const aufrufe = [];
  const surge = async (a) => {
    aufrufe.push(a);
    if (o.antwort) return o.antwort;
    const ein = fs.readFileSync(a.fxp).toString('latin1');
    const cutoff = Number(/a_filter1_cutoff type="2" value="([-\d.]+)"/.exec(ein)[1]);
    fs.writeFileSync(a.out, surgeFxp({ cutoff, volume: o.volume ?? -9, name: a.name }));
    return { ok: true, volume: o.volume ?? -9, volume_vorher: 0, lufs: -21.4, spitze_db: -7 };
  };
  return { surge, aufrufe };
}
function quelle(d, name, opt) {
  const datei = path.join(d, `${name}.fxp`);
  fs.writeFileSync(datei, surgeFxp(opt));
  return datei;
}
const entwurf = (name, extra) => ({ name, geraet: 'surge', beschreibung: BESCHR_SURGE, ...extra });
function aufbau(t, o = {}) {
  const s = bankAufbau(t, { entwuerfe: true });
  const p = pegler(o);
  const lager = new EntwurfLager({ speicher: s.speicher, surge: p.surge });
  const bank = new Hoerbank({ speicher: s.speicher, urteile: s.urteile, renderer: s.renderer, entwuerfe: lager, kopfhoerer: s.kopf, lautsprecher: s.laut, klingt: () => false });
  t.after(async () => { await bank.ende(); });
  return { ...s, ...p, lager, bank };
}

test('a Surge draft is levelled into its state and stored hidden; the job names the bench phrase, the target and the ceiling', async (t) => {
  const s = aufbau(t);
  const r = await s.lager.nimm([entwurf('Cross One', { datei: quelle(s.d, 'a', { cutoff: 1 }) })]);
  assert.deepEqual(r.angelegt.map((x) => x.id), ['entwurf:surge/cross-one']);
  assert.deepEqual(r.abgelehnt, []);
  const a = s.aufrufe[0], p = hoerbankPhrase('techno', 'bass');
  assert.equal(a.cmd, 'level'); assert.equal(a.ziel_lufs, SURGE_ZIEL_LUFS); assert.equal(a.spitze_dbfs, SURGE_SPITZE_DBFS);
  assert.equal(a.bpm, p.bpm); assert.equal(a.beats, p.beats); assert.equal(a.halte, 36); assert.equal(a.name, 'Cross One');
  const g = s.lager.speicher.lies('nutzer', 'surge', 'cross-one');
  assert.equal(g.autor, 'cypher');
  assert.ok(s.lager.speicher.zustandVon('nutzer', g).equals(surgeFxp({ cutoff: 1, volume: -9, name: 'Cross One' })), 'the levelled state is stored, not the source');
  assert.equal(s.speicher.liste({ geraet: 'surge' }).length, 0, 'the library does not list a draft');
  assert.deepEqual(s.lager.liste().map((e) => [e.geraet, e.slug]), [['surge', 'cross-one']]);
});

test('a library patch name is a source too; the same patch at another level is a duplicate', async (t) => {
  const s = aufbau(t);
  const klaenge = path.join(s.d, 'klaenge');
  fs.mkdirSync(klaenge, { recursive: true });
  fs.writeFileSync(path.join(klaenge, 'mine.fxp'), surgeFxp({ cutoff: 4 }));
  const alt = process.env.CYPHERDJ_KLAENGE;
  process.env.CYPHERDJ_KLAENGE = klaenge;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_KLAENGE; else process.env.CYPHERDJ_KLAENGE = alt; });
  const r = await s.lager.nimm([entwurf('From Library', { patch: 'mine' }), entwurf('Again', { datei: quelle(s.d, 'louder', { cutoff: 4, volume: -1 }) })]);
  assert.deepEqual(r.angelegt.map((x) => x.id), ['entwurf:surge/from-library']);
  assert.deepEqual(r.doppelt, [{ name: 'Again', id: 'entwurf:surge/from-library' }]);
});

test('a bad Surge draft is refused with its reason, a bad description before anything is rendered', async (t) => {
  const s = aufbau(t);
  fs.writeFileSync(path.join(s.d, 'junk.fxp'), 'junk');
  const r = await s.lager.nimm([
    entwurf('No Source', {}),
    entwurf('Missing', { datei: path.join(s.d, 'nope.fxp') }),
    entwurf('Junk', { datei: path.join(s.d, 'junk.fxp') }),
    entwurf('Words', { datei: quelle(s.d, 'w', {}), beschreibung: { ...BESCHR_SURGE, genre: ['nope'] } }),
  ]);
  assert.deepEqual(Object.fromEntries(r.abgelehnt.map((x) => [x.name, x.grund])), { 'No Source': 'zustand_fehlt', Missing: 'zustand_fehlt', Junk: 'zustand_ungueltig', Words: 'beschreibung_ungueltig' });
  assert.equal(s.aufrufe.length, 0);
  const still = aufbau(t, { antwort: { ok: false, grund: 'stumm', text: 'silent' } });
  const q = await still.lager.nimm([entwurf('Silent', { datei: quelle(still.d, 's', {}) })]);
  assert.equal(q.abgelehnt[0].grund, 'stumm');
  assert.equal(still.lager.liste().length, 0);
});

test('a kept Surge draft becomes a preset with exactly the state that was heard, and its verdict goes with it', async (t) => {
  const s = aufbau(t);
  const r = await s.lager.nimm([entwurf('Keeper', { datei: quelle(s.d, 'k', { cutoff: 6 }) })]);
  const vorher = s.lager.speicher.lies('nutzer', 'surge', 'keeper');
  const daten = s.lager.speicher.zustandVon('nutzer', vorher);
  const st = await s.bank.entwurfEinreihen(r.angelegt.map((x) => x.id));
  assert.equal(st.aktuell.id, 'entwurf:surge/keeper');
  const nach = await s.bank.urteil('behalten');
  assert.deepEqual(nach.befoerdert, { von: 'entwurf:surge/keeper', nach: 'nutzer:surge/keeper' });
  const p = s.speicher.lies('nutzer', 'surge', 'keeper');
  assert.ok(s.speicher.zustandVon('nutzer', p).equals(daten));
  assert.equal(klangHash(p), klangHash(vorher));
  assert.equal(s.urteile.aktuell('nutzer:surge/keeper', klangHash(p)).urteil, 'behalten');
});

test('POST /presets/hoerbank/entwurf levels Surge drafts, queues them and GET entwuerfe lists them', async (t) => {
  const s = speicherMit(t);
  const p = pegler();
  const router = new Router();
  let port = 0;
  router.melde(presetsBereich({ log: () => {}, quelle: () => 'cypher' }, { speicher: s.speicher,
    hoerbank: { kopfhoerer: ausgangAttrappe('kopfhoerer'), lautsprecher: null, klingt: () => false, renderer: rendererAttrappe(), surge: p.surge } }));
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
  t.after(async () => { await fetch(`http://127.0.0.1:${port}/presets/hoerbank/ende`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); server.close(); });
  const r = await (await fetch(`http://127.0.0.1:${port}/presets/hoerbank/entwurf`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ entwuerfe: [entwurf('Route Draft', { datei: quelle(s.d, 'r', { cutoff: 2 }) })] }) })).json();
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.entwuerfe.angelegt.map((x) => x.id), ['entwurf:surge/route-draft']);
  assert.equal(r.aktuell.id, 'entwurf:surge/route-draft');
  const l = await (await fetch(`http://127.0.0.1:${port}/presets/hoerbank/entwuerfe`)).json();
  assert.deepEqual(l.entwuerfe.map((e) => [e.id, e.eingereiht]), [['entwurf:surge/route-draft', true]]);
});
