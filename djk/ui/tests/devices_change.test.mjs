// I08 Task 8: Profile, Konfiguration, Zuordnung. F3 (Andreas 22.10.): kein externer Eingang für Cypher ohne seine Einzelfreigabe; nur andreas setzt sie.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PROFILE, profil } from '../areas/devices/profile.ts';
import { GeraeteFehler, GeraeteSpeicher, standard } from '../areas/devices/store.ts';
import { GRUND_TEXT } from '../http/reasons.ts';
import { gruendeGeraete } from './support/reasons.mjs';
import { setzeEingang, setzeMidi, setzeLatenz } from '../areas/devices/change.ts';

const PC = 'alsa_input.pci-0000_16_00.6.analog-stereo';
const ERK = {
  audio: [{ knoten: PC, beschreibung: 'Family 17h/19h', zustand: 'suspended', kanaele: 2, ports: [`${PC}:capture_FL`, `${PC}:capture_FR`], usb: null },
    { knoten: 'alsa_input.usb-X', beschreibung: 'XZ', zustand: 'running', kanaele: 12, ports: Array.from({ length: 12 }, (_, i) => `alsa_input.usb-X:capture_AUX${i}`), usb: { vendor: '0x2b73', produkt: '0x002d' } },
    { knoten: 'alsa_input.usb-Seiren', beschreibung: 'Seiren', zustand: 'idle', kanaele: 1, ports: ['alsa_input.usb-Seiren:capture_MONO'], usb: { vendor: '0x1532', produkt: '0x056a' } }],
  midi: [{ port: 'Midi-Bridge:Midi Through: Port-0 (capture)', alias: 'Midi Through:Midi Through Port-0' },
    { port: 'Midi-Bridge:XDJ-XZ (1): XDJ-XZ MIDI 1', alias: 'XDJ-XZ (1):XDJ-XZ MIDI 1' }],
};
const grund = (f) => { try { f(); } catch (e) { return e instanceof GeraeteFehler ? `${e.grund}/${e.code}` : String(e); } return null; };

test('Profile: PC-Eingang, XDJ-XZ und das generische MIDI-Profil (S19); Zuordnung nach Knoten, USB-Hersteller und MIDI-Name', () => {
  assert.deepEqual(PROFILE.map((p) => p.id), ['pc-eingang', 'xdj-xz', 'usb-audio', 'midi-controller']);
  assert.ok(profil('pc-eingang').audio.passt(ERK.audio[0]) && !profil('pc-eingang').audio.passt(ERK.audio[1]));
  assert.ok(profil('xdj-xz').audio.passt(ERK.audio[1]) && !profil('xdj-xz').audio.passt(ERK.audio[2]), 'das Seiren (0x1532) ist kein XDJ-XZ');
  assert.ok(profil('xdj-xz').midi.passt(ERK.midi[1]) && !profil('xdj-xz').midi.passt(ERK.midi[0]));
  assert.equal(profil('nix'), undefined);
});

test('Standard: vier Eingänge, nichts zugeordnet, nichts für Cypher freigegeben', () => {
  const k = standard();
  assert.deepEqual(k.eingaenge.map((e) => [e.k, e.profil, e.audio, e.frei_fuer_cypher, e.latenz]), [1, 2, 3, 4].map((n) => [n, null, null, false, null]));
  assert.deepEqual(k.midi, { profil: null, port: null, frei_fuer_cypher: false });
});

test('Zuordnung: Andreas ordnet den PC-Eingang zu; die Ports werden gemerkt (für das Anstecken später); Mono geht auf einen Port', () => {
  const k = setzeEingang(standard(), 'andreas', { k: 1, profil: 'pc-eingang' }, ERK);
  assert.deepEqual(k.eingaenge[0].audio, { knoten: PC, ports: [`${PC}:capture_FL`, `${PC}:capture_FR`] });
  assert.equal(k.eingaenge[0].profil, 'pc-eingang');
  assert.equal(k.eingaenge[0].frei_fuer_cypher, false, 'zuordnen gibt nie frei');
  const alt = standard(), vor = structuredClone(alt);
  setzeEingang(alt, 'andreas', { k: 1, profil: 'pc-eingang', name: 'Neu' }, ERK);
  assert.deepEqual(alt, vor, 'die Eingabe bleibt unverändert (Reinheit; ein frisches standard() prüfte nichts)');
  const altM = standard(), vorM = structuredClone(altM);
  setzeMidi(altM, 'andreas', { profil: 'xdj-xz' }, ERK);
  assert.deepEqual(altM, vorM, 'auch setzeMidi ändert seine Eingabe nicht');
  const x = setzeEingang(standard(), 'andreas', { k: 2, profil: 'xdj-xz' }, ERK);
  assert.equal(x.eingaenge[1].audio.ports.length, 2, 'das XZ hat 12 Ports; ein Paar geht an den Eingang');
});

