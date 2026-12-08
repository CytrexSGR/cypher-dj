// The /cdj area at router level (plan task 22, spec 7.1): each route answers JSON with the right code, every refusal carries its English text, the writes
// are refused while Stop Cypher is set, heavy work is refused while music plays, the server process reads no audio file. The plan and the run happen in
// the seam to systemd, which here runs the same code in this process (ProzessNaht) or is steered by the test (AttrappeNaht). Nothing is mounted: the
// sticks are temporary folders behind a mount table text.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cdjBereich } from '../../ui/areas/cdj/area.ts';
import { GRUND_TEXT } from '../reasons.ts';
import { liesStick } from '../read.ts';
import { liesMarke } from '../stick.ts';
import { Register } from '../assignment.ts';
import { baueFixtur, LISTE } from './fixtur.ts';
import {
  werkstatt, mountTabelle, fakeKontext, mitRouter, ProzessNaht, AttrappeNaht, bis, zaehlend, AUDIO_MITGLIEDER, bauTemplate,
} from './area_helpers.mjs';

const w = werkstatt('cdj-bereich-');
test.after(() => w.raeume());
// the fixture and the template stick are built before the first test (a top-level await between tests ends the file early under `node --test`)
const fixtur = await baueFixtur(w.neuerOrdner('fixtur'));
const SHAS = fixtur.tracks.map((t) => t.sha);
const TEMPLATE_ID = 'tpl-stick';
const TEMPLATE = await bauTemplate(w, fixtur, TEMPLATE_ID, SHAS);
const OPTIONEN = { memoryAbleiten: true, rasterLos: 'auslassen', spiegeln: true };

const verweigert = (r, status, code) => {
  assert.equal(r.code, status, JSON.stringify(r.j));
  assert.equal(r.j.fehler, code);
  assert.equal(r.j.text, GRUND_TEXT[code], `the text of ${code} comes from the reason table`);
};

/** The plan unit and the run unit behind two seams: the plan always in this process, the run as the test chooses. */
class WeicheNaht {
  constructor(plan, lauf) { this.plan = plan; this.lauf = lauf; this.starts = []; this.stopps = []; }
  waehle(unit) { return unit.includes('-plan-') ? this.plan : this.lauf; }
  async start(unit, ...rest) { this.starts.push(unit); return this.waehle(unit).start(unit, ...rest); }
  aktiv(unit) { return this.waehle(unit).aktiv(unit); }
  async stopp(unit) { this.stopps.push(unit); return this.waehle(unit).stopp(unit); }
}

/** A scene: a registry folder, the mounts, the switches and the area. `o.naht` replaces the in-process seam. */
function szene(o = {}) {
  const reg = w.neuerOrdner('reg');
  const mounts = [];
  const { z: zustand, ctx } = fakeKontext();
  const musik = { an: false };
  const zaehl = zaehlend(fixtur);
  const naht = o.naht ?? new ProzessNaht(fixtur);
  const lesen = { n: 0 };
  const nurLesen = [];
  const bereich = cdjBereich(ctx, {
    register: reg, musikLaeuft: () => musik.an, quellen: () => zaehl.z, systemd: naht, sticks: mountTabelle(() => mounts, { nurLesen }),
    lies: (m) => { lesen.n++; return liesStick(m); }, intervallMs: 20, planPollMs: 5, cache: path.join(reg, 'welle'),
    umgebung: () => ({ CYPHERDJ_INSTANZ: 'x' }),
  });
  const { router, ruf } = mitRouter(bereich);
  const s = {
    reg, mounts, zustand, musik, naht, zaehl, lesen, nurLesen, router, ruf, register: new Register(reg),
    leer: () => { const m = w.neuerOrdner('leer'); mounts.push(m); return m; },
    unsers: (name = 'Club A') => {
      const m = w.neuerOrdner('unsers');
      fs.cpSync(TEMPLATE, m, { recursive: true });
      mounts.push(m);
      s.register.benenne(TEMPLATE_ID, name, 0);
      return m;
    },
    fremd: () => {
      const m = w.neuerOrdner('fremd');
      fs.cpSync(TEMPLATE, m, { recursive: true });
      fs.rmSync(path.join(m, 'PIONEER', 'cdj-stick.json'));
      mounts.push(m);
      return m;
    },
    zuordnen: async (id, teil) => {
      const alt = (await ruf('GET', `/cdj/stick/${id}/zuordnung`)).j.zuordnung;
      return ruf('POST', `/cdj/stick/${id}/zuordnung`, { saetze: [], listen: [], shas: [], optionen: OPTIONEN, rev: alt.rev, ...teil });
    },
    plane: (id) => ruf('POST', '/cdj/plan', { stick: id }),
    keineAudioLesung: () => {
      for (const m of AUDIO_MITGLIEDER) assert.equal(zaehl.aufrufe[m], undefined, `the server process called ${m}`);
    },
  };
  return s;
}

const inhaltOhne = (p) => {
  const aus = [];
  const geh = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const q = path.join(d, e.name);
      if (e.isDirectory()) geh(q); else aus.push(q);
    }
  };
  if (fs.existsSync(p)) geh(p);
  return aus;
};

// ---------------------------------------------------------------- the route table

