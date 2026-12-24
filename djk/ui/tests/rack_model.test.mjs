// The pure part of the rack view (public/rack/rack_model.js): pages of pads, free notes for empty cells, the parts of a kit target, the knob table with its
// conversions, the request bodies. No DOM. The route paths of the page are guarded against the contract (areas/rack/contract.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RACK_ROUTEN } from '../areas/rack/contract.ts';
import { schema3Feld, FTYPEN } from '../project/kit_schema3.ts';

const M = await import('../public/rack/rack_model.js');
const pad = (note, name = 'bd', variante = 0, extra = {}) => ({ note, name, variante, welle: `w${note}`, params: {}, ...extra });
const kit = (erste, anzahl) => Array.from({ length: anzahl }, (_, i) => pad(erste + i));

test('the page paths are the paths of the contract (one table, two spellings)', () => {
  assert.deepEqual(M.RACK_PFADE, Object.fromEntries(Object.entries(RACK_ROUTEN).map(([k, v]) => [k, v.pfad])));
});

test('W2-E: a click plays the pad through the core (POST /rack/anspielen); W2-G: the sends reach fx/3 and fx/4, so they are live', () => {
  assert.equal(M.PAD_ANSPIELEN_KERN, true);
  assert.equal(M.SENDS_AKTIV, true);
});

test('pages: 73 sounds give 5 pages of 16, the last page keeps its empty cells', () => {
  const pads = kit(36, 73);
  assert.equal(M.seitenZahl(pads), 5);
  assert.equal(M.seitenZahl([]), 1);
  const z0 = M.seitenZellen(pads, 0);
  assert.equal(z0.length, 16);
  assert.ok(z0.every((c) => c.pad && !c.leer));
  assert.equal(z0[0].pad.note, 36);
  const z4 = M.seitenZellen(pads, 4);
  assert.equal(z4.length, 16);
  assert.equal(z4.filter((c) => c.pad).length, 9);
  assert.equal(z4.filter((c) => c.leer).length, 7);
  assert.deepEqual(z4.filter((c) => c.leer).map((c) => c.note), [109, 110, 111, 112, 113, 114, 115], 'free notes continue after the last note of the kit');
});

test('a page number outside the range is clamped; the compact strip shows 8', () => {
  const pads = kit(36, 20);
  assert.equal(M.seitenZellen(pads, 99)[0].pad.note, 52, 'clamped to the last page (16..19 are the 2nd page: 36+16)');
  assert.equal(M.seitenZellen(pads, -3)[0].pad.note, 36);
  assert.equal(M.seitenZellen(pads, 1, M.KOMPAKT_PADS).length, 8);
  assert.equal(M.seitenZahl(pads, M.KOMPAKT_PADS), 3);
});

test('empty cells take free notes below 128 only (128 and up is the additional kit), wrapping to the low notes when the top is full', () => {
  const voll = [...kit(100, 26), pad(128), pad(129)];
  const z = M.seitenZellen(voll, 1);
  assert.deepEqual(z.filter((c) => c.leer).map((c) => c.note), [126, 127, 0, 1]);
  assert.ok(z.filter((c) => c.leer).every((c) => c.note < 128));
  const alle = kit(0, 128);
  assert.equal(M.seitenZellen(alle, M.seitenZahl(alle) - 1).filter((c) => c.leer).length, 0, 'a full kit has no free note');
});

test('the label of a pad: name:variant when the bank has several sounds, else the name', () => {
  const pads = [pad(36, 'bd', 0), pad(37, 'bd', 1), pad(38, 'sd', 0)];
  assert.equal(M.padText(pads[0], pads), 'bd:0');
  assert.equal(M.padText(pads[1], pads), 'bd:1');
  assert.equal(M.padText(pads[2], pads), 'sd');
});

test('a kit target keeps the additional kits when the base kit changes', () => {
  assert.equal(M.zielMitKit('techno+rec', 'battery'), 'battery+rec');
  assert.equal(M.zielMitKit('techno', 'battery'), 'battery');
  assert.equal(M.zielMitKit('techno+rec+x', 'battery'), 'battery+rec+x');
  assert.equal(M.basisKit({ teile: ['techno', 'rec'] }), 'techno');
});