test('F3: nur Andreas ordnet zu und gibt frei; Cypher bekommt 403 und nichts ändert sich', () => {
  assert.equal(grund(() => setzeEingang(standard(), 'cypher', { k: 1, profil: 'pc-eingang' }, ERK)), 'nur_andreas/403');
  assert.equal(grund(() => setzeEingang(standard(), 'cypher', { k: 1, frei_fuer_cypher: true }, ERK)), 'freigabe_nur_andreas/403');
  assert.equal(grund(() => setzeMidi(standard(), 'cypher', { profil: 'xdj-xz' }, ERK)), 'nur_andreas/403');
  assert.equal(grund(() => setzeEingang(standard(), 'cypher', { k: 1, name: 'Fremd' }, ERK)), 'nur_andreas/403', 'auch den Namen setzt nur Andreas');
  // F3 für MIDI: Cypher gibt das XZ-MIDI nie frei, auch nicht wenn schon ein Port zugeordnet ist; die Konfiguration bleibt, wie sie war
  const mk = setzeMidi(standard(), 'andreas', { profil: 'xdj-xz' }, ERK);
  assert.equal(grund(() => setzeMidi(mk, 'cypher', { frei_fuer_cypher: true }, ERK)), 'freigabe_nur_andreas/403');
  assert.equal(mk.midi.frei_fuer_cypher, false);
  assert.equal(setzeMidi(mk, 'andreas', { frei_fuer_cypher: true }, ERK).midi.frei_fuer_cypher, true, 'Gegenprobe: Andreas gibt frei');
  const k = setzeEingang(standard(), 'andreas', { k: 1, profil: 'pc-eingang' }, ERK);
  const frei = setzeEingang(k, 'andreas', { k: 1, frei_fuer_cypher: true }, ERK);
  assert.equal(frei.eingaenge[0].frei_fuer_cypher, true);
  assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: 1, frei_fuer_cypher: true }, ERK)), 'eingang_leer/409', 'ohne Gerät gibt es nichts freizugeben');
});

test('Die Freigabe gilt für Eingang UND Gerät: Gerät wechseln oder lösen nimmt sie zurück', () => {
  let k = setzeEingang(standard(), 'andreas', { k: 1, profil: 'pc-eingang' }, ERK);
  k = setzeEingang(k, 'andreas', { k: 1, frei_fuer_cypher: true }, ERK);
  const gewechselt = setzeEingang(k, 'andreas', { k: 1, profil: 'xdj-xz' }, ERK);
  assert.equal(gewechselt.eingaenge[0].frei_fuer_cypher, false);
  const geloest = setzeEingang(k, 'andreas', { k: 1, profil: null }, ERK);
  assert.deepEqual([geloest.eingaenge[0].audio, geloest.eingaenge[0].profil, geloest.eingaenge[0].frei_fuer_cypher], [null, null, false]);
});