test('the route table: the nine routes, every write is fremdePost, the page modules and other paths stay static', async () => {
  const s = szene();
  const sollen = [['GET', '/cdj/sticks'], ['GET', '/cdj/stick/x'], ['POST', '/cdj/stick/x/benennen'], ['GET', '/cdj/stick/x/zuordnung'],
    ['POST', '/cdj/stick/x/zuordnung'],
    ['POST', '/cdj/plan'], ['GET', '/cdj/stick/x/plan'], ['POST', '/cdj/stick/x/export'], ['GET', '/cdj/bericht/x'], ['POST', '/cdj/stick/x/leeren']];
  for (const [m, p] of sollen) {
    const r = s.router.finde(m, p);
    assert.ok(r, `${m} ${p} is a route`);
    assert.equal(r.schutz, m === 'GET' ? 'offen' : 'fremdePost', `${m} ${p}`);
  }
  for (const [m, p] of [['GET', '/cdj'], ['GET', '/cdj/cdj.js'], ['GET', '/cdj/stick/x.js'], ['GET', '/cdj/stick/x/zuordnung.js'], ['GET', '/cdj/bericht/a.b'],
    ['POST', '/cdj/sticks'], ['GET', '/cdj/plan'], ['GET', '/cdj/stick/x/benennen'], ['PUT', '/cdj/sticks'], ['GET', '/cdj/stick/x/y/z']]) {
    assert.equal(s.router.finde(m, p), null, `${m} ${p} is not a route (static or 405)`);
  }
});

// ---------------------------------------------------------------- reading

test('GET /cdj/sticks lists unnamed, named, foreign and absent sticks with their state', async () => {
  const s = szene();
  const leer = s.leer();
  const unsers = s.unsers('Club A');
  const fremd = s.fremd();
  s.register.benenne('weg-1', 'Gone stick', 0);
  const r = await s.ruf('GET', '/cdj/sticks');
  assert.equal(r.code, 200);
  const nachMount = new Map(r.j.sticks.filter((x) => x.mount).map((x) => [x.mount, x]));
  const nachZustand = (z) => r.j.sticks.filter((x) => x.zustand === z);
  assert.equal(r.j.sticks.length, 4);
  assert.equal(nachMount.get(leer).zustand, 'unbenannt');
  assert.match(nachMount.get(leer).id, /^m-[0-9a-f]{12}$/);
  assert.equal(nachMount.get(leer).name, null);
  const eigener = nachMount.get(unsers);
  assert.deepEqual([eigener.id, eigener.name, eigener.zustand, eigener.da], [TEMPLATE_ID, 'Club A', 'da', true]);
  assert.equal(eigener.dateisystem, 'fat32');
  assert.ok(eigener.kapazitaet > 0 && eigener.frei > 0 && eigener.frei <= eigener.kapazitaet);
  assert.equal(eigener.schreibbar, true);
  assert.equal(nachMount.get(fremd).zustand, 'fremd');
  assert.equal(nachMount.get(fremd).schreibbar, false, 'a foreign stick is shown read-only');
  assert.equal(nachMount.get(fremd).fremd, true);
  const weg = nachZustand('abwesend');
  assert.equal(weg.length, 1);
  assert.deepEqual([weg[0].id, weg[0].name, weg[0].da, weg[0].mount], ['weg-1', 'Gone stick', false, null]);
});

test('a file system we do not write and a read-only mount show their reason, with the English text', async () => {
  const s = szene();
  const nurLesen = s.leer();
  s.nurLesen.push(nurLesen);
  const r = await s.ruf('GET', '/cdj/sticks');
  const e = r.j.sticks[0];
  assert.deepEqual([e.schreibbar, e.grund, e.text], [false, 'stick_nur_lesen', GRUND_TEXT.stick_nur_lesen]);
});

test('GET /cdj/stick/<id> gives the content of a named, an unnamed and a foreign stick; an absent one has none; an unknown id is kein_stick', async () => {
  const s = szene();
  const unsers = s.unsers();
  const fremd = s.fremd();
  const leer = s.leer();
  const a = await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}`);
  assert.equal(a.code, 200);
  assert.equal(a.j.stick.mount, unsers);
  assert.equal(a.j.inhalt.tracks.length, 6);
  assert.ok(a.j.inhalt.listen.length >= 0 && Array.isArray(a.j.inhalt.listen));
  assert.equal(a.j.inhalt.fremd, false);
  assert.ok(a.j.inhalt.tracks.every((t) => t.gesund.audio && t.gesund.anlz), 'files of the template are healthy');
  const id = (await s.ruf('GET', '/cdj/sticks')).j.sticks.find((x) => x.mount === fremd).id;
  const f = await s.ruf('GET', `/cdj/stick/${id}`);
  assert.equal(f.code, 200);
  assert.equal(f.j.inhalt.fremd, true, 'a foreign stick can be read');
  const idLeer = (await s.ruf('GET', '/cdj/sticks')).j.sticks.find((x) => x.mount === leer).id;
  const l = await s.ruf('GET', `/cdj/stick/${idLeer}`);
  assert.deepEqual([l.code, l.j.inhalt.tracks.length], [200, 0]);
  s.register.benenne('weg-2', 'Gone', 0);
  const weg = await s.ruf('GET', '/cdj/stick/weg-2');
  assert.deepEqual([weg.code, weg.j.stick.da, weg.j.inhalt], [200, false, null]);
  verweigert(await s.ruf('GET', '/cdj/stick/nirgends'), 404, 'kein_stick');
  verweigert(await s.ruf('GET', '/cdj/stick/a%20b'), 404, 'kein_stick');
  verweigert(await s.ruf('GET', '/cdj/stick/%E0%A4%A'), 404, 'kein_stick');
});

test('a damaged database of a stick is stick_unlesbar with its text, not a crash', async () => {
  const s = szene();
  const m = s.unsers();
  fs.writeFileSync(path.join(m, 'PIONEER', 'rekordbox', 'export.pdb'), Buffer.from('not a database'));
  const r = await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}`);
  verweigert(r, 422, 'stick_unlesbar');
  assert.ok(typeof r.j.detail === 'string' && r.j.detail.length > 0, 'the reader message is the detail');
});