test('note to kit part: below 128 the base kit, 128 and up the additional kit with its own note', () => {
  const z = { teile: ['techno', 'rec'], kit: 'techno+rec' };
  assert.deepEqual(M.teilVonNote(z, 40), { name: 'techno', note: 40 });
  assert.deepEqual(M.teilVonNote(z, 130), { name: 'rec', note: 2 });
  assert.deepEqual(M.teilVonNote({ teile: ['techno'] }, 130), { name: 'techno', note: 130 }, 'no additional kit: the note stays');
  assert.equal(M.welleAbfrage(z, 130, 64), 'name=rec&note=2&n=64');
  assert.deepEqual(M.vorhoerKoerper(z, 130), { name: 'rec', pad: 2 });
});

test('W2-E the knob table: SOURCE, FILTER, DRIVE, AMP, PAN / SEND, CHOKE, every group with its knobs at once', () => {
  assert.deepEqual(M.GRUPPEN.map((g) => g.id), ['source', 'filter', 'drive', 'amp', 'pansend', 'choke']);
  const k = (id) => M.GRUPPEN.find((g) => g.id === id);
  assert.deepEqual(k('source').knoepfe.map((x) => x.schluessel), ['halbton', 'start_ms', 'ende_ms']);
  assert.deepEqual(k('filter').knoepfe.map((x) => x.schluessel), ['cutoff', 'resonance', 'lpenv', 'lpattack', 'lpdecay', 'lpsustain', 'lprelease']);
  assert.equal(k('filter').typ.schluessel, 'ftype');
  assert.deepEqual(k('filter').typ.optionen.map((o) => o.wert), [...FTYPEN], 'the slope chips are the three strings of kit.json');
  assert.deepEqual(k('drive').knoepfe.map((x) => x.schluessel), ['shape', 'crush', 'coarse']);
  assert.deepEqual(k('amp').knoepfe.map((x) => x.schluessel), ['attack_ms', 'decay', 'sustain', 'release_ms', 'gain']);
  assert.equal(k('amp').schalter.schluessel, 'halten');
  assert.deepEqual(k('pansend').knoepfe.map((x) => x.schluessel), ['pan', 'room', 'delay']);
  assert.deepEqual(k('pansend').knoepfe.slice(1).map((x) => x.kanal), ['fx/3', 'fx/4']);
  assert.deepEqual(k('choke').wahl.schluessel, 'choke');
  const namen = M.GRUPPEN.flatMap((g) => g.knoepfe.map((x) => x.name));
  assert.equal(new Set(namen).size, namen.length, 'the names are unique (they name the learn targets)');
});

test('W2-E: every key of the table is a key of the contract and every knob range lies inside the limits the page server checks', () => {
  const vertrag = fs.readFileSync(new URL('../areas/rack/contract.ts', import.meta.url), 'utf8');
  const schema2 = vertrag.slice(vertrag.indexOf('interface PadSchema2'), vertrag.indexOf('}', vertrag.indexOf('interface PadSchema2')));
  const schema3 = vertrag.slice(vertrag.indexOf('interface PadSchema3'), vertrag.indexOf('}', vertrag.indexOf('interface PadSchema3')));
  for (const k of M.alleSchluessel()) assert.match(schema2 + schema3, new RegExp(`\\b${k}\\??:`), `${k} is a key of PadSchema2 or PadSchema3`);
  const grenzen = { halbton: [-48, 48], start_ms: [0, 60000], ende_ms: [0, 60000], attack_ms: [0, 2000], release_ms: [0, 10000] };
  for (const g of M.GRUPPEN) for (const d of g.knoepfe) {
    const f = schema3Feld(d.schluessel);
    const [min, max] = f ? [f.min, f.max] : grenzen[d.schluessel];
    assert.ok(d.bereich.min >= min && d.bereich.max <= max, `${d.schluessel}: ${d.bereich.min}..${d.bereich.max} lies inside ${min}..${max}`);
    if (typeof d.standard === 'number') assert.ok(d.standard >= d.bereich.min && d.standard <= d.bereich.max, `${d.schluessel}: the rest value lies in the range`);
    if (d.bereich.mitte !== undefined) assert.ok(d.bereich.mitte > d.bereich.min && d.bereich.mitte < d.bereich.max, `${d.schluessel}: the middle lies inside`);
    assert.ok(d.format || d.anzeige, `${d.schluessel} has a readout`);
    assert.ok(d.titel, `${d.schluessel} has a tooltip`);
  }
});