test('Die Freigabe gilt für das Gerät an denselben Ports: andere Ports (auch nur der Knoten) nehmen sie zurück; dieselben Ports lassen sie stehen', () => {
  const SEI = ['alsa_input.usb-Seiren:capture_MONO'], X = ERK.audio[1].ports.slice(0, 2);
  let k = setzeEingang(standard(), 'andreas', { k: 1, profil: 'xdj-xz' }, ERK);
  k = setzeEingang(k, 'andreas', { k: 1, frei_fuer_cypher: true }, ERK);
  assert.equal(k.eingaenge[0].frei_fuer_cypher, true);
  assert.equal(setzeEingang(k, 'andreas', { k: 1, profil: 'xdj-xz' }, ERK).eingaenge[0].frei_fuer_cypher, true, 'erneut zuordnen, dasselbe Gerät: bleibt frei');
  assert.equal(setzeEingang(k, 'andreas', { k: 1, profil: 'xdj-xz', ports: X }, ERK).eingaenge[0].frei_fuer_cypher, true, 'ausdrücklich dieselben Ports: bleibt frei');
  // P1: XZ abgesteckt, ausdrückliche Ports eines anderen Geräts
  const p1 = setzeEingang(k, 'andreas', { k: 1, profil: 'xdj-xz', ports: SEI }, { audio: [], midi: [] });
  assert.deepEqual([p1.eingaenge[0].frei_fuer_cypher, p1.eingaenge[0].audio], [false, { knoten: 'alsa_input.usb-Seiren', ports: SEI }]);
  // P1b: XZ angesteckt und ausdrückliche Ports eines anderen Geräts: Knoten und Ports sind von demselben Gerät
  const p1b = setzeEingang(k, 'andreas', { k: 1, profil: 'xdj-xz', ports: SEI }, ERK);
  assert.deepEqual([p1b.eingaenge[0].frei_fuer_cypher, p1b.eingaenge[0].audio], [false, { knoten: 'alsa_input.usb-Seiren', ports: SEI }]);
  // nur ein anderes Portpaar am selben Knoten
  assert.equal(setzeEingang(k, 'andreas', { k: 1, profil: 'xdj-xz', ports: [X[1], X[0]] }, ERK).eingaenge[0].frei_fuer_cypher, false);
});

test('MIDI: ein Portwechsel nach der Freigabe nimmt sie zurück, derselbe Port nicht; ohne Gerät kein Freigeben', () => {
  let k = setzeMidi(standard(), 'andreas', { profil: 'xdj-xz' }, ERK);
  k = setzeMidi(k, 'andreas', { frei_fuer_cypher: true }, ERK);
  assert.equal(k.midi.frei_fuer_cypher, true);
  assert.equal(setzeMidi(k, 'andreas', { profil: 'xdj-xz' }, ERK).midi.frei_fuer_cypher, true, 'derselbe Port: bleibt frei');
  const wechsel = setzeMidi(k, 'andreas', { profil: 'xdj-xz', port: 'Midi-Bridge:XDJ-XZ (2): XDJ-XZ MIDI 1' }, ERK);
  assert.deepEqual([wechsel.midi.port, wechsel.midi.frei_fuer_cypher], ['Midi-Bridge:XDJ-XZ (2): XDJ-XZ MIDI 1', false], 'Portwechsel: Freigabe fällt zurück');
  assert.equal(grund(() => setzeMidi(standard(), 'andreas', { frei_fuer_cypher: true }, ERK)), 'eingang_leer/409');
  assert.deepEqual(setzeMidi(k, 'andreas', { profil: null }, ERK).midi, { profil: null, port: null, frei_fuer_cypher: false });
});

test('Eingaben werden einheitlich geprüft: ungültiger MIDI-Port und Ports ohne Profil sind 400, ein Knoten ohne Ports ist kein Gerät, Latenz min über max ist 400', () => {
  assert.equal(grund(() => setzeMidi(standard(), 'andreas', { profil: 'xdj-xz', port: 'a\tb' }, ERK)), 'argument_ungueltig/400', 'P5: kein stilles Verwerfen');
  assert.equal(grund(() => setzeMidi(standard(), 'andreas', { profil: 'xdj-xz', port: 7 }, ERK)), 'argument_ungueltig/400');
  assert.equal(grund(() => setzeMidi(standard(), 'andreas', { port: 'x' }, ERK)), 'argument_ungueltig/400', 'port ohne profil');
  assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: 1, ports: ['a:1'] }, ERK)), 'argument_ungueltig/400', 'P6: ports ohne profil');
  assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: 1, profil: null, ports: ['a:1'] }, ERK)), 'argument_ungueltig/400');
  const leer = { audio: [{ ...ERK.audio[1], ports: [] }], midi: [] };
  assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: 1, profil: 'xdj-xz' }, leer)), 'geraet_nicht_da/409', 'P2: Knoten ohne Ports gibt kein ports:[]');
  const ok = setzeEingang(standard(), 'andreas', { k: 1, profil: 'xdj-xz' }, ERK);
  const lat = { k: 1, art: 'software', samples: 100, streuung: 2, min: 90, max: 110, laeufe: 20, quantum: 256, rate: 48000 };
  assert.equal(setzeLatenz(ok, 'andreas', lat).eingaenge[0].latenz.min, 90);
  assert.equal(grund(() => setzeLatenz(ok, 'andreas', { ...lat, min: 500, max: 5 })), 'argument_ungueltig/400', 'P7');
});

