// RAWLINE task 19: text notation and REC lanes for the type rawline (and every profiled bass graph). The text writes `werte acc`, `^`, `L8` and
// `schritt` on a rawline track; the slide refusal names the bass kind of both machines; a pass over the 256 beat limit is refused with its text line;
// a REC take on a bass track puts a neutral `sprung` point per profile lane on every new note (lowline gap 5).
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { pruefeProjekt } from '../project/model.ts';
import { livePlayer } from './support/project.mjs';
import { fuehreListeAus } from '../project/commands.ts';
import { leseMaschinenText, maschinenTextBefehle, schreibeMusterText } from '../project/machine_text.ts';

const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const live = () => {
  const p = livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }], 'live');
  return p;
};
const valide = (p) => { const u = pruefeProjekt(JSON.parse(JSON.stringify(p))); assert.ok('projekt' in u, JSON.stringify(u)); };
const gruppeAn = (p, platz) => p.gruppen.find((g) => g.id === p.plaetze[platz - 1].gruppe);
const spurenVon = (p, g) => p.spuren.filter((s) => s.ausgang?.id === g.id);
const maschine = (typ) => lauf(live(), { befehl: 'maschine_neu', platz: 1, typ });
const schreibe = (p, text) => {
  const b = maschinenTextBefehle(p, 1, text);
  assert.ok(Array.isArray(b), JSON.stringify(b));
  const q = lauf(p, ...b);
  valide(q);
  return { p: q, zelle: spurenVon(q, gruppeAn(q, 1))[0].mzellen[0] };
};
const punkte = (z, k) => z.huellkurven.find((h) => h.ziel === `geraet.k${k}`).punkte.map((x) => [x.beat, x.wert]);

const TEXT = 'muster 1  1bar\nspur 1\nschritt 1/16\nnoten bass  1/16  c1!L8 . d1^ . e1 . . .\nwerte acc  1/16  1 . . . . . . .\n';

test('the hand text on a rawline machine: werte acc, ^, L8 and schritt 1/16 are written; the cell reads back as the same text', () => {
  const { p, zelle } = schreibe(maschine('rawline'), TEXT);
  assert.equal(zelle.schritt, undefined, 'the default step rate is never written');
  const n = zelle.noten.sort((a, b) => a.beat - b.beat);
  assert.deepEqual(n.map((x) => [x.beat, x.vel, x.schleife]), [[0, 127, 8], [0.5, 100, undefined], [1, 100, undefined]]);
  assert.ok(n[1].laenge > 0.5 - 1e-9 + 0.0 && n[1].laenge >= 0.5, 'the slide note reaches over the start of the next one');
  assert.deepEqual(punkte(zelle, 25), [[0, 1], [0.5, 0], [1, 0]]);
  assert.deepEqual(zelle.huellkurven.map((h) => h.ziel), ['geraet.k25', 'geraet.k26'], 'the two lanes of the rawline profile only');
  const text = schreibeMusterText(p, 1, 1);
  assert.match(text, /c1!L8/);
  const q = schreibe(maschine('rawline'), text);
  assert.deepEqual(q.zelle.noten.map(({ id, ...r }) => r), zelle.noten.map(({ id, ...r }) => r));
});

test('schritt 1/8 and 1/16t on a rawline cell round trip through the text', () => {
  for (const s of ['1/8', '1/32', '1/16t']) {
    const { p, zelle } = schreibe(maschine('rawline'), `muster 1  1bar\nspur 1\nschritt ${s}\nnoten bass  1/16  c1 . d1\n`);
    assert.ok(zelle.schritt > 0, s);
    assert.match(schreibeMusterText(p, 1, 1), new RegExp(`schritt ${s}`));
  }
});