test('W2-G: no knob is deaf any more; a send names its channel and the graph on it, and gives kein_graph as the reason while none is loaded', () => {
  const alle = M.GRUPPEN.flatMap((g) => g.knoepfe);
  assert.deepEqual(alle.filter((d) => M.taubGrund(d)).map((d) => d.schluessel), []);
  assert.equal(M.taubGrund(M.knopfDef('room')), null);
  assert.deepEqual(alle.filter((d) => d.kanal).map((d) => [d.schluessel, d.kanal]), [['room', 'fx/3'], ['delay', 'fx/4']]);
  assert.equal(M.sendText(M.knopfDef('room'), { 'fx/3': 'plate', 'fx/4': 'echo' }), 'fx/3: plate');
  assert.equal(M.sendText(M.knopfDef('delay'), { 'fx/3': 'plate' }), 'fx/4: no graph');
  assert.equal(M.sendText(M.knopfDef('delay'), undefined), 'fx/4: no graph');
  assert.equal(M.sendGrund(M.knopfDef('room'), { 'fx/3': 'plate' }), null);
  assert.equal(M.sendGrund(M.knopfDef('delay'), { 'fx/3': 'plate' }), 'kein_graph');
  assert.equal(M.sendGrund(M.knopfDef('delay'), undefined), 'kein_graph');
  assert.equal(M.sendGrund(M.knopfDef('cutoff'), undefined), null, 'a knob without a channel has no send reason');
  assert.match(M.SEND_KEIN_GRAPH, /kein_graph/);
});

test('knob position and value: pitch is symmetric, the ranges keep a fine first half, the end knob at its top is "to the end"', () => {
  const pitch = M.knopfDef('halbton');
  assert.equal(M.wertVonKnopf(pitch, 0.5), 0);
  assert.equal(M.wertVonKnopf(pitch, 1), 48);
  assert.equal(M.wertVonKnopf(pitch, 0), -48);
  assert.equal(M.knopfVonWert(pitch, -12), 0.375);
  const start = M.knopfDef('start_ms');
  assert.equal(M.wertVonKnopf(start, 0), 0);
  assert.equal(M.wertVonKnopf(start, 0.5), start.bereich.mitte);
  assert.ok(Math.abs(M.knopfVonWert(start, M.wertVonKnopf(start, 0.3)) - 0.3) < 0.01);
  const ende = M.knopfDef('ende_ms');
  assert.equal(M.wertVonKnopf(ende, 1), null, 'the top of the end knob removes the key');
  assert.equal(M.knopfVonWert(ende, undefined), 1, 'no end key: the knob rests at the top');
  assert.equal(M.knopfVonWert(pitch, undefined), 0.5, 'no pitch key: centre');
});

test('readouts: pitch in semitones, times in ms or s, the end at its top reads END', () => {
  assert.equal(M.wertText(M.knopfDef('halbton'), 3.5), '3.50 st');
  assert.equal(M.wertText(M.knopfDef('halbton'), 0), '0.00 st');
  assert.equal(M.wertText(M.knopfDef('attack_ms'), 12), '12.0 ms');
  assert.equal(M.wertText(M.knopfDef('release_ms'), 1500), '1.50 s');
  assert.equal(M.wertText(M.knopfDef('ende_ms'), null), 'END');
});