test('Gründe der Geräte-Konfiguration: jeder Grund aus areas/devices hat einen englischen Text in http/reasons.ts', () => {
  const g = gruendeGeraete();
  for (const x of ['nur_andreas', 'freigabe_nur_andreas', 'latenz_nur_andreas', 'profil_unbekannt', 'profil_ohne_audio', 'profil_ohne_midi', 'geraet_nicht_da', 'eingang_leer', 'konfig_defekt', 'argument_ungueltig']) {
    assert.ok(g.has(x), `Positiv-Kontrolle: ${x} aus dem Code gezogen (gefunden: ${[...g.keys()].join(', ')})`);
  }
  assert.equal(g.has('gibt_es_nicht'), false);
  const ohne = [...g.keys()].filter((x) => typeof GRUND_TEXT[x] !== 'string' || GRUND_TEXT[x].length < 4 || /[^\x20-\x7e]/.test(GRUND_TEXT[x])).map((x) => `${x}: ${JSON.stringify(GRUND_TEXT[x])} (${[...g.get(x)].join(' | ')})`);
  assert.deepEqual(ohne, [], 'Gründe ohne englischen Text');
});

test('Fehler: unbekanntes Profil, Eingang außerhalb 1..4, Gerät nicht da (ohne Ports), Profil ohne Audio, Name zu lang', () => {
  assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: 1, profil: 'nix' }, ERK)), 'profil_unbekannt/400');
  for (const kk of [0, 5, 1.5, '1']) assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: kk, profil: null }, ERK)), 'argument_ungueltig/400');
  assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: 1, profil: 'xdj-xz' }, { audio: [], midi: [] })), 'geraet_nicht_da/409');
  const vorab = setzeEingang(standard(), 'andreas', { k: 1, profil: 'xdj-xz', ports: ['a:1', 'a:2'] }, { audio: [], midi: [] });
  assert.deepEqual(vorab.eingaenge[0].audio.ports, ['a:1', 'a:2'], 'mit ausdrücklichen Ports geht die Zuordnung auch ohne Gerät');
  assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: 1, profil: 'xdj-xz', ports: ['a:1\tx'] }, ERK)), 'argument_ungueltig/400', 'kein Tab, kein Zeilenumbruch in Portnamen');
  assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: 1, name: 'x'.repeat(41) }, ERK)), 'argument_ungueltig/400');
});

test('MIDI: das XDJ-XZ wird nach MIDI-Name zugeordnet, Midi Through ist kein XZ', () => {
  const k = setzeMidi(standard(), 'andreas', { profil: 'xdj-xz' }, ERK);
  assert.deepEqual([k.midi.profil, k.midi.port], ['xdj-xz', 'Midi-Bridge:XDJ-XZ (1): XDJ-XZ MIDI 1']);
  assert.equal(grund(() => setzeMidi(standard(), 'andreas', { profil: 'pc-eingang' }, ERK)), 'profil_ohne_midi/400');
  assert.equal(grund(() => setzeMidi(standard(), 'andreas', { profil: 'xdj-xz' }, { audio: [], midi: [ERK.midi[0]] })), 'geraet_nicht_da/409');
});

