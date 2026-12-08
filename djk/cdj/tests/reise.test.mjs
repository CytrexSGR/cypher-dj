// The journey of the /cdj area on a test instance (plan task 22): over real HTTP on a loopback port, an unnamed folder that stands for a stick is listed,
// named, assigned, planned, exported and read back; then one cue of one track changes in the library, the plan names exactly that track as changed,
// and the second export brings the stick up to date. The registry lives in the shared-memory folder of instance g (CDJ), the stick is a temporary folder,
// the plan and the run happen in this process behind the seam to systemd, the library is the generated fixture. No real unit, no mount, no audio from
// a real library.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';

process.env.CYPHERDJ_INSTANZ = 'g';
delete process.env.CYPHERDJ_CDJ;

const { Router } = await import('../../ui/http/router.ts');
const { postAbgewiesen } = await import('../../ui/http/transport.ts');
const { cdjBereich } = await import('../../ui/areas/cdj/area.ts');
const { registerOrdner } = await import('../assignment.ts');
const { liesStick } = await import('../read.ts');
const { baueFixtur, mitCues, LISTE } = await import('./fixtur.ts');
const { werkstatt, mountTabelle, fakeKontext, ProzessNaht, bis } = await import('./area_helpers.mjs');

const w = werkstatt('cdj-reise-');
const REGISTER = registerOrdner();
assert.equal(REGISTER, '/dev/shm/cypherdj-g/cdj', 'the journey uses the registry of the test instance, never the real one');
fs.rmSync(REGISTER, { recursive: true, force: true });

const fixtur = await baueFixtur(w.neuerOrdner('fixtur'));
const mitCue = mitCues(fixtur);
let extraCue = false;
// the library as the area's source sees it, with a cue list of the first track that the test changes in between
const quelle = {
  ...mitCue,
  cueDatei: (rel) => {
    const r = mitCue.cueDatei(rel);
    return r && extraCue ? { ...r, cues: [...r.cues, { slot: 3, s: 3, name: 'Added', farbe: '#00ff00' }] } : r;
  },
};
const STICK_ORDNER = w.neuerOrdner('stick');
const { ctx } = fakeKontext();
const naht = new ProzessNaht(quelle);
const bereich = cdjBereich(ctx, {
  register: REGISTER, musikLaeuft: () => false, quellen: () => quelle, systemd: naht, sticks: mountTabelle([STICK_ORDNER]),
  intervallMs: 20, planPollMs: 5, umgebung: () => ({ CYPHERDJ_INSTANZ: 'g' }),
});
const router = new Router();
router.melde(bereich);
const server = http.createServer((q, a) => {
  const route = router.finde(q.method ?? 'GET', (q.url ?? '/').split('?')[0]);
  if (route === null) { a.writeHead(404); a.end('{}'); return; }
  if (route.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, 0)) return;
  Promise.resolve(route.handler(q, a, new URL(q.url ?? '/', 'http://127.0.0.1')))
    .catch((e) => { a.writeHead(500); a.end(JSON.stringify({ fehler: String(e) })); });
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const BASIS = `http://127.0.0.1:${server.address().port}`;
test.after(async () => {
  await naht.warte();
  await new Promise((ok) => server.close(ok));
  fs.rmSync(REGISTER, { recursive: true, force: true });
  w.raeume();
});

async function ruf(methode, pfad, body) {
  const r = await fetch(BASIS + pfad, {
    method: methode, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { code: r.status, j: await r.json() };
}
const berichtNach = async (lauf) => (await bis(async () => { const r = await ruf('GET', `/cdj/bericht/${lauf}`); return r.j.laeuft ? null : r; }, 60000, 25)).j;
const ERSTER = fixtur.tracks[0];
const ersterAufDemStick = () => liesStick(STICK_ORDNER).tracks.find((t) => t.titel === ERSTER.titel);

test('journey: name, assign, plan, export, read back; one changed cue shows as exactly one changed track and the second export updates it', async () => {
  const sticks = await ruf('GET', '/cdj/sticks');
  assert.equal(sticks.code, 200, JSON.stringify(sticks.j));
  assert.equal(sticks.j.sticks.length, 1);
  assert.equal(sticks.j.sticks[0].zustand, 'unbenannt');
  const handle = sticks.j.sticks[0].id;

  const benannt = await ruf('POST', `/cdj/stick/${handle}/benennen`, { name: 'Journey stick' });
  assert.equal(benannt.code, 200, JSON.stringify(benannt.j));
  const id = benannt.j.stick.id;
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.equal((await ruf('GET', '/cdj/sticks')).j.sticks[0].zustand, 'da');

  const z0 = await ruf('GET', `/cdj/stick/${id}/zuordnung`);
  assert.equal(z0.code, 200, JSON.stringify(z0.j));
  const optionen = { memoryAbleiten: true, rasterLos: 'auslassen', spiegeln: true };
  const z1 = await ruf('POST', `/cdj/stick/${id}/zuordnung`, { saetze: [], listen: [LISTE], shas: [], optionen, rev: z0.j.zuordnung.rev });
  assert.equal(z1.code, 200, JSON.stringify(z1.j));

  const p1 = await ruf('POST', '/cdj/plan', { stick: id });
  assert.equal(p1.code, 200, JSON.stringify(p1.j));
  assert.equal(p1.j.plan.neu.length, 6, 'the whole list is new on an empty stick');
  assert.equal(p1.j.plan.entfernt.length, 0);

  const e1 = await ruf('POST', `/cdj/stick/${id}/export`, { plan: p1.j.plan.id });
  assert.equal(e1.code, 202, JSON.stringify(e1.j));
  const b1 = await berichtNach(e1.j.lauf);
  assert.equal(b1.ende, 'fertig', JSON.stringify(b1));

  const gelesen = (await ruf('GET', `/cdj/stick/${id}`)).j.inhalt;
  assert.equal(gelesen.tracks.length, 6, 'the stick holds the six tracks of the list');
  assert.equal(liesStick(STICK_ORDNER).tracks.length, 6, 'the database on the folder agrees');
  const vorher = ersterAufDemStick().cues;
  assert.ok(vorher > 0, 'the first track carries cues');

  extraCue = true;
  const p2 = await ruf('POST', '/cdj/plan', { stick: id });
  assert.equal(p2.code, 200, JSON.stringify(p2.j));
  assert.equal(p2.j.plan.geaendert.length, 1, 'exactly the track with the new cue is changed');
  assert.deepEqual([p2.j.plan.neu.length, p2.j.plan.entfernt.length, p2.j.plan.gleich], [0, 0, 5]);
  assert.ok(p2.j.plan.geaendert[0].warum.includes('cues'), JSON.stringify(p2.j.plan.geaendert[0].warum));

  const e2 = await ruf('POST', `/cdj/stick/${id}/export`, { plan: p2.j.plan.id });
  assert.equal(e2.code, 202, JSON.stringify(e2.j));
  const b2 = await berichtNach(e2.j.lauf);
  assert.equal(b2.ende, 'fertig', JSON.stringify(b2));
  assert.notEqual(e2.j.lauf, e1.j.lauf);
  assert.equal(liesStick(STICK_ORDNER).tracks.length, 6);
  assert.ok(ersterAufDemStick().cues > vorher, 'the added cue is on the stick');

  const p3 = await ruf('POST', '/cdj/plan', { stick: id });
  assert.deepEqual([p3.j.plan.neu.length, p3.j.plan.geaendert.length, p3.j.plan.entfernt.length, p3.j.plan.gleich], [0, 0, 0, 6], 'the stick is up to date');
});