test('W2-E readouts: Hz, seconds as ms or s, percent, pan as L / C / R, gain in dB, bits, the open and off ends', () => {
  assert.equal(M.wertText(M.knopfDef('cutoff'), 800), '800 Hz');
  assert.equal(M.wertText(M.knopfDef('cutoff'), 4500), '4.50 kHz');
  assert.equal(M.wertText(M.knopfDef('cutoff'), null), 'OPEN');
  assert.equal(M.wertText(M.knopfDef('resonance'), 12), '12.0 dB');
  assert.equal(M.wertText(M.knopfDef('lpenv'), -2.5), '-2.50 oct');
  assert.equal(M.wertText(M.knopfDef('lpdecay'), 0.14), '140 ms');
  assert.equal(M.wertText(M.knopfDef('lprelease'), 1.5), '1.50 s');
  assert.equal(M.wertText(M.knopfDef('shape'), 0.5), '50 %');
  assert.equal(M.wertText(M.knopfDef('crush'), 6), '6 bit');
  assert.equal(M.wertText(M.knopfDef('crush'), null), 'OFF');
  assert.equal(M.wertText(M.knopfDef('coarse'), 8), '8x');
  assert.equal(M.wertText(M.knopfDef('decay'), null), 'OFF');
  assert.equal(M.wertText(M.knopfDef('gain'), 1), '0.0 dB');
  assert.equal(M.wertText(M.knopfDef('gain'), 2), '6.0 dB');
  assert.equal(M.wertText(M.knopfDef('gain'), 0), '-inf dB');
  assert.equal(M.wertText(M.knopfDef('pan'), 0.5), 'C');
  assert.equal(M.wertText(M.knopfDef('pan'), 0.25), 'L 50');
  assert.equal(M.wertText(M.knopfDef('pan'), 1), 'R 100');
});

test('W2-E knob position and value of the new knobs: the middle of cutoff is 1 kHz, the open end, the rest values sit where the key is absent', () => {
  const cut = M.knopfDef('cutoff');
  assert.equal(M.wertVonKnopf(cut, 0.5), 1000);
  assert.equal(M.wertVonKnopf(cut, 0), 20);
  assert.equal(M.wertVonKnopf(cut, 1), null, 'the top of the cutoff is OPEN: the key is removed');
  assert.equal(M.knopfVonWert(cut, undefined), 1, 'no cutoff key: the knob rests at the top');
  assert.ok(M.knopfVonWert(cut, 200) < 0.5 && M.knopfVonWert(cut, 5000) > 0.5);
  const gain = M.knopfDef('gain');
  assert.equal(M.wertVonKnopf(gain, 0.5), 1, 'unity gain in the middle');
  assert.equal(M.wertVonKnopf(gain, 1), 4);
  const pan = M.knopfDef('pan');
  assert.equal(M.wertVonKnopf(pan, 0.5), 0.5);
  assert.equal(M.knopfVonWert(pan, undefined), 0.5, 'no pan key: centre');
  for (const key of ['lpenv', 'lpattack', 'lpdecay', 'lpsustain', 'lprelease', 'resonance', 'shape', 'coarse', 'room', 'gain']) {
    const d = M.knopfDef(key);
    const vorgabe = M.knopfVonWert(d, undefined);
    assert.equal(M.wertVonKnopf(d, vorgabe), d.standard, `${key}: the rest knob position gives the rest value back`);
    assert.equal(M.einstellKoerper(d, 1, 36, vorgabe)[key], null, `${key}: at rest the key is removed`);
  }
  for (const key of ['crush', 'decay']) assert.equal(M.knopfVonWert(M.knopfDef(key), undefined), 1, `${key} rests at the top (off)`);
});