test('Speicher: lesen ohne Datei = Standard; Schreiben atomar; defekte Datei wird gemeldet und nicht überschrieben', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-gr-'));
  const s = new GeraeteSpeicher(path.join(d, 'sub', 'geraete.json'));
  assert.deepEqual(s.lies(), standard());
  const k = setzeEingang(standard(), 'andreas', { k: 3, profil: 'pc-eingang', name: 'Line' }, ERK);
  s.schreibe(k);
  assert.deepEqual(new GeraeteSpeicher(s.pfad).lies(), k);
  assert.deepEqual(fs.readdirSync(path.dirname(s.pfad)), ['geraete.json'], 'keine .teil-Reste');
  fs.writeFileSync(s.pfad, '{kaputt');
  assert.equal(grund(() => s.lies()), 'konfig_defekt/500');
  assert.equal(fs.readFileSync(s.pfad, 'utf8'), '{kaputt', 'die defekte Datei bleibt, wie sie ist');
  fs.writeFileSync(s.pfad, JSON.stringify({ ...standard(), eingaenge: standard().eingaenge.slice(0, 3) }));
  assert.deepEqual(s.lies(), standard(), 'a short list is filled up (spec 2026-12-23 I2), never a defect');
  // P4: eine von Hand bearbeitete Datei mit Freigabe ohne Gerät oder unbekanntem Profil ist defekt
  const mit = (f) => { const x = standard(); f(x); fs.writeFileSync(s.pfad, JSON.stringify(x)); return grund(() => s.lies()); };
  assert.equal(mit((x) => { x.eingaenge[0].frei_fuer_cypher = true; }), 'konfig_defekt/500', 'Freigabe ohne Audio');
  assert.equal(mit((x) => { x.midi.frei_fuer_cypher = true; }), 'konfig_defekt/500', 'Freigabe ohne MIDI-Port');
  assert.equal(mit((x) => { x.eingaenge[1].profil = 'gibt-es-nicht'; }), 'konfig_defekt/500', 'unbekanntes Profil');
  assert.equal(mit((x) => { x.midi.profil = 'gibt-es-nicht'; }), 'konfig_defekt/500', 'unbekanntes MIDI-Profil');
  assert.equal(mit(() => {}), null, 'Gegenprobe: die Standardkonfiguration ist heil');
  assert.equal(mit((x) => { Object.assign(x.eingaenge[0], { profil: 'pc-eingang', audio: { knoten: PC, ports: [`${PC}:capture_FL`] }, frei_fuer_cypher: true }); }), null, 'Gegenprobe: Freigabe mit Gerät ist heil');
  fs.rmSync(d, { recursive: true, force: true });
});

test('Nachzug R2 (M1, P1): Cypher überschreibt nie einen Kabelwert, auch nicht mit art software; über software oder null darf er; Andreas darf alles', () => {
  const ok = setzeEingang(standard(), 'andreas', { k: 1, profil: 'xdj-xz' }, ERK);
  const lat = { k: 1, art: 'software', samples: 100, streuung: 2, min: 90, max: 110, laeufe: 20, quantum: 256, rate: 48000 };
  const kabel = setzeLatenz(ok, 'andreas', { ...lat, art: 'kabel', samples: 480 });
  assert.equal(grund(() => setzeLatenz(kabel, 'cypher', { ...lat, samples: 12 })), 'latenz_nur_andreas/403', 'P1: Software über Kabel');
  assert.equal(kabel.eingaenge[0].latenz.samples, 480, 'die Kabelmessung steht unverändert');
  assert.equal(grund(() => setzeLatenz(kabel, 'cypher', { ...lat, art: 'kabel' })), 'latenz_nur_andreas/403', 'Kabel von Cypher bleibt 403');
  // Gegenproben: was erlaubt bleibt
  assert.equal(setzeLatenz(ok, 'cypher', lat).eingaenge[0].latenz.samples, 100, 'Cypher über null');
  const sw = setzeLatenz(ok, 'cypher', lat);
  assert.equal(setzeLatenz(sw, 'cypher', { ...lat, samples: 101 }).eingaenge[0].latenz.samples, 101, 'Cypher über software');
  assert.deepEqual(setzeLatenz(kabel, 'andreas', { ...lat, samples: 12 }).eingaenge[0].latenz.art, 'software', 'Andreas darf den Kabelwert ersetzen');
});

