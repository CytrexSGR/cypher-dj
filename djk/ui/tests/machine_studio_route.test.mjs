// Plan S6.5 / D2: the machine routes in a workbench module (place 1 = the module's machine). Same doubles as machine_route.test.mjs.
import { pultPlaceNumbers, pultFencedLoopTracks } from '../../contract/pult.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { liveAufbau } from './support/live_module.mjs';
import { livePlayer } from './support/project.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { fuehreListeAus } from '../project/commands.ts';

const Z = (extra = {}) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }], ...extra });

async function aufbau(t, gate = true) {
  maschinenGraphen(t);
  const z = await liveAufbau(t);
  const kern = { gesendet: [], id: 1000 };
  const ctx = { ...z.ctx,
    sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung() { return { status: 1, grund: '' }; },
    kiGestoppt: () => false, quelle: () => 'andreas' };
  ctx.verteile = () => {};
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => gate, kanalOffen: () => gate });
  for (const n of ['neu', 'leeren', 'zelle', 'start', 'stopp', 'fuelle', 'live', 'insStudio']) {
    const orig = bereich[n].bind(bereich);
    bereich[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  bereich.ereignis('/uhr', { beat: 0, bpm: 120 });
  return { ...z, bereich, kern, ctx, gesendet: (a) => kern.gesendet.filter((g) => g.adresse === a) };
}
// close the live container, open a module (a live container and a module are never open together)
async function modulOffen(z) {
  const a = await z.s.neu('Studio', 'andreas', false, { werkbank: true });
  assert.equal(a.code, 200, JSON.stringify(a.j));
}

test('a module: neu at place 1 ignores the deck and channel gates; stand answers the module form with modul: true', async (t) => {
  const z = await aufbau(t);
  await modulOffen(z);
  assert.deepEqual(z.bereich.stand().j, { ...Object.fromEntries(pultPlaceNumbers.map((n) => [n, null])), modul: true });
  const a = await z.bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const e = z.bereich.stand().j;
  assert.equal(e.modul, true);
  assert.equal(e[1].typ, 'rb338');
  assert.equal(e[1].spuren.length, 2, 'an RB-338 module has two units');
  assert.equal(e[2], null);
});

test('a module: start pattern 1 sends one zelle_start to the core double; platz 2 is maschine_fehlt', async (t) => {
  const z = await aufbau(t);
  await modulOffen(z);
  await z.bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas');
  const sid = z.bereich.stand().j[1].spuren[0].spur_id;
  assert.equal((await z.bereich.zelle({ platz: 1, spur: 1, slot: 1, zelle: Z() }, 'andreas')).code, 200);
  const a = await z.bereich.start({ platz: 1, muster: 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const s = z.gesendet('/k/arr/zelle_start');
  assert.equal(s.length, 1);
  assert.deepEqual([s[0].felder.spur, s[0].felder.zelle], [sid, 1]);
  const b = await z.bereich.start({ platz: 2, muster: 1 }, 'andreas');
  assert.equal([b.code, b.j.fehler].join(), '409,maschine_fehlt');
  assert.equal((await z.bereich.zelle({ platz: 2, spur: 1, slot: 1, zelle: Z() }, 'andreas')).j.fehler, 'maschine_fehlt');
});

test('a plain production project (no live container, no module) is kein_liveprojekt', async (t) => {
  const z = await aufbau(t);
  assert.equal((await z.s.neu('Flat', 'andreas')).code, 200);
  const a = await z.bereich.start({ platz: 1, muster: 1 }, 'andreas');
  assert.equal([a.code, a.j.fehler].join(), '409,kein_liveprojekt');
  const b = await z.bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas');
  assert.equal(b.j.fehler, 'kein_liveprojekt');
});

test('boxen lists modules with a machine', async (t) => {
  const z = await aufbau(t);
  z.zugang.legeModul('Empty module');
  const { slug, projekt: leer } = z.zugang.legeModul('Acid box');
  z.zugang.speichereProjekt(slug, fuehreListeAus(leer, [{ befehl: 'maschine_neu', platz: 1, typ: 'rb338' }]).projekt);
  const a = z.bereich.boxen();
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.boxen.length, 1);
  assert.deepEqual({ ...a.j.boxen[0], geaendert: typeof a.j.boxen[0].geaendert }, { slug, name: 'Acid box', typ: 'rb338', einheiten: 2, geaendert: 'string' });
  assert.ok(z.bereich.routen().some((r) => r.methode === 'GET' && r.pfad === '/maschine/boxen' && r.schutz === 'offen'));
});

test('a module: neu with ersetzen swaps the machine of place 1 in ONE undo step; without it a second machine is platz_belegt', async (t) => {
  const z = await aufbau(t);
  // takt16 builds its 16 tracks on the graph takt-stimme
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fm-bass.json', import.meta.url), path.join(process.env.CYPHERDJ_BK_ORDNER, 'takt-stimme.json'));
  await modulOffen(z);
  assert.equal((await z.bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas')).code, 200);
  assert.equal((await z.bereich.zelle({ platz: 1, spur: 1, slot: 1, zelle: Z() }, 'andreas')).code, 200);
  const maschinen = () => z.projekt().gruppen.filter((x) => x.maschine);
  const alt = maschinen()[0].id;
  const b = await z.bereich.neu({ platz: 1, typ: 'takt16' }, 'andreas');
  assert.equal([b.code, b.j.fehler].join(), '409,platz_belegt');
  const vor = (await z.s.verlaufListe()).j.length;
  const a = await z.bereich.neu({ platz: 1, typ: 'takt16', ersetzen: true }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(maschinen().map((g) => g.maschine.typ), ['takt16']);
  assert.ok(!z.projekt().gruppen.some((g) => g.id === alt), 'the old machine is gone');
  assert.equal(z.bereich.stand().j[1].typ, 'takt16');
  assert.equal((await z.s.verlaufListe()).j.length, vor + 1, 'one undo step for the whole swap');
  const u = await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas');
  assert.equal(u.code, 200, JSON.stringify(u.j));
  assert.deepEqual(maschinen().map((g) => [g.id, g.maschine.typ]), [[alt, 'rb338']], 'one undo brings the old machine back');
  assert.ok(z.projekt().spuren.some((s) => s.mzellen?.[0]), 'with its pattern');
  // an empty module: ersetzen changes nothing
  await modulOffen(z);
  const c = await z.bereich.neu({ platz: 1, typ: 'rb338', ersetzen: true }, 'andreas');
  assert.equal(c.code, 200, JSON.stringify(c.j));
});

test('modulLauf: null while nothing runs or outside a module; the running pattern from the mirror; a chain with its position', async (t) => {
  const z = await aufbau(t);
  assert.equal(z.bereich.modulLauf(), null, 'a live container is no module');
  await modulOffen(z);
  assert.equal(z.bereich.modulLauf(), null, 'no machine');
  await z.bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas');
  const sid = z.bereich.stand().j[1].spuren[0].spur_id;
  for (const slot of [1, 2]) assert.equal((await z.bereich.zelle({ platz: 1, spur: 1, slot, zelle: Z() }, 'andreas')).code, 200);
  assert.equal(z.bereich.modulLauf(), null, 'a machine that does not run');
  const spiegel = (zelle) => z.bereich.ereignis('/zustand/zelle', { spur: sid, zelle, ab_beat: 0, wartend: -1, wartend_ab: 0, verwaist: 0 });
  spiegel(2);
  assert.deepEqual(z.bereich.modulLauf(), { muster: 2 });
  spiegel(0);
  assert.equal(z.bereich.modulLauf(), null, 'stopped');
  const a = await z.bereich.start({ platz: 1, kette: [1, 1, 2] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  spiegel(1);
  assert.deepEqual(z.bereich.modulLauf(), { kette: [1, 1, 2], pos: 0 });
});

// wave 23 C3: the text routes find the machine of a workbench module like the other machine routes; a place without a machine is 409, never 500
test('a module: POST and GET /maschine/text read and write the machine of place 1; a place without a machine is 409 maschine_fehlt on both', async (t) => {
  const z = await aufbau(t);
  await modulOffen(z);
  const n = await z.bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas');
  assert.equal(n.code, 200, JSON.stringify(n.j));
  const text = async (d) => { try { return await z.bereich.text(d, 'andreas'); } catch (e) { return alsAntwort(e, z.ctx); } };
  const lesen = (platz, muster) => { try { return z.bereich.textLesen(new URL(`http://x/maschine/text?platz=${platz}&muster=${muster}`)); } catch (e) { return alsAntwort(e, z.ctx); } };
  const w = await text({ platz: 1, text: 'muster 2  1bar\nspur 1\nnoten bass  1/16  c1 . d1 .\n' });
  assert.equal(w.code, 200, JSON.stringify(w.j));
  const r = lesen(1, 2);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.match(r.j.text, /^muster 2 /);
  assert.match(r.j.text, /^spur 1/m);
  assert.equal(z.projekt().spuren.some((s) => s.mzellen?.[1]), true, 'the cell is in the module');
  for (const platz of [2, 4]) {
    const a = await text({ platz, text: 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1 . d1 .\n' });
    assert.equal([a.code, a.j.fehler].join(), '409,maschine_fehlt', `POST place ${platz}`);
    const b = lesen(platz, 1);
    assert.equal([b.code, b.j.fehler].join(), '409,maschine_fehlt', `GET place ${platz}`);
  }
});

test('the text functions answer maschine_fehlt (not a plain Error) for a module or a container without a machine', async () => {
  const { neuesProjekt } = await import('../project/model.ts');
  const { schreibeMusterText, maschinenTextBefehle } = await import('../project/machine_text.ts');
  const { BefehlFehler } = await import('../project/commands.ts');
  const m = neuesProjekt('mod'); m.werkbank = { schema: 1 };
  assert.throws(() => schreibeMusterText(m, 1, 1), (e) => e instanceof BefehlFehler && e.grund === 'maschine_fehlt');
  assert.equal(maschinenTextBefehle(m, 1, 'muster 1  1bar\n').grund, 'maschine_fehlt');
  const l = livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }], 'live');
  assert.throws(() => schreibeMusterText(l, 2, 1), (e) => e instanceof BefehlFehler && e.grund === 'maschine_fehlt');
});

// T29b: the live knob values are kept per open project: the live container and a workbench module both name their tracks s1, s2, ...
const werteVon = (z, platz, spur) => z.bereich.stand().j[platz].spuren[spur - 1].werte;
const live = async (z, spur, wert) => assert.equal((await z.bereich.live({ platz: 1, spur, param: 'cutoff', wert }, 'andreas')).code, 200);

test('same track ids in the live container and a module keep separate knob values (both ways), and SAVE BOX writes those of the live machine', async (t) => {
  const z = await aufbau(t, false);
  assert.equal((await z.bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas')).code, 200);
  const maschinenIds = () => { const p = z.projekt(), g = p.gruppen.find((x) => x.maschine); return p.spuren.filter((s) => s.ausgang?.id === g.id).map((s) => s.id); };
  const idsLive = maschinenIds();
  await live(z, 2, 0.8);
  await modulOffen(z);
  // the live container holds the tracks of the loop player in front of the machine: the module gets as many, so the track ids collide again
  const p0 = z.projekt();
  await z.s.aendern({ rev: p0.rev, label: 'pad', befehle: Array.from({ length: pultFencedLoopTracks }, (_, i) => ({ befehl: 'spur_neu', art: 'audio', name: `P${i}` })) }, 'andreas');
  assert.equal((await z.bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas')).code, 200);
  assert.deepEqual(maschinenIds(), idsLive, 'precondition: both machines name their tracks alike');
  assert.notEqual(werteVon(z, 1, 2).cutoff, 0.8, 'the module does not show the knob of the machine at the DJ place');
  await live(z, 2, 0.3);
  assert.equal(werteVon(z, 1, 2).cutoff, 0.3);
  assert.equal((await z.s.liveOeffnen('andreas')).code, 200);
  assert.equal(werteVon(z, 1, 2).cutoff, 0.8, 'the live machine still shows its own knob, not the one of the module');
  const a = await z.bereich.insStudio({ platz: 1, name: 'Box' }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const modul = z.zugang.liesProjekt(a.j.slug);
  const g = modul.gruppen.find((x) => x.maschine);
  assert.equal(modul.spuren.filter((s) => s.ausgang?.id === g.id)[1].geraet.parameter.cutoff, 0.8, 'SAVE BOX takes the value of the live machine');
  assert.equal(z.zugang.liveWerte({ ...z.projekt().spuren.find((s) => s.id === idsLive[1]) }).cutoff, 0.8, 'the arrangement source reads the live scope');
});