test('the content of a stick is cached by the size and time of export.pdb: a polling page costs one stat', async () => {
  const s = szene();
  const m = s.unsers();
  await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}`);
  await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}`);
  await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}`);
  assert.equal(s.lesen.n, 1, 'three reads, one parse');
  const db = path.join(m, 'PIONEER', 'rekordbox', 'export.pdb');
  const t = new Date(Date.now() + 60_000);
  fs.utimesSync(db, t, t);
  await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}`);
  assert.equal(s.lesen.n, 2, 'a new time stamp is a new parse');
});

// ---------------------------------------------------------------- naming

test('benennen: an unnamed stick gets a random id, the marker and a registry entry; the answer names the id the page follows from now on', async () => {
  const s = szene();
  const m = s.leer();
  const alt = (await s.ruf('GET', '/cdj/sticks')).j.sticks[0].id;
  const r = await s.ruf('POST', `/cdj/stick/${alt}/benennen`, { name: '  Club B  ' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.match(r.j.stick.id, /^[0-9a-f]{32}$/);
  assert.equal(r.j.vorher, alt);
  assert.deepEqual([r.j.stick.name, r.j.stick.zustand, r.j.stick.rev], ['Club B', 'da', 1]);
  const marke = liesMarke(m);
  assert.deepEqual([marke.id, marke.name], [r.j.stick.id, 'Club B']);
  assert.equal(s.register.stick(r.j.stick.id).name, 'Club B');
  const liste = (await s.ruf('GET', '/cdj/sticks')).j.sticks;
  assert.deepEqual(liste.map((x) => [x.id, x.zustand]), [[r.j.stick.id, 'da']]);
  s.keineAudioLesung();
});

test('benennen: rename with the revision, a stale revision, a taken name, an unusable name, a foreign stick, a read-only stick, an absent stick', async () => {
  const s = szene();
  s.unsers('Club A');
  const zwei = s.leer();
  const zweiId = (await s.ruf('GET', '/cdj/sticks')).j.sticks.find((x) => x.mount === zwei).id;
  const b = (await s.ruf('POST', `/cdj/stick/${zweiId}/benennen`, { name: 'Club Z' })).j.stick;
  const r1 = await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/benennen`, { name: 'Club A2', rev: 1 });
  assert.deepEqual([r1.code, r1.j.stick.name, r1.j.stick.rev], [200, 'Club A2', 2]);
  assert.equal(liesMarke(s.mounts[0]).name, 'Club A2', 'the marker follows the rename and keeps its id');
  assert.equal(liesMarke(s.mounts[0]).id, TEMPLATE_ID);
  verweigert(await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/benennen`, { name: 'Club A3', rev: 1 }), 409, 'zuordnung_veraltet');
  verweigert(await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/benennen`, { name: 'club z' }), 409, 'stick_name_vergeben');
  verweigert(await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/benennen`, { name: '   ' }), 400, 'stick_name_unzulaessig');
  verweigert(await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/benennen`, { name: 'x'.repeat(65) }), 400, 'stick_name_unzulaessig');
  verweigert(await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/benennen`, { name: 5 }), 400, 'stick_name_unzulaessig');
  verweigert(await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/benennen`, '{broken'), 400, 'anfrage_ungueltig');
  assert.equal(b.name, 'Club Z');
  const fremd = s.fremd();
  const idF = (await s.ruf('GET', '/cdj/sticks')).j.sticks.find((x) => x.mount === fremd).id;
  verweigert(await s.ruf('POST', `/cdj/stick/${idF}/benennen`, { name: 'Mine' }), 409, 'stick_fremd');
  assert.equal(liesMarke(fremd), null, 'the foreign stick got no marker');
  const ro = s.leer();
  s.nurLesen.push(ro);
  const idR = (await s.ruf('GET', '/cdj/sticks')).j.sticks.find((x) => x.mount === ro).id;
  verweigert(await s.ruf('POST', `/cdj/stick/${idR}/benennen`, { name: 'Read only' }), 409, 'stick_nur_lesen');
  s.register.benenne('weg-3', 'Gone', 0);
  verweigert(await s.ruf('POST', '/cdj/stick/weg-3/benennen', { name: 'Back' }), 404, 'kein_stick');
  verweigert(await s.ruf('POST', '/cdj/stick/nirgends/benennen', { name: 'Back' }), 404, 'kein_stick');
});

// ---------------------------------------------------------------- the assignment

test('zuordnung: defaults at revision 0 with the offer of collections, a write with the revision, a stale write, an invalid one', async () => {
  const s = szene();
  s.unsers();
  const g = await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}/zuordnung`);
  assert.equal(g.code, 200);
  assert.deepEqual([g.j.zuordnung.rev, g.j.zuordnung.shas, g.j.zuordnung.optionen.spiegeln], [0, [], true]);
  assert.deepEqual(g.j.angebot.sammlungen.map((x) => x.slug), [LISTE]);
  const p = await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/zuordnung`, { saetze: [], listen: [LISTE], shas: [SHAS[0], SHAS[0]], optionen: OPTIONEN, rev: 0 });
  assert.equal(p.code, 200, JSON.stringify(p.j));
  assert.deepEqual([p.j.zuordnung.rev, p.j.zuordnung.listen, p.j.zuordnung.shas], [1, [LISTE], [SHAS[0]]]);
  const g2 = await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}/zuordnung`);
  assert.equal(g2.j.zuordnung.rev, 1);
  assert.equal(g2.j.tracks[0].sha, SHAS[0]);
  assert.equal(g2.j.tracks[0].titel, fixtur.tracks[0].titel, 'the named track comes from the catalog, no file is read');
  const schick = (teil) => s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/zuordnung`, { saetze: [], listen: [], shas: [], optionen: OPTIONEN, ...teil });
  verweigert(await schick({ rev: 0 }), 409, 'zuordnung_veraltet');
  verweigert(await schick({ saetze: 'x', rev: 1 }), 400, 'zuordnung_ungueltig');
  verweigert(await schick({ optionen: { ...OPTIONEN, rasterLos: 'egal' }, rev: 1 }), 400, 'zuordnung_ungueltig');
  verweigert(await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/zuordnung`, { saetze: [], listen: [], shas: [], optionen: OPTIONEN }), 400, 'anfrage_ungueltig');
  verweigert(await schick({ rev: -1 }), 400, 'anfrage_ungueltig');
  s.keineAudioLesung();
});