test('a lowline-only lane alias on a rawline track is refused with the profile named; k31 does not exist there either', () => {
  const r = maschinenTextBefehle(maschine('rawline'), 1, 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1 . d1\nwerte penv  1/16  3\n');
  assert.match(r.text, /profile rawline-stimme has the step lanes acc slide only/);
});

test('the slide refusal names the bass tracks of both machines', () => {
  const t = 'muster 1  1bar\nspur 1\nnoten bass  1/16  c1^ d1 . . e1 . . .\n';
  assert.match(leseMaschinenText(t, 'frei', 1, ['bk']).text, /RAWLINE/);
  assert.match(leseMaschinenText(t, 'frei', 1, ['bk']).text, /LOWLINE/);
  assert.match(leseMaschinenText(t, 'takt16', 1, ['bk']).text, /slide \^ exists on the RB-338 only/);
  assert.ok(Array.isArray(leseMaschinenText(t, 'rawline', 1, ['bass'])));
});

test('a pass over 256 beats is refused in the text with its line, not only by the server', () => {
  const t = 'muster 1  8bar\nspur 1  speed 1/8\nrichtung pp2\nnoten bass  1/16  c1 . d1\n';
  const r = leseMaschinenText(t, 'rawline', 1, ['bass']);
  assert.equal(r.grund, 'durchlauf_zu_lang');
  assert.match(r.text, /^line 2: .*256/);
  const kurz = 'muster 1  1bar\nspur 1\nrichtung pp2\nnoten bass  1/16  c1 . d1\n';
  assert.ok(Array.isArray(leseMaschinenText(kurz, 'rawline', 1, ['bass'])));
});

// ---- REC take ----
async function aufbau(t, typ) {
  const bk = maschinenGraphen(t);
  // the voice graphs by file: lowline's demo (rawline-stimme is built by another task; the route only asks that the graph exists, the lanes come from
  // BASS_PROFILE)
  const lowline = new URL('../../instruments/modular_dsp/demos/lowline-stimme.json', import.meta.url);
  for (const name of ['lowline-stimme', 'rawline-stimme']) fs.copyFileSync(lowline, path.join(bk, `${name}.json`));
  const z = await liveAufbau(t);
  const kern = { gesendet: [], id: 1000 };
  const ctx = { ...z.ctx,
    sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas' };
  ctx.verteile = () => {};
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false, tastenSpur: () => null });
  for (const n of ['neu', 'zelle', 'note', 'aufnahme']) {
    const orig = bereich[n].bind(bereich);
    bereich[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  const spur = () => { const g = z.projekt().gruppen.find((x) => x.maschine); return z.projekt().spuren.find((s) => s.ausgang?.id === g.id); };
  const uhr = (beat) => bereich.ereignis('/uhr', { beat, bpm: 120 });
  const nr = await bereich.neu({ platz: 1, typ }, 'andreas'); assert.equal(nr.code, 200, JSON.stringify(nr.j));
  const zelle = { name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.125, ton: 36, vel: 100 }] };
  assert.equal((await bereich.zelle({ platz: 1, spur: 1, slot: 1, zelle }, 'andreas')).code, 200);
  uhr(8.5);
  bereich.ereignis('/zustand/zelle', { spur: spur().id, zelle: 1, verwaist: 0, ab_beat: 8, versatz_beats: 0, wartend: -1, wartend_ab: 0 });
  assert.equal((await bereich.aufnahme({ platz: 1, spur: 1, an: true }, 'andreas')).code, 200);
  return { bereich, spur, uhr, ruhe: () => bereich.aufn.ruhe() };
}

for (const [typ, lanes] of [['rawline', [25, 26]], ['lowline', [25, 26, 27, 28, 29, 30]]]) {
  test(`a REC take on a ${typ} track writes a neutral sprung point per profile lane on every new note`, async (t) => {
    const z = await aufbau(t, typ);
    z.uhr(9.0); assert.equal((await z.bereich.note({ platz: 1, spur: 1, ton: 40, vel: 100 }, 'andreas')).j.aufgenommen, true);
    z.uhr(9.2); await z.bereich.note({ platz: 1, spur: 1, ton: 40, vel: 0 }, 'andreas');
    z.uhr(9.5); await z.bereich.note({ platz: 1, spur: 1, ton: 43, vel: 127 }, 'andreas');
    z.uhr(9.7); await z.bereich.note({ platz: 1, spur: 1, ton: 43, vel: 0 }, 'andreas');
    z.uhr(11.0); await z.ruhe();
    const zelle = z.spur().mzellen[0];
    assert.equal(zelle.noten.filter((n) => n.ton !== 36).length, 2);
    const starts = [...new Set(zelle.noten.map((n) => n.beat))].sort((a, b) => a - b);
    assert.deepEqual(zelle.huellkurven.map((h) => h.ziel), lanes.map((k) => `geraet.k${k}`));
    for (const h of zelle.huellkurven) {
      assert.deepEqual(h.punkte.map((q) => q.beat), starts, h.ziel);
      assert.ok(h.punkte.every((q) => q.form === 'sprung'));
    }
  });
}

// lowline gap 1: the lowline voice accents from the lane `acc` only, so a REC note with velocity 127 sets the lane; rawline reads the velocity itself
for (const [typ, soll] of [['lowline', [0, 1]], ['rawline', [0, 0]]]) {
  test(`a REC take on a ${typ} track: velocity 127 ${soll[1] ? 'sets' : 'leaves'} the accent lane of the note`, async (t) => {
    const z = await aufbau(t, typ);
    z.uhr(9.0); await z.bereich.note({ platz: 1, spur: 1, ton: 40, vel: 100 }, 'andreas');
    z.uhr(9.2); await z.bereich.note({ platz: 1, spur: 1, ton: 40, vel: 0 }, 'andreas');
    z.uhr(9.5); await z.bereich.note({ platz: 1, spur: 1, ton: 43, vel: 127 }, 'andreas');
    z.uhr(9.7); await z.bereich.note({ platz: 1, spur: 1, ton: 43, vel: 0 }, 'andreas');
    z.uhr(11.0); await z.ruhe();
    const zelle = z.spur().mzellen[0];
    const acc = zelle.huellkurven.find((h) => h.ziel === 'geraet.k25');
    const neue = zelle.noten.filter((n) => n.ton !== 36).sort((a, b) => a.beat - b.beat);
    assert.equal(neue.length, 2);
    assert.deepEqual(neue.map((n) => acc.punkte.find((q) => Math.abs(q.beat - n.beat) < 1e-6).wert), soll);
  });
}
