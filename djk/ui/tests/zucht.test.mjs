// Breeding (presets/zucht.ts, POST and GET /presets/hoerbank/zucht, the BREED control of the page): who is a parent, what the program is asked, how the
// children become drafts, the refusals, and one run of the real program when it is built.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen } from '../http/transport.ts';
import { presetsBereich } from '../presets/area.ts';
import { HoerbankUrteile, klangHash } from '../presets/hoerbank_urteile.ts';
import { EntwurfLager } from '../presets/hoerbank_entwuerfe.ts';
import { Zucht, ELTERN_MIN, BREED_KILL_MS, gruppenVon, kreuzName, resting } from '../presets/zucht.ts';
import { WaveFehler } from '../wave/model.ts';
import { presetBreedPfad } from '../wave/programme.ts';
import { reglerVonGraph } from '../graphs.ts';
import { baueZucht, zuchtOptionen } from '../public/browser/zucht.js';
import { element } from './support/dom_mock.mjs';
import { speicherMit, rendererAttrappe, ausgangAttrappe, DEMO_GRAPHEN } from './support/hoerbank_attrappen.mjs';

const GRAPH = 'lowline-stimme';
const KNOEPFE = Object.keys(reglerVonGraph(GRAPH, DEMO_GRAPHEN)).map(Number).sort((a, b) => a - b);
const B = (art, text) => ({ art, unterart: art === 'bass' ? 'acid' : 'mono', charakter: ['warm'], genre: ['techno'], einsatz: ['drop'], energie: 3, text });
const NAMEN = ['Alder', 'Birch', 'Cedar', 'Daphne', 'Elm', 'Fir', 'Ginkgo', 'Hazel', 'Iris'];

/** A store with `n` kept presets of GRAPH, one unheard, one discarded and one kept with movement of its own. */
function lager(t, n = ELTERN_MIN) {
  const s = speicherMit(t, []), urteile = new HoerbankUrteile(s.speicher.nutzer);
  const lege = (name, i, urteil, rest = {}) => {
    const r = s.speicher.speichere({ name, geraet: 'baukasten', graph: GRAPH, werte: { knob1: (i % 10) / 10, knob2: 0.3 }, beschreibung: B('bass', `${name} test sound for breeding.`), ...rest });
    if (urteil) urteile.setze(`nutzer:baukasten/${r.slug}`, klangHash(r.preset), urteil, '');
  };
  NAMEN.slice(0, n).forEach((x, i) => lege(x, i, 'behalten'));
  lege('Unheard', 9, null); lege('Thrown', 8.5, 'verwerfen');
  lege('Moving', 4, 'behalten', { modulation: [{ quelle: 'note.velocity', ziel: 'f.cutoff', tiefe: 0.5 }] });
  const entwuerfe = new EntwurfLager({ speicher: s.speicher, graphenOrdner: DEMO_GRAPHEN });
  return { ...s, urteile, entwuerfe };
}
const GRAPHEN = () => [{ name: GRAPH, art: 'instrument', kategorie: 'bass', anzeige: 'Lowline' }, { name: 'drum-synth', art: 'instrument', kategorie: 'drums' }, { name: 'takt-stimme', art: 'instrument', kategorie: 'sampler' }];
const kind = (a, b, wert, o = {}) => ({ a, b, near: a, pins_of: a, distance: 7, lufs: -21.4, chord_db: -9, values: KNOEPFE.map(() => wert), ...o });
const zucht = (s, laufe, o = {}) => new Zucht({ speicher: s.speicher, urteile: s.urteile, lager: s.entwuerfe, graphenOrdner: DEMO_GRAPHEN, graphen: GRAPHEN, laufe, ...o });

test('names of crosses stay short over generations, equal beginnings take the other half', () => {
  assert.equal(kreuzName('Dust Texture', 'Glass Bell'), 'Dust Texture x Glass Bell');
  assert.equal(kreuzName('Dust Texture x Warm Pad 3', 'Glass Bell x Dust Texture'), 'Dust Texture x Glass Bell');
  assert.equal(kreuzName('Short Envelope x Low Drone', 'Short Envelope x Accent'), 'Short Envelope x Accent');
  assert.equal(kreuzName('Solo', 'Solo 2'), 'Solo Variation');
  assert.equal(kreuzName('Poly Garage Glass Bell', 'Poly Detroit PWM Strings'), 'Poly Garage Glass x Poly Detroit PWM');   // cut between words
  assert.ok(kreuzName('A very long preset name that never ends', 'Another very long preset name').length <= 43);
});

