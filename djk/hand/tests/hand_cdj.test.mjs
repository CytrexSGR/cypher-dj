// The hand tools of the CDJ export (plan task 23) over stdio. Part one runs against a stub page server: every tool maps to its route with the source
// header, the body is exactly what the route reads, a bad id never leaves the hand, a refusal reaches the caller whole. Part two puts the real /cdj
// area (router, fake system seam, generated library) and the page server's own agent rules (Stop Cypher, the music rule) behind the same stdio hand
// and walks the whole journey of an agent: sticks, name, assignment, plan, export, report, content, wipe.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { HAND_KLASSEN, klasseVon } from '../../ui/http/hand_klassen.ts';
import { pruefeHand, bremsRegel } from '../../ui/http/hand_schutz.ts';
import { spielRegel } from '../../ui/http/hand_spielregel.ts';

process.env.CYPHERDJ_INSTANZ = 'g';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const HAND = path.resolve(HIER, '..', 'hand.ts');
const QUELLE = path.resolve(HIER, '..', 'hand_cdj.ts');
const NAMEN = ['cdj_sticks', 'cdj_stick_lesen', 'cdj_benennen', 'cdj_zuordnung', 'cdj_plan', 'cdj_export', 'cdj_bericht', 'cdj_leeren'];
const STICK = '0123456789abcdef0123456789abcdef';
const LAUF = '0123456789abcdef';