test('zuordnung: an unnamed stick is stick_unbenannt, a foreign stick is stick_fremd, an unknown id is kein_stick', async () => {
  const s = szene();
  const leer = s.leer();
  const fremd = s.fremd();
  const liste = (await s.ruf('GET', '/cdj/sticks')).j.sticks;
  const idL = liste.find((x) => x.mount === leer).id;
  const idF = liste.find((x) => x.mount === fremd).id;
  verweigert(await s.ruf('GET', `/cdj/stick/${idL}/zuordnung`), 409, 'stick_unbenannt');
  verweigert(await s.ruf('POST', `/cdj/stick/${idL}/zuordnung`, { saetze: [], listen: [], shas: [], optionen: OPTIONEN, rev: 0 }), 409, 'stick_unbenannt');
  verweigert(await s.ruf('POST', `/cdj/stick/${idF}/zuordnung`, { saetze: [], listen: [], shas: [], optionen: OPTIONEN, rev: 0 }), 409, 'stick_fremd');
  verweigert(await s.ruf('POST', '/cdj/stick/nirgends/zuordnung', { saetze: [], listen: [], shas: [], optionen: OPTIONEN, rev: 0 }), 404, 'kein_stick');
});

// ---------------------------------------------------------------- the plan

test('plan: POST /cdj/plan starts the plan unit, waits and answers the plan; GET .../plan answers the stored plan, also while music plays', async () => {
  const s = szene();
  s.unsers();
  assert.equal((await s.zuordnen(TEMPLATE_ID, { shas: SHAS.slice(0, 4) })).code, 200);
  verweigert(await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}/plan`), 404, 'plan_fehlt');
  const p = await s.plane(TEMPLATE_ID);
  assert.equal(p.code, 200, JSON.stringify(p.j));
  assert.match(p.j.plan.id, /^[0-9a-f]{64}$/);
  assert.deepEqual([p.j.plan.neu.length, p.j.plan.entfernt.length, p.j.plan.gleich], [0, 2, 4]);
  assert.equal(s.naht.starts.length, 1);
  const u = s.naht.starts[0];
  assert.match(u.unit, /^cypherdj-cdj-plan-tpl-stick$/);
  assert.ok(u.args.includes('--plan') && u.args.includes('--stick') && u.args.includes(TEMPLATE_ID));
  assert.equal(u.args[u.args.indexOf('--ordner') + 1], s.mounts[0]);
  assert.equal(u.args[u.args.indexOf('--register') + 1], s.reg);
  assert.equal(u.args[u.args.indexOf('--cache') + 1], path.join(s.reg, 'welle'), 'the waveform cache is the export-owned one, not the stick');
  assert.deepEqual(u.umgebung, { CYPHERDJ_INSTANZ: 'x' });
  assert.ok(u.eigenschaften.some((x) => x.startsWith('StandardOutput=append:')));
  s.musik.an = true;
  const g = await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}/plan`);
  assert.equal(g.code, 200, 'reading the stored plan computes nothing and is allowed during music');
  assert.deepEqual(g.j.plan, p.j.plan);
  assert.equal(s.naht.starts.length, 1, 'no unit for a read');
  s.keineAudioLesung();
});

test('plan during music is musik_laeuft and no unit is started; there is no override for the plan', async () => {
  const s = szene();
  s.unsers();
  s.musik.an = true;
  verweigert(await s.plane(TEMPLATE_ID), 409, 'musik_laeuft');
  const r = await s.ruf('POST', '/cdj/plan', { stick: TEMPLATE_ID, erzwingen: true });
  verweigert(r, 409, 'musik_laeuft');
  assert.equal(s.naht.starts.length, 0);
});