test('knob groups and the volume knob come from the panel sections', () => {
  const c = (label, nr) => ({ label, bind: { param: `k${nr}` } });
  assert.deepEqual(gruppenVon({ sections: [{ title: 'OSC', controls: [c('Level', 1), c('Pitch', 2), { label: 'text' }] }, { title: 'OUTPUT', controls: [c('Level', 9)] }, { title: 'EMPTY' }] }), { gruppen: [[1, 2], [9]], volume: 9 });
  assert.deepEqual(gruppenVon(null), { gruppen: [], volume: null });
});

test('parents are the kept presets without movement; the unheard and the discarded count as known sounds; the children become drafts', async (t) => {
  const s = lager(t); let auftrag;
  const r = await zucht(s, async (a) => { auftrag = a; return { children: [kind(0, 1, 0.25), kind(2, 2, 0.75, { near: 1 }), kind(0, 1, 0.5)], tried: 24, clean: 20, min_distance: 5 }; }).zuechte({ graph: GRAPH, anzahl: 3, saat: 4 });
  assert.equal(auftrag.parents.length, ELTERN_MIN); assert.equal(auftrag.known.length, 2); assert.equal(auftrag.drums, undefined);   // judged on a held note
  assert.deepEqual([auftrag.count, auftrag.seed, auftrag.note, auftrag.threads], [3, 4, 36, 4]);   // bass presets are judged an octave lower
  assert.deepEqual(auftrag.knobs, KNOEPFE); assert.ok(auftrag.parents.every((p) => p.knobs.length === KNOEPFE.length && p.knobs.every((v) => v >= 0 && v <= 1)));
  assert.deepEqual([r.eltern, r.probiert, r.sauber, r.entwuerfe.angelegt.length, r.entwuerfe.abgelehnt.length], [ELTERN_MIN, 24, 20, 3, 0]);
  const drei = s.entwuerfe.liste().map((e) => s.entwuerfe.speicher.lies('nutzer', 'baukasten', e.slug));
  assert.equal(new Set(drei.map((p) => p.name)).size, 3); assert.ok(drei.some((p) => / Variation$/.test(p.name)));
  for (const p of drei) { assert.equal(Object.keys(p.werte).length, KNOEPFE.length); assert.deepEqual(p.tags, [GRAPH, 'bred']); assert.match(p.beschreibung.text, /^Bred from .+ and .+\.$/); }   // every knob is written: the sound stays when the graph's defaults change
  assert.equal(s.speicher.liste({ geraet: 'baukasten' }).filter((e) => e.tags.includes('bred')).length, 0);   // nothing reaches the library without the human
  await zucht(s, async (a) => { auftrag = a; return { children: [], tried: 144, clean: 0, min_distance: 5 }; }, { klingt: () => true }).zuechte({ graph: GRAPH });
  assert.equal(auftrag.known.length, 5); assert.equal(auftrag.threads, 2);   // the drafts are known sounds now; a running set gets the cores
});

