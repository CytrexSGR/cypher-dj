// BREED for Surge presets (presets/surge_breed.ts through presets/zucht.ts and the zucht routes): the kept Surge presets are the
// parents, the breeder program is asked for levelled children, and each becomes a draft with exactly the state it wrote.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen } from '../http/transport.ts';
import { presetsBereich } from '../presets/area.ts';
import { HoerbankUrteile, klangHash } from '../presets/hoerbank_urteile.ts';
import { EntwurfLager } from '../presets/hoerbank_entwuerfe.ts';
import { hoerbankPhrase, TONROLLEN } from '../presets/hoerbank_phrasen.ts';
import { SURGE_SPITZE_DBFS, SURGE_ZIEL_LUFS } from '../presets/surge_render.ts';
import { PresetFehler } from '../presets/model.ts';
import { Zucht, ELTERN_MIN } from '../presets/zucht.ts';
import { baueZucht } from '../public/browser/zucht.js';
import { element } from './support/dom_mock.mjs';
import { speicherMit, rendererAttrappe, ausgangAttrappe, DEMO_GRAPHEN } from './support/hoerbank_attrappen.mjs';
import { surgeFxp, BESCHR_SURGE } from './support/surge_fxp.mjs';

const NAMES = ['Alder', 'Birch', 'Cedar', 'Daphne', 'Elm', 'Fir', 'Ginkgo', 'Hazel'];

/** A store with `n` kept Surge presets, one unheard, one discarded. */
function store(t, n = ELTERN_MIN) {
  const s = speicherMit(t, []), urteile = new HoerbankUrteile(s.speicher.nutzer);
  const add = (name, cutoff, urteil) => {
    const r = s.speicher.speichere({ name, geraet: 'surge', werte: {}, beschreibung: { ...BESCHR_SURGE, text: `${name} test sound.` } }, { quelle: 'cypher', daten: surgeFxp({ cutoff, volume: -9 }) });
    if (urteil) urteile.setze(`nutzer:surge/${r.slug}`, klangHash(r.preset), urteil, '');
  };
  NAMES.slice(0, n).forEach((x, i) => add(x, i + 1, 'behalten'));
  add('Unheard', 20, null); add('Thrown', 21, 'verwerfen');
  const lager = new EntwurfLager({ speicher: s.speicher, surge: async () => { throw new Error('a bred child is already levelled'); } });
  return { ...s, urteile, lager };
}

/** Stands in for surge_breed.py: writes one levelled state per child into the order's folder. */
function breeder(children, more = {}) {
  const orders = [];
  const run = async (order, home) => {
    orders.push({ ...order, home, read: order.parents.map((p) => fs.readFileSync(p.path)), knownRead: order.known.map((p) => fs.readFileSync(p)) });
    fs.mkdirSync(order.out, { recursive: true });
    return { tried: 16, clean: 9, min_distance: 5.2, ...more, children: children.map((c, i) => {
      const file = path.join(order.out, `child-${i}.fxp`);
      fs.writeFileSync(file, surgeFxp({ cutoff: c.cutoff, volume: -7 }));
      return { file, a: 0, b: 1, near: 1, role: 'pad', sub: 'atmosphere', word: 'dark', distance: 6.1, volume: -7, lufs: -21.4, peak_db: -5, ...c };
    }) };
  };
  return { run, orders };
}
const zucht = (s, run, o = {}) => new Zucht({ speicher: s.speicher, urteile: s.urteile, lager: s.lager, graphen: () => [], surgeBreeder: run, ...o });

test('the list names Surge with its kept presets; without one it does not appear', (t) => {
  assert.deepEqual(zucht(store(t), breeder([]).run).liste(), [{ graph: 'surge', titel: 'Surge XT', eltern: ELTERN_MIN, bereit: true }]);
  assert.deepEqual(zucht(store(t, 3), breeder([]).run).liste(), [{ graph: 'surge', titel: 'Surge XT', eltern: 3, bereit: false }]);
  assert.deepEqual(zucht(store(t, 0), breeder([]).run).liste(), []);
});