test('Nachzug R2 (m3): Grenzen von streuung, min, max, laeufe, quantum, rate und samples werden an beiden Enden geprüft', () => {
  const ok = setzeEingang(standard(), 'andreas', { k: 1, profil: 'xdj-xz' }, ERK);
  const lat = { k: 1, art: 'software', samples: 100, streuung: 2, min: 90, max: 110, laeufe: 20, quantum: 256, rate: 48000 };
  // min wird gegen max verglichen: für die Grenzen von min steht max auf dem Höchstwert, für die von max min auf 0 (sonst fängt min > max den Müll, nicht die Grenze)
  const mitF = (f, v) => setzeLatenz(ok, 'andreas', { ...lat, ...(f === 'min' ? { max: 96000 } : f === 'max' ? { min: 0 } : {}), [f]: v });
  const grenzen = { samples: [0, 48000], streuung: [0, 48000], min: [0, 96000], max: [0, 96000], laeufe: [20, 10000], quantum: [16, 8192], rate: [8000, 192000] };
  for (const [f, [lo, hi]] of Object.entries(grenzen)) {
    for (const v of [hi + 1, 1e12, Infinity, NaN, '5', null]) assert.equal(grund(() => mitF(f, v)), 'argument_ungueltig/400', `${f}=${String(v)}`);
    if (f !== 'max') assert.equal(grund(() => mitF(f, lo - 1)), 'argument_ungueltig/400', `${f} unter ${lo}`);   // max unter 0 ist über min >= 0 nicht von min > max zu trennen
    assert.equal(grund(() => mitF(f, lo)), null, `Gegenprobe ${f}=${lo}`);
    assert.equal(grund(() => mitF(f, hi)), null, `Gegenprobe ${f}=${hi}`);
  }
  for (const f of ['laeufe', 'quantum', 'rate']) assert.equal(grund(() => mitF(f, grenzen[f][0] + 0.5)), 'argument_ungueltig/400', `${f} ganzzahlig`);
});

test('Nachzug R2 (m2): eine Datei mit Latenz ohne Gerät ist defekt; mit Gerät ist sie heil', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-gr-lat-'));
  const s = new GeraeteSpeicher(path.join(d, 'g.json'));
  const L = { samples: 480, streuung: 1, min: 470, max: 490, laeufe: 20, quantum: 256, rate: 48000, art: 'kabel', gemessen_am: '2026-10-22T00:00:00Z' };
  const mit = (f) => { const x = standard(); f(x); fs.writeFileSync(s.pfad, JSON.stringify(x)); return grund(() => s.lies()); };
  assert.equal(mit((x) => { x.eingaenge[0].latenz = L; }), 'konfig_defekt/500', 'P2: Latenz ohne Gerät');
  assert.equal(mit((x) => { Object.assign(x.eingaenge[0], { profil: 'pc-eingang', audio: { knoten: PC, ports: [`${PC}:capture_FL`] }, latenz: L }); }), null, 'Gegenprobe: Latenz mit Gerät ist heil');
  fs.rmSync(d, { recursive: true, force: true });
});

test('S19 generic MIDI profile: any hardware MIDI source fits (Midi Through does not); without a detected source and without a port it is 409 geraet_nicht_da; setzeEingang refuses it (no audio)', () => {
  const g = profil('midi-controller');
  assert.ok(g.midi.passt(ERK.midi[1]) && !g.midi.passt(ERK.midi[0]) && g.audio === null);
  // a detected source: the first hardware one is taken (Midi Through at index 0 is skipped)
  const mk = setzeMidi(standard(), 'andreas', { profil: 'midi-controller' }, ERK);
  assert.deepEqual([mk.midi.profil, mk.midi.port], ['midi-controller', ERK.midi[1].port]);
  // an explicit port wins over detection
  assert.equal(setzeMidi(standard(), 'andreas', { profil: 'midi-controller', port: 'X:Y' }, ERK).midi.port, 'X:Y');
  // nothing detected and no port
  assert.equal(grund(() => setzeMidi(standard(), 'andreas', { profil: 'midi-controller' }, { audio: [], midi: [] })), 'geraet_nicht_da/409');
  // negative control: the profile has no audio input
  assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: 1, profil: 'midi-controller' }, ERK)), 'profil_ohne_audio/400');
  // Cypher may not assign it
  assert.equal(grund(() => setzeMidi(standard(), 'cypher', { profil: 'midi-controller', port: 'X:Y' }, ERK)), 'nur_andreas/403');
});

