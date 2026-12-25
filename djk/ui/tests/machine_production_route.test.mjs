// Groove machines S6.7: the routes to deck, to studio, the sources and machine to arrangement. The core side is a double (as machine_route.test.mjs); the
// live container and the project store are the real proj session of support/live_module.mjs, so module files are real files of the stand-in store.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { maschinenQuellen, maschineArrangementSchreiben } from '../areas/proj/machine_arrangement.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { pruefeFehler } from '../project/model.ts';
import { kanalStand } from '../project/machine_channel.ts';
import { pultPlaces } from '../../contract/pult.ts';

const note = (beat, ton, extra = {}) => ({ beat, laenge: 0.5, ton, vel: 100, ...extra });
const Z = (noten, extra = {}) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten, ...extra });
const vier = (ton = 36) => [0, 1, 2, 3].map((b) => note(b, ton));

async function aufbau(t) {
  maschinenGraphen(t);
  const z = await liveAufbau(t);
  const kern = { gesendet: [], id: 1000 };
  const ctx = { ...z.ctx,
    sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung() { return { status: 1, grund: '' }; },
    kiGestoppt: () => false, quelle: () => 'andreas' };
  const verteilt = [];
  ctx.verteile = (e) => verteilt.push(e);
  const flags = { deck: false, kanal: false };
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => flags.deck, kanalOffen: () => flags.kanal });
  for (const n of ['neu', 'zelle', 'modul', 'insStudio', 'live', 'kanal']) {
    const orig = bereich[n].bind(bereich);
    bereich[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  const schritte = () => z.zugang.offen().verlauf.liste().length;
  const neu = async (platz, typ = 'rb338') => { const a = await bereich.neu({ platz, typ }, 'andreas'); assert.equal(a.code, 200, JSON.stringify(a.j));
    return a; };
  const zelle = async (platz, spur, slot, noten = vier(), extra = {}) => {
    const a = await bereich.zelle({ platz, spur, slot, zelle: Z(noten, extra) }, 'andreas'); assert.equal(a.code, 200, JSON.stringify(a.j)); return a;
  };
  // a workbench module file with a rb338 machine (cells: {slot: notes}); not opened, the live container stays open
  const modulDatei = (name, zellen) => {
    const { slug, projekt: leer } = z.zugang.legeModul(name);
    let p = fuehreListeAus(leer, [{ befehl: 'maschine_neu', platz: 1, typ: 'rb338' }]).projekt;
    const g = p.gruppen.find((x) => x.maschine);
    const sp = p.spuren.find((s) => s.ausgang?.id === g.id);
    p = fuehreListeAus(p, Object.entries(zellen).map(([slot, noten]) => ({ befehl: 'maschine_zelle_setzen', spur_id: sp.id, slot: Number(slot),
      zelle: Z(noten, { name: `P${slot}` }) }))).projekt;
    z.zugang.speichereProjekt(slug, p);
    return slug;
  };
  const verlaufSchreiben = (platz, laeufe) => fs.writeFileSync(path.join(z.zugang.projektOrdner('live'), 'maschine_verlauf.json'),
    JSON.stringify({ schema: 1, plaetze: { 1: [], 2: [], 3: [], 4: [], [platz]: laeufe } }));
  return { ...z, bereich, kern, verteilt, flags, schritte, neu, zelle, modulDatei, verlaufSchreiben };
}
const fehler = (a) => a.j.fehler;

test('to deck: the machine of a module file lands on place 2 as one undo step; the module file stays; undo takes it out again', async (t) => {
  const z = await aufbau(t);
  const slug = z.modulDatei('Hats', { 1: vier(36), 3: vier(38) });
  const vorher = JSON.stringify(z.zugang.liesProjekt(slug));
  const n0 = z.schritte(), rev0 = z.projekt().rev;
  const a = await z.bereich.modul({ slug, platz: 2 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.ok, true);
  assert.deepEqual(a.j.bericht, { gruppe_id: a.j.gruppe_id, zellen: 2, uebrige_spuren: 0 });
  assert.equal(a.j.rev, z.projekt().rev);
  assert.equal(z.schritte(), n0 + 1, 'one undo step');
  assert.deepEqual(z.verteilt.at(-1), { a: 'maschine', f: { platz: 2, rev: a.j.rev } });
  const e = z.bereich.stand().j[2];
  assert.equal(e.typ, 'rb338');
  assert.deepEqual(e.spuren[0].zellen.map((c) => c?.name ?? null).filter(Boolean), ['P1', 'P3']);
  assert.equal(JSON.stringify(z.zugang.liesProjekt(slug)), vorher, 'the module is not changed');
  assert.equal((await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas')).code, 200);
  assert.equal(z.bereich.stand().j[2], null, 'undo restores');
  assert.equal(z.projekt().rev >= rev0, true);
});

test('to deck: an occupied place, a playing deck, an open channel, an unknown or a plain project, and a bad body are refused; nothing is written',
  async (t) => {
  const z = await aufbau(t);
  const slug = z.modulDatei('Hats', { 1: vier() });
  await z.neu(2);
  const n0 = z.schritte();
  assert.equal(fehler(await z.bereich.modul({ slug, platz: 2 }, 'andreas')), 'platz_belegt');
  z.flags.deck = true;
  assert.equal(fehler(await z.bereich.modul({ slug, platz: 3 }, 'andreas')), 'deck_laeuft');
  z.flags.deck = false; z.flags.kanal = true;
  assert.equal(fehler(await z.bereich.modul({ slug, platz: 3 }, 'andreas')), 'kanal_offen');
  z.flags.kanal = false;
  assert.equal((await z.bereich.modul({ slug: 'gibt-es-nicht', platz: 3 }, 'andreas')).code, 404);
  assert.equal(fehler(await z.bereich.modul({ slug: 'live', platz: 3 }, 'andreas')), 'argument_ungueltig', 'the live container is no module');
  assert.equal(fehler(await z.bereich.modul({ slug, platz: pultPlaces + 1 }, 'andreas')), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.modul({ slug, platz: 3, extra: 1 }, 'andreas')), 'argument_unbekannt');
  assert.equal(z.schritte(), n0, 'no undo step');
  assert.equal(z.bereich.stand().j[3], null);
});

test('to studio: a new module file the model accepts, with the machine and the live tempo; the live project and its place stay as they are', async (t) => {
  const z = await aufbau(t);
  await z.neu(1);
  await z.zelle(1, 1, 1, vier(36));
  await z.zelle(1, 1, 5, vier(40));
  const live0 = JSON.stringify(z.projekt()), rev0 = z.projekt().rev, n0 = z.schritte(), ereignisse = z.verteilt.length;
  const a = await z.bereich.insStudio({ platz: 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual([a.j.ok, a.j.name], [true, 'Machine A RB-338']);
  const modul = z.zugang.liesProjekt(a.j.slug);
  assert.equal(pruefeFehler(modul), null, 'the model accepts the file');
  assert.equal(modul.name, 'Machine A RB-338');
  assert.ok(modul.werkbank);
  assert.equal(modul.tempo_bpm, z.projekt().tempo_bpm);
  const g = modul.gruppen.find((x) => x.maschine);
  const sp = modul.spuren.find((s) => s.ausgang?.id === g.id);
  assert.deepEqual(sp.mzellen.map((c, i) => (c ? i + 1 : 0)).filter(Boolean), [1, 5]);
  assert.equal(JSON.stringify(z.projekt()), live0, 'the live project is untouched');
  assert.equal(z.projekt().rev, rev0);
  assert.equal(z.schritte(), n0);
  assert.equal(z.verteilt.length, ereignisse, 'no event');
  assert.ok(z.bereich.stand().j[1], 'the place keeps its machine');
  assert.equal(z.zugang.offen().slug, 'live', 'the module is not opened');
  // a given name; the second call makes a second module
  const b = await z.bereich.insStudio({ platz: 1, name: 'Kopie' }, 'andreas');
  assert.deepEqual([b.code, b.j.name], [200, 'Kopie']);
  assert.notEqual(b.j.slug, a.j.slug);
});

test('SAVE BOX keeps knob values that were only turned live; loading the box brings them back; the live project is not changed', async (t) => {
  const z = await aufbau(t);
  await z.neu(1);
  assert.equal((await z.bereich.live({ platz: 1, spur: 2, param: 'cutoff', wert: 0.8 }, 'andreas')).code, 200);
  const live0 = JSON.stringify(z.projekt());
  const a = await z.bereich.insStudio({ platz: 1, name: 'Knobs' }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(JSON.stringify(z.projekt()), live0, 'the live project is untouched');
  const modul = z.zugang.liesProjekt(a.j.slug);
  const g = modul.gruppen.find((x) => x.maschine);
  const sp = modul.spuren.filter((s) => s.ausgang?.id === g.id);
  assert.equal(sp[1].geraet.parameter.cutoff, 0.8, 'the live value is in the saved box');
  assert.notEqual(sp[0].geraet.parameter.cutoff, 0.8, 'the other unit is untouched');
  assert.equal(pruefeFehler(modul), null);
  const b = await z.bereich.modul({ slug: a.j.slug, platz: 2 }, 'andreas');
  assert.equal(b.code, 200, JSON.stringify(b.j));
  assert.equal(z.bereich.stand().j[2].spuren[1].werte.cutoff, 0.8, 'the loaded box shows the knob as it stood');
  assert.equal(z.bereich.stand().j[2].spuren[0].werte.cutoff, z.bereich.stand().j[1].spuren[0].werte.cutoff);
});

test('loading a box whose DELAY finds no free return: 200, the DELAY is listed in bericht.abgelehnt, the rest is loaded, one undo step takes it out',
  async (t) => {
  const z = await aufbau(t);
  await z.neu(1);
  assert.equal((await z.bereich.kanal({ platz: 1, ziel: 1, delay: -6, fader_db: -3 }, 'andreas')).code, 200);
  const a = await z.bereich.insStudio({ platz: 1, name: 'Echo' }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const g = z.projekt().gruppen.find((x) => x.maschine).id;
  const n = 8 - z.projekt().returns.length;
  await z.aendern(Array.from({ length: n }, (_, i) => ({ befehl: 'return_neu', name: `R${i}`, gruppe_id: g })), 'fill the returns');
  assert.equal(z.projekt().returns.length, 8);
  const rev = z.projekt().rev, n0 = z.schritte();
  const b = await z.bereich.modul({ slug: a.j.slug, platz: 2 }, 'andreas');
  assert.equal(b.code, 200, JSON.stringify(b.j));
  assert.deepEqual(b.j.bericht.abgelehnt, ['unit 1 delay', 'master delay']);
  assert.equal(z.projekt().returns.length, 8, 'no return was made');
  assert.equal(z.bereich.stand().j[2].typ, 'rb338');
  assert.equal(kanalStand(z.projekt(), 2, 1).fader_db, -3, 'the other strip fields are written');
  assert.equal(z.schritte(), n0 + 1, 'one undo step');
  assert.equal((await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas')).code, 200);
  assert.equal(z.bereich.stand().j[2], null, 'undo takes the machine out');
  assert.equal(z.projekt().returns.length, 8);
  assert.ok(z.projekt().rev > rev);
});

test('to studio: no machine on the place, a bad name and an unknown field are refused and leave no module behind', async (t) => {
  const z = await aufbau(t);
  const vorher = z.zugang.projektListe().length;
  assert.equal(fehler(await z.bereich.insStudio({ platz: 3 }, 'andreas')), 'maschine_fehlt');
  await z.neu(3);
  assert.equal(fehler(await z.bereich.insStudio({ platz: 3, name: '' }, 'andreas')), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.insStudio({ platz: 3, name: 'x'.repeat(65) }, 'andreas')), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.insStudio({ platz: 3, wohin: 1 }, 'andreas')), 'argument_unbekannt');
  assert.equal(z.zugang.projektListe().length, vorher);
});

test('sources: a live machine with its slots and runs, and a module machine; a module without a machine is not listed', async (t) => {
  const z = await aufbau(t);
  await z.neu(2);
  await z.zelle(2, 1, 2, vier());
  await z.zelle(2, 1, 7, vier());
  const slug = z.modulDatei('Hats', { 1: vier(), 4: vier() });
  z.zugang.legeModul('Leer');
  z.verlaufSchreiben(2, [{ start_beat: 0, eintraege: [{ muster: 2, ab_beat: 0 }], fill: [], stopp_beat: 8 }, { start_beat: 16, eintraege: [{ muster: 7,
    ab_beat: 16 }], fill: [] }]);
  const r = maschinenQuellen(z.zugang);
  assert.deepEqual(r.quellen, [
    { art: 'live', platz: 2, typ: 'rb338', name: 'Live B', muster: [2, 7], laeufe: 2, form: 'club' },
    { art: 'modul', slug, typ: 'rb338', name: 'Hats', muster: [1, 4], form: 'club' },
  ]);
});

// the target: open a production project (closes the live container)
async function produktion(z, name = 'Prod') {
  const a = await z.s.neu(name, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  return z.zugang.offen();
}

test('arrangement from a chain into a production project: report shape, one undo step, a group with the sounding tracks', async (t) => {
  const z = await aufbau(t);
  await z.neu(2);
  await z.zelle(2, 1, 1, vier(36));
  await z.zelle(2, 1, 2, vier(38));
  const o = await produktion(z);
  const n0 = o.verlauf.liste().length;
  const a = await maschineArrangementSchreiben(z.zugang, { rev: o.projekt.rev, quelle: { art: 'live', platz: 2 }, kette: [1, 2, 1] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const b = a.j.bericht;
  assert.equal(b.gruppe_name, 'RB-338 Live B');
  assert.deepEqual(b.spuren, [{ name: 'RB1', clips: 3, verbunde: 1 }]);
  assert.deepEqual(b.stumm, ['RB2'], 'the empty unit 2 is reported silent');
  assert.equal(b.beats, 12);
  assert.equal(b.hinweise.some((h) => h.includes('not part of the arrangement')), false);
  assert.equal(a.j.rev, z.zugang.offen().projekt.rev);
  assert.equal(z.zugang.offen().verlauf.liste().length, n0 + 1, 'one undo step');
  const p = z.zugang.offen().projekt;
  const sp = p.spuren.find((s) => s.name === 'RB1');
  assert.deepEqual(sp.clips.map((c) => c.start_beat), [0, 4, 8]);
  assert.equal(p.gruppen.find((g) => g.name === 'RB-338 Live B')?.id, sp.ausgang.id);
  assert.equal((await z.s.umkehr('undo', { rev: p.rev }, 'andreas')).code, 200);
  assert.equal(z.zugang.offen().projekt.spuren.some((s) => s.name === 'RB1'), false, 'undo takes the group out');
});

test('arrangement keeps the knob turns that were only made live: they are the start state of the arranged track (kanban t_383b9499)', async (t) => {
  const z = await aufbau(t);
  await z.neu(2);
  await z.zelle(2, 1, 1, vier(36));
  assert.equal((await z.bereich.live({ platz: 2, spur: 1, param: 'cutoff', wert: 0.83 }, 'andreas')).code, 200);
  const o = await produktion(z);
  const a = await maschineArrangementSchreiben(z.zugang, { rev: o.projekt.rev, quelle: { art: 'live', platz: 2 }, kette: [1] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const sp = z.zugang.offen().projekt.spuren.find((s) => s.name === 'RB1');
  assert.equal(sp.geraet.parameter.cutoff, 0.83, 'the live turn is the device value of the arranged track');
  assert.equal(a.j.bericht.hinweise.some((h) => h.includes('not part of the arrangement')), false, 'the old "lost" hint is gone');
});

test('arrangement from a module and from a recorded run: fill and the final stop are in the clips; chains take no fill', async (t) => {
  const z = await aufbau(t);
  await z.neu(1);
  await z.zelle(1, 1, 1, vier(36));
  await z.zelle(1, 1, 2, vier(38));
  const slug = z.modulDatei('Hats', { 1: vier(36) });
  // run 1: pattern 1 for 8 beats with fill on in the second pass, then pattern 2 until the stop at beat 12
  z.verlaufSchreiben(1, [{ start_beat: 0, eintraege: [{ muster: 1, ab_beat: 0 }, { muster: 2, ab_beat: 8 }], fill: [{ an: 1, beat: 4 }, { an: 0, beat: 8 }],
    stopp_beat: 12 }]);
  const o = await produktion(z);
  const a = await maschineArrangementSchreiben(z.zugang, { rev: o.projekt.rev, quelle: { art: 'live', platz: 1 }, lauf: 1, ab_beat: 16 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.bericht.beats, 12);
  const sp = z.zugang.offen().projekt.spuren.find((s) => s.name === 'RB1');
  assert.deepEqual(sp.clips.map((c) => [c.start_beat, c.laenge_beats]), [[16, 8], [24, 4]]);
  // a module source and a second write into the same group by its id
  const gid = z.zugang.offen().projekt.gruppen.find((g) => g.name === 'RB-338 Live A').id;
  const m = await maschineArrangementSchreiben(z.zugang, { rev: a.j.rev, quelle: { art: 'modul', slug }, kette: [1], ab_beat: 40, gruppe_id: gid }, 'andreas');
  assert.equal(m.code, 200, JSON.stringify(m.j));
  assert.equal(z.zugang.offen().projekt.spuren.find((s) => s.name === 'RB1').clips.length, 3, 'the clip joined the same track');
  // refusals: no such run; both or neither of kette and lauf; a run for a module; a chain entry outside 1..16
  const r = z.zugang.offen().projekt.rev;
  const q = { art: 'live', platz: 1 };
  const kurz = async (d) => { try { return (await maschineArrangementSchreiben(z.zugang, { rev: r, ...d }, 'andreas')); } catch (e) { return alsAntwort(e,
    z.ctx); } };
  assert.equal(fehler(await kurz({ quelle: q, lauf: 2 })), 'verlauf_leer');
  assert.equal(fehler(await kurz({ quelle: q })), 'argument_ungueltig');
  assert.equal(fehler(await kurz({ quelle: q, lauf: 1, kette: [1] })), 'argument_ungueltig');
  assert.equal(fehler(await kurz({ quelle: { art: 'modul', slug }, lauf: 1 })), 'argument_ungueltig');
  assert.equal(fehler(await kurz({ quelle: q, kette: [17] })), 'argument_ungueltig');
  assert.equal(fehler(await kurz({ quelle: q, kette: [1], fill: [[0, 1]] })), 'argument_unbekannt');
  assert.equal(fehler(await kurz({ quelle: { art: 'live', platz: 4 }, kette: [1] })), 'maschine_fehlt');
  assert.equal(fehler(await kurz({ quelle: q, kette: [5] })), 'arrangement_leer', 'a row without a cell is silent');
});

test('arrangement: the live container as the target is refused; a stale rev is rev_veraltet; nothing is written either way', async (t) => {
  const z = await aufbau(t);
  await z.neu(1);
  await z.zelle(1, 1, 1, vier());
  const live = z.zugang.offen();
  const n0 = live.verlauf.liste().length;
  const alsAnt = async (rev) => { try { return await maschineArrangementSchreiben(z.zugang, { rev, quelle: { art: 'live', platz: 1 }, kette: [1] },
    'andreas'); } catch (e) { return alsAntwort(e, z.ctx); } };
  const a = await alsAnt(live.projekt.rev);
  assert.deepEqual([a.code, fehler(a)], [409, 'kein_produktionsprojekt']);
  assert.equal(live.verlauf.liste().length, n0);
  const o = await produktion(z);
  const b = await alsAnt(o.projekt.rev + 7);
  assert.equal(fehler(b), 'rev_veraltet');
  assert.equal(o.verlauf.liste().length, 0, 'no undo step');
});

test('GET /maschine/verlauf with a production project open reads the side file; its run numbers resolve in the arrangement write', async (t) => {
  const z = await aufbau(t);
  await z.neu(1);
  await z.zelle(1, 1, 1, vier(36));
  await z.zelle(1, 1, 2, vier(38));
  z.verlaufSchreiben(1, [{ start_beat: 0, eintraege: [{ muster: 1, ab_beat: 0 }], fill: [], stopp_beat: 8 }, { start_beat: 16, eintraege: [{ muster: 2,
    ab_beat: 16 }], fill: [], stopp_beat: 24 }]);
  const o = await produktion(z);
  const l = z.bereich.verlaufLesen(new URL('http://x/maschine/verlauf?platz=1')).j.laeufe;
  assert.deepEqual(l.map((x) => [x.nr, x.start_beat]), [[2, 16], [1, 0]], 'newest first, same nr as the write resolves');
  assert.deepEqual(z.bereich.verlaufLesen(new URL('http://x/maschine/verlauf?platz=2')).j.laeufe, []);
  const a = await maschineArrangementSchreiben(z.zugang, { rev: o.projekt.rev, quelle: { art: 'live', platz: 1 }, lauf: l[0].nr }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.bericht.beats, 8);
});

test('to studio: a failing save after the module was made removes the empty module folder', async (t) => {
  const z = await aufbau(t);
  await z.neu(1);
  await z.zelle(1, 1, 1, vier(36));
  const vorher = z.zugang.projektListe().length;
  const echt = z.zugang.speichereProjekt;
  z.zugang.speichereProjekt = () => { throw new Error('disk full'); };
  let a;
  try { a = await z.bereich.insStudio({ platz: 1, name: 'Kaputt' }, 'andreas'); } finally { z.zugang.speichereProjekt = echt; }
  assert.notEqual(a.code, 200);
  assert.equal(z.zugang.projektListe().length, vorher);
  assert.equal(fs.existsSync(z.zugang.projektOrdner('kaputt')), false, 'no folder left');
});

test('two machine writes without gruppe_id make two groups; the second name carries a counter', async (t) => {
  const z = await aufbau(t);
  await z.neu(2);
  await z.zelle(2, 1, 1, vier(36));
  const o = await produktion(z);
  const a = await maschineArrangementSchreiben(z.zugang, { rev: o.projekt.rev, quelle: { art: 'live', platz: 2 }, kette: [1] }, 'andreas');
  const b = await maschineArrangementSchreiben(z.zugang, { rev: a.j.rev, quelle: { art: 'live', platz: 2 }, kette: [1] }, 'andreas');
  const c = await maschineArrangementSchreiben(z.zugang, { rev: b.j.rev, quelle: { art: 'live', platz: 2 }, kette: [1] }, 'andreas');
  assert.deepEqual([a.j.bericht.gruppe_name, b.j.bericht.gruppe_name, c.j.bericht.gruppe_name], ['RB-338 Live B', 'RB-338 Live B (2)', 'RB-338 Live B (3)']);
  const namen = z.zugang.offen().projekt.gruppen.map((g) => g.name);
  assert.equal(new Set(namen).size, namen.length);
});

test('to deck with ersetzen: the machine of an occupied place goes in the same undo step (boxed with its patterns); without it platz_belegt', async (t) => {
  const z = await aufbau(t);
  const slug = z.modulDatei('Hats', { 1: vier(36) });
  await z.neu(2);
  await z.zelle(2, 1, 1);
  const alt = z.bereich.stand().j[2].gruppe_id;
  assert.equal(fehler(await z.bereich.modul({ slug, platz: 2 }, 'andreas')), 'platz_belegt');
  assert.equal(fehler(await z.bereich.modul({ slug, platz: 2, ersetzen: 1 }, 'andreas')), 'argument_ungueltig');
  const n0 = z.schritte();
  const a = await z.bereich.modul({ slug, platz: 2, ersetzen: true }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(z.schritte(), n0 + 1, 'one undo step for the swap');
  assert.notEqual(z.bereich.stand().j[2].gruppe_id, alt);
  assert.ok(!z.projekt().gruppen.some((g) => g.id === alt), 'the old machine is removed, not parked');
  assert.equal(z.bereich.boxen().j.boxen.filter((b) => /\(removed\)$/.test(b.name)).length, 1, 'its patterns are kept in a box');
  assert.equal((await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas')).code, 200);
  assert.equal(z.bereich.stand().j[2].gruppe_id, alt, 'one undo brings the old machine back');
});

test('sketch: a box becomes a whole track in one undo step; the sources name the forms; exactly one of kette, lauf and form', async (t) => {
  const z = await aufbau(t);
  await z.neu(2);
  await z.zelle(2, 1, 1, vier(36));
  await z.zelle(2, 1, 2, vier(38));
  const s = maschinenQuellen(z.zugang);
  assert.deepEqual(s.forms.map((f) => f.id), ['club', 'tech-house', 'schranz', 'dnb', 'dub']);
  assert.deepEqual(s.minutes, [4, 6, 7]);
  assert.ok(s.forms.some((f) => f.id === s.quellen[0].form), 'a form suits the source');
  const o = await produktion(z);
  const n0 = o.verlauf.liste().length;
  const ask = async (d) => {
    try { return await maschineArrangementSchreiben(z.zugang, { rev: z.zugang.offen().projekt.rev, quelle: { art: 'live', platz: 2 }, ...d }, 'andreas'); }
    catch (e) { return alsAntwort(e, z.ctx); }
  };
  for (const d of [{}, { form: 'club', kette: [1] }, { form: 'polka' }, { form: 'club', minutes: 5 }, { kette: [1], minutes: 4 },
    { form: 'club', gruppe_id: 'g1' }]) assert.equal(fehler(await ask(d)), 'argument_ungueltig', JSON.stringify(d));
  assert.equal(o.verlauf.liste().length, n0, 'nothing was written');
  const a = await ask({ form: 'club', minutes: 4 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.bericht.form_name, 'Club techno');
  assert.equal(a.j.bericht.ab_beat, 0);
  assert.equal(a.j.bericht.sections[0].name, 'INTRO');
  assert.equal(z.zugang.offen().verlauf.liste().length, n0 + 1, 'one undo step');
  const p = z.zugang.offen().projekt;
  assert.ok(p.marker.some((m) => m.name === 'DROP'));
  assert.ok(p.spuren.some((x) => x.clips.length > 0));
  assert.equal((await z.s.umkehr('undo', { rev: p.rev }, 'andreas')).code, 200);
  const back = z.zugang.offen().projekt;
  assert.equal(back.spuren.some((x) => x.clips.length > 0), false, 'undo takes the whole sketch out');
  assert.equal((back.marker ?? []).length, 0);
  assert.equal((back.returns ?? []).length, (o.projekt.returns ?? []).length);
});
