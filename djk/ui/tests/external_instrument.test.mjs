// The external instrument (hardware on a MIDI cable) as the device of a track: model and commands, the playback object the core reads, the refusal of an
// offline render, the places a person picks it (catalogue, instrument picker), the pattern text and the free groove box.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { pruefeFehler, neuesProjekt } from '../project/model.ts';
import { uebersetze } from '../project/playback.ts';
import { externNichtRenderbar, externKnopfName, externPanel, EXTERN_CC } from '../project/external.ts';
import { EXTERN_CC as PAGE_CC, externMit, externHinweis, externWeg, baueExternMidi } from '../public/production/external_midi.js';
import { inputPlaceNumbers } from '../areas/devices/place_input.ts';
import { registerElement } from './support/dom_mock.mjs';
import { panelAnfrage, geraetSchluessel } from '../public/production/device_view.js';
import { seqGruppe } from '../project/seq.ts';
import { leseFolgeText, folgeBefehle, schreibeFolgeText, geraetText, geraetVonText } from '../project/seq_text.ts';
import { katalog } from '../presets/area.ts';
import { wahlQuellen, hardwareWahl, wechselBefehle, geraetText as pageText } from '../public/seq_field.js';
import { geraetArt } from '../public/seq_logic.js';
import { livePlayer } from './support/project.mjs';

const run = (p, ...b) => fuehreListeAus(p, b, { quelle: 'andreas' }).projekt;
const EXT = (extra = {}) => ({ art: 'external', device: 'Drum Box', parameter: {}, ...extra });
const tracks = (p) => p.spuren.filter((s) => s.geraet?.art === 'external');
const withTrack = (geraet = EXT()) => run(neuesProjekt('P'), { befehl: 'spur_neu', art: 'instrument', geraet });

test('a track is made with a hardware device, is named after it, and the project is valid', () => {
  const p = withTrack(EXT({ channel: 2, transpose: -12, offset_ms: -3.5, program: 5, bank: 1 }));
  const s = tracks(p)[0];
  assert.equal(s.name, 'Drum Box');
  assert.deepEqual(s.geraet, EXT({ channel: 2, transpose: -12, offset_ms: -3.5, program: 5, bank: 1 }));
  assert.equal(pruefeFehler(p), null);
});

test('the eight knobs are set like the knobs of any instrument; a ninth and an unknown key are refused', () => {
  let p = withTrack();
  const id = tracks(p)[0].id;
  p = run(p, { befehl: 'geraet_param_setzen', spur_id: id, param: 'k3', wert: 0.5 });
  assert.equal(tracks(p)[0].geraet.parameter.k3, 0.5);
  assert.throws(() => run(p, { befehl: 'geraet_param_setzen', spur_id: id, param: 'k9', wert: 0.5 }), BefehlFehler);
  assert.throws(() => withTrack({ ...EXT(), port: 5 }), (e) => e instanceof BefehlFehler && e.grund === 'argument_unbekannt');
});

test('the playback names the cable of this machine; a device that is not set up here gets port 0 and is silent', () => {
  const p = withTrack(EXT({ transpose: 12 }));
  const opt = { nr: 1, audioOrdner: '/nonexistent' };
  const find = (device) => (device === 'Drum Box' ? { port: 5, channel: 2 } : null);
  const w = uebersetze(p, { ...opt, extern: find }).spuren.find((s) => s.geraet === 'ext');
  assert.deepEqual(w.ext, { port: 5, channel: 2, transpose: 12, offset_ms: 0, program: -1, bank: -1, cc: [...EXTERN_CC] });
  assert.equal(uebersetze(p, opt).spuren.find((s) => s.geraet === 'ext').ext.port, 0);
});

test('a knob has the word of its controller number', () => {
  assert.equal(externKnopfName({}, 1), 'cutoff');
  assert.equal(externKnopfName({ cc: [20, -1, -1, -1, -1, -1, -1, -1] }, 1), 'cc 20');
  assert.equal(externKnopfName({ cc: [20, -1, -1, -1, -1, -1, -1, -1] }, 2), 'knob 2');
});