async function verbinde(t, port, env) {
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({
    command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${port}`], ...(env ? { env: { ...process.env, ...env } } : {}),
  }));
  t.after(async () => { await c.close(); });
  return c;
}

async function aufbau(t, antworten, env) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (x) => { b += x; }); q.on('end', async () => {
      const koerper = b ? JSON.parse(b) : null;
      gesehen.push({ methode: q.method, pfad: q.url, koerper, werkzeug: q.headers['x-djk-werkzeug'], quelle: q.headers['x-djk-quelle'] });
      const [code, j] = (await antworten(q.method, q.url, koerper)) ?? [404, { fehler: 'unbekannt' }];
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => { s.closeAllConnections(); s.close(); });
  return { c: await verbinde(t, s.address().port, env), gesehen };
}
const ruf = (c, name, args = {}) => c.callTool({ name, arguments: args });
const text = (r) => JSON.parse(r.content[0].text);

const ZUORDNUNG = { saetze: ['s1'], listen: [], shas: ['x'], optionen: { memoryAbleiten: true, rasterLos: 'auslassen', spiegeln: true }, rev: 4 };

// ---- part one: the stub page server ----------------------------------------------------------------------------------------------------------

// imported before the first test: node ends a file whose registered tests are done while a later top-level import is still under way (seen under load)
const { Router } = await import('../../ui/http/router.ts');
const { postAbgewiesen } = await import('../../ui/http/transport.ts');
const { cdjBereich } = await import('../../ui/areas/cdj/area.ts');
const { liesStick } = await import('../../cdj/read.ts');
const { baueFixtur, mitCues, LISTE } = await import('../../cdj/tests/fixtur.ts');
const { werkstatt, mountTabelle, fakeKontext, ProzessNaht, bis } = await import('../../cdj/tests/area_helpers.mjs');
const { fremdVorhanden } = await import('../../cdj/tests/fremd.mjs');

// The real area of part two is set up here, before the first test: with --test-force-exit node ends a file as soon as the tests registered so far
// have finished, so an await between two tests can lose the tests behind it.
const w = werkstatt('hand-cdj-');
const fixtur = await baueFixtur(w.neuerOrdner('fixtur'));
const quelle = mitCues(fixtur);
const STICK_ORDNER = w.neuerOrdner('stick');
const REGISTER = w.neuerOrdner('register');
const zustand = { musik: false };
const { ctx, z: kz } = fakeKontext({ quelle: 'cypher' });
const naht = new ProzessNaht(quelle);
const router = new Router();
router.melde(cdjBereich(ctx, {
  register: REGISTER, musikLaeuft: () => zustand.musik, quellen: () => quelle, systemd: naht, sticks: mountTabelle([STICK_ORDNER]),
  intervallMs: 20, planPollMs: 5, umgebung: () => ({ CYPHERDJ_INSTANZ: 'g' }),
}));
// the page server's own agent rules in front of the routes, answered like server.ts answers a refusal
const regeln = [bremsRegel(() => kz.ki), spielRegel(() => zustand.musik)];
const kopfWert = (x) => (typeof x === 'string' && x !== '' ? x : null);
const server = http.createServer((q, a) => {
  const url = new URL(q.url ?? '/', 'http://127.0.0.1');
  const anfrage = {
    methode: q.method ?? '', pfad: url.pathname, quelle: 'cypher', wer: { id: 'k', name: 'k', stufe: 'zerstoerend' },
    werkzeug: kopfWert(q.headers['x-djk-werkzeug']), aktion: kopfWert(q.headers['x-djk-aktion']), aufruf: kopfWert(q.headers['x-djk-aufruf']),
  };
  const u = pruefeHand(regeln, anfrage);
  if (!u.ok) { a.writeHead(u.code, { 'content-type': 'application/json' }); a.end(JSON.stringify({ fehler: u.fehler, text: u.text, ...u.mehr })); return; }
  const route = router.finde(q.method ?? 'GET', url.pathname);
  if (route === null) { a.writeHead(404); a.end('{}'); return; }
  if (route.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, 0)) return;
  Promise.resolve(route.handler(q, a, url)).catch((e) => { a.writeHead(500); a.end(JSON.stringify({ fehler: String(e) })); });
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
test.after(async () => {
  await naht.warte();
  await new Promise((ok) => { server.closeAllConnections(); server.close(ok); });
  w.raeume();
});

test('the eight tools are listed with closed schemas; no field can set the owner flag erzwingen', async (t) => {
  const { c } = await aufbau(t, () => [200, {}]);
  const alle = (await c.listTools()).tools;
  const cdj = alle.filter((x) => x.name.startsWith('cdj_')).map((x) => x.name).sort();
  assert.deepEqual(cdj, [...NAMEN].sort());
  for (const w of alle.filter((x) => x.name.startsWith('cdj_'))) {
    assert.equal(w.inputSchema.additionalProperties, false, `${w.name}: closed schema`);
    assert.ok(!('erzwingen' in w.inputSchema.properties), `${w.name}: no owner flag`);
    assert.ok(w.description.length > 80, `${w.name}: described`);
  }
  const e = alle.find((x) => x.name === 'cdj_export');
  assert.deepEqual(e.inputSchema.required.sort(), ['plan', 'stick']);
});

test('classes: reads are L, cdj_plan is a reading POST on one path, naming and assignment write, export and wipe are destructive', () => {
  for (const n of ['cdj_sticks', 'cdj_stick_lesen', 'cdj_bericht']) assert.deepEqual(HAND_KLASSEN[n], { stufe: 'lesen' }, n);
  assert.deepEqual(HAND_KLASSEN.cdj_plan, { stufe: 'lesen', lesendePost: ['/cdj/plan'] });
  for (const n of ['cdj_benennen', 'cdj_zuordnung']) assert.deepEqual(HAND_KLASSEN[n], { stufe: 'schreiben' }, n);
  assert.equal(klasseVon('cdj_export').stufe, 'zerstoerend');
  assert.equal(klasseVon('cdj_export').art, 'exportiert');
  assert.equal(klasseVon('cdj_leeren').stufe, 'zerstoerend');
  assert.equal(klasseVon('cdj_leeren').art, 'loescht');
  assert.match(klasseVon('cdj_export').warum, /copies music/);
  assert.match(klasseVon('cdj_leeren').warum, /removes the studio-written library/);
});

test('the reading tools call their GET routes with the tool name and the source cypher', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => {
    if (u === '/cdj/sticks') return [200, { sticks: [{ id: STICK }] }];
    if (u === `/cdj/stick/${STICK}`) return [200, { stick: { id: STICK }, inhalt: null }];
    if (u === `/cdj/bericht/${LAUF}`) return [200, { lauf: LAUF, laeuft: true }];
  });
  assert.deepEqual(text(await ruf(c, 'cdj_sticks')), { sticks: [{ id: STICK }] });
  assert.deepEqual(text(await ruf(c, 'cdj_stick_lesen', { stick: STICK })).stick, { id: STICK });
  assert.deepEqual(text(await ruf(c, 'cdj_bericht', { lauf: LAUF })), { lauf: LAUF, laeuft: true });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.werkzeug, g.quelle]), [
    ['GET', '/cdj/sticks', 'cdj_sticks', 'cypher'],
    ['GET', `/cdj/stick/${STICK}`, 'cdj_stick_lesen', 'cypher'],
    ['GET', `/cdj/bericht/${LAUF}`, 'cdj_bericht', 'cypher'],
  ]);
});

test('cdj_benennen posts name and, when given, the revision', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, { stick: { id: STICK }, vorher: 'm-aaaaaaaaaaaa' }]);
  assert.ok(!(await ruf(c, 'cdj_benennen', { stick: 'm-aaaaaaaaaaaa', name: 'Club stick' })).isError);
  assert.ok(!(await ruf(c, 'cdj_benennen', { stick: STICK, name: 'Renamed', rev: 3 })).isError);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper]), [
    ['POST', '/cdj/stick/m-aaaaaaaaaaaa/benennen', { name: 'Club stick' }],
    ['POST', `/cdj/stick/${STICK}/benennen`, { name: 'Renamed', rev: 3 }],
  ]);
});

test('cdj_zuordnung without a change only reads; with changes it reads, merges and posts the whole assignment with that revision', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => (m === 'GET' ? [200, { zuordnung: ZUORDNUNG, angebot: { sammlungen: [] }, tracks: [] }]
    : [200, { zuordnung: { ...ZUORDNUNG, rev: 5 } }]));
  const gelesen = await ruf(c, 'cdj_zuordnung', { stick: STICK });
  assert.equal(text(gelesen).zuordnung.rev, 4);
  assert.deepEqual(gesehen.map((g) => g.methode), ['GET']);
  gesehen.length = 0;
  const r = await ruf(c, 'cdj_zuordnung', {
    stick: STICK, hinzu: { listen: ['L', 'x'], shas: ['y', 'x'] }, weg: { saetze: ['s1'] }, optionen: { spiegeln: false },
  });
  assert.ok(!r.isError, r.content[0].text);
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad]), [['GET', `/cdj/stick/${STICK}/zuordnung`], ['POST', `/cdj/stick/${STICK}/zuordnung`]]);
  assert.deepEqual(gesehen[1].koerper, {
    saetze: [], listen: ['L', 'x'], shas: ['x', 'y'], optionen: { memoryAbleiten: true, rasterLos: 'auslassen', spiegeln: false }, rev: 4,
  });
  assert.equal(gesehen[1].werkzeug, 'cdj_zuordnung');
  assert.equal(text(r).zuordnung.rev, 5);
});

test('cdj_zuordnung: a given rev is posted as given (a stale one is the route\'s refusal); a failed read posts nothing', async (t) => {
  let stand = 'ok';
  const { c, gesehen } = await aufbau(t, (m) => {
    if (m === 'GET') return stand === 'ok' ? [200, { zuordnung: ZUORDNUNG }] : [409, { fehler: 'stick_unbenannt', text: 'name the stick first' }];
    return [409, { fehler: 'zuordnung_veraltet', text: 'the assignment changed' }];
  });
  const alt = await ruf(c, 'cdj_zuordnung', { stick: STICK, hinzu: { shas: ['y'] }, rev: 2 });
  assert.equal(alt.isError, true);
  assert.equal(text(alt).fehler, 'zuordnung_veraltet');
  assert.equal(gesehen.at(-1).koerper.rev, 2);
  stand = 'unbenannt';
  gesehen.length = 0;
  const nicht = await ruf(c, 'cdj_zuordnung', { stick: STICK, hinzu: { shas: ['y'] } });
  assert.equal(text(nicht).fehler, 'stick_unbenannt');
  assert.deepEqual(gesehen.map((g) => g.methode), ['GET']);
});

test('cdj_zuordnung refuses a malformed change before any request', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, { zuordnung: ZUORDNUNG }]);
  for (const args of [
    { stick: STICK, hinzu: { shas: 'x' } },
    { stick: STICK, hinzu: { shas: [1] } },
    { stick: STICK, hinzu: { vermutung: ['x'] } },
    { stick: STICK, weg: 'all' },
    { stick: STICK, optionen: { rasterLos: 'egal' } },
    { stick: STICK, optionen: { spiegeln: 'ja' } },
    { stick: STICK, optionen: { memoryAbleiten: 1 } },
    { stick: STICK, rev: -1, hinzu: { shas: ['y'] } },
    { stick: STICK, rev: 1.5, hinzu: { shas: ['y'] } },
  ]) {
    const r = await ruf(c, 'cdj_zuordnung', args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.equal(text(r).fehler, 'argument_ungueltig', JSON.stringify(args));
  }
  assert.equal(gesehen.length, 0);
});

test('cdj_plan posts the stick to the one fixed path; cdj_export posts plan and the confirmation; cdj_leeren posts only a true confirmation', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u) => {
    if (u === '/cdj/plan') return [200, { plan: { id: 'p1' } }];
    return [202, { lauf: LAUF, unit: 'u', stick: STICK, plan: 'p1' }];
  });
  assert.equal(text(await ruf(c, 'cdj_plan', { stick: STICK })).plan.id, 'p1');
  assert.equal(text(await ruf(c, 'cdj_export', { stick: STICK, plan: 'p1' })).lauf, LAUF);
  await ruf(c, 'cdj_export', { stick: STICK, plan: 'p1', bestaetigt: true });
  await ruf(c, 'cdj_leeren', { stick: STICK, bestaetigt: true });
  await ruf(c, 'cdj_leeren', { stick: STICK });
  await ruf(c, 'cdj_leeren', { stick: STICK, bestaetigt: false });
  assert.deepEqual(gesehen.map((g) => [g.methode, g.pfad, g.koerper, g.werkzeug]), [
    ['POST', '/cdj/plan', { stick: STICK }, 'cdj_plan'],
    ['POST', `/cdj/stick/${STICK}/export`, { plan: 'p1' }, 'cdj_export'],
    ['POST', `/cdj/stick/${STICK}/export`, { plan: 'p1', bestaetigt: true }, 'cdj_export'],
    ['POST', `/cdj/stick/${STICK}/leeren`, { bestaetigt: true }, 'cdj_leeren'],
    ['POST', `/cdj/stick/${STICK}/leeren`, {}, 'cdj_leeren'],
    ['POST', `/cdj/stick/${STICK}/leeren`, {}, 'cdj_leeren'],
  ]);
});

test('a refusal reaches the caller whole: reason, text, and the count and names of the tracks a confirmation is asked for', async (t) => {
  const refusal = { fehler: 'bestaetigung_fehlt', text: 'confirm the removal', anzahl: 2,
    namen: [{ titel: 'A', kuenstler: 'B' }, { titel: 'C', kuenstler: null }] };
  const { c } = await aufbau(t, () => [409, refusal]);
  const r = await ruf(c, 'cdj_export', { stick: STICK, plan: 'p1' });
  assert.equal(r.isError, true);
  assert.deepEqual(text(r), refusal);
  const l = await ruf(c, 'cdj_leeren', { stick: STICK });
  assert.deepEqual(text(l), refusal);
});

test('an id that could change the path is refused in the hand, no request goes out', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, {}]);
  const falsch = ['', '../x', 'a/b', 'a.b', 'a b', 'a?b', 'x'.repeat(65)];
  for (const stick of falsch) {
    for (const [name, args] of [['cdj_stick_lesen', { stick }], ['cdj_plan', { stick }], ['cdj_export', { stick, plan: 'p' }], ['cdj_leeren', { stick }],
      ['cdj_benennen', { stick, name: 'n' }], ['cdj_zuordnung', { stick }]]) {
      const r = await ruf(c, name, args);
      assert.equal(r.isError, true, `${name} ${JSON.stringify(stick)}`);
      assert.equal(text(r).fehler, 'argument_ungueltig', `${name} ${JSON.stringify(stick)}`);
    }
  }
  for (const lauf of ['', '../x', 'a/b', 'a.json']) assert.equal(text(await ruf(c, 'cdj_bericht', { lauf })).fehler, 'argument_ungueltig', lauf);
  assert.equal(gesehen.length, 0);
});

test('a missing or wrong-typed argument is argument_ungueltig, a field the schema does not know is refused with the nearest name', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, {}]);
  assert.equal(text(await ruf(c, 'cdj_benennen', { stick: STICK })).fehler, 'argument_ungueltig');
  assert.equal(text(await ruf(c, 'cdj_benennen', { stick: STICK, name: '' })).fehler, 'argument_ungueltig');
  assert.equal(text(await ruf(c, 'cdj_benennen', { stick: STICK, name: 'n', rev: 'x' })).fehler, 'argument_ungueltig');
  assert.equal(text(await ruf(c, 'cdj_export', { stick: STICK, plan: 7 })).fehler, 'argument_ungueltig');
  assert.equal(text(await ruf(c, 'cdj_export', { stick: STICK, plan: 'p', bestaetigt: 'yes' })).fehler, 'argument_ungueltig');
  assert.equal(text(await ruf(c, 'cdj_leeren', { stick: STICK, bestaetigt: 'yes' })).fehler, 'argument_ungueltig');
  const fremd = await ruf(c, 'cdj_export', { stick: STICK, plan: 'p', erzwingen: true });
  assert.equal(fremd.isError, true);
  assert.equal(text(fremd).fehler, 'argument_ungueltig');
  assert.match(text(fremd).text, /erzwingen/);
  assert.equal(gesehen.length, 0);
});

test('cdj_plan waits at most its tool limit and then answers hand_frist; the limit is above the 30 minute cap of the plan unit', async (t) => {
  const { c } = await aufbau(t, () => new Promise(() => { /* never answers */ }), { DJK_HAND_FRIST_CDJ_PLAN_MS: '400' });
  const von = Date.now();
  const r = await ruf(c, 'cdj_plan', { stick: STICK });
  assert.ok(Date.now() - von < 10_000, 'the call came back at its limit');
  assert.equal(r.isError, true);
  assert.equal(text(r).fehler, 'hand_frist');
  assert.match(text(r).text, /export_laeuft|still/);
  const quelle = fs.readFileSync(QUELLE, 'utf8');
  const ms = Number(/FRIST_PLAN_MS = ([0-9_]+)/.exec(quelle)?.[1].replaceAll('_', ''));
  assert.ok(ms > 1830 * 1000, 'above the 1830 s the route waits for the plan unit');
});

test('the tool texts name the refusals and carry no host, address or home path', async (t) => {
  const { c } = await aufbau(t, () => [200, {}]);
  const alle = (await c.listTools()).tools.filter((x) => x.name.startsWith('cdj_'));
  const d = Object.fromEntries(alle.map((x) => [x.name, x.description]));
  for (const g of ['musik_laeuft', 'plan_fehlt', 'plan_veraltet', 'ki_gestoppt', 'bestaetigung_fehlt']) {
    assert.ok(d.cdj_export.includes(g), `cdj_export names ${g}`);
  }
  assert.match(d.cdj_plan, /musik_laeuft/);
  assert.match(d.cdj_leeren, /bestaetigung_fehlt/);
  assert.match(d.cdj_leeren, /rekordbox/);
  assert.match(d.cdj_zuordnung, /zuordnung_veraltet/);
  const rohr = alle.map((x) => `${x.description}\n${JSON.stringify(x.inputSchema)}`).join('\n') + fs.readFileSync(QUELLE, 'utf8');
  assert.doesNotMatch(rohr, /\/home\/|\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
  assert.ok(!/—/.test(rohr), 'no em dash');
});

// ---- part two: the real area behind the same hand --------------------------------------------------------------------------------------------

let nameNr = 0;
/** The id of the one stick, named first when it is not (the wipe of the journey may leave it unnamed). */
async function benannterStick(c) {
  const s = text(await ruf(c, 'cdj_sticks')).sticks[0];
  if (s.zustand !== 'unbenannt') return s.id;
  return text(await ruf(c, 'cdj_benennen', { stick: s.id, name: `Helper stick ${++nameNr}` })).stick.id;
}

test('agent journey over the hand: sticks, name, assign, plan, export, report, content, then the wipe with its confirmation', async (t) => {
  const c = await verbinde(t, server.address().port);
  const sticks = text(await ruf(c, 'cdj_sticks')).sticks;
  assert.equal(sticks.length, 1);
  assert.equal(sticks[0].zustand, 'unbenannt');

  const benannt = text(await ruf(c, 'cdj_benennen', { stick: sticks[0].id, name: 'Agent stick' }));
  const id = benannt.stick.id;
  assert.match(id, /^[0-9a-f]{32}$/);

  const z0 = text(await ruf(c, 'cdj_zuordnung', { stick: id }));
  assert.deepEqual([z0.zuordnung.listen, z0.zuordnung.rev], [[], 0]);
  const z1 = await ruf(c, 'cdj_zuordnung', { stick: id, hinzu: { listen: [LISTE] } });
  assert.ok(!z1.isError, z1.content[0].text);
  assert.deepEqual(text(z1).zuordnung.listen, [LISTE]);
  assert.equal(text(z1).zuordnung.rev, 1);

  // export without a plan id of this stick's stored plan: the route says plan_fehlt (nothing was planned yet)
  const ohne = await ruf(c, 'cdj_export', { stick: id, plan: 'nicht-geplant' });
  assert.equal(ohne.isError, true);
  assert.equal(text(ohne).fehler, 'plan_fehlt');

  const plan = text(await ruf(c, 'cdj_plan', { stick: id })).plan;
  assert.equal(plan.neu.length, 6);
  const falsch = await ruf(c, 'cdj_export', { stick: id, plan: 'anderer-plan' });
  assert.equal(text(falsch).fehler, 'plan_veraltet');

  const e = text(await ruf(c, 'cdj_export', { stick: id, plan: plan.id }));
  assert.match(e.lauf, /^[0-9a-f]{16}$/);
  const bericht = await bis(async () => { const b = text(await ruf(c, 'cdj_bericht', { lauf: e.lauf })); return b.laeuft ? null : b; }, 60000, 25);
  assert.equal(bericht.ende, 'fertig', JSON.stringify(bericht));

  const inhalt = text(await ruf(c, 'cdj_stick_lesen', { stick: id })).inhalt;
  assert.equal(inhalt.tracks.length, 6);
  assert.equal(liesStick(STICK_ORDNER).tracks.length, 6, 'the database in the target folder agrees');
  const pioneer = path.join(STICK_ORDNER, 'PIONEER');
  const fremd = fremdVorhanden();
  if (fremd.rekordcrate && fremd.kaitai) {
    const p = spawnSync('bash', [path.join(HIER, '..', '..', 'cdj', 'werkzeuge', 'fremd_pruefen.sh'), pioneer], { encoding: 'utf8' });
    assert.equal(p.status, 0, p.stdout + p.stderr);
    assert.match(p.stdout, /0 failures/);
  }

  // the wipe: without the confirmation the names come back, with it a run starts and the stick holds no track afterwards
  const leer = await ruf(c, 'cdj_leeren', { stick: id });
  assert.equal(leer.isError, true);
  assert.equal(text(leer).fehler, 'bestaetigung_fehlt');
  assert.equal(text(leer).anzahl, 6);
  const l = text(await ruf(c, 'cdj_leeren', { stick: id, bestaetigt: true }));
  const lb = await bis(async () => { const b = text(await ruf(c, 'cdj_bericht', { lauf: l.lauf })); return b.laeuft ? null : b; }, 60000, 25);
  assert.equal(lb.ende, 'fertig', JSON.stringify(lb));
  assert.equal(liesStick(STICK_ORDNER).tracks.length, 0);
});

test('music plays: cdj_export and cdj_leeren are refused by the music rule of the page server, cdj_plan by the route; reads and naming are not', async (t) => {
  const c = await verbinde(t, server.address().port);
  const id = await benannterStick(c);
  zustand.musik = true;
  t.after(() => { zustand.musik = false; });
  const e = await ruf(c, 'cdj_export', { stick: id, plan: 'p' });
  assert.equal(e.isError, true);
  assert.equal(text(e).fehler, 'musik_laeuft');
  assert.equal(text(e).art, 'exportiert');
  const l = await ruf(c, 'cdj_leeren', { stick: id, bestaetigt: true });
  assert.equal(text(l).fehler, 'musik_laeuft');
  assert.equal(text(l).art, 'loescht');
  const p = await ruf(c, 'cdj_plan', { stick: id });
  assert.equal(p.isError, true);
  assert.equal(text(p).fehler, 'musik_laeuft');
  assert.ok(!(await ruf(c, 'cdj_sticks')).isError);
  assert.ok(!(await ruf(c, 'cdj_stick_lesen', { stick: id })).isError);
  assert.ok(!(await ruf(c, 'cdj_zuordnung', { stick: id })).isError);
});

test('Stop Cypher: the writes and the plan are refused with ki_gestoppt, reads still answer', async (t) => {
  const c = await verbinde(t, server.address().port);
  const id = await benannterStick(c);
  kz.ki = true;
  t.after(() => { kz.ki = false; });
  for (const [name, args] of [['cdj_export', { stick: id, plan: 'p' }], ['cdj_leeren', { stick: id, bestaetigt: true }], ['cdj_plan', { stick: id }],
    ['cdj_benennen', { stick: id, name: 'Other' }], ['cdj_zuordnung', { stick: id, hinzu: { shas: ['y'] } }]]) {
    const r = await ruf(c, name, args);
    assert.equal(r.isError, true, name);
    assert.equal(text(r).fehler, 'ki_gestoppt', name);
  }
  assert.ok(!(await ruf(c, 'cdj_sticks')).isError);
  assert.equal(text(await ruf(c, 'cdj_bericht', { lauf: '0000000000000000' })).fehler, 'bericht_fehlt');
});