// ---- drum instruments: a folder as the studio installs it (graph and front panel), eight kept kits of the 909 -------------------------
const DSP = path.join(DEMO_GRAPHEN, '..');
const KIT = 'drums-909';
const KIT_WERKE = path.join(DSP, '../../ui/presets/factory/modular');
const kitWerte = () => fs.readdirSync(KIT_WERKE).filter((f) => f.startsWith(`${KIT}-`)).sort().map((f) => JSON.parse(fs.readFileSync(path.join(KIT_WERKE, f), 'utf8')).werte);
function kitLager(t, n = ELTERN_MIN) {
  const s = speicherMit(t, []), urteile = new HoerbankUrteile(s.speicher.nutzer), ordner = path.join(s.d, 'graphen');
  fs.mkdirSync(path.join(ordner, 'panels'), { recursive: true });
  fs.copyFileSync(path.join(DEMO_GRAPHEN, `${KIT}.json`), path.join(ordner, `${KIT}.json`));
  fs.copyFileSync(path.join(DSP, 'paneele', `${KIT}.json`), path.join(ordner, 'panels', `${KIT}.json`));
  kitWerte().slice(0, n).forEach((werte, i) => {
    const r = s.speicher.speichere({ name: `Kit ${NAMEN[i] ?? i}`, geraet: 'baukasten', graph: KIT, werte, beschreibung: { art: 'drums', unterart: 'kit', charakter: ['punchy'], genre: ['techno'], einsatz: ['drop'], energie: 4, text: 'A kit to breed from.' } });
    urteile.setze(`nutzer:baukasten/${r.slug}`, klangHash(r.preset), 'behalten', '');
  });
  return { ...s, urteile, entwuerfe: new EntwurfLager({ speicher: s.speicher, graphenOrdner: ordner }), ordner };
}
const KIT_GRAPHEN = () => [{ name: KIT, art: 'instrument', kategorie: 'drums', anzeige: 'Drums 909' }, { name: 'takt-stimme', art: 'instrument', kategorie: 'sampler' }];
const kitZucht = (s, laufe) => new Zucht({ speicher: s.speicher, urteile: s.urteile, lager: s.entwuerfe, graphenOrdner: s.ordner, graphen: KIT_GRAPHEN, laufe });

test('a preset rests when at least two of its children were thrown out and more than were kept', () => {
  const c = (a, b, urteil) => ({ text: `Bred from ${a} and ${b}.`, urteil });
  assert.deepEqual([...resting([c('Dust', 'Glass', 'verwerfen'), c('Dust', 'Rumble', 'verwerfen'), c('Dust', 'Bloom', 'verwerfen'), c('Dust', 'Pluck', 'behalten'), c('Glass', 'Rumble', 'behalten')])], ['Dust']);
  assert.deepEqual([...resting([c('A', 'B', 'verwerfen'), c('A', 'B', 'behalten')])], [], 'one of each is no verdict on the parents');
  assert.deepEqual([...resting([c('A', 'B', 'verwerfen'), c('A', 'C', 'ueberarbeiten'), c('A', 'D', null), { text: 'Dark and slow.', urteil: 'verwerfen' }])], [], 'only thrown out children count, and only those that name their parents');
});

test('a run leaves out the resting preset as a parent and still knows its sound; in a pot too small for that it stays', async (t) => {
  for (const [n, parents, known] of [[9, 8, 5], [8, 8, 4]]) {
    const s = lager(t, n); let auftrag;
    [['Birch', 0.11], ['Cedar', 0.12]].forEach(([other, wert]) => {
      const r = s.speicher.speichere({ name: `Alder x ${other}`, geraet: 'baukasten', graph: GRAPH, werte: { knob1: wert, knob2: 0.3 }, beschreibung: B('bass', `Bred from Alder and ${other}.`) });
      s.urteile.setze(`nutzer:baukasten/${r.slug}`, klangHash(r.preset), 'verwerfen', '');
    });
    await zucht(s, async (a) => { auftrag = a; return { children: [], tried: 24, clean: 20, min_distance: 5 }; }).zuechte({ graph: GRAPH, anzahl: 3, saat: 4 });
    assert.equal(auftrag.parents.length, parents);
    assert.equal(auftrag.parents.some((p) => p.knobs[KNOEPFE.indexOf(1)] === 0), n === 8, 'Alder is the one with knob 1 at 0');
    assert.equal(auftrag.known.length, known);
  }
});