test('an offline render of a sounding hardware track is refused in one sentence; a muted one is not in the way', () => {
  const p = withTrack();
  assert.match(externNichtRenderbar(p), /^track Drum Box plays the hardware instrument Drum Box, which cannot be rendered/);
  assert.equal(externNichtRenderbar(run(p, { befehl: 'spur_aendern', spur_id: tracks(p)[0].id, mute: true })), null);
  assert.equal(externNichtRenderbar(p, ['another-track']), null);
});

test('the catalogue and the instrument picker list the set-up hardware', () => {
  assert.ok(katalog([], ['Drum Box']).instrumente.some((e) => e.geraet === 'external' && e.titel === 'Drum Box' && e.ziel === 'spur_neu'));
  const inputs = [{ name: 'Drum Box', audio: { ports: ['a'] }, midi_out: { to: 'x', channel: 1, port: 5 } }, { name: 'Mic', audio: { ports: ['b'] } }, { name: 'Input 3', audio: null }];
  assert.deepEqual(hardwareWahl(inputs).map((e) => e.name), ['Drum Box']);
  assert.deepEqual(wahlQuellen([], [], undefined, inputs).zusatz.find((z) => z.id === 'hardware').eintraege[0].geraet, EXT());
  assert.equal(wahlQuellen([], [], undefined, undefined).zusatz.some((z) => z.id === 'hardware'), false);
});

test('switching a track to hardware and back goes through spur_aendern; choosing the same device changes nothing', () => {
  const spur = { id: 's', geraet: EXT() };
  assert.deepEqual(wechselBefehle(spur, null, EXT(), null).befehle, []);
  const to = wechselBefehle({ id: 's', geraet: { art: 'intern', name: 'rb338', parameter: {} } }, null, EXT(), null);
  assert.deepEqual(to.befehle, [{ befehl: 'spur_aendern', spur_id: 's', geraet: EXT() }]);
  assert.equal(geraetArt(spur), 'bk');
  assert.equal(pageText(spur), 'Hardware · Drum Box');
});

test('pattern text: the head names the device, quoted when it has spaces, and reads back without a change', () => {
  assert.equal(geraetText(EXT()), 'ext:Drum Box');
  assert.deepEqual(geraetVonText('ext:Drum Box'), EXT());
  const info = () => ({ art: 'bk', regler: [{ nr: 1, name: 'cutoff', vorgabe: 0.5 }], klaenge: [] });
  let p = run(livePlayer(), { befehl: 'seq_anlegen', platz: 2 });
  const write = (text) => {
    const f = leseFolgeText(text);
    assert.ok(Array.isArray(f), JSON.stringify(f));
    const b = folgeBefehle(p, seqGruppe(p, 2).id, f, { stumm: false, geraetInfo: info });
    if (b.length) p = run(p, ...b);
    return b.length;
  };
  write('folge hw "ext:Drum Box" 1bar\nnoten bass 1/16  c2 . . . c2 . . . c2 . . . c2 . . .\nwerte k1 1/4  .2 .4 .6 .8');
  const s = p.spuren.find((x) => x.name === 'hw');
  assert.equal(s.geraet.device, 'Drum Box');
  const text = schreibeFolgeText(s, s.clips[0], info());
  assert.match(text.split('\n')[0], /^folge hw {2}"ext:Drum Box" {2}1bar$/);
  assert.equal(write(text), 0);
});

test('the panel: eight knobs under their controller names; the device view and the dock ask for it', () => {
  const p = externPanel('Drum Box', '74,20,-1,72,75,91,10,7');
  assert.deepEqual(p.panel.sections[0].controls.map((c) => c.label), ['cutoff', 'cc 20', 'knob 3', 'release', 'eg time', 'fx send', 'pan', 'level']);
  assert.equal(externPanel('x', 'nonsense').panel.sections[0].controls[0].label, 'cutoff');
  assert.equal(panelAnfrage(EXT()), '/geraete/panel?art=external&device=Drum%20Box');
  assert.equal(geraetSchluessel(EXT({ cc: [1, 2, 3, 4, 5, 6, 7, 8] })), 'ext:Drum Box:1,2,3,4,5,6,7,8');
});

test('the folded MIDI settings: the page knows the controller numbers, removes what is emptied, and says when the track cannot sound here', () => {
  assert.deepEqual(PAGE_CC, [...EXTERN_CC]);
  assert.deepEqual(externMit(EXT({ program: 4 }), 'program', ''), EXT());
  assert.deepEqual(externMit(EXT(), 'channel', 3), EXT({ channel: 3 }));
  assert.equal(externHinweis([{ name: 'Drum Box', audio: {}, midi_out: {} }], 'Drum Box'), '');
  assert.match(externHinweis([], 'Drum Box'), /not set up on this computer/);
  assert.match(externHinweis([{ name: 'Drum Box', audio: {} }], 'Drum Box'), /no MIDI cable/);
});