test('plan: refusals before any unit starts (unnamed, foreign, absent, unknown, bad body, Stop Cypher)', async () => {
  const s = szene();
  const leer = s.leer();
  const fremd = s.fremd();
  s.unsers();
  const liste = (await s.ruf('GET', '/cdj/sticks')).j.sticks;
  verweigert(await s.plane(liste.find((x) => x.mount === leer).id), 409, 'stick_unbenannt');
  verweigert(await s.plane(liste.find((x) => x.mount === fremd).id), 409, 'stick_fremd');
  verweigert(await s.plane('nirgends'), 404, 'kein_stick');
  s.register.benenne('weg-4', 'Gone', 0);
  verweigert(await s.plane('weg-4'), 404, 'kein_stick');
  verweigert(await s.ruf('POST', '/cdj/plan', {}), 400, 'anfrage_ungueltig');
  verweigert(await s.ruf('POST', '/cdj/plan', { stick: 7 }), 400, 'anfrage_ungueltig');
  s.zustand.quelle = 'cypher';
  s.zustand.ki = true;
  verweigert(await s.plane(TEMPLATE_ID), 409, 'ki_gestoppt');
  assert.equal(s.naht.starts.length, 0);
});

test('plan: a refusal of the plan unit (the stick is too full) comes back with its code and text and leaves no plan', async () => {
  const s = szene({ naht: new ProzessNaht(fixtur, { stickInfo: { frei: 1024, grenze_bytes: 4 * 1024 ** 3 - 1 } }) });
  s.unsers();
  assert.equal((await s.zuordnen(TEMPLATE_ID, { shas: SHAS, optionen: { ...OPTIONEN, spiegeln: true } })).code, 200);
  fs.rmSync(path.join(s.mounts[0], 'PIONEER', 'cdj-manifest.json'));
  fs.rmSync(path.join(s.mounts[0], 'Contents'), { recursive: true });
  const r = await s.plane(TEMPLATE_ID);
  verweigert(r, 409, 'stick_voll');
  assert.match(r.j.detail, /short by/);
  verweigert(await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}/plan`), 404, 'plan_fehlt');
});

test('plan: a unit that ends without a plan is plan_misslungen; a plan stopped by music is unterbrochen_musik', async () => {
  const naht = new AttrappeNaht();
  const s = szene({ naht });
  s.unsers();
  const p = s.plane(TEMPLATE_ID);
  await bis(() => naht.starts.length === 1);
  naht.beende(naht.starts[0].unit);
  const r = await p;
  verweigert(r, 502, 'plan_misslungen');
  await new Promise((ok) => setTimeout(ok, 80));   // the watch of the first unit ends at its next tick (same unit name)
  const q = s.plane(TEMPLATE_ID);
  await bis(() => naht.starts.length === 2);
  s.musik.an = true;
  await bis(() => naht.stopps.length === 1);
  naht.beende(naht.starts[1].unit);
  verweigert(await q, 409, 'unterbrochen_musik');
});

// ---------------------------------------------------------------- the export

/** The scene of the removal: the template stick holds six tracks, the assignment names two, so four leave when it is planned. */
async function mitPlan(o = {}) {
  const s = szene(o);
  s.unsers();
  assert.equal((await s.zuordnen(TEMPLATE_ID, { shas: SHAS.slice(0, 2) })).code, 200);
  const p = await s.plane(TEMPLATE_ID);
  assert.equal(p.code, 200, JSON.stringify(p.j));
  return { s, plan: p.j.plan };
}
const berichtNach = async (s, lauf) => (await bis(async () => { const r = await s.ruf('GET', `/cdj/bericht/${lauf}`); return r.j.laeuft ? null : r; })).j;

test('export: no plan, a wrong plan id, a plan of an older assignment, and the missing id are refused before a unit starts', async () => {
  const s = szene();
  s.unsers();
  verweigert(await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/export`, { plan: 'a'.repeat(64) }), 409, 'plan_fehlt');
  assert.equal((await s.zuordnen(TEMPLATE_ID, { shas: SHAS.slice(0, 5) })).code, 200);
  const p = await s.plane(TEMPLATE_ID);
  assert.equal(p.code, 200);
  verweigert(await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/export`, { plan: 'b'.repeat(64), bestaetigt: true }), 409, 'plan_veraltet');
  verweigert(await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/export`, {}), 409, 'plan_fehlt');
  verweigert(await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/export`, { plan: 42 }), 400, 'anfrage_ungueltig');
  const starts = s.naht.starts.length;
  assert.equal((await s.zuordnen(TEMPLATE_ID, { shas: SHAS.slice(0, 3) })).code, 200, 'the assignment moves after the plan');
  const r = await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/export`, { plan: p.j.plan.id, bestaetigt: true });
  verweigert(r, 409, 'plan_veraltet');
  assert.match(r.j.detail, /assignment/);
  assert.equal(s.naht.starts.length, starts, 'no run unit started');
});