test('a drum instrument is listed and bred: the order says drums, groups and master level come from its panel, the drafts are kits', async (t) => {
  const s = kitLager(t); let auftrag;
  // one knob moved: a child that equals a parent knob for knob is rightly reported as double when that parent writes every knob
  const z = kitZucht(s, async (a) => { auftrag = a; return { children: [kind(0, 1, 0.5, { values: a.parents[0].knobs.map((v, i) => (i ? v : v > 0.5 ? v - 0.1 : v + 0.1)) })], tried: 24, clean: 3, min_distance: 2, strikes: 11 }; });
  assert.deepEqual(z.liste(), [{ graph: KIT, titel: 'Drums 909', eltern: ELTERN_MIN, bereit: true }]);
  const r = await z.zuechte({ graph: KIT, anzahl: 1, saat: 3 });
  assert.equal(auftrag.drums, true); assert.equal(auftrag.volume, 31);
  assert.ok(auftrag.groups.some((g) => [1, 2, 3].every((k) => g.includes(k))) && auftrag.groups.length >= 6, JSON.stringify(auftrag.groups));
  assert.equal(r.entwuerfe.abgelehnt.length, 0); assert.equal(s.entwuerfe.speicher.lies('nutzer', 'baukasten', r.entwuerfe.angelegt[0].id.split('/')[1]).graph, KIT);
});

test('the program gets a time limit inside the one it is killed at; what it finished is kept and the report says the time was up', async (t) => {
  const s = lager(t); let auftrag;
  const r = await zucht(s, async (a) => { auftrag = a; return { children: [kind(0, 1, 0.25)], tried: 48, clean: 7, min_distance: 5, timed_out: true }; }).zuechte({ graph: GRAPH });
  assert.ok(auftrag.limit_ms > 60_000 && auftrag.limit_ms <= BREED_KILL_MS - 10_000, `${auftrag.limit_ms} of ${BREED_KILL_MS}`);
  assert.equal(r.short, 'time'); assert.equal(r.entwuerfe.angelegt.length, 1);
  const ganz = await zucht(s, async () => ({ children: [], tried: 144, clean: 0, min_distance: 5, timed_out: false })).zuechte({ graph: GRAPH });
  assert.equal(ganz.short, undefined);
});

test('a preset_breed that does not strike the sounds of a kit is refused, not believed', async (t) => {
  const s = kitLager(t);
  const alt = kitZucht(s, async (a) => ({ children: [kind(0, 1, 0.5, { values: a.parents[0].knobs })], tried: 24, clean: 3, min_distance: 2 }));
  await assert.rejects(alt.zuechte({ graph: KIT }), (e) => { assert.deepEqual([e.code, e.fehler], [503, 'preset_breed_alt']); assert.match(e.text, /installiere\.sh preset_breed/); return true; });
  assert.equal(s.entwuerfe.liste().length, 0);
});

const gebaut = path.join(DSP, '../target/release/preset_breed');
test('the real program breeds kits of the 909 from kept ones', { skip: fs.existsSync(gebaut) ? false : 'preset_breed is not built in the checkout' }, async (t) => {
  const vorher = process.env.CYPHERDJ_PRESET_BREED;
  process.env.CYPHERDJ_PRESET_BREED = gebaut;
  t.after(() => { if (vorher === undefined) delete process.env.CYPHERDJ_PRESET_BREED; else process.env.CYPHERDJ_PRESET_BREED = vorher; });
  const s = kitLager(t, kitWerte().length);
  const r = await kitZucht(s, undefined).zuechte({ graph: KIT, anzahl: 4, saat: 5 });
  assert.ok(r.entwuerfe.angelegt.length >= 1 && r.entwuerfe.abgelehnt.length === 0, JSON.stringify(r));
});