// Korg ESX-1 MIDI implementation v1.1, table 2 (panel knobs, default controller numbers): cutoff 74, resonance 71, EG int 79, glide 5, EG time 75,
// FX send 91 (a switch), pan 10, level 7. The controllers 73 and 72 (attack, release) are not in it.
test('the eight default knobs are ones a sample groovebox of that time answers to, under the names on its panel', () => {
  assert.deepEqual([...EXTERN_CC], [74, 71, 79, 5, 75, 91, 10, 7]);
  assert.deepEqual(externPanel('x', null).panel.sections[0].controls.map((c) => c.label),
    ['cutoff', 'resonance', 'eg int', 'glide', 'eg time', 'fx send', 'pan', 'level']);
});

test('the panel says when the hardware will not be heard, where it comes back, and that the track strip does not reach it', () => {
  const box = (extra = {}) => [{ k: 3, name: 'Drum Box', audio: {}, midi_out: {}, lead: { samples: 1000 }, ...extra }];
  assert.equal(externHinweis(box({ plaetze: [3] }), 'Drum Box'), '');
  assert.match(externHinweis(box({ plaetze: [] }), 'Drum Box'), /input 3, which is on no place: you will not hear it here\. .*press ALIGN/);
  assert.match(externHinweis(box({ plaetze: [3], lead: undefined }), 'Drum Box'), /Press ALIGN on place C/);
  // an audio track that monitors this input is a way to hear it too
  const monitored = [{ aufnahme: { scharf: true, eingang: { art: 'extern', paar: 3 } } }];
  assert.equal(externHinweis(box({ plaetze: [] }), 'Drum Box', monitored), '');
  assert.match(externHinweis(box({ plaetze: [] }), 'Drum Box', [{ aufnahme: { scharf: true, monitor: 'aus', eingang: { art: 'extern', paar: 3 } } }]), /on no place/);
  assert.match(externWeg(box({ plaetze: [3] }), 'Drum Box'), /comes back on place C \(input 3\)/);
  assert.match(externWeg(box({ plaetze: [3] }), 'Drum Box'), /fader, pan, inserts and sends do not reach it/);
  assert.match(externWeg(undefined, 'Drum Box'), /fader, pan, inserts and sends do not reach it/);
});

test('the built panel shows both lines: the warning, and the way the sound comes back', async () => {
  const ctx = { st: { projekt: { spuren: [{ id: 's1', geraet: EXT() }] } }, holeGet: async () => ({ j: { eingaenge: [{ k: 2, name: 'Drum Box', audio: {}, midi_out: {}, plaetze: [] }] } }) };
  const panel = baueExternMidi({ createElement: registerElement }, ctx, 's1');
  await new Promise((done) => setImmediate(done));
  const texts = panel.node.kinder.map((c) => (c.hidden ? '' : c.textContent));
  assert.match(texts[0], /on no place/);
  assert.match(texts[1], /fader, pan, inserts and sends do not reach it/);
});

test('GET /geraete names the places that hold each input', () => {
  const k = { eingaenge: [{ k: 1, name: 'Drum Box', audio: { ports: ['a'] } }, { k: 2, name: 'Drum Box', audio: { ports: ['b'] } }, { k: 3, name: 'Input 3', audio: null }] };
  const places = [{ typ: 'leer' }, { typ: 'input', device: 'Drum Box', pair: 2 }, { typ: 'input', device: 'Drum Box' }, { typ: 'input', device: 'Nobody' }];
  assert.deepEqual([...inputPlaceNumbers(k, places)].sort(), [[1, [3]], [2, [2]]]);
});

test('a free groove box takes a hardware track', () => {
  const p = run(livePlayer(), { befehl: 'maschine_neu', platz: 1, typ: 'frei', spuren: ['ext:Drum Box', 'bk:takt-stimme'] });
  assert.deepEqual(tracks(p).map((s) => s.geraet.device), ['Drum Box']);
  assert.equal(pruefeFehler(p), null);
});