test('request body of a knob: the key and its value, null (remove the key) at the rest value, stream and note always', () => {
  assert.deepEqual(M.einstellKoerper(M.knopfDef('halbton'), 1, 36, 0.75), { strom: 1, note: 36, halbton: 24 });
  assert.deepEqual(M.einstellKoerper(M.knopfDef('halbton'), 1, 36, 0.5), { strom: 1, note: 36, halbton: null });
  assert.deepEqual(M.einstellKoerper(M.knopfDef('ende_ms'), 1, 36, 1), { strom: 1, note: 36, ende_ms: null });
  assert.deepEqual(M.einstellKoerper(M.knopfDef('attack_ms'), 1, 40, 0), { strom: 1, note: 40, attack_ms: null });
  const b = M.einstellKoerper(M.knopfDef('attack_ms'), 1, 40, 0.5);
  assert.equal(typeof b.attack_ms, 'number');
  assert.ok(b.attack_ms > 0);
});

test('W2-E key of the filter slope: the default slope removes the key', () => {
  const typ = M.GRUPPEN.find((g) => g.id === 'filter').typ;
  assert.deepEqual(M.wahlTeil(typ, 'ladder'), { ftype: 'ladder' });
  assert.deepEqual(M.wahlTeil(typ, '24db'), { ftype: '24db' });
  assert.deepEqual(M.wahlTeil(typ, '12db'), { ftype: null });
});

// The rest value of a knob is what the core plays when the key is absent (kit_param.h `vorgabe`, superdough createFilter / getADSRValues), so the knob never shows
// something other than what sounds. The rows are read from the header, the one source.
const KIT_PARAM_H = path.join(import.meta.dirname, '..', '..', 'core', 'include', 'cypherdj', 'kit_param.h');
function kernVorgaben() {
  const text = fs.readFileSync(KIT_PARAM_H, 'utf8');
  const ab = text.indexOf('KIT_PARAM_FELDER[KP_ANZAHL]');
  const rows = text.slice(ab, text.indexOf('};', ab));
  return new Map([...rows.matchAll(/\{"(\w+)",\s*\d+,\s*KP_\w+,\s*KP_\w+,\s*(-?[\d.]+),\s*(-?[\d.]+),\s*(-?[\d.]+)\}/g)].map((m) => [m[1], { min: Number(m[2]), max: Number(m[3]), vorgabe: Number(m[4]) }]));
}
test('W2-E the rest value of every schema 3 knob is the default of the core for an absent key (kit_param.h)', () => {
  const vorgaben = kernVorgaben();
  assert.equal(vorgaben.size, 27);
  const ausnahmen = new Set(['decay']);    // absent = no amp envelope at all (the knob top reads OFF); the table default 0.001 is the floor of the real knob
  let geprueft = 0;
  for (const g of M.GRUPPEN) for (const d of g.knoepfe) {
    const v = vorgaben.get(d.schluessel);
    if (!v || ausnahmen.has(d.schluessel)) continue;
    geprueft++;
    if (d.ende) assert.equal(d.bereich.max, v.vorgabe, `${d.schluessel}: the top of the knob (key absent) is the core default`);
    else assert.equal(d.standard, v.vorgabe, `${d.schluessel}: the rest value is the core default ${v.vorgabe}`);
    assert.ok(d.bereich.min >= v.min && d.bereich.max <= v.max, `${d.schluessel}: the knob range lies inside the core limits`);
  }
  assert.ok(geprueft >= 14, 'the table was read');
});
test('W2-E the filter envelope can be switched off while the F knobs are set: lpenv rests at the core default 1 octave and 0 is written, not removed', () => {
  const env = M.knopfDef('lpenv');
  assert.equal(env.standard, 1);
  assert.equal(M.einstellKoerper(env, 1, 36, M.knopfVonWert(env, 0)).lpenv, 0, 'a depth of 0 is a value of its own');
  assert.equal(M.einstellKoerper(env, 1, 36, M.knopfVonWert(env, 1)).lpenv, null, 'the core default removes the key');
  assert.equal(M.wertText(env, M.wertVonKnopf(env, M.knopfVonWert(env, undefined))), '1.00 oct', 'a pad without the key reads what a set F knob would play');
});
test('W2-E sustain: written even at 1 and 0, and an absent key reads full level without a decay and silence with one (getADSRValues)', () => {
  const su = M.knopfDef('sustain');
  assert.equal(M.einstellKoerper(su, 1, 36, 1).sustain, 1, 'sustain 1 next to a decay is a sound of its own: the key stays');
  assert.equal(M.einstellKoerper(su, 1, 36, 0).sustain, 0);
  assert.equal(M.knopfVonWert(su, undefined, {}), 1, 'no decay: an absent sustain is full level');
  assert.equal(M.knopfVonWert(su, undefined, { decay: 0.3 }), 0, 'a decay without a sustain falls to silence');
  assert.equal(M.knopfVonWert(su, 0.5, { decay: 0.3 }), 0.5, 'a set value always wins');
  assert.equal(M.wertText(su, null, { decay: 0.3 }), '0 %');
  assert.equal(M.wertText(su, null, {}), '100 %');
});