test('refusals: unknown graph, samplers, too few parents, bad numbers, a second run, a missing program; a failed run frees the lock', async (t) => {
  const s = lager(t), wenig = lager(t, ELTERN_MIN - 1);
  const leer = { children: [], tried: 0, clean: 0, min_distance: 1 };
  const z = zucht(s, async () => leer);
  const nein = (p, code, fehler) => assert.rejects(p, (e) => { assert.deepEqual([e.code, e.fehler], [code, fehler]); assert.ok(e.text.length > 10); return true; });
  await nein(z.zuechte({ graph: 'nope' }), 404, 'graph_unbekannt'); await nein(z.zuechte({}), 404, 'graph_unbekannt');
  await nein(z.zuechte({ graph: 'takt-stimme' }), 409, 'zucht_ungeeignet');
  await nein(z.zuechte({ graph: 'drum-synth' }), 409, 'zu_wenig_eltern');   // drums can be bred, this one has nothing kept
  await nein(zucht(wenig, async () => leer).zuechte({ graph: GRAPH }), 409, 'zu_wenig_eltern');
  for (const anzahl of [0, 25, 1.5, '3']) await nein(z.zuechte({ graph: GRAPH, anzahl }), 400, 'anzahl_ungueltig');
  await nein(z.zuechte({ graph: GRAPH, saat: -1 }), 400, 'saat_ungueltig');
  let los; const langsam = zucht(s, () => new Promise((ok) => { los = () => ok(leer); }));
  const erster = langsam.zuechte({ graph: GRAPH });
  await nein(langsam.zuechte({ graph: GRAPH }), 409, 'zucht_laeuft');
  los(); assert.equal((await erster).entwuerfe.angelegt.length, 0);
  let n = 0; const kaputt = zucht(s, async () => { if (n++ === 0) throw new WaveFehler(503, 'preset_breed_fehlt', 'preset_breed is not installed'); return leer; });
  await nein(kaputt.zuechte({ graph: GRAPH }), 503, 'preset_breed_fehlt');
  await kaputt.zuechte({ graph: GRAPH });
});

async function seite(t, s, laufe) {
  const kopf = ausgangAttrappe('kopfhoerer'), router = new Router();
  router.melde(presetsBereich({ log: () => {}, quelle: () => 'cypher' }, { werk: path.join(s.d, 'werk'), nutzer: path.join(s.d, 'nutzer'),
    hoerbank: { kopfhoerer: kopf, lautsprecher: null, klingt: () => false, renderer: rendererAttrappe(), wache_ms: 20, graphenOrdner: DEMO_GRAPHEN, zucht: { laufe, graphen: GRAPHEN } } }));
  let port = 0;
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1'), r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
  const basis = `http://127.0.0.1:${port}`;
  const host = { holen: async (p) => { const r = await fetch(basis + p); return { code: r.status, j: await r.json() }; },
    senden: async (p, d) => { const r = await fetch(basis + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d) }); return { code: r.status, j: await r.json() }; } };
  t.after(async () => { await host.senden('/presets/hoerbank/ende', {}).catch(() => {}); server.close(); });
  return { host, kopf };
}

test('routes: the list, a run that queues its drafts and plays, einreihen false only builds them, a refusal in the contract shape', async (t) => {
  let wert = 0.1;
  const { host, kopf } = await seite(t, lager(t), async () => ({ children: [kind(0, 1, (wert += 0.1))], tried: 24, clean: 9, min_distance: 5 }));
  const l = await host.holen('/presets/hoerbank/zucht');
  assert.deepEqual(l.j, { ok: true, mindestens: ELTERN_MIN, graphen: [{ graph: GRAPH, titel: 'Lowline', eltern: ELTERN_MIN, bereit: true }] });
  const still = await host.senden('/presets/hoerbank/zucht', { graph: GRAPH, einreihen: false });
  assert.equal(still.code, 200); assert.equal(still.j.aktiv, false); assert.equal(still.j.zucht.entwuerfe.angelegt.length, 1); assert.equal(kopf.gespielt.length, 0);
  const r = await host.senden('/presets/hoerbank/zucht', { graph: GRAPH });
  assert.equal(r.j.aktiv, true); assert.equal(r.j.anzahl, 1); assert.equal(r.j.zucht.eltern, ELTERN_MIN); assert.equal(r.j.aktuell.id, r.j.zucht.entwuerfe.angelegt[0].id);
  const nein = await host.senden('/presets/hoerbank/zucht', { graph: 'nope' });
  assert.deepEqual([nein.code, nein.j.ok, nein.j.grund], [404, false, 'graph_unbekannt']); assert.ok(nein.j.text);
});