test('the kept presets are the parents, everything else is known; the order names the bench phrase of every role, the target and the ceiling', async (t) => {
  const s = store(t), b = breeder([{ cutoff: 40 }]);
  await zucht(s, b.run).zuechte({ graph: 'surge', anzahl: 3, saat: 4 });
  const o = b.orders[0];
  assert.equal(o.parents.length, ELTERN_MIN);
  assert.deepEqual(new Set(o.read.map((d) => d.toString('latin1'))), new Set(NAMES.map((_, i) => surgeFxp({ cutoff: i + 1, volume: -9 }).toString('latin1'))));
  assert.ok(o.parents.every((p) => p.role === 'bass'));
  assert.equal(o.knownRead.length, 2);
  assert.deepEqual([o.count, o.seed, o.threads, o.target_lufs, o.ceiling_dbfs], [3, 4, 4, SURGE_ZIEL_LUFS, SURGE_SPITZE_DBFS]);
  assert.deepEqual(Object.keys(o.phrases).sort(), [...TONROLLEN].sort());
  const bass = hoerbankPhrase('techno', 'bass');
  assert.deepEqual([o.phrases.bass.bpm, o.phrases.bass.beats, o.phrases.bass.halte, o.phrases.pad.halte, o.phrases.bass.noten.length], [bass.bpm, bass.beats, 36, 48, bass.noten.length]);
  assert.ok(o.cache.startsWith(s.speicher.nutzer), 'measures are kept beside the presets');
  assert.ok(!fs.existsSync(o.out), 'the working folder is removed');
  await zucht(s, b.run, { klingt: () => true }).zuechte({ graph: 'surge' });
  assert.equal(b.orders[1].threads, 2, 'a running set gets the cores');
  assert.equal(b.orders[1].knownRead.length, 3, 'the drafts are known sounds now');
});

test('each child becomes a draft with exactly the state it was bred with, its role, and the names of its parents', async (t) => {
  const s = store(t), b = breeder([{ cutoff: 40 }, { cutoff: 41, role: 'bass', sub: 'sub' }]);
  const r = await zucht(s, b.run).zuechte({ graph: 'surge', anzahl: 2 });
  assert.deepEqual([r.graph, r.eltern, r.probiert, r.sauber, r.entwuerfe.angelegt.length, r.entwuerfe.abgelehnt.length], ['surge', ELTERN_MIN, 16, 9, 2, 0], JSON.stringify(r.entwuerfe));
  const drafts = r.entwuerfe.angelegt.map((x) => s.lager.speicher.lies('nutzer', 'surge', x.id.split('/')[1]));
  assert.ok(s.lager.speicher.zustandVon('nutzer', drafts[0]).equals(surgeFxp({ cutoff: 40, volume: -7 })), 'the state is stored byte for byte');
  assert.deepEqual(drafts.map((d) => [d.beschreibung.art, d.beschreibung.unterart, d.beschreibung.charakter[0]]), [['pad', 'atmosphere', 'dark'], ['bass', 'sub', 'dark']]);
  for (const d of drafts) {
    assert.match(d.beschreibung.text, /^Bred from \w+ and \w+\.$/);
    assert.deepEqual(d.tags, ['surge', 'bred']);
    assert.match(d.name, /^\w+ x \w+( \d+)?$/);
    assert.equal(d.autor, 'cypher');
  }
  assert.equal(new Set(drafts.map((d) => d.name)).size, 2);
  assert.equal(s.speicher.liste({ geraet: 'surge' }).filter((e) => e.tags.includes('bred')).length, 0, 'nothing reaches the library without the human');
});