test('export: tracks that leave need the confirmation flag; with it the run goes, the report is read, the stick holds what the plan said', async () => {
  const { s, plan } = await mitPlan();
  assert.equal(plan.entfernt.length, 4);
  const ohne = await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/export`, { plan: plan.id });
  verweigert(ohne, 409, 'bestaetigung_fehlt');
  assert.equal(ohne.j.anzahl, 4);
  assert.equal(ohne.j.namen.length, 4);
  assert.ok(ohne.j.namen.every((n) => typeof n.titel === 'string'));
  assert.equal(s.naht.starts.length, 1, 'only the plan unit has started');
  const r = await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/export`, { plan: plan.id, bestaetigt: true });
  assert.equal(r.code, 202, JSON.stringify(r.j));
  assert.match(r.j.lauf, /^[0-9a-f]{16}$/);
  assert.deepEqual([r.j.stick, r.j.plan, r.j.unit], [TEMPLATE_ID, plan.id, 'cypherdj-cdj-lauf-tpl-stick']);
  const lauf = s.naht.starts[1];
  assert.ok(lauf.args.includes('--lauf') && lauf.args[lauf.args.indexOf('--plan') + 1] === plan.id);
  assert.ok(lauf.args.includes('--unit') && lauf.args[lauf.args.indexOf('--unit') + 1] === r.j.unit);
  const b = await berichtNach(s, r.j.lauf);
  assert.equal(b.lauf, r.j.lauf);
  assert.equal(b.ende, 'fertig', JSON.stringify(b));
  assert.equal(b.zaehler.entfernt, 4);
  assert.equal(b.stick, TEMPLATE_ID);
  assert.equal(liesStick(s.mounts[0]).tracks.length, 2);
  assert.equal((await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}`)).j.inhalt.tracks.length, 2, 'the content cache sees the new database');
  assert.equal((await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}`)).j.stick.lauf, r.j.lauf, 'the stick names its last run');
  assert.equal(s.register.stick(TEMPLATE_ID).plan_hash !== null, true, 'the registry notes the run');
  const b2 = await s.ruf('GET', `/cdj/bericht/${r.j.lauf}`);
  assert.deepEqual(b2.j, b, 'a stored report reads back unchanged');
  assert.ok(fs.existsSync(path.join(s.reg, 'berichte', `${r.j.lauf}.json`)), 'the report is stored under the run id');
  const kurz = JSON.parse(fs.readFileSync(path.join(s.mounts[0], 'PIONEER', 'cdj-bericht.json'), 'utf8'));
  assert.equal(kurz.zaehler.entfernt, 4);
  assert.equal(JSON.stringify(kurz).includes(fixtur.tracks[2].titel), false, 'the summary on the stick holds counts, no titles');
  s.keineAudioLesung();
});

test('export: while a plan or run unit of the stick is active the answer is export_laeuft', async () => {
  const naht = new AttrappeNaht();
  const s = szene({ naht: new WeicheNaht(new ProzessNaht(fixtur), naht) });
  s.unsers();
  assert.equal((await s.zuordnen(TEMPLATE_ID, { shas: SHAS })).code, 200);
  const p = await s.plane(TEMPLATE_ID);
  assert.equal(p.code, 200);
  const r = await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/export`, { plan: p.j.plan.id });
  assert.equal(r.code, 202);
  verweigert(await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/export`, { plan: p.j.plan.id }), 409, 'export_laeuft');
  verweigert(await s.plane(TEMPLATE_ID), 409, 'export_laeuft');
  assert.deepEqual((await s.ruf('GET', `/cdj/bericht/${r.j.lauf}`)).j, { lauf: r.j.lauf, stick: TEMPLATE_ID, laeuft: true });
  naht.beende(r.j.unit);
});

test('export: music at the start is musik_laeuft; the owner may force it from the page, an agent may not; Stop Cypher stops the agent only', async () => {
  const { s, plan } = await mitPlan();
  s.musik.an = true;
  verweigert(await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/export`, { plan: plan.id, bestaetigt: true }), 409, 'musik_laeuft');
  s.zustand.quelle = 'cypher';
  verweigert(await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/export`, { plan: plan.id, bestaetigt: true, erzwingen: true }), 409, 'musik_laeuft');
  s.zustand.ki = true;
  verweigert(await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/export`, { plan: plan.id, bestaetigt: true }), 409, 'ki_gestoppt');
  s.zustand.quelle = 'andreas';
  const r = await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/export`, { plan: plan.id, bestaetigt: true, erzwingen: true });
  assert.equal(r.code, 202, 'Stop Cypher does not bind the owner, and the flag overrides the music gate');
  await s.naht.warte();
  assert.equal(s.naht.stopps.length, 0, 'a forced run is not watched');
  assert.equal((await berichtNach(s, r.j.lauf)).ende, 'fertig');
});