test('page: the instrument list, BREED opens the bench with the new drafts, an empty run and a refusal are said, an old server hides the control', async (t) => {
  assert.deepEqual(zuchtOptionen({ mindestens: 8, graphen: [{ graph: 'a', titel: 'Poly', eltern: 58, bereit: true }, { graph: 'b', titel: 'Phoenix', eltern: 5, bereit: false }] }),
    [{ wert: 'a', aus: false, text: 'Poly (58 kept)' }, { wert: 'b', aus: true, text: 'Phoenix (5 of 8 kept)' }]);
  let kinder = [kind(0, 1, 0.3)], wirf = null, zuSpaet = false;
  const { host } = await seite(t, lager(t), async () => { if (wirf) throw wirf; return { children: kinder, tried: 144, clean: 3, min_distance: 5, timed_out: zuSpaet }; });
  const doc = { createElement: (tag) => element(tag) }, gemeldet = [], offen = [];
  const z = baueZucht(host, { doc, melde: (text, fehler) => gemeldet.push([text, fehler]), oeffne: (ids) => offen.push(ids) });
  assert.equal(z.element.hidden, true);
  await z.lade();
  assert.equal(z.element.hidden, false); assert.equal(z.wahl.value, GRAPH);
  const lauf = z.starte();
  assert.equal(z.knopf.disabled, true); assert.equal(z.knopf.textContent, 'BREEDING…');
  await lauf;
  assert.equal(z.knopf.disabled, false); assert.equal(z.knopf.textContent, 'BREED');
  assert.equal(offen.length, 1); assert.match(offen[0][0], /^entwurf:baukasten\//); assert.equal(gemeldet.length, 0);
  kinder = []; await z.starte(); assert.match(gemeldet[0][0], /No new sound for .+ 144 crosses/); assert.equal(gemeldet[0][1], false);
  zuSpaet = true; await z.starte(); assert.match(gemeldet[1][0], /No new sound for .+ this time: time ran out after 144 crosses/);
  kinder = [kind(0, 1, 0.6)]; await z.starte(); assert.match(gemeldet[2][0], /1 new sound for .+, then time ran out/); assert.equal(offen.length, 2, 'the finished ones are heard');
  zuSpaet = false;
  wirf = new WaveFehler(503, 'preset_breed_fehlt', 'preset_breed is not installed here'); await z.starte(); assert.deepEqual(gemeldet[3], ['preset_breed is not installed here', true]);
  const alt = baueZucht({ holen: async () => ({ code: 404, j: {} }), senden: async () => { throw new Error('never'); } }, { doc, melde: () => {}, oeffne: () => {} });
  await alt.lade(); assert.equal(alt.element.hidden, true); await alt.starte();
});

const ohne = fs.existsSync(presetBreedPfad()) ? false : 'preset_breed is not built (djk/instruments/install.sh preset_breed)';
test('the real program: every child is new and every value comes from one of them', { skip: ohne }, async (t) => {
  const s = lager(t);
  // parents far apart in the knobs that change the sound of this graph
  const eltern = s.speicher.liste({ geraet: 'baukasten' }).filter((e) => NAMEN.includes(e.name));
  eltern.forEach((e, i) => { const r = s.speicher.speichere({ name: e.name, geraet: 'baukasten', graph: GRAPH, beschreibung: B('bass', `${e.name} test sound for breeding.`), werte: Object.fromEntries(KNOEPFE.map((k) => [`knob${k}`, k === 23 ? 0.5 : ((i * 37 + k * 53) % 100) / 100])) }, { ueberschreiben: true });
    s.urteile.setze(`nutzer:baukasten/${r.slug}`, klangHash(r.preset), 'behalten', ''); });
  const r = await zucht(s, undefined).zuechte({ graph: GRAPH, anzahl: 2, saat: 11 });
  assert.ok(r.probiert >= 24 && r.sauber <= r.probiert); assert.equal(r.entwuerfe.abgelehnt.length, 0); assert.ok(r.entwuerfe.angelegt.length >= 1, JSON.stringify(r));
  const werte = eltern.map((e) => s.speicher.lies('nutzer', 'baukasten', e.slug).werte);
  for (const e of r.entwuerfe.angelegt) {
    const k = s.entwuerfe.speicher.lies('nutzer', 'baukasten', e.id.split('/')[1]).werte;
    for (const n of KNOEPFE.filter((x) => x !== 23)) assert.ok(werte.some((w) => Math.abs(w[`knob${n}`] - k[`knob${n}`]) < 1e-3), `knob ${n} comes from a parent`);
  }
});