test('refusals: too few parents, the program says why it cannot, and a failed run frees the lock', async (t) => {
  const few = store(t, ELTERN_MIN - 1);
  await assert.rejects(zucht(few, breeder([]).run).zuechte({ graph: 'surge' }), (e) => e.code === 409 && e.fehler === 'zu_wenig_eltern' && /8 kept/.test(e.text));
  const s = store(t);
  let n = 0;
  const z = zucht(s, async () => { if (n++ === 0) throw new PresetFehler(503, 'surge_fehlt', 'Surge XT (CLAP) is not installed'); return { children: [], tried: 16, clean: 0, min_distance: 5 }; });
  await assert.rejects(z.zuechte({ graph: 'surge' }), (e) => e.code === 503 && e.fehler === 'surge_fehlt');
  assert.equal((await z.zuechte({ graph: 'surge' })).entwuerfe.angelegt.length, 0);
});

test('a run with fewer children than asked says why, in the answer and on the page', async (t) => {
  const s = store(t);
  assert.equal((await zucht(s, breeder([{ cutoff: 40 }], { short: 'time' }).run).zuechte({ graph: 'surge', anzahl: 8 })).short, 'time');
  assert.ok(!('short' in await zucht(s, breeder([{ cutoff: 41 }]).run).zuechte({ graph: 'surge', anzahl: 1 })));

  const doc = { createElement: (tag) => element(tag) };
  const says = async (zuchtAnswer) => {
    const said = [], opened = [];
    const host = { holen: async () => ({ code: 200, j: { mindestens: 8, graphen: [{ graph: 'surge', titel: 'Surge XT', eltern: 8, bereit: true }] } }),
      senden: async () => ({ code: 200, j: { zucht: zuchtAnswer } }) };
    const z = baueZucht(host, { doc, melde: (text) => said.push(text), oeffne: (ids) => opened.push(ids) });
    await z.lade();
    await z.starte();
    return { said, opened };
  };
  const made = (n) => ({ angelegt: Array.from({ length: n }, (_, i) => ({ id: `entwurf:surge/c${i}` })) });
  const some = await says({ probiert: 30, short: 'time', entwuerfe: made(2) });
  assert.equal(some.opened.length, 1);
  assert.match(some.said[0], /^2 new sounds for [^,]+, then time ran out/);
  const rest = await says({ probiert: 300, short: 'nothing_new', entwuerfe: made(1) });
  assert.match(rest.said[0], /^1 new sound for [^,]+, no further one/);
  const none = await says({ probiert: 4, short: 'time', entwuerfe: made(0) });
  assert.match(none.said[0], /time ran out/);
  assert.equal(none.opened.length, 0);
});

test('page and route: BREED offers Surge XT and opens the bench with the new drafts', async (t) => {
  const s = store(t), b = breeder([{ cutoff: 40 }]), router = new Router();
  router.melde(presetsBereich({ log: () => {}, quelle: () => 'cypher' }, { speicher: s.speicher,
    hoerbank: { kopfhoerer: ausgangAttrappe('kopfhoerer'), lautsprecher: null, klingt: () => false, renderer: rendererAttrappe(), wache_ms: 20, graphenOrdner: DEMO_GRAPHEN, zucht: { surgeBreeder: b.run, graphen: () => [] } } }));
  let port = 0;
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1'), r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const host = { holen: async (p) => { const r = await fetch(base + p); return { code: r.status, j: await r.json() }; },
    senden: async (p, d) => { const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d) }); return { code: r.status, j: await r.json() }; } };
  t.after(async () => { await host.senden('/presets/hoerbank/ende', {}).catch(() => {}); server.close(); });
  const doc = { createElement: (tag) => element(tag) }, opened = [], said = [];
  const z = baueZucht(host, { doc, melde: (text) => said.push(text), oeffne: (ids) => opened.push(ids) });
  await z.lade();
  assert.equal(z.wahl.value, 'surge');
  await z.starte();
  assert.deepEqual(said, []);
  assert.match(opened[0][0], /^entwurf:surge\//);
});