test('export: music that begins while the run is active stops the unit and the report says unterbrochen_musik', async () => {
  const naht = new AttrappeNaht();
  const s = szene({ naht: new WeicheNaht(new ProzessNaht(fixtur), naht) });
  s.unsers();
  assert.equal((await s.zuordnen(TEMPLATE_ID, { shas: SHAS })).code, 200);
  const p = await s.plane(TEMPLATE_ID);
  const r = await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/export`, { plan: p.j.plan.id });
  assert.equal(r.code, 202);
  await new Promise((ok) => setTimeout(ok, 80));
  assert.equal(naht.stopps.length, 0, 'silence: the watch does nothing');
  s.musik.an = true;
  await bis(() => naht.stopps.length === 1);
  assert.equal(naht.stopps[0], r.j.unit);
  naht.beende(r.j.unit, { lauf: 'intern', stick: TEMPLATE_ID, zaehler: { geschrieben: 2 }, abgelehnt: [], hinweise: [], ungeprueft_zeitbasis: [],
    quelle_cues: {}, listen: [], dauer_ms: 5, ende: 'abgebrochen' });
  const b = (await s.ruf('GET', `/cdj/bericht/${r.j.lauf}`)).j;
  assert.equal(b.ende, 'unterbrochen_musik');
  assert.equal(b.lauf, r.j.lauf);
  assert.equal(b.zaehler.geschrieben, 2);
});

test('bericht: a run that ended with a refusal, one that ended without any output, an unknown id and a bad id', async () => {
  const naht = new AttrappeNaht();
  const s = szene({ naht: new WeicheNaht(new ProzessNaht(fixtur), naht) });
  s.unsers();
  assert.equal((await s.zuordnen(TEMPLATE_ID, { shas: SHAS })).code, 200);
  const p = await s.plane(TEMPLATE_ID);
  const r1 = await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/export`, { plan: p.j.plan.id });
  naht.beende(r1.j.unit, { fehler: { grund: 'stick_weg', text: GRUND_TEXT.stick_weg } });
  const b1 = (await s.ruf('GET', `/cdj/bericht/${r1.j.lauf}`)).j;
  assert.deepEqual([b1.ende, b1.fehler.grund, b1.fehler.text], ['fehler', 'stick_weg', GRUND_TEXT.stick_weg]);
  const r2 = await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/export`, { plan: p.j.plan.id });
  naht.beende(r2.j.unit);
  const b2 = (await s.ruf('GET', `/cdj/bericht/${r2.j.lauf}`)).j;
  assert.deepEqual([b2.ende, b2.fehler.grund, b2.fehler.text], ['fehler', 'lauf_misslungen', GRUND_TEXT.lauf_misslungen]);
  verweigert(await s.ruf('GET', `/cdj/bericht/${'0'.repeat(16)}`), 404, 'bericht_fehlt');
  verweigert(await s.ruf('GET', '/cdj/bericht/nirgends'), 404, 'bericht_fehlt');
  verweigert(await s.ruf('GET', '/cdj/bericht/%2E%2E%2Fetc'), 404, 'bericht_fehlt');
});

test('export: foreign, unnamed, absent and unknown sticks are refused with their codes', async () => {
  const s = szene();
  const leer = s.leer();
  const fremd = s.fremd();
  const liste = (await s.ruf('GET', '/cdj/sticks')).j.sticks;
  const sha = 'c'.repeat(64);
  verweigert(await s.ruf('POST', `/cdj/stick/${liste.find((x) => x.mount === fremd).id}/export`, { plan: sha }), 409, 'stick_fremd');
  verweigert(await s.ruf('POST', `/cdj/stick/${liste.find((x) => x.mount === leer).id}/export`, { plan: sha }), 409, 'stick_unbenannt');
  s.register.benenne('weg-5', 'Gone', 0);
  verweigert(await s.ruf('POST', '/cdj/stick/weg-5/export', { plan: sha }), 404, 'kein_stick');
  verweigert(await s.ruf('POST', '/cdj/stick/nirgends/export', { plan: sha }), 404, 'kein_stick');
  assert.equal(s.naht.starts.length, 0);
});

// ---------------------------------------------------------------- wiping

test('leeren: only our tree goes, after the database was rewritten empty; foreign files on the stick stay, the marker stays', async () => {
  const s = szene();
  const m = s.unsers();
  fs.writeFileSync(path.join(m, 'notes.txt'), 'mine');
  fs.mkdirSync(path.join(m, 'Contents', 'MYOWN'), { recursive: true });
  fs.writeFileSync(path.join(m, 'Contents', 'MYOWN', 'private.mp3'), 'not ours');
  fs.mkdirSync(path.join(m, 'Other'), { recursive: true });
  fs.writeFileSync(path.join(m, 'Other', 'x.bin'), 'x');
  const vorher = liesStick(m);
  assert.equal(vorher.tracks.length, 6);
  verweigert(await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/leeren`, {}), 409, 'bestaetigung_fehlt');
  const ohne = await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/leeren`, { bestaetigt: false });
  verweigert(ohne, 409, 'bestaetigung_fehlt');
  assert.equal(ohne.j.anzahl, 6, 'the refusal names the count');
  assert.equal(s.naht.starts.length, 0);
  assert.equal(liesStick(m).tracks.length, 6, 'nothing happened without the confirmation');
  const r = await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/leeren`, { bestaetigt: true });
  assert.equal(r.code, 202, JSON.stringify(r.j));
  assert.equal(r.j.leeren, true);
  const b = await berichtNach(s, r.j.lauf);
  assert.equal(b.ende, 'fertig', JSON.stringify(b));
  assert.equal(b.zaehler.entfernt, 6);
  const nachher = liesStick(m);
  assert.deepEqual([nachher.tracks.length, nachher.fremd], [0, false], 'the database reads, empty');
  assert.deepEqual(nachher.waisen, { anlz: [], audio: ['/Contents/MYOWN/private.mp3'] }, 'only a file that no row names is left, and it is not ours');
  assert.equal(fs.readFileSync(path.join(m, 'notes.txt'), 'utf8'), 'mine');
  assert.equal(fs.readFileSync(path.join(m, 'Other', 'x.bin'), 'utf8'), 'x');
  assert.equal(fs.readFileSync(path.join(m, 'Contents', 'MYOWN', 'private.mp3'), 'utf8'), 'not ours');
  assert.equal(liesMarke(m).id, TEMPLATE_ID, 'the marker stays: it is still our stick');
  const plan = (await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}/plan`)).j.plan;
  assert.deepEqual([plan.satz.length, plan.entfernt.length, plan.neu.length], [0, 6, 0], 'the wipe is the empty plan, mirrored');
  assert.equal(inhaltOhne(path.join(m, 'Contents')).filter((f) => !f.includes('MYOWN')).length, 0, 'no track file is left');
  s.keineAudioLesung();
});

test('leeren: a foreign stick, an unnamed one, an absent one, Stop Cypher and music are refused; the tree stays as it was', async () => {
  const s = szene();
  const fremd = s.fremd();
  const leer = s.leer();
  const unsers = s.unsers();
  const liste = (await s.ruf('GET', '/cdj/sticks')).j.sticks;
  const vorher = inhaltOhne(fremd).sort().map((f) => [f, fs.readFileSync(f).length]);
  verweigert(await s.ruf('POST', `/cdj/stick/${liste.find((x) => x.mount === fremd).id}/leeren`, { bestaetigt: true }), 409, 'stick_fremd');
  assert.deepEqual(inhaltOhne(fremd).sort().map((f) => [f, fs.readFileSync(f).length]), vorher, 'the foreign tree is untouched');
  verweigert(await s.ruf('POST', `/cdj/stick/${liste.find((x) => x.mount === leer).id}/leeren`, { bestaetigt: true }), 409, 'stick_unbenannt');
  s.register.benenne('weg-6', 'Gone', 0);
  verweigert(await s.ruf('POST', '/cdj/stick/weg-6/leeren', { bestaetigt: true }), 404, 'kein_stick');
  s.zustand.quelle = 'cypher';
  s.zustand.ki = true;
  verweigert(await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/leeren`, { bestaetigt: true }), 409, 'ki_gestoppt');
  s.zustand.ki = false;
  s.musik.an = true;
  verweigert(await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/leeren`, { bestaetigt: true, erzwingen: true }), 409, 'musik_laeuft');
  assert.equal(s.naht.starts.length, 0);
  assert.equal(liesStick(unsers).tracks.length, 6);
});

// ---------------------------------------------------------------- Stop Cypher, the reading stays open

test('Stop Cypher refuses every write of the agent and no read; the owner is not bound', async () => {
  const s = szene();
  s.unsers();
  s.leer();
  s.zustand.quelle = 'cypher';
  s.zustand.ki = true;
  const liste = (await s.ruf('GET', '/cdj/sticks')).j.sticks;
  assert.equal(liste.length, 2);
  assert.equal((await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}`)).code, 200);
  assert.equal((await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}/zuordnung`)).code, 200);
  assert.equal((await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}/plan`)).code, 404);
  const schreiben = [
    [`/cdj/stick/${TEMPLATE_ID}/benennen`, { name: 'X' }],
    [`/cdj/stick/${TEMPLATE_ID}/zuordnung`, { saetze: [], listen: [], shas: [], optionen: OPTIONEN, rev: 0 }],
    ['/cdj/plan', { stick: TEMPLATE_ID }],
    [`/cdj/stick/${TEMPLATE_ID}/export`, { plan: 'a'.repeat(64) }],
    [`/cdj/stick/${TEMPLATE_ID}/leeren`, { bestaetigt: true }],
  ];
  for (const [p, body] of schreiben) verweigert(await s.ruf('POST', p, body), 409, 'ki_gestoppt');
  s.zustand.quelle = 'andreas';
  assert.equal((await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/benennen`, { name: 'Owner name' })).code, 200);
});

// ---------------------------------------------------------------- the server process reads no audio

test('the server process never touches an audio file or data derived from one: the counting source saw no such call over a whole round', async () => {
  const { s, plan } = await mitPlan();
  await s.ruf('GET', '/cdj/sticks');
  await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}`);
  await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}/zuordnung`);
  await s.ruf('GET', `/cdj/stick/${TEMPLATE_ID}/plan`);
  const r = await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/export`, { plan: plan.id, bestaetigt: true });
  await berichtNach(s, r.j.lauf);
  const l = await s.ruf('POST', `/cdj/stick/${TEMPLATE_ID}/leeren`, { bestaetigt: true });
  await berichtNach(s, l.j.lauf);
  s.keineAudioLesung();
  assert.ok(s.zaehl.aufrufe.sammlungListe >= 1, 'positive control: the counting source is in use for the light lookups');
  const probe = zaehlend(fixtur);
  probe.z.datei(fixtur.tracks[0].pfad);
  assert.equal(probe.aufrufe.datei, 1, 'positive control: a call of a counted member is seen');
});

test('every refusal of the area is JSON with the code and the English text of the reason table', async () => {
  const s = szene();
  s.leer();
  const alle = [];
  for (const [m, p, b] of [['GET', '/cdj/stick/nirgends'], ['POST', '/cdj/stick/nirgends/benennen', { name: 'a' }], ['GET', '/cdj/stick/nirgends/zuordnung'],
    ['POST', '/cdj/plan', {}], ['GET', '/cdj/stick/nirgends/plan'], ['POST', '/cdj/stick/nirgends/export', { plan: 'x' }], ['GET', '/cdj/bericht/x'],
    ['POST', '/cdj/stick/nirgends/leeren', { bestaetigt: true }]]) {
    alle.push(await s.ruf(m, p, b));
  }
  for (const r of alle) {
    assert.ok(r.code >= 400 && r.code < 500, `${r.code}`);
    assert.equal(typeof r.j.fehler, 'string');
    assert.equal(r.j.text, GRUND_TEXT[r.j.fehler]);
  }
});