test('choke chips: OFF and 1..8, a group above 8 (set by hand) gets its own chip so the state is never hidden', () => {
  assert.deepEqual(M.chokeOptionen(undefined).map((o) => o.wert), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(M.chokeOptionen(12).map((o) => o.wert), [0, 1, 2, 3, 4, 5, 6, 7, 8, 12]);
  assert.equal(M.chokeOptionen(undefined)[0].text, 'OFF');
});

test('the state signature changes with pads, names, params, the kit and the undo counter', () => {
  const z = { kit: 'techno', pads: [pad(36)], rueckgaengig: 0, fassung: null, schema: 2 };
  const a = M.zustandSig(z);
  assert.equal(M.zustandSig({ ...z, pads: [pad(36)] }), a);
  assert.notEqual(M.zustandSig({ ...z, pads: [pad(36, 'bd', 0, { params: { halbton: 2 } })] }), a);
  assert.notEqual(M.zustandSig({ ...z, kit: 'battery' }), a);
  assert.notEqual(M.zustandSig({ ...z, rueckgaengig: 1 }), a);
});

test('S1: where the pads of a controller are, from the answer of GET /controller/fokus (stream 1 only; unknown without an answer)', () => {
  const lage = (pads, seite = 'rack-16-1') => ({ fokus: { kanal: 'erz/1', seite }, pads });
  assert.equal(M.padsOrt(lage([{ platz: 1, art: 'strom' }]), 1), 'hier');
  assert.equal(M.padsOrt(lage([{ platz: 1, art: 'drums' }], null), 1), 'weg');
  assert.equal(M.padsOrt(lage([{ platz: 1, art: null, grund: 'kein_kit' }]), 1), 'weg', 'the rack is in front but the map is empty');
  assert.equal(M.padsOrt(lage([]), 1), 'ohne', 'the rack is in front and no controller has pads');
  assert.equal(M.padsOrt(lage([], null), 1), 'weg');
  assert.equal(M.padsOrt(null, 1), null);
  assert.equal(M.padsOrt(lage([{ platz: 1, art: 'strom' }]), 2), null, 'the pads only ever play the rack of stream 1');
});

test('S2: the velocity of a click comes from the height in the pad: the top is hardest, the middle 100, the bottom soft', () => {
  assert.equal(M.anschlagAusHoehe(0, 36), 127);
  assert.equal(M.anschlagAusHoehe(18, 36), 100);
  assert.equal(M.anschlagAusHoehe(36, 36), 40);
  assert.equal(M.anschlagAusHoehe(-3, 36), 127, 'outside is clamped');
  assert.equal(M.anschlagAusHoehe(99, 36), 40);
  assert.equal(M.anschlagAusHoehe(5, 0), 100, 'no height (keyboard, hidden): 100');
});

test('the quick list of kits: the current one first, then the last used, no doubles, at most 5', () => {
  assert.deepEqual(M.schnellKits('techno', ['battery', 'techno', 'rec'], ['a', 'b', 'c', 'd']), ['techno', 'battery', 'rec', 'a', 'b']);
  assert.deepEqual(M.schnellKits('x', [], ['x']), ['x']);
});