// 1.8 T5a: generic usb-audio profile (Seiren V3 Mini, K6, any USB interface). The XDJ-XZ keeps its own profile, onboard cards stay with pc-eingang.
const K6 = { knoten: 'alsa_input.usb-K6', beschreibung: 'K6', zustand: 'running', kanaele: 2, ports: ['K6:capture_FL', 'K6:capture_FR'], usb: { vendor: '0x152a', produkt: '0x8750' } };
const OHNE_PORTS = { knoten: 'alsa_input.usb-Leer', beschreibung: 'Leer', zustand: 'idle', kanaele: 0, ports: [], usb: { vendor: '0x1111', produkt: '0x2222' } };

test('T5a usb-audio profile: matches a USB node, not a PCI node, not the XDJ-XZ vendor', () => {
  const p = profil('usb-audio');
  assert.ok(p && p.audio && p.midi === null);
  assert.ok(p.audio.passt(ERK.audio[2]) && p.audio.passt(K6), 'Seiren and K6 are USB audio interfaces');
  assert.ok(!p.audio.passt(ERK.audio[0]), 'the onboard PCI card stays with pc-eingang (usb is null)');
  assert.ok(!p.audio.passt(ERK.audio[1]), 'the XDJ-XZ (0x2b73) keeps its own profile');
  assert.ok(profil('pc-eingang').audio.passt(ERK.audio[0]) && !profil('pc-eingang').audio.passt(ERK.audio[2]));
});

test('T5a setzeEingang: usb-audio takes the first matching USB node; a node without ports and the XDJ are skipped', () => {
  const k = setzeEingang(standard(), 'andreas', { k: 3, profil: 'usb-audio' }, ERK);
  assert.deepEqual(k.eingaenge[2].audio, { knoten: 'alsa_input.usb-Seiren', ports: ['alsa_input.usb-Seiren:capture_MONO'] });
  assert.equal(k.eingaenge[2].profil, 'usb-audio');
  assert.equal(k.eingaenge[2].frei_fuer_cypher, false, 'assigning never releases');
  const erk = { audio: [OHNE_PORTS, ERK.audio[1], ERK.audio[0], K6], midi: [] };
  assert.equal(setzeEingang(standard(), 'andreas', { k: 1, profil: 'usb-audio' }, erk).eingaenge[0].audio.knoten, 'alsa_input.usb-K6', 'only the K6 qualifies');
});

test('T5a setzeEingang: two USB nodes, the first is taken; knoten or explicit ports pick the other', () => {
  const erk = { audio: [K6, ERK.audio[2]], midi: [] };
  assert.equal(setzeEingang(standard(), 'andreas', { k: 1, profil: 'usb-audio' }, erk).eingaenge[0].audio.knoten, 'alsa_input.usb-K6', 'first');
  const b = setzeEingang(standard(), 'andreas', { k: 1, profil: 'usb-audio', knoten: 'alsa_input.usb-Seiren' }, erk);
  assert.deepEqual(b.eingaenge[0].audio, { knoten: 'alsa_input.usb-Seiren', ports: ['alsa_input.usb-Seiren:capture_MONO'] }, 'knoten picks the Seiren');
  const c = setzeEingang(standard(), 'andreas', { k: 1, profil: 'usb-audio', ports: ['alsa_input.usb-Seiren:capture_MONO'] }, erk);
  assert.equal(c.eingaenge[0].audio.knoten, 'alsa_input.usb-Seiren', 'explicit ports derive the node as today');
  // knoten that is not there, is not a USB node, or is the XDJ: 409, nothing changes
  for (const n of ['alsa_input.usb-Nix', PC, 'alsa_input.usb-X']) {
    assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: 1, profil: 'usb-audio', knoten: n }, { audio: [K6, ...ERK.audio], midi: [] })), 'geraet_nicht_da/409', `knoten ${n}`);
  }
  // knoten is a profile attribute: only with a profile, only a name, not together with ports
  assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: 1, knoten: 'x' }, erk)), 'argument_ungueltig/400');
  assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: 1, profil: 'usb-audio', knoten: 7 }, erk)), 'argument_ungueltig/400');
  assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: 1, profil: 'usb-audio', knoten: 'a', ports: ['a:b'] }, erk)), 'argument_ungueltig/400');
  assert.equal(grund(() => setzeEingang(standard(), 'cypher', { k: 1, profil: 'usb-audio', knoten: 'alsa_input.usb-K6' }, erk)), 'nur_andreas/403', 'D4: assigning stays Andreas-only');
});

test('T5a setzeEingang: unplugged (no USB node, no PCI-only fallback) is geraet_nicht_da; the onboard card is not stolen', () => {
  assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: 1, profil: 'usb-audio' }, { audio: [ERK.audio[0], ERK.audio[1]], midi: [] })), 'geraet_nicht_da/409');
  assert.equal(grund(() => setzeEingang(standard(), 'andreas', { k: 1, profil: 'usb-audio' }, { audio: [], midi: [] })), 'geraet_nicht_da/409');
  // re-assigning the same device keeps the release and the latency, a different node drops them (Spec 4.4)
  const mit = setzeEingang(standard(), 'andreas', { k: 1, profil: 'usb-audio' }, ERK);
  mit.eingaenge[0].frei_fuer_cypher = true;
  assert.equal(setzeEingang(mit, 'andreas', { k: 1, profil: 'usb-audio' }, ERK).eingaenge[0].frei_fuer_cypher, true, 'same node: release kept');
  assert.equal(setzeEingang(mit, 'andreas', { k: 1, profil: 'usb-audio', knoten: 'alsa_input.usb-K6' }, { audio: [ERK.audio[2], K6], midi: [] }).eingaenge[0].frei_fuer_cypher, false, 'other node: release falls back');
});

test('MIDI controller profile skips software ports and takes the USB controller (LPD8 after bluez and Midi Through)', async () => {
  const { profil } = await import('../areas/devices/profile.ts');
  const p = profil('midi-controller');
  const quellen = [
    { port: 'bluez_midi.server:out', alias: 'out' },
    { port: 'Midi-Bridge:Midi Through: Port-0 (capture)', alias: 'Midi Through:Midi Through Port-0' },
    { port: 'Midi-Bridge:LPD8: MIDI 1 (capture)', alias: 'LPD8:LPD8 MIDI 1' },
  ];
  assert.equal(quellen.find((q) => p.midi.passt(q)).port, 'Midi-Bridge:LPD8: MIDI 1 (capture)');
});

test('controller places: a port takes the lowest free place 2..8, a taken port is refused, null frees the place; Cypher may set a place too', async () => {
  const { setzeController } = await import('../areas/devices/change.ts');
  const { standard, pruefeKonfig, controllerPlaetze } = await import('../areas/devices/store.ts');
  const grundVon = (f) => { try { f(); } catch (e) { return e.grund; } return null; };
  let k = standard();
  k.midi = { profil: 'midi-controller', port: 'Midi-Bridge:LPD8: MIDI 1 (capture)', frei_fuer_cypher: false };
  k = setzeController(k, 'andreas', { port: 'Midi-Bridge:LC3 1: MIDI In (capture)' });
  assert.deepEqual(k.controller, [{ platz: 2, port: 'Midi-Bridge:LC3 1: MIDI In (capture)' }]);
  pruefeKonfig(k);
  assert.deepEqual(controllerPlaetze(k).map((c) => [c.platz, c.name]), [[1, 'LPD8'], [2, 'LC3 1']]);
  assert.equal(grundVon(() => setzeController(k, 'andreas', { port: 'Midi-Bridge:LPD8: MIDI 1 (capture)' })), 'port_vergeben');
  assert.equal(grundVon(() => setzeController(k, 'andreas', { platz: 3, port: 'Midi-Bridge:LC3 1: MIDI In (capture)' })), 'port_vergeben');
  assert.ok(setzeController(k, 'cypher', { port: 'x:y' }).controller.some((c) => c.port === 'x:y'), 'a MIDI controller place is not his alone');
  k = setzeController(k, 'andreas', { platz: 2, name: 'Launch Control' });
  assert.equal(controllerPlaetze(k)[1].name, 'Launch Control');
  k = setzeController(k, 'andreas', { platz: 2, port: null });
  assert.ok(!('controller' in k), 'the empty list leaves the file as it was before places existed');
  assert.equal(grundVon(() => setzeController(k, 'andreas', { platz: 2, port: null })), 'eingang_leer');
});
